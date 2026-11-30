import test from 'node:test';
import assert from 'node:assert/strict';
import {runStagingPilot} from '../../runtime/teacher-staging-store.mjs';

const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const teacher=u(1),id=u(2),demo=u(3),qid=u(4),tagId=u(5);
const identity={role:'teacher',personId:teacher};
const key='synthetic-persistent-request';
const block=markdown=>({type:'text',markdown});
const options=['A','B','C','D'].map((label,i)=>({id:u(i+10),blocks:[block(label)]}));
const ordinary={id:qid,position:1,prompt_blocks:[block('Savol')],options,correct_option_id:options[0].id,explanation_blocks:[]};
const wire={id,demo_id:demo,version_no:1,duration_seconds:300,instructions_blocks:[block('Yo‘riqnoma')],status:'draft',revision:1,
  grading_config:{individual_enabled:false}};
const inputs={updateDraft:{testId:id,expectedRevision:1,draft:{title:'Synthetic',duration_seconds:300,questions:[ordinary]}},publishTest:{testId:id}};
const storedSecret='PRIVATE_MATCHING_FIXTURE';
let databaseId=0;

function fake({questions=[ordinary],scoped=true,approved=true,archive=false}={}){
  const calls=[],receipts=new Map();
  const row={wire:structuredClone(wire),subject_id:'physics',title:'Synthetic',published_snapshot:null};
  let rows=structuredClone(questions);
  const tx={personIds:[teacher],now:1000,client:{
    host:'fixture-only',port:0,database:'typed-guard-'+(++databaseId),
    async query({text,values}){
      let result;
      if(text.startsWith('WITH staff AS MATERIALIZED')){
        calls.push('actor');assert.deepEqual(values,[teacher,'teacher']);
        result=approved?[{roles:['teacher'],approved_subjects:['physics'],group_ids:[],subject_ids:[]}]:[];
      } else if(text==="SELECT to_regclass('ua_cabinet.test_archive') IS NOT NULL AS ready"){
        calls.push('archive_schema');assert.deepEqual(values,[]);result=[{ready:true}];
      } else if(text.startsWith('SELECT v.id,v.published_snapshot IS NOT NULL AS has_snapshot,')){
        calls.push('meta');assert.match(text,/FOR UPDATE OF v$/);assert.match(text,/NOT EXISTS.*test_archive/);
        assert.deepEqual(values,[id,teacher,['physics']]);
        result=scoped&&!archive?[{id,has_snapshot:row.published_snapshot!==null,typed_publication:row.published_snapshot!==null&&Object.hasOwn(row.published_snapshot,'format')}]:[];
      } else if(text.startsWith('SELECT 1 FROM ua_private.draft_questions')&&text.includes("record ? 'version'")){
        calls.push('markers');assert.deepEqual(values,[id]);
        result=rows.some(r=>r!==null&&typeof r==='object'&&(Object.hasOwn(r,'type')||Object.hasOwn(r,'version')))?[{found:1}]:[];
      } else if(text.startsWith('SELECT v.wire,v.published_snapshot,d.subject_id,d.title')){
        calls.push('lock');assert.match(text,/FOR UPDATE OF v$/);assert.match(text,/NOT EXISTS.*test_archive/);
        assert.deepEqual(values,[id,teacher,['physics']]);result=scoped&&!archive?[row]:[];
      } else if(text==='SELECT record FROM ua_private.draft_questions WHERE version_id=$1 ORDER BY position'){
        calls.push('questions');assert.deepEqual(values,[id]);result=rows.map(record=>({record}));
      } else if(text==='SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2'){
        calls.push('receipt');assert.equal(values[0],teacher);
        const found=receipts.get(values[1]);result=found?[found]:[];
      } else if(text==='DELETE FROM ua_private.draft_questions WHERE version_id=$1 RETURNING id'){
        calls.push('delete_rows');assert.deepEqual(values,[id]);result=rows.map(r=>({id:r.id}));rows=[];
      } else if(text.startsWith('INSERT INTO ua_private.draft_questions(')){
        calls.push('insert_rows');assert.equal(values[0],id);rows=JSON.parse(values[1]);result=[];
      } else if(text.startsWith('UPDATE ua_private.test_versions SET revision=$2,wire=$3')){
        calls.push('save');assert.equal(values[0],id);assert.equal(values[3],row.wire.revision);
        assert.equal(values[1],row.wire.revision+1);row.wire=values[2];result=[{id}];
      } else if(text.startsWith("UPDATE ua_private.test_versions SET revision=$2,status='published'")){
        calls.push('publish');assert.equal(values[0],id);assert.equal(values[4],row.wire.revision);
        assert.equal(values[1],row.wire.revision+1);row.wire=values[2];row.published_snapshot=values[3];result=[{id}];
      } else if(text.startsWith('INSERT INTO ua_private.staff_receipts(')){
        calls.push('write_receipt');assert.equal(values[0],teacher);receipts.set(values[1],{payload:values[2],response:values[3]});result=[];
      } else if(text.startsWith('INSERT INTO ua_private.staff_audit(')){
        calls.push('write_audit');assert.equal(values[1],teacher);result=[];
      } else assert.fail('Unexpected fake statement: '+text);
      return {rows:structuredClone(result)};
    }
  }};
  return {calls,row,receipts,tx,replaceRows(next){rows=structuredClone(next);},
    run(action,requestKey=key,input=inputs[action]){return runStagingPilot(tx,identity,action,input,requestKey);}};
}

