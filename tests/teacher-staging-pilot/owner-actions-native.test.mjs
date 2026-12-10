import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,rejected,routes,studentOrigin} from './requests.mjs';

const never=async()=>assert.fail('Unexpected provider or external call');
const plainTest=title=>{
  const options=['1','2','3','4'].map(markdown=>({id:randomUUID(),blocks:[{type:'text',markdown}]}));
  return {title,duration_seconds:300,questions:[{id:randomUUID(),position:1,expected_revision:0,prompt_blocks:[{type:'text',markdown:'2+2?'}],
    options,correct_option_id:options[3].id,explanation_blocks:[]}]};
};

test('the Owner adds, moves and removes students, assigns and removes tests and groups, and approves a group, through the teacher’s own rules',{timeout:180000},async t=>{
  const cluster=await createCluster(),db=cluster.admin;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  const migration=async file=>db.query(await readFile(new URL('../../supabase/migrations/teacher-staging/'+file,import.meta.url),'utf8'));
  await migration('up.sql');
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for(const table of ['group_requests','test_owners','media','assignment_media','invites','redemptions','private_starts','invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.'+table+' OWNER TO ua_owner');
  await migration('draft-edit/001_up.sql');
  await migration('delete-archive/001_up.sql');
  await migration('delete-archive/002_up.sql');
  const login=await createServiceLogin(cluster,'qa_owner_actions',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:login,max:4});
  const clerk=await testClerk();
  const api=createCabinetApi({enabled:true,pool,teacherOrigin:party,ownerOrigin:ownerParty,studentOrigin,apiOrigin,
    verifier:clerk.verifier,liveness:clerk.liveness,allowLegacyTelegram:false},never);
  const owner=await provisionStaff(db,'Ega','owner');
  const a=await provisionStaff(db,'Ustoz A','teacher'),b=await provisionStaff(db,'Ustoz B','teacher');
  const ali=await provisionStudent(db,'Ali','0101000061',711120061),vali=await provisionStudent(db,'Vali','0101000062',711120062);
  const ega=routes(api,'owner',await clerk.sign(owner.subject,{azp:ownerParty}));
  const ta=routes(api,'teacher',await clerk.sign(a.subject)),tb=routes(api,'teacher',await clerk.sign(b.subject));
  const one=async(sql,values=[])=>(await db.query(sql,values)).rows[0];
  const ga=await good(ta.command('createGroup',{name:'A guruh',subjectId:'physics'}));
  const gb=await good(tb.command('createGroup',{name:'B guruh',subjectId:'physics'}));
  const memberOf=async()=> (await one('SELECT affinity_group_id g FROM ua_private.memberships WHERE person_id=$1',[ali.id])).g;

  await t.test('a teacher cannot call the Owner-only move, and the Owner’s commands are recorded under the Owner',async()=>{
    await rejected(ta.command('moveMember',{groupId:ga.id,toGroupId:gb.id,univeracademy_id:ali.cabinetId}),404);
    const key=randomUUID(),input={groupId:ga.id,univeracademy_id:ali.cabinetId};
    const added=await good(ega.command('addMember',input,key));
    assert.deepEqual(await good(ega.command('addMember',input,key)),added);
    assert.equal(await memberOf(),ga.id);
    const row=await one(`SELECT actor_id,action FROM ua_private.staff_audit WHERE actor_id=$1 AND action='addMember'`,[owner.id]);
    assert.equal(row.actor_id,owner.id);
  });

  await t.test('moving goes from one teacher’s group to another’s in one step; removing frees the student',async()=>{
    const moved=await good(ega.command('moveMember',{groupId:ga.id,toGroupId:gb.id,univeracademy_id:ali.cabinetId}));
    assert.equal(moved.fromGroupId,ga.id);
    assert.equal(await memberOf(),gb.id);
    await rejected(ega.command('moveMember',{groupId:gb.id,toGroupId:gb.id,univeracademy_id:ali.cabinetId}),422);
    await good(ega.command('removeMember',{groupId:gb.id,univeracademy_id:ali.cabinetId}));
    assert.equal(await memberOf(),null);
  });

  let assigned,draft;
  await t.test('the Owner gives a teacher’s published test to a group with students',async()=>{
    draft=await good(ta.command('importTest',plainTest('Sinov')));
    await good(ta.command('publishTest',{testId:draft.id}));
    await rejected(ega.command('assignTest',{groupId:ga.id,testId:draft.id}),409); // an empty group gets no test
    await good(ega.command('addMember',{groupId:ga.id,univeracademy_id:ali.cabinetId}));
    assigned=await good(ega.command('assignTest',{groupId:ga.id,testId:draft.id}));
    assert.equal((await one('SELECT group_id g FROM ua_private.assignments WHERE id=$1',[assigned.id])).g,ga.id);
  });

  await t.test('a group with an open test or a student stays; an empty one goes',async()=>{
    await rejected(ega.command('deleteGroup',{groupId:ga.id}),409);
    // Owner rule: no student leaves a group with an open test.
    await rejected(ega.command('moveMember',{groupId:ga.id,toGroupId:gb.id,univeracademy_id:ali.cabinetId}),409);
    await good(ega.command('addMember',{groupId:gb.id,univeracademy_id:vali.cabinetId}));
    await rejected(ega.command('deleteGroup',{groupId:ga.id}),409); // its test is still open
    await rejected(ega.command('deleteGroup',{groupId:gb.id}),409); // it has a student
    await good(ega.command('removeMember',{groupId:gb.id,univeracademy_id:vali.cabinetId}));
    const gone=await good(ega.command('deleteGroup',{groupId:gb.id}));
    assert.equal(gone.outcome,'deleted');
    assert.equal(Number((await one('SELECT count(*) n FROM ua_private.groups WHERE id=$1',[gb.id])).n),0);
  });

  await t.test('a given test is archived, an unused one is deleted',async()=>{
    await rejected(ega.command('deleteTest',{testId:draft.id}),409); // its assignment is still open
    // Let the window close (assignment history is otherwise immutable, so only this test setup lifts the guard).
    await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
    await db.query(`UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb((extract(epoch FROM now())*1000-1000)::bigint)) WHERE version_id=$1`,[draft.id]);
    await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');
    assert.equal((await good(ega.command('deleteTest',{testId:draft.id}))).outcome,'archived');
    const spare=await good(ta.command('importTest',plainTest('Ortiqcha')));
    assert.equal((await good(ega.command('deleteTest',{testId:spare.id}))).outcome,'deleted');
    assert.equal(Number((await one('SELECT count(*) n FROM ua_private.test_versions WHERE id=$1',[spare.id])).n),0);
  });

  await t.test('the Owner approves a waiting group, and is named as its approver',async()=>{
    const id=randomUUID();
    await db.query('INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name) VALUES($1,$2,$3,$4)',[id,a.id,'physics','Kutilayotgan']);
    const approved=await good(ega.command('approveGroup',{groupId:id}));
    assert.equal(approved.status,'active');
    assert.equal((await one('SELECT approved_by FROM ua_cabinet.group_requests WHERE id=$1',[id])).approved_by,owner.id);
  });

  await t.test('the Owner gives one teacher’s test to another teacher’s group of the same subject, which that teacher then sees',async()=>{
    const gc=await good(tb.command('createGroup',{name:'C guruh',subjectId:'physics'}));
    const cara=await provisionStudent(db,'Cara','0101000063',711120063);
    await good(ega.command('addMember',{groupId:gc.id,univeracademy_id:cara.cabinetId}));
    const shared=await good(ta.command('importTest',plainTest('Umumiy')));
    await good(ta.command('publishTest',{testId:shared.id}));
    // The teacher herself still gives only her own tests.
    await rejected(tb.command('assignTest',{groupId:gc.id,testId:shared.id}),404);
    const given=await good(ega.command('assignTest',{groupId:gc.id,testId:shared.id}));
    assert.ok((await good(tb.dashboard())).assignments.some(x=>x.id===given.id));
    assert.equal((await one('SELECT group_id g FROM ua_private.assignments WHERE id=$1',[given.id])).g,gc.id);
  });

  await t.test('a suspended teacher’s group cannot be changed through them',async()=>{
    await db.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[a.id]);
    try{
      const reply=await ega.command('addMember',{groupId:ga.id,univeracademy_id:ali.cabinetId});
      assert.equal(reply.status,409);assert.equal((await reply.json()).error.code,'TEACHER_UNAVAILABLE');
    }finally{await db.query('UPDATE ua_private.staff_access SET approved=true WHERE person_id=$1',[a.id]);}
  });
});
