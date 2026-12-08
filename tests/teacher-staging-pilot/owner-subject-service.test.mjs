import assert from 'node:assert/strict';
import test from 'node:test';
import {createOwnerMathSubjectService as service} from '../../packages/owner-subject-catalog/service.mjs';
const owner={personId:'00000000-0000-0000-0000-000000000001',role:'owner',approved:true,enabled:true};
const proof={kind:'clerk_verified',issuer:'https://auth.invalid',userId:'user_test',sessionId:'sess_test'};
const req={authorization:'Bearer fixture',commandKey:'00000000-0000-0000-0000-000000000012',input:{subjectId:'math',title:'Matematika'}};
function setup({enabled=true,role='owner',checks=[true,true],response=req.input}={}) {
  const events=[];
  const run=service({enabled,authenticate:async token=>{events.push('authenticate');assert.equal(token,'fixture');return {trustedOwner:{...owner,role},proof};},
    checkLive:async p=>{assert.equal(p,proof);events.push('liveness');return checks.shift();},
    transact:async (_,job)=>{events.push('begin');try{const result=await job({addForVerifiedClerk:async input=>{
       events.push('write');assert.deepEqual(input,{issuer:proof.issuer,userId:proof.userId,actorId:owner.personId,commandKey:req.commandKey,...req.input});return response;
      }});events.push('commit');return result;}catch(error){events.push('rollback');throw error;}}});
  return {events,run};
}
test('closed feature, missing bearer and a teacher cannot call the database',async()=>{
  const off=setup({enabled:false});await assert.rejects(off.run(req),{status:404});assert.deepEqual(off.events,[]);
  const anon=setup();for(const authorization of [undefined,'Bearer ','Bearer fixture\n','Bearer two tokens'])await assert.rejects(anon.run({...req,authorization}),{status:401});assert.deepEqual(anon.events,[]);
  const t=setup({role:'teacher'});await assert.rejects(t.run(req),{status:403});assert.deepEqual(t.events,['authenticate']);
});
test('reject malformed commands before opening a transaction',async()=>{
  const s=setup();await assert.rejects(s.run({...req,input:{...req.input,actorId:owner.personId}}),{status:422});
  assert.deepEqual(s.events,['authenticate']);
});
test('verified Owner writes once between two valid session checks',async()=>{
  const s=setup();assert.deepEqual(await s.run(req),req.input);
  assert.deepEqual(s.events,['authenticate','begin','liveness','write','liveness','commit']);
});
test('revocation before write blocks it; revocation after provisional write rolls back',async()=>{
  const a=setup({checks:[false]});await assert.rejects(a.run(req),{status:403});assert.deepEqual(a.events,['authenticate','begin','liveness','rollback']);
  const b=setup({checks:[true,false]});await assert.rejects(b.run(req),{status:403});assert.deepEqual(b.events,['authenticate','begin','liveness','write','liveness','rollback']);
});
test('unexpected database result cannot commit',async()=>{
  const s=setup({response:{subjectId:'physics',title:'Fizika'}});await assert.rejects(s.run(req),{status:503});
  assert.deepEqual(s.events,['authenticate','begin','liveness','write','rollback']);
});
