import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,routes,studentOrigin} from './requests.mjs';
import {createTeacherStagingApi} from '../../runtime/teacher-staging-api.mjs';
import {earlyCloseInstalled,isEarlyClosed,lockEarlyCloseSubmit,closeCompletedAssignment} from '../../runtime/assignment-early-close.mjs';
import {matchingAppendPilot} from '../../runtime/teacher-matching-append-pilot.mjs';
import {publishMatchingInTransaction,assignMatchingInTransaction} from '../../runtime/teacher-staging-content.mjs';
import {runMixedStagingAttempt} from '../../runtime/teacher-mixed-attempts.mjs';

test('early-close helper and actual ordinary/mixed submit versus enroll ordering',{timeout:240000},async t=>{
  const cluster=await createCluster(),db=cluster.admin;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  const migration=async name=>db.query(await readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8'));
  await cluster.installDeletion();
  await migration('teacher-staging/up.sql');
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for(const table of ['group_requests','test_owners','media','assignment_media','invites','redemptions','private_starts','invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.'+table+' OWNER TO ua_owner');
  await migration('teacher-staging/draft-edit/001_up.sql');
  await migration('teacher-staging/delete-archive/001_up.sql');
  await migration('assignment-early-close/001_up.sql');
  const review=await readFile(new URL('../../supabase/proposals/teacher-mixed-attempts.review.sql',import.meta.url),'utf8');
  await db.query("SET ua.review_matching_attempts_install='isolated-fixture';"+review);
  const database=await createServiceLogin(cluster,'qa_early_close',[{role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:database,max:4,statement_timeout:12000,lock_timeout:9000});
  const clerk=await testClerk(),staff=await provisionStaff(db,'Ustoz','teacher');
  const one=await provisionStudent(db,'Birinchi','0100000123',70000123,{clerk});
  const two=await provisionStudent(db,'Ikkinchi','0100000124',70000124,{clerk});
  const api=createTeacherStagingApi({enabled:true,pool,teacherOrigin:party,studentOrigin,apiOrigin,verifier:clerk.verifier,liveness:clerk.liveness});
  const teacher=routes(api,'teacher',await clerk.sign(staff.subject)),student=routes(api,'student',one.token),other=routes(api,'student',two.token);
  const group=await good(teacher.command('createGroup',{name:'Guruh',subjectId:'physics'}));
  for(const p of [one,two])await good(teacher.command('addMember',{groupId:group.id,univeracademy_id:p.cabinetId}));
  const draft=await good(teacher.command('importTest',{title:'Test',questions:[{text:'Savol',options:['A','B','C','D'],correctIndex:1}]}));
  await good(teacher.command('publishTest',{testId:draft.id}));
  const a=await good(teacher.command('assignTest',{groupId:group.id,testId:draft.id}));
  const x=await good(student.command('startAttempt',{assignmentId:a.id}));
  await good(student.command('submitAttempt',{attemptId:x.id}));
  const check=async fn=>{const client=await pool.connect();try{
    await client.query('BEGIN');await client.query('SET LOCAL ROLE ua_cabinet_stage');
    assert.equal((await client.query('SELECT current_user')).rows[0].current_user,'ua_cabinet_stage');
    const tx={client,personIds:[one.id],now:Date.now()};
    await fn(tx);await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}};
  await check(async tx=>{
    assert.equal(await earlyCloseInstalled(tx),true);
    assert.equal(await lockEarlyCloseSubmit(tx,one.id,x.id,true),group.id);
    assert.equal(await closeCompletedAssignment(tx,group.id,a.id),false);
    assert.equal(await isEarlyClosed(tx,a.id),false);
    await assert.rejects(check(async waiter=>{
      await lockEarlyCloseSubmit(waiter,one.id,x.id,true);
    }),{code:'MEMBERSHIP_BUSY'});
  });
  const y=await good(other.command('startAttempt',{assignmentId:a.id}));
  await good(other.command('submitAttempt',{attemptId:y.id}));
  await check(async tx=>{
    assert.equal(await lockEarlyCloseSubmit(tx,one.id,x.id,true),group.id);
    assert.equal(await closeCompletedAssignment(tx,group.id,a.id),true);
    assert.equal(await isEarlyClosed(tx,a.id),true);
    assert.equal(await closeCompletedAssignment(tx,group.id,a.id),false);
  });
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.assignment_early_closures')).rows[0].n,1);
  assert.equal((await db.query("SELECT record#>>'{admission,closesAt}' value FROM ua_private.assignments WHERE id=$1",[a.id])).rows[0].value,String(a.closesAt));
  await check(async tx=>{
    assert.equal(await isEarlyClosed(tx,a.id),true);
    assert.equal(await lockEarlyCloseSubmit(tx,one.id,x.id,false),null);
  });

  // Instrument only real driver calls to pause a known transaction AFTER it acquires
  // the exclusive group row. No time-based ordering assumptions or fake SQL results.
  let hold=null,observe=null;
  const gatedPool={async connect(){
    const client=await pool.connect();
    return {release:discard=>client.release(discard),async query(statement){
      const sql=typeof statement==='string'?statement:statement.text;
      if(observe?.(sql,client.processID))observe=null;
      const result=await client.query(statement);
      if(hold?.matches(sql)){
        const own=hold;hold=null;own.entered(client.processID);await own.wait;
      }
      return result;
    }};
  }};
  const pause=matches=>{
    let entered,release;
    const ready=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
    assert.equal(hold,null);hold={matches,entered,wait};
    return {ready,release};
  };
  async function bounded(p){
    return Promise.race([p,delay(6500).then(()=>{throw Error('expected real SQL boundary was not reached');})]);
  }
  const groupRowLock=sql=>sql.includes('SELECT status FROM ua_private.groups WHERE id=$1 FOR UPDATE');
  const submitLock=sql=>sql.includes('FOR UPDATE OF g NOWAIT');
  const config={enabled:true,pool:gatedPool,teacherOrigin:party,studentOrigin,apiOrigin,verifier:clerk.verifier,liveness:clerk.liveness,
    earlyCloseEnabled:true,...matchingAppendPilot({UA_MATCHING_DRAFT_AUTHORING:'true'}),
    mixedPublishEnabled:true,mixedPublishPort:publishMatchingInTransaction,mixedAssignEnabled:true,mixedAssignPort:assignMatchingInTransaction,
    mixedAttemptEnabled:true,mixedAttemptPort:runMixedStagingAttempt};
  const raceApi=createTeacherStagingApi(config);
  const raceTeacher=routes(raceApi,'teacher',await clerk.sign(staff.subject));
  let studentNumber=200;
  async function learner(){
    const n=studentNumber++;
    const p=await provisionStudent(db,'Sinov '+n,String(100000000+n).padStart(10,'0'),70000000+n,{clerk});
    return {...p,route:routes(raceApi,'student',p.token)};
  }
  const format='mixed-v1',text=markdown=>({type:'text',markdown});
  async function raceFixture(mixed){
    const current=await learner(),late=await learner();
    const g=await good(raceTeacher.command('createGroup',{name:'Race '+studentNumber,subjectId:'physics'}));
    await good(raceTeacher.command('addMember',{groupId:g.id,univeracademy_id:current.cabinetId}));
    const d=await good(raceTeacher.command('importTest',{title:'Race '+studentNumber,duration_seconds:300,questions:[{text:'Savol',options:['A','B','C','D'],correctIndex:1}]}));
    let assignment;
    if(mixed){
      const choices=[...'ABCDEF'].map(label=>({id:randomUUID(),label,blocks:[text(label)]}));
      const matching={type:'matching',version:1,id:randomUUID(),prompt_blocks:[text('Moslashtiring')],choices,
        items:[1,2,3].map(position=>({id:randomUUID(),position,prompt_blocks:[text('Savol '+position)],correct_choice_id:choices[0].id}))};
      const appended=await good(raceTeacher.command('appendMatching',{format,testId:d.id,expectedRevision:d.revision,group:matching}));
      const published=await good(raceTeacher.command('publishMatching',{format,testId:d.id,expectedRevision:appended.revision}));
      assignment=await good(raceTeacher.command('assignMatching',{format,testId:d.id,groupId:g.id,expectedRevision:published.revision}));
    }else{
      await good(raceTeacher.command('publishTest',{testId:d.id}));
      assignment=await good(raceTeacher.command('assignTest',{groupId:g.id,testId:d.id}));
    }
    const attempt=await good(current.route.command('startAttempt',{assignmentId:assignment.id,...(mixed?{format}:{})}));
    const key=randomUUID();
    const submit=()=>current.route.command('submitAttempt',{attemptId:attempt.id,...(mixed?{format}:{})},key);
    const join=()=>raceTeacher.command('addMember',{groupId:g.id,univeracademy_id:late.cabinetId});
    const state=async()=> (await db.query(`SELECT EXISTS(SELECT 1 FROM ua_cabinet.assignment_early_closures WHERE assignment_id=$1) AS closed,
      EXISTS(SELECT 1 FROM ua_private.grants WHERE assignment_id=$1 AND person_id=$2) AS granted,
      (SELECT record#>>'{admission,closesAt}' FROM ua_private.assignments WHERE id=$1) AS deadline`,[assignment.id,late.id])).rows[0];
    return {submit,join,state,deadline:String(assignment.closesAt)};
  }
  for(const mixed of [false,true]){
    await t.test(`${mixed?'mixed':'ordinary'}: submit wins, actual enroll waits then gets no grant`,async()=>{
      const f=await raceFixture(mixed),p=pause(submitLock);
      let joining;
      const submitting=good(f.submit());void submitting.catch(()=>{});
      try{
        const holder=await bounded(p.ready);
        let waiting;
        const waitingPid=new Promise(resolve=>{waiting=resolve;});
        observe=(sql,pid)=>{if(!groupRowLock(sql))return false;waiting(pid);return true;};
        joining=good(f.join());void joining.catch(()=>{});
        const waiter=await bounded(waitingPid),until=Date.now()+4500;
        for(;;){
          const {blocked}=(await db.query('SELECT $1::int=ANY(pg_blocking_pids($2::int)) AS blocked',[holder,waiter])).rows[0];
          if(blocked)break;
          assert.ok(Date.now()<until,'enrollment must wait for actual submit group lock');await delay(20);
        }
      }finally{p.release();observe=null;hold=null;await Promise.allSettled([submitting,...(joining?[joining]:[])]);}
      await submitting;await joining;
      assert.deepEqual(await f.state(),{closed:true,granted:false,deadline:f.deadline});
    });
    await t.test(`${mixed?'mixed':'ordinary'}: enroll wins, actual submit retries without closing`,async()=>{
      const f=await raceFixture(mixed),p=pause(groupRowLock),joining=good(f.join());void joining.catch(()=>{});
      try{
        await bounded(p.ready);
        const response=await bounded(f.submit());
        assert.equal(response.status,409);assert.equal((await response.json()).error.code,'MEMBERSHIP_BUSY');
      }finally{p.release();hold=null;await Promise.allSettled([joining]);}
      await joining;await good(f.submit());
      assert.deepEqual(await f.state(),{closed:false,granted:true,deadline:f.deadline});
    });
  }
});
