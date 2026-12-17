import {AsyncLocalStorage} from 'node:async_hooks';
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createMixedDraftPostgresPort} from '../../runtime/teacher-mixed-draft-postgres.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {party,provisionStaff,testClerk} from './credentials.mjs';
import {apiOrigin,studentOrigin,routes} from './requests.mjs';

const equalSafe=(a,b)=>assert.ok(isDeepStrictEqual(a,b),'synthetic fixture comparison failed');
const format='mixed-v1';
const t=markdown=>({type:'text',markdown});
const uuid=()=>randomUUID();
const phases=new AsyncLocalStorage();
const publicCodes=new Set(['NOT_FOUND','FORBIDDEN','SERVICE_UNAVAILABLE','INTERNAL_ERROR','VERSION_FROZEN',
  'IDEMPOTENCY_CONFLICT','RESOURCE_REVISION_CONFLICT','VALIDATION_ERROR']);
const sqlstate=e=>typeof e?.code==='string' && /^[A-Z0-9]{5}$/.test(e.code)?e.code:'unknown';
const mark=value=>{const p=phases.getStore();if(p&&p.trace.length<80)p.trace.push(value);};
const sqlLabel=s=>s.includes('transaction_isolation')?'mode':s.includes('clock_timestamp')?'clock':
  s.includes('staff_receipts')?'receipt':s.includes('staff_audit')?'audit':s.includes('FOR UPDATE')?'lock':
  s.includes('SET LOCAL ROLE')?'role':s.includes('draft_questions')?'rows':
  s==='COMMIT'?'commit':s==='ROLLBACK'?'rollback':'other';
