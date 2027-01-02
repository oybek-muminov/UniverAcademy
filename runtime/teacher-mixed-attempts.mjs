import {createHash,randomUUID} from 'node:crypto';
import {fail,ApiFault} from '../supabase/functions/univeracademy-api/fault.ts';
import {ratio} from '../supabase/functions/univeracademy-api/ordinary.ts';
import {encodeOrdinary,decodeRatio} from '../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {blocksWire} from '../supabase/functions/univeracademy-api/student-wire.ts';
import {planMixedAnswerSave,projectMixedPublishedContent,scoreMixedPublishedContent} from '../packages/test-content/mixed-published-test.mjs';
import {assessmentLayout} from '../packages/test-content/assessment-layout.mjs';
import {checkWrittenPart} from '../packages/test-content/written-question.mjs';
import {query,readMatchingPublicationForAttempt,uuid} from './teacher-staging-content.mjs';
import {markOf} from './teacher-attempt-review.mjs';
import {attemptCommandTime,CommittedAttemptError,stagingOrdinaryScore} from './teacher-staging-attempts.mjs';
import {isEarlyClosed,lockEarlyCloseSubmit,finishSubmittedAssignment} from './assignment-early-close.mjs';

const format='mixed-v1', pointerTag='mixed-publication-pointer-v1';
const shapes={startAttempt:['assignmentId'],resumeAttempt:['attemptId'],submitAttempt:['attemptId'],
  saveAnswer:['attemptId','questionId','itemId','optionId','expectedRevision']};
const id=x=>uuid(x)&&x.length===36;
const safe=x=>Number.isSafeInteger(x)&&x>=0;
const fields=(x,keys)=>x&&[Object.prototype,null].includes(Object.getPrototypeOf(x))&&Reflect.ownKeys(x).length===keys.length&&
  keys.every(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return d?.enumerable&&Object.hasOwn(d,'value');});
const invariant=()=>fail('RESPONSE_INVARIANT_FAILED',500);
const one=(rows,k,v)=>{if(rows.length!==1||rows[0][k]!==v)invariant();};
async function paper(tx,a){
  const {record:r}=a, p=r?.published, w=r?.admission;
  if(r?.format!=='mixed-assignment-v1')fail('TEST_FORMAT_UNSUPPORTED',409);
  if(!fields(p,['format','demoId','versionId','revision'])||p.format!==pointerTag||p.demoId!==a.demo_id||
    p.versionId!==a.version_id||!safe(p.revision)||p.revision<1||!w||w.assignmentId!==a.id||w.groupId!==a.group_id||
    !safe(w.opensAt)||!safe(w.closesAt)||w.opensAt>=w.closesAt)invariant();
  return readMatchingPublicationForAttempt(tx,p);
}

