import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createLocalJWKSet,exportJWK,generateKeyPair,SignJWT} from 'jose';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {ApiFault} from '../../supabase/functions/univeracademy-api/fault.ts';

const origin='https://teacher.stage-classroom.example.com', studentOrigin='https://mini.stage-classroom.example.com';
const issuer='https://clerk.stage-classroom.example.com', subject='user_fixture', sessionId='sess_fixture';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const teacher=id(1), testId=id(2), demo=id(3), fmt='mixed-v1';
const text=markdown=>({type:'text',markdown});
const ordinary={id:id(4),position:1,prompt_blocks:[text('Ordinary')],options:[11,12,13,14].map(n=>({id:id(n),blocks:[text(String(n))]})),
  correct_option_id:id(11),explanation_blocks:[text('ordinary answer')],individual_points:null};
const group={type:'matching',version:1,id:id(5),prompt_blocks:[{type:'formula',latex:'x^2',display:'block'}],
  choices:[...'ABCDEF'].map((label,index)=>({label,id:id(31+index),blocks:[text(label)]})),
  items:[0,1,2].map(index=>({id:id(41+index),position:index+1,prompt_blocks:[text('Item '+index)],correct_choice_id:id(31)}))};
const draft={title:'Sinov',duration_seconds:90,instructions_blocks:[text('Instructions')],grading_config:{individual_enabled:false},
  rows:[{id:ordinary.id,position:1,record:ordinary},{id:group.id,position:2,
    record:{type:'matching',version:1,id:group.id,position:2,group}}]};
const requestBody={format:fmt,testId,expectedRevision:7,draft};
const wire={id:testId,demo_id:demo,version_no:1,duration_seconds:90,status:'draft',revision:7,
  instructions_blocks:draft.instructions_blocks,grading_config:draft.grading_config};
const response=(id,revision)=>({format:fmt,id,revision});
const failure=(status,code)=>new ApiFault(code,status);

async function signer(){
  const {publicKey,privateKey}=await generateKeyPair('RS256');
  const jwk={...await exportJWK(publicKey),kid:'transport-fixture',alg:'RS256',use:'sig'};
  const seconds=Math.floor(Date.now()/1000), now=seconds*1000;
  const sign=(claims={})=>new SignJWT({iss:issuer,sub:subject,sid:sessionId,azp:origin,
    iat:seconds-1,nbf:seconds-1,exp:seconds+300,jti:randomUUID(),v:2,...claims})
    .setProtectedHeader({alg:'RS256',kid:jwk.kid}).sign(privateKey);
  return {sign,now,verifier:{issuer,authorizedParties:[origin],audience:{kind:'clerk_default_no_audience'},
    trustedKeys:createLocalJWKSet({keys:[jwk]}),now:()=>now}};
}

