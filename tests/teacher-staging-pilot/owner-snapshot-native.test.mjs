import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,routes,studentOrigin} from './requests.mjs';

const migration=new URL('../../supabase/migrations/teacher-staging/up.sql',import.meta.url);
const path='/api/v1/owner/pilot/snapshot';
const never=async()=>assert.fail('Unexpected provider or external call');
const wait=ms=>new Promise(r=>setTimeout(r,ms));

test('Owner snapshot reads the whole pilot through the restricted role and writes nothing',{timeout:120000},async t=>{
  const cluster=await createCluster(),{admin}=cluster;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await cluster.installDeletion();
  await admin.query(await readFile(migration,'utf8'));
  const login=await createServiceLogin(cluster,'qa_owner_snapshot',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}
  ]);
  let connects=0;
  pool=new pg.Pool({connectionString:login,max:2,connectionTimeoutMillis:5000,statement_timeout:6000,lock_timeout:4000});
  const provider=await testClerk();
  const cabinet=createCabinetApi({enabled:true,pool:{connect(){connects++;return pool.connect();}},teacherOrigin:party,ownerOrigin:ownerParty,
    studentOrigin,apiOrigin,verifier:provider.verifier,liveness:provider.liveness,allowLegacyTelegram:false},never);
  const owner=await provisionStaff(admin,'Ega','owner');
  const source=await provisionStaff(admin,'Fizika ustozi','teacher');
  const pupil=await provisionStudent(admin,'Guruhdagi o‘quvchi','0100000301',711000301,{clerk:provider});
  const free=await provisionStudent(admin,'Guruhsiz o‘quvchi','0100000302',711000302,{clerk:provider});
  const token=await provider.sign(owner.subject,{azp:ownerParty});
  const teacher=routes(cabinet,'teacher',await provider.sign(source.subject));
  const student=routes(cabinet,'student',pupil.token);
  const request=(bearer=token,method='GET',origin=ownerParty)=>cabinet.fetch(new Request(ownerParty+path,
    {method,headers:{origin,...(bearer?{authorization:'Bearer '+bearer}:{}),...(method==='OPTIONS'?{'access-control-request-method':'GET'}:{})}}));
  async function err(reply,status,code){
    const response=await reply,body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    if(code)assert.equal(body.error?.code,code);
    assert.equal(Object.hasOwn(body,'data'),false);
  }

  await t.test('only the approved Owner, from the Owner site, with GET',async()=>{
    const before=connects;
    await err(request(null),401,'AUTH_REQUIRED');
    await err(request(token,'GET',party),403,'FORBIDDEN');
    await err(request(token,'POST'),404,'NOT_FOUND');
    await err(cabinet.fetch(new Request(ownerParty+path+'?x=1',{headers:{origin:ownerParty,authorization:'Bearer '+token}})),404,'NOT_FOUND');
    assert.equal(connects,before);
    await err(request(await provider.sign(source.subject,{azp:ownerParty})),403,'FORBIDDEN');
    await err(request(pupil.token),401);
    // The teacher surface does not carry the Owner read.
    await err(teacher.call('snapshot'),404,'NOT_FOUND');
  });

  await t.test('an empty pilot is an empty snapshot',async()=>{
    const s=await good(request());
    assert.deepEqual(s.groups,[]);assert.deepEqual(s.tests,[]);assert.deepEqual(s.assignments,[]);assert.deepEqual(s.results,[]);
    assert.deepEqual(s.teachers.map(x=>x.name),['Fizika ustozi Sinov']);
    assert.deepEqual(s.teachers[0].subjects,['physics']);
    assert.deepEqual(s.students.map(x=>[x.cabinetId,x.groupId]).sort(),[['0100000301',null],['0100000302',null]]);
    assert.ok(Number.isSafeInteger(s.serverNow));
  });

  await t.test('groups, members, tests, assignments and a submitted result appear exactly',async()=>{
    const group=await good(teacher.command('createGroup',{name:'11-A',subjectId:'physics'}));
    await good(teacher.command('addMember',{groupId:group.id,univeracademy_id:pupil.cabinetId}));
    const draft=await good(teacher.command('importTest',{title:'MOCK-1',duration_seconds:300,
      questions:[{text:'2+2',options:['1','2','3','4'],correctIndex:3},{text:'3+3',options:['6','5','4','3'],correctIndex:0}]}));
    await good(teacher.command('publishTest',{testId:draft.id}));
    const now=(await good(student.dashboard())).serverNow;
    const assignment=await good(teacher.command('assignTest',{groupId:group.id,testId:draft.id,startsAt:now+2500}));
    await wait(3000);
    const attempt=await good(student.command('startAttempt',{assignmentId:assignment.id}));
    const q=attempt.questions.find(x=>x.text==='2+2')??attempt.questions[0];
    const right=q.options.find(o=>o.text==='4')??q.options[0];
    await good(student.command('saveAnswer',{attemptId:attempt.id,questionId:q.id,optionId:right.id,expectedRevision:0}));
    const grade=await good(student.command('submitAttempt',{attemptId:attempt.id}));

    const audits=(await admin.query('SELECT count(*)::int n FROM ua_private.staff_audit')).rows[0].n;
    const s=await good(request());
    assert.equal((await admin.query('SELECT count(*)::int n FROM ua_private.staff_audit')).rows[0].n,audits,'a read writes no audit');
    const g=s.groups.find(x=>x.id===group.id);
    assert.deepEqual({...g,createdAt:typeof g.createdAt},{id:group.id,name:'11-A',subjectId:'physics',teacherId:source.id,status:'active',supervisorId:source.id,createdAt:'number',teacherIds:[source.id]});
    assert.equal(s.students.find(x=>x.id===pupil.id).groupId,group.id);
    assert.equal(s.students.find(x=>x.id===free.id).groupId,null);
    const tst=s.tests.find(x=>x.id===draft.id);
    const demoId=(await admin.query('SELECT demo_id FROM ua_private.test_versions WHERE id=$1',[draft.id])).rows[0].demo_id;
    assert.deepEqual({...tst,createdAt:typeof tst.createdAt},{id:draft.id,demoId,title:'MOCK-1',subjectId:'physics',teacherId:source.id,status:'published',archived:false,questionCount:2,createdAt:'number'});
    const a=s.assignments.find(x=>x.id===assignment.id);
    assert.equal(a.groupId,group.id);assert.equal(a.testId,draft.id);assert.equal(a.demoId,demoId);assert.equal(a.cancelled,false);
    assert.ok(a.opensAt<a.closesAt);
    assert.deepEqual(s.results.map(r=>[r.assignmentId,r.studentId,r.percentage]),[[assignment.id,pupil.id,Number(grade.percentage)]]);
    assert.ok(Number.isSafeInteger(s.results[0].completedAt));
    assert.deepEqual(s.live,[]);
    const actions=s.history.map(h=>h.action);
    for(const action of ['createGroup','addMember','importTest','publishTest','assignTest'])assert.ok(actions.includes(action),action);
    assert.ok(s.history.some(h=>h.action==='addMember'&&h.targetName==='11-A'));
    assert.ok(s.history.some(h=>h.action==='assignTest'&&h.actorId===source.id&&h.targetId===assignment.id));
    // Never the answers, the correct options or the question text.
    assert.doesNotMatch(JSON.stringify(s),/correct|2\+2|optionId/);
  });
});
