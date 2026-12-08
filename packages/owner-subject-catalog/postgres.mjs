// Dedicated PostgreSQL port for the subject catalogue. Not mounted in the live API.
const login='ua_subject_gateway', caller='ua_subject_gateway_caller';
const context='SELECT session_user AS login, current_user AS role';
const add='SELECT ua_cabinet.owner_add_subject_for_clerk($1::text,$2::text,$3::uuid,$4::uuid,$5::text,$6::text) AS result';
const unavailable=()=>Object.assign(new Error('SUBJECT_DATABASE_UNAVAILABLE'),{code:'SUBJECT_DATABASE_UNAVAILABLE'});
export function createOwnerSubjectPostgresTransactor({connect}={}) {
  if(typeof connect!=='function')throw new TypeError('Dedicated connection required');
  return async (signal,run)=>{
    if(typeof run!=='function')throw new TypeError('Transaction callback required');
    signal?.throwIfAborted();
    const db=await connect(signal);
    let open=false,started=false,phase='unused';
    const check=async role=>{
      const rows=(await db.query(context)).rows;
      if(rows?.length!==1||rows[0].login!==login||rows[0].role!==role)throw unavailable();
    };
    try {
      signal?.throwIfAborted();
      await check(login);
      await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      started=true;
      await db.query("SET LOCAL statement_timeout = '4000ms'");
      await db.query("SET LOCAL lock_timeout = '1500ms'");
      await db.query("SET LOCAL idle_in_transaction_session_timeout = '12000ms'");
      await db.query('SET LOCAL ROLE ua_subject_gateway_caller');
      await check(caller);
      open=true;
      const result=await run(Object.freeze({async addForVerifiedClerk(args){
        if(!open||phase!=='unused')throw unavailable();
        phase='pending';
        signal?.throwIfAborted();
        if(args?.subjectId!=='math'||args?.title!=='Matematika'||
          typeof args.issuer!=='string'||typeof args.userId!=='string'||typeof args.actorId!=='string'||typeof args.commandKey!=='string')throw unavailable();
        const rows=(await db.query(add,[args.issuer,args.userId,args.actorId,args.commandKey,args.subjectId,args.title])).rows;
        signal?.throwIfAborted();
        if(rows?.length!==1||rows[0].result?.subjectId!=='math'||rows[0].result?.title!=='Matematika')throw unavailable();
        phase='finished';
        return {subjectId:'math',title:'Matematika'};
      }}));
      open=false;
      signal?.throwIfAborted();
      if(phase!=='finished')throw unavailable();
      const commit=await db.query('COMMIT');
      if(commit?.command!=='COMMIT')throw unavailable();
      started=false;
      return result;
    } catch(error) {
      open=false;
      if(started&&phase!=='pending')try{await db.query('ROLLBACK');}catch{}
      // When a query may still be in flight, discarding the physical session performs rollback.
      throw error;
    } finally {
      // No connection used for subject writes is returned to a shared pool.
      db.release(true);
    }
  };
}
