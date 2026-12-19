// Student result review: read-only. Marks come from the same per-slot rule the score uses.
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {AttemptRows} from '../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {blocksWire} from '../supabase/functions/univeracademy-api/student-wire.ts';
import {query,uuid} from './teacher-staging-content.mjs';
import {stagingOrdinaryScore} from './teacher-staging-attempts.mjs';

const attemptRows=new AttemptRows();
const invariant=()=>fail('RESPONSE_INVARIANT_FAILED',500);
// Explanation pictures are not part of the assignment's media list, so they are never offered to the student.
export const textOnly=blocks=>(Array.isArray(blocks)?blocks:[]).filter(b=>b?.type!=='image');
export const markOf=(answered,right)=>!answered?'blank':right?'correct':'wrong';

async function ordinarySlots(tx,person,attemptId,a,closed){
  const record=await attemptRows.load(tx,person,attemptId);
  if(record.status==='in_progress'||!record.ordinary)fail('ATTEMPT_NOT_FINISHED',409);
  const contents=a.record.contents,answers=new Map(record.answers.map(x=>[x.questionId,x.selectedOptionId]));
  const keys=new Map(record.published.questions.map(q=>[q.id,q.correctOptionId]));
  const explanations=new Map();
  if(closed)for(const r of await query(tx,`SELECT q->>'id' AS id,q->'explanation_blocks' AS blocks FROM ua_private.test_versions v,
    jsonb_array_elements(CASE WHEN jsonb_typeof(v.published_snapshot->'questions')='array' THEN v.published_snapshot->'questions' ELSE '[]'::jsonb END) q
    WHERE v.id=$1 AND v.demo_id=$2`,[a.version_id,a.demo_id]))explanations.set(r.id,Array.isArray(r.blocks)?r.blocks:[]);
  const images=asset_id=>({asset_id,url:'/api/v1/student/pilot/media/'+asset_id,content_type:'image/png',
    expires_at:new Date(a.record.admission.closesAt).toISOString()});
  const slots=record.questionOrder.map(({questionId,optionIds},i)=>{
    const source=contents[questionId],key=keys.get(questionId);
    if(!source||key===undefined||!optionIds.includes(key))invariant();
    const picked=answers.get(questionId)??null;
    const option=id=>id===null?{label:null,blocks:[]}:{label:String.fromCharCode(65+optionIds.indexOf(id)),blocks:source.options[id]};
    return {label:String(i+1),result:markOf(picked!==null,picked===key),prompt:source.prompt,groupPrompt:[],
      yours:option(picked),correct:option(key),explanation:explanations.get(questionId)??[]};
  });
  const individual=record.published.individualEnabled;
  return {score:stagingOrdinaryScore(record.ordinary),slots,individual,project:blocks=>blocksWire(blocks,images)};
}

export async function runAttemptReview(tx,actor,action,input){
  if(actor?.role!=='student'||!tx?.personIds?.includes(actor.personId))fail('FORBIDDEN',403);
  if(Object.keys(input).join(',')!=='attemptId'||!uuid(input.attemptId))fail('VALIDATION_ERROR',422);
  const person=actor.personId;
  // Only the student's own attempt is visible; any other id looks like a missing one.
  const a=(await query(tx,`SELECT a.id,a.demo_id,a.group_id,a.version_id,a.record,t.frozen_test->>'format' AS format,
    m.epoch::text,m.active,m.affinity_group_id,g.grant_epoch::text,g.rostered,
    floor(extract(epoch FROM clock_timestamp())*1000)::text AS now
    FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
    JOIN ua_cabinet.group_requests own ON own.active_group_id=a.group_id
    JOIN ua_private.groups gr ON gr.id=a.group_id AND gr.status='active'
    JOIN ua_private.grants g ON g.assignment_id=a.id AND g.person_id=$2
    JOIN ua_private.memberships m ON m.person_id=$2
    WHERE t.id=$1 AND t.person_id=$2`,[input.attemptId,person]))[0];
  if(!a)fail('NOT_FOUND',404);
  if(!a.active||!a.rostered||a.affinity_group_id!==a.group_id||a.epoch!==a.grant_epoch||a.record.cancelled)fail('EXAM_ACCESS_REVOKED',403);
  const now=Number(a.now),closesAt=a.record?.admission?.closesAt;
  if(!Number.isSafeInteger(now)||!Number.isSafeInteger(closesAt))invariant();
  const closed=now>=closesAt;
  // A running attempt is not closed here: the cabinet list already closes overdue attempts when it is read.
  const mixed=a.format==='mixed-publication-pointer-v1';
  const r=mixed?await (await import('./teacher-mixed-attempts.mjs')).mixedReviewSlots(tx,person,input.attemptId,a,now)
    :await ordinarySlots(tx,person,input.attemptId,a,closed);
  if(!r.individual&&Number(r.score.earned)!==r.slots.filter(s=>s.result==='correct').length)invariant();
  const hasExplanation=closed&&r.slots.some(s=>s.explanation.length>0);
  if(action==='reviewAttempt')return {...r.score,items:r.slots.map(({label,result})=>({label,result})),analysisAvailable:hasExplanation};
  if(!hasExplanation)fail('ANALYSIS_NOT_AVAILABLE',409);
  const answer=x=>({label:x.label,blocks:r.project(x.blocks)});
  return {items:r.slots.map(s=>({label:s.label,result:s.result,group_prompt_blocks:r.project(s.groupPrompt),prompt_blocks:r.project(s.prompt),
    your_answer:answer(s.yours),correct_answer:answer(s.correct),explanation_blocks:r.project(textOnly(s.explanation))}))};
}
