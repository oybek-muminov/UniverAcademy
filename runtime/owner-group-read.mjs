import {fail} from '../supabase/functions/univeracademy-api/fault.ts';

const size=20;
const listSql=`SELECT g.id,r.name,r.subject_id AS "subjectId"
  FROM ua_cabinet.group_requests r JOIN ua_private.groups g ON g.id=r.id AND g.id=r.active_group_id
  WHERE g.status='active' AND ($1::uuid IS NULL OR g.id>$1)
  ORDER BY g.id LIMIT 21`;

// One statement: group, authority and admission checks share a snapshot and DB time.
// This is an advisory projection, never an authorization to execute a handover.
const detailSql=`WITH target AS MATERIALIZED (
  SELECT g.id,r.name,r.subject_id,r.teacher_id,g.revision,
    NULLIF(btrim(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name')),'') AS teacher_name
  FROM ua_cabinet.group_requests r JOIN ua_private.groups g ON g.id=r.id AND g.id=r.active_group_id
  LEFT JOIN ua_private.people_registration p ON p.id=r.teacher_id
  WHERE g.status='active' AND g.id=$1::uuid
), sample_time AS MATERIALIZED (
  SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms
), checked AS MATERIALIZED (
  SELECT t.*, CASE
    WHEN $2::bigint IS NOT NULL AND t.revision<>$2::bigint THEN 'STALE'
    WHEN t.teacher_name IS NULL THEN 'DATA_UNAVAILABLE'
    WHEN (SELECT count(*) FROM ua_private.staff_group_scope s WHERE s.group_id=t.id AND s.revoked_at_ms IS NULL)<>1
      OR NOT EXISTS(SELECT 1 FROM ua_private.staff_group_scope s WHERE s.group_id=t.id AND s.person_id=t.teacher_id AND s.revoked_at_ms IS NULL)
      THEN 'GROUP_SCOPE_UNAVAILABLE'
    WHEN EXISTS(SELECT 1 FROM ua_private.attempts a JOIN ua_private.assignments x ON x.id=a.assignment_id
      WHERE x.group_id=t.id AND a.body->>'status'='in_progress'
      AND CASE WHEN jsonb_typeof(a.body->'deadlineAt')='number'
        THEN (a.body->>'deadlineAt')::numeric>sample_time.ms ELSE true END)
      OR EXISTS(SELECT 1 FROM ua_private.assignments x WHERE x.group_id=t.id
        AND x.record->'cancelled' IS DISTINCT FROM 'true'::jsonb
        AND CASE WHEN (x.record->'cancelled' IS NULL OR x.record->'cancelled' IN ('false'::jsonb,'null'::jsonb))
          AND jsonb_typeof(x.record#>'{admission,opensAt}')='number'
          AND jsonb_typeof(x.record#>'{admission,closesAt}')='number'
          THEN (x.record#>>'{admission,opensAt}')::numeric >= (x.record#>>'{admission,closesAt}')::numeric
            OR (x.record#>>'{admission,closesAt}')::numeric>sample_time.ms ELSE true END)
      THEN 'EXAM_NOT_CLOSED'
    ELSE NULL END AS blocker
  FROM target t CROSS JOIN sample_time
)
SELECT c.id,c.name,c.subject_id AS "subjectId",c.teacher_name AS "teacherName",
  c.revision::text,c.blocker,COALESCE(dest.rows,'[]'::jsonb) AS destinations
FROM checked c LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id',eligible.id,'displayName',eligible.display_name) ORDER BY eligible.id) AS rows
  FROM (
    SELECT p.id,btrim(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name')) AS display_name
    FROM ua_private.people_registration p JOIN ua_private.staff_access s ON s.person_id=p.id
    WHERE c.blocker IS NULL AND p.id<>c.teacher_id AND ($3::uuid IS NULL OR p.id>$3)
      AND p.enabled AND p.roles=ARRAY['teacher']::text[] AND s.approved AND NOT s.all_groups AND NOT s.all_subjects
      AND NULLIF(btrim(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name')),'') IS NOT NULL
      AND EXISTS(SELECT 1 FROM ua_private.teacher_subject_approvals a WHERE a.person_id=p.id
        AND a.subject_id=c.subject_id AND a.approved AND a.revoked_at_ms IS NULL)
      AND EXISTS(SELECT 1 FROM ua_private.staff_subject_scope a WHERE a.person_id=p.id
        AND a.subject_id=c.subject_id AND a.revoked_at_ms IS NULL)
      AND NOT EXISTS(SELECT 1 FROM ua_private.staff_audit a
        WHERE a.actor_id=p.id AND a.target_id=p.id AND a.action='requestAccountDeletion')
    ORDER BY p.id LIMIT 21
  ) eligible
) dest ON true`;

function page(rows){
  const entries=rows.slice(0,size);
  return {entries,nextAfter:rows.length>size?entries.at(-1).id:null};
}

export async function readOwnerGroups(tx,{groupId=null,revision=null,after=null}={}){
  if(groupId===null){
    const {rows}=await tx.client.query({text:listSql,values:[after]});
    const {entries,nextAfter}=page(rows);
    return {groups:entries,nextAfter,transferEnabled:false};
  }
  const {rows:[row]}=await tx.client.query({text:detailSql,values:[groupId,revision,after]});
  if(!row)fail('NOT_FOUND',404);
  if(row.blocker==='STALE')fail('GROUP_SNAPSHOT_STALE',409);
  const {id,name,subjectId,teacherName,blocker}=row;
  const {entries,nextAfter}=page(row.destinations);
  return {id,name,subjectId,currentTeacher:teacherName===null?null:{displayName:teacherName},
    revision:row.revision,blocker,destinations:entries,nextAfter,transferEnabled:false};
}
