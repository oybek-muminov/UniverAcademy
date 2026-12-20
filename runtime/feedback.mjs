import {createHash} from 'node:crypto';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {query} from './teacher-staging-content.mjs';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const exact=(input,keys)=>input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).sort().join(',')===keys;
const categories=new Set(['problem','suggestion','other']);
export function feedbackText(input){
  if(!exact(input,'category,message')||!categories.has(input.category)||typeof input.message!=='string')fail('FEEDBACK_INVALID',422);
  const message=input.message.replace(/\r\n?/g,'\n').trim();
  if(!message||Array.from(message).length>1000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cs}]/u.test(message))fail('FEEDBACK_INVALID',422);
  return {category:input.category,message};
}
const timestamp=value=>{const n=Number(value);if(!Number.isSafeInteger(n)||n<=0)fail('SERVICE_UNAVAILABLE',503);return n;};
function known(error){
  const name=String(error?.message??'').trim();
  if(error?.code==='42883'||error?.code==='42P01')fail('FEEDBACK_UNAVAILABLE',503);
  if(name==='FEEDBACK_LIMIT')fail(name,429);
  if(name==='FEEDBACK_CONFLICT')fail(name,409);
  if(name==='FEEDBACK_INVALID')fail(name,422);
  if(name==='FEEDBACK_NOT_FOUND')fail(name,404);
  if(name==='FEEDBACK_FORBIDDEN'||error?.code==='42501')fail('FORBIDDEN',403);
  throw error;
}
export async function runFeedback(tx,actor,action,input,key){
  try{
    if(action==='submitFeedback'){
      if(!['student','teacher'].includes(actor.role))fail('FORBIDDEN',403);
      const {category,message}=feedbackText(input);
      if(typeof key!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(key))fail('IDEMPOTENCY_KEY_REQUIRED',400);
      const digest=createHash('sha256').update(key).digest('hex');
      const [row]=await query(tx,'SELECT outcome,report_id::text AS id FROM ua_cabinet.submit_feedback($1,$2,$3,$4,$5)',[actor.personId,actor.role,category,message,digest]);
      if(row?.outcome==='limited')fail('FEEDBACK_LIMIT',429);
      if(row?.outcome==='conflict')fail('FEEDBACK_CONFLICT',409);
      if(row?.outcome!=='ok'||!uuid(row?.id))fail('SERVICE_UNAVAILABLE',503);
      return {id:row.id};
    }
    if(actor.role!=='owner')fail('FORBIDDEN',403);
    if(action==='listFeedback'){
      if(!exact(input,'after')||input.after!==null&&!uuid(input.after))fail('FEEDBACK_INVALID',422);
      const rows=await query(tx,`SELECT f.*,p.univeracademy_id AS cabinet_id,p.profile->>'first_name' AS first_name,p.profile->>'last_name' AS last_name
        FROM ua_cabinet.owner_list_feedback($1,$2) f LEFT JOIN ua_private.people_registration p ON p.id=f.person_id
        ORDER BY f.created_at_ms DESC,f.id DESC`,[actor.personId,input.after]);
      const items=rows.slice(0,25).map(r=>{
        if(!uuid(r.id)||!uuid(r.person_id)||!['student','teacher'].includes(r.role)||!categories.has(r.category)||typeof r.message!=='string')fail('SERVICE_UNAVAILABLE',503);
        return {id:r.id,personId:r.person_id,role:r.role,cabinetId:r.cabinet_id??null,name:[r.first_name,r.last_name].filter(Boolean).join(' ')||null,
          category:r.category,message:r.message,createdAt:timestamp(r.created_at_ms),reviewedAt:r.reviewed_at_ms===null?null:timestamp(r.reviewed_at_ms)};
      });
      return {items,nextAfter:rows.length>25?items.at(-1).id:null};
    }
    if(action==='reviewFeedback'){
      if(!exact(input,'id')||!uuid(input.id))fail('FEEDBACK_INVALID',422);
      const [row]=await query(tx,'SELECT ua_cabinet.owner_review_feedback($1,$2)::text AS reviewed_at_ms',[actor.personId,input.id]);
      return {id:input.id,reviewedAt:timestamp(row?.reviewed_at_ms)};
    }
    fail('NOT_FOUND',404);
  }catch(error){if(error?.status)throw error;known(error);}
}
