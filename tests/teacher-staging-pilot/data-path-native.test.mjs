import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {createTeacherStagingApi} from '../../runtime/teacher-staging-api.mjs';
import {directPostgresPool} from '../../runtime/direct-postgres-pool.mjs';
import {prepareStudentProof} from '../../supabase/functions/univeracademy-api/student-state.ts';
import {AttemptRows} from '../../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,rejected,routes,studentOrigin} from './requests.mjs';

test('request-local proof rechecks time, ledger, family and account at each use',async()=>{
  const proof=await prepareStudentProof(randomUUID()),other=await prepareStudentProof(randomUUID());
  const personId=randomUUID(),familyId=randomUUID();
  const person={enabled:true,profile:{roles:['student']}};
  const entry={familyId,expiresAt:200,superseded:false};
  const family={personId,expiresAt:250,revokedAt:null};
  const state={access:{[proof.digest]:entry},families:{[familyId]:family},people:{[personId]:person}};
  assert.equal(proof.check(state,100).personId,personId);
  assert.throws(()=>other.check(state,100),{code:'SESSION_REVOKED'});
  assert.throws(()=>proof.check(state,200),{code:'APP_SESSION_EXPIRED'});
  person.enabled=false;
  assert.throws(()=>proof.check(state,110),{code:'ACCOUNT_DISABLED'});
  person.enabled=true;entry.superseded=true;
  assert.throws(()=>proof.check(state,110),{code:'ACCESS_SUPERSEDED'});
  entry.superseded=false;family.revokedAt=105;
  assert.throws(()=>proof.check(state,110),{code:'SESSION_REVOKED'});
});

test('a changed test, question order or deadline still fails before writing',async()=>{
  const before={id:randomUUID(),personId:randomUUID(),groupId:randomUUID(),assignmentId:randomUUID(),
    startedAt:100,deadlineAt:300,completedAt:null,generation:1,stateRevision:1,seriesStateRevision:1,
    answers:[],ordinary:null,published:{questions:[],versionId:randomUUID()},questionOrder:[]};
  const tx={personIds:[before.personId],client:{query(){assert.fail('unexpected database write');}}};
  const repo=new AttemptRows();
  await repo.persist(tx,before,structuredClone(before));
  for(const change of [{deadlineAt:301},{questionOrder:[{questionId:randomUUID()}]},
    {published:{...before.published,versionId:randomUUID()}}]){
    await assert.rejects(repo.persist(tx,before,{...before,...change}),{code:'RESPONSE_INVARIANT_FAILED'});
  }
});

test('direct sessions reuse only SQL names, bounded per physical connection',async()=>{
  const release=[];
  const fake=()=>({query:q=>q,release:discard=>release.push(discard)});
  const first=fake(),second=fake();
  const connections=[first,second,first];
  const pool=directPostgresPool({connect:async()=>connections.shift()});
  const one=await pool.connect();
  const sql='SELECT $1::text';
  const a=one.query({text:sql,values:['one']});
  assert.ok(a.name);
  assert.notEqual(one.query({text:'SELECT $1::int',values:[2]}).name,a.name);
  one.release(false);
  const other=await pool.connect();
  assert.equal(other.query({text:'SELECT $1::int',values:[3]}).name,a.name);
  other.release(true);
  const again=await pool.connect();
  assert.deepEqual(again.query({text:sql,values:['two']}),{...a,values:['two']});
  for(let i=0;i<128;i++)again.query({text:'SELECT $1::int + '+i,values:[1]});
  assert.equal(again.query({text:'SELECT $1::bigint',values:[1]}).name,undefined);
  assert.equal(again.query({text:'COMMIT',values:[]}).name,undefined);
  assert.deepEqual(release,[false,true]);
});

