import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {runStagingPilot} from '../../runtime/teacher-staging-store.mjs';

const id=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const teacher=id(1),testId=id(2),demoId=id(3),groupId=id(4);
const identity={role:'teacher',personId:teacher};
const key='typed-delete-fixture';
const hash=text=>createHash('sha256').update(text).digest('hex');
const input={testId};
let fixture=0;

function fake({typed=[],typedPublication=false,assigned=false,scoped=true,exists=true,teacherApproved=true}={}){
  const calls=[],receipts=new Map();
  const state={exists,archived:false,audit:0};
  const db={personIds:[teacher],now:1000,client:{
    host:'synthetic-only',port:0,database:'retire-fence-'+(++fixture),
    async query({text,values}){
      let rows;
      if(text.startsWith('WITH staff AS MATERIALIZED')){
        assert.deepEqual(values,[teacher,'teacher']);calls.push('actor');
        rows=teacherApproved?[{roles:['teacher'],approved_subjects:['physics'],group_ids:[],subject_ids:[]}]:[];
      }else if(text.startsWith('SELECT v.demo_id,')&&text.includes(' AS typed_publication FROM ua_private.test_versions')){
        assert.deepEqual(values,[testId,teacher,['physics']]);assert.match(text,/FOR UPDATE OF v$/);
        calls.push('lock');rows=scoped&&state.exists?[{demo_id:demoId,typed_publication:typedPublication}]:[];
      }else if(text.startsWith('SELECT 1 FROM ua_private.draft_questions')){
        assert.deepEqual(values,[testId]);assert.match(text,/record \? 'type' OR record \? 'version'/);
        assert.ok(calls.lastIndexOf('lock')>=0 && calls[calls.length-1]==='lock');
        calls.push('typed-probe');rows=typed.some(r=>Object.hasOwn(r,'type')||Object.hasOwn(r,'version'))?[{}]:[];
      }else if(text==='SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2'){
        assert.equal(values[0],teacher);calls.push('receipt');rows=receipts.has(values[1])?[receipts.get(values[1])]:[];
      }else if(text==='SELECT count(*)::int n FROM ua_private.assignments WHERE version_id=$1'){
        assert.deepEqual(values,[testId]);calls.push('assignments');rows=[{n:assigned?1:0}];
      }else if(text==="SELECT to_regclass('ua_cabinet.test_archive') IS NOT NULL AS ready"){
        assert.deepEqual(values,[]);calls.push('archive-ready');rows=[{ready:true}];
      }else if(text.startsWith('INSERT INTO ua_cabinet.test_archive(')){
        assert.deepEqual(values,[testId,teacher]);calls.push('archive');state.archived=true;rows=[];
      }else if(text.startsWith('SELECT count(*)::int n FROM ua_private.test_versions WHERE demo_id=')){
        assert.deepEqual(values,[demoId,testId]);calls.push('siblings');rows=[{n:0}];
      }else if(text.startsWith('WITH questions AS (DELETE FROM ua_private.draft_questions')){
        assert.deepEqual(values,[testId,demoId]);calls.push('hard-delete');state.exists=false;rows=[{id:demoId}];
      }else if(text.startsWith('INSERT INTO ua_private.staff_receipts(')){
        assert.equal(values[0],teacher);calls.push('write-receipt');receipts.set(values[1],{payload:values[2],response:values[3]});rows=[];
      }else if(text.startsWith('INSERT INTO ua_private.staff_audit(')){
        assert.equal(values[1],teacher);calls.push('write-audit');state.audit++;rows=[];
      }else assert.fail('Unexpected test statement: '+text);
      return {rows:structuredClone(rows)};
    },
  }};
  const seed=(action,body,response)=>receipts.set(teacher+'/staging/'+action+'/'+hash(key),{payload:hash(JSON.stringify(body)),response});
  return {state,receipts,calls,seed,run:(action='deleteTest',body=input,requestKey=key)=>runStagingPilot(db,identity,action,body,requestKey)};
}

test('all explicit typed markers are refused after the scoped lock before receipt replay or writes',async()=>{
  for(const marker of [{type:'matching',version:1},{type:'matching',version:99},{type:null},{version:1},{type:'future'}]){
    for(const existingReceipt of [false,true]){
      const f=fake({typed:[{id:id(5)},{...marker,privateAnswer:'never exposed'}]});
      if(existingReceipt)f.seed('deleteTest',input,{id:testId,outcome:'deleted'});
      await assert.rejects(f.run(),{code:'VERSION_FROZEN',status:409});
      assert.deepEqual(f.calls,['actor','lock','typed-probe']);
      assert.deepEqual(f.state,{exists:true,archived:false,audit:0});
      assert.equal(f.receipts.size,Number(existingReceipt));
    }
  }
});

test('unapproved or out-of-scope deletion never inspects draft rows or writes',async()=>{
  const a=fake({teacherApproved:false,typed:[{type:'matching'}]});
  await assert.rejects(a.run(),{code:'FORBIDDEN',status:403});
  assert.deepEqual(a.calls,['actor']);
  const b=fake({scoped:false,typed:[{type:'matching'}]});
  await assert.rejects(b.run(),{code:'NOT_FOUND',status:404});
  assert.deepEqual(b.calls,['actor','lock','receipt','receipt']);
});

test('ordinary unassigned delete keeps hard deletion and authorized replay after absence',async()=>{
  const f=fake({typed:[{id:id(5)}]});
  assert.deepEqual(await f.run(),{id:testId,outcome:'deleted'});
  assert.deepEqual(f.calls,['actor','lock','typed-probe','receipt','receipt','assignments','siblings','hard-delete','write-receipt','write-audit']);
  assert.deepEqual(f.state,{exists:false,archived:false,audit:1});
  f.calls.length=0;
  assert.deepEqual(await f.run(),{id:testId,outcome:'deleted'});
  assert.deepEqual(f.calls,['actor','lock','receipt']);
  assert.equal(f.state.audit,1);
});

test('ordinary assigned delete retains archive and exact one-write replay',async()=>{
  const f=fake({assigned:true});
  assert.deepEqual(await f.run(),{id:testId,outcome:'archived'});
  assert.deepEqual(f.calls,['actor','lock','typed-probe','receipt','receipt','assignments','archive-ready','archive','write-receipt','write-audit']);
  f.calls.length=0;
  assert.deepEqual(await f.run(),{id:testId,outcome:'archived'});
  assert.deepEqual(f.calls,['actor','lock','typed-probe','receipt']);
  assert.deepEqual(f.state,{exists:true,archived:true,audit:1});
});

test('deleteGroup receipt replay is untouched and never reads test rows',async()=>{
  const f=fake({typed:[{type:'matching'}]});
  const group={groupId},response={id:groupId,outcome:'archived'};
  f.seed('deleteGroup',group,response);
  assert.deepEqual(await f.run('deleteGroup',group),response);
  assert.deepEqual(f.calls,['actor','receipt']);
});

test('published format marker alone blocks delete and old receipts, even with no authored rows',async()=>{
  const f=fake({typedPublication:true});
  f.seed('deleteTest',input,{id:testId,outcome:'deleted'});
  await assert.rejects(f.run(),{code:'VERSION_FROZEN',status:409});
  assert.deepEqual(f.calls,['actor','lock']);
  assert.equal(f.state.exists,true);
  assert.equal(f.receipts.size,1);
});