async function harness({enabled=true,omitFlag=false,absentPort=false,revoked=false,foreignOwner=false,unapproved=false}={}){
  const events=[], fixture=await signer();
  let state={revision:7,draft:null,receipts:new Map()}, active;
  const result=(...rows)=>({rows,rowCount:rows.length});
  const pool={async connect(){
    events.push('connect');
    assert.equal(active,undefined);
    const lease={role:'ua_test_login',phase:null,locked:false,working:null};
    active=lease;
    return {async query({text:raw,values:v}){
      const q=raw.trim().replace(/\s+/g,' ');
      if(q==='BEGIN'){events.push('begin');lease.working=structuredClone(state);return result();}
      if(q==='COMMIT'){events.push('commit');assert.equal(lease.role,'ua_test_login');state=lease.working;return result();}
      if(q==='ROLLBACK'){events.push('rollback');return result();}
      if(q.includes("set_config('ua.phase'")&&q.includes("set_config('ua.person_ids'")){
        assert.equal(v[0],'deny');lease.phase='deny';return result();
      }
      if(q.includes("set_config('ua.phase'")){lease.phase=v[0];events.push(v[0]);return result();}
      if(q.includes("set_config('ua.clerk_issuer'")){assert.deepEqual(v,[issuer,subject]);return result();}
      if(q.includes('pg_advisory_xact_lock')){assert.deepEqual(v,[JSON.stringify([issuer,subject])]);return result();}
      if(q.includes('ua_private.lock_clerk_identity')){
        assert.equal(lease.phase,'auth');assert.deepEqual(v,[issuer,subject]);events.push('map');
        return result({person_id:teacher,enabled:true});
      }
      if(q.includes("set_config('ua.person_ids'")){assert.deepEqual(v,[teacher,JSON.stringify([teacher])]);return result();}
      if(q.includes('ua_private.lock_people')){assert.deepEqual(v,[[teacher]]);events.push('person-lock');return result({id:teacher});}
      if(q.includes('clock_timestamp()'))return result({now_ms:String(fixture.now)});
      if(q.includes('FROM ua_private.clerk_identities')){
        assert.deepEqual(v,[issuer,subject,teacher]);events.push('identity-recheck');return result({person_id:teacher});
      }
      if(q.includes('current_user::text AS initial'))return result({initial:'ua_test_login'});
      if(q==='SET LOCAL ROLE ua_cabinet_stage'){
        assert.equal(lease.phase,'domain');assert.ok(events.includes('live'));events.push('SET ROLE');lease.role='ua_cabinet_stage';return result();
      }
      if(q.includes("set_config('role'")){assert.deepEqual(v,['ua_test_login']);lease.role=v[0];return result();}
      if(q.startsWith('WITH staff AS MATERIALIZED')){
        assert.equal(lease.role,'ua_cabinet_stage');assert.deepEqual(v,[teacher,'teacher']);events.push('actor');
        return unapproved ? result() : result({roles:['teacher'],profile:{first_name:'Ustoz'},univeracademy_id:'0100000001',
          all_groups:false,all_subjects:false,deletion_requested:false,approved_subjects:['physics'],subject_ids:['physics'],group_ids:[]});
      }
      if(q.includes("to_regclass('ua_cabinet.test_archive')"))return result({ready:true});
      if(q.includes('FROM ua_private.test_versions v JOIN ua_cabinet.test_owners t')){
        assert.equal(lease.role,'ua_cabinet_stage');assert.deepEqual(v,[testId,teacher,['physics']]);
        assert.ok(q.includes('FOR UPDATE OF v'));events.push('version-lock');lease.locked=true;
        if(foreignOwner)return result();
        return result({id:testId,revision:String(lease.working.revision),wire:{...wire,revision:lease.working.revision},
          published_snapshot:null,published:false,title:'Sinov',subject_id:'physics',status:'draft'});
      }
      if(q.startsWith('SELECT record FROM ua_private.draft_questions')){
        assert.ok(lease.locked);events.push('ordinary-rows');return result({record:ordinary});
      }
      throw new Error('unexpected synthetic SQL '+q);
    },release(){active=undefined;}};
  }};
  const mixedDraftPort=async args=>{
    events.push('typed');
    assert.ok(active?.locked);assert.equal(active.role,'ua_cabinet_stage');
    assert.equal(args.actorId,teacher);assert.equal(args.testId,testId);assert.equal(args.subjectId,'physics');
    assert.equal(args.lockedRevision,active.working.revision);
    const current=active.working;
    if(args.action==='readDraft')return {...response(testId,current.revision),draft:structuredClone(current.draft)};
    const payload=JSON.stringify({testId,expectedRevision:args.expectedRevision,draft:args.draft});
    events.push('receipt-check');
    const prior=current.receipts.get(args.commandKey);
    if(prior){
      if(prior.payload!==payload)throw failure(409,'IDEMPOTENCY_CONFLICT');
      return {kind:'replay',result:prior.response};
    }
    if(args.expectedRevision!==current.revision)throw failure(409,'RESOURCE_REVISION_CONFLICT');
    events.push('CAS');
    current.revision++;current.draft=structuredClone(args.draft);
    const saved=response(testId,current.revision);
    events.push('receipt-write');current.receipts.set(args.commandKey,{payload,response:saved});
    return {kind:'fresh',result:saved};
  };
  const api=createCabinetApi({enabled:true,teacherOrigin:origin,studentOrigin,pool,verifier:fixture.verifier,
    ...(omitFlag?{}:{mixedDraftEnabled:enabled}),mixedDraftPort:absentPort?undefined:mixedDraftPort,
    async liveness(p){
      events.push('live');assert.deepEqual([p.issuer,p.userId,p.sessionId],[issuer,subject,sessionId]);
      return {issuer,userId:subject,sessionId,status:revoked?'revoked':'active',accountEnabled:!revoked,expiresAt:fixture.now+300000};
    }});
  async function send(action,input,key=randomUUID(),claims){
    const token=await fixture.sign(claims);
    const res=await api.fetch(new Request(origin+'/api/v1/teacher/pilot/commands/'+action,
      {method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json','idempotency-key':key},
      body:JSON.stringify(input)}));
    return {status:res.status,body:await res.json()};
  }
  return {send,events,state:()=>state};
}

