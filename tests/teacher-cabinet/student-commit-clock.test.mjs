import test from 'node:test';import assert from 'node:assert/strict';
import {studentCommitAllowed} from '../../runtime/teacher-cabinet-api.mjs';

// Live 2026-12-09: every GET /api/v1/student/pilot/dashboard answered 401 because the
// database clock (checked) was a few ms ahead of the Worker clock at commit.
test('a database clock ahead of the Worker no longer refuses a valid student session',()=>{
  for(const lead of [1,5,50,500])assert.equal(studentCommitAllowed({completed:true,host:1000,database:1000+lead,expiry:10000}),true,String(lead));
  assert.equal(studentCommitAllowed({completed:true,host:1005,database:1000,expiry:10000}),true,'host ahead');
});
test('expiry is governed by the later clock and is never extended',()=>{
  assert.equal(studentCommitAllowed({completed:true,host:999,database:1000,expiry:1000}),false,'database reached expiry');
  assert.equal(studentCommitAllowed({completed:true,host:1000,database:999,expiry:1000}),false,'host reached expiry');
  assert.equal(studentCommitAllowed({completed:true,host:998,database:999,expiry:1000}),true);
});
test('incomplete work or invalid clocks still refuse',()=>{
  assert.equal(studentCommitAllowed({completed:false,host:1,database:1,expiry:9}),false);
  for(const host of [NaN,-1,1.5,undefined])assert.equal(studentCommitAllowed({completed:true,host,database:1,expiry:9}),false,String(host));
  assert.equal(studentCommitAllowed({completed:true,host:1,database:NaN,expiry:9}),false);
});