async function currentSeries(tx,person,demo){
  return (await query(tx,`SELECT current_attempt_id,generation::text,state_revision::text
    FROM ua_private.exam_series WHERE person_id=$1 AND demo_id=$2 FOR UPDATE`,[person,demo]))[0];
}
async function loadAttempt(tx,person,series,a){
  const rows=await query(tx,`SELECT assignment_id,body,frozen_test,generation::text,state_revision::text
    FROM ua_private.attempts WHERE id=$1 AND person_id=$2 FOR UPDATE`,[series.current_attempt_id,person]);
  if(rows.length!==1)invariant();
  const row=rows[0], b=row.body, p=row.frozen_test, pin=a.record.published;
  if(row.assignment_id!==a.id)fail('NORMAL_ATTEMPT_USED',409);
  if(p?.format!==pointerTag)fail('TEST_FORMAT_UNSUPPORTED',409);
  if(!fields(p,['format','demoId','versionId','revision'])||p.demoId!==pin.demoId||p.versionId!==pin.versionId||p.revision!==pin.revision||
    b?.format!=='mixed-attempt-v1'||b.id!==series.current_attempt_id||b.personId!==person||b.assignmentId!==a.id||
    b.groupId!==a.group_id||b.generation!==1||row.generation!=='1'||series.generation!=='1'||!safe(b.stateRevision)||
    b.stateRevision<1||b.stateRevision!==b.seriesStateRevision||String(b.stateRevision)!==row.state_revision||
    row.state_revision!==series.state_revision||!safe(b.startedAt)||!safe(b.deadlineAt)||
    b.startedAt>=b.deadlineAt||b.startedAt<a.record.admission.opensAt||b.deadlineAt>a.record.admission.closesAt||
    !Array.isArray(b.answers)||b.answers.length>600||
    !['in_progress','submitted','expired'].includes(b.status)||
    (b.status==='in_progress'?b.completedAt!==null:!safe(b.completedAt)||b.completedAt<b.startedAt||
      (b.status==='expired'?b.completedAt!==b.deadlineAt:b.completedAt>=b.deadlineAt)))invariant();
  return b;
}
async function insert(tx,b,pin){
  one(await query(tx,`INSERT INTO ua_private.attempts(id,person_id,assignment_id,demo_id,generation,state_revision,body,frozen_test,question_order)
    VALUES($1,$2,$3,$4,1,1,$5,$6,'[]'::jsonb) RETURNING id::text`,[b.id,b.personId,b.assignmentId,pin.demoId,b,pin]),'id',b.id);
  one(await query(tx,`INSERT INTO ua_private.exam_series(person_id,demo_id,id,current_attempt_id,generation,state_revision,normal_attempt_used,official_attempt_id,recovery_state,recovery_window)
    VALUES($1,$2,$3,$4,1,1,true,NULL,'none',NULL) RETURNING current_attempt_id::text`,[b.personId,pin.demoId,randomUUID(),b.id]),'current_attempt_id',b.id);
}

function grade(b,snapshot,validators){
  let score;
  try{score=scoreMixedPublishedContent(snapshot.content,snapshot.version_id,b.answers.map(({revision,...a})=>a),validators);}
  catch{return invariant();}
  return {earned:ratio(BigInt(score.correct)),maximum:ratio(BigInt(score.maximum)),
    percentage:ratio(BigInt(score.correct)*100n,BigInt(score.maximum)),calculatedAt:b.completedAt};
}
async function persist(tx,b,pin,changes,score=null){
  const next={...b,...changes,stateRevision:b.stateRevision+1,seriesStateRevision:b.seriesStateRevision+1};
  if(!safe(next.stateRevision))invariant();
  one(await query(tx,`UPDATE ua_private.attempts SET body=$1,state_revision=$2 WHERE
    id=$3 AND person_id=$4 AND generation=1 AND state_revision=$5 RETURNING id::text`,[next,next.stateRevision,b.id,b.personId,b.stateRevision]),'id',b.id);
  if(score)one(await query(tx,`INSERT INTO ua_private.ordinary_results(attempt_id,exact_result)
    VALUES($1,$2) RETURNING attempt_id::text`,[b.id,encodeOrdinary(score)]),'attempt_id',b.id);
  one(await query(tx,`UPDATE ua_private.exam_series SET state_revision=$1,
    official_attempt_id=CASE WHEN $2 THEN $3::uuid ELSE official_attempt_id END
    WHERE person_id=$4 AND demo_id=$5 AND current_attempt_id=$3 AND generation=1 AND state_revision=$6
    RETURNING current_attempt_id::text`,[next.stateRevision,score!==null,b.id,b.personId,pin.demoId,b.seriesStateRevision]),'current_attempt_id',b.id);
  return next;
}
async function finalize(tx,b,pin,snapshot,validators,now,submit){
  if(b.status!=='in_progress'||(!submit&&now<b.deadlineAt))return b;
  const due=now>=b.deadlineAt, completedAt=due?b.deadlineAt:now;
  if(completedAt<b.startedAt)invariant();
  const score=grade({...b,completedAt},snapshot,validators);
  return persist(tx,b,pin,{status:due?'expired':'submitted',completedAt},score);
}
async function resultFor(tx,b){
  const r=(await query(tx,'SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1',[b.id]))[0]?.exact_result;
  if(!r||r.calculatedAt!==b.completedAt)invariant();
  return stagingOrdinaryScore({earned:decodeRatio(r.earned),maximum:decodeRatio(r.maximum),percentage:decodeRatio(r.percentage)});
}

