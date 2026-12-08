import assert from 'node:assert/strict';
import test from 'node:test';
import {testClerk,ownerParty} from './credentials.mjs';
import {createOwnerSubjectClerkAuth} from '../../packages/owner-subject-catalog/clerk.mjs';
import {createOwnerMathSubjectService} from '../../packages/owner-subject-catalog/service.mjs';

const owner={personId:'00000000-0000-0000-0000-000000000001',role:'owner',approved:true,enabled:true};
const input={subjectId:'math',title:'Matematika'};
async function setup({role='owner',final='active'}={}) {
  const provider=await testClerk(), subject='user_subjectfixture', events=[];
  let checks=0,time=Date.now();
  const auth=createOwnerSubjectClerkAuth({verifier:{...provider.verifier,now:()=>time},ownerParty,
    resolveOwner:async proof=>{events.push('owner');assert.equal(proof.userId,subject);return {...owner,role};},
    liveness:async identity=>{
      events.push('lease');
      const row=await provider.liveness(identity);
      if (++checks!==2) return row;
      if (final==='timeout') throw new Error('test provider timeout');
      if (final==='elapsed') {time=row.expiresAt;return row;}
      return {...row,status:final};
    }});
  const run=createOwnerMathSubjectService({enabled:true,...auth,transact:async (_,job)=>{
    events.push('begin');
    try {
      const result=await job({addForVerifiedClerk:async row=>{
        events.push('write');assert.equal(row.userId,subject);return input;
      }});
      events.push('commit');
      return result;
    } catch (error) {events.push('rollback');throw error;}
  }});
  const request=async claims=>({
    authorization:'Bearer '+await provider.sign(subject,claims),
    commandKey:'00000000-0000-0000-0000-000000000012',input
  });
  return {auth,run,events,request};
}
test('signed Ega session passes the existing Clerk verifier before the command',async()=>{
  const s=await setup();
  assert.deepEqual(await s.run(await s.request({azp:ownerParty})),input);
  assert.deepEqual(s.events,['owner','begin','lease','write','lease','commit']);
});
test('ordinary cabinet session and non-Owner cannot reach the subject database',async()=>{
  const s=await setup({role:'teacher'});
  await assert.rejects(s.run(await s.request()),{status:401,code:'CLERK_TOKEN_INVALID'});
  assert.deepEqual(s.events,[]);
  await assert.rejects(s.run(await s.request({azp:ownerParty,role:'owner'})),{status:403});
  assert.deepEqual(s.events,['owner']);
});
test('liveness accepts only the exact verified proof instance',async()=>{
  const s=await setup();
  const req=await s.request({azp:ownerParty});
  const {proof}=await s.auth.authenticate(req.authorization.slice(7));
  assert.equal(await s.auth.checkLive({...proof}),false);
  assert.deepEqual(s.events,['owner']);
});
test('revocation, expiry, and provider outage prevent final commit',async()=>{
  for(const [final,status] of [['revoked',403],['elapsed',403],['timeout',503]]) {
    const s=await setup({final});
    await assert.rejects(s.run(await s.request({azp:ownerParty})),{status});
    assert.deepEqual(s.events,['owner','begin','lease','write','lease','rollback']);
  }
});