import assert from 'node:assert/strict';
import test from 'node:test';
import { createMatchingAppendFlow } from '../src/matching-append-panel.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fixture(){
  const draftId=id(1), imageId=id(2), draft={rows:[],grading_config:{individual_enabled:false}};
  const calls=[], options={}; let attempt=0, serial=200, revision=4, uploads=0;
  const flow=createMatchingAppendFlow({makeKey:()=>id(++serial),upload:async()=>{uploads++;return imageId;},
    request:async(path,body,key)=>{
      calls.push({path,body,key});
      if(path==='commands/readDraft'){
        if(options.noRead)throw Error('No read');
        return {format:'mixed-v1',id:draftId,revision,draft};
      }
      assert.equal(path,'commands/appendMatching');
      assert.equal(body.testId,draftId);
      assert.equal(body.expectedRevision,4);
      if(options.loseFirst&&++attempt===1)throw Object.assign(Error('Lost response'),{uncertain:true});
      if(options.stale)throw Object.assign(Error('Stale'),{status:409});
      draft.rows.push({id:body.group.id,record:body.group});revision++;
      return {format:'mixed-v1',id:draftId,revision,firstNumber:33,lastNumber:35};
    }});
  const form={prompt:'Umumiy shart',formula:'x^2',alt:'F va x',graph:{type:'image/png',size:120,name:'graph.png'},
    choices:[...'ABCDEF'],items:[{text:'one',answer:'A'},{text:'two',answer:'A'},{text:'three',answer:'F'}]};
  return {flow,form,options,draftId,imageId,calls,uploads:()=>uploads};
}
test('PNG and three items append to the selected draft and re-open the same version',async()=>{
  const f=fixture();
  await f.flow.open(f.draftId);
  assert.deepEqual(await f.flow.save(f.form),{firstNumber:33,lastNumber:35});
  const command=f.calls[1].body;
  assert.equal(command.group.prompt_blocks.at(-1).asset_id,f.imageId);
  assert.equal(command.group.items[0].correct_choice_id,command.group.items[1].correct_choice_id);
  assert.deepEqual(f.calls.map(c=>c.path),['commands/readDraft','commands/appendMatching','commands/readDraft']);
  assert.equal(f.uploads(),1);
});
test('uncertain response reuses exact body/key and already uploaded graph, then only reads on recheck',async()=>{
  const f=fixture();f.options.loseFirst=true;
  await f.flow.open(f.draftId);
  await assert.rejects(f.flow.save(f.form),/Lost response/);
  assert.equal(f.flow.reset(),false);
  f.form.prompt='Changed';
  assert.deepEqual(await f.flow.save(f.form),{firstNumber:33,lastNumber:35});
  assert.deepEqual(f.calls[1],f.calls[2]);assert.equal(f.uploads(),1);
  await f.flow.save(f.form);
  assert.equal(f.calls.at(-1).path,'commands/readDraft');
  assert.equal(f.calls.filter(c=>c.path==='commands/appendMatching').length,2);
});
test('stale revision needs a fresh deliberate open, no automatic re-append',async()=>{
  const f=fixture();f.options.stale=true;
  await f.flow.open(f.draftId);
  await assert.rejects(f.flow.save(f.form),/Stale/);
  assert.equal(f.flow.state().stale,true);assert.equal(f.flow.reset(),true);
  assert.equal(f.calls.length,2);assert.equal(f.uploads(),1);
});

test('draft-card panel stays hidden until its host selects an editable draft',async()=>{
  const hooks=new Map();
  const doc={defaultView:{addEventListener(k,v){hooks.set(k,v);},removeEventListener(k){hooks.delete(k);}},
    createElement(tag){return {tag,children:[],append(...values){this.children.push(...values);},after(...values){this.siblings=values;},reset(){},setAttribute(){},remove(){this.removed=true;}};}};
  const anchor=doc.createElement('button');anchor.ownerDocument=doc;
  const {mountMatchingAppend}=await import('../src/matching-append-panel.mjs');
  const picked=id(1);
  const panel=mountMatchingAppend(anchor,{canTarget:v=>v===picked,request:async()=>({format:'mixed-v1',id:picked,revision:4,
    draft:{rows:[],grading_config:{individual_enabled:false}}})});
  const [trigger,form]=anchor.siblings;
  panel.setTarget(undefined);
  assert.equal(trigger.hidden,true);assert.equal(form.hidden,true);
  panel.setTarget(picked);
  assert.equal(trigger.hidden,false);assert.equal(form.hidden,true);
  await trigger.onclick();
  assert.equal(panel.hasTarget(picked),true);assert.equal(form.hidden,false);
  panel.setTarget(id(5));assert.equal(form.hidden,true);
  panel.setTarget(picked);assert.equal(form.hidden,false);
  panel.dispose();
  assert.equal(form.removed,true);assert.equal(hooks.size,0);
});

test('explicit typed publication uses the confirmed revision and replays the same request after uncertainty',async()=>{
  const calls=[];let serial=800,attempts=0;
  const draftId=id(700),a={format:'mixed-v1',id:draftId,revision:4,draft:{rows:[{record:{type:'matching'}}],grading_config:{individual_enabled:false}}};
  const flow=createMatchingAppendFlow({publishEnabled:true,makeKey:()=>id(++serial),request:async(path,body,key)=>{
    calls.push({path,body,key});
    if(path==='commands/readDraft')return a;
    if(++attempts===1)throw Object.assign(Error('Connection lost'),{uncertain:true});
    return {format:'mixed-v1',id:draftId,revision:5,status:'published',questionCount:35};
  }});
  await flow.open(draftId);
  assert.equal(calls.length,1);
  assert.equal(flow.state().canPublish,true);
  await assert.rejects(flow.publish(),/Connection lost/);
  assert.equal(flow.reset(),false);
  assert.deepEqual(await flow.publish(),{questionCount:35});
  assert.deepEqual(calls[1],calls[2]);
  assert.deepEqual(calls[1].body,{format:'mixed-v1',testId:draftId,expectedRevision:4});
  await flow.publish();
  assert.equal(calls.length,3);
  assert.equal(flow.state().published,true);
});


test('undo retries the exact request after uncertainty and retains the ordinary rows',async()=>{
  const testId=id(432),groupId=id(433),ordinary={id:id(434),record:{}},typed={id:groupId,record:{type:'matching'}};
  const data={format:'mixed-v1',id:testId,revision:5,draft:{rows:[ordinary,typed],grading_config:{individual_enabled:false}}};
  const calls=[];let seq=600;
  const flow=createMatchingAppendFlow({removeEnabled:true,makeKey:()=>id(++seq),request:async(path,body,key)=>{
    if(path==='commands/readDraft')return data;
    assert.equal(path,'commands/removeMatching');calls.push({body,key});
    assert.deepEqual(body,{format:'mixed-v1',testId,groupId,expectedRevision:5});
    if(calls.length===1)throw Object.assign(Error('Uncertain'),{uncertain:true});
    data.revision=6;data.draft.rows.pop();
    return {format:'mixed-v1',id:testId,groupId,revision:6};
  }});
  await flow.open(testId);await assert.rejects(flow.remove(),/Uncertain/);assert.equal(flow.reset(),false);
  assert.equal(await flow.remove(),true);assert.deepEqual(calls[0],calls[1]);
  assert.deepEqual(data.draft.rows,[ordinary]);assert.equal(flow.state().canRemove,false);
});
