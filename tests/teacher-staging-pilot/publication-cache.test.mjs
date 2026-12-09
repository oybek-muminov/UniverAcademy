import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareMixedExamPublication} from '../../packages/test-content/mixed-published-test.mjs';
import {readMatchingPublicationForAttempt} from '../../runtime/teacher-staging-content.mjs';

// Each answer reads the pinned publication. The full check runs once per version; the row is still read every time.
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text=markdown=>({type:'text',markdown});
const loose={individualEnabled:false,validateOrdinary:()=>true,validateBlock:()=>true,ownsAsset:()=>false,validateFormula:()=>true};
function stored(version,revision){
  const ordinary={id:id(1),position:1,prompt_blocks:[text('1+1')],options:[2,3,4,5].map(n=>({id:id(n),blocks:[text(String(n))]})),correct_option_id:id(2),explanation_blocks:[]};
  const group={type:'matching',version:1,id:id(20),prompt_blocks:[text('Umumiy savol')],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(i+21),label,blocks:[text(label)]})),
    items:[31,32,33].map((n,i)=>({id:id(n),position:i+1,prompt_blocks:[text('Band '+(i+1))],correct_choice_id:id(21)}))};
  return JSON.parse(JSON.stringify(prepareMixedExamPublication({version_id:version,demo_id:id(90),draft_revision:revision-1,title:'Kesh',
    duration_seconds:600,instructions_blocks:[]},[{id:id(1),position:1,record:ordinary},
    {id:id(20),position:2,record:{type:'matching',version:1,id:id(20),position:2,group}}],loose)));
}
function database(snapshots){
  const seen=[];
  return {seen,client:{query:async({text,values})=>{
    seen.push(text.includes('published_snapshot FROM')?'full':'check');
    const snapshot=snapshots.get(values[0]+'/'+values[2]);
    return {rows:snapshot===undefined?[]:[text.includes('1 AS ok')?{ok:1}:{published_snapshot:snapshot}]};
  }}};
}

test('a published version is checked once and reused; a missing or other version is never served from memory',async()=>{
  const v1=id(100),v2=id(101),snapshots=new Map([[v1+'/1',stored(v1,1)],[v2+'/1',stored(v2,1)]]);
  const tx=database(snapshots), pin=v=>({versionId:v,demoId:id(90),revision:1});
  const first=await readMatchingPublicationForAttempt(tx,pin(v1));
  const second=await readMatchingPublicationForAttempt(tx,pin(v1));
  assert.equal(second,first,'the checked test is reused');
  assert.deepEqual(tx.seen,['full','check'],'the row is still read, but the whole test is not');
  assert.notEqual((await readMatchingPublicationForAttempt(tx,pin(v2))).snapshot.version_id,first.snapshot.version_id);
  snapshots.delete(v1+'/1');
  await assert.rejects(readMatchingPublicationForAttempt(tx,pin(v1)),'an archived or removed version is refused even when remembered');
});
