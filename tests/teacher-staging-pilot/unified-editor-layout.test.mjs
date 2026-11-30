import test from 'node:test';
import assert from 'node:assert/strict';
import {assessmentLayout} from '../../packages/test-content/assessment-layout.mjs';
import {normalizeMatchingQuestion,scoreMatchingQuestion} from '../../packages/test-content/matching-question.mjs';
import {validateMixedDraftRows,projectMixedDraftPreview} from '../../packages/test-content/mixed-draft-preview.mjs';
import {canonicalWrittenAnswer,checkWrittenPart,normalizeWrittenRecord} from '../../packages/test-content/written-question.mjs';
import {buildTypedEditorQuestion,newTypedEditorQuestion} from '../../apps/teacher-web/local-pilot/typed-editor-fields.mjs';
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text=markdown=>({type:'text',markdown});
const keys={individualEnabled:false,allowWritten:true,validateOrdinary:()=>true,validateBlock:()=>true,
  ownsAsset:()=>true,validateFormula:()=>true,projectBlocks:blocks=>blocks};
const wrap=record=>({id:record.id,position:record.position,record});
const start=Array.from({length:32},(_,i)=>wrap({id:u(i+1),position:i+1,prompt_blocks:[text('Question '+(i+1))],
  options:Array.from({length:4},(_,j)=>({id:u(100+i*4+j),blocks:[text('Choice '+j)]})),
  correct_option_id:u(100+i*4),explanation_blocks:[]}));
const group={type:'matching',version:1,id:u(500),prompt_blocks:[text('Shared')],choices:[...'ABC'].map((label,i)=>
  ({id:u(501+i),label,blocks:[text(label)]})),items:Array.from({length:6},(_,i)=>({
  id:u(505+i),position:i+1,prompt_blocks:[text('Match '+i)],correct_choice_id:u(501)}))};
const written={type:'written',version:1,id:u(600),position:34,prompt_blocks:[text('Common written prompt')],parts:[
  {id:u(601),label:'a',prompt_blocks:[text('Two distances')],fields:[
    {id:u(602),label:'Object',unit:'cm',mode:'number',accepted:['10,5']},
    {id:u(603),label:'Image',unit:'cm',mode:'number',accepted:['21']}]},
  {id:u(604),label:'b',prompt_blocks:[text('Direction')],fields:[
    {id:u(605),label:'',unit:'',mode:'text',accepted:['O‘ng']}]}
]};
const composed=[...start,wrap({type:'matching',version:1,id:group.id,position:33,group}),wrap(written)];
test('32 original questions survive and three options support six matching items',()=>{
  const rows=validateMixedDraftRows(composed,keys);
  assert.deepEqual(rows.slice(0,32),start);
  assert.equal(normalizeMatchingQuestion(group,()=>true).choices.length,3);
  assert.deepEqual(scoreMatchingQuestion(group,group.items.map(x=>({item_id:x.id,choice_id:u(501)})),()=>true),{correct:6,maximum:6});
  assert.deepEqual(assessmentLayout(rows).items.slice(-2),[
    {id:u(500),firstNumber:33,lastNumber:38,scoreSlots:6},{id:u(600),firstNumber:39,lastNumber:39,scoreSlots:2}
  ]);
  assert.deepEqual(buildTypedEditorQuestion(written,34,s=>s),written);
  assert.throws(()=>validateMixedDraftRows(composed,{...keys,allowWritten:false}),/INVALID_MIXED_DRAFT/);
});
test('learner preview retains labelled fields, not authored grade keys',()=>{
  const preview=projectMixedDraftPreview(composed,keys);
  assert.deepEqual(preview.at(-1).parts[0].fields[0],{id:u(602),label:'Object',unit:'cm',mode:'number'});
  for(const forbidden of ['accepted','correct_option_id','correct_choice_id'])assert.equal(JSON.stringify(preview).includes(forbidden),false);
});
test('written decimals compare exactly and a paired part needs both answers',()=>{
  const [a,b]=normalizeWrittenRecord(written,()=>true).parts;
  for(const decimal of ['010.500','10,5','+1.05e1'])assert.equal(canonicalWrittenAnswer(decimal,'number'),canonicalWrittenAnswer('10.5','number'));
  assert.notEqual(canonicalWrittenAnswer('10.500000000000000000001','number'),canonicalWrittenAnswer('10.5','number'));
  for(const bad of ['1,234.5','10.5 cm','NaN','Infinity','10+0.5'])assert.equal(canonicalWrittenAnswer(bad,'number'),null);
  assert.equal(checkWrittenPart(a,[{field_id:u(602),value:'10.5'},{field_id:u(603),value:'21.0'}]),true);
  assert.equal(checkWrittenPart(a,[{field_id:u(602),value:'10.5'}]),false);
  assert.equal(checkWrittenPart(a,[{field_id:u(603),value:'21.0'},{field_id:u(602),value:'10.5'}]),false);
  assert.equal(checkWrittenPart(b,[{field_id:u(605),value:'  O‘NG  '}]),true);
  assert.throws(()=>normalizeWrittenRecord({...written,parts:[{...a,fields:[{...a.fields[0],accepted:['10,5','10.5']}]}]},()=>true));
});
test('editor starts with independent option and band arrays',()=>{
  const first=newTypedEditorQuestion('matching'),next=newTypedEditorQuestion('matching');
  assert.notEqual(first.id,next.id);assert.equal(first.group.choices.length,2);assert.equal(first.group.items.length,1);
  assert.equal(newTypedEditorQuestion('written').parts[0].fields.length,1);
});
import {prepareMixedExamPublication,projectMixedPublishedContent,scoreMixedPublishedContent,planMixedAnswerSave} from '../../packages/test-content/mixed-published-test.mjs';
import {decodeMixedAttempt,decodeMixedAnswer} from '../../apps/mini-app/src/staging-matching.ts';