function view(b,snapshot,validators,now){
  const {scoreSlots}=assessmentLayout(snapshot.content.rows);
  const active=b.status==='in_progress', allowed=new Set(snapshot.learner_asset_ids);
  const deadlineAt=new Date(b.deadlineAt).toISOString();
  const projectBlocks=blocks=>blocksWire(blocks,assetId=>{
    if(!allowed.has(assetId))invariant();
    return {asset_id:assetId,url:'/api/v1/student/pilot/media/'+assetId,content_type:'image/png',expires_at:deadlineAt};
  });
  return {format,id:b.id,status:b.status,deadlineAt,serverNow:now,questionCount:snapshot.question_count,
    ...(scoreSlots!==snapshot.question_count?{scoreCount:scoreSlots}:{}),
    instructions:active?projectBlocks(snapshot.instructions_blocks):[],
    questions:active?projectMixedPublishedContent(snapshot.content,snapshot.version_id,{...validators,projectBlocks}):[],
    answers:active?b.answers:[]};
}

export async function runMixedStagingAttempt(tx,actor,action,input,key,capability='legacy',earlyCloseEnabled=false){
  const written=action==='saveAnswer'&&input&&Object.hasOwn(input,'writtenValues');
  const shape=Object.hasOwn(shapes,action)?(written?shapes[action].map(k=>k==='optionId'?'writtenValues':k):shapes[action]):null;
  if(actor?.role!=='student'||!tx?.personIds?.includes(actor.personId))fail('FORBIDDEN',403);
  if(!shape||!fields(input,['format',...shape])||input.format!==format)fail('VALIDATION_ERROR',422);
  const start=action==='startAttempt', read=action==='resumeAttempt', save=action==='saveAnswer';
  const person=actor.personId, wanted=start?input.assignmentId:input.attemptId;
  if(!id(wanted)||!read&&(typeof key!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(key))||
    save&&(!id(input.questionId)||input.itemId!==null&&!id(input.itemId)||(!written&&input.optionId!==null&&!id(input.optionId))||
    !safe(input.expectedRevision)||input.expectedRevision===Number.MAX_SAFE_INTEGER))fail('VALIDATION_ERROR',422);
  if(written&&capability!=='unified')fail('TEST_CLIENT_UPDATE_REQUIRED',409);
  const closeGroup=action==='submitAttempt'?await lockEarlyCloseSubmit(tx,person,wanted,earlyCloseEnabled):null;
  const lookup=start?'a.id=$1':'a.id=(SELECT assignment_id FROM ua_private.attempts WHERE id=$1 AND person_id=$2)';
  const a=(await query(tx,`SELECT a.id,a.demo_id,a.group_id,a.version_id,a.record,
    p.profile->'registration_complete' AS registered,p.profile->>'active_group_id' AS profile_group,
    m.epoch::text,m.active,m.affinity_group_id,g.grant_epoch::text,g.rostered FROM ua_private.assignments a
    JOIN ua_cabinet.group_requests own ON own.active_group_id=a.group_id
    JOIN ua_private.groups gr ON gr.id=a.group_id AND gr.status='active'
    JOIN ua_private.grants g ON g.assignment_id=a.id AND g.person_id=$2
    JOIN ua_private.memberships m ON m.person_id=$2 JOIN ua_private.people p ON p.id=$2
    WHERE ${lookup} AND p.enabled AND 'student'=ANY(p.roles) FOR SHARE OF a,g,gr,m`,[wanted,person]))[0];
  if(!a)fail('NOT_FOUND',404);
  if(!a.active||!a.rostered||a.affinity_group_id!==a.group_id||a.profile_group!==a.group_id||
    a.epoch!==a.grant_epoch||a.record.cancelled!==false)fail('EXAM_ACCESS_REVOKED',403);
  if(a.registered!==true)fail('PROFILE_INCOMPLETE',409);
  const {snapshot,validators}=await paper(tx,a);
  const needsUnified=snapshot.content.rows.some(({record})=>record.type==='written'||
    record.type==='matching'&&(record.group.items.length!==3||record.group.choices.length!==6));
  if(needsUnified&&capability!=='unified')fail('TEST_CLIENT_UPDATE_REQUIRED',409);
  const pin=a.record.published,w=a.record.admission;
  const series=await currentSeries(tx,person,a.demo_id);
  if(!start&&series?.current_attempt_id!==wanted)fail('ATTEMPT_SUPERSEDED',409);
  let b=series?await loadAttempt(tx,person,series,a):null;
  const receiptKey=person+'/cabinet/mixed-v1/'+createHash('sha256').update(key??'').digest('hex');
  const signature=JSON.stringify([action,...shape.map(k=>input[k])]);
  const prior=read?null:(await query(tx,'SELECT payload,attempt_id FROM ua_private.command_receipts WHERE person_id=$1 AND key=$2',
    [person,receiptKey]))[0];
  let receipt;
  if(prior){
    try{receipt=JSON.parse(prior.payload);}catch{return invariant();}
    if(receipt?.signature!==signature)fail('IDEMPOTENCY_CONFLICT',409);
    if(!b||prior.attempt_id!==b.id)fail('ATTEMPT_SUPERSEDED',409);
  }
  const now=Number((await query(tx,'SELECT floor(extract(epoch FROM clock_timestamp())*1000)::text AS now'))[0]?.now);
  if(!safe(now)||now<tx.now||b&&now<b.startedAt)fail('SERVICE_UNAVAILABLE',503);
  const active=b?.status==='in_progress';
  if(start&&!b){
    if(await isEarlyClosed(tx,a.id))fail('ADMISSION_CLOSED',409);
    if(now<w.opensAt||now>=w.closesAt)fail('ADMISSION_CLOSED',409);
    b={format:'mixed-attempt-v1',id:randomUUID(),personId:person,assignmentId:a.id,groupId:a.group_id,
      generation:1,stateRevision:1,seriesStateRevision:1,startedAt:now,deadlineAt:Math.min(now+snapshot.duration_seconds*1000,w.closesAt),
      status:'in_progress',completedAt:null,answers:[]};
    await insert(tx,b,pin);
  }else{
    if(start&&!prior&&b.status!=='in_progress')fail('NORMAL_ATTEMPT_USED',409);
    b=await finalize(tx,b,pin,snapshot,validators,attemptCommandTime(tx,b,action,now),!start&&!read&&!save);
  }
  let payload;
  if(save){
    if(prior)payload=receipt.answer;
    else if(b.status==='expired')return new CommittedAttemptError(new ApiFault('ATTEMPT_EXPIRED',409));
    else if(b.status!=='in_progress')fail('ATTEMPT_TERMINAL',409);
    else {
      let next;
      const command={question_id:input.questionId,item_id:input.itemId,
        ...(written?{written_values:input.writtenValues}:{choice_id:input.optionId}),expected_revision:input.expectedRevision};
      try{next=planMixedAnswerSave(snapshot.content,snapshot.version_id,b.answers,command,validators);}
      catch(e){
        if(e.message==='MIXED_ANSWER_REVISION_CONFLICT')fail('REVISION_CONFLICT',409);
        if(e.message==='INVALID_MIXED_ANSWER')fail('INVALID_OPTION',422);
        throw e;
      }
      b=await persist(tx,b,pin,{answers:next.answers});
      payload=next.answer;
    }
    if(!payload||payload.question_id!==input.questionId||payload.item_id!==input.itemId||
      (written?JSON.stringify(payload.written_values?.map(x=>[x.field_id,x.value]))!==
        JSON.stringify(input.writtenValues?.map(x=>[x.field_id,x.value])):payload.choice_id!==input.optionId)||
      payload.revision!==input.expectedRevision+1)invariant();
    payload={format,question_id:payload.question_id,item_id:payload.item_id,revision:payload.revision,
      ...(written?{written_values:payload.written_values}:{choice_id:payload.choice_id})};
  }else{
    payload=view(b,snapshot,validators,now);
    if(b.status!=='in_progress')payload.result=await resultFor(tx,b);
  }
  if(!read&&!prior)one(await query(tx,`INSERT INTO ua_private.command_receipts(person_id,key,payload,attempt_id)
    VALUES($1,$2,$3,$4) RETURNING key`,[person,receiptKey,JSON.stringify({signature,...(save?{answer:payload}:{})}),b.id]),'key',receiptKey);
  if(closeGroup===a.group_id&&action==='submitAttempt'&&b.status==='submitted'&&(!tx.queueEarlyClose||active))
    await finishSubmittedAssignment(tx,closeGroup,a.id,b.id);
  return payload;
}

