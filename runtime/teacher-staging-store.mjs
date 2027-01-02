import {matchingAttemptSchemaReady} from './teacher-matching-schema.mjs';
import { studentDirectoryPageSize } from './teacher-student-directory.mjs';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {parseTeacherTestTextAny} from './teacher-pilot-text-import.mjs';
import {cleanText,editableDraft,requireEditable} from './teacher-pilot-import.mjs';
import {query,need,needId,groupView,createDraft,saveDraft,publish,assign,preview,ownedTest,ownerTestView,requireOwnedTest,archivedFilter,runMixedDraftTransport,runMixedDraftImport,runMixedDraftAppend,runMixedDraftRemove} from './teacher-staging-content.mjs';
import {dashboard,expireVisible,displayName} from './teacher-staging-dashboard.mjs';
import {readOwnerGroups} from './owner-group-read.mjs';
import {addSubject,subjectCatalog,subjectsInstalled} from './owner-subjects.mjs';
import {checkRequiredChannel,openAssignmentIn,ownerStaffActions,ownerStaffCommand} from './owner-staff.mjs';
import {installed,ownerCreateReady,teachersOf,roleIn,subjectTeacher,supervisorOf,subjectIdsOf,registerCreator} from './group-teachers.mjs';
import {readOwnerSnapshot} from './owner-cabinet-read.mjs';
import {readPlatformSettings} from './platform-settings.mjs';
import {listOpenGroups} from './open-groups.mjs';
import {runFeedback} from './feedback.mjs';
import {earlyCloseInstalled,closeCompletedAssignment} from './assignment-early-close.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const actions={teacher:new Set(['dashboard','previewText','availableStudents','createGroup','addMember','removeMember','createInvite','sendInvite','importTest','readDraft','updateDraft','appendMatching','removeMatching','publishMatching','assignMatching','previewTest','publishTest','assignTest','deleteGroup','deleteTest','readMedia','putMedia','requestAccountDeletion','updateName','addEmail','setGroupJoinOpen','submitFeedback']),
 student:new Set(['dashboard','acceptInvite','openGroups','joinOpenGroup','startAttempt','saveAnswer','submitAttempt','resumeAttempt','reviewAttempt','attemptAnalysis','readMedia','submitFeedback']),admin:new Set(['dashboard','approveGroup']),owner:new Set(['dashboard','ownerGroups','ownerSnapshot','ownerQuestions','ownerTelegram','readMedia','findStudent','assignTeacher','addSubject',
  'assignTest','addMember','removeMember','moveMember','deleteGroup','deleteTest','approveGroup',
  'setStudentAccess','releaseTeacher','removeTeacher','changeTeacherSubject','setGroupSupervisor','clearGroupSupervisor',
  'attachGroupTeacher','detachGroupTeacher','createGroup','setPlatformSetting','checkRequiredChannel','addRequiredChannel','removeRequiredChannel','setGroupJoinOpen','listFeedback','reviewFeedback'])};