// Measure equivalent DB result rows at the actual pg driver boundary, not network latency.
test('cabinet data paths bound queries and avoid fetching authored content for answer acknowledgments',async t=>{
  const cluster=await createCluster(),db=cluster.admin;
  let pool,measure;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await db.query(await readFile(new URL('../../supabase/migrations/teacher-staging/up.sql',import.meta.url),'utf8'));
  const database=await createServiceLogin(cluster,'qa_query_budget',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:database,max:4});
  const counted={async connect(){
    const client=await pool.connect();
    return {release:discard=>client.release(discard),async query(statement){
      if(measure && statement.text==='COMMIT'){
        // Independent test probe, outside the application's query budget.
        const roles=await client.query('SELECT current_user = session_user AS restored');
        assert.equal(roles.rows[0].restored,true);
      }
      const result=await client.query(statement);
      if(measure){
        measure.queries++;
        const body=JSON.stringify(result.rows);
        measure.bytes+=Buffer.byteLength(body);
        if(body.includes('UZ_TEXT_SENTINEL'))measure.contentReads++;
      }
      return result;
    }};
  }};
  const metrics={};
  async function sample(name,op){
    measure={queries:0,bytes:0,contentReads:0};
    try{return await good(op());}
    finally{metrics[name]=measure;measure=null;}
  }
  const clerk=await testClerk(),staff=await provisionStaff(db,'Ustoz','teacher');
  const pupil=await provisionStudent(db,'Talaba','0100000123',70000123,{clerk});
  const api=createTeacherStagingApi({enabled:true,pool:counted,teacherOrigin:party,studentOrigin,apiOrigin,verifier:clerk.verifier,liveness:clerk.liveness});
  const teacher=routes(api,'teacher',await clerk.sign(staff.subject)),student=routes(api,'student',pupil.token);
  await sample('emptyStaff',()=>teacher.dashboard());
  const group=await good(teacher.command('createGroup',{name:'Fizika'}));
  await good(teacher.command('addMember',{groupId:group.id,univeracademy_id:pupil.cabinetId}));
  const questions=Array.from({length:40},(_,i)=>({text:'UZ_TEXT_SENTINEL '+i+' '+'Savol matni. '.repeat(60),
    options:['A','B','C','D'].map(c=>c+' '+'Javob matni. '.repeat(18)),correctIndex:1}));
  const draft=await good(teacher.command('importTest',{title:'Qirq savol',questions}));
  const publishKey=randomUUID(),assignKey=randomUUID();
  await sample('publish',()=>teacher.command('publishTest',{testId:draft.id},publishKey));
  await sample('publishReplay',()=>teacher.command('publishTest',{testId:draft.id},publishKey));
  const spec={groupId:group.id,testId:draft.id};
  const assignment=await sample('assign',()=>teacher.command('assignTest',spec,assignKey));
  await sample('assignReplay',()=>teacher.command('assignTest',spec,assignKey));
  const staffHome=await sample('staffDashboard',()=>teacher.dashboard());
  assert.equal(staffHome.groups[0].members[0].univeracademy_id,pupil.cabinetId);
  assert.equal(staffHome.tests[0].questionCount,40);
  const home=await sample('studentDashboard',()=>student.dashboard());
  assert.equal(home.assignments[0].id,assignment.id);
  const startKey=randomUUID();
  const attempt=await sample('start',()=>student.command('startAttempt',{assignmentId:assignment.id},startKey));
  const replay=await sample('startReplay',()=>student.command('startAttempt',{assignmentId:assignment.id},startKey));
  assert.equal(replay.id,attempt.id);
  assert.deepEqual(replay.questions,attempt.questions);
  assert.equal(replay.deadlineAt,attempt.deadlineAt);
  assert.equal(attempt.questions.length,40);
  const question=attempt.questions[0],save={attemptId:attempt.id,questionId:question.id,
    optionId:question.options.find(o=>o.text.startsWith('B ')).id,expectedRevision:0};
  const key=randomUUID();
  await rejected(student.command('saveAnswer',save,startKey),409);
  const ack=await sample('save',()=>student.command('saveAnswer',save,key));
  assert.deepEqual(await sample('saveReplay',()=>student.command('saveAnswer',save,key)),ack);
  // The combined answer/receipt statement also handles revisions. A replay
  // must return the original acknowledgement without reverting a later edit.
  const cleared=await good(student.command('saveAnswer',{...save,expectedRevision:1,optionId:null}));
  assert.equal(cleared.revision,2);
  assert.equal(cleared.optionId,null);
  await rejected(student.command('saveAnswer',{...save,expectedRevision:1}),409);
  await rejected(student.command('saveAnswer',{...save,optionId:null},key),409);
  const restored=await good(student.command('saveAnswer',{...save,expectedRevision:2}));
  assert.deepEqual(restored,{...ack,revision:3});
  assert.deepEqual(await good(student.command('saveAnswer',save,key)),ack);
  const resumed=await sample('resume',()=>student.command('resumeAttempt',{attemptId:attempt.id}));
  assert.deepEqual(resumed.answers,[restored]);
  const score=await sample('submit',()=>student.command('submitAttempt',{attemptId:attempt.id}));
  assert.equal(score.percentage,'2.50');
  const results=await sample('results',()=>teacher.dashboard());
  assert.equal(results.results[0].percentage,'2.50');
  const text=await readFile(new URL('../../apps/teacher-web/local-pilot/sample.txt',import.meta.url),'utf8');
  const preview=()=>teacher.call('import-preview','POST',JSON.stringify({text}),{'content-type':'application/json'});
  assert.ok((await sample('textPreview',preview)).file.questions.length>0);
  if(process.env.UA_REPORT_CABINET_METRICS==='1')t.diagnostic('local pg data '+JSON.stringify(metrics));
  // Driver-command ceilings also cover auth and transaction setup/commit. Compare bytes
  // separately so a single SELECT cannot silently reintroduce all rich question text.
  assert.ok(metrics.textPreview.queries<metrics.emptyStaff.queries);
  // +2: the first teacher read per process checks whether the test archive and group-teachers tables
  // exist (each then remembered per database, like the archive check).
  assert.ok(metrics.emptyStaff.queries<=24);
  assert.ok(metrics.staffDashboard.queries<=26);
  assert.ok(metrics.studentDashboard.queries<=17);
  assert.ok(metrics.start.queries<=16);
  assert.ok(metrics.startReplay.queries<=16);
  assert.ok(metrics.save.queries<=17);
  for(const action of ['save','submit']){
    assert.equal(metrics[action].contentReads,0);
    assert.ok(metrics[action].queries<=19);
    assert.ok(metrics[action].bytes<35000);
  }
  for(const action of ['publishReplay','assignReplay'])assert.equal(metrics[action].contentReads,0);
  for(const action of ['publish','assign','start','resume'])assert.equal(metrics[action].contentReads,1);
  await db.query('UPDATE ua_private.student_families SET revoked_at_ms=$2 WHERE id=$1',[pupil.familyId,Date.now()]);
  await rejected(student.dashboard(),401);
  await db.query('UPDATE ua_private.staff_group_scope SET revoked_at_ms=1 WHERE person_id=$1 AND group_id=$2',[staff.id,group.id]);
  await rejected(teacher.command('assignTest',spec,assignKey),404);
  await db.query('UPDATE ua_private.teacher_subject_approvals SET revoked_at_ms=1 WHERE person_id=$1',[staff.id]);
  await rejected(teacher.command('publishTest',{testId:draft.id},publishKey),403);
  await rejected(preview(),403);
});
