// The subject list the Owner keeps (supabase/migrations/owner-subjects). Until that migration is installed the list
// does not exist: reads answer null and adding a subject is unavailable, while physics keeps working as before.
import {createHash} from 'node:crypto';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const rows=async(tx,text,values=[])=>(await tx.client.query({text,values})).rows;
export const subjectsInstalled=async tx=>(await rows(tx,"SELECT to_regclass('ua_cabinet.subjects') IS NOT NULL AS ok"))[0].ok;
export async function subjectCatalog(tx){
  if(!await subjectsInstalled(tx))return null;
  return (await rows(tx,`SELECT id,title,(extract(epoch FROM created_at)*1000)::bigint::text AS "createdAt"
    FROM ua_cabinet.subjects ORDER BY created_at,id LIMIT 200`)).map(s=>({...s,createdAt:Number(s.createdAt)}));
}
// The name the Owner types: letters (any alphabet), digits, spaces, apostrophes and hyphens; 2–40 characters.
export function cleanSubjectTitle(value){
  const title=typeof value==='string'?value.trim().replace(/\s+/g,' '):'';
  if(title.length<2||title.length>40||!/^[\p{L}\p{N}][\p{L}\p{N} '‘’ʻʼ`-]*$/u.test(title))fail('VALIDATION_ERROR',422);
  return title;
}
// A stable internal id. Physics and mathematics keep the ids the data and both cabinets already use.
export function subjectIdFor(title){
  const key=title.toLowerCase();
  const known={fizika:'physics',matematika:'math'};
  if(known[key])return known[key];
  const slug=key.replace(/[‘’ʻʼ'`]/g,'').normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+/,'').slice(0,40).replace(/-+$/,'');
  return /^[a-z]/.test(slug)?slug:'s-'+createHash('sha256').update(key).digest('hex').slice(0,12);
}
const subjectFaults={SUBJECT_DUPLICATE:['SUBJECT_DUPLICATE',409],SUBJECT_INVALID:['VALIDATION_ERROR',422],ASSIGN_FORBIDDEN:['FORBIDDEN',403]};
export async function addSubject(tx,actor,input,receiptKey,payload){
  const title=cleanSubjectTitle(input.title),id=subjectIdFor(title);
  const prior=(await rows(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]))[0];
  if(prior){if(prior.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);return prior.response;}
  if(!await subjectsInstalled(tx))fail('SUBJECTS_UNAVAILABLE',503);
  try{await rows(tx,'SELECT ua_cabinet.owner_add_subject($1,$2,$3)',[actor.personId,id,title]);}
  catch(error){
    const fault=subjectFaults[String(error?.message??'').trim()];
    if(fault)fail(fault[0],fault[1]);
    throw error;
  }
  const response={id,title};
  await rows(tx,'INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response) VALUES($1,$2,$3,$4)',[actor.personId,receiptKey,payload,response]);
  await rows(tx,'INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms) VALUES($1,$2,$3,$4,$5,$6)',
    [receiptKey,actor.personId,'addSubject',actor.personId,0,tx.now]); // the history has no subject column; the target is the Owner
  return response;
}
