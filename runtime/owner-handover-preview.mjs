import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ownerCheck=`SELECT 1 FROM ua_private.people_registration p
  JOIN ua_private.staff_access s ON s.person_id=p.id AND s.approved
  WHERE p.id=$1 AND p.enabled AND p.roles=ARRAY['owner']::text[]`;
const teamName=`left(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name'),100)`;
const liveTeacher=`p.enabled AND p.roles=ARRAY['teacher']::text[] AND s.approved`;
const eligibleTeacher=`${liveTeacher} AND NOT s.all_groups AND NOT s.all_subjects`;
const noDeletion=`NOT EXISTS(SELECT 1 FROM ua_private.staff_audit e
  WHERE e.actor_id=p.id AND e.target_id=p.id AND e.action='requestAccountDeletion')`;

function assertContext(tx,personId,...ids){
  if(!uuid.test(personId??'')||!tx?.personIds?.includes(personId))fail('FORBIDDEN',403);
  if(ids.some(id=>typeof id!=='string'||!uuid.test(id)))fail('VALIDATION_ERROR',422);
}
async function read(tx,sql,params){
  const [row]=(await tx.client.query(sql,params)).rows;
  if(!row?.authorized)fail('FORBIDDEN',403);
  if(!row.item)fail('NOT_FOUND',404);
  return row.item;
}

// Advisory only. No membership, test, scope, invitation, staff role or audit changes.
export async function previewGroupTransfer(tx,personId,groupId,destinationId){
  assertContext(tx,personId,groupId,destinationId);
  // Before group-teachers the creator must be the only scope holder; afterwards another holder is fine
  // only when that teacher is attached to the group, so a stray scope row still blocks the transfer.
  const [registry]=(await tx.client.query("SELECT to_regclass('ua_cabinet.group_teachers') IS NOT NULL AS installed",[])).rows;
  const otherScope=registry?.installed===true
    ? "EXISTS(SELECT 1 FROM ua_private.staff_group_scope sc WHERE sc.group_id=g.id AND sc.person_id<>g.teacher_id AND sc.revoked_at_ms IS NULL AND NOT EXISTS(SELECT 1 FROM ua_cabinet.group_teachers gt WHERE gt.group_id=g.id AND gt.teacher_id=sc.person_id))"
    : "EXISTS(SELECT 1 FROM ua_private.staff_group_scope sc WHERE sc.group_id=g.id AND sc.person_id<>g.teacher_id AND sc.revoked_at_ms IS NULL)";
  const creatorScope="EXISTS(SELECT 1 FROM ua_private.staff_group_scope sc WHERE sc.group_id=g.id AND sc.person_id=g.teacher_id AND sc.revoked_at_ms IS NULL)";
  const x=await read(tx,`WITH auth AS MATERIALIZED (${ownerCheck}), selected AS (
    SELECT r.id,r.name,r.subject_id,r.teacher_id,g.revision,g.status FROM ua_cabinet.group_requests r
    JOIN ua_private.groups g ON g.id=r.active_group_id WHERE r.id=$2 AND EXISTS(SELECT 1 FROM auth)
  ), proposal AS (
    SELECT g.id,g.name,g.subject_id AS "subjectId",g.teacher_id AS "sourceTeacherId",
      g.revision::text AS revision,g.status,
      (${creatorScope} AND NOT ${otherScope}) AS "exactScope",
      (SELECT jsonb_build_object('id',p.id,'name',${teamName})
        FROM ua_private.people_registration p JOIN ua_private.staff_access s ON s.person_id=p.id
        WHERE p.id=$3 AND ${eligibleTeacher} AND ${noDeletion}
          AND EXISTS(SELECT 1 FROM ua_private.teacher_subject_approvals t
            WHERE t.person_id=p.id AND t.subject_id=g.subject_id AND t.approved AND t.revoked_at_ms IS NULL)
          AND EXISTS(SELECT 1 FROM ua_private.staff_subject_scope t
            WHERE t.person_id=p.id AND t.subject_id=g.subject_id AND t.revoked_at_ms IS NULL)) AS destination,
      EXISTS(SELECT 1 FROM ua_private.assignments a
        WHERE a.group_id=g.id AND a.record->'cancelled' IS DISTINCT FROM 'true'::jsonb
        AND (CASE WHEN (a.record->'cancelled' IS NULL OR a.record->'cancelled' IN ('false'::jsonb,'null'::jsonb))
              AND jsonb_typeof(a.record#>'{admission,opensAt}')='number'
              AND jsonb_typeof(a.record#>'{admission,closesAt}')='number'
            THEN (a.record#>>'{admission,opensAt}')::numeric >= (a.record#>>'{admission,closesAt}')::numeric
              OR (a.record#>>'{admission,closesAt}')::numeric > extract(epoch FROM statement_timestamp())*1000
            ELSE true END)
      ) AS "openOrScheduled",
      EXISTS(SELECT 1 FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
        JOIN ua_private.exam_series es ON es.current_attempt_id=t.id AND es.person_id=t.person_id
        WHERE a.group_id=g.id AND t.body->>'status'='in_progress'
        AND (CASE WHEN jsonb_typeof(t.body->'deadlineAt')='number'
            THEN (t.body->>'deadlineAt')::numeric > extract(epoch FROM statement_timestamp())*1000 ELSE true END)
      ) AS "runningAttempt"
    FROM selected g
  ) SELECT EXISTS(SELECT 1 FROM auth) authorized,(SELECT to_jsonb(proposal) FROM proposal) item`,
  [personId,groupId,destinationId]);
  const {status,exactScope,destination,openOrScheduled,runningAttempt,...group}=x;
  const reason=status!=='active'?'GROUP_NOT_ACTIVE':!exactScope?'GROUP_SCOPE_INCONSISTENT':
    x.sourceTeacherId===destinationId.toLowerCase()?'SAME_TEACHER':!destination?'TEACHER_NOT_ELIGIBLE':
    runningAttempt?'ACTIVE_TEST_ATTEMPT':openOrScheduled?'OPEN_OR_SCHEDULED_TEST':null;
  return {group,destination,eligible:reason===null,reason};
}

