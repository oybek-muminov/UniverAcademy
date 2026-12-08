import { projectMixedDraftPreview, validateMixedDraftRows } from './mixed-draft-preview.mjs';

import {checkWrittenPart} from './written-question.mjs';
import {assessmentLayout} from './assessment-layout.mjs';

const format = 'mixed-published-v1';
const id = value => typeof value === 'string' && value.length === 36 &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const invalid = () => { throw new TypeError('INVALID_MIXED_PUBLICATION'); };
const invalidAnswer = () => { throw new TypeError('INVALID_MIXED_ANSWER'); };
const ownData = (value, key) => {
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d?.enumerable && Object.hasOwn(d, 'value');
};
const exact = (value, keys) => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
  Reflect.ownKeys(value).length === keys.length && keys.every(key => ownData(value, key));

function validatedRows(rows, validators) {
  if (validators?.individualEnabled !== false || !Array.isArray(rows) || rows.length < 1 || rows.length > 200) invalid();
  const checked = validateMixedDraftRows(rows, validators);
  if (!checked.some(row => ['matching','written'].includes(row.record.type))) invalid();
  return checked;
}

// Private persisted content only; the version identity must be pinned by the caller.
export function createMixedPublishedContent(versionId, rows, validators) {
  if (!id(versionId)) invalid();
  return Object.freeze({format, version_id:versionId, rows:validatedRows(rows, validators)});
}

function read(content, expectedVersionId, validators) {
  if (!id(expectedVersionId) || !exact(content,['format','version_id','rows']) ||
      content.format !== format || content.version_id !== expectedVersionId) invalid();
  return validatedRows(content.rows, validators);
}

export function projectMixedPublishedContent(content, expectedVersionId, validators) {
  const rows = read(content, expectedVersionId, validators);
  return projectMixedDraftPreview(rows, validators);
}

function publishedAnswerIndex(content,expectedVersionId,validators){
  const questions=new Map();
  let maximum=0;
  for(const {id:questionId,record} of read(content,expectedVersionId,validators)){
    if(record.type==='written'){
      const items=new Map(record.parts.map(part=>[part.id,part]));maximum+=items.size;
      questions.set(questionId,{items,written:true});continue;
    }
    const matching=record.type==='matching';
    const choices=new Set((matching?record.group.choices:record.options).map(choice=>choice.id));
    const items=new Map(matching?record.group.items.map(item=>[item.id,item.correct_choice_id])
      :[[null,record.correct_option_id]]);
    maximum+=items.size;
    questions.set(questionId,{items,choices});
  }
  return {questions,maximum};
}

function validateAnswer(index,answer,fields){
  if(!answer||typeof answer!=='object'||!ownData(answer,'question_id')||!ownData(answer,'item_id'))invalidAnswer();
  const q=index.questions.get(answer.question_id);
  if(q?.written){
    if(!exact(answer,fields.map(key=>key==='choice_id'?'written_values':key)))invalidAnswer();
    const part=q.items.get(answer.item_id), values=answer.written_values;
    if(!part||!Array.isArray(values)||Object.getPrototypeOf(values)!==Array.prototype||
      values.length!==part.fields.length||Reflect.ownKeys(values).length!==values.length+1)invalidAnswer();
    for(let i=0;i<values.length;i++){
      if(!ownData(values,i)||!exact(values[i],['field_id','value'])||values[i].field_id!==part.fields[i].id||
        values[i].value!==null&&(typeof values[i].value!=='string'||values[i].value.length>160||/[\p{Cc}\p{Cf}]/u.test(values[i].value)))invalidAnswer();
    }
    return part;
  }
  if(!exact(answer,fields))invalidAnswer();
  if(!q?.items.has(answer.item_id)||(answer.choice_id!==null&&!q.choices.has(answer.choice_id)))invalidAnswer();
  return q.items.get(answer.item_id);
}