// Dashboard/removal calls this only after the existing person lock and a due/current-row check.
export async function expireMixedStagingAttempt(tx,person,attemptId,now){
  if(!tx?.personIds?.includes(person)||!id(attemptId)||!safe(now))invariant();
  const a=(await query(tx,`SELECT a.id,a.group_id,a.demo_id,a.version_id,a.record
    FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
    WHERE t.person_id=$1 AND t.id=$2`,[person,attemptId]))[0];
  if(!a)invariant();
  const series=await currentSeries(tx,person,a.demo_id);
  if(series?.current_attempt_id!==attemptId)return;
  const {snapshot,validators}=await paper(tx,a);
  const b=await loadAttempt(tx,person,series,a);
  await finalize(tx,b,a.record.published,snapshot,validators,now,false);
}

// Read-only marks for a finished attempt: one slot per scored item, numbered as the test screen numbers them.
export async function mixedReviewSlots(tx,person,attemptId,a,_now){
  const {snapshot,validators}=await paper(tx,a);
  const series=await currentSeries(tx,person,a.demo_id);
  if(series?.current_attempt_id!==attemptId)fail('ATTEMPT_SUPERSEDED',409);
  const b=await loadAttempt(tx,person,series,a);
  if(b.status==='in_progress')fail('ATTEMPT_NOT_FINISHED',409);
  const score=await resultFor(tx,b);
  const picked=(q,item)=>b.answers.find(x=>x.question_id===q&&x.item_id===item);
  const rows=[...snapshot.content.rows].sort((x,y)=>x.position-y.position);
  const {items:layout}=assessmentLayout(rows);
  const slots=[];
  const choice=(list,id)=>{const c=list.find(x=>x.id===id);return c?{label:c.label??String.fromCharCode(65+list.indexOf(c)),blocks:c.blocks}:{label:null,blocks:[]};};
  rows.forEach(({id:qid,record},i)=>{
    const first=layout[i].firstNumber;
    if(record.type==='written')record.parts.forEach(part=>{
      const given=picked(qid,part.id)?.written_values;
      const blank=!given||given.every(v=>v.value===null||v.value.trim()==='');
      slots.push({label:first+'('+part.label+')',result:markOf(!blank,!blank&&checkWrittenPart(part,given)),
        groupPrompt:part===record.parts[0]?record.prompt_blocks:[],prompt:part.prompt_blocks,
        yours:{label:blank?null:given.map(v=>v.value??'—').join('; '),blocks:[]},
        correct:{label:part.fields.map(f=>f.accepted[0]+(f.unit?' '+f.unit:'')).join('; '),blocks:[]},explanation:[]});
    });
    else if(record.type==='matching')record.group.items.forEach((item,k)=>{
      const given=picked(qid,item.id)?.choice_id??null;
      slots.push({label:String(first+k),result:markOf(given!==null,given===item.correct_choice_id),
        groupPrompt:k===0?record.group.prompt_blocks:[],prompt:item.prompt_blocks,
        yours:choice(record.group.choices,given),correct:choice(record.group.choices,item.correct_choice_id),explanation:[]});
    });
    else{
      const given=picked(qid,null)?.choice_id??null;
      slots.push({label:String(first),result:markOf(given!==null,given===record.correct_option_id),groupPrompt:[],prompt:record.prompt_blocks,
        yours:choice(record.options,given),correct:choice(record.options,record.correct_option_id),explanation:record.explanation_blocks});
    }
  });
  const allowed=new Set(snapshot.learner_asset_ids),expires=new Date(a.record.admission.closesAt).toISOString();
  const project=blocks=>blocksWire(blocks,assetId=>{
    if(!allowed.has(assetId))invariant();
    return {asset_id:assetId,url:'/api/v1/student/pilot/media/'+assetId,content_type:'image/png',expires_at:expires};
  });
  return {score,slots,individual:false,project};
}
