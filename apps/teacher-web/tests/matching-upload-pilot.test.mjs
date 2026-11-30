import assert from 'node:assert/strict';
import test from 'node:test';
import {queueMatchingUploadPilot} from '../src/workspace.mjs';
import {createMatchingUpload,parseMatchingUpload} from '../src/matching-upload-pilot.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text=markdown=>({type:'text',markdown});
function fixture(){
  return {format:'mixed-v1',draft:{title:'Sinov',rows:[{record:{type:'matching',group:{prompt_blocks:[text('Matn')],
    choices:[...'ABCDEF'].map(label=>({label,blocks:[text(label)]})),
    items:[0,1,2].map(n=>({prompt_blocks:[text('Band '+n)],correct_choice_id:'must-not-render'}))}}}]}};
}
const bytes=value=>new TextEncoder().encode(JSON.stringify(value));
const summary={format:'mixed-v1',id:id(99),revision:0};

test('feature activates only on literal own data flag, and never mounts after disposal',async()=>{
  let loads=0, mounts=0, disposals=0;
  const load=async()=>{loads++;return {mountMatchingUploadPilot(){mounts++;return ()=>disposals++;}};};
  for(const opts of [{},{matchingUploadEnabled:false},{matchingUploadEnabled:'true'},
    Object.create({matchingUploadEnabled:true}),{get matchingUploadEnabled(){assert.fail('getter executed');}}])
    queueMatchingUploadPilot({},opts,assert.fail,load)();
  assert.equal(loads,0);
  queueMatchingUploadPilot({},{matchingUploadEnabled:true},assert.fail,load)();
  const stop=queueMatchingUploadPilot({},{matchingUploadEnabled:true},assert.fail,load);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(mounts,1);
  stop();assert.equal(disposals,1);
});

test('invalid UTF8, over-limit, untyped and media input are rejected before any save',()=>{
  assert.throws(()=>parseMatchingUpload(new Uint8Array([255])));
  assert.throws(()=>parseMatchingUpload(new Uint8Array(262145)));
  assert.throws(()=>parseMatchingUpload(bytes({title:'Ordinary'})));
  const data=fixture();data.draft.rows[0].record.group.items[0].prompt_blocks.push({type:'image',asset_id:id(8)});
  assert.throws(()=>parseMatchingUpload(bytes(data)));
});
test('uncertain import pins the payload and key; confirmed save retries only readback',async()=>{
  const seen=[];let seq=0;
  const flow=createMatchingUpload({makeKey:()=>id(++seq),request:async(path,body,key)=>{
    seen.push({path,body:structuredClone(body),key});
    if(seen.length<=1){body.draft.title='Changed by transport';throw Error('unknown');}
    if(path==='commands/importTest')return summary;
    if(seen.length===3)throw Error('open unavailable');
    return {...summary,draft:fixture().draft};
  }});
  flow.select(bytes(fixture()));
  await assert.rejects(flow.run());
  assert.throws(()=>flow.select(bytes(fixture())));
  await assert.rejects(flow.run());
  assert.deepEqual(seen[1],seen[0]);
  const view=await flow.run();
  assert.equal(view.title,'Sinov');
  assert.ok(!JSON.stringify(view).includes('must-not-render'));
  assert.deepEqual(seen.map(event=>event.path),['commands/importTest','commands/importTest','commands/readDraft','commands/readDraft']);
  assert.deepEqual(seen[3].body,{format:'mixed-v1',testId:id(99)});
});
test('duplicate in-flight click cannot start another request and disposed reads are ignored',async()=>{
  let respond,n=0;
  const flow=createMatchingUpload({makeKey:()=>id(1),request:()=>{n++;return new Promise(resolve=>{respond=resolve;});}});
  flow.select(bytes(fixture()));
  const pending=flow.run();
  assert.equal(await flow.run(),undefined);
  assert.equal(n,1);
  flow.dispose();respond(summary);
  assert.equal(await pending,undefined);
  assert.equal(n,1);
});

test('explicit validation rejection allows selecting a corrected new file',async()=>{
  const flow=createMatchingUpload({makeKey:()=>id(1),request:async()=>{throw Object.assign(Error(),{status:422});}});
  flow.select(bytes(fixture()));
  await assert.rejects(flow.run());
  assert.equal(flow.state().unconfirmed,false);
  flow.select(bytes(fixture()));
});

test('a later explicit rejection does not resolve earlier uncertain delivery', async()=>{
  let n=0;
  const flow=createMatchingUpload({makeKey:()=>id(1),request:async()=>{throw Object.assign(Error(),{status:++n===1?503:403});}});
  flow.select(bytes(fixture()));
  await assert.rejects(flow.run());await assert.rejects(flow.run());
  assert.equal(flow.state().unconfirmed,true);
  assert.throws(()=>flow.select(bytes(fixture())));
});
