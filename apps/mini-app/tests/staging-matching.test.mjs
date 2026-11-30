import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeMixedAnswer,decodeMixedAttempt} from '../src/staging-matching.ts';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const deadlineAt='2026-11-30T16:30:00.000Z';
const prompt=[{type:'text',markdown:'Synthetic prompt'}];
const option=n=>({id:id(n),blocks:prompt});
const paper={
  format:'mixed-v1',id:id(1),status:'in_progress',deadlineAt,serverNow:Date.parse(deadlineAt)-60000,
  instructions:[],questionCount:4,questions:[
    {id:id(10),position:1,prompt_blocks:prompt,options:[11,12,13,14].map(option)},
    {id:id(20),position:2,prompt_blocks:prompt,type:'matching',version:1,
      choices:[...'ABCDEF'].map((label,n)=>({...option(21+n),label})),
      items:[31,32,33].map((n,i)=>({id:id(n),position:i+1,prompt_blocks:prompt}))}
  ],
  answers:[31,32].map(n=>({question_id:id(20),item_id:id(n),choice_id:id(21),revision:1}))
};
const invalid=/RESPONSE_INVARIANT_FAILED/;
test('uses the same A for multiple item identities without collapsing answers',()=>{
  assert.deepEqual(decodeMixedAttempt(paper,id(1)),paper);
  assert.throws(()=>decodeMixedAttempt(paper,id(99)),invalid);
  assert.throws(()=>decodeMixedAttempt({...paper,questionCount:2}),invalid);
  assert.throws(()=>decodeMixedAttempt({...paper,answers:[...paper.answers,paper.answers[0]]}),invalid);
  assert.throws(()=>decodeMixedAttempt({...paper,answers:[{...paper.answers[0],choice_id:id(11)}]}),invalid);
});
test('rejects server-projected answer keys and paths beyond the authorized image handler',()=>{
  const withItem=change=>{
    const q=paper.questions[1];return {...paper,questions:[paper.questions[0],{...q,items:[{...q.items[0],...change},...q.items.slice(1)]}]};
  };
  assert.throws(()=>decodeMixedAttempt(withItem({correct_choice_id:id(21)})),invalid);
  assert.throws(()=>decodeMixedAttempt(withItem({prompt_blocks:[{type:'image',alt:'Synthetic',
    asset:{asset_id:id(99),url:'https://example.invalid/profile',content_type:'image/png',expires_at:deadlineAt}}]})),invalid);
});
test('after expiry only the validated aggregate result is visible; a save receipt is bound to the command',()=>{
  const terminal={...paper,status:'expired',questions:[],answers:[],result:{earned:'2.0',maximum:'4.0',percentage:'50.00'}};
  assert.deepEqual(decodeMixedAttempt(terminal),terminal);
  assert.throws(()=>decodeMixedAttempt({...terminal,answers:paper.answers}),invalid);
  const body={attemptId:id(1),questionId:id(20),itemId:id(31),optionId:id(21),expectedRevision:0};
  assert.deepEqual(decodeMixedAnswer({format:'mixed-v1',...paper.answers[0]},body),paper.answers[0]);
  assert.throws(()=>decodeMixedAnswer({format:'mixed-v1',...paper.answers[1]},body),invalid);
});
