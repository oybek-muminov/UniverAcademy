import assert from 'node:assert/strict';
import test from 'node:test';
import {createOwnerAddSubjectAdapter} from '../../packages/owner-subject-catalog/command.mjs';

const actor='00000000-0000-4000-8000-000000000001';
const key='00000000-0000-4000-8000-000000000002';
const key2='00000000-0000-4000-8000-000000000003';
const trustedOwner=Object.freeze({personId:actor,role:'owner',approved:true,enabled:true});
const input=Object.freeze({subjectId:'math',title:'Matematika'});
const request={trustedOwner,commandKey:key,input};
const fault=(status,code)=>cause=>cause.status===status && cause.code===code && cause.message===code;
const native=(code,message)=>Object.assign(new Error(message),{code});

test('default-off gate runs before touching request or RPC',async()=>{
  let reads=0,calls=0;
  const poisoned={get trustedOwner(){reads++;throw Error('unexpected getter');}};
  for (const enabled of [undefined,false,'true',1]) {
    const handle=createOwnerAddSubjectAdapter({enabled,rpc:()=>{calls++;}});
    await assert.rejects(handle(poisoned),fault(404,'NOT_FOUND'));
  }
  assert.deepEqual([reads,calls],[0,0]);
});

test('only exact verified Owner envelope and strict key/body are accepted before RPC',async()=>{
  let calls=0,reads=0;
  const handle=createOwnerAddSubjectAdapter({enabled:true,rpc:()=>{calls++;}});
  for (const context of [null,{...trustedOwner,role:'teacher'},{...trustedOwner,approved:false},
    {...trustedOwner,enabled:false},{...trustedOwner,personId:'id'},{...trustedOwner,authenticated:true}])
    await assert.rejects(handle({...request,trustedOwner:context}),fault(403,'FORBIDDEN'));
  for (const commandKey of [undefined,'',key+'\n',' '+key,'x'.repeat(36)])
    await assert.rejects(handle({...request,commandKey}),fault(422,'VALIDATION_ERROR'));
  for (const body of [null,[input],{...input,actorId:actor},{...input,commandKey:key},
    {...input,key},Object.create(input),{subjectId:'mathematics',title:'Matematika'},
    {subjectId:'other',title:'Matematika'},{subjectId:'math',title:'Tarix'},
    {subjectId:'math',title:'Matematika\n'},{...input,get title(){reads++;return 'Matematika';}}])
    await assert.rejects(handle({...request,input:body}),fault(422,'VALIDATION_ERROR'));
  await assert.rejects(handle({...request,actorId:actor}),fault(422,'VALIDATION_ERROR'));
  await assert.rejects(handle({...request,input:{...input,[Symbol('extra')]:true}}),fault(422,'VALIDATION_ERROR'));
  assert.deepEqual([reads,calls],[0,0]);
  await assert.rejects(createOwnerAddSubjectAdapter({enabled:true})(request),fault(503,'SERVICE_UNAVAILABLE'));
});

test('Matematika first insert, canonical replay, key conflict and duplicate use one RPC per request',async()=>{
  const calls=[], receipts=new Map();
  const handle=createOwnerAddSubjectAdapter({enabled:true,rpc:payload=>{
    calls.push(payload);
    const prior=receipts.get(payload.commandKey);
    if (prior) {
      if (prior.subjectId!==payload.subjectId || prior.title.toLowerCase()!==payload.title.toLowerCase())
        throw native('23505','SUBJECT_CATALOG_KEY_CONFLICT');
      return prior;
    }
    if (receipts.size) throw native('23505','SUBJECT_CATALOG_DUPLICATE');
    const recorded={subjectId:payload.subjectId,title:payload.title};
    receipts.set(payload.commandKey,recorded); return recorded;
  }});
  assert.deepEqual(await handle(request),input);
  assert.deepEqual(await handle({...request,input:{subjectId:'math',title:' matematika '}}),input);
  await assert.rejects(handle({...request,input:{subjectId:'history',title:'Tarix'}}),fault(409,'IDEMPOTENCY_CONFLICT'));
  await assert.rejects(handle({...request,commandKey:key2}),fault(409,'SUBJECT_ALREADY_EXISTS'));
  assert.deepEqual(calls,[
    {actorId:actor,commandKey:key,...input},{actorId:actor,commandKey:key,subjectId:'math',title:'matematika'},
    {actorId:actor,commandKey:key,subjectId:'history',title:'Tarix'},{actorId:actor,commandKey:key2,...input},
  ]);
  assert.equal(receipts.size,1);
});

test('only exact native code/token pairs are mapped and response/error extras never escape',async()=>{
  let calls=0,reads=0;
  for (const [code,token,status,publicCode] of [
    ['42501','SUBJECT_CATALOG_FORBIDDEN',403,'FORBIDDEN'],
    ['22023','SUBJECT_CATALOG_INPUT',422,'VALIDATION_ERROR'],
    ['25001','SUBJECT_CATALOG_ISOLATION',503,'SERVICE_UNAVAILABLE'],
    ['23505','INTERNAL_DB_SECRET',503,'SERVICE_UNAVAILABLE'],
    ['P0001','SUBJECT_CATALOG_DUPLICATE',503,'SERVICE_UNAVAILABLE'],
  ]) {
    const handle=createOwnerAddSubjectAdapter({enabled:true,rpc:()=>{
      calls++; throw Object.assign(native(code,token),{detail:'PRIVATE_SQL_DETAIL'});
    }});
    await assert.rejects(handle(request),cause=>fault(status,publicCode)(cause) &&
      cause.detail===undefined && cause.cause===undefined && !cause.stack.includes('PRIVATE_SQL_DETAIL'));
  }
  for (const value of [null,[input],{...input,audit:'PRIVATE_AUDIT'},
    {subjectId:'other',title:'Tarix'},{subjectId:'math',title:' Matematika '},
    {subjectId:'math',get title(){reads++;return 'Matematika';}}]) {
    const handle=createOwnerAddSubjectAdapter({enabled:true,rpc:()=>{calls++;return value;}});
    await assert.rejects(handle(request),fault(503,'SERVICE_UNAVAILABLE'));
  }
  assert.deepEqual([calls,reads],[11,0]);
});
