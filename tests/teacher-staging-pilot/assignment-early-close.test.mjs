import assert from 'node:assert/strict';
import test from 'node:test';
import {earlyCloseInstalled,isEarlyClosed,lockEarlyCloseSubmit,finishSubmittedAssignment} from '../../runtime/assignment-early-close.mjs';
import {attemptCommandTime} from '../../runtime/teacher-staging-attempts.mjs';
import {EventEmitter} from 'node:events';
import {superviseCloseThread} from '../../runtime/assignment-close-worker.mjs';

test('a thread error followed by exit replaces it once; shutdown disarms pending restarts',async()=>{
  const events=[],threads=[];
  let ready;
  const replaced=new Promise(resolve=>{ready=resolve;});
  const supervisor=superviseCloseThread(n=>{
    const worker=new EventEmitter();
    threads.push(worker);
    if(n===1)ready();
    return worker;
  },{onRestart:msg=>events.push(msg)});
  try{
    threads[0].emit('error',Error('fault'));
    threads[0].emit('exit',1);
    await replaced;
    assert.equal(threads.length,2);
    assert.deepEqual(events,[{code:1,delayMs:200,restarts:1}]);
    threads[1].emit('exit',2);
    assert.equal(events[1].delayMs,400);
  }finally{supervisor.stop();}
  await new Promise(resolve=>setTimeout(resolve,450));
  assert.equal(threads.length,2);
  assert.deepEqual(supervisor.status(),{restarts:2,stopped:true});
});

test('only received, active writes use queue time, never extend the deadline',()=>{
  const attempt={status:'in_progress',answers:[{savedAt:110}],startedAt:100,deadlineAt:200};
  const at=(receivedAt,action='submitAttempt',record=attempt)=>attemptCommandTime({receivedAt},record,action,300);
  assert.equal(at(199),199);
  assert.equal(at(200),200);
  assert.equal(at(201),201);
  assert.equal(at(178,'saveAnswer'),178);
  assert.equal(at(101),110);
  for(const invalid of [undefined,0,99,NaN,'195',301])assert.equal(at(invalid),300);
  assert.equal(at(150,'resumeAttempt'),300);
  assert.equal(at(150,'submitAttempt',{...attempt,status:'expired'}),300);
});

function fixture({installed=true,marker=false,busy=false}={}){
  const calls=[];
  const tx={client:{async query({text,values}){
    calls.push({text,values});
    if(text.includes('to_regclass'))return {rows:[{installed}]};
    if(text.includes('pg_advisory_xact_lock'))return {rows:[{}]};
    if(text.includes('FOR SHARE OF g NOWAIT')){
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
  assert.match(calls[1].text,/FOR SHARE OF g NOWAIT/);
  assert.deepEqual(calls[1].values,['person','attempt']);
});
test('close statement is append-only, fresh-clock based, and requires a nonempty complete current roster',async()=>{
  const {tx,calls}=fixture();
  assert.equal(await lockEarlyCloseSubmit(tx,'person','attempt',true),'group');
  assert.equal(await finishSubmittedAssignment(tx,'group','assignment'),true);
  assert.match(calls.at(-2).text,/pg_advisory_xact_lock/);
  assert.deepEqual(calls.at(-2).values,['assignment']);
  const {text,values}=calls.at(-1);
  assert.deepEqual(values,['assignment','group']);
  for(const fragment of ['clock_timestamp()','m.epoch=g.grant_epoch','t.assignment_id=a.id','es.recovery_state=\'none\'','EXISTS(SELECT 1 FROM roster)','NOT EXISTS(SELECT 1 FROM roster WHERE NOT submitted)','ON CONFLICT DO NOTHING'])assert.ok(text.includes(fragment),fragment);
  assert.doesNotMatch(text,/UPDATE ua_private\.assignments|DELETE FROM|FOR UPDATE/);
});
