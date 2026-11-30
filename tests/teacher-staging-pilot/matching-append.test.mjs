import assert from 'node:assert/strict';
import test from 'node:test';
import {planMatchingAppend} from '../../packages/test-content/matching-append.mjs';
import {createMixedPublishedContent,projectMixedPublishedContent,scoreMixedPublishedContent} from '../../packages/test-content/mixed-published-test.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const txt = markdown => ({type:'text',markdown});
const validators = {individualEnabled:false,validateOrdinary:()=>true,validateBlock:()=>true,
  ownsAsset:()=>false,validateFormula:()=>true,projectBlocks:bs=>bs.map(b=>({...b}))};
const makeOrdinary = (n,position=n) => {
  const options=[0,1,2,3].map(i=>({id:id(1000+n*4+i),blocks:[txt('Variant '+i)]}));
  return {id:id(n),position,record:{id:id(n),position,options,
    prompt_blocks:[txt('Savol '+n)],correct_option_id:options[0].id,explanation_blocks:[]}};
};
function group(n=100){
  return {type:'matching',version:1,id:id(n),prompt_blocks:[txt('Umumiy matn'),{type:'formula',latex:'x^2',display:'inline'}],
    choices:[...'ABCDEF'].map((label,i)=>({id:id(n*10+i),label,blocks:[txt(label)]})),
    items:[0,1,2].map(i=>({id:id(n*10+10+i),position:i+1,prompt_blocks:[txt('Band '+(i+1))],
      correct_choice_id:id(n*10+(i===2?5:0))}))};
}
const version=id(800);
test('same synthetic exam keeps all 32 ordinary rows and appends matching items 33–35',()=>{
  const authored=Array.from({length:32},(_,i)=>makeOrdinary(i+1));
  const existing=authored.toReversed(), before=JSON.stringify(existing), g=group();
  const plan=planMatchingAppend(existing,g,validators);
  assert.deepEqual([plan.firstNumber,plan.lastNumber,plan.appendedRow.position],[33,35,33]);
  assert.deepEqual(plan.rows.slice(0,32),authored);
  assert.equal(JSON.stringify(existing),before);
  const content=createMixedPublishedContent(version,plan.rows,validators);
  const publicRows=projectMixedPublishedContent(content,version,validators);
  assert.equal(publicRows.length,33);
  assert(publicRows.slice(0,32).every(row=>row.options.length===4));
  assert.deepEqual(publicRows[32].choices.map(c=>c.label),[...'ABCDEF']);
  assert.doesNotMatch(JSON.stringify(publicRows),/correct_choice_id|correct_option_id/);
  const answers=authored.map(row=>({question_id:row.id,item_id:null,choice_id:row.record.correct_option_id}));
  answers.push(...g.items.slice(0,2).map(i=>({question_id:g.id,item_id:i.id,choice_id:g.choices[0].id})));
  assert.deepEqual(scoreMixedPublishedContent(content,version,answers,validators),{correct:34,maximum:35});
  answers.push({question_id:g.id,item_id:g.items[2].id,choice_id:g.choices[5].id});
  assert.deepEqual(scoreMixedPublishedContent(content,version,answers,validators),{correct:35,maximum:35});
});

test('logical numbering is independent of row gaps and counts earlier matching items',()=>{
  const first=planMatchingAppend([makeOrdinary(1,10),makeOrdinary(2,20)],group(),validators);
  const second=planMatchingAppend(first.rows,group(200),validators);
  assert.deepEqual([first.firstNumber,first.lastNumber,first.appendedRow.position],[3,5,21]);
  assert.deepEqual([second.firstNumber,second.lastNumber,second.appendedRow.position],[6,8,22]);
  assert.deepEqual(second.rows.slice(0,3),first.rows);
});

test('refuses invalid existing data, collision or grading conversion without changing source',()=>{
  const ordinary=makeOrdinary(1), g=group();
  const before=JSON.stringify([ordinary,g]);
  for(const [rows,matching,options] of [
    [[ordinary],g,{...validators,individualEnabled:true}],
    [[ordinary],{...g,id:ordinary.id},validators],
    [[ordinary,ordinary],g,validators],
    [[makeOrdinary(1,Number.MAX_SAFE_INTEGER)],g,validators],
    [Array.from({length:200},(_,i)=>makeOrdinary(i+1)),g,validators],
    [[ordinary],{...g,choices:g.choices.slice(0,5)},validators],
  ]) assert.throws(()=>planMatchingAppend(rows,matching,options),TypeError);
  assert.equal(JSON.stringify([ordinary,g]),before);
});