function visitAnswers(index,answers,fields,visit){
  if(!Array.isArray(answers)||Object.getPrototypeOf(answers)!==Array.prototype||
    answers.length>index.maximum||Reflect.ownKeys(answers).length!==answers.length+1)invalidAnswer();
  const seen=new Map();
  for(let i=0;i<answers.length;i++){
    if(!ownData(answers,i))invalidAnswer();
    const a=answers[i], expected=validateAnswer(index,a,fields);
    if(!seen.has(a.question_id))seen.set(a.question_id,new Set());
    if(seen.get(a.question_id).has(a.item_id))invalidAnswer();
    seen.get(a.question_id).add(a.item_id);
    visit(a,expected,i);
  }
}

const answerFields=['question_id','item_id','choice_id'];
const freezeValues=values=>Object.freeze(values.map(x=>Object.freeze({...x})));
// Ordinary questions and each matching item are worth one point. Missing or null is unanswered.
export function scoreMixedPublishedContent(content,expectedVersionId,answers,validators){
  const index=publishedAnswerIndex(content,expectedVersionId,validators);
  let correct=0;
  visitAnswers(index,answers,answerFields,(a,expected)=>{
    if(Object.hasOwn(a,'written_values')?checkWrittenPart(expected,a.written_values):a.choice_id===expected)correct++;
  });
  return Object.freeze({correct,maximum:index.maximum});
}

// Pure per-slot CAS plan. The authorized caller must write it under the current
// attempt lock and commit the receipt in the same transaction.
export function planMixedAnswerSave(content,expectedVersionId,previous,command,validators){
  const index=publishedAnswerIndex(content,expectedVersionId,validators);
  validateAnswer(index,command,[...answerFields,'expected_revision']);
  const expected=command.expected_revision;
  if(!Number.isSafeInteger(expected)||expected<0||expected===Number.MAX_SAFE_INTEGER)invalidAnswer();
  let found=-1;
  const answers=[];
  visitAnswers(index,previous,[...answerFields,'revision'],(a,_,i)=>{
    if(!Number.isSafeInteger(a.revision)||a.revision<1)invalidAnswer();
    if(a.question_id===command.question_id&&a.item_id===command.item_id)found=i;
    answers.push(Object.freeze({...a,...(Object.hasOwn(a,'written_values')?{written_values:freezeValues(a.written_values)}:{})}));
  });
  if((answers[found]?.revision??0)!==expected)throw new RangeError('MIXED_ANSWER_REVISION_CONFLICT');
  const {question_id,item_id}=command;
  const value=Object.hasOwn(command,'written_values')?{written_values:freezeValues(command.written_values)}:{choice_id:command.choice_id};
  const answer=Object.freeze({question_id,item_id,...value,revision:expected+1});
  if(found<0)answers.push(answer);
  else answers[found]=answer;
  return Object.freeze({answer,answers:Object.freeze(answers)});
}

function publicationInstructions(blocks, validators) {
  if (!Array.isArray(blocks)||Object.getPrototypeOf(blocks)!==Array.prototype||
      blocks.length>2048||Reflect.ownKeys(blocks).length!==blocks.length+1) invalid();
  const out=[];
  for(let i=0;i<blocks.length;i++){
    if(!ownData(blocks,i))invalid();
    const original=blocks[i];
    if(!original||typeof original!=='object'||!ownData(original,'type'))invalid();
    const b=original;
    const valid=b.type==='text'&&exact(b,['type','markdown'])&&typeof b.markdown==='string'||
      b?.type==='formula'&&exact(b,['type','latex','display'])&&typeof b.latex==='string'&&
        ['inline','block'].includes(b.display)||
      b?.type==='image'&&exact(b,Object.hasOwn(b,'caption')?['type','asset_id','alt','caption']:['type','asset_id','alt'])&&
        id(b.asset_id)&&typeof b.alt==='string'&&(!Object.hasOwn(b,'caption')||typeof b.caption==='string')&&validators.ownsAsset(b.asset_id)===true;
    if(!valid)invalid();
    const copy=Object.freeze({...b});
    if(validators.validateBlock(copy)!==true||(copy.type==='formula'&&validators.validateFormula(copy)!==true))invalid();
    out.push(copy);
  }
  return Object.freeze(out);
}