async function http(label,send,status=200,expected) {
  const p={trace:[],ports:0,attempts:0,accepts:0};
  return phases.run(p,async()=>{
    let observed='unknown', code='unknown';
    try {
      const response=await send();
      observed=response.status;
      const payload=await response.json();
      if(publicCodes.has(payload?.error?.code))code=payload.error.code;
      if(!(Array.isArray(status)?status.includes(observed):status===observed)||
        (expected && code!==expected) || (observed===200 && !Object.hasOwn(payload,'data')) || (observed!==200 && Object.hasOwn(payload,'data'))) throw Error();
      return observed===200 ? payload.data : {status:observed};
    } catch {
      throw Error(JSON.stringify({phase:label,status:observed,code,...p}));
    }
  });
}
test('restricted native mixed save/reload, receipt, rollback and lock ordering', {timeout:120000},async ctx=>{
  const cluster=await createCluster(), admin=cluster.admin;
  let pool, holder;
  ctx.after(async()=>{
    try{await Promise.allSettled([holder?.end(),pool?.end()]);}finally{await cluster.close();}
  });
  const migrate=async name=>admin.query(await readFile(new URL('../../supabase/migrations/teacher-staging/'+name, import.meta.url),'utf8'));
  await cluster.installDeletion();
  await migrate('up.sql');
  await admin.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for(const table of ['group_requests','test_owners','media','assignment_media','invites','redemptions','private_starts','invite_delivery'])
    await admin.query('ALTER TABLE ua_cabinet.'+table+' OWNER TO ua_owner');
  await migrate('draft-edit/001_up.sql');
  await migrate('delete-archive/001_up.sql');
  const dburl=await createServiceLogin(cluster,'qa_mixed_draft_writer',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:dburl,max:5,application_name:'mixed-draft-native-writer',statement_timeout:9000,lock_timeout:7000});
  const statements=[];
  const measured={async connect(){
    const client=await pool.connect();
    return {async query(stmt){statements.push(stmt.text);const label=sqlLabel(stmt.text);mark(label+":start");try{const answer=await client.query(stmt);mark(label+":ok");return answer;}catch(error){mark(label+":"+sqlstate(error));throw error;}},release(discard){client.release(discard);}};
  }};
  const clerk=await testClerk();
  const teacher=await provisionStaff(admin,'Muallim','teacher');
  const foreign=await provisionStaff(admin,'Boshqa','teacher');
  const teacherToken=await clerk.sign(teacher.subject), foreignToken=await clerk.sign(foreign.subject);
  const port=createMixedDraftPostgresPort();
  let calls=0;
  const api=createCabinetApi({enabled:true,pool:measured,teacherOrigin:party,studentOrigin,apiOrigin,
    verifier:clerk.verifier,liveness:clerk.liveness,mixedDraftEnabled:true,mixedImportEnabled:true,
    mixedDraftPort:async args=>{calls++;const phase=phases.getStore();if(phase)phase.ports++;return port(Object.freeze({...args,validateStoredDraft(value){if(phase)phase.attempts++;const result=args.validateStoredDraft(value);if(phase)phase.accepts++;return result;}}));}});
  const own=routes(api,'teacher',teacherToken), other=routes(api,'teacher',foreignToken);
  const seed=await http('seed-import',()=>own.command('importTest',{title:'Mahalliy sinov',duration_seconds:120,
    questions:[{text:'Oddiy savol',options:['a','b','c','d'],correctIndex:0}]}));
  const old=await http('ordinary-read',()=>own.command('readDraft',{testId:seed.id}));
  const {questions,...meta}=old.draft;
  const {expected_revision:ignored,...record}=questions[0];
  const choices=[...'ABCDEF'].map(label=>({id:uuid(),label,blocks:[t(label)]}));
  const group={type:'matching',version:1,id:uuid(),prompt_blocks:[{type:'formula',latex:'x^2',display:'block'}],
    choices,items:[0,1,2].map(i=>({id:uuid(),position:i+1,prompt_blocks:[t('Band '+i)],correct_choice_id:choices[0].id}))};
  const draft={...meta,rows:[{id:record.id,position:record.position,record},
    {id:group.id,position:2,record:{type:'matching',version:1,id:group.id,position:2,group}}]};
  const importedDraft={...draft,title:'Yangi moslashtirish sinovi'};
  const importInput={format,draft:importedDraft};
  const importKey=uuid();
  for(const [mixedDraftEnabled,mixedImportEnabled] of [[false,true],[true,false]]){
    const disabled=createCabinetApi({enabled:true,teacherOrigin:party,studentOrigin,apiOrigin,
      verifier:clerk.verifier,liveness:clerk.liveness,mixedDraftEnabled,mixedImportEnabled,
      pool:{connect:()=>assert.fail('disabled typed import entered DB')},
      mixedDraftPort:()=>assert.fail('disabled typed import entered port')});
    await http('import-disabled',()=>routes(disabled,'teacher',teacherToken).command('importTest',importInput,importKey),404,'NOT_FOUND');
  }
  const totals=async()=> (await admin.query(`SELECT
    (SELECT count(*)::int FROM ua_private.demos) AS demos,
    (SELECT count(*)::int FROM ua_private.test_versions) AS versions,
    (SELECT count(*)::int FROM ua_cabinet.test_owners) AS owners,
    (SELECT count(*)::int FROM ua_private.draft_questions) AS questions,
    (SELECT count(*)::int FROM ua_private.staff_receipts) AS receipts,
    (SELECT count(*)::int FROM ua_private.staff_audit) AS audit`)).rows[0];
  const importBefore=await totals(), callsAtImport=calls;
  await http('import-needs-matching',()=>own.command('importTest',{format,draft:{...importedDraft,rows:draft.rows.slice(0,1)}}),422,'VALIDATION_ERROR');
  await http('import-reject-client-subject',()=>own.command('importTest',{...importInput,subjectId:'physics'}),422,'VALIDATION_ERROR');
  await admin.query("UPDATE ua_private.teacher_subject_approvals SET approved=false WHERE person_id=$1",[foreign.id]);
  await http('import-unapproved',()=>other.command('importTest',importInput),403,'FORBIDDEN');
  await admin.query("UPDATE ua_private.teacher_subject_approvals SET approved=true WHERE person_id=$1",[foreign.id]);
  assert.equal(calls,callsAtImport);
  for(const table of ['draft_questions','staff_audit','staff_receipts']){
    await admin.query(`CREATE FUNCTION ua_cabinet.reject_import() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'SYNTHETIC_IMPORT_ROLLBACK'; END; $$;
      CREATE TRIGGER reject_import BEFORE INSERT ON ua_private.${table} FOR EACH ROW EXECUTE FUNCTION ua_cabinet.reject_import()`);
    try{
      await http('import-rollback-'+table,()=>own.command('importTest',importInput,importKey),500,'INTERNAL_ERROR');
      equalSafe(await totals(),importBefore);
    }finally{
      await admin.query(`DROP TRIGGER reject_import ON ua_private.${table}; DROP FUNCTION ua_cabinet.reject_import()`);
    }
  }
  const [firstImport,duplicateImport]=await Promise.all([0,1].map(()=>http('typed-import',
    ()=>own.command('importTest',importInput,importKey))));
  equalSafe(duplicateImport,firstImport);
  const {id:newId}=firstImport;
  assert.notEqual(newId,seed.id);
  equalSafe(firstImport,{format,id:newId,revision:0});
  const afterImport=await totals();
  equalSafe(afterImport,{demos:importBefore.demos+1,versions:importBefore.versions+1,owners:importBefore.owners+1,
    questions:importBefore.questions+importedDraft.rows.length,receipts:importBefore.receipts+1,audit:importBefore.audit+1});
  const audit=(await admin.query(`SELECT a.action,a.actor_id::text,a.revision::text,r.response
    FROM ua_private.staff_audit a JOIN ua_private.staff_receipts r ON r.key=a.command_key AND r.actor_id=a.actor_id
    WHERE a.target_id=$1`,[newId])).rows;
  equalSafe(audit,[{action:'importTest',actor_id:teacher.id,revision:'0',response:firstImport}]);
  await http('import-key-conflict',()=>own.command('importTest',{format,draft:{...importedDraft,duration_seconds:121}},importKey),409,'IDEMPOTENCY_CONFLICT');
  equalSafe(await http('reopen-import',()=>own.command('readDraft',{format,testId:newId})),{...firstImport,draft:importedDraft});
  await http('foreign-import-read',()=>other.command('readDraft',{format,testId:newId}),404,'NOT_FOUND');
  await http('ordinary-import-read-denied',()=>own.command('readDraft',{testId:newId}),422,'VALIDATION_ERROR');
  await http('import-publish-denied',()=>own.command('publishTest',{testId:newId}),422,'VALIDATION_ERROR');
  equalSafe(await totals(),afterImport);
  await http('edit-import',()=>own.command('updateDraft',{format,testId:newId,expectedRevision:0,draft:{...importedDraft,duration_seconds:150}}));
  const importEdited=await http('reopen-edited-import',()=>own.command('readDraft',{format,testId:newId}));
  equalSafe(importEdited,{format,id:newId,revision:1,draft:{...importedDraft,duration_seconds:150}});
  await admin.query('INSERT INTO ua_cabinet.test_archive(version_id,archived_by) VALUES($1,$2)',[newId,teacher.id]);
  await http('archive-blocks-import-replay',()=>own.command('importTest',importInput,importKey),404,'NOT_FOUND');
  calls=0;
  const input=(revision,duration=120)=>({format,testId:seed.id,expectedRevision:revision,draft:{...draft,duration_seconds:duration}});
  const reload=()=>http('typed-reload',()=>own.command('readDraft',{format,testId:seed.id}));
  const snapshot=async()=>({
    version:(await admin.query('SELECT revision,wire,status,published_snapshot FROM ua_private.test_versions WHERE id=$1',[seed.id])).rows,
    rows:(await admin.query('SELECT id,position,record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position',[seed.id])).rows,
    history:(await admin.query("SELECT key,payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key LIKE '%/staging/updateDraft/mixed-v1/%' AND response->>'id'=$2 ORDER BY key",[teacher.id,seed.id])).rows,
    audit:(await admin.query("SELECT command_key,actor_id::text,action,target_id::text,revision::text,at_ms::text FROM ua_private.staff_audit WHERE target_id=$1 ORDER BY command_key",[seed.id])).rows,
  });
  const assertAudit=(state,revisions)=>{
    assert.equal(state.history.length,revisions.length);
    const auditByKey=new Map(state.audit.map(row=>[row.command_key,row]));
    assert.equal(state.audit.length,before.audit.length+revisions.length);
    for(const row of before.audit) equalSafe(auditByKey.get(row.command_key),row);
    const observed=state.history.map(receipt=>{
      const audit=auditByKey.get(receipt.key);
      assert.ok(audit,'fresh receipt requires exactly one audit');
      equalSafe({actor:audit.actor_id,action:audit.action,target:audit.target_id,revision:audit.revision},
        {actor:teacher.id,action:'updateDraft',target:seed.id,revision:String(receipt.response.revision)});
      assert.ok(/^[1-9][0-9]*$/.test(audit.at_ms));
      return receipt.response.revision;
    });
    equalSafe(observed.sort((a,b)=>a-b),revisions);
  };

  await http('foreign-denial',()=>other.command('readDraft',{format,testId:seed.id}),404,'NOT_FOUND');
  await http('foreign-denial',()=>other.command('updateDraft',input(old.revision)),404,'NOT_FOUND');
  assert.equal(calls,0);
  const check=await pool.connect();
  try{
    await check.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await assert.rejects(port({action:'readDraft',tx:{client:check,personIds:[teacher.id]},actorId:teacher.id,
      testId:seed.id,subjectId:'physics',lockedRevision:old.revision,validateStoredDraft:()=>assert.fail('wrong role')}),{status:503});
    await check.query('ROLLBACK');
    await check.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    await check.query('SET LOCAL ROLE ua_cabinet_stage');
    await assert.rejects(port({action:'readDraft',tx:{client:check,personIds:[teacher.id]},actorId:teacher.id,
      testId:seed.id,subjectId:'physics',lockedRevision:old.revision,validateStoredDraft:()=>assert.fail('wrong isolation')}),{status:503});
  }finally{await check.query('ROLLBACK');check.release();}

  const before=await snapshot();
  for(const [table,trigger] of [['draft_questions','fail_new_row'],['staff_receipts','fail_receipt'],['staff_audit','fail_audit']]){
    await admin.query(`CREATE FUNCTION ua_cabinet.${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'SYNTHETIC_ROLLBACK'; END; $$;
      CREATE TRIGGER ${trigger} BEFORE INSERT ON ua_private.${table}
      FOR EACH ROW EXECUTE FUNCTION ua_cabinet.${trigger}()`);
    statements.length=0;
    try{
      await http(table==='staff_audit'?'audit-rollback':table==='staff_receipts'?'receipt-rollback':'row-rollback',()=>own.command('updateDraft',input(old.revision),uuid()),500,'INTERNAL_ERROR');
      assert.ok(statements.some(sql=>/DELETE FROM ua_private.draft_questions/.test(sql)));
      if(table!=='draft_questions')assert.ok(statements.some(sql=>/INSERT INTO ua_private.draft_questions/.test(sql)));
      if(table==='staff_receipts')assert.ok(statements.some(sql=>/INSERT INTO ua_private.staff_audit/.test(sql)));
      assert.ok(statements.includes('ROLLBACK'));
      equalSafe(await snapshot(),before);
    }finally{
      await admin.query(`DROP TRIGGER ${trigger} ON ua_private.${table}; DROP FUNCTION ua_cabinet.${trigger}()`);
    }
  }

  // Hold the version on a separate physical lease so overlap is observed,
  // rather than inferred from Promise.all scheduling.
  holder=new pg.Client({connectionString:cluster.adminUrl,application_name:'mixed-draft-native-holder'});
  await holder.connect();
  const held=(await holder.query('SELECT pg_backend_pid() pid')).rows[0].pid;
  const runBlocked=async operations=>{
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM ua_private.test_versions WHERE id=$1 FOR UPDATE',[seed.id]);
    const pending=operations.map(fn=>Promise.resolve().then(fn));
    for(const p of pending) void p.catch(()=>{});
    try{
      const limit=Date.now()+3500;
      for(;;){
        const waiting=(await admin.query(`SELECT pid,pg_blocking_pids(pid) blockers FROM pg_stat_activity
          WHERE application_name='mixed-draft-native-writer' AND wait_event_type='Lock'`)).rows;
        if(waiting.length===2 && waiting.some(w=>w.blockers.includes(held))) break;
        assert.ok(Date.now()<limit,'two restricted requests did not overlap behind held version');
        await delay(20);
      }
    }finally{await holder.query('COMMIT');}
    return Promise.all(pending);
  };
  const key=uuid(), first=input(old.revision);
  const result=(revision)=>({format,id:seed.id,revision});
  equalSafe(await runBlocked([()=>http('same-key-save',()=>own.command('updateDraft',first,key)),()=>http('same-key-save',()=>own.command('updateDraft',first,key))]),
    [result(old.revision+1),result(old.revision+1)]);
  equalSafe(await reload(),{...result(old.revision+1),draft});
  const saved=await snapshot();
  assertAudit(saved,[old.revision+1]);
  await http('key-conflict',()=>own.command('updateDraft',input(old.revision,121),key),409,'IDEMPOTENCY_CONFLICT');
  await http('stale-revision',()=>own.command('updateDraft',input(old.revision),uuid()),409,'RESOURCE_REVISION_CONFLICT');
  equalSafe(await snapshot(),saved);
  const competed=await runBlocked([()=>http('distinct-key-first',()=>own.command('updateDraft',input(old.revision+1,130),uuid()),[200,409]),
    ()=>http('distinct-key-second',()=>own.command('updateDraft',input(old.revision+1,140),uuid()),[200,409])]);
  equalSafe(competed.map(x=>x.status??200).sort(),[200,409]);
  assert.equal((await reload()).revision,old.revision+2);
  assertAudit(await snapshot(),[old.revision+1,old.revision+2]);

  const snapshotKind=async()=> (await admin.query("SELECT CASE WHEN published_snapshot IS NULL THEN 'sql-null' ELSE jsonb_typeof(published_snapshot) END AS kind FROM ua_private.test_versions WHERE id=$1",[seed.id])).rows[0].kind;
  assert.equal(await snapshotKind(),'sql-null');
  assert.equal((await admin.query("UPDATE ua_private.test_versions SET published_snapshot='null'::jsonb,revision=revision+1,wire=jsonb_set(wire,'{revision}',to_jsonb(revision+1),false) WHERE id=$1",[seed.id])).rowCount,1);
  const jsonNullBefore=await reload();
  assert.equal(jsonNullBefore.revision,old.revision+3);
  assert.equal(await snapshotKind(),'null');
  equalSafe(await http('jsonb-null-save',()=>own.command('updateDraft',input(jsonNullBefore.revision,150),uuid())),
    result(jsonNullBefore.revision+1));
  assert.equal((await reload()).draft.duration_seconds,150);
  assert.equal(await snapshotKind(),'null');
  assertAudit(await snapshot(),[old.revision+1,old.revision+2,jsonNullBefore.revision+1]);
  const publishedSeed=await http('published-seed',()=>own.command('importTest',{title:'Alohida sinov',duration_seconds:120,
    questions:[{text:'Oddiy savol',options:['a','b','c','d'],correctIndex:0}]}));
  await http('publish-separate',()=>own.command('publishTest',{testId:publishedSeed.id}));
  const publishedState=async()=> (await admin.query("SELECT revision,status,jsonb_typeof(published_snapshot) AS kind FROM ua_private.test_versions WHERE id=$1",[publishedSeed.id])).rows[0];
  const frozen=await publishedState(), beforeFrozen=calls;
  assert.equal(frozen.status,'published');
  assert.equal(frozen.kind,'object');
  statements.length=0;
  await http('published-read-denial',()=>own.command('readDraft',{format,testId:publishedSeed.id}),409,'VERSION_FROZEN');
  await http('published-save-denial',()=>own.command('updateDraft',{...input(Number(frozen.revision)),testId:publishedSeed.id},uuid()),409,'VERSION_FROZEN');
  assert.equal(calls,beforeFrozen);
  assert.ok(!statements.some(sql=>/staff_receipts|DELETE FROM ua_private.draft_questions|UPDATE ua_private.test_versions/.test(sql)));
  equalSafe(await publishedState(),frozen);

  await admin.query('INSERT INTO ua_cabinet.test_archive(version_id,archived_by) VALUES($1,$2)',[seed.id,teacher.id]);
  const archived=await snapshot(), callsBefore=calls;
  await http('archive-denial',()=>own.command('readDraft',{format,testId:seed.id}),404,'NOT_FOUND');
  await http('archive-denial',()=>own.command('updateDraft',input(old.revision),key),404,'NOT_FOUND');
  assert.equal(calls,callsBefore);
  equalSafe(await snapshot(),archived);

  // Owner decision 2026-12-17: an unassigned mixed draft is deleted like an ordinary one, rows and all.
  const spare=await http('typed-import-for-delete',()=>own.command('importTest',importInput,uuid()));
  const count=async(table,column)=>(await admin.query(`SELECT count(*)::int n FROM ${table} WHERE ${column}=$1`,[spare.id])).rows[0].n;
  assert.ok(await count('ua_private.draft_questions','version_id')>0);
  equalSafe(await http('typed-delete',()=>own.command('deleteTest',{testId:spare.id},uuid())),{id:spare.id,outcome:'deleted'});
  for(const [table,column] of [['ua_private.draft_questions','version_id'],['ua_private.test_versions','id'],['ua_cabinet.test_owners','version_id']])
    assert.equal(await count(table,column),0,table+' keeps nothing of the deleted draft');
  await http('typed-delete-gone',()=>own.command('readDraft',{format,testId:spare.id}),404,'NOT_FOUND');
});
