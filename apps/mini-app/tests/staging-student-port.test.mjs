import test from 'node:test';
import assert from 'node:assert/strict';
import {createStagingStudentPort} from '../src/staging-student-port.ts';
import {nextScheduleDelay,openingLabel,analysisUnlockLabel} from '../src/group-test-schedule.mjs';
import {StudentFailure} from '../src/transport.ts';
const api = 'https://api.example.org/api/v1';
function harness(fetcher) {
  let person = 'student-one';
  const requests=[];
  const port = createStagingStudentPort({baseUrl:api,person,current:()=>person,access:async fn=>fn('opaque-test'),
    fetcher:async request=>{requests.push(request);return fetcher(request);}});
  return {port,requests,change(){person='student-two'}};
}
test('the staged dashboard and commands use the original student proof and carry no chosen actor',async()=>{
  const h=harness(async req => {
    assert.equal(req.headers.get('Authorization'),'Bearer opaque-test');
    assert.equal(req.credentials,'omit'); assert.equal(req.redirect,'error');
    if(req.method==='GET')return Response.json({data:{role:'student',person_id:'student-one',group:null,assignments:[],results:[]}});
    assert.equal(req.headers.get('Idempotency-Key'),'the-same-retry-key');
    assert.deepEqual(await req.json(),{token:'grp_token'});
    return Response.json({data:{id:'g',name:'Fizika'}});
  });
  await h.port.dashboard();
  assert.deepEqual(await h.port.command('acceptInvite',{token:'grp_token'},'the-same-retry-key'),{id:'g',name:'Fizika'});
  assert.deepEqual(h.requests.map(r=>r.url),[api+'/student/pilot/dashboard',api+'/student/pilot/commands/acceptInvite']);
  h.change(); await assert.rejects(h.port.dashboard(),{code:'ACCESS_SUPERSEDED'});assert.equal(h.requests.length,2);
});
test('cross-account dashboards, unknown routes and media outside the active scoped resource are rejected',async()=>{
  const h=harness(async()=>Response.json({data:{role:'student',person_id:'student-two',assignments:[],results:[]}}));
  await assert.rejects(h.port.dashboard(),{code:'RESPONSE_INVARIANT_FAILED'});
  assert.throws(()=>h.port.command('../admin',{},'key'),StudentFailure);
  for(const url of ['https://elsewhere.example/diagram','/api/v1/teacher/pilot/media/img','/api/v1/student/pilot/media/img?secret=x']) {
    await assert.rejects(h.port.media({asset:{asset_id:'img',url}},new AbortController().signal));
  }
  assert.equal(h.requests.length,1);
  const media=harness(async req=>{
    assert.equal(req.headers.get('authorization'),'Bearer opaque-test');
    return new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/png'}});
  });
  const blob=await media.port.media({asset:{asset_id:'img',url:'/api/v1/student/pilot/media/img'}},new AbortController().signal);
  assert.equal(blob.type,'image/png');assert.equal(blob.size,2);
});


test('scheduled group tests use the server clock and show the opening time in Tashkent',async()=>{
  const opensAt=Date.UTC(2026,10,21,19,30), closesAt=opensAt+86_400_000, serverNow=opensAt-30000;
  const entry={id:'exam',title:'Fizika',status:'scheduled',attemptId:null,opensAt,closesAt};
  const response=row=>Response.json({data:{role:'student',person_id:'student-one',group:null,serverNow,assignments:[row],results:[]}});
  const dashboard=await harness(()=>response(entry)).port.dashboard();
  assert.match(openingLabel(opensAt),/00:30/);
  assert.equal(nextScheduleDelay(dashboard,10000),20050);
  assert.equal(nextScheduleDelay({...dashboard,assignments:[{...entry,status:'closed'}]},0),null);
  await assert.rejects(harness(()=>response({...entry,opensAt:null})).port.dashboard(),{code:'RESPONSE_INVARIANT_FAILED'});
  await assert.rejects(harness(()=>response({...entry,closesAt:opensAt-1})).port.dashboard(),{code:'RESPONSE_INVARIANT_FAILED'});
  assert.equal((await harness(()=>response({id:'old',title:'Avvalgi test',status:'available',attemptId:null})).port.dashboard()).assignments.length,1);
});

