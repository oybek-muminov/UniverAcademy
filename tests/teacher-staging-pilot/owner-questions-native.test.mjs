import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {answerKey} from '../../runtime/teacher-staging-content.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,testClerk} from './credentials.mjs';
import {apiOrigin,good,richDocument,routes,studentOrigin} from './requests.mjs';

const migration=new URL('../../supabase/migrations/teacher-staging/up.sql',import.meta.url);
const never=async()=>assert.fail('Unexpected provider or external call');
// A valid 1x1 PNG, stored directly as the teacher's image (the upload path's converter is not under test here).
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==','base64');

test('the answer key covers choice, written and matching questions by the ids the preview shows',()=>{
  assert.deepEqual(answerKey([
    {id:'q1',options:[],correct_option_id:'o2'},
    {type:'written',id:'q2',parts:[{fields:[{id:'f1',accepted:['5','5,0']}]},{fields:[{id:'f2',accepted:['tezlik']}]}]},
    {type:'matching',id:'q3',group:{items:[{id:'i1',correct_choice_id:'c3'},{id:'i2',correct_choice_id:'c1'}]}}
  ]),{q1:['o2'],f1:['5','5,0'],f2:['tezlik'],i1:['c3'],i2:['c1']});
});

test('Owner sees one test’s questions with the answer key and its images, read-only',{timeout:120000},async t=>{
  const cluster=await createCluster(),{admin}=cluster;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await cluster.installDeletion();
  await admin.query(await readFile(migration,'utf8'));
  const login=await createServiceLogin(cluster,'qa_owner_questions',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}
  ]);
  let connects=0;
  pool=new pg.Pool({connectionString:login,max:2,connectionTimeoutMillis:5000,statement_timeout:6000,lock_timeout:4000});
  const provider=await testClerk();
  const cabinet=createCabinetApi({enabled:true,pool:{connect(){connects++;return pool.connect();}},teacherOrigin:party,ownerOrigin:ownerParty,
    studentOrigin,apiOrigin,verifier:provider.verifier,liveness:provider.liveness,allowLegacyTelegram:false},never);
  const owner=await provisionStaff(admin,'Ega','owner');
  const author=await provisionStaff(admin,'Fizika ustozi','teacher');
  const token=await provider.sign(owner.subject,{azp:ownerParty});
  const teacherToken=await provider.sign(author.subject);
  const teacher=routes(cabinet,'teacher',teacherToken);
  const get=(tail,bearer=token,origin=ownerParty)=>cabinet.fetch(new Request(ownerParty+'/api/v1/owner/pilot/'+tail,
    {headers:{origin,...(bearer?{authorization:'Bearer '+bearer}:{})}}));
  async function err(reply,status,code){
    const response=await reply,body=await response.json();
    assert.equal(response.status,status,JSON.stringify(body));
    if(code)assert.equal(body.error?.code,code);
  }

  const mediaId=randomUUID();
  await admin.query('INSERT INTO ua_cabinet.media(id,teacher_id,png) VALUES($1,$2,$3)',[mediaId,author.id,png]);
  const file=richDocument(mediaId);
  const draft=await good(teacher.command('importTest',file));
  const question=file.questions[0];

  await t.test('bad queries, other surfaces and other roles are refused before any read',async()=>{
    const before=connects;
    for(const q of ['questions','questions?testId=x','questions?testId='+draft.id+'&x=1','questions?id='+draft.id])await err(get(q),404,'NOT_FOUND');
    await err(get('questions?testId='+draft.id,null),401,'AUTH_REQUIRED');
    await err(get('questions?testId='+draft.id,token,party),403,'FORBIDDEN');
    assert.equal(connects,before);
    await err(teacher.call('questions?testId='+draft.id),404,'NOT_FOUND');
    await err(get('questions?testId='+draft.id,await provider.sign(author.subject,{azp:ownerParty})),403,'FORBIDDEN');
  });

  await t.test('the questions come with the answer key and Owner image addresses; nothing is written',async()=>{
    const audits=async()=>(await admin.query('SELECT count(*)::int n FROM ua_private.staff_audit')).rows[0].n;
    const before=await audits();
    const view=await good(get('questions?testId='+draft.id));
    assert.equal(await audits(),before);
    assert.equal(view.title,'Tekis harakat');
    assert.deepEqual(view.answers,{[view.questions[0].id]:[view.questions[0].options[1].id]});
    assert.equal(view.questions[0].options.length,4);
    assert.match(view.questions[0].text,/20 metr masofani/);
    const image=view.questions[0].blocks.find(b=>b.type==='image');
    assert.equal(image.asset.url,'/api/v1/owner/pilot/media/'+mediaId);
    assert.doesNotMatch(JSON.stringify(view),/\/teacher\/pilot\/media|Maxsus o‘qituvchi izohi/);
    assert.equal(question.correct_option_id,file.questions[0].options[1].id);
  });

  await t.test('the Owner reads the image as PNG; an unknown test or image is not found',async()=>{
    const image=await get('media/'+mediaId);
    assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
    await err(get('media/'+randomUUID()),404,'NOT_FOUND');
    await err(get('questions?testId='+randomUUID()),404,'NOT_FOUND');
  });

  await t.test('a test stays readable when its author is no longer an approved teacher',async()=>{
    await admin.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[author.id]);
    try{assert.equal((await good(get('questions?testId='+draft.id))).title,'Tekis harakat');}
    finally{await admin.query('UPDATE ua_private.staff_access SET approved=true WHERE person_id=$1',[author.id]);}
  });
});
