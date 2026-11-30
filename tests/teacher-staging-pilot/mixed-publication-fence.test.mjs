import test from 'node:test';
import assert from 'node:assert/strict';
import {ownedTest,requireOwnedTest} from '../../runtime/teacher-staging-content.mjs';
import {runStagingAttempt} from '../../runtime/teacher-staging-attempts.mjs';
import {decodePublished} from '../../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor={personId:id(1),approvedSubjectIds:['physics']}, version=id(2);
const secret='PRIVATE_MATCHING_KEY';
const snapshot={format:'mixed-exam-publication-v1',content:{answer:secret}};
const result={code:'TEST_FORMAT_UNSUPPORTED',status:409};

test('legacy teacher paths decline a tagged publication before reading question rows or exposing keys',async()=>{
  const seen=[];
  const tx={client:{database:'mixed-publication-fence',async query({text,values}){
    seen.push(text);
    if(text.includes('to_regclass'))return {rows:[{ready:true}]};
    assert.deepEqual(values,[version,actor.personId,['physics']]);
    assert.match(text,/FOR UPDATE OF v$/);
    assert.match(text,/NOT EXISTS.*test_archive/);
    if(text.startsWith('SELECT v.id,v.published_snapshot IS NOT NULL AS has_snapshot,')){
      assert.match(text,/AS typed_publication/);
      assert.doesNotMatch(text,/^SELECT v.id,v.published_snapshot\s+FROM/);
      return {rows:[{id:version,has_snapshot:true,typed_publication:true}]};
    }
    return {rows:[{id:version,published_snapshot:snapshot}]};
  }}};
  await assert.rejects(requireOwnedTest(tx,actor,version,{ordinaryOnly:true}),result);
  await assert.rejects(ownedTest(tx,actor,version,true),result);
  assert.equal(seen.length,3);
  assert(!seen.some(v=>v.includes('draft_questions')));
});

test('legacy attempt denies a typed assignment before series, receipt, or attempt SQL',async()=>{
  for(const [action,input] of [['startAttempt',{assignmentId:version}],['resumeAttempt',{attemptId:version}],
    ['saveAnswer',{attemptId:version,questionId:id(3),optionId:null,expectedRevision:0}],['submitAttempt',{attemptId:version}]]){
    let queries=0;
    const tx={client:{async query({text}){
      queries++;
      assert.match(text,/COALESCE\(a\.record \? 'format'/);
      return {rows:[{typed_format:true,registered:true,active:true,rostered:true,group_id:id(4),
        affinity_group_id:id(4),epoch:2,grant_epoch:2,record:{cancelled:false}}]};
    }}};
    await assert.rejects(runStagingAttempt(tx,actor,action,input,'synthetic-key'),result);
    assert.equal(queries,1);
  }
});

test('legacy published decoder continues to accept exactly four choices and refuses tagged shape',()=>{
  const ordinary={demoId:id(7),versionId:version,individualEnabled:false,durationMs:1000,
    questions:[{id:id(8),optionIds:[id(9),id(10),id(11),id(12)],correctOptionId:id(9),individualPoints:null}]};
  assert.deepEqual(decodePublished(ordinary),ordinary);
  assert.throws(()=>decodePublished({...ordinary,...snapshot}),result);
  assert.throws(()=>decodePublished(undefined),result);
});