export async function previewTeacherRevocation(tx,personId,teacherId){
  assertContext(tx,personId,teacherId);
  const x=await read(tx,`WITH auth AS MATERIALIZED (${ownerCheck}), proposal AS (
    SELECT p.id,${teamName} AS name,s.all_groups OR s.all_subjects AS "broadScope",
      (SELECT count(*)::int FROM ua_cabinet.group_requests r LEFT JOIN ua_private.groups g ON g.id=r.active_group_id
        WHERE r.teacher_id=p.id AND (r.active_group_id IS NULL OR g.status='active')) AS "openGroupCount",
      (SELECT count(*)::int FROM ua_private.staff_group_scope sc JOIN ua_private.groups g ON g.id=sc.group_id
        WHERE sc.person_id=p.id AND sc.revoked_at_ms IS NULL AND g.status='active'
        AND NOT EXISTS(SELECT 1 FROM ua_cabinet.group_requests r WHERE r.active_group_id=g.id AND r.teacher_id=p.id)
      ) AS "unmatchedScopeCount",
      (SELECT count(*)::int FROM ua_cabinet.group_requests r JOIN ua_private.groups g ON g.id=r.active_group_id
        WHERE r.teacher_id=p.id AND g.status='archived') AS "archivedGroupCount"
    FROM ua_private.people_registration p JOIN ua_private.staff_access s ON s.person_id=p.id
    WHERE p.id=$2 AND ${liveTeacher} AND EXISTS(SELECT 1 FROM auth)
  ) SELECT EXISTS(SELECT 1 FROM auth) authorized,(SELECT to_jsonb(proposal) FROM proposal) item`,
  [personId,teacherId]);
  const {broadScope,...teacher}=x;
  const reason=broadScope||x.unmatchedScopeCount?'TEACHER_SCOPE_REVIEW_REQUIRED':
    x.openGroupCount?'TEACHER_HAS_OPEN_GROUPS':x.archivedGroupCount?'TEACHER_HAS_ARCHIVED_GROUPS':null;
  return {teacher,eligible:reason===null,reason};
}
