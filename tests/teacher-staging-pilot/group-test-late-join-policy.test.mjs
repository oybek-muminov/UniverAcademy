import assert from 'node:assert/strict';
import test from 'node:test';
import {groupTestAdmission as check} from '../../runtime/group-test-admission-policy.mjs';
const base={now:150,opensAt:100,closesAt:200,cancelled:false,closedEarlyAt:null,participants:['submitted','not_started']};
test('still-open test allows a new member, from exact opening until just before closing',()=>{
  for(const now of [100,150,199])assert.deepEqual(check({...base,now}),{kind:'open',enroll:true});
});
test('scheduled test can roster the new learner, but is not open yet',()=>{
  assert.deepEqual(check({...base,now:99}),{kind:'scheduled',enroll:true});
});
test('at the deadline or later and on cancellation no grant is added',()=>{
  for(const x of [{now:200},{now:201},{cancelled:true}])assert.deepEqual(check({...base,...x}),{kind:'closed',enroll:false});
});
test('all submitted closes once; later changes to the roster cannot reopen',()=>{
  const transition=check({...base,participants:['submitted']});
  assert.deepEqual(transition,{kind:'close_early',enroll:false,closedEarlyAt:150});
  assert.deepEqual(check({...base,now:151,closedEarlyAt:transition.closedEarlyAt,participants:['not_started']}),{kind:'closed',enroll:false});
});
test('empty roster, running test or unresolved recovery never auto-close',()=>{
  for(const participants of [[],['submitted','in_progress'],['submitted','recovery_ready'],['expired'],['forced'],['cancelled']])
    assert.deepEqual(check({...base,participants}),{kind:'open',enroll:true});
});
test('malformed facts fail closed instead of granting access',()=>{
  for(const x of [{now:NaN},{participants:['unknown']},{cancelled:null},{closedEarlyAt:151},{opensAt:200}])assert.throws(()=>check({...base,...x}),TypeError);
});