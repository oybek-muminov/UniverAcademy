import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,provisionStudent,testClerk} from './credentials.mjs';
import {apiOrigin,good,routes,studentOrigin} from './requests.mjs';

const migration=new URL('../../supabase/migrations/teacher-staging/up.sql',import.meta.url);
const path='/api/v1/owner/pilot/groups';
const missing='00000000-0000-4000-8000-000000000000';
const never=async()=>assert.fail('Unexpected provider or external call');
const one=async(db,query,args)=>(await db.query(query,args)).rows[0];

test('Owner group reads use existing restricted grants and never expose or execute transfer',{timeout:90000},async t=>{
  const cluster=await createCluster(),{admin}=cluster;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await cluster.installDeletion();
  await admin.query(await readFile(migration,'utf8'));
  const login=await createServiceLogin(cluster,'qa_owner_group_read',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}
  ]);
  let connects=0;
  pool=new pg.Pool({connectionString:login,max:2,connectionTimeoutMillis:5000,statement_timeout:6000,lock_timeout:4000});
  assert.deepEqual(await one(pool,'SELECT current_user AS role,rolsuper AS super,rolbypassrls AS bypass FROM pg_roles WHERE rolname=current_user'),
    {role:'qa_owner_group_read',super:false,bypass:false});
  const provider=await testClerk();
  const cabinet=createCabinetApi({enabled:true,ownerGroupReadEnabled:true,pool:{connect(){connects++;return pool.connect();}},teacherOrigin:party,ownerOrigin:ownerParty,
    studentOrigin,apiOrigin,verifier:provider.verifier,liveness:provider.liveness,allowLegacyTelegram:false},never);
  const owner=await provisionStaff(admin,'Ega','owner');
  const source=await provisionStaff(admin,'Amaldagi ustoz','teacher');
  const dest=await provisionStaff(admin,'Yangi ustoz','teacher');
  const unapproved=await provisionStaff(admin,'Tasdiqlanmagan ega','owner');
  const broad=await provisionStaff(admin,'Keng vakolat','teacher');
  const revoked=await provisionStaff(admin,'Vakolati qaytarilgan','teacher');
  const deleting=await provisionStaff(admin,'O‘chirishni so‘ragan','teacher');
  const other=await provisionStaff(admin,'Boshqa fan','teacher');
  const student=await provisionStudent(admin,'Maxfiy o‘quvchi','0100000190',711000190,{clerk:provider});
  const token=await provider.sign(owner.subject,{azp:ownerParty});
  const teacherToken=await provider.sign(source.subject);
  const teacher=routes(cabinet,'teacher',teacherToken);
  const request=(suffix='',bearer=token,method='GET',origin=ownerParty)=>cabinet.fetch(new Request(ownerParty+path+suffix,
    {method,headers:{origin,...(bearer?{authorization:'Bearer '+bearer}:{}),...(method==='OPTIONS'?{'access-control-request-method':'GET'}:{})}}));
  async function err(reply,status,code){
    const response=await reply,body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    if(code)assert.equal(body.error?.code,code);
    assert.equal(Object.hasOwn(body,'data'),false);
  }
  async function makeGroup(name){
    const row=await good(teacher.command('createGroup',{name,subjectId:'physics'}));
    return {id:row.id,name,subjectId:'physics'};
  }

  await t.test('query, method and surface boundaries deny before runtime transaction',async()=>{
    const before=connects;
    for(const q of ['?groupId=x','?after=x','?after='+missing+'&after='+missing,'?revision=1',
      '?groupId='+missing+'&after='+missing,'?groupId='+missing+'&revision=01&after='+missing,
      '?groupId='+missing+'&revision=9007199254740992&after='+missing,'?groupId='+missing+'&extra=1','?groupId=%30'+missing.slice(1)])
      await err(request(q),404,'NOT_FOUND');
    await err(request('',token,'POST'),404,'NOT_FOUND');
    await err(request('',token,'GET',party),403,'FORBIDDEN');
    await err(request('',null),401,'AUTH_REQUIRED');
    assert.equal(connects,before);
    const preflight=await request('?groupId='+missing,null,'OPTIONS');
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get('access-control-allow-methods'),'GET');
    assert.equal(connects,before);
  });

  await t.test('wrong party, teacher, student and unapproved Owner do not get group data',async()=>{
    await err(request('',teacherToken),401);
    await err(request('',await provider.sign(source.subject,{azp:ownerParty})),403,'FORBIDDEN');
    await err(request('',student.token),401);
    await admin.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[unapproved.id]);
    await err(request('',await provider.sign(unapproved.subject,{azp:ownerParty})),403,'FORBIDDEN');
  });

  let g;
  await t.test('empty list, real group pagination, exact projection and active groups only',async()=>{
    assert.deepEqual(await good(request()),{groups:[],nextAfter:null,transferEnabled:false});
    const fixtures=[];
    for(let i=0;i<21;i++) fixtures.push(await makeGroup('Guruh '+i));
    g=fixtures[0];
    const sorted=fixtures.slice().sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    const first=await good(request());
    assert.deepEqual(first,{groups:sorted.slice(0,20),nextAfter:sorted[19].id,transferEnabled:false});
    assert.deepEqual(await good(request('?after='+first.nextAfter)),{groups:sorted.slice(20),nextAfter:null,transferEnabled:false});
    await err(request('?groupId='+missing),404,'NOT_FOUND');
  });

  await t.test('details show only defensible destinations, stay advisory and create no writes',async()=>{
    await admin.query('UPDATE ua_private.staff_access SET all_groups=true WHERE person_id=$1',[broad.id]);
    await admin.query("UPDATE ua_private.staff_subject_scope SET revoked_at_ms=1 WHERE person_id=$1 AND subject_id='physics'",[revoked.id]);
    await admin.query("DELETE FROM ua_private.teacher_subject_approvals WHERE person_id=$1 AND subject_id='physics'",[other.id]);
    await good(routes(cabinet,'teacher',await provider.sign(deleting.subject)).command('requestAccountDeletion',{}));
    const q='?groupId='+g.id;
    const snapshot=()=>one(admin,"SELECT (SELECT to_jsonb(x) FROM ua_private.groups x WHERE id=$1) AS effective_group,(SELECT to_jsonb(x) FROM ua_cabinet.group_requests x WHERE id=$1) AS request,(SELECT count(*)::int FROM ua_private.staff_audit) AS audits,(SELECT count(*)::int FROM ua_private.staff_receipts) AS receipts",[g.id]);
    const before=await snapshot();
    const first=await good(request(q));
    assert.deepEqual(first,{...g,currentTeacher:{displayName:'Amaldagi ustoz Sinov'},revision:String(before.effective_group.revision),
      blocker:null,destinations:[{id:dest.id,displayName:'Yangi ustoz Sinov'}],nextAfter:null,transferEnabled:false});
    assert.deepEqual(await snapshot(),before);
    await err(request(q+'&revision='+(BigInt(first.revision)+1n)+'&after='+dest.id),409,'GROUP_SNAPSHOT_STALE');
    assert.deepEqual((await good(request(q+'&revision='+first.revision+'&after='+dest.id))).destinations,[]);
    await admin.query("UPDATE ua_private.staff_subject_scope SET revoked_at_ms=1 WHERE person_id=$1 AND subject_id='physics'",[dest.id]);
    assert.deepEqual((await good(request(q))).destinations,[]);
    await admin.query("UPDATE ua_private.staff_subject_scope SET revoked_at_ms=NULL WHERE person_id=$1 AND subject_id='physics'",[dest.id]);
  });

  await t.test('changed scope and scheduled exam block the preview, without returning exam or student data',async()=>{
    const q='?groupId='+g.id;
    try{
      await admin.query('UPDATE ua_private.staff_group_scope SET revoked_at_ms=1 WHERE group_id=$1 AND person_id=$2',[g.id,source.id]);
      const blocked=await good(request(q));
      assert.equal(blocked.blocker,'GROUP_SCOPE_UNAVAILABLE');assert.deepEqual(blocked.destinations,[]);
    }finally{await admin.query('UPDATE ua_private.staff_group_scope SET revoked_at_ms=NULL WHERE group_id=$1 AND person_id=$2',[g.id,source.id]);}
    await good(teacher.command('addMember',{groupId:g.id,univeracademy_id:student.cabinetId}));
    const draft=await good(teacher.command('importTest',{title:'Maxfiy imtihon',duration_seconds:300,
      questions:[{text:'2+2',options:['1','2','3','4'],correctIndex:3}]}));
    await good(teacher.command('publishTest',{testId:draft.id}));
    await good(teacher.command('assignTest',{groupId:g.id,testId:draft.id,startsAt:Date.now()+600_000}));
    const response=await good(request(q));
    assert.equal(response.blocker,'EXAM_NOT_CLOSED');assert.deepEqual(response.destinations,[]);
    assert.equal(response.transferEnabled,false);
    assert.deepEqual(Object.keys(response).sort(),['blocker','currentTeacher','destinations','id','name','nextAfter','revision','subjectId','transferEnabled']);
    assert.ok(!JSON.stringify(response).includes(student.id));
    assert.ok(!JSON.stringify(response).includes(draft.id));
  });
});
