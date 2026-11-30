import {StudentFailure} from './transport.ts';
import type {PilotResult,QuestionBlock} from './staging-student-port.ts';

export const MATCHING_FORMAT='mixed-v1' as const;
export const MATCHING_ACCEPT='application/json; ua-matching=v1';
export const UNIFIED_MATCHING_ACCEPT='application/json; ua-matching=v2';
type Option={id:string;blocks:QuestionBlock[]};
type BasicQuestion={id:string;position:number;prompt_blocks:QuestionBlock[]};
type MatchingItem={id:string;position:number;prompt_blocks:QuestionBlock[]};
export type MixedQuestion=(BasicQuestion & {type?:undefined;options:Option[]}) |
  (BasicQuestion & {type:'matching';version:1;choices:(Option & {label:string})[];items:MatchingItem[]})|
  (BasicQuestion & {type:'written';version:1;parts:{id:string;label:string;prompt_blocks:QuestionBlock[];fields:WrittenField[]}[]});
export type WrittenField={id:string;label:string;unit:string;mode:'number'|'text'};
export type WrittenValue={field_id:string;value:string|null};
export type MixedAnswer={question_id:string;item_id:string|null;revision:number}&
  ({choice_id:string|null;written_values?:never}|{choice_id?:never;written_values:WrittenValue[]});
export type MixedSaveCommand={attemptId:string;questionId:string;itemId:string|null;expectedRevision:number}&
  ({optionId:string|null;writtenValues?:never}|{optionId?:never;writtenValues:WrittenValue[]});
export type MixedAttempt={format:typeof MATCHING_FORMAT;id:string;status:'in_progress'|'submitted'|'expired';
  deadlineAt:string;serverNow:number;questionCount:number;scoreCount?:number;instructions:QuestionBlock[];questions:MixedQuestion[];
  answers:MixedAnswer[];result?:PilotResult};
export type MixedCommands={
  startAttempt:[{assignmentId:string},MixedAttempt];
  resumeAttempt:[{attemptId:string},MixedAttempt];
  saveAnswer:[MixedSaveCommand,MixedAnswer];
  submitAttempt:[{attemptId:string},MixedAttempt];
};

