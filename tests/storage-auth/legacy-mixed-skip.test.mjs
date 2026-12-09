import test from 'node:test';import assert from 'node:assert/strict';
import {StudentHttpRows} from '../../supabase/functions/univeracademy-api/storage/student-http-rows.ts';

// Live 2026-12-09: a student in a group with a matching/unified test got GET /exams 409
// TEST_FORMAT_UNSUPPORTED, so the legacy cabinet did not open at all. Those tests share
// ua_private.assignments/attempts/exam_series but are served by the student pilot cabinet.
const person='00000000-0000-4000-8000-000000000001',mixedA='00000000-0000-4000-8000-0000000000a1',mixedT='00000000-0000-4000-8000-0000000000b1';
const mixedRecord={format:'mixed-assignment-v1',cancelled:false,
  published:{format:'mixed-publication-pointer-v1',demoId:'demo-mixed',versionId:'v1',revision:1},
  admission:{assignmentId:mixedA,groupId:'g1',opensAt:1,closesAt:2}};
function fakeTx(extra={}){
  const seen=[];
  const rows={ua_http_grants:[{assignment_id:mixedA,rostered:true,membership_epoch:'1',grant_epoch:'1'}],
    ua_http_assignments:[{record:mixedRecord}],
    ua_http_series:[{demo_id:'demo-mixed',id:'s1',current_attempt_id:mixedT,generation:'1',normal_attempt_used:true,official_attempt_id:null,recovery_state:'none',recovery_window:null}],
    ua_http_attempt_ids:[{id:mixedT,foreign_format:true}],
    ua_http_receipts:[],ua_http_bonuses:[{attempt_id:mixedT,record:{earned:{numerator:'1',denominator:'1'}}}],
    ua_http_cancellations:[{attempt_id:mixedT,record:{}}],...extra};
  return {seen,tx:{personIds:[person],now:10,client:{query:async({name})=>{seen.push(name);
    if(name==='ua_attempt_load')throw Error('a mixed attempt must not be decoded as a legacy attempt');
    return {rows:rows[name]??[],rowCount:(rows[name]??[]).length};}}}};
}
const state=()=>({people:{[person]:{telegramId:1,enabled:true,profile:{person_id:person,roles:['student']}}},families:{},access:{},refresh:{},
  consumedInitData:{},grants:{[person]:{}},assignments:{},series:{},attempts:{},receipts:{},bonuses:{},cancellations:{}});

test('legacy student state leaves matching/unified tests and their attempts out instead of refusing',async()=>{
  const {tx,seen}=fakeTx();
  const s=await new StudentHttpRows().loadDomain(tx,person,state());
  assert.deepEqual(s.assignments,{});assert.deepEqual(s.attempts,{});assert.deepEqual(s.series,{});
  assert.deepEqual(s.bonuses,{});assert.deepEqual(s.cancellations,{});
  assert.ok(s.grants[person][mixedA],'the grant row itself is kept; without its assignment it is never visible');
  assert.ok(!seen.includes('ua_attempt_load'));
});
test('a legacy record that is not readable still fails closed',async()=>{
  const {tx}=fakeTx({ua_http_assignments:[{record:{...mixedRecord,format:undefined,published:{questions:'broken'}}}],ua_http_attempt_ids:[]});
  await assert.rejects(new StudentHttpRows().loadDomain(tx,person,state()));
});
