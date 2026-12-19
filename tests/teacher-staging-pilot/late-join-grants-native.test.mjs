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

test('a student who joins later is given the group\'s open tests only',{timeout:180000},async t=>{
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
  const ali=await provisionStudent(db,'Ali','0101000061',711120061,{clerk}),vali=await provisionStudent(db,'Vali','0101000062',711120062,{clerk});
  const ega=routes(api,'owner',await clerk.sign(owner.subject,{azp:ownerParty}));
  const ta=routes(api,'teacher',await clerk.sign(a.subject)),tb=routes(api,'teacher',await clerk.sign(b.subject));
  const one=async(sql,values=[])=>(await db.query(sql,values)).rows[0];
  const ga=await good(ta.command('createGroup',{name:'A guruh',subjectId:'physics'}));
  const gb=await good(tb.command('createGroup',{name:'B guruh',subjectId:'physics'}));
  const late=await provisionStudent(db,'Late','0101000072',711120072,{clerk});
  const cara=await provisionStudent(db,'Cara','0101000073',711120073,{clerk});
  const publish=async(teacher,title)=>{const d=await good(teacher.command('importTest',plainTest(title)));await good(teacher.command('publishTest',{testId:d.id}));return d;};
  const [open,closed,cancelled]=[await publish(ta,'Ochiq'),await publish(ta,'Yopiq'),await publish(ta,'Bekor')];
  await good(ta.command('addMember',{groupId:ga.id,univeracademy_id:ali.cabinetId}));
  const given={};
  for(const d of [open,closed,cancelled])given[d.id]=(await good(ta.command('assignTest',{groupId:ga.id,testId:d.id}))).id;
  await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
  await db.query(`UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb((extract(epoch FROM now())*1000-1000)::bigint)) WHERE id=$1`,[given[closed.id]]);
  await db.query(`UPDATE ua_private.assignments SET record=jsonb_set(record,'{cancelled}','true'::jsonb) WHERE id=$1`,[given[cancelled.id]]);
  await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');
  const grants=async id=>(await db.query('SELECT assignment_id FROM ua_private.grants WHERE person_id=$1',[id])).rows.map(r=>r.assignment_id);

  let attempt;
  await t.test('only the open test is granted, and the student can start it; adding twice changes nothing',async()=>{
    const added=await good(ta.command('addMember',{groupId:ga.id,univeracademy_id:late.cabinetId}));
    assert.equal(added.openTestsGranted,1);
    assert.deepEqual(await grants(late.id),[given[open.id]]);
    await good(ta.command('addMember',{groupId:ga.id,univeracademy_id:late.cabinetId},randomUUID()));
    assert.equal((await grants(late.id)).length,1);
    attempt=await good(routes(api,'student',late.token).command('startAttempt',{assignmentId:given[open.id]}));
    assert.equal(attempt.status,'in_progress');
  });

  await t.test('after a change of group only the new group\'s open test works; the Owner\'s add grants too',async()=>{
    const dan=await provisionStudent(db,'Dan','0101000074',711120074,{clerk}),eve=await provisionStudent(db,'Eve','0101000075',711120075,{clerk});
    await good(tb.command('addMember',{groupId:gb.id,univeracademy_id:dan.cabinetId}));
    const bOpen=await good(tb.command('assignTest',{groupId:gb.id,testId:(await publish(tb,'B ochiq')).id}));
    await good(ta.command('addMember',{groupId:ga.id,univeracademy_id:cara.cabinetId}));
    await good(ta.command('removeMember',{groupId:ga.id,univeracademy_id:cara.cabinetId}));
    assert.equal((await good(tb.command('addMember',{groupId:gb.id,univeracademy_id:cara.cabinetId}))).openTestsGranted,1);
    const student=routes(api,'student',cara.token);
    await rejected(student.command('startAttempt',{assignmentId:given[open.id]}),403);
    assert.equal((await good(student.command('startAttempt',{assignmentId:bOpen.id}))).status,'in_progress');
    assert.equal((await good(ega.command('addMember',{groupId:gb.id,univeracademy_id:eve.cabinetId}))).openTestsGranted,1);
  });

  await t.test('a student who already finished the same test cannot take it again',async()=>{
    const student=routes(api,'student',late.token),a=given[open.id];
    await good(student.command('submitAttempt',{attemptId:attempt.id}));
    await db.query('DELETE FROM ua_private.grants WHERE person_id=$1',[late.id]);
    await good(ta.command('removeMember',{groupId:ga.id,univeracademy_id:late.cabinetId}));
    assert.equal((await good(ta.command('addMember',{groupId:ga.id,univeracademy_id:late.cabinetId}))).openTestsGranted,1);
    await rejected(student.command('startAttempt',{assignmentId:a}),409);
  });
});