test('public group directory and join are scoped, explicit, typed, and paginated',async()=>{
  const id='00000000-0000-4000-8000-000000000001', next='00000000-0000-4000-8000-000000000002';
  const group={id,name:'Fizika',subjects:[{id:'physics',title:'Fizika'}],teachers:[{name:'Ustoz',subjectId:'physics'}],memberCount:7};
  const h=harness(async req=>{
    const url=new URL(req.url);
    if(url.pathname.endsWith('/dashboard'))return Response.json({data:{role:'student',person_id:'student-one',group:null,assignments:[],results:[],openGroupsEnabled:true}});
    if(url.pathname.endsWith('/open-groups'))return Response.json({data:{groups:[group],nextAfter:url.search?null:next}});
    assert.equal(url.pathname,'/api/v1/student/pilot/commands/joinOpenGroup');
    assert.equal(req.headers.get('idempotency-key'),'join-key');assert.deepEqual(await req.json(),{groupId:id});
    return Response.json({data:{id,name:group.name,status:'active'}});
  });
  await h.port.dashboard();assert.equal(h.requests.length,1);
  assert.deepEqual(await h.port.openGroups(),{groups:[group],nextAfter:next});
  await h.port.openGroups(next);assert.equal(h.requests[2].url,api+'/student/pilot/open-groups?after='+next);
  assert.throws(()=>h.port.command('joinOpenGroup',{groupId:id,studentId:'someone'},'join-key'),StudentFailure);
  await assert.rejects(h.port.openGroups('../other'),{code:'RESPONSE_INVARIANT_FAILED'});
  assert.equal(h.requests.length,3);
  assert.equal((await h.port.command('joinOpenGroup',{groupId:id},'join-key')).id,id);
  h.change();await assert.rejects(h.port.openGroups(),{code:'ACCESS_SUPERSEDED'});
  const corrupt=harness(()=>Response.json({data:{groups:[{...group,memberCount:-1}],nextAfter:null}}));
  await assert.rejects(corrupt.port.openGroups(),{code:'RESPONSE_INVARIANT_FAILED'});
});

test('ordinary and mixed submits retry only MEMBERSHIP_BUSY with the identical key and payload',async()=>{
  const id='00000000-0000-4000-8000-000000000005',body={attemptId:id};
  for(const mixed of [false,true]){
    const seen=[],deadlineAt=new Date(Date.now()+60000).toISOString();
    const result={earned:'1.0',maximum:'1.0',percentage:'100.00'};
    const value=mixed?{format:'mixed-v1',id,status:'submitted',deadlineAt,serverNow:Date.now(),instructions:[],questionCount:1,questions:[],answers:[],result}:result;
    const port=createStagingStudentPort({baseUrl:api,person:'one',current:()=> 'one',access:fn=>fn('proof'),mixedV1:mixed,fetcher:async req=>{
      seen.push({key:req.headers.get('Idempotency-Key'),body:await req.json()});
      return seen.length===1?Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:409}):Response.json({data:value});
    }});
    const retry={canRetry:()=>true,signal:new AbortController().signal};
    assert.deepEqual(await (mixed?port.mixedCommand('submitAttempt',body,'same-key',retry):port.command('submitAttempt',body,'same-key',retry)),value);
    assert.equal(seen.length,2);assert.deepEqual(seen[0],seen[1]);
    assert.deepEqual(seen[0],{key:'same-key',body:mixed?{...body,format:'mixed-v1'}:body});
  }
});
test('submit retries stop on another conflict, expiry, abort, or account switch',async()=>{
  const input={attemptId:'id'},signal=new AbortController().signal;
  const h=harness(()=>Response.json({error:{code:'REVISION_CONFLICT'}},{status:409}));
  await assert.rejects(h.port.command('submitAttempt',input,'same',{canRetry:()=>true,signal}),{code:'REVISION_CONFLICT'});
  assert.equal(h.requests.length,1);
  const wrongStatus=harness(()=>Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:410}));
  await assert.rejects(wrongStatus.port.command('submitAttempt',input,'same',{canRetry:()=>true,signal}),{code:'MEMBERSHIP_BUSY'});
  assert.equal(wrongStatus.requests.length,1);
  const deadline=harness(()=>Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:409}));
  await assert.rejects(deadline.port.command('submitAttempt',input,'same',{canRetry:()=>false,signal}),{code:'MEMBERSHIP_BUSY'});
  assert.equal(deadline.requests.length,1);
  const controller=new AbortController();
  const aborted=harness(()=>{setTimeout(()=>controller.abort(),20);return Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:409});});
  await assert.rejects(aborted.port.command('submitAttempt',input,'same',{canRetry:()=>true,signal:controller.signal}),{name:'AbortError'});
  assert.equal(aborted.requests.length,1);
  const switched=harness(()=>{setTimeout(()=>switched.change(),20);return Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:409});});
  await assert.rejects(switched.port.command('submitAttempt',input,'same',{canRetry:()=>true,signal}),{code:'ACCESS_SUPERSEDED'});
  assert.equal(switched.requests.length,1);
});

test('analysis notice uses the group deadline in Tashkent, never assumes missing time',()=>{
  assert.equal(analysisUnlockLabel(Date.UTC(2026,11,20,19)),'To‘g‘ri javoblarni 21-dekabr, soat 00:00 dan keyin ko‘rishingiz mumkin.');
  assert.match(analysisUnlockLabel(Date.UTC(2026,0,1,12,15)),/1-yanvar, soat 17:15/);
  assert.match(analysisUnlockLabel(undefined),/muddati tugagach/);
  assert.match(analysisUnlockLabel(NaN),/muddati tugagach/);
});