// Owner commands carried out through the group's or test's own teacher; the receipt and history name the Owner.
const ownerVia=new Set(['assignTest','addMember','removeMember','moveMember','deleteGroup','deleteTest','approveGroup']);
// A new test whose file gives no duration takes the Owner's default (platform-settings), else the importer's own 30 minutes.
async function withDefaultDuration(tx,file){
  if(!file||typeof file!=='object'||Array.isArray(file)||Object.hasOwn(file,'duration_seconds'))return file;
  const minutes=(await readPlatformSettings((text,values)=>query(tx,text,values)))?.defaultTestMinutes;
  return minutes?{...file,duration_seconds:minutes*60}:file;
}
// The teacher's own name follows the student registration rule: letters (any script), single inner spaces, hyphens, Uzbek apostrophes.
const NAME_APOSTROPHES="'‘’ʻʼ",NAME=new RegExp("^[\\p{L}\\p{M}]+(?:[ \\-"+NAME_APOSTROPHES+"]+[\\p{L}\\p{M}]+)*["+NAME_APOSTROPHES+"]?$","u");
function personName(value){
  if(typeof value!=='string'||/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\u2028\u2029]/u.test(value))fail('NAME_INVALID',422);
  const name=value.normalize('NFC').trim().replace(/\s+/gu,' '),length=Array.from(name).length;
  if(length<1||length>64||!NAME.test(name))fail('NAME_INVALID',422);
  return name;
}
async function updateName(tx,actor,input){
  if(Object.keys(input).sort().join(',')!=='first_name,last_name')fail('VALIDATION_ERROR',422);
  const first=personName(input.first_name),last=personName(input.last_name);
  try{await query(tx,'SELECT ua_cabinet.teacher_set_name($1,$2,$3)',[actor.personId,first,last]);}
  catch(error){
    if(error?.code==='42883')fail('NAME_UNAVAILABLE',503);
    const message=String(error?.message??'').trim();
    if(message==='NAME_INVALID')fail('NAME_INVALID',422);
    if(message==='NAME_FORBIDDEN')fail('FORBIDDEN',403);
    throw error;
  }
  return {id:actor.personId,first_name:first,last_name:last};
}
const attemptActions=new Set(['startAttempt','saveAnswer','submitAttempt','resumeAttempt']);
function canonical(v){return JSON.stringify(v,(_,x)=>x && typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);}
async function actorFor(tx,{personId,role},action){
  if(!Object.hasOwn(actions,role))fail('FORBIDDEN',403);
  needId(personId);
  if(role==='student'){
    const checkClose=action==='startAttempt'||(action==='submitAttempt'&&tx.earlyCloseEnabled===true);
    const feature=checkClose?",to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL AS installed":'';
    const p=(await query(tx,'SELECT enabled,roles,profile,univeracademy_id'+feature+' FROM ua_private.people_registration WHERE id=$1',[personId]))[0];
    if(checkClose&&typeof p?.installed==='boolean')tx.earlyCloseAvailable=p.installed;
    // One person, one role: a student acts only as a student.
    if(!p?.enabled||p.roles.length!==1||p.roles[0]!==role)fail('FORBIDDEN',403);
    if(!p.profile.registration_complete)fail('PROFILE_INCOMPLETE',409);
    return {personId,role,roles:p.roles,enabled:true,profile:p.profile,cabinetId:p.univeracademy_id};
  }
  if(role==='owner'){
    const [profile]=await query(tx,`SELECT p.profile->>'first_name' AS first_name,p.profile->>'last_name' AS last_name
      FROM ua_private.people_registration p JOIN ua_private.staff_access a ON a.person_id=p.id
      WHERE p.id=$1 AND p.enabled AND p.roles=ARRAY['owner']::text[] AND a.approved FOR SHARE OF a`,[personId]);
    if(!profile)fail('FORBIDDEN',403);
    return {personId,role,profile};
  }
  // The current request still locks each live authorization row, including subject and group grants.
  const s=(await query(tx,`WITH staff AS MATERIALIZED (
      SELECT p.id,p.roles,p.profile,p.univeracademy_id,a.all_groups,a.all_subjects
      FROM ua_private.people_registration p JOIN ua_private.staff_access a ON a.person_id=p.id
      WHERE p.id=$1 AND p.enabled AND p.roles=ARRAY[$2]::text[] AND a.approved AND ($2<>'admin' OR a.manage_roster)
      FOR SHARE OF a
    )
    SELECT s.roles,s.profile,s.univeracademy_id,s.all_groups,s.all_subjects,
      EXISTS(SELECT 1 FROM ua_private.staff_audit WHERE actor_id=s.id AND action='requestAccountDeletion') AS deletion_requested,
      ARRAY(SELECT subject_id FROM ua_private.teacher_subject_approvals WHERE person_id=s.id AND approved AND revoked_at_ms IS NULL ORDER BY subject_id FOR SHARE) AS approved_subjects,
      ARRAY(SELECT group_id FROM ua_private.staff_group_scope WHERE person_id=s.id AND revoked_at_ms IS NULL ORDER BY group_id FOR SHARE) AS group_ids,
      ARRAY(SELECT subject_id FROM ua_private.staff_subject_scope WHERE person_id=s.id AND revoked_at_ms IS NULL ORDER BY subject_id FOR SHARE) AS subject_ids
    FROM staff s`,[personId,role]))[0];
  if(!s)fail('FORBIDDEN',403);
  const actor={personId,role,roles:s.roles,enabled:true,approved:true,profile:s.profile,cabinetId:s.univeracademy_id,deletionRequested:s.deletion_requested,
    approvedSubjectIds:s.approved_subjects,scope:{all_groups:s.all_groups,all_subjects:s.all_subjects,group_ids:s.group_ids,subject_ids:s.subject_ids}};
  if(role==='teacher'&&!actor.approvedSubjectIds.length)fail('FORBIDDEN',403);
  return actor;
}
function subjectFor(actor,id){
  if(id===undefined && actor.approvedSubjectIds.length!==1)fail('SUBJECT_REQUIRED',422);
  const subject=id??actor.approvedSubjectIds[0];
  if(!actor.approvedSubjectIds.includes(subject))fail('FORBIDDEN',403);return subject;
}
// A request and its canonical group share one ID. Only legacy rows can remain pending
// across transactions. Never recreate a scope or change the status of an existing group.
async function activatePending(tx,teacherId,subjectIds,activatedBy,groupId=null){
  const rows=await query(tx,`WITH pending AS MATERIALIZED (
      SELECT id,teacher_id,subject_id FROM ua_cabinet.group_requests
      WHERE teacher_id=$1 AND subject_id=ANY($2::text[]) AND active_group_id IS NULL
        AND ($3::uuid IS NULL OR id=$3) ORDER BY id FOR UPDATE
    ), created AS (
      INSERT INTO ua_private.groups(id,revision,status) SELECT id,1,'active' FROM pending RETURNING id
    ), scoped AS (
      INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms)
      SELECT p.teacher_id,c.id,NULL FROM created c JOIN pending p ON p.id=c.id RETURNING group_id
    )
    UPDATE ua_cabinet.group_requests r SET active_group_id=r.id,approved_by=$4
    FROM scoped s WHERE r.id=s.group_id RETURNING r.*,'active' AS status`,
    [teacherId,subjectIds,groupId,activatedBy]);
  // A pending request has no group_teachers row yet: the first activation writes the creator in their
  // own subject and makes them the first supervisor, exactly as a fresh group would.
  for(const row of rows)await registerCreator(tx,row.id,row.teacher_id,row.subject_id);
  return rows;
}
async function group(tx,id,actor,{requireActive=true,recoverPending=false}={}){
  const g=need(await query(tx,'SELECT * FROM ua_cabinet.group_requests WHERE id=$1 FOR UPDATE',[needId(id)]));
  const multi=await installed(tx);
  if(actor.role==='teacher'&&!multi&&(g.teacher_id!==actor.personId||!actor.approvedSubjectIds.includes(g.subject_id)))fail('NOT_FOUND',404);
  if(actor.role==='admin'){
    if(!actor.scope.all_groups&&!((g.active_group_id?await subjectIdsOf(tx,g.id):[g.subject_id]).some(s=>actor.scope.subject_ids.includes(s))))fail('NOT_FOUND',404);
  }
  if(!g.active_group_id){
    if(recoverPending&&actor.role==='teacher'){
      if(multi&&g.teacher_id!==actor.personId)fail('NOT_FOUND',404);
      const activated=need(await activatePending(tx,actor.personId,[g.subject_id],actor.personId,g.id));
      actor.scope.group_ids.push(g.id);
      return activated;
    }
    if(requireActive)fail('GROUP_PENDING',409);
    return {...g,status:'pending'};
  }
  if(actor.role==='teacher'){
    if(multi){
      // The three-part rule is the only way in: row, open scope, approved subject.
      const role=await roleIn(tx,g.id,actor.personId);
      if(!role)fail('NOT_FOUND',404);
      const {status}=need(await query(tx,'SELECT status FROM ua_private.groups WHERE id=$1 FOR UPDATE',[g.id]));
      if(requireActive&&status!=='active')fail('GROUP_ARCHIVED',409);
      return {...g,status,teachersForView:await teachersOf(tx,g.id),actorSubjectId:role.subjectId,actorIsSupervisor:role.supervisor};
    }
    if(!actor.scope.group_ids.includes(g.id)){
      // An older client may have activated the same request while the owner was signing in.
      need(await query(tx,`SELECT 1 FROM ua_private.staff_group_scope
        WHERE person_id=$1 AND group_id=$2 AND revoked_at_ms IS NULL FOR SHARE`,[actor.personId,g.id]));
      actor.scope.group_ids.push(g.id);
    }
  }
  const {status}=need(await query(tx,'SELECT status FROM ua_private.groups WHERE id=$1 FOR UPDATE',[g.id]));
  if(requireActive&&status!=='active')fail('GROUP_ARCHIVED',409);
  if(multi&&actor.role==='owner')
    return {...g,status,teachersForView:await teachersOf(tx,g.id),actorSubjectId:null,actorIsSupervisor:false};
  return {...g,status};
}
const registeredStudent="p.enabled AND p.roles=ARRAY['student']::text[] AND p.profile->'registration_complete'='true'::jsonb";
async function availableStudents(tx,actor,{groupId,after}){
  const g=await group(tx,groupId,actor);
  if(actor.role==='teacher')await requireSupervisor(tx,g,actor);
  if(after!=null&&(typeof after!=='string'||!/^[0-9]{10}$/.test(after)))fail('VALIDATION_ERROR',422);
  const rows=await query(tx,`SELECT concat_ws(' ',nullif(p.profile->>'first_name',''),nullif(p.profile->>'last_name','')) AS name,
      p.univeracademy_id
    FROM ua_private.people_registration p JOIN ua_private.memberships m ON m.person_id=p.id
    WHERE p.univeracademy_id>$1 AND ${registeredStudent} AND p.profile->>'active_group_id' IS NULL
      AND NOT m.active AND m.affinity_group_id IS NULL
    ORDER BY p.univeracademy_id LIMIT $2`,[after??'',studentDirectoryPageSize+1]);
  const students=rows.slice(0,studentDirectoryPageSize);
  return {students,nextCursor:rows.length>students.length?students.at(-1).univeracademy_id:null};
}
async function byCabinet(tx,id){
  if(typeof id!=='string'||!/^\d{10}$/.test(id))fail('VALIDATION_ERROR',422);
  return (await query(tx,`SELECT p.id,p.telegram_id FROM ua_private.people_registration p WHERE p.univeracademy_id=$1 AND ${registeredStudent}`,[id]))[0];
}
// A student who joins later gets access to the group's tests that are still open (same rule as openAssignmentIn).
// The epoch is the one just written, so the start-attempt checks (rostered + matching epoch) pass; closed tests stay closed.
async function grantOpenAssignments(tx,personId,groupId){
  const closureInstalled=await earlyCloseInstalled(tx);
  const cutoff=closureInstalled?'GREATEST($3::numeric,floor(extract(epoch FROM clock_timestamp())*1000))':'$3';
  const markerExclusion=closureInstalled?'AND NOT EXISTS(SELECT 1 FROM ua_cabinet.assignment_early_closures c WHERE c.assignment_id=a.id)':'';
  return (await query(tx,`INSERT INTO ua_private.grants(person_id,assignment_id,rostered,grant_epoch)
    SELECT m.person_id,a.id,true,m.epoch FROM ua_private.assignments a JOIN ua_private.memberships m ON m.person_id=$1
    WHERE a.group_id=$2 AND m.active AND m.affinity_group_id=$2 AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false)
      AND jsonb_typeof(a.record#>'{admission,closesAt}')='number' AND (a.record#>>'{admission,closesAt}')::numeric>${cutoff}
      ${markerExclusion}
    ON CONFLICT DO NOTHING RETURNING 1`,[personId,groupId,tx.now])).length;
}
async function enroll(tx,g,studentId){
  let rows;
  try {
    rows=await query(tx,`SELECT m.*,p.profile->>'active_group_id' AS profile_group FROM ua_private.memberships m JOIN ua_private.people p ON p.id=m.person_id
      WHERE m.person_id=$1 AND ${registeredStudent} FOR UPDATE OF m,p NOWAIT`,[studentId]);
  }catch(error){
    if(error.code==='55P03')fail('MEMBERSHIP_BUSY',409);
    throw error;
  }
  const m=need(rows);
  if(m.active&&m.affinity_group_id===g.id)return groupView(g);
  if(m.active||m.affinity_group_id!==null||m.profile_group!==null)fail('GROUP_MEMBERSHIP_CONFLICT',409);
  // Group row is already exclusively locked, and the old roster is still intact.
  if(tx.earlyCloseEnabled===true&&await earlyCloseInstalled(tx)){
    const candidates=await query(tx,`SELECT a.id FROM ua_private.assignments a WHERE a.group_id=$1
      AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false)
      AND jsonb_typeof(a.record#>'{admission,opensAt}')='number' AND jsonb_typeof(a.record#>'{admission,closesAt}')='number'
      AND (a.record#>>'{admission,opensAt}')::numeric<=floor(extract(epoch FROM clock_timestamp())*1000)
      AND (a.record#>>'{admission,closesAt}')::numeric>floor(extract(epoch FROM clock_timestamp())*1000)
      AND NOT EXISTS(SELECT 1 FROM ua_cabinet.assignment_early_closures c WHERE c.assignment_id=a.id) ORDER BY a.id`,[g.id]);
    for(const a of candidates)await closeCompletedAssignment(tx,g.id,a.id);
  }
  need(await query(tx,'UPDATE ua_private.memberships SET active=true,affinity_group_id=$2,revision=revision+1,epoch=epoch+1 WHERE person_id=$1 AND revision=$3 AND NOT active AND affinity_group_id IS NULL RETURNING person_id',[studentId,g.id,m.revision]));
  await query(tx,"UPDATE ua_private.people SET profile=jsonb_set(profile,'{active_group_id}',to_jsonb($2::text)) WHERE id=$1",[studentId,g.id]);
  await query(tx,'UPDATE ua_private.groups SET revision=revision+1 WHERE id=$1',[g.id]);
  return {...groupView(g),openTestsGranted:await grantOpenAssignments(tx,studentId,g.id)};
}
// Removing a student mirrors the roster-removal rule: never while a test is running, and the old
// access to unstarted tests stops at once because the membership epoch moves on. The student returns
// to the "no group" list, so the same or another teacher can add them again.
async function unenroll(tx,g,cabinetId){
  const student=await byCabinet(tx,cabinetId);if(!student)fail('NOT_FOUND',404);
  let rows;
  try {
    rows=await query(tx,`SELECT m.*,p.profile->>'active_group_id' AS profile_group FROM ua_private.memberships m JOIN ua_private.people p ON p.id=m.person_id
      WHERE m.person_id=$1 AND ${registeredStudent} FOR UPDATE OF m,p NOWAIT`,[student.id]);
  }catch(error){
    if(error.code==='55P03')fail('MEMBERSHIP_BUSY',409);
    throw error;
  }
  const m=need(rows);
  if(!m.active||m.affinity_group_id!==g.id||m.profile_group!==g.id)fail('NOT_FOUND',404);
  // Finish tests whose time has already run out, then refuse if one is still open.
  await expireVisible(tx,student.id,[],false);
  const running=await query(tx,`SELECT 1 FROM ua_private.attempts t JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
    WHERE t.person_id=$1 AND t.body->>'status'='in_progress' AND (t.body->>'deadlineAt')::numeric>extract(epoch FROM clock_timestamp())*1000 LIMIT 1`,[student.id]);
  if(running.length)fail('ACTIVE_EXAM_OR_RECOVERY',409);
  need(await query(tx,`UPDATE ua_private.memberships SET active=false,affinity_group_id=NULL,revision=revision+1,epoch=epoch+1
    WHERE person_id=$1 AND revision=$2 AND active AND affinity_group_id=$3 RETURNING person_id`,[student.id,m.revision,g.id]));
  await query(tx,"UPDATE ua_private.people SET profile=jsonb_set(profile,'{active_group_id}','null'::jsonb) WHERE id=$1",[student.id]);
  await query(tx,'UPDATE ua_private.groups SET revision=revision+1 WHERE id=$1',[g.id]);
  return groupView(g);
}
// Deleting a group: a group nobody has started a test in disappears completely. A group whose
// students already started a test is archived, so every result stays visible to the teacher.
// Either way the students are released first, and never while one of them is in the middle of a test.
async function retireGroup(tx,g){
  await expireVisible(tx,null,[g.id],true);
  const running=await query(tx,`SELECT 1 FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
    JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
    WHERE a.group_id=$1 AND t.body->>'status'='in_progress' AND (t.body->>'deadlineAt')::numeric>extract(epoch FROM clock_timestamp())*1000 LIMIT 1`,[g.id]);
  if(running.length)fail('ACTIVE_EXAM_OR_RECOVERY',409);
  let members;
  try {
    members=await query(tx,`SELECT m.person_id FROM ua_private.memberships m JOIN ua_private.people p ON p.id=m.person_id
      WHERE m.affinity_group_id=$1 ORDER BY m.person_id FOR UPDATE OF m,p NOWAIT`,[g.id]);
  }catch(error){
    if(error.code==='55P03')fail('MEMBERSHIP_BUSY',409);
    throw error;
  }
  const ids=members.map(m=>m.person_id);
  if(ids.length){
    await query(tx,`UPDATE ua_private.memberships SET active=false,affinity_group_id=NULL,revision=revision+1,epoch=epoch+1
      WHERE person_id=ANY($1::uuid[]) AND affinity_group_id=$2`,[ids,g.id]);
    await query(tx,"UPDATE ua_private.people SET profile=jsonb_set(profile,'{active_group_id}','null'::jsonb) WHERE id=ANY($1::uuid[])",[ids]);
  }
  await query(tx,'DELETE FROM ua_cabinet.invites WHERE group_id=$1',[g.id]);
  // Only a test that a student actually started keeps the group (archived). Assignments nobody started go with it.
  const used=(await query(tx,`SELECT count(*)::int n FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
    WHERE a.group_id=$1`,[g.id]))[0].n;
  if(!used){
    await query(tx,`WITH media AS (DELETE FROM ua_cabinet.assignment_media WHERE assignment_id IN (SELECT id FROM ua_private.assignments WHERE group_id=$1) RETURNING 1),
      grants AS (DELETE FROM ua_private.grants WHERE assignment_id IN (SELECT id FROM ua_private.assignments WHERE group_id=$1) RETURNING 1)
      DELETE FROM ua_private.assignments WHERE group_id=$1`,[g.id]);
    // One statement: the foreign keys are checked once the request, scope and group are all gone.
    need(await query(tx,`WITH request AS (DELETE FROM ua_cabinet.group_requests WHERE id=$1 AND active_group_id=$1 RETURNING id),
      scope AS (DELETE FROM ua_private.staff_group_scope WHERE group_id=$1 RETURNING group_id)
      DELETE FROM ua_private.groups WHERE id=$1 RETURNING id`,[g.id]));
    return {...groupView({...g,status:'deleted'}),outcome:'deleted'};
  }
  await query(tx,"UPDATE ua_private.groups SET status='archived',revision=revision+1 WHERE id=$1",[g.id]);
  return {...groupView({...g,status:'archived'}),outcome:'archived'};
}
// Deleting a test: never given to a group → gone for good. Already given to a group → archived, so students'
// results and the finished assignments stay intact; the teacher just stops seeing and editing it.
async function lockRetireTest(tx,actor,id){
  const [row]=await query(tx,`SELECT v.demo_id FROM ua_private.test_versions v JOIN ua_cabinet.test_owners t ON t.version_id=v.id
    JOIN ua_private.demos d ON d.id=v.demo_id WHERE v.id=$1 AND t.teacher_id=$2 AND d.subject_id=ANY($3::text[]) FOR UPDATE OF v`,
    [needId(id),actor.personId,actor.approvedSubjectIds]);
  // Mixed (typed) tests follow the same rule as ordinary ones (owner decision 2026-12-17): never given to a group →
  // deleted with their rows; given to a group → archived, so attempts and results stay.
  return row??null;
}
async function retireTest(tx,actor,id,row){
  if(!row)fail('NOT_FOUND',404);
  const used=(await query(tx,'SELECT count(*)::int n FROM ua_private.assignments WHERE version_id=$1',[id]))[0].n;
  if(used){
    if(!await archivedFilter(tx,'v'))fail('SERVICE_UNAVAILABLE',503);
    await query(tx,'INSERT INTO ua_cabinet.test_archive(version_id,archived_by) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,actor.personId]);
    return {id,outcome:'archived'};
  }
  const siblings=(await query(tx,'SELECT count(*)::int n FROM ua_private.test_versions WHERE demo_id=$1 AND id<>$2',[row.demo_id,id]))[0].n;
  // One statement again, so the questions, ownership, version and (when alone) its title row go together.
  need(await query(tx,`WITH questions AS (DELETE FROM ua_private.draft_questions WHERE version_id=$1 RETURNING id),
    owner AS (DELETE FROM ua_cabinet.test_owners WHERE version_id=$1 RETURNING version_id),
    version AS (DELETE FROM ua_private.test_versions WHERE id=$1 RETURNING id)
    ${siblings?'SELECT id FROM version':'DELETE FROM ua_private.demos WHERE id=$2 RETURNING id'}`,siblings?[id]:[id,row.demo_id]));
  return {id,outcome:'deleted'};
}
async function invite(tx,actor,g,recipient,send){
  let tg=null;
  if(send){
    if(!recipient?.telegram_id)fail('CHAT_UNAVAILABLE',409);
    tg=recipient.telegram_id;
    if(!(await query(tx,'SELECT telegram_id FROM ua_cabinet.private_starts WHERE telegram_id=$1',[tg])).length)fail('CHAT_UNAVAILABLE',409);
  }
  const token='grp_'+randomBytes(24).toString('base64url'),digest=hash(token);
  const row=need(await query(tx,`INSERT INTO ua_cabinet.invites(digest,group_id,recipient_id,expires_at,created_by)
    VALUES($1,$2,$3,clock_timestamp()+interval '24 hours',$4) RETURNING expires_at`,[digest,g.id,recipient?.id??null,actor.personId]));
  if(send)await query(tx,`INSERT INTO ua_cabinet.invite_delivery(id,invite_digest,telegram_id,token) VALUES($1,$2,$3,$4)`,[randomUUID(),digest,tg,token]);
  return {groupId:g.id,token,expiresAt:row.expires_at.toISOString(),...(send?{delivery:'queued'}:{})};
}
async function accept(tx,actor,{token},key){
  if(typeof token!=='string'||!/^grp_[A-Za-z0-9_-]{32}$/.test(token))fail('INVALID_INVITE',404);
  const digest=hash(token);
  const i=(await query(tx,'SELECT *,expires_at<=clock_timestamp() expired FROM ua_cabinet.invites WHERE digest=$1',[digest]))[0];
  if(!i||i.recipient_id&&i.recipient_id!==actor.personId)fail('INVALID_INVITE',404);
  if(i.recipient_id && !(await query(tx,`SELECT 1 FROM ua_cabinet.invite_delivery d JOIN ua_private.people p
    ON p.telegram_id=d.telegram_id AND p.id=$2 AND p.enabled WHERE d.invite_digest=$1`,[digest,actor.personId])).length)
    fail('INVALID_INVITE',404);
  const teacher=await actorFor(tx,{personId:i.created_by,role:'teacher'}),g=await group(tx,i.group_id,teacher);
  // The inviter must still be the group's supervisor: a released or ordinary teacher's old link is dead.
  await requireSupervisor(tx,g,teacher);
  if(!(await query(tx,'SELECT 1 FROM ua_cabinet.invites WHERE digest=$1 AND expires_at>clock_timestamp()',[digest])).length)fail('INVITE_EXPIRED',410);
  const prior=(await query(tx,'SELECT invite_digest FROM ua_cabinet.redemptions WHERE student_id=$1 AND command_key=$2',[actor.personId,key]))[0];
  if(prior && prior.invite_digest!==digest)fail('IDEMPOTENCY_CONFLICT',409);
  const {openTestsGranted,...out}=await enroll(tx,g,actor.personId);
  await query(tx,'INSERT INTO ua_cabinet.redemptions(invite_digest,student_id,command_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[digest,actor.personId,key]);
  // The student now has a group: every bot invitation message still in their chat is due for removal at once.
  if((await query(tx,"SELECT to_regclass('ua_cabinet.invite_messages') IS NOT NULL AS ok"))[0].ok)
    await query(tx,`UPDATE ua_cabinet.invite_messages m SET delete_after=clock_timestamp()
      FROM ua_cabinet.invite_delivery d JOIN ua_private.people p ON p.telegram_id=d.telegram_id AND p.id=$1
      WHERE m.delivery_id=d.id AND m.state IN ('sent','delete_retry') AND m.delete_after>clock_timestamp()`,[actor.personId]);
  return out;
}
async function media(tx,actor,action,input){
  const id=needId(input.id);
  if(action==='putMedia'){
    if(input.contentType!=='image/png'||!(input.bytes instanceof Uint8Array)||!input.bytes.length||input.bytes.length>8388608)fail('VALIDATION_ERROR',422);
    await query(tx,'INSERT INTO ua_cabinet.media(id,teacher_id,png) VALUES($1,$2,$3)',[id,actor.personId,Buffer.from(input.bytes)]);
    return {id,contentType:'image/png'};
  }
  // The Owner reads any stored test image; it only ever reaches the Owner's own page.
  const rows=actor.role==='owner'?await query(tx,'SELECT png FROM ua_cabinet.media WHERE id=$1',[id]):
    actor.role==='teacher'?await query(tx,'SELECT png FROM ua_cabinet.media WHERE id=$1 AND teacher_id=$2',[id,actor.personId]):
    await query(tx,`SELECT f.png FROM ua_cabinet.media f WHERE f.id=$1 AND EXISTS(
      SELECT 1 FROM ua_cabinet.assignment_media x JOIN ua_private.attempts t ON t.assignment_id=x.assignment_id
      JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
      JOIN ua_private.assignments a ON a.id=t.assignment_id JOIN ua_private.memberships m ON m.person_id=t.person_id AND m.affinity_group_id=a.group_id
      JOIN ua_private.groups g ON g.id=a.group_id AND g.status='active'
      JOIN ua_private.grants gr ON gr.assignment_id=a.id AND gr.person_id=t.person_id
      WHERE x.asset_id=f.id AND t.person_id=$2 AND m.active AND gr.rostered AND gr.grant_epoch=m.epoch
        AND NOT (a.record->>'cancelled')::boolean AND (
          (t.body->>'status'='in_progress' AND (t.body->>'deadlineAt')::numeric>extract(epoch FROM clock_timestamp())*1000)
          -- Tahlil: a finished attempt sees its own test pictures once the group window has closed.
          OR (t.body->>'status' IN ('submitted','expired') AND (a.record#>>'{admission,closesAt}')::numeric<=extract(epoch FROM clock_timestamp())*1000))
        FOR SHARE OF t,a,m,gr,g)`,[id,actor.personId]);
  return {bytes:need(rows).png,contentType:'image/png'};
}
async function authorizeResource(tx,actor,action,input,{supervisor=true}={}){
  if(action==='setGroupJoinOpen'){
    const hasDescription=Object.hasOwn(input,'description');
    if(Object.keys(input).sort().join(',')!==(hasDescription?'description,groupId,open':'groupId,open')||typeof input.open!=='boolean')fail('VALIDATION_ERROR',422);
    if(hasDescription&&(typeof input.description!=='string'||input.description.trim().length>500||input.description.includes('\0')||!input.description.isWellFormed()))fail('VALIDATION_ERROR',422);
    const g=await group(tx,input.groupId,actor);
    if(actor.role==='teacher')await requireSupervisor(tx,g,actor);
    if(hasDescription&&!tx.openGroupDescriptionReady)fail('VALIDATION_ERROR',422);
    return g;
  }
  if(['approveGroup','addMember','removeMember','deleteGroup','createInvite','sendInvite','assignTest'].includes(action)){
    const g=await group(tx,input.groupId,actor,{requireActive:!['approveGroup','removeMember','deleteGroup'].includes(action),recoverPending:actor.role==='teacher'});
    // Roster and invitations belong to the group's supervisor; a subject teacher still assigns tests.
    if(supervisor&&actor.role==='teacher'&&['addMember','removeMember','createInvite','sendInvite'].includes(action))
      await requireSupervisor(tx,g,actor);
    // Deleting is the supervisor's act, and only while no other teacher still teaches the group.
    if(action==='deleteGroup'&&actor.role==='teacher'&&await installed(tx)){
      if((await teachersOf(tx,g.id)).length>1)fail('GROUP_HAS_OTHER_TEACHERS',409);
      await requireSupervisor(tx,g,actor);
    }
    return g;
  }
  if(action==='updateDraft'){
    if(Object.keys(input).some(k=>!['testId','expectedRevision','draft'].includes(k)))fail('VALIDATION_ERROR',422);
    const loaded=await ownedTest(tx,actor,input.testId,true,{rejectTyped:true});
    requireEditable(loaded.t);
    return loaded;
  }
  if(action==='publishTest')await requireOwnedTest(tx,actor,input.testId,{ordinaryOnly:true,rejectTypedDraft:true});
  return null;
}
async function effect(tx,actor,action,input,subjectId,g){
  switch(action){
    case 'createGroup':{
      const id=randomUUID(),multi=await installed(tx);
      // A teacher opens a group without choosing a subject: their one approved subject is the history.
      const chosen=multi?subjectFor(actor,undefined):subjectFor(actor,input.subjectId);
      await query(tx,'INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name) VALUES($1,$2,$3,$4)',
        [id,actor.personId,chosen,cleanText(input.name,100)]);
      return groupView(await decorate(tx,need(await activatePending(tx,actor.personId,[chosen],actor.personId,id)),actor));
    }
    case 'approveGroup':{
      if(g.active_group_id)return groupView(await decorate(tx,g,actor));
      const owner=await actorFor(tx,{role:'teacher',personId:g.teacher_id});
      subjectFor(owner,g.subject_id);
      return groupView(await decorate(tx,need(await activatePending(tx,g.teacher_id,[g.subject_id],actor.personId,g.id)),actor));
    }
    case 'setGroupJoinOpen':{
      if(tx.openGroupDescriptionReady){
        const description=Object.hasOwn(input,'description')?input.description.trim():g.self_join_description;
        if(g.self_join_open!==input.open||g.self_join_description!==description)await query(tx,'UPDATE ua_cabinet.group_requests SET self_join_open=$2,self_join_description=$3 WHERE id=$1',[g.id,input.open,description]);
        return {id:g.id,open:input.open,description};
      }
      if(g.self_join_open!==input.open)await query(tx,'UPDATE ua_cabinet.group_requests SET self_join_open=$2 WHERE id=$1',[g.id,input.open]);
      return {id:g.id,open:input.open};
    }
    case 'addMember':{
      const student=await byCabinet(tx,input.univeracademy_id);if(!student)fail('NOT_FOUND',404);
      return enroll(tx,g,student.id);
    }
    case 'removeMember':return unenroll(tx,g,input.univeracademy_id);
    case 'deleteGroup':return retireGroup(tx,g);
    case 'deleteTest':return retireTest(tx,actor,input.testId,g);
    case 'requestAccountDeletion':{
      return {id:actor.personId,requested:true,repeated:actor.deletionRequested};
    }
    case 'updateName':return updateName(tx,actor,input);
    case 'createInvite':return invite(tx,actor,g,null,false);
    case 'sendInvite':return invite(tx,actor,g,await byCabinet(tx,input.univeracademy_id),true);
    case 'importTest':{const {subjectId:_,...file}=input;return createDraft(tx,actor,await withDefaultDuration(tx,file),subjectId);}
    case 'updateDraft':return saveDraft(tx,actor,g,input);
    case 'publishTest':return publish(tx,actor,input.testId);
    case 'assignTest':return assign(tx,actor,g,input.testId,input.startsAt,actor,input.endsAt);
    default:fail('FORBIDDEN',403);
  }
}
// The Owner's two commands. Looking up a student only reads. Making a Teacher is decided by one guarded database
// function that re-checks the Owner, the student and the subject; the server role has no other write path to roles.
const assignFaults={ASSIGN_FORBIDDEN:['FORBIDDEN',403],ASSIGN_SUBJECT_INVALID:['VALIDATION_ERROR',422],ASSIGN_TARGET_NOT_FOUND:['NOT_FOUND',404],
  ASSIGN_TARGET_NOT_STUDENT:['TARGET_NOT_STUDENT',409],ASSIGN_TARGET_INCOMPLETE:['TARGET_INCOMPLETE',409],ASSIGN_TARGET_IN_GROUP:['TARGET_IN_GROUP',409]};
const ownerSubject=input=>{const s=input.subjectId??'physics';if(typeof s!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(s))fail('VALIDATION_ERROR',422);return s;};
const cabinetNumber=input=>{if(typeof input.univeracademy_id!=='string'||!/^\d{10}$/.test(input.univeracademy_id))fail('VALIDATION_ERROR',422);return input.univeracademy_id;};
async function targetByCabinet(tx,id){
  return (await query(tx,`SELECT p.id,p.enabled,p.roles,p.profile,EXISTS(SELECT 1 FROM ua_private.memberships m WHERE m.person_id=p.id AND m.active) AS grouped
    FROM ua_private.people_registration p WHERE p.univeracademy_id=$1`,[id]))[0];
}
async function findStudent(tx,input){
  const id=cabinetNumber(input),t=await targetByCabinet(tx,id);
  if(!t||!t.enabled)return {found:false};
  const student=t.roles.length===1&&t.roles[0]==='student';
  const reason=!student?'not_student':!t.profile.registration_complete?'incomplete':t.grouped?'in_group':null;
  return {found:true,univeracademy_id:id,name:displayName(t.profile),role:t.roles[0]??null,eligible:reason===null,reason};
}
async function assignTeacher(tx,actor,input,receiptKey,payload){
  const id=cabinetNumber(input),subjectId=ownerSubject(input);
  const prior=(await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]))[0];
  if(prior){if(prior.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);return prior.response;}
  const target=await targetByCabinet(tx,id);
  if(!target||!target.enabled)fail('NOT_FOUND',404);
  // Physics keeps its original path; any other listed subject needs the owner-subjects migration.
  // Once the subject list exists, every appointment (physics too) needs its subject on the list.
  const listed=await subjectsInstalled(tx);
  if(subjectId!=='physics'&&!listed)fail('VALIDATION_ERROR',422);
  if(listed&&!(await query(tx,'SELECT 1 FROM ua_cabinet.subjects WHERE id=$1',[subjectId])).length)fail('VALIDATION_ERROR',422);
  const fn=subjectId==='physics'?'owner_assign_teacher':'owner_assign_teacher_subject';
  try{await query(tx,`SELECT ua_cabinet.${fn}($1,$2,$3)`,[actor.personId,target.id,subjectId]);}
  catch(error){
    const fault=assignFaults[String(error?.message??'').trim()];
    if(fault)fail(fault[0],fault[1]);
    if(error?.code==='42883')fail('TEACHER_APPOINTMENT_UNAVAILABLE',503);
    throw error;
  }
  const response={id:target.id,univeracademy_id:id,name:displayName(target.profile),subjectId};
  await query(tx,'INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response) VALUES($1,$2,$3,$4)',[actor.personId,receiptKey,payload,response]);
  await query(tx,'INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms) VALUES($1,$2,$3,$4,$5,$6)',
    [receiptKey,actor.personId,'assignTeacher',target.id,0,tx.now]);
  return response;
}
async function teacherOf(tx,sql,id){
  const {teacher_id}=need(await query(tx,sql,[needId(id)]));
  if(teacher_id===null)fail('GROUP_WITHOUT_TEACHER',409);
  try{return await actorFor(tx,{personId:teacher_id,role:'teacher'});}catch{fail('TEACHER_UNAVAILABLE',409);}
}
// Mark a group answer with the list of subject teachers and the asking teacher's own role.
async function decorate(tx,g,actor){
  if(!await installed(tx))return g;
  const role=actor.role==='teacher'?await roleIn(tx,g.id,actor.personId):null;
  return {...g,teachersForView:await teachersOf(tx,g.id),actorSubjectId:role?.subjectId??null,actorIsSupervisor:role?.supervisor??false};
}
// A group's teacher acts for the Owner only while still holding the group (not released from it).
async function groupTeacher(tx,id,{inGroup=true}={}){
  const teacher=await teacherOf(tx,'SELECT teacher_id FROM ua_cabinet.group_requests WHERE id=$1',id);
  if(inGroup&&!(await query(tx,'SELECT 1 FROM ua_private.staff_group_scope WHERE person_id=$1 AND group_id=$2 AND revoked_at_ms IS NULL',[teacher.personId,id])).length)
    fail('GROUP_WITHOUT_TEACHER',409);
  return teacher;
}
async function teacherForId(tx,personId){
  try{return await actorFor(tx,{personId,role:'teacher'});}catch{fail('TEACHER_UNAVAILABLE',409);}
}
// The group's teacher in one subject (the three-part rule), or a clear refusal.
async function subjectTeacherOrFail(tx,groupId,subjectId){
  if(!await installed(tx))return groupTeacher(tx,groupId);
  const teacherId=await subjectTeacher(tx,groupId,subjectId);
  if(!teacherId)fail('GROUP_WITHOUT_TEACHER',409);
  return teacherForId(tx,teacherId);
}
// Roster actions: the supervisor, or the Owner on a group that has teachers but no supervisor.
async function membersActorOrFail(tx,groupId,{owner=false,actor=null}={}){
  if(!await installed(tx))return groupTeacher(tx,groupId);
  const teachers=await teachersOf(tx,groupId);
  if(!teachers.length)fail('GROUP_WITHOUT_TEACHER',409);
  const supervisor=await supervisorOf(tx,groupId);
  if(!supervisor){
    if(!owner)fail('GROUP_WITHOUT_SUPERVISOR',409);
    const pick=teachers.find(t=>t.active)??teachers[0];
    return teacherForId(tx,pick.teacherId);
  }
  if(!owner&&supervisor!==actor.personId)fail('NOT_GROUP_SUPERVISOR',403);
  return teacherForId(tx,supervisor);
}
// A teacher may manage the roster only as the group's current supervisor.
async function requireSupervisor(tx,g,actor){
  if(!await installed(tx))return;
  const teachers=await teachersOf(tx,g.id);
  if(!teachers.length)fail('GROUP_WITHOUT_TEACHER',409);
  const supervisor=await supervisorOf(tx,g.id);
  if(!supervisor)fail('GROUP_WITHOUT_SUPERVISOR',409);
  if(supervisor!==actor.personId)fail('NOT_GROUP_SUPERVISOR',403);
}
// The database's delete rules recognise only the acting teacher, so a removal runs under that teacher's identity.
const actAs=(tx,personId)=>query(tx,"SELECT set_config('ua.person_id',$1,true)",[personId]);
async function ownerAct(tx,owner,action,input,receiptKey,payload,mixedOwnerAssignPort){
  const prior=(await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[owner.personId,receiptKey]))[0];
  if(prior){if(prior.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);return prior.response;}
  let response;
  if(action==='approveGroup'){
    // Approval needs no teacher session: the group's own teacher is checked inside the effect.
    const g=await group(tx,input.groupId,owner,{requireActive:false});
    response=await effect(tx,owner,action,input,null,g);
  }else if(action==='moveMember'){
    if(needId(input.groupId)===needId(input.toGroupId))fail('VALIDATION_ERROR',422);
    // Leaving needs no teacher (a group may be without one); joining needs the target group's teacher.
    const source=await group(tx,input.groupId,owner,{requireActive:false});
    // Owner rule: a student does not leave a group while it has an open test (teachers keep their own rule).
    if(await openAssignmentIn(tx,[source.id]))fail('GROUP_HAS_OPEN_TEST',409);
    const to=await membersActorOrFail(tx,input.toGroupId,{owner:true,actor:owner});
    const target=await authorizeResource(tx,to,'addMember',{groupId:input.toGroupId},{supervisor:false});
    await unenroll(tx,source,input.univeracademy_id);
    response={...await effect(tx,to,'addMember',input,null,target),fromGroupId:source.id};
  }else if(action==='assignTest'){
    // Owner rule: any published test of a subject that has a teacher in the group, from any author.
    const {teacher_id,subject_id,format}=need(await query(tx,`SELECT o.teacher_id,d.subject_id,v.published_snapshot->>'format' AS format FROM ua_cabinet.test_owners o
      JOIN ua_private.test_versions v ON v.id=o.version_id JOIN ua_private.demos d ON d.id=v.demo_id
      WHERE o.version_id=$1`,[needId(input.testId)]));
    const teacher=await subjectTeacherOrFail(tx,input.groupId,subject_id);
    // Staff authorization locks precede group request/group locks, as in the teacher route.
    // The group lookup rechecks the current teacher after the lock; mixed tests require an already active group.
    const g=format==='mixed-exam-publication-v1'?await group(tx,input.groupId,teacher):
      await authorizeResource(tx,teacher,action,input,{supervisor:false});
    const source={role:'teacher',personId:teacher_id,approvedSubjectIds:[subject_id]};
    if(format==='mixed-exam-publication-v1'){
      if(typeof mixedOwnerAssignPort!=='function')fail('MATCHING_SCHEMA_UNAVAILABLE',503);
      response=await mixedOwnerAssignPort(tx,owner,teacher,g,source,input);
    }else{
      await requireOwnedTest(tx,source,input.testId,{ordinaryOnly:true});
      response=await assign(tx,teacher,g,input.testId,input.startsAt,source,input.endsAt);
    }
  }else if(action==='addMember'){
    // Joining needs a teacher in the target group; the Owner may act when it has none as supervisor.
    const teacher=await membersActorOrFail(tx,input.groupId,{owner:true,actor:owner});
    const g=await authorizeResource(tx,teacher,action,input,{supervisor:false});
    response=await effect(tx,teacher,action,input,null,g);
  }else if(action==='removeMember'){
    const g=await group(tx,input.groupId,owner,{requireActive:false});
    if(await openAssignmentIn(tx,[g.id]))fail('GROUP_HAS_OPEN_TEST',409);
    response=await unenroll(tx,g,input.univeracademy_id);
  }else if(action==='deleteTest'){
    const teacher=await teacherOf(tx,'SELECT teacher_id FROM ua_cabinet.test_owners WHERE version_id=$1',input.testId);
    const row=await lockRetireTest(tx,teacher,input.testId);
    // The Owner removes only a test with no open assignment.
    if(row&&(await query(tx,`SELECT 1 FROM ua_private.assignments a WHERE a.version_id=$1 AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false)
      AND jsonb_typeof(a.record#>'{admission,closesAt}')='number' AND (a.record#>>'{admission,closesAt}')::numeric>$2 LIMIT 1`,[input.testId,tx.now])).length)fail('TEST_IN_USE',409);
    await actAs(tx,teacher.personId);
    response=await effect(tx,teacher,action,input,null,row);
    await actAs(tx,owner.personId);
  }else if(action==='deleteGroup'){
    const g=await group(tx,input.groupId,owner,{requireActive:false});
    // The Owner removes only a group with no students and no open test.
    const [busy]=await query(tx,`SELECT EXISTS(SELECT 1 FROM ua_private.memberships WHERE affinity_group_id=$1) AS members,
      EXISTS(SELECT 1 FROM ua_private.assignments a WHERE a.group_id=$1 AND NOT COALESCE(a.record->'cancelled'='true'::jsonb,false)
        AND jsonb_typeof(a.record#>'{admission,closesAt}')='number' AND (a.record#>>'{admission,closesAt}')::numeric>$2) AS open`,[g.id,tx.now]);
    if(busy.members||busy.open)fail('GROUP_NOT_EMPTY',409);
    const [creatorRow]=await query(tx,'SELECT teacher_id FROM ua_cabinet.group_requests WHERE id=$1',[g.id]);
    const creator=creatorRow?.teacher_id??null;
    const inGroup=creator!==null&&(await query(tx,'SELECT 1 FROM ua_private.staff_group_scope WHERE person_id=$1 AND group_id=$2 AND revoked_at_ms IS NULL',[creator,g.id])).length>0;
    if(await installed(tx)&&!inGroup){
      // No teacher holds the group: the guarded Owner function follows the same delete/archive rule.
      const [row]=await query(tx,'SELECT ua_cabinet.owner_retire_teacherless_group($1,$2) AS outcome',[owner.personId,g.id]);
      response={...groupView({...g,status:row.outcome==='deleted'?'deleted':'archived'}),outcome:row.outcome};
    }else{
      // Deleting runs under the group's creator; the database's delete rule names that teacher.
      const teacher=await teacherForId(tx,creator);
      await actAs(tx,teacher.personId);
      response=await effect(tx,teacher,action,input,null,g);
      await actAs(tx,owner.personId);
    }
  }else{
    fail('FORBIDDEN',403);
  }
  const {repeated:_,...stored}=response;
  await query(tx,'INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response) VALUES($1,$2,$3,$4)',[owner.personId,receiptKey,payload,stored]);
  await query(tx,'INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms) VALUES($1,$2,$3,$4,$5,$6)',
    [receiptKey,owner.personId,action,stored.id??stored.groupId,0,tx.now]);
  return stored;
}
export async function runStagingPilot(tx,identity,action,input={},key,mixedDraftPort,mixedPublishPort,mixedAttemptPort,matchingDashboard=false,mixedAssignPort,assignmentReady=false,unifiedAuthoring=false,studentCapability='legacy',mixedOwnerAssignPort){
  if(!tx?.personIds?.includes(identity?.personId))fail('FORBIDDEN',403);
  if(!input||typeof input!=='object'||Array.isArray(input))fail('VALIDATION_ERROR',422);
  const actor=await actorFor(tx,identity,action);
  if(!actions[actor.role].has(action))fail('FORBIDDEN',403);
  if(['submitFeedback','listFeedback','reviewFeedback'].includes(action)){
    if(tx.feedbackEnabled!==true)fail('NOT_FOUND',404);
    return runFeedback(tx,actor,action,input,key);
  }
  if(['openGroups','joinOpenGroup','setGroupJoinOpen'].includes(action)&&tx.openGroupsReady!==true)fail('NOT_FOUND',404);
  if(action==='openGroups')return listOpenGroups(tx,actor,input);
  // The live teacher's own address; the API adds it to that teacher's Clerk account after this transaction.
  if(action==='addEmail'){
    if(Object.keys(input).join()!=='email'||typeof input.email!=='string')fail('VALIDATION_ERROR',422);
    const email=input.email.trim().toLowerCase();
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('EMAIL_INVALID',422);
    return {email};
  }
  if(action==='assignMatching'){
    if(actor.role!=='teacher'||typeof mixedAssignPort!=='function'||assignmentReady!==true)fail('NOT_FOUND',404);
    return mixedAssignPort(tx,actor,input,key);
  }
  if(action==='publishMatching'){
    if(actor.role!=='teacher'||typeof mixedPublishPort!=='function')fail('NOT_FOUND',404);
    return mixedPublishPort(tx,actor,input,key);
  }
  if(['appendMatching','removeMatching'].includes(action)){
    if(actor.role!=='teacher'||typeof mixedDraftPort!=='function')fail('NOT_FOUND',404);
    return (action==='appendMatching'?runMixedDraftAppend:runMixedDraftRemove)(tx,actor,input,key,mixedDraftPort);
  }
  if(actor.role==='teacher'&&(action==='readDraft'||action==='updateDraft'||action==='importTest')&&Object.hasOwn(input,'format')){
    if(Object.getOwnPropertyDescriptor(input,'format')?.value!=='mixed-v1')fail('VALIDATION_ERROR',422);
    if(typeof mixedDraftPort!=='function')fail('NOT_FOUND',404);
    if(action==='importTest')return runMixedDraftImport(tx,actor,subjectFor(actor,unifiedAuthoring?input.subjectId:undefined),
      input.draft&&typeof input.draft==='object'?{...input,draft:await withDefaultDuration(tx,input.draft)}:input,key,mixedDraftPort,unifiedAuthoring);
    return runMixedDraftTransport(tx,actor,action,input,key,mixedDraftPort,unifiedAuthoring);
  }
  if(action==='dashboard'){
    if(actor.role==='teacher')await activatePending(tx,actor.personId,actor.approvedSubjectIds,actor.personId);
    return dashboard(tx,actor,matchingDashboard,actor.role==='teacher'&&assignmentReady===true&&await matchingAttemptSchemaReady(tx,{unified:unifiedAuthoring}));
  }
  if(action==='previewText'){
    const wantedId=typeof input.subjectId==='string'&&input.subjectId?input.subjectId
      :(actor.approvedSubjectIds?.length===1?actor.approvedSubjectIds[0]:null);
    const catalog=wantedId?await subjectCatalog(tx):null;
    const subjectName=wantedId?(catalog?.find(s=>s.id===wantedId)?.title??wantedId):null;
    const settings=await readPlatformSettings((text,values)=>query(tx,text,values));
    const defaultSeconds=settings?.defaultTestMinutes?settings.defaultTestMinutes*60:1800;
    return parseTeacherTestTextAny(input.text,{subjectName,defaultSeconds,allowWritten:unifiedAuthoring===true});
  }
  if(action==='ownerGroups')return readOwnerGroups(tx,input);
  if(action==='ownerSnapshot')return readOwnerSnapshot(tx,actor.personId);
  if(action==='ownerQuestions'){
    // A published test belongs to its subject: it is read as its author whatever that person's role is now.
    const [owner]=await query(tx,`SELECT o.teacher_id,d.subject_id FROM ua_cabinet.test_owners o JOIN ua_private.test_versions v ON v.id=o.version_id
      JOIN ua_private.demos d ON d.id=v.demo_id WHERE o.version_id=$1`,[needId(input.testId)]);
    if(!owner)fail('NOT_FOUND',404);
    return ownerTestView(tx,{role:'teacher',personId:owner.teacher_id,approvedSubjectIds:[owner.subject_id]},input.testId);
  }
  if(action==='ownerTelegram'){
    const [p]=await query(tx,'SELECT telegram_id FROM ua_private.people WHERE id=$1',[needId(input.personId)]);
    if(!p)fail('NOT_FOUND',404);
    return {telegramId:p.telegram_id===null?null:Number(p.telegram_id)};
  }
  // A read: nothing is written, so it needs no idempotency key, receipt or history row.
  if(action==='checkRequiredChannel')return checkRequiredChannel(tx,input);
  if(action==='findStudent')return findStudent(tx,input);
  if(action==='availableStudents')return availableStudents(tx,actor,input);
  if(action==='readMedia'||action==='putMedia')return media(tx,actor,action,input);
  if(action==='readDraft'){
    const {s,t}=await ownedTest(tx,actor,input.testId,true,{rejectTyped:true});
    return editableDraft(s,t);
  }
  if(action==='previewTest'){
    if(Object.hasOwn(input,'withAnswers')&&input.withAnswers!==true)fail('VALIDATION_ERROR',422);
    return preview(tx,actor,input.testId,{withAnswers:input.withAnswers===true});
  }
  if(action==='reviewAttempt'||action==='attemptAnalysis'){
    const {runAttemptReview}=await import('./teacher-attempt-review.mjs');
    return runAttemptReview(tx,actor,action,input);
  }
  if(attemptActions.has(action)){
    const canClose=action==='submitAttempt'&&tx.earlyCloseEnabled===true&&await earlyCloseInstalled(tx);
    if(Object.hasOwn(input,'format')){
      if(actor.role!=='student'||typeof mixedAttemptPort!=='function')fail('NOT_FOUND',404);
      return mixedAttemptPort(tx,actor,action,input,key,studentCapability,canClose);
    }
    const {runStagingAttempt}=await import('./teacher-staging-attempts.mjs');
    return runStagingAttempt(tx,actor,action,input,key,canClose);
  }
  if(typeof key!=='string'||key.length>128||!key.length)fail('IDEMPOTENCY_KEY_REQUIRED',400);
  if(action==='acceptInvite')return accept(tx,actor,input,key);
  if(action==='joinOpenGroup'){
    if(Object.keys(input).join(',')!=='groupId')fail('VALIDATION_ERROR',422);
    // This row and its canonical group are locked in the existing order; a close/archive cannot race the join.
    const g=await group(tx,input.groupId,actor);
    if(g.active_group_id!==g.id)fail('NOT_FOUND',404);
    if(g.self_join_open!==true){
      const [m]=await query(tx,`SELECT m.active,m.affinity_group_id,p.profile->>'active_group_id' AS profile_group
        FROM ua_private.memberships m JOIN ua_private.people_registration p ON p.id=m.person_id WHERE m.person_id=$1`,[actor.personId]);
      if(!(m?.active&&m.affinity_group_id===g.id&&m.profile_group===g.id))fail('NOT_FOUND',404);
    }
    const joined=await enroll(tx,g,actor.personId);
    return {id:joined.id,name:joined.name,status:joined.status,...(joined.openTestsGranted===undefined?{}:{openTestsGranted:joined.openTestsGranted})};
  }
  const importSubject=action==='importTest'?subjectFor(actor,input.subjectId):null;
  const receiptKey=actor.personId+'/staging/'+action+'/'+hash(key),payload=hash(canonical(input));
  if(action==='assignTeacher')return assignTeacher(tx,actor,input,receiptKey,payload);
  if(action==='addSubject')return addSubject(tx,actor,input,receiptKey,payload);
  if(actor.role==='owner'&&ownerStaffActions.has(action))return ownerStaffCommand(tx,actor,action,input,receiptKey,payload);
  if(actor.role==='owner'&&ownerVia.has(action))return ownerAct(tx,actor,action,input,receiptKey,payload,mixedOwnerAssignPort);
  const retireRow=action==='deleteTest'?await lockRetireTest(tx,actor,input.testId):null;
  if(action==='deleteGroup'||action==='deleteTest'){
    // A repeated request must still answer after the group or test is already gone.
    const done=(await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]))[0];
    if(done){if(done.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);return done.response;}
  }
  const g=action==='deleteTest'?retireRow:await authorizeResource(tx,actor,action,input);
  if(action==='assignTest')await requireOwnedTest(tx,actor,input.testId,{ordinaryOnly:true});
  const prior=(await query(tx,'SELECT payload,response FROM ua_private.staff_receipts WHERE actor_id=$1 AND key=$2',[actor.personId,receiptKey]))[0];
  if(prior){
    if(prior.payload!==payload)fail('IDEMPOTENCY_CONFLICT',409);
    if(action==='createGroup')return groupView(await group(tx,prior.response.id,actor,{requireActive:false,recoverPending:true}));
    if(action==='importTest')await requireOwnedTest(tx,actor,prior.response.id);
    if(action==='assignTest'&&prior.response.opensAt===undefined){
      // Receipts written by older releases only contained the assignment identity.
      const window=need(await query(tx,`SELECT record#>'{admission,opensAt}' AS "opensAt",record#>'{admission,closesAt}' AS "closesAt",
        record#>>'{reviewGate,timezone}' AS timezone FROM ua_private.assignments WHERE id=$1 AND group_id=$2 AND version_id=$3`,
        [prior.response.id,input.groupId,input.testId]));
      return {...prior.response,...window};
    }
    return prior.response;
  }
  const subject=action==='createGroup'?(await installed(tx)?null:subjectFor(actor,input.subjectId)):importSubject;
  const {repeated,...response}=await effect(tx,actor,action,input,subject,g);
  // A repeated deletion request changes nothing, so it leaves no second receipt or audit row.
  if(repeated)return response;
  await query(tx,'INSERT INTO ua_private.staff_receipts(actor_id,key,payload,response) VALUES($1,$2,$3,$4)',[actor.personId,receiptKey,payload,response]);
  await query(tx,'INSERT INTO ua_private.staff_audit(command_key,actor_id,action,target_id,revision,at_ms) VALUES($1,$2,$3,$4,$5,$6)',
    [receiptKey,actor.personId,action,response.id??response.groupId,action==='updateDraft'?response.revision:0,tx.now]);
  return response;
}