export const mixedProtocolError=()=>new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
const isId=(x:unknown):x is string=>typeof x==='string'&&x.length===36&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
function fields(value:unknown,keys:string[]):value is Record<string,unknown> {
  return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&
    keys.every(key=>Object.hasOwn(value,key));
}
const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const when=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=8.64e15;
const date=(x:unknown):x is string=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const slot=(question:string,item:string|null)=>question+'/'+(item??'');
function blocks(x:unknown,deadline:string):x is QuestionBlock[]{
  return Array.isArray(x)&&x.length<=2048&&x.every(b=>{
    if(fields(b,['type','markdown']))return b.type==='text'&&typeof b.markdown==='string';
    if(fields(b,['type','latex','display']))return b.type==='formula'&&typeof b.latex==='string'&&(b.display==='inline'||b.display==='block');
    if(!(fields(b,['type','asset','alt','caption'])||fields(b,['type','asset','alt'])))return false;
    return b.type==='image'&&typeof b.alt==='string'&&(b.caption===undefined||typeof b.caption==='string')&&
      fields(b.asset,['asset_id','url','content_type','expires_at'])&&isId(b.asset.asset_id)&&
      b.asset.url==='/api/v1/student/pilot/media/'+b.asset.asset_id&&b.asset.content_type==='image/png'&&b.asset.expires_at===deadline;
  });
}
function writtenValues(raw:unknown):raw is WrittenValue[]{
  return Array.isArray(raw)&&raw.length>0&&raw.length<=6&&raw.every(x=>fields(x,['field_id','value'])&&isId(x.field_id)&&
    (x.value===null||typeof x.value==='string'&&x.value.length<=160&&!/[\p{Cc}\p{Cf}]/u.test(x.value)));
}
function answer(v:unknown,tagged:boolean):MixedAnswer{
  const written=v!==null&&typeof v==='object'&&Object.hasOwn(v,'written_values');
  const keys=['question_id','item_id',written?'written_values':'choice_id','revision',...(tagged?['format']:[])];
  if(!fields(v,keys)||tagged&&v.format!==MATCHING_FORMAT||!isId(v.question_id)||
    v.item_id!==null&&!isId(v.item_id)||!count(v.revision))throw mixedProtocolError();
  const base={question_id:v.question_id,item_id:v.item_id,revision:v.revision};
  if(written){
    if(!isId(v.item_id)||!writtenValues(v.written_values))throw mixedProtocolError();
    return {...base,written_values:v.written_values};
  }
  if(v.choice_id!==null&&!isId(v.choice_id))throw mixedProtocolError();
  return {...base,choice_id:v.choice_id};
}
export function decodeMixedAnswer(value:unknown,command:MixedSaveCommand):MixedAnswer {
  const a=answer(value,true);
  if(a.question_id!==command.questionId||a.item_id!==command.itemId||a.revision!==command.expectedRevision+1||
    (command.writtenValues!==undefined?!a.written_values||a.written_values.length!==command.writtenValues.length||
      !a.written_values.every((x,i)=>x.field_id===command.writtenValues![i].field_id&&x.value===command.writtenValues![i].value):
      a.written_values!==undefined||a.choice_id!==command.optionId))throw mixedProtocolError();
  return a;
}
export function decodeMixedAttempt(rawValue:unknown,expected?:string,unified=false):MixedAttempt {
  const common=['format','id','status','deadlineAt','serverNow','questionCount','instructions','questions','answers'];
  if(!rawValue||typeof rawValue!=='object'||Array.isArray(rawValue))throw mixedProtocolError();
  const value=rawValue as Record<string,unknown>;
  const active=value.status==='in_progress';
  if(Object.hasOwn(value,'scoreCount')){if(!unified||!count(value.scoreCount)||value.scoreCount>600)throw mixedProtocolError();common.push('scoreCount');}
  if(!fields(value,active?common:[...common,'result'])||value.format!==MATCHING_FORMAT||
    !isId(value.id)||expected!==undefined&&value.id!==expected||
    !(value.status==='in_progress'||value.status==='submitted'||value.status==='expired')||
    !date(value.deadlineAt)||!when(value.serverNow)||!count(value.questionCount)||value.questionCount>600||
    !blocks(value.instructions,value.deadlineAt)||!Array.isArray(value.questions)||!Array.isArray(value.answers)||
    value.answers.length>Number(value.scoreCount??value.questionCount)||value.questions.length>200)throw mixedProtocolError();
  const deadline=value.deadlineAt,scoreSlots=Number(value.scoreCount??value.questionCount);
  if(scoreSlots<value.questionCount)throw mixedProtocolError();
  if(!active){
    const result=value.result;
    if(value.instructions.length||value.questions.length||value.answers.length||
      !fields(result,['earned','maximum','percentage'])||
      typeof result.earned!=='string'||!/^\d{1,3}\.\d$/.test(result.earned)||
      result.maximum!==scoreSlots.toFixed(1)||Number(result.earned)>scoreSlots||
      typeof result.percentage!=='string'||!/^\d{1,3}\.\d{2}$/.test(result.percentage)||Number(result.percentage)>100)throw mixedProtocolError();
    return value as unknown as MixedAttempt;
  }
  if(Date.parse(deadline)<=value.serverNow)throw mixedProtocolError();
  const rows=new Set<string>(), slots=new Map<string,Set<string>|string[]>();
  let position=0, matching=false,numericCount=0;
  function choices(input:unknown,labels?:string):Set<string>{
    if(!Array.isArray(input)||input.length!==(labels?.length??4))throw mixedProtocolError();
    const ids=new Set<string>();
    input.forEach((choice,i)=>{
      if(!fields(choice,labels?['id','blocks','label']:['id','blocks'])||
        !isId(choice.id)||ids.has(choice.id)||!blocks(choice.blocks,deadline)||labels&&choice.label!==labels[i])throw mixedProtocolError();
      ids.add(choice.id);
    });
    return ids;
  }
  for(const q of value.questions){
    const grouped=q?.type==='matching',written=unified&&q?.type==='written';
    const shape=grouped?['type','version','choices','items']:written?['type','version','parts']:['options'];
    if(!fields(q,['id','position','prompt_blocks',...shape])||
      !isId(q.id)||rows.has(q.id)||!count(q.position)||q.position<=position||!blocks(q.prompt_blocks,deadline))throw mixedProtocolError();
    position=q.position; rows.add(q.id);
    if(written){
      matching=true;numericCount++;
      if(q.version!==1||!Array.isArray(q.parts)||q.parts.length<1||q.parts.length>8)throw mixedProtocolError();
      for(const [idx,part] of q.parts.entries()){
        if(!fields(part,['id','label','prompt_blocks','fields'])||!isId(part.id)||part.label!=='abcdefgh'[idx]||
          !blocks(part.prompt_blocks,deadline)||!Array.isArray(part.fields)||part.fields.length<1||part.fields.length>6)throw mixedProtocolError();
        const key=slot(q.id,part.id),ids=new Set<string>();if(slots.has(key))throw mixedProtocolError();
        for(const field of part.fields){
          if(!fields(field,['id','label','unit','mode'])||!isId(field.id)||ids.has(field.id)||typeof field.label!=='string'||
            typeof field.unit!=='string'||!['number','text'].includes(String(field.mode)))throw mixedProtocolError();
          ids.add(field.id);
        }
        slots.set(key,[...ids]);
      }
      continue;
    }
    if(!grouped){slots.set(slot(q.id,null),choices(q.options));numericCount++;continue;}
    matching=true;
    if(q.version!==1||!Array.isArray(q.items)||!Array.isArray(q.choices)||
      (unified?q.items.length<1||q.items.length>26||q.choices.length<2||q.choices.length>26:q.items.length!==3||q.choices.length!==6))throw mixedProtocolError();
    const permitted=choices(q.choices,'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0,q.choices.length));numericCount+=q.items.length;
    const questionId=q.id;
    q.items.forEach((item,i)=>{
      if(!fields(item,['id','position','prompt_blocks'])||!isId(item.id)||item.position!==i+1||
        !blocks(item.prompt_blocks,deadline))throw mixedProtocolError();
      const key=slot(questionId,item.id);
      if(slots.has(key))throw mixedProtocolError();
      slots.set(key,permitted);
    });
  }
  if(!matching||numericCount!==value.questionCount||slots.size!==scoreSlots)throw mixedProtocolError();
  const seen=new Set<string>();
  for(const raw of value.answers){
    const a=answer(raw,false), key=slot(a.question_id,a.item_id), permitted=slots.get(key);
    if(seen.has(key)||!permitted||(Array.isArray(permitted)?!a.written_values||a.written_values.length!==permitted.length||
      !a.written_values.every((x,i)=>x.field_id===permitted[i]):a.written_values!==undefined||a.choice_id!==null&&!permitted.has(a.choice_id)))throw mixedProtocolError();
    seen.add(key);
  }
  return value as unknown as MixedAttempt;
}
