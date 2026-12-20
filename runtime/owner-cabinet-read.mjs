import {subjectCatalog} from './owner-subjects.mjs';
import {readPlatformSettings} from './platform-settings.mjs';
import {decodeRatio} from '../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {candidateHalfUp2} from '../supabase/functions/univeracademy-api/student-wire.ts';
import {archivedFilter} from './teacher-staging-content.mjs';
import {earlyCloseInstalled} from './assignment-early-close.mjs';

// The Owner cabinet reads the whole pilot at once and lists, filters and sorts it on the page.
// Read-only: every statement is a SELECT through the restricted cabinet role.
// shortcut: one bounded snapshot fits the pilot (tens of students); past ~2000 students switch to paged reads.
export const ownerSnapshotLimits=Object.freeze({people:5000,groups:2000,tests:2000,assignments:5000,results:20000,history:300});
const name="NULLIF(btrim(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name')),'')";
const ms=column=>`floor(extract(epoch FROM ${column})*1000)::text`;
const numberAt=path=>`CASE WHEN jsonb_typeof(${path})='number' THEN (${path}#>>'{}')::numeric::text END`;
const whole=value=>{const n=Number(value);return value!==null&&value!==undefined&&Number.isSafeInteger(n)?n:null;};
const rows=async(tx,text,values=[])=>(await tx.client.query({text,values})).rows;

