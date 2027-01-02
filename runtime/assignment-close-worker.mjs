// Local PostgreSQL consumer. Requires queue migrations 002 and 003.
// No connection is held between batches. All state needed for recovery lives in Postgres.
import {finishSubmittedAssignment} from './assignment-early-close.mjs';

async function withQueue(pool,work){
  const c=await pool.connect();
  let discard=false,committing=false;
  try{
    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE ua_cabinet_stage');
    await c.query("SET LOCAL lock_timeout='1s'");
    await c.query("SET LOCAL statement_timeout='5s'");
    const result=await work(c);
    committing=true;
    await c.query('COMMIT');
    return result;
  }catch(error){
    // A lost commit acknowledgement must not result in a second, separate ACK.
    discard=committing;
    try{await c.query('ROLLBACK');}catch{discard=true;}
    throw error;
  }finally{c.release(discard);}
}

const codeOf=e=>/^[0-9A-Z]{5}$/.test(e?.code)?e.code:
  ['MEMBERSHIP_BUSY','INVALID_JOB','ECONNRESET','ECONNREFUSED','ETIMEDOUT'].includes(e?.code)?e.code:'WORKER_ERROR';
const maxFailures=5;
async function defer(c,ids,error){
  const code=codeOf(error);
  const contention=['55P03','MEMBERSHIP_BUSY','57014'].includes(code);
  // Outages, permission/schema errors and serialization failures are not job faults.
  if(!contention && !/^(22|23)/.test(code) && !['INVALID_JOB','P0001'].includes(code))throw error;
  const result=await c.query(`UPDATE ua_cabinet.assignment_close_jobs SET
    failures=failures+1,last_error=$2,
    available_at=clock_timestamp()+interval '250 milliseconds' * power(2,least(failures,7)),
    failed_at=CASE WHEN NOT $3::boolean AND failures+1 >= $4 THEN clock_timestamp() END
    WHERE attempt_id=ANY($1::uuid[]) RETURNING failed_at`,[ids,code,contention,maxFailures]);
  return result.rows.filter(row=>row.failed_at!==null).length;
}

export function processCloseBatch(pool){
  return withQueue(pool,async c=>{
    // Keep claims locked across savepoint rollback. Other consumers skip these rows.
    const {rows}=await c.query(`SELECT attempt_id,group_id,assignment_id,
        extract(epoch FROM clock_timestamp()-queued_at)*1000 AS age_ms
      FROM ua_cabinet.assignment_close_jobs
      WHERE failed_at IS NULL AND available_at<=statement_timestamp()
      ORDER BY available_at,attempt_id LIMIT 256 FOR UPDATE SKIP LOCKED`);
    const groups=new Map();
    for(const row of rows){
      const key=row.assignment_id+'/'+row.group_id;
      if(!groups.has(key))groups.set(key,{...row,ids:[]});
      groups.get(key).ids.push(row.attempt_id);
    }
    const tx={client:c},done=[];
    let retried=0,quarantined=0;
    for(const key of [...groups.keys()].sort()){
      const job=groups.get(key);
      await c.query('SAVEPOINT close_assignment');
      try{
        const group=await c.query(`SELECT g.id FROM ua_private.groups g
          JOIN ua_private.assignments a ON a.group_id=g.id
          WHERE g.id=$1 AND a.id=$2 FOR SHARE OF g`,[job.group_id,job.assignment_id]);
        if(group.rowCount!==1)throw Object.assign(Error('Invalid assignment group'),{code:'INVALID_JOB'});
        await finishSubmittedAssignment(tx,job.group_id,job.assignment_id);
        done.push(...job.ids);
      }catch(error){
        await c.query('ROLLBACK TO SAVEPOINT close_assignment');
        const failed=await defer(c,job.ids,error);
        quarantined+=failed;
        retried+=job.ids.length-failed;
      }
      await c.query('RELEASE SAVEPOINT close_assignment');
    }
    if(done.length){
      const ack=await c.query('DELETE FROM ua_cabinet.assignment_close_jobs WHERE attempt_id=ANY($1::uuid[])',[done]);
      if(ack.rowCount!==done.length)throw Error('Close queue acknowledgement mismatch');
    }
    return {processed:done.length,checks:groups.size,retried,quarantined,
      oldestMs:Math.max(0,...rows.map(r=>Number(r.age_ms)))};
  });
}

