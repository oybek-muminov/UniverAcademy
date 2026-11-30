import assert from 'node:assert/strict';
import test from 'node:test';
import {matchingAppendPilot} from '../../runtime/teacher-matching-append-pilot.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const scope={teacherId:id(1),testId:id(2)};
const env={UA_MATCHING_APPEND_PILOT:JSON.stringify(scope)};
const ordinary=Array.from({length:32},()=>({record:{}}));
const context={action:'appendMatching',actorId:scope.teacherId,testId:scope.testId,plan:()=>({firstNumber:33,lastNumber:35})};
test('no flag, malformed flag, or inherited flag cannot open matching append',()=>{
  for(const bad of [{},{UA_MATCHING_APPEND_PILOT:'true'},Object.create(env),{UA_MATCHING_APPEND_PILOT:JSON.stringify({...scope,all:true})}]){
    assert.deepEqual(matchingAppendPilot(bad,()=>assert.fail('unexpected port')), {});
  }
});
test('only this one owned draft can add 33-35; readback and exact replay remain available',async()=>{
  let rows=ordinary,reads=0,writes=0,replay=false;
  const opts=matchingAppendPilot(env,()=>async x=>{
    if(x.action==='readDraft'){reads++;return {kind:'read'};}
    if(replay)return {kind:'replay',result:{firstNumber:33,lastNumber:35}};
    const result=x.plan(rows);
    writes++;
    return {kind:'fresh',result};
  });
  for(const arg of [{...context,action:'publishMatching'},{...context,action:'updateDraft'},
    {...context,actorId:id(9)},{...context,testId:id(9)}]){
    await assert.rejects(opts.mixedDraftPort(arg),{status:404});
  }
  assert.deepEqual(await opts.mixedDraftPort({...context,action:'readDraft'}),{kind:'read'});
  for(rows of [ordinary.slice(1),[...ordinary,{record:{type:'matching'}}]]){
    await assert.rejects(opts.mixedDraftPort(context),{code:'MATCHING_APPEND_WRONG_POSITION'});
  }
  rows=ordinary;
  assert.equal((await opts.mixedDraftPort(context)).result.firstNumber,33);
  replay=true;
  assert.equal((await opts.mixedDraftPort(context)).kind,'replay');
  assert.deepEqual([reads,writes],[1,1]);
});

test('platform draft flag is trusted and does not enable publishing or arbitrary updates',async()=>{
  for(const env of [Object.create({UA_MATCHING_DRAFT_AUTHORING:'true'}),{UA_MATCHING_DRAFT_AUTHORING:true},{UA_MATCHING_DRAFT_AUTHORING:'TRUE'}])
    assert.deepEqual(matchingAppendPilot(env,()=>assert.fail()),{});
  const opts=matchingAppendPilot({UA_MATCHING_DRAFT_AUTHORING:'true'},()=>async value=>value);
  assert.equal(opts.mixedDraftAuthoringEnabled,true);
  assert.equal(opts.mixedAppendScope,undefined);
  for(const action of ['readDraft','appendMatching','removeMatching'])
    assert.equal((await opts.mixedDraftPort({action})).action,action);
  for(const action of ['updateDraft','publishMatching','assignMatching','importTest'])
    await assert.rejects(opts.mixedDraftPort({action}),{status:404});
});