test('reserved mixed transport defaults off without any auth/DB or adapter calls',async()=>{
  for(const options of [{omitFlag:true},{enabled:false},{enabled:'true'},{enabled:1},{enabled:null},{absentPort:true}]){
    const h=await harness(options);
    const {status}=await h.send('updateDraft',requestBody);
    assert.equal(status,404);assert.deepEqual(h.events,[]);
  }
});

test('signed scoped Save → Reload retains private authored rows; response metadata and receipts are single',async()=>{
  const h=await harness(), key=randomUUID();
  assert.deepEqual(await h.send('updateDraft',requestBody,key),{status:200,body:{data:response(testId,8)}});
  const first=h.events.slice();
  for(const [before,after] of [['map','person-lock'],['identity-recheck','live'],['live','SET ROLE'],['SET ROLE','actor'],
    ['actor','version-lock'],['version-lock','typed'],['typed','receipt-check'],['receipt-check','CAS'],['CAS','receipt-write'],['receipt-write','commit']])
    assert.ok(first.includes(before)&&first.indexOf(before)<first.indexOf(after),before+' before '+after);
  assert.deepEqual(await h.send('readDraft',{format:fmt,testId}),{status:200,body:{data:{...response(testId,8),draft}}});
  assert.deepEqual(await h.send('updateDraft',requestBody,key),{status:200,body:{data:response(testId,8)}});
  const changed={...requestBody,draft:{...draft,title:'Changed'}};
  assert.equal((await h.send('updateDraft',changed,key)).status,409);
  assert.equal((await h.send('updateDraft',requestBody,randomUUID())).status,409);
  assert.equal(h.events.filter(x=>x==='CAS').length,1);
  assert.equal(h.events.filter(x=>x==='receipt-write').length,1);
  assert.equal(h.state().revision,8);assert.equal(h.state().receipts.size,1);
});

test('wrong signed party, revoked provider, denied locked owner or unapproved actor never calls port',async()=>{
  for(const [options,claims,status] of [[{}, {azp:'https://other.invalid'},401],
    [{revoked:true},undefined,401],[{foreignOwner:true},undefined,404],[{unapproved:true},undefined,403]]){
    const h=await harness(options);
    assert.equal((await h.send('updateDraft',requestBody,randomUUID(),claims)).status,status);
    assert.equal(h.events.includes('typed'),false);
    assert.equal(h.state().revision,7);
  }
});

test('marker-free ordinary read keeps existing authored response and never invokes typed port',async()=>{
  const h=await harness();
  const out=await h.send('readDraft',{testId});
  assert.equal(out.status,200);
  assert.deepEqual(out.body.data,{id:testId,revision:7,draft:{title:'Sinov',duration_seconds:90,
    instructions_blocks:draft.instructions_blocks,grading_config:draft.grading_config,
    questions:[{...ordinary,expected_revision:0}]}});
  assert.ok(h.events.includes('ordinary-rows'));assert.equal(h.events.includes('typed'),false);
});