// One aggregate for monitoring, never one call per student. No student data or error text.
export function readCloseQueue(pool){
  return withQueue(pool,async c=>{
    const {rows:[r]}=await c.query(`SELECT
      count(*) FILTER(WHERE failed_at IS NULL)::int AS pending,
      count(*) FILTER(WHERE failed_at IS NULL AND available_at<=statement_timestamp())::int AS ready,
      count(*) FILTER(WHERE failed_at IS NOT NULL)::int AS quarantined,
      count(*) FILTER(WHERE failed_at IS NULL AND failures>0)::int AS retries,
      extract(epoch FROM statement_timestamp()-min(queued_at) FILTER(WHERE failed_at IS NULL))*1000 AS age
      FROM ua_cabinet.assignment_close_jobs`);
    return {pending:r.pending,ready:r.ready,quarantined:r.quarantined,retries:r.retries,
      oldestMs:Math.max(0,Math.round(Number(r.age)))};
  });
}

// Explicit operator action after correcting a failed assignment. Never replay grades.
export function retryCloseAssignment(pool,assignmentId){
  return withQueue(pool,async c=>(await c.query(`UPDATE ua_cabinet.assignment_close_jobs
    SET failures=0,failed_at=NULL,last_error=NULL,available_at=clock_timestamp()
    WHERE assignment_id=$1 AND failed_at IS NOT NULL`,[assignmentId])).rowCount);
}

// A broken log sink cannot turn a committed batch into a failed job.
function notify(fn,value){
  try{Promise.resolve(fn?.(value)).catch(()=>{});}catch{}
}

export function startCloseWorker(pool,{onBatch,onError=e=>console.error('close_worker',codeOf(e)),
    onMonitor,monitorMs=5000}={}){
  if(!Number.isFinite(monitorMs)||monitorMs<250)throw RangeError('monitorMs must be at least 250');
  const counters={processed:0,checks:0,retried:0,quarantined:0,errors:0,recoveries:0,
    consecutiveErrors:0,lastError:null,lastSuccessAt:null,lastFailureAt:null,monitorErrors:0};
  let timer,running,dirty=false,stopped=false,delay=100,nextSample=0;
  const status=()=>({...counters,stopped,running:!!running});
  function schedule(ms){
    clearTimeout(timer);
    timer=setTimeout(run,ms);
    timer.unref?.();
  }
  async function pump(){
    dirty=false;
    try{
      const stats=await processCloseBatch(pool);
      if(counters.consecutiveErrors){counters.recoveries++;nextSample=0;}
      counters.consecutiveErrors=0;
      counters.lastSuccessAt=Date.now();
      if(stats.checks){
        for(const key of ['processed','checks','retried','quarantined'])counters[key]+=stats[key];
        delay=100;dirty=true;notify(onBatch,stats);
      }else delay=Math.min(delay*2,5000);
    }catch(e){
      counters.errors++;counters.consecutiveErrors++;
      counters.lastError=codeOf(e);counters.lastFailureAt=Date.now();
      delay=Math.min(30000,200*2**Math.min(8,counters.consecutiveErrors-1));
      notify(onError,e);
    }
    if(onMonitor && !stopped && (Date.now()>=nextSample || counters.consecutiveErrors===1)){
      nextSample=Date.now()+monitorMs;
      let queue=null;
      if(!counters.consecutiveErrors){
        try{queue=await readCloseQueue(pool);}catch{counters.monitorErrors++;}
      }
      notify(onMonitor,{...status(),queue,alert:!queue||queue.quarantined>0||queue.oldestMs>=10000});
    }
  }
  function run(){
    running=pump().finally(()=>{
      running=undefined;
      if(stopped)return;
      const ms=dirty?0:onMonitor?Math.min(delay,Math.max(0,nextSample-Date.now())):delay;
      schedule(counters.consecutiveErrors?delay:ms);
    });
  }
  schedule(0);
  return {
    status,
    wake(){
      if(stopped||dirty)return;
      dirty=true;
      if(!running&&!counters.consecutiveErrors)schedule(15);
    },
    async stop(){stopped=true;clearTimeout(timer);await running;},
  };
}

// Parent-side lifecycle for a local Node worker thread. The host owns the
// Worker factory and the normal shutdown handshake. Disarm before shutting down.
export function superviseCloseThread(spawn,{onRestart}={}){
  let stopped=false,timer,restarts=0,failures=0;
  function restart(code){
    if(stopped)return;
    const delayMs=Math.min(30000,200*2**Math.min(8,failures++));
    timer=setTimeout(launch,delayMs);
    notify(onRestart,{code,delayMs,restarts:++restarts});
  }
  function launch(){
    if(stopped)return;
    const started=performance.now();
    let thread;
    try{thread=spawn(restarts);}catch{restart('SPAWN_FAILED');return;}
    // Node emits exit after error. Only exit schedules the replacement.
    thread.once('error',()=>{});
    thread.once('exit',code=>{
      if(performance.now()-started>=30000)failures=0;
      restart(code);
    });
  }
  launch();
  return {stop(){stopped=true;clearTimeout(timer);},status:()=>({restarts,stopped})};
}
