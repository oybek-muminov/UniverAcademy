// Owner commands on people (supabase/migrations/owner-staff): stop/reopen a student, release a teacher from a group,
// remove the teacher role, change a teacher's subject, name a group's supervisor (group-supervisor), change a platform setting. The database functions guard who and what; the server owns the
// running-test and open-assignment rules, and records the receipt and history under the Owner.
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const rows=async(tx,text,values=[])=>(await tx.client.query({text,values})).rows;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const needUuid=v=>{if(!uuid(v))fail('VALIDATION_ERROR',422);return v;};
// An assignment is open while its window has not closed and it was not cancelled.
export async function openAssignmentIn(tx,groupIds){
  if(!groupIds.length)return false;
  return (await rows(tx,`SELECT 1 FROM ua_private.assignments a WHERE a.group_id=ANY($1::uuid[])
    AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false) AND jsonb_typeof(a.record#>'{admission,closesAt}')='number'
    AND (a.record#>>'{admission,closesAt}')::numeric>$2 LIMIT 1`,[groupIds,tx.now])).length>0;
}
const faults={ASSIGN_FORBIDDEN:['FORBIDDEN',403],ASSIGN_SUBJECT_INVALID:['VALIDATION_ERROR',422],STAFF_INPUT:['VALIDATION_ERROR',422],
  STAFF_TARGET_NOT_STUDENT:['TARGET_NOT_STUDENT',409],STAFF_TARGET_NOT_TEACHER:['TARGET_NOT_TEACHER',409],
  STAFF_NOT_IN_GROUP:['TEACHER_NOT_IN_GROUP',409],STAFF_HAS_GROUPS:['TEACHER_HAS_GROUPS',409],
  SUPERVISOR_GROUP_NOT_FOUND:['NOT_FOUND',404],SUPERVISOR_SUBJECT:['SUBJECT_MISMATCH',409],SUPERVISOR_UNCHANGED:['SUPERVISOR_UNCHANGED',409],SETTING_INVALID:['VALIDATION_ERROR',422]};
async function guarded(tx,sql,values){
  try{await rows(tx,sql,values);}
  catch(error){
    const fault=faults[String(error?.message??'').trim()];
    if(fault)fail(fault[0],fault[1]);
    if(error?.code==='42883')fail('STAFF_COMMANDS_UNAVAILABLE',503);
    throw error;
  }
}
export const ownerStaffActions=new Set(['setStudentAccess','releaseTeacher','removeTeacher','changeTeacherSubject','setGroupSupervisor','setPlatformSetting']);
export async function ownerStaffCommand(tx,owner,action,input,receiptKey,payload){
  const prior=(await rows(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[owner.personId,receiptKey]))[0];
  if(prior){if(prior.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);return prior.response;}
  let response,target;
  if(action==='setStudentAccess'){
    target=needUuid(input.studentId);
    if(typeof input.enabled!=='boolean')fail('VALIDATION_ERROR',422);
    if(!input.enabled){
      // Never in the middle of a test.
      const running=await rows(tx,`SELECT 1 FROM ua_private.attempts t JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
        WHERE t.person_id=$1 AND t.body->>'status'='in_progress' AND (t.body->>'deadlineAt')::numeric>extract(epoch FROM clock_timestamp())*1000 LIMIT 1`,[target]);
      if(running.length)fail('ACTIVE_EXAM_OR_RECOVERY',409);
    }
    await guarded(tx,'SELECT ua_cabinet.owner_set_student_enabled($1,$2,$3)',[owner.personId,target,input.enabled]);
    response={id:target,enabled:input.enabled};
  }else if(action==='releaseTeacher'){
    const groupId=needUuid(input.groupId);
    const [r]=await rows(tx,'SELECT teacher_id,active_group_id FROM ua_cabinet.group_requests WHERE id=$1',[groupId]);
    if(!r?.active_group_id)fail('NOT_FOUND',404);
    target=r.teacher_id;
    if(await openAssignmentIn(tx,[groupId]))fail('GROUP_HAS_OPEN_TEST',409);
    await guarded(tx,'SELECT ua_cabinet.owner_release_teacher($1,$2,$3)',[owner.personId,target,groupId]);
    response={id:target,groupId};
  }else if(action==='removeTeacher'){
    target=needUuid(input.teacherId);
    const groups=(await rows(tx,'SELECT group_id FROM ua_private.staff_group_scope WHERE person_id=$1 AND revoked_at_ms IS NULL',[target])).map(g=>g.group_id);
    if(await openAssignmentIn(tx,groups))fail('TEACHER_HAS_OPEN_TEST',409);
    await guarded(tx,'SELECT ua_cabinet.owner_remove_teacher($1,$2)',[owner.personId,target]);
    response={id:target,role:'student',releasedGroups:groups.length};
  }else if(action==='setGroupSupervisor'){
    // A badge only (group-supervisor): no access changes, so no running-test rule applies.
    const groupId=needUuid(input.groupId);
    target=needUuid(input.teacherId);
    await guarded(tx,'SELECT ua_cabinet.owner_set_group_supervisor($1,$2,$3)',[owner.personId,groupId,target]);
    response={id:target,groupId};
  }else if(action==='setPlatformSetting'){
    // platform-settings: the channel switch or the default test minutes; the history names the Owner.
    const key={channelGate:'channel_gate',defaultTestMinutes:'default_test_minutes'}[input.key];
    if(!key||(key==='channel_gate'?typeof input.value!=='boolean':!(Number.isSafeInteger(input.value)&&input.value>=1&&input.value<=1440)))fail('VALIDATION_ERROR',422);
    try{await rows(tx,'SELECT ua_cabinet.owner_set_platform_setting($1,$2,$3::jsonb)',[owner.personId,key,JSON.stringify(input.value)]);}
    catch(error){
      if(error?.code==='42883')fail('SETTINGS_UNAVAILABLE',503);
      const fault=faults[String(error?.message??'').trim()];if(fault)fail(fault[0],fault[1]);
      throw error;
    }
    target=owner.personId;
    response={key:input.key,value:input.value};
  }else{
    target=needUuid(input.teacherId);
    const subjectId=input.subjectId;
    if(typeof subjectId!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(subjectId))fail('VALIDATION_ERROR',422);
    await guarded(tx,'SELECT ua_cabinet.owner_change_teacher_subject($1,$2,$3)',[owner.personId,target,subjectId]);
    response={id:target,subjectId};
  }
  await rows(tx,'INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response) VALUES($1,$2,$3,$4)',[owner.personId,receiptKey,payload,response]);
  await rows(tx,'INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms) VALUES($1,$2,$3,$4,$5,$6)',
    [receiptKey,owner.personId,action,target,0,tx.now]);
  return response;
}