test('one published paper scores old, six matching and written parts; stale saving cannot replace an answer',()=>{
  const version=u(990),common=prepareMixedExamPublication({version_id:version,demo_id:u(991),draft_revision:6,
    title:'Unified fixture',duration_seconds:100,instructions_blocks:[]},composed,keys);
  assert.equal(common.question_count,39);
  assert.equal(assessmentLayout(common.content.rows).scoreSlots,40);
  const shown=projectMixedPublishedContent(common.content,version,keys);
  assert.equal(shown.at(-1).parts[0].fields[0].unit,'cm');
  const grade=(answers)=>scoreMixedPublishedContent(common.content,version,answers.map(({revision,...v})=>v),keys);
  const change=(old,body)=>planMixedAnswerSave(common.content,version,old,body,keys);
  let result=change([],{question_id:u(1),item_id:null,choice_id:u(100),expected_revision:0});
  result=change(result.answers,{question_id:u(500),item_id:u(505),choice_id:u(501),expected_revision:0});
  const partial={question_id:u(600),item_id:u(601),written_values:[{field_id:u(602),value:'10.5'},{field_id:u(603),value:null}]};
  result=change(result.answers,{...partial,expected_revision:0});
  assert.deepEqual(grade(result.answers),{correct:2,maximum:40});
  const full={...partial,written_values:[{field_id:u(602),value:'10.5'},{field_id:u(603),value:'21'}]};
  assert.throws(()=>change(result.answers,{...full,expected_revision:0}),/MIXED_ANSWER_REVISION_CONFLICT/);
  result=change(result.answers,{...full,expected_revision:1});
  assert.deepEqual(grade(JSON.parse(JSON.stringify(result.answers))),{correct:3,maximum:40});
  assert.equal(result.answer.revision,2);
  assert.throws(()=>change(result.answers,{...full,written_values:[...full.written_values].reverse(),expected_revision:2}),/INVALID_MIXED_ANSWER/);
});
test('unified student decoder only accepts new wire after explicit opt-in',()=>{
  const id=u(992),writtenView=projectMixedDraftPreview(composed,keys);
  const now=Date.now();
  const attempt={format:'mixed-v1',id,status:'in_progress',deadlineAt:new Date(now+60000).toISOString(),serverNow:now,
    questionCount:39,scoreCount:40,instructions:[],questions:writtenView,answers:[{
      question_id:u(600),item_id:u(601),revision:1,written_values:[{field_id:u(602),value:'10.5'},{field_id:u(603),value:null}]
    }]};
  assert.throws(()=>decodeMixedAttempt(attempt,id));
  assert.deepEqual(decodeMixedAttempt(attempt,id,true),attempt);
  const poisoned=structuredClone(attempt);
  poisoned.questions.at(-1).parts[0].fields[0].accepted=['secret'];
  assert.throws(()=>decodeMixedAttempt(poisoned,id,true));
  const wrong=structuredClone(attempt);wrong.answers[0].written_values.reverse();
  assert.throws(()=>decodeMixedAttempt(wrong,id,true));
  const ack={...attempt.answers[0],format:'mixed-v1'};
  const cmd={attemptId:id,questionId:u(600),itemId:u(601),expectedRevision:0,writtenValues:ack.written_values};
  assert.equal(decodeMixedAnswer(ack,cmd).revision,1);
  assert.throws(()=>decodeMixedAnswer(ack,{...cmd,writtenValues:[...cmd.writtenValues].reverse()}));
});