export async function readOwnerSnapshot(tx,actorId=null){
  const L=ownerSnapshotLimits;
  // The archive table belongs to a later migration; without it no test is archived.
  const archived=await archivedFilter(tx,'v')?'EXISTS(SELECT 1 FROM ua_cabinet.test_archive x WHERE x.version_id=v.id)':'false';
  const teachers=await rows(tx,`SELECT p.id,p.univeracademy_id AS "cabinetId",${name} AS name,p.telegram_id::text AS "telegramId",p.enabled,
      ARRAY(SELECT subject_id FROM ua_private.teacher_subject_approvals t WHERE t.person_id=p.id AND t.approved AND t.revoked_at_ms IS NULL ORDER BY subject_id) AS subjects,
      (SELECT max(e.at_ms)::text FROM ua_private.staff_audit e WHERE e.action='assignTeacher' AND e.target_id=p.id) AS since,
      EXISTS(SELECT 1 FROM ua_private.staff_audit e WHERE e.action='requestAccountDeletion' AND e.actor_id=p.id AND e.target_id=p.id) AS "deletionRequested"
    FROM ua_private.people_registration p JOIN ua_private.staff_access a ON a.person_id=p.id AND a.approved
    WHERE p.roles=ARRAY['teacher']::text[] ORDER BY p.id LIMIT $1`,[L.people]);
  // The supervisor list belongs to group-supervisor; without it the teacher who opened the group supervises it.
  const supervisors=(await rows(tx,"SELECT to_regclass('ua_cabinet.group_supervisors') IS NOT NULL AS ok"))[0].ok;
  // group-teachers makes a group multi-subject; 002 (nullable creator) lets the Owner open a group with no teacher.
  const multiGroups=(await rows(tx,"SELECT to_regclass('ua_cabinet.group_teachers') IS NOT NULL AS ok"))[0].ok;
  const groupCreate=multiGroups&&(await rows(tx,`SELECT to_regprocedure('ua_cabinet.owner_create_group(uuid,text)') IS NOT NULL
    AND NOT (SELECT attnotnull FROM pg_attribute WHERE attrelid='ua_cabinet.group_requests'::regclass AND attname='teacher_id' AND NOT attisdropped) AS ok`))[0].ok;
  const groupTeacherRows=(extra)=>`(SELECT COALESCE(json_agg(json_build_object('teacherId',gt.teacher_id,'subjectId',gt.subject_id,
      'name',${name},'active',COALESCE(sc.revoked_at_ms IS NULL AND ta.approved AND ta.revoked_at_ms IS NULL,false),
      'supervisor',COALESCE(gs.teacher_id=gt.teacher_id,false)) ORDER BY gt.subject_id,gt.teacher_id),'[]'::json)
    FROM ua_cabinet.group_teachers gt
    LEFT JOIN ua_private.people_registration p ON p.id=gt.teacher_id
    LEFT JOIN ua_private.staff_group_scope sc ON sc.person_id=gt.teacher_id AND sc.group_id=gt.group_id
    LEFT JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=gt.teacher_id AND ta.subject_id=gt.subject_id
    LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=gt.group_id
    WHERE gt.group_id=r.id) AS teachers`+extra;
  const groups=multiGroups
    ? await rows(tx,`SELECT r.id,r.name,
        CASE WHEN (SELECT count(*) FROM ua_cabinet.group_teachers gt WHERE gt.group_id=r.id)=1
          THEN (SELECT gt.subject_id FROM ua_cabinet.group_teachers gt WHERE gt.group_id=r.id) END AS "subjectId",
        r.teacher_id AS "teacherId",COALESCE(g.status,'pending') AS status,
        (SELECT gs.teacher_id FROM ua_cabinet.group_supervisors gs
          JOIN ua_cabinet.group_teachers gt ON gt.group_id=gs.group_id AND gt.teacher_id=gs.teacher_id
          JOIN ua_private.staff_group_scope sc ON sc.person_id=gt.teacher_id AND sc.group_id=gt.group_id AND sc.revoked_at_ms IS NULL
          JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=gt.teacher_id AND ta.subject_id=gt.subject_id AND ta.approved AND ta.revoked_at_ms IS NULL
          WHERE gs.group_id=r.id) AS "supervisorId",
        ${ms('r.created_at')} AS "createdAt",
        ARRAY(SELECT gt.teacher_id FROM ua_cabinet.group_teachers gt WHERE gt.group_id=r.id ORDER BY gt.teacher_id) AS "teacherIds",
        ${groupTeacherRows('')}
      FROM ua_cabinet.group_requests r LEFT JOIN ua_private.groups g ON g.id=r.active_group_id
      ORDER BY r.created_at,r.id LIMIT $1`,[L.groups])
    : await rows(tx,`SELECT r.id,r.name,r.subject_id AS "subjectId",r.teacher_id AS "teacherId",COALESCE(g.status,'pending') AS status,
      ${supervisors?'COALESCE((SELECT s.teacher_id FROM ua_cabinet.group_supervisors s WHERE s.group_id=r.id),r.teacher_id)':'r.teacher_id'} AS "supervisorId",
      ${ms('r.created_at')} AS "createdAt",
      ARRAY(SELECT s.person_id FROM ua_private.staff_group_scope s WHERE s.group_id=r.active_group_id AND s.revoked_at_ms IS NULL ORDER BY s.person_id) AS "teacherIds"
    FROM ua_cabinet.group_requests r LEFT JOIN ua_private.groups g ON g.id=r.active_group_id
    ORDER BY r.created_at,r.id LIMIT $1`,[L.groups]);
  const students=await rows(tx,`SELECT p.id,p.univeracademy_id AS "cabinetId",${name} AS name,p.telegram_id::text AS "telegramId",p.enabled,
      COALESCE(p.profile->'registration_complete'='true'::jsonb,false) AS registered,
      CASE WHEN m.active THEN m.affinity_group_id END AS "groupId"
    FROM ua_private.people_registration p LEFT JOIN ua_private.memberships m ON m.person_id=p.id
    WHERE p.roles=ARRAY['student']::text[] ORDER BY p.id LIMIT $1`,[L.people]);
  const tests=await rows(tx,`SELECT v.id,d.id AS "demoId",d.title,d.subject_id AS "subjectId",o.teacher_id AS "teacherId",v.status,
      ${archived} AS archived,
      COALESCE(CASE WHEN jsonb_typeof(v.published_snapshot->'question_count')='number' THEN (v.published_snapshot->>'question_count')::numeric::bigint END,
        (SELECT COALESCE(sum(CASE WHEN q.record->>'type'='matching' AND jsonb_typeof(q.record#>'{group,items}')='array'
          THEN jsonb_array_length(q.record#>'{group,items}') ELSE 1 END),0)::bigint FROM ua_private.draft_questions q WHERE q.version_id=v.id))::text AS "questionCount",
      (SELECT min(e.at_ms)::text FROM ua_private.staff_audit e WHERE e.action='importTest' AND e.target_id=v.id) AS "createdAt"
    FROM ua_private.test_versions v JOIN ua_private.demos d ON d.id=v.demo_id LEFT JOIN ua_cabinet.test_owners o ON o.version_id=v.id
    ORDER BY v.id LIMIT $1`,[L.tests]);
  const closureInstalled=await earlyCloseInstalled(tx);
  const closureColumn=closureInstalled?',c.closed_at_ms::text AS "closedEarlyAt"':'';
  const closureJoin=closureInstalled?'LEFT JOIN ua_cabinet.assignment_early_closures c ON c.assignment_id=a.id':'';
  const assignments=await rows(tx,`SELECT a.id,a.group_id AS "groupId",a.version_id AS "testId",a.demo_id AS "demoId",
      ${numberAt("a.record#>'{admission,opensAt}'")} AS "opensAt",${numberAt("a.record#>'{admission,closesAt}'")} AS "closesAt",
      COALESCE(a.record->'cancelled'='true'::jsonb,false) AS cancelled${closureColumn}
    FROM ua_private.assignments a ${closureJoin} ORDER BY a.id LIMIT $1`,[L.assignments]);
  const results=await rows(tx,`SELECT t.assignment_id AS "assignmentId",t.person_id AS "studentId",r.exact_result,
      ${numberAt("t.body->'completedAt'")} AS "completedAt"
    FROM ua_private.ordinary_results r JOIN ua_private.attempts t ON t.id=r.attempt_id
    ORDER BY t.id LIMIT $1`,[L.results]);
  const live=await rows(tx,`SELECT t.assignment_id AS "assignmentId",t.person_id AS "studentId"
    FROM ua_private.attempts t JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
    WHERE t.body->>'status'='in_progress' AND jsonb_typeof(t.body->'deadlineAt')='number'
      AND (t.body->>'deadlineAt')::numeric>extract(epoch FROM clock_timestamp())*1000
    ORDER BY t.id LIMIT $1`,[L.results]);
  const history=await rows(tx,`SELECT e.at_ms::text AS "atMs",e.action,e.actor_id AS "actorId",e.target_id AS "targetId",
      (SELECT ${name} FROM ua_private.people_registration p WHERE p.id=e.actor_id) AS "actorName",
      COALESCE((SELECT ${name} FROM ua_private.people_registration p WHERE p.id=e.target_id),
        (SELECT r.name FROM ua_cabinet.group_requests r WHERE r.id=e.target_id),
        (SELECT d.title FROM ua_private.test_versions v JOIN ua_private.demos d ON d.id=v.demo_id WHERE v.id=e.target_id)) AS "targetName"
    FROM ua_private.staff_audit e ORDER BY e.at_ms DESC,e.command_key DESC LIMIT $1`,[L.history]);
  // First and last sign-in per person (owner-entry-times); without that function the times stay unknown.
  const entries=new Map();
  const entryTimes=actorId!==null&&(await rows(tx,"SELECT to_regprocedure('ua_cabinet.owner_entry_times(uuid)') IS NOT NULL AS ok"))[0].ok;
  if(entryTimes)
    for(const e of await rows(tx,'SELECT person_id,first_ms::text,last_ms::text FROM ua_cabinet.owner_entry_times($1)',[actorId]))
      entries.set(e.person_id,{firstEntryAt:whole(e.first_ms),lastEntryAt:whole(e.last_ms)});
  const withEntries=p=>({...p,...(entries.get(p.id)??{firstEntryAt:null,lastEntryAt:null})});
  return {
    serverNow:tx.now,
    entryTimes,
    subjects:await subjectCatalog(tx),
    // Whether the owner-staff commands are installed (otherwise the page leaves their buttons out).
    staffCommands:(await rows(tx,"SELECT to_regprocedure('ua_cabinet.owner_remove_teacher(uuid,uuid)') IS NOT NULL AS ok"))[0].ok,
    supervisorCommand:supervisors,
    groupTeachers:multiGroups,
    groupCreate,
    // null: platform-settings is not installed (Settings stay read-only).
    settings:await readPlatformSettings((text,values)=>rows(tx,text,values)).then(s=>s&&{...s,requiredChannels:s.requiredChannels??[]}),
    // The required-channels list can be changed only once platform-settings 002 is installed.
    channelsManage:(await rows(tx,"SELECT to_regprocedure('ua_cabinet.valid_required_channels(jsonb)') IS NOT NULL AS ok"))[0].ok,
    teachers:teachers.map(t=>withEntries({...t,since:whole(t.since)})),
    groups:groups.map(g=>({...g,createdAt:whole(g.createdAt)})),
    students:students.map(withEntries),
    tests:tests.map(t=>({...t,questionCount:whole(t.questionCount)??0,createdAt:whole(t.createdAt)})),
    assignments:assignments.map(({closedEarlyAt,...a})=>{const at=whole(closedEarlyAt);
      return {...a,opensAt:whole(a.opensAt),closesAt:whole(a.closesAt),...(at!==null&&at>0?{closedEarlyAt:at}:{})};}),
    results:results.map(({exact_result,...r})=>({...r,percentage:Number(candidateHalfUp2(decodeRatio(exact_result.percentage))),completedAt:whole(r.completedAt)})),
    live,
    history:history.map(h=>({...h,atMs:whole(h.atMs)})),
  };
}