// Prepares an envelope only; the caller must hold current author/subject and version authority.
export function prepareMixedExamPublication(metadata,rows,validators) {
  const fields=['version_id','demo_id','draft_revision','title','duration_seconds','instructions_blocks'];
  if (!exact(metadata,fields)||!id(metadata.version_id)||!id(metadata.demo_id)||
      !Number.isSafeInteger(metadata.draft_revision)||metadata.draft_revision<0||metadata.draft_revision===Number.MAX_SAFE_INTEGER||
      typeof metadata.title!=='string'||metadata.title.trim()!==metadata.title||metadata.title.length<1||
      [...metadata.title].length>160||!Number.isSafeInteger(metadata.duration_seconds)||
      metadata.duration_seconds<1||metadata.duration_seconds>86400)invalid();
  const content=createMixedPublishedContent(metadata.version_id,rows,validators);
  const instructions=publicationInstructions(metadata.instructions_blocks,validators);
  const assets=new Set();
  const visit=list=>{for(const b of list)if(b.type==='image')assets.add(b.asset_id);};
  visit(instructions);
  let count=0;
  for(const {record} of content.rows){
    if(record.type==='matching'){
      const {group}=record;visit(group.prompt_blocks);
      for(const choice of group.choices)visit(choice.blocks);
      for(const item of group.items)visit(item.prompt_blocks);
    }else if(record.type==='written'){
      visit(record.prompt_blocks);
      for(const part of record.parts)visit(part.prompt_blocks);
    }else{
      visit(record.prompt_blocks);
      for(const option of record.options)visit(option.blocks);
    }
  }
  count=assessmentLayout(content.rows).questionCount;
  return Object.freeze({format:'mixed-exam-publication-v1',version_id:metadata.version_id,demo_id:metadata.demo_id,
    revision:metadata.draft_revision+1,title:metadata.title,duration_seconds:metadata.duration_seconds,
    instructions_blocks:instructions,content,learner_asset_ids:Object.freeze([...assets].sort()),question_count:count});
}
/** Validate a stored envelope against authoritative row identity before assigning or reading it.
 * Recompute the visible asset manifest and count; never trust the duplicated JSON fields alone.
 */
export function readMixedExamPublication(stored,expected,validators) {
  if(!exact(stored,['format','version_id','demo_id','revision','title','duration_seconds',
    'instructions_blocks','content','learner_asset_ids','question_count'])||
    stored.format!=='mixed-exam-publication-v1'||stored.version_id!==expected.versionId||
    stored.demo_id!==expected.demoId||stored.revision!==expected.revision||
    !Number.isSafeInteger(stored.revision)||stored.revision<1) invalid();
  const {content}=stored;
  if(!exact(content,['format','version_id','rows'])||content.format!==format||
    content.version_id!==expected.versionId) invalid();
  const canonical=prepareMixedExamPublication({version_id:expected.versionId,demo_id:expected.demoId,
    draft_revision:expected.revision-1,title:stored.title,duration_seconds:stored.duration_seconds,
    instructions_blocks:stored.instructions_blocks},content.rows,validators);
  const assets=stored.learner_asset_ids;
  if(stored.question_count!==canonical.question_count||!Array.isArray(assets)||
    Object.getPrototypeOf(assets)!==Array.prototype||assets.length!==canonical.learner_asset_ids.length||
    Reflect.ownKeys(assets).length!==assets.length+1||
    !canonical.learner_asset_ids.every((id,i)=>ownData(assets,i)&&assets[i]===id)) invalid();
  return canonical;
}