for(const action of Object.keys(inputs)){
  test(action+' rejects typed drafts before receipt lookup or writes, with or without an old receipt',async()=>{
    for(const prior of [false,true]){
      const f=fake();
      if(prior){
        await f.run(action);
        f.row.wire=structuredClone(wire); // Synthetic draft-state branch with a genuine earlier receipt.
        f.row.published_snapshot=null;
      }
      for(const variant of [{type:'matching',version:1},{type:'matching',version:99},{type:'matching'},{type:null},{type:'future'},{version:1}]){
        f.replaceRows([ordinary,{id:tagId,position:2,...variant,group:{correct_option_id:storedSecret}}]);
        const before=structuredClone(f.row),count=f.receipts.size;
        f.calls.length=0;
        await assert.rejects(f.run(action),error=>{
          assert.equal(error.status,422);assert.equal(error.code,'VALIDATION_ERROR');
          assert.ok(!String(error).includes(storedSecret));return true;
        });
        assert.deepEqual(f.calls.filter(x=>x!=='archive_schema'),action==='publishTest'?['actor','meta','markers']:['actor','lock','questions']);
        assert.deepEqual(f.row,before);assert.equal(f.receipts.size,count);
      }
    }
  });

  test(action+' never reads draft rows or receipts outside approved ownership or archive scope',async()=>{
    for(const [config,status] of [[{approved:false},403],[{scoped:false},404],[{archive:true},404]]){
      const f=fake({...config,questions:[{id:tagId,position:1,type:'matching'}]});
      await assert.rejects(f.run(action),{status});
      assert.deepEqual(f.calls.filter(x=>x!=='archive_schema'),status===403?['actor']:['actor',action==='publishTest'?'meta':'lock']);
    }
  });
}

test('ordinary editor read refuses typed markers without returning private keys',async()=>{
  for(const variant of [{type:'matching',version:1},{type:null},{version:1},{type:'future'}]){
    const f=fake({questions:[ordinary,{id:tagId,position:2,...variant,group:{correct_option_id:storedSecret}}]});
    await assert.rejects(f.run('readDraft',key,{testId:id}),error=>{
      assert.equal(error.status,422);assert.equal(error.code,'VALIDATION_ERROR');
      assert.ok(!String(error).includes(storedSecret));return true;
    });
    assert.deepEqual(f.calls.filter(x=>x!=='archive_schema'),['actor','lock','questions']);
  }
});

test('ordinary editor read keeps its original shape and denies wrong scope before reading rows',async()=>{
  const f=fake();
  const opened=await f.run('readDraft',key,{testId:id});
  assert.equal(opened.id,id);assert.equal(opened.revision,1);
  assert.deepEqual(opened.draft.questions,[{...ordinary,expected_revision:0}]);
  assert.deepEqual(f.calls.filter(x=>x!=='archive_schema'),['actor','lock','questions']);
  const denied=fake({scoped:false,questions:[{id:tagId,position:2,type:'matching'}]});
  await assert.rejects(denied.run('readDraft',key,{testId:id}),{status:404});
  assert.deepEqual(denied.calls.filter(x=>x!=='archive_schema'),['actor','lock']);
});

test('ordinary four-choice save, replay, stale rejection, publication and replay retain expected behavior',async()=>{
  const f=fake();
  const saved=await f.run('updateDraft');
  assert.equal(saved.revision,2);
  assert.deepEqual(f.calls.slice(-5),['delete_rows','insert_rows','save','write_receipt','write_audit']);
  f.calls.length=0;
  assert.deepEqual(await f.run('updateDraft'),saved);
  assert.deepEqual(f.calls,['actor','lock','questions','receipt']);
  await assert.rejects(f.run('updateDraft','different-key'),{code:'RESOURCE_REVISION_CONFLICT',status:409});
  f.calls.length=0;
  const published=await f.run('publishTest');
  assert.equal(published.revision,3);assert.equal(published.status,'published');
  assert.deepEqual(f.row.published_snapshot.questions[0].options.map(o=>o.id),options.map(o=>o.id));
  assert.deepEqual(f.calls,['actor','meta','markers','receipt','lock','questions','publish','write_receipt','write_audit']);
  f.calls.length=0;
  assert.deepEqual(await f.run('publishTest'),published);
  assert.deepEqual(f.calls,['actor','meta','receipt']);
});
