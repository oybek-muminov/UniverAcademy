import test from 'node:test';
import assert from 'node:assert/strict';
import {createQuickRegisterRuntime} from '../src/telegram-quick-register-runtime.ts';
import {StudentFailure} from '../src/transport.ts';
const expected={userId:'user_expected',sessionId:'sess_expected'};
function setup({deny=false,failure='CLERK_SESSION_REVOKED',recoveryReturn=false}={}){
 let owner=expected,raw='signed-launch',person=null;
 const calls=[];
 const runtime=createQuickRegisterRuntime({
  recoveryReturn,readLaunch:()=>raw,identity:()=>owner,register:async()=>assert.fail('Unexpected registration'),
  signInWithTicket:async()=>assert.fail('Unexpected ticket'),
  connect:(method,_signal,launch)=>{
   assert.equal(launch,'signed-launch');calls.push(method);
   return{auth:{person:()=>person,clear(){person=null;},login:async proof=>{
    if(method==='telegram_resume')throw new StudentFailure(failure==='TELEGRAM_LINK_REQUIRED'?'conflict':'auth',failure);
    assert.equal(method,'telegram_recover');assert.equal(proof,'clerk.proof.jwt');
    if(deny)throw new StudentFailure('conflict','IDENTITY_LINK_CONFLICT');
    return person='cabinet';
   }},port:{profile:async()=>({person:'cabinet',displayId:'0000000001',firstName:'Ali',lastName:'Test',registrationComplete:true}),exams:async()=>[]}};
  }
 });
 return{runtime,calls,switchAccount:()=>owner={userId:'user_other',sessionId:'sess_other'},switchLaunch:()=>raw='other-launch'};
}
test('explicit existing-only recovery makes one request and opens the original cabinet',async()=>{
 const h=setup();await h.runtime.resume();
 assert.equal(h.runtime.snapshot().errorCode,'CLERK_SESSION_REVOKED');
 await Promise.all([h.runtime.recover(expected,async()=> 'clerk.proof.jwt'),h.runtime.recover(expected,async()=>assert.fail('Repeated verification'))]);
 assert.equal(h.runtime.snapshot().phase,'ready');
 assert.equal(h.runtime.snapshot().flow.snapshot().student.displayId,'0000000001');
 assert.deepEqual(h.calls,['telegram_resume','telegram_recover']);
 assert.equal(h.runtime.matchesRecoveryIdentity(),true);h.switchLaunch();assert.equal(h.runtime.matchesRecoveryIdentity(),false);
});
test('server conflict keeps recovery closed, never falls through to signup or ordinary entry',async()=>{
 const h=setup({deny:true});await h.runtime.resume();await h.runtime.recover(expected,async()=> 'clerk.proof.jwt');
 assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().flow,null);
 assert.match(h.runtime.snapshot().notice,/hisobingizni tanlang/);
 assert.deepEqual(h.calls,['telegram_resume','telegram_recover']);
});
test('account changing during proof confirmation stops before recovery request',async()=>{
 const h=setup();await h.runtime.resume();
 await h.runtime.recover(expected,async()=>{h.switchAccount();return 'clerk.proof.jwt';});
 assert.deepEqual(h.calls,['telegram_resume']);assert.equal(h.runtime.snapshot().phase,'blocked');
});
test('a provider recovery return cannot fall into registration',async()=>{
 const h=setup({recoveryReturn:true,failure:'TELEGRAM_LINK_REQUIRED'});
 await h.runtime.resume();
 assert.equal(h.runtime.snapshot().phase,'blocked');
 await h.runtime.submit({firstName:'A',lastName:'B'});
 assert.deepEqual(h.calls,['telegram_resume']);
});
test('new student and unrelated auth failures cannot enter recovery',async()=>{
 for(const failure of ['TELEGRAM_LINK_REQUIRED','CLERK_TOKEN_INVALID']){
   const h=setup({failure});await h.runtime.resume();await h.runtime.recover(expected,async()=>assert.fail('Unexpected verification'));
   assert.deepEqual(h.calls,['telegram_resume']);
 }
});
