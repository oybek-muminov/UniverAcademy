import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {runMixedStagingAttempt} from '../../runtime/teacher-mixed-attempts.mjs';
import {matchingAttemptSchemaReady} from '../../runtime/teacher-matching-schema.mjs';
import {matchingAppendPilot} from '../../runtime/teacher-matching-append-pilot.mjs';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createMixedDraftPostgresPort} from '../../runtime/teacher-mixed-draft-postgres.mjs';
import {assignMatchingInTransaction,assignOwnerMixedInTransaction,publishMatchingInTransaction,requireOwnedTest} from '../../runtime/teacher-staging-content.mjs';
import {createClerkVerifier,requireLiveClerk} from '../../supabase/functions/univeracademy-api/clerk-auth.ts';
import {createClerkPersonTransactions} from '../../supabase/functions/univeracademy-api/teacher-browser-pilot-postgres.ts';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,routes,studentOrigin} from './requests.mjs';

test('real loopback PostgreSQL publishes, assigns, attempts, grades and expires a 32+3 graph exam',{timeout:120000},async ctx=>{
  const cluster=await createCluster(),admin=cluster.admin;
  let pool;
  ctx.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  const migration=async name=>admin.query(await readFile(new URL('../../supabase/migrations/teacher-staging/'+name,import.meta.url),'utf8'));
  await cluster.installDeletion();
  await migration('up.sql');
  await admin.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for(const table of ['group_requests','test_owners','media','assignment_media','invites','redemptions','private_starts','invite_delivery'])
    await admin.query('ALTER TABLE ua_cabinet.'+table+' OWNER TO ua_owner');
  await migration('draft-edit/001_up.sql');
  await migration('delete-archive/001_up.sql');
  const review=await readFile(new URL('../../supabase/proposals/teacher-mixed-attempts.review.sql',import.meta.url),'utf8');
  await assert.rejects(admin.query(review),/isolated fixture only/);
  // Verify the exact forward proposal from a replay of the deployed baseline.
  // A drifted trigger must refuse it; the successful preflight is rolled back
  // before the independent A–F compatibility and unified lifecycle scenarios.
  const forward=await readFile(new URL('../../supabase/proposals/teacher-unified-attempts-forward.review.sql',import.meta.url),'utf8');
  await admin.query('BEGIN');
  try {
    await admin.query('ALTER TABLE ua_private.attempts DISABLE TRIGGER immutable_history');
    await assert.rejects(admin.query(forward),/exact reviewed legacy baseline/);
  } finally { await admin.query('ROLLBACK'); }
  await admin.query('BEGIN');
  try {
    await admin.query(forward);
    assert.equal(await matchingAttemptSchemaReady({client:admin},{unified:true}),true);
  } finally { await admin.query('ROLLBACK'); }
  assert.equal(await matchingAttemptSchemaReady({client:admin},{unified:true}),false);


  const url=await createServiceLogin(cluster,'qa_matching_publication',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:url,max:3,statement_timeout:10000,lock_timeout:7000});
  const clerk=await testClerk(),teacher=await provisionStaff(admin,'Synthetic','teacher');
  // The two local Windows runtimes can round the system clock differently.
  // Calibrate the synthetic verifier's clock to this disposable cluster, not to an arbitrary timestamp.
  if(process.platform==='win32'){
    let drift=0;
    for(let i=0;i<16;i++){
      const before=Date.now();
      const at=Number((await admin.query("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::text AS t")).rows[0].t);
      drift=Math.max(drift,at-before);
      await new Promise(resolve=>setTimeout(resolve,3));
    }
    assert.ok(drift<=100,'unexpected fixture clock offset: '+drift);
    clerk.verifier.now=()=>Date.now()+drift+2;
  }
  const token=await clerk.sign(teacher.subject);
  const config={enabled:true,pool,teacherOrigin:party,studentOrigin,apiOrigin,
    verifier:clerk.verifier,liveness:clerk.liveness,mixedDraftEnabled:true,mixedAppendEnabled:true,allowLegacyTelegram:true,
    mixedDraftPort:createMixedDraftPostgresPort(),mixedPublishEnabled:true,mixedPublishPort:publishMatchingInTransaction};
  // The Windows fixture can observe the Node clock a tick behind PostgreSQL.
  // Exercise the public retry contract with the exact same request, never bypass its checks.
  function withExactRetry(api){
    return {async fetch(req){
      for(let n=0;;n++){
        const response=await api.fetch(req.clone());
        if(n===4||![401,503].includes(response.status))return response;
        const code=(await response.clone().json()).error?.code;
        if(!['SESSION_REVOKED','SERVICE_UNAVAILABLE'].includes(code))return response;
        await response.body?.cancel();
        await new Promise(resolve=>setTimeout(resolve,13+n*9));
      }
    }};
  }
  const api=withExactRetry(createCabinetApi(config));
  const own=routes(api,'teacher',token);
  const seed=await good(own.command('importTest',{title:'Synthetic 32+3',duration_seconds:12,
    questions:Array.from({length:32},(_,n)=>({text:'Question '+(n+1),options:['A','B','C','D'],correctIndex:0}))}));
  const format='mixed-v1', graph=randomUUID(), testId=seed.id;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XEWQAAAAASUVORK5CYII=','base64');
  await admin.query('INSERT INTO ua_cabinet.media(id,teacher_id,png) VALUES ($1,$2,$3)',[graph,teacher.id,png]);
  const readRows=async()=> (await admin.query('SELECT id,position,record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position',[testId])).rows;
  const before=await readRows();
  assert.equal(before.length,32);
  const text=markdown=>({type:'text',markdown});
  const choices=[...'ABCDEF'].map(label=>({id:randomUUID(),label,blocks:[text(label)]}));
  const group={type:'matching',version:1,id:randomUUID(),prompt_blocks:[text('Graph prompt'),{type:'image',asset_id:graph,alt:'Synthetic graph'}],
    choices,items:[1,2,3].map(position=>({id:randomUUID(),position,prompt_blocks:[text('Item '+position)],correct_choice_id:choices[0].id}))};
  const append={format,testId,expectedRevision:seed.revision,group};
  const pilot=matchingAppendPilot({UA_MATCHING_APPEND_PILOT:JSON.stringify({teacherId:teacher.id,testId})});
  const {mixedPublishEnabled,mixedPublishPort,...base}=config;
  const pilotApi=withExactRetry(createCabinetApi({...base,...pilot}));
  const pilotStaff=routes(pilotApi,'teacher',token);
  const differentTeacher=await provisionStaff(admin,'Unselected synthetic teacher','teacher');
  const otherStaff=routes(pilotApi,'teacher',await clerk.sign(differentTeacher.subject));
  assert.equal((await good(pilotStaff.dashboard())).matchingAppendTestId,testId);
  assert.equal((await good(otherStaff.dashboard())).matchingAppendTestId,undefined);
  assert.equal((await otherStaff.command('appendMatching',append)).status,404);
  assert.equal((await pilotStaff.command('appendMatching',{...append,testId:randomUUID()})).status,404);
  assert.equal((await pilotStaff.command('updateDraft',{format,testId})).status,404);
  assert.equal((await pilotStaff.command('publishMatching',{format,testId})).status,404);
  const appendKey=randomUUID();
  const added=await good(pilotStaff.command('appendMatching',append,appendKey));
  assert.deepEqual([added.firstNumber,added.lastNumber],[33,35]);
  assert.deepEqual(await good(pilotStaff.command('appendMatching',append,appendKey)),added);
  const rows=await readRows();
  assert.deepEqual(rows.slice(0,32),before);
  assert.equal(rows.length,33);
  const opened=await good(pilotStaff.command('readDraft',{format,testId}));
  assert.deepEqual(opened.draft.rows.at(-1).record.group,group);
  // Broad authoring still uses teacher authentication, subject, draft ownership and the same version lock.
  const broad=matchingAppendPilot({UA_MATCHING_DRAFT_AUTHORING:'true'});
  const broadApi=withExactRetry(createCabinetApi({...base,...broad}));
  const broadStaff=routes(broadApi,'teacher',token);
  const broadOther=routes(broadApi,'teacher',await clerk.sign(differentTeacher.subject));
  for(const staff of [broadStaff,broadOther])assert.equal((await good(staff.dashboard())).matchingDraftAuthoringEnabled,true);
  assert.equal((await broadOther.command('readDraft',{format,testId})).status,404);
  assert.equal((await broadOther.command('appendMatching',append)).status,404);
  assert.equal((await broadOther.command('removeMatching',{format,testId,expectedRevision:added.revision,groupId:group.id})).status,404);
  assert.equal((await pilotStaff.command('removeMatching',{format,testId,expectedRevision:added.revision,groupId:group.id})).status,404);
  const short=await good(broadStaff.command('importTest',{title:'Brand new synthetic test',duration_seconds:300,
    questions:[{text:'Keep ordinary question exactly',options:['A','B','C','D'],correctIndex:0}]}));
  const shortRows=async()=> (await admin.query('SELECT id,position,record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position',[short.id])).rows;
  const ordinaryOnly=await shortRows();
  const shortAppend={...append,testId:short.id,expectedRevision:short.revision};
  const shortAdded=await good(broadStaff.command('appendMatching',shortAppend));
  assert.deepEqual([shortAdded.firstNumber,shortAdded.lastNumber],[2,4]);
  const tentative={format,testId:short.id,expectedRevision:shortAdded.revision,groupId:group.id};
  assert.equal((await broadStaff.command('removeMatching',{...tentative,groupId:ordinaryOnly[0].id})).status,409);
  assert.equal((await broadStaff.command('removeMatching',{...tentative,expectedRevision:short.revision})).status,409);
  assert.equal((await broadStaff.command('publishMatching',{format,testId:short.id})).status,404);
  const removeKey=randomUUID();
  const removed=await good(broadStaff.command('removeMatching',tentative,removeKey));
  assert.equal(removed.revision,shortAdded.revision+1);
  assert.deepEqual(await good(broadStaff.command('removeMatching',tentative,removeKey)),removed);
  assert.deepEqual(await shortRows(),ordinaryOnly);
  assert.deepEqual(await readRows(),rows);
  assert.equal((await good(broadStaff.command('readDraft',{testId:short.id}))).revision,removed.revision);

  // Unified editor performs a revision-checked delta, not a rewrite of the original questions.
  const unifiedOptions=matchingAppendPilot({UA_UNIFIED_EDITOR_AUTHORING:'true'});
  const unifiedApi=withExactRetry(createCabinetApi({...base,...unifiedOptions}));
  const unified=routes(unifiedApi,'teacher',token);
  const unifiedOutside=routes(unifiedApi,'teacher',await clerk.sign(differentTeacher.subject));
  assert.equal((await good(unified.dashboard())).unifiedEditorAuthoringEnabled,true);
  const seed2=await good(unified.command('importTest',{title:'Unified synthetic exam',duration_seconds:120,
    questions:Array.from({length:32},(_,n)=>({text:'Old '+(n+1),options:['A','B','C','D'],correctIndex:0}))}));
  const storage=async()=> (await admin.query('SELECT ctid::text,id,position,record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position',[seed2.id])).rows;
  const oldRows=await storage();
  const currentDraft=await good(unified.command('readDraft',{format,testId:seed2.id}));
  const flexible={...group,id:randomUUID(),choices:choices.slice(0,3),items:Array.from({length:6},(_,i)=>({
    id:randomUUID(),position:i+1,prompt_blocks:[text('Item '+(i+1))],correct_choice_id:choices[0].id}))};
  const matchingRow={type:'matching',version:1,id:flexible.id,position:33,group:flexible};
  const writtenRow={type:'written',version:1,id:randomUUID(),position:34,prompt_blocks:[],parts:[
    {id:randomUUID(),label:'a',prompt_blocks:[text('Pair')],fields:[
      {id:randomUUID(),label:'Object',mode:'number',unit:'cm',accepted:['10,5']},
      {id:randomUUID(),label:'Image',mode:'number',unit:'cm',accepted:['21']}]},
    {id:randomUUID(),label:'b',prompt_blocks:[text('Direction')],fields:[
      {id:randomUUID(),label:'',mode:'text',unit:'',accepted:['Right']}]}
  ]};
  const draft={...currentDraft.draft,rows:[...currentDraft.draft.rows,...[matchingRow,writtenRow].map(record=>({id:record.id,position:record.position,record}))]};
  const change={format,testId:seed2.id,expectedRevision:currentDraft.revision,draft};
  assert.equal((await unifiedOutside.command('updateDraft',change)).status,404);
  const changeKey=randomUUID();
  const result=await good(unified.command('updateDraft',change,changeKey));
  assert.equal(result.revision,currentDraft.revision+1);
  assert.deepEqual(await good(unified.command('updateDraft',change,changeKey)),result);
  assert.equal((await unified.command('updateDraft',change)).status,409);
  assert.deepEqual((await storage()).slice(0,32),oldRows);
  assert.deepEqual((await good(unified.command('readDraft',{format,testId:seed2.id}))).draft.rows,draft.rows);
  const writtenOnly={...draft,title:'New synthetic written exam',rows:[{id:writtenRow.id,position:1,record:{...writtenRow,position:1}}]};
  const typedImport=await good(unified.command('importTest',{format,subjectId:'physics',draft:writtenOnly}));
  assert.equal((await good(unified.command('readDraft',{format,testId:typedImport.id}))).draft.rows[0].record.type,'written');
  const syntheticProof=await createClerkVerifier(clerk.verifier)(token);
  const runner=createClerkPersonTransactions({pool,verifier:clerk.verifier});
  const stage=(callback)=>runner.run(syntheticProof,new AbortController().signal,async scope=>{
    const lease=await requireLiveClerk(syntheticProof,await scope.clock(),clerk.liveness);
    scope.restrictLease(lease);
    const initial=(await scope.tx.client.query({text:'SELECT current_user::text AS role',values:[]})).rows[0].role;
    await scope.tx.client.query({text:'SET LOCAL ROLE ua_cabinet_stage',values:[]});
    const result=await callback(scope.tx,{personId:teacher.id,role:'teacher',approvedSubjectIds:['physics']});
    await scope.tx.client.query({text:"SELECT set_config('role',$1,true)",values:[initial]});
    return result;
  });
  const input={format,testId,expectedRevision:added.revision};
  const key=randomUUID();
  const run=(body=input,idempotencyKey=key)=>good(own.command('publishMatching',body,idempotencyKey));
  const info=async()=> (await admin.query('SELECT revision,status,wire,published_snapshot FROM ua_private.test_versions WHERE id=$1',[testId])).rows[0];
  const prepublish=await info();
  await admin.query(`CREATE FUNCTION ua_cabinet.synthetic_publication_abort() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='publishMatching' THEN RAISE EXCEPTION 'SYNTHETIC_ROLLBACK'; END IF; RETURN NEW; END; $$;
    CREATE TRIGGER synthetic_publication_abort BEFORE INSERT ON ua_private.staff_audit
    FOR EACH ROW EXECUTE FUNCTION ua_cabinet.synthetic_publication_abort()`);
  try{const response=await own.command('publishMatching',input,key);assert.equal(response.status,500);assert.equal((await response.json()).error.code,'INTERNAL_ERROR');}
  finally{await admin.query('DROP TRIGGER synthetic_publication_abort ON ua_private.staff_audit; DROP FUNCTION ua_cabinet.synthetic_publication_abort()');}
  assert.deepEqual(await info(),prepublish);
  assert.deepEqual(await readRows(),rows);
  const response=await run();
  assert.equal(response.questionCount,35);
  assert.equal(response.revision,added.revision+1);
  assert.deepEqual(await run(),response);
  assert.deepEqual(await readRows(),rows);
  // The ordinary preview stays refused for a mixed test; its deletion is checked at the end, once it was given and taken.
  assert.equal((await own.command('previewTest',{testId})).status,409);
  const detailed=await good(own.command('previewTest',{testId,withAnswers:true}));
  assert.equal(detailed.questionCount,35);
  assert.equal(Object.keys(detailed.answers).length,35);
  assert.equal(detailed.rows[32].record.group.items.length,3);
  const published=await info();
  assert.equal(published.status,'published');
  assert.deepEqual(published.published_snapshot.learner_asset_ids,[graph]);
  assert.equal(published.published_snapshot.content.rows[32].record.group.items.length,3);
  const commits=(await admin.query(`SELECT a.action,r.response FROM ua_private.staff_audit a
    JOIN ua_private.staff_receipts r ON r.key=a.command_key AND r.actor_id=a.actor_id
    WHERE a.target_id=$1 AND a.action IN ('appendMatching','publishMatching') ORDER BY a.action`,[testId])).rows;
  assert.deepEqual(commits,[{action:'appendMatching',response:added},{action:'publishMatching',response}]);
  await assert.rejects(stage((tx,actor)=>requireOwnedTest(tx,actor,testId,{ordinaryOnly:true})),{code:'TEST_FORMAT_UNSUPPORTED'});

  // The public teacher route is safe only in an explicitly paired teacher and learner fixture.
  const pupil=await provisionStudent(admin,'Synthetic pupil','0100000021',711000021,{clerk});
  const other=await provisionStudent(admin,'Synthetic outsider','0100000022',711000022,{clerk});
  const timer=await provisionStudent(admin,'Synthetic timed pupil','0100000023',711000023,{clerk});
  const classroom=await good(own.command('createGroup',{name:'Synthetic physics',subjectId:'physics'}));
  const assignInput={format,testId,groupId:classroom.id,expectedRevision:response.revision};
  const flags={...config,mixedAssignEnabled:true,mixedAssignPort:assignMatchingInTransaction};
  const paired={...flags,mixedAttemptEnabled:true,mixedAttemptPort:runMixedStagingAttempt};
  const staff=routes(withExactRetry(createCabinetApi(paired)),'teacher',token);
  const incomplete=routes(withExactRetry(createCabinetApi(flags)),'teacher',token);
  const assignKey=randomUUID(), issue=(body=assignInput,key=assignKey)=>staff.command('assignMatching',body,key);
  const assign=(body=assignInput,key=assignKey)=>good(issue(body,key));
  const reject=async (body,code,status=409,key=assignKey)=>{
    const response=await issue(body,key);
    assert.equal(response.status,status);
    assert.equal((await response.json()).error?.code,code);
  };
  assert.equal((await own.command('assignMatching',assignInput,assignKey)).status,404);
  assert.equal((await incomplete.command('assignMatching',assignInput,assignKey)).status,404);
  assert.equal((await good(incomplete.dashboard())).matchingAssignmentEnabled,undefined);
  assert.equal((await good(staff.dashboard())).matchingAssignmentEnabled,undefined);
  await reject(assignInput,'MATCHING_SCHEMA_UNAVAILABLE',503);
  await admin.query("SET ua.review_matching_attempts_install='isolated-fixture';"+review);
  await admin.query('ALTER TABLE ua_private.attempts DISABLE TRIGGER attempt_ordinary_projection');
  try{
    assert.equal((await good(staff.dashboard())).matchingAssignmentEnabled,undefined);
    await reject(assignInput,'MATCHING_SCHEMA_UNAVAILABLE',503);
  }finally{await admin.query('ALTER TABLE ua_private.attempts ENABLE TRIGGER attempt_ordinary_projection');}
  const teacherDash=await good(staff.dashboard());
  assert.equal(teacherDash.matchingAssignmentEnabled,true);
  const readyTest=teacherDash.tests.find(test=>test.id===testId);
  assert.equal(readyTest.format,format);
  assert.equal(readyTest.publicationRevision,response.revision);
  assert.equal(readyTest.questionCount,35);
  const tables=async()=> (await admin.query(`SELECT
    (SELECT count(*)::int FROM ua_private.assignments WHERE version_id=$1) AS assignments,
    (SELECT count(*)::int FROM ua_private.grants) AS grants,
    (SELECT count(*)::int FROM ua_cabinet.assignment_media) AS media,
    (SELECT count(*)::int FROM ua_private.staff_audit WHERE action='assignMatching') AS audit,
    (SELECT count(*)::int FROM ua_private.staff_receipts WHERE key LIKE '%/staging/assignMatching/%') AS receipts,
    (SELECT count(*)::int FROM ua_private.attempts) AS attempts,
    (SELECT count(*)::int FROM ua_private.exam_series) AS series`,[testId])).rows[0];
  await reject(assignInput,'EMPTY_GROUP');
  await good(own.command('addMember',{groupId:classroom.id,univeracademy_id:pupil.cabinetId}));
  await good(own.command('addMember',{groupId:classroom.id,univeracademy_id:timer.cabinetId}));
  await reject({...assignInput,expectedRevision:added.revision},'RESOURCE_REVISION_CONFLICT');
  await reject({...assignInput,studentIds:[other.id]},'VALIDATION_ERROR',422);
  const beforeAssignment=await tables();
  assert.deepEqual(beforeAssignment,{assignments:0,grants:0,media:0,audit:0,receipts:0,attempts:0,series:0});
  await admin.query(`CREATE FUNCTION ua_cabinet.synthetic_assignment_abort() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='assignMatching' THEN RAISE EXCEPTION 'SYNTHETIC_ASSIGNMENT_ROLLBACK'; END IF; RETURN NEW; END; $$;
    CREATE TRIGGER synthetic_assignment_abort BEFORE INSERT ON ua_private.staff_audit
    FOR EACH ROW EXECUTE FUNCTION ua_cabinet.synthetic_assignment_abort()`);
  try{await reject(assignInput,'INTERNAL_ERROR',500);}
  finally{await admin.query('DROP TRIGGER synthetic_assignment_abort ON ua_private.staff_audit; DROP FUNCTION ua_cabinet.synthetic_assignment_abort()');}
  assert.deepEqual(await tables(),beforeAssignment);
  const assigned=await assign();
  // The first question gets a teacher explanation before any student opens the test (read-only fixture edit).
  await admin.query('ALTER TABLE ua_private.test_versions DISABLE TRIGGER USER');
  try{await admin.query("UPDATE ua_private.test_versions SET published_snapshot=jsonb_set(published_snapshot,'{content,rows,0,record,explanation_blocks}',$2::jsonb) WHERE id=$1",
    [testId,JSON.stringify([{type:'text',markdown:'Because of A'}])]);}
  finally{await admin.query('ALTER TABLE ua_private.test_versions ENABLE TRIGGER USER');}
  assert.equal(assigned.testId,testId);
  assert.equal(assigned.publicationRevision,response.revision);
  assert.deepEqual(await assign(),assigned);
  await reject({...assignInput,startsAt:assigned.opensAt+60000},'IDEMPOTENCY_CONFLICT');
  await reject(assignInput,'ASSIGNMENT_CONFLICT',409,randomUUID());
  assert.deepEqual((await admin.query('SELECT person_id FROM ua_private.grants WHERE assignment_id=$1 ORDER BY person_id',[assigned.id])).rows,[pupil.id,timer.id].sort().map(person_id=>({person_id})));
  assert.deepEqual((await admin.query('SELECT asset_id FROM ua_cabinet.assignment_media WHERE assignment_id=$1',[assigned.id])).rows,[{asset_id:graph}]);
  assert.deepEqual((await admin.query('SELECT record FROM ua_private.assignments WHERE id=$1',[assigned.id])).rows.map(r=>r.record.published.revision),[response.revision]);
  const student=routes(api,'student',pupil.token), outsider=routes(api,'student',other.token);
  const refused=await student.command('startAttempt',{assignmentId:assigned.id});
  assert.equal(refused.status,409);
  assert.equal((await refused.json()).error.code,'TEST_FORMAT_UNSUPPORTED');
  assert.equal((await outsider.command('startAttempt',{assignmentId:assigned.id})).status,404);
  assert.equal((await student.image(graph)).status,404);
  assert.deepEqual(await tables(),{assignments:1,grants:2,media:1,audit:1,receipts:1,attempts:0,series:0});

  const attemptConfig=paired;
  const typed=routes(withExactRetry(createCabinetApi(attemptConfig)),'student',pupil.token);
  const dual=routes(withExactRetry(createCabinetApi(attemptConfig)),'student',timer.token);
  const external=routes(withExactRetry(createCabinetApi(attemptConfig)),'student',other.token);
  const capable={accept:'application/json; ua-matching=v1'};
  assert.ok(!(await good(typed.dashboard())).assignments.some(row=>row.id===assigned.id));
  assert.ok(!(await good(student.call('dashboard','GET',undefined,capable))).assignments.some(row=>row.id===assigned.id));
  assert.ok(!(await good(external.call('dashboard','GET',undefined,capable))).assignments.some(row=>row.id===assigned.id));
  const visible=(await good(typed.call('dashboard','GET',undefined,capable))).assignments.find(row=>row.id===assigned.id);
  assert.equal(visible?.format,format);
  assert.equal(visible?.status,'available');
  const start={format,assignmentId:assigned.id}, startKey=randomUUID();
  assert.equal((await student.command('startAttempt',start)).status,404);
  assert.equal((await external.command('startAttempt',start)).status,404);
  const attempt=await good(typed.command('startAttempt',start,startKey));
  assert.equal(attempt.questionCount,35);
  assert.equal(attempt.questions.length,33);
  assert.equal(attempt.questions[32].id,group.id);
  assert.equal(attempt.questions[32].items.length,3);
  assert.deepEqual(attempt.questions[32].choices.map(row=>row.label),[...'ABCDEF']);
  assert.doesNotMatch(JSON.stringify(attempt),/correct_choice_id|correct_option_id|explanation_blocks/);
  const image=await typed.image(graph);
  assert.equal(image.status,200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  const save=(questionId,itemId,optionId,expectedRevision=0)=>({format,attemptId:attempt.id,questionId,itemId,optionId,expectedRevision});
  const mc=before[0].record;
  const commands=[save(mc.id,null,mc.correct_option_id),save(group.id,group.items[0].id,choices[0].id),save(group.id,group.items[1].id,choices[0].id)];
  const acknowledgments=[];
  for(const command of commands){
    const key=randomUUID(), ack=await good(typed.command('saveAnswer',command,key));
    assert.deepEqual(await good(typed.command('saveAnswer',command,key)),ack);
    const changed=await typed.command('saveAnswer',{...command,optionId:null},key);
    assert.equal((await changed.json()).error?.code,'IDEMPOTENCY_CONFLICT');
    acknowledgments.push(ack);
  }
  const stale=await typed.command('saveAnswer',commands[1]);
  assert.equal((await stale.json()).error.code,'REVISION_CONFLICT');
  const fresh=routes(withExactRetry(createCabinetApi(attemptConfig)),'student',pupil.token);
  const resumable=await good(fresh.command('resumeAttempt',{format,attemptId:attempt.id}));
  assert.deepEqual(resumable.answers,acknowledgments.map(({format,...a})=>a));
  assert.equal(resumable.deadlineAt,attempt.deadlineAt);
  assert.equal((await external.command('resumeAttempt',{format,attemptId:attempt.id})).status,404);
  const submit={format,attemptId:attempt.id};
  const settled=await good(fresh.command('submitAttempt',submit));
  assert.equal(settled.status,'submitted');
  assert.deepEqual(settled.result,{earned:'3.0',maximum:'35.0',percentage:'8.57'});
  assert.deepEqual(settled.questions,[]);
  assert.deepEqual(settled.answers,[]);
  assert.equal((await typed.image(graph)).status,404);
  assert.deepEqual((await good(fresh.command('submitAttempt',submit))).result,settled.result);
  assert.equal((await good(typed.command('startAttempt',start,startKey))).status,'submitted');
  const used=await typed.command('startAttempt',start);
  assert.equal((await used.json()).error.code,'NORMAL_ATTEMPT_USED');

  const timed=await good(dual.command('startAttempt',start));
  await good(dual.command('saveAnswer',{...commands[1],attemptId:timed.id}));
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(timed.deadlineAt)-Date.now()+120)));
  // The authenticated dashboard materializes due attempts on the same canonical result path.
  const dash=await good(own.dashboard());
  assert.equal(dash.results.filter(r=>r.assignmentId===assigned.id).length,2);
  const expired=await good(dual.command('resumeAttempt',{format,attemptId:timed.id}));
  assert.equal(expired.status,'expired');
  assert.deepEqual(expired.result,{earned:'1.0',maximum:'35.0',percentage:'2.86'});
  assert.equal((await dual.image(graph)).status,404);
  const late=await dual.command('saveAnswer',{...commands[2],attemptId:timed.id});
  assert.equal((await late.json()).error.code,'ATTEMPT_EXPIRED');

  // Result review: marks follow the stored score; correct answers wait for the window to close.
  const marks=await good(dual.command('reviewAttempt',{attemptId:timed.id}));
  assert.equal(marks.percentage,'2.86');assert.equal(marks.items.length,35);
  assert.deepEqual(marks.items.slice(0,2),[{label:'1',result:'blank'},{label:'2',result:'blank'}]);
  assert.deepEqual(marks.items.slice(32),[{label:'33',result:'correct'},{label:'34',result:'blank'},{label:'35',result:'blank'}]);
  assert.equal(marks.analysisAvailable,false);
  assert.doesNotMatch(JSON.stringify(marks),/Because of A|correct_answer/);
  assert.equal((await dual.command('attemptAnalysis',{attemptId:timed.id})).status,409);
  assert.equal((await external.command('reviewAttempt',{attemptId:timed.id})).status,404);
  assert.equal((await student.command('reviewAttempt',{attemptId:timed.id})).status,404);
  const thirty=await good(student.command('reviewAttempt',{attemptId:attempt.id}));
  assert.deepEqual(thirty.items.slice(0,1),[{label:'1',result:'correct'}]);
  assert.equal(thirty.items.filter(i=>i.result==='correct').length,3);
  await admin.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
  try{await admin.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb($2::bigint)) WHERE id=$1",[assigned.id,Date.parse(timed.deadlineAt)]);}
  finally{await admin.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');}
  assert.equal((await good(dual.command('reviewAttempt',{attemptId:timed.id}))).analysisAvailable,true);
  assert.equal((await good(dual.call('dashboard','GET',undefined,capable))).results.find(r=>r.attemptId===timed.id).analysisAvailable,true);
  const analysis=await good(dual.command('attemptAnalysis',{attemptId:timed.id}));
  assert.equal(analysis.items.length,35);
  assert.equal(analysis.items[0].result,'blank');
  assert.equal(analysis.items[0].your_answer.label,null);
  assert.equal(analysis.items[0].correct_answer.label,'A');
  assert.equal(analysis.items[0].explanation_blocks[0].markdown,'Because of A');
  assert.equal(analysis.items[32].result,'correct');
  assert.equal(analysis.items[32].group_prompt_blocks.some(b=>b.type==='image'),true);
  assert.equal(analysis.items[32].your_answer.label,'A');
  assert.equal((await dual.image(graph)).status,200);
  assert.equal((await outsider.image(graph)).status,404);
  assert.equal((await admin.query('SELECT count(*)::int n FROM ua_private.ordinary_results')).rows[0].n,2);
  assert.deepEqual(await readRows(),rows);
  const proposal=await readFile(new URL('../../supabase/proposals/teacher-unified-attempts.review.sql',import.meta.url),'utf8');
  await assert.rejects(admin.query(proposal),/exact isolated baseline/);
  await admin.query("SET ua.review_unified_attempts_install='isolated-fixture';"+proposal);
  const [readiness]=await admin.query("SELECT true AS found").then(x=>x.rows);
  assert.equal(readiness.found,true);
  const currentConfig={...paired,...unifiedOptions,ownerOrigin:ownerParty,
    mixedAssignPort:(tx,actor,input,key)=>assignMatchingInTransaction(tx,actor,input,key,{unified:true}),
    mixedOwnerAssignPort:(tx,owner,teacher,group,source,input)=>assignOwnerMixedInTransaction(tx,owner,teacher,group,source,input,{unified:true})};
  const currentApi=withExactRetry(createCabinetApi(currentConfig));
  const currentTeacher=routes(currentApi,'teacher',token);
  assert.equal((await good(currentTeacher.dashboard())).matchingAssignmentEnabled,true);
  const revision=(await good(currentTeacher.command('readDraft',{format,testId:seed2.id}))).revision;
  const unifiedPublished=await good(currentTeacher.command('publishMatching',{format,testId:seed2.id,expectedRevision:revision}));
  assert.equal(unifiedPublished.questionCount,39);
  const second=await good(currentTeacher.command('assignMatching',{format,testId:seed2.id,groupId:classroom.id,expectedRevision:unifiedPublished.revision}));
  const older=routes(currentApi,'student',pupil.token);
  assert.ok(!(await good(older.call('dashboard','GET',undefined,capable))).assignments.some(row=>row.id===second.id));
  const oldStart=await older.command('startAttempt',{format,assignmentId:second.id});
  assert.equal(oldStart.status,409);assert.equal((await oldStart.json()).error.code,'TEST_CLIENT_UPDATE_REQUIRED');
  const upgraded=routes({fetch(req){
    const headers=new Headers(req.headers);headers.set('Accept','application/json; ua-matching=v2');
    return currentApi.fetch(new Request(req,{headers}));
  }},'student',pupil.token);
  assert.ok((await good(upgraded.dashboard())).assignments.some(row=>row.id===second.id));
  const open=await good(upgraded.command('startAttempt',{format,assignmentId:second.id}));
  assert.equal(open.questions.length,34);assert.equal(open.questionCount,39);assert.equal(open.scoreCount,40);
  assert.equal(open.questions[32].choices.length,3);assert.equal(open.questions[32].items.length,6);
  assert.equal(open.questions[33].parts[0].fields.length,2);
  assert.doesNotMatch(JSON.stringify(open),/correct_choice_id|correct_option_id|accepted/);
  const ordinary=oldRows[0].record;
  const save2=(answer)=>good(upgraded.command('saveAnswer',{format,attemptId:open.id,expectedRevision:0,...answer}));
  await save2({questionId:ordinary.id,itemId:null,optionId:ordinary.correct_option_id});
  await save2({questionId:flexible.id,itemId:flexible.items[0].id,optionId:choices[0].id});
  await save2({questionId:flexible.id,itemId:flexible.items[1].id,optionId:choices[1].id});
  const [firstPart,secondPart]=writtenRow.parts;
  const values=firstPart.fields.map((f,i)=>({field_id:f.id,value:i===0?'10.5':'21.0'}));
  const answer=await save2({questionId:writtenRow.id,itemId:firstPart.id,writtenValues:values});
  assert.deepEqual(answer.written_values,values);
  await save2({questionId:writtenRow.id,itemId:secondPart.id,writtenValues:[{field_id:secondPart.fields[0].id,value:'RIGHT'}]});
  const resumed=await good(upgraded.command('resumeAttempt',{format,attemptId:open.id}));
  assert.equal(resumed.answers.length,5);
  const final=await good(upgraded.command('submitAttempt',{format,attemptId:open.id}));
  assert.deepEqual(final.result,{earned:'4.0',maximum:'40.0',percentage:'10.00'});
  // Mixed marks: ordinary, matching items and written parts are numbered as on the test screen.
  const mixedMarks=await good(upgraded.command('reviewAttempt',{attemptId:open.id}));
  assert.equal(mixedMarks.percentage,'10.00');assert.equal(mixedMarks.items.length,40);
  assert.deepEqual(mixedMarks.items.slice(32,40).map(i=>i.label+':'+i.result),
    ['33:correct','34:wrong','35:blank','36:blank','37:blank','38:blank','39(a):correct','39(b):correct']);
  assert.equal(mixedMarks.items.filter(i=>i.result==='correct').length,4);
  assert.deepEqual((await storage()).slice(0,32),oldRows);

  await ctx.test('authenticated Owner assigns mixed same and cross author, preserving receipts and rollback',async()=>{
    const owner=await provisionStaff(admin,'Synthetic Owner','owner');
    const ownerToken=await clerk.sign(owner.subject,{azp:ownerParty});
    const ega=routes(currentApi,'owner',ownerToken);
    const otherTeacher=routes(currentApi,'teacher',await clerk.sign(differentTeacher.subject));
    const same=await good(currentTeacher.command('createGroup',{name:'Owner same author',subjectId:'physics'}));
    const cross=await good(otherTeacher.command('createGroup',{name:'Owner cross author',subjectId:'physics'}));
    const s1=await provisionStudent(admin,'Owner pupil 1','0101000191',712300191,{clerk});
    const s2=await provisionStudent(admin,'Owner pupil 2','0101000192',712300192,{clerk});
    const a={groupId:same.id,testId},b={groupId:cross.id,testId};
    const bad=async(reply,status,code)=>{const res=await reply;const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));assert.equal(data.error?.code,code);};
    const math=await provisionStaff(admin,'Synthetic Math teacher','teacher');
    await admin.query("UPDATE ua_private.teacher_subject_approvals SET subject_id='math' WHERE person_id=$1",[math.id]);
    await admin.query("UPDATE ua_private.staff_subject_scope SET subject_id='math' WHERE person_id=$1",[math.id]);
    const mathTeacher=routes(currentApi,'teacher',await clerk.sign(math.subject));
    const wrong=await good(mathTeacher.command('createGroup',{name:'Wrong subject',subjectId:'math'}));
    await bad(ega.command('assignTest',{groupId:wrong.id,testId}),404,'NOT_FOUND');
    await bad(ega.command('assignTest',a),409,'EMPTY_GROUP');
    await good(ega.command('addMember',{groupId:same.id,univeracademy_id:s1.cabinetId}));
    await good(ega.command('addMember',{groupId:cross.id,univeracademy_id:s2.cabinetId}));
    const disabled=routes(withExactRetry(createCabinetApi({...currentConfig,mixedOwnerAssignPort:undefined})),'owner',ownerToken);
    await bad(disabled.command('assignTest',a),503,'MATCHING_SCHEMA_UNAVAILABLE');
    await bad(ega.command('assignTest',{...a,studentIds:[s2.id]}),422,'VALIDATION_ERROR');
    const key=randomUUID(), written=await good(ega.command('assignTest',a,key));
    assert.equal(written.publicationRevision,response.revision);
    assert.deepEqual(await good(ega.command('assignTest',a,key)),written);
    await bad(ega.command('assignTest',b,key),409,'IDEMPOTENCY_CONFLICT');
    await bad(ega.command('assignTest',a),409,'ASSIGNMENT_CONFLICT');
    const before=await tables();
    await admin.query(`CREATE FUNCTION ua_cabinet.synthetic_owner_abort() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='assignTest' THEN RAISE EXCEPTION 'SYNTHETIC_OWNER_ROLLBACK'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER synthetic_owner_abort BEFORE INSERT ON ua_private.staff_audit FOR EACH ROW EXECUTE FUNCTION ua_cabinet.synthetic_owner_abort()`);
    try{await bad(ega.command('assignTest',b),500,'INTERNAL_ERROR');}
    finally{await admin.query('DROP TRIGGER synthetic_owner_abort ON ua_private.staff_audit; DROP FUNCTION ua_cabinet.synthetic_owner_abort()');}
    assert.deepEqual(await tables(),before);
    const crossResult=await good(ega.command('assignTest',b));
    assert.equal(crossResult.groupId,cross.id);
    assert.ok((await good(otherTeacher.dashboard())).assignments.some(x=>x.id===crossResult.id));
    assert.deepEqual((await admin.query('SELECT person_id FROM ua_private.grants WHERE assignment_id=$1',[crossResult.id])).rows,[{person_id:s2.id}]);
    assert.deepEqual((await admin.query('SELECT asset_id FROM ua_cabinet.assignment_media WHERE assignment_id=$1',[crossResult.id])).rows,[{asset_id:graph}]);
    assert.deepEqual((await admin.query("SELECT actor_id,action FROM ua_private.staff_audit WHERE target_id=ANY($1::uuid[]) ORDER BY target_id",[[written.id,crossResult.id]])).rows,[{actor_id:owner.id,action:'assignTest'},{actor_id:owner.id,action:'assignTest'}]);
  });

  // Owner decision 2026-12-17: a mixed test that was given to a group is archived on delete; every attempt and result stays.
  const kept=async()=> (await admin.query(`SELECT (SELECT count(*)::int FROM ua_private.attempts) AS attempts,
    (SELECT count(*)::int FROM ua_private.ordinary_results) AS results,(SELECT count(*)::int FROM ua_private.assignments) AS assignments`)).rows[0];
  const keptBefore=await kept();
  assert.deepEqual(await good(own.command('deleteTest',{testId})),{id:testId,outcome:'archived'});
  assert.deepEqual(await kept(),keptBefore);
  assert.equal((await admin.query('SELECT count(*)::int n FROM ua_cabinet.test_archive WHERE version_id=$1',[testId])).rows[0].n,1);
});
