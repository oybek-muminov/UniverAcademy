import assert from 'node:assert/strict';
import test from 'node:test';
import {earlyCloseInstalled,isEarlyClosed,lockEarlyCloseSubmit,closeCompletedAssignment} from '../../runtime/assignment-early-close.mjs';

function fixture({installed=true,marker=false,busy=false}={}){
  const calls=[];
  const tx={client:{async query({text,values}){
    calls.push({text,values});
    if(text.includes('to_regclass'))return {rows:[{installed}]};
    if(text.includes('FOR UPDATE OF g NOWAIT')){
      if(busy)throw Object.assign(new Error('lock busy'),{code:'55P03'});
      return {rows:[{id:'group'}]};
    }
    if(text.startsWith('SELECT 1 FROM ua_cabinet.assignment_early_closures'))return {rows:marker?[{}]:[]};
    if(text.includes('INSERT INTO ua_cabinet.assignment_early_closures'))return {rows:marker?[]:[{closed_at_ms:42}]};
    throw new Error('unexpected statement');
  }}};
  return {tx,calls};
}
test('creation defaults off, but existing markers remain effective',async()=>{
  const {tx,calls}=fixture({marker:true});
  assert.equal(await lockEarlyCloseSubmit(tx,'person','attempt'),null);
  assert.equal(calls.length,0);
  assert.equal(await isEarlyClosed(tx,'assignment'),true);
  assert.equal(await earlyCloseInstalled(tx),true);
  assert.equal(calls.length,2);
});
test('a missing migration denies requested creation but existing unmarked legacy read is safe',async()=>{
  const {tx,calls}=fixture({installed:false});
  assert.equal(await isEarlyClosed(tx,'assignment'),false);
  await assert.rejects(lockEarlyCloseSubmit(tx,'person','attempt',true),{code:'SERVICE_UNAVAILABLE'});
  assert.equal(calls.length,1);
});
test('busy group returns retryable membership conflict and never tries an upgrade',async()=>{
  const {tx,calls}=fixture({busy:true});
  await assert.rejects(lockEarlyCloseSubmit(tx,'person','attempt',true),{code:'MEMBERSHIP_BUSY'});
  assert.match(calls[1].text,/FOR UPDATE OF g NOWAIT/);
  assert.deepEqual(calls[1].values,['person','attempt']);
});
test('close statement is append-only, fresh-clock based, and requires a nonempty complete current roster',async()=>{
  const {tx,calls}=fixture();
  assert.equal(await lockEarlyCloseSubmit(tx,'person','attempt',true),'group');
  assert.equal(await closeCompletedAssignment(tx,'group','assignment'),true);
  const {text,values}=calls.at(-1);
  assert.deepEqual(values,['assignment','group']);
  for(const fragment of ['clock_timestamp()','m.epoch=g.grant_epoch','t.assignment_id=a.id','es.recovery_state=\'none\'','EXISTS(SELECT 1 FROM roster)','NOT EXISTS(SELECT 1 FROM roster WHERE NOT submitted)','ON CONFLICT DO NOTHING'])assert.ok(text.includes(fragment),fragment);
  assert.doesNotMatch(text,/UPDATE ua_private\.assignments|DELETE FROM|FOR UPDATE/);
});
