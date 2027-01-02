import {subjectCatalog} from './owner-subjects.mjs';
import {studentAssignmentStatus} from './teacher-assignment-schedule.mjs';
import {AttemptRows,decodeRatio} from '../supabase/functions/univeracademy-api/storage/attempt-rows.ts';
import {candidateHalfUp2,studentPointsHalfUp1} from '../supabase/functions/univeracademy-api/student-wire.ts';
import {expireForMembershipGuard} from '../supabase/functions/univeracademy-api/attempts.ts';
import {query,groupView,archivedFilter} from './teacher-staging-content.mjs';
import {installed,teachersByGroup} from './group-teachers.mjs';
import {earlyCloseInstalled} from './assignment-early-close.mjs';

const profileNameSql="concat_ws(' ',nullif(p.profile->>'first_name',''),nullif(p.profile->>'last_name',''))";
export function displayName(profile){return [profile.first_name,profile.last_name].filter(Boolean).join(' ');}
// Materialize elapsed current attempts with their own locked student row. A concurrent
// student request owns any skipped row and will finish its own transition.
export async function expireVisible(tx,person,groupIds,teacher){
  const due=await query(tx,`SELECT t.id,t.person_id,t.frozen_test->>'format' AS format FROM ua_private.attempts t JOIN ua_private.exam_series es ON es.current_attempt_id=t.id
    JOIN ua_private.people p ON p.id=t.person_id JOIN ua_private.assignments a ON a.id=t.assignment_id
    WHERE t.body->>'status'='in_progress' AND (t.body->>'deadlineAt')::numeric<=extract(epoch FROM clock_timestamp())*1000
    AND (($3::boolean AND a.group_id=ANY($2::uuid[])) OR (NOT $3 AND p.id=$1))
    ORDER BY p.id,t.id FOR UPDATE OF p SKIP LOCKED`,[person,groupIds,teacher]);
  if(!due.length)return;
  const now=Number((await query(tx,'SELECT floor(extract(epoch FROM clock_timestamp())*1000)::text value'))[0].value);
  const persist=new AttemptRows();
  for(const row of due){
    const locked={client:tx.client,personIds:[row.person_id],now};
    if(row.format==='mixed-publication-pointer-v1'){
      const {expireMixedStagingAttempt}=await import('./teacher-mixed-attempts.mjs');
      await expireMixedStagingAttempt(locked,row.person_id,row.id,now);
      continue;
    }
    const before=await persist.load(locked,row.person_id,row.id),after=expireForMembershipGuard(before,now);
    if(before!==after)await persist.persist(locked,before,after);
  }
}
// PostgreSQL bigint arrives as text; only a whole positive number is passed on, anything else is left out.
const positive=(key,value)=>{const n=Number(value);return value!==null&&Number.isSafeInteger(n)&&n>0?{[key]:n}:{};};
export async function dashboard(tx,actor,matchingDashboard=false,assignmentReady=false){
  const base={role:actor.role,person_id:actor.personId,name:displayName(actor.profile)};
  if(actor.role==='owner'){
    // The Teachers the Owner has made: name, ID and approved subjects. Nothing about their groups or students.
    // After group-teachers each (group,teacher) row counts, not only the group's creator.
    const groupCount=await installed(tx)
      ? `(SELECT count(DISTINCT gt.group_id)::int FROM ua_cabinet.group_teachers gt
          JOIN ua_private.groups g ON g.id=gt.group_id AND g.status='active'
          JOIN ua_private.staff_group_scope s ON s.person_id=gt.teacher_id AND s.group_id=gt.group_id AND s.revoked_at_ms IS NULL
          JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=gt.teacher_id AND ta.subject_id=gt.subject_id AND ta.approved AND ta.revoked_at_ms IS NULL
          WHERE gt.teacher_id=p.id)`
      : `(SELECT count(DISTINCT g.id)::int FROM ua_cabinet.group_requests r
          JOIN ua_private.groups g ON g.id=r.active_group_id AND g.status='active'
          JOIN ua_private.staff_group_scope s ON s.group_id=g.id AND s.person_id=p.id AND s.revoked_at_ms IS NULL
          JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=p.id AND ta.subject_id=r.subject_id AND ta.approved AND ta.revoked_at_ms IS NULL
          WHERE r.teacher_id=p.id)`;
    const teachers=await query(tx,`SELECT p.id,${profileNameSql} AS name,p.univeracademy_id,
      ARRAY(SELECT subject_id FROM ua_private.teacher_subject_approvals WHERE person_id=p.id AND approved AND revoked_at_ms IS NULL ORDER BY subject_id) AS subjects,
      ${groupCount} AS "activeGroupCount"
      FROM ua_private.people_registration p JOIN ua_private.staff_access a ON a.person_id=p.id AND a.approved
      WHERE p.enabled AND p.roles=ARRAY['teacher']::text[] ORDER BY lower(${profileNameSql}),p.id LIMIT 200`);
    const closureFilter=await earlyCloseInstalled(tx)?'AND NOT EXISTS(SELECT 1 FROM ua_cabinet.assignment_early_closures c WHERE c.assignment_id=a.id)':'';
    const [overview]=await query(tx,`WITH visible_assignments AS (
      SELECT a.group_id,
        CASE WHEN jsonb_typeof(a.record#>'{admission,opensAt}')='number' THEN (a.record#>>'{admission,opensAt}')::numeric END AS opens_at,
        CASE WHEN jsonb_typeof(a.record#>'{admission,closesAt}')='number' THEN (a.record#>>'{admission,closesAt}')::numeric END AS closes_at
      FROM ua_private.assignments a
      WHERE (a.record->'cancelled' IS NULL OR a.record->'cancelled' IN ('null'::jsonb,'false'::jsonb)) ${closureFilter}
    ) SELECT
      (SELECT count(*)::int FROM ua_private.people_registration p JOIN ua_private.staff_access a ON a.person_id=p.id AND a.approved WHERE p.enabled AND p.roles=ARRAY['teacher']::text[]) AS "activeTeachers",
      (SELECT count(*)::int FROM ua_private.people_registration p WHERE enabled AND roles=ARRAY['student']::text[] AND profile->'registration_complete'='true'::jsonb) AS "activeStudents",
      (SELECT count(*)::int FROM ua_private.groups WHERE status='active') AS "activeGroups",
      (SELECT count(*)::int FROM visible_assignments a WHERE a.opens_at<=$1 AND a.closes_at>$1
        AND (a.group_id IS NULL OR EXISTS(SELECT 1 FROM ua_private.groups g WHERE g.id=a.group_id AND g.status='active'))) AS "openAssignments",
      (SELECT count(*)::int FROM ua_private.attempts t WHERE t.body->>'status'='submitted'
        AND CASE WHEN jsonb_typeof(t.body->'completedAt')='number' THEN (t.body->>'completedAt')::numeric BETWEEN $1::numeric-604800000 AND $1::numeric ELSE false END) AS "submittedLast7Days",
      (SELECT count(*)::int FROM ua_cabinet.group_requests WHERE active_group_id IS NULL) AS "pendingGroups",
      (SELECT count(*)::int FROM ua_private.groups g WHERE g.status='active' AND NOT EXISTS(
        SELECT 1 FROM visible_assignments a WHERE a.group_id=g.id AND a.closes_at>$1 AND a.opens_at<a.closes_at)) AS "groupsWithoutUpcomingAssignment",
      COALESCE(has_function_privilege(current_user,to_regprocedure('ua_cabinet.owner_assign_teacher(uuid,uuid,text)'),'EXECUTE'),false) AS "canAssignTeacher"`,[tx.now]);
    const {canAssignTeacher,...counts}=overview;
    const appointmentHistory=await query(tx,`SELECT CAST(e.at_ms AS double precision) AS "atMs",
      left(concat_ws(' ',actor.profile->>'first_name',actor.profile->>'last_name'),100) AS "actorName",
      left(concat_ws(' ',target.profile->>'first_name',target.profile->>'last_name'),100) AS "targetName"
      FROM ua_private.staff_audit e
      LEFT JOIN ua_private.people_registration actor ON actor.id=e.actor_id
      LEFT JOIN ua_private.people_registration target ON target.id=e.target_id
      WHERE e.action='assignTeacher'
      ORDER BY e.at_ms DESC,e.command_key DESC LIMIT 12`);
    const accountRequestHistory=await query(tx,`SELECT CAST(e.at_ms AS double precision) AS "atMs",
      left(concat_ws(' ',teacher.profile->>'first_name',teacher.profile->>'last_name'),100) AS "teacherName"
      FROM (SELECT DISTINCT ON (actor_id) actor_id,at_ms,command_key FROM ua_private.staff_audit
        WHERE action='requestAccountDeletion' AND target_id=actor_id
        ORDER BY actor_id,at_ms DESC,command_key DESC) e
      JOIN ua_private.people_registration teacher ON teacher.id=e.actor_id AND teacher.roles=ARRAY['teacher']::text[]
      ORDER BY e.at_ms DESC,e.command_key DESC LIMIT 12`);
    return {...base,overview:counts,canAssignTeacher,appointmentHistory,accountRequestHistory,teachers:teachers.map(t=>({id:t.id,name:t.name,univeracademy_id:t.univeracademy_id,subjects:t.subjects,activeGroupCount:t.activeGroupCount}))};
  }
  if(actor.role==='admin'){
    const multi=await installed(tx);
    const gs=multi
      ? await query(tx,`SELECT r.id,r.name,COALESCE(g.status,'pending') status FROM ua_cabinet.group_requests r
          LEFT JOIN ua_private.groups g ON g.id=r.active_group_id
          WHERE $1::boolean OR EXISTS(SELECT FROM ua_cabinet.group_teachers gt WHERE gt.group_id=r.id AND gt.subject_id=ANY($2::text[]))
          ORDER BY r.created_at,r.id`,[actor.scope.all_groups,actor.scope.subject_ids])
      : await query(tx,`SELECT r.id,r.name,r.subject_id,COALESCE(g.status,'pending') status,${profileNameSql} AS teacher_name FROM ua_cabinet.group_requests r
          LEFT JOIN ua_private.groups g ON g.id=r.active_group_id JOIN ua_private.people p ON p.id=r.teacher_id
          WHERE $1::boolean OR r.subject_id=ANY($2::text[]) ORDER BY r.created_at,r.id`,[actor.scope.all_groups,actor.scope.subject_ids]);
    const byGroup=multi?await teachersByGroup(tx,gs.map(g=>g.id)):null;
    const groups=[];
    for(const g of gs){
      if(multi){
        const teachers=byGroup.get(g.id)??[];
        groups.push({...groupView({...g,teachersForView:teachers,actorSubjectId:null,actorIsSupervisor:false}),teacherName:teachers[0]?.name??null});
      }else groups.push({...groupView(g),teacherName:g.teacher_name});
    }
    return {...base,groups};
  }
  const teacher=actor.role==='teacher',person=actor.personId,multi=teacher&&await installed(tx);
  // A teacher's own request to delete the account lives in the audit trail; nothing is deleted automatically.
  // The teacher types their own ID to confirm the request.
  if(teacher){base.deletionRequested=actor.deletionRequested===true;base.univeracademy_id=actor.cabinetId??null;}
  // Probe the optional relation in the existing group read, not a separate
  // round trip. A relation may be installed between requests; never cache
  // absence across transactions or bypass existing closure markers.
  const closureProbe=tx.earlyCloseAvailable===undefined
    ?",(SELECT to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL) AS closure_installed":"";
  const everyGroup=teacher?(multi
    ? await query(tx,`SELECT r.id,r.name,gt.subject_id,g.status${closureProbe} FROM ua_cabinet.group_requests r
        JOIN ua_private.groups g ON g.id=r.active_group_id
        JOIN ua_cabinet.group_teachers gt ON gt.group_id=r.id AND gt.teacher_id=$1
        JOIN ua_private.staff_group_scope s ON s.person_id=gt.teacher_id AND s.group_id=gt.group_id AND s.revoked_at_ms IS NULL
        JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=gt.teacher_id AND ta.subject_id=gt.subject_id AND ta.approved AND ta.revoked_at_ms IS NULL
        ORDER BY r.created_at,r.id`,[person])
    : await query(tx,`SELECT r.id,r.name,r.subject_id,g.status${closureProbe} FROM ua_cabinet.group_requests r
        JOIN ua_private.groups g ON g.id=r.active_group_id
        JOIN ua_private.staff_group_scope s ON s.group_id=g.id AND s.person_id=r.teacher_id AND s.revoked_at_ms IS NULL
        WHERE r.teacher_id=$1 AND r.subject_id=ANY($2::text[]) ORDER BY r.created_at,r.id`,[person,actor.approvedSubjectIds]))
    : await query(tx,`SELECT r.id,r.name,r.subject_id,g.status${closureProbe} FROM ua_private.memberships m JOIN ua_private.groups g ON g.id=m.affinity_group_id
    JOIN ua_cabinet.group_requests r ON r.active_group_id=g.id WHERE m.person_id=$1 AND m.active`,[person]);
  // A teacher sees every subject teacher of each group, and their own subject and badge.
  if(teacher&&multi){
    const byGroup=await teachersByGroup(tx,everyGroup.map(g=>g.id));
    for(const g of everyGroup){
      g.teachersForView=byGroup.get(g.id)??[];
      g.actorSubjectId=g.subject_id;
      g.actorIsSupervisor=g.teachersForView.some(t=>t.teacherId===person&&t.supervisor===true);
    }
  }
  // Archived groups leave the teacher's working lists; only their finished results stay readable.
  const groups=teacher?everyGroup.filter(g=>g.status==='active'):everyGroup;
  const archivedGroups=teacher?everyGroup.filter(g=>g.status!=='active').map(groupView):[];
  const testRows=teacher?await query(tx,`SELECT v.id,d.title,v.status,d.subject_id "subjectId",(v.wire->>'duration_seconds')::int duration_seconds,
    v.published_snapshot->>'format' AS "publicationTag",v.revision::text AS "publicationRevision",
    v.published_snapshot->'question_count' AS "publicationCount",
    (SELECT COALESCE(sum(CASE WHEN q.record->>'type'='matching' AND jsonb_typeof(q.record#>'{group,items}')='array'
      THEN jsonb_array_length(q.record#>'{group,items}') ELSE 1 END),0)::int
      FROM ua_private.draft_questions q WHERE q.version_id=v.id) "questionCount"
    FROM ua_cabinet.test_owners o JOIN ua_private.test_versions v ON v.id=o.version_id JOIN ua_private.demos d ON d.id=v.demo_id
    WHERE o.teacher_id=$1 AND d.subject_id=ANY($2::text[]) ${await archivedFilter(tx,'v')} ORDER BY v.id`,[person,actor.approvedSubjectIds]):[];
  const tests=testRows.map(({publicationTag,publicationRevision,publicationCount,...row})=>{
    if(!publicationTag)return row;
    const revision=Number(publicationRevision);
    if(publicationTag!=='mixed-exam-publication-v1'||row.status!=='published'||!Number.isSafeInteger(revision)||
      revision<1||String(revision)!==publicationRevision||!Number.isSafeInteger(publicationCount)||
      publicationCount<1||publicationCount>600)return {...row,format:'unsupported'};
    return {...row,format:'mixed-v1',publicationRevision:revision,questionCount:publicationCount};
  });
  if(teacher&&assignmentReady)base.matchingAssignmentEnabled=true;
  // Subject names come from the Owner's list when it exists; otherwise the id stands in, as before.
  // Both cabinets already name physics and mathematics, so the list is read only for any other subject.
  const named=new Map(teacher&&actor.approvedSubjectIds.some(id=>!['physics','math'].includes(id))?(await subjectCatalog(tx)??[]).map(s=>[s.id,s.title]):[]);
  const subjects=teacher?actor.approvedSubjectIds.map(id=>({id,title:named.get(id)??{physics:'Fizika',math:'Matematika'}[id]??id})):[];
  if(teacher&&!everyGroup.length)return {...base,subjects,groups:[],archivedGroups:[],tests,assignments:[],results:[]};
  const ids=everyGroup.map(g=>g.id);
  await expireVisible(tx,person,ids,teacher);
  const closureInstalled=tx.earlyCloseAvailable??(everyGroup[0]?.closure_installed===true);
  const closureColumn=closureInstalled?',c.closed_at_ms::text AS "closedEarlyAt"':'';
  const closureJoin=closureInstalled?'LEFT JOIN ua_cabinet.assignment_early_closures c ON c.assignment_id=a.id':'';
  const assignments=ids.length?await query(tx,`SELECT a.id,a.group_id "groupId",a.version_id "testId",d.title,d.subject_id AS "subjectId",
    a.record#>'{admission,opensAt}' AS "opensAt",a.record#>'{admission,closesAt}' AS "closesAt",a.record#>>'{reviewGate,timezone}' AS timezone,
    a.record->'cancelled' AS cancelled,a.record->>'format' AS format,t.id "attemptId",t.body->>'status' AS status,
    COALESCE(CASE WHEN jsonb_typeof(a.record#>'{published,durationMs}')='number' THEN round((a.record#>>'{published,durationMs}')::numeric/1000) END,
      CASE WHEN jsonb_typeof(v.published_snapshot->'duration_seconds')='number' THEN (v.published_snapshot->>'duration_seconds')::numeric END,
      CASE WHEN jsonb_typeof(v.wire->'duration_seconds')='number' THEN (v.wire->>'duration_seconds')::numeric END)::bigint "durationSeconds",
    COALESCE(CASE WHEN jsonb_typeof(v.published_snapshot->'question_count')='number' THEN (v.published_snapshot->>'question_count')::numeric::bigint END,(SELECT NULLIF(COALESCE(sum(CASE WHEN q.record->>'type'='matching' AND jsonb_typeof(q.record#>'{group,items}')='array'
      THEN jsonb_array_length(q.record#>'{group,items}') ELSE 1 END),0),0)::bigint FROM ua_private.draft_questions q WHERE q.version_id=a.version_id)) "questionCount"${closureColumn}
    FROM ua_private.assignments a ${closureJoin}
    JOIN ua_private.demos d ON d.id=a.demo_id LEFT JOIN ua_private.test_versions v ON v.id=a.version_id LEFT JOIN ua_private.grants gr ON gr.assignment_id=a.id AND gr.person_id=$2
    LEFT JOIN ua_private.memberships m ON m.person_id=gr.person_id LEFT JOIN ua_private.exam_series es ON es.person_id=$2 AND es.demo_id=a.demo_id
    LEFT JOIN ua_private.attempts t ON t.id=es.current_attempt_id AND t.assignment_id=a.id
    WHERE a.group_id=ANY($1::uuid[]) AND (NOT $3::boolean OR d.subject_id=ANY($4::text[]))
      AND ($3::boolean OR(gr.rostered AND m.active AND m.epoch=gr.grant_epoch)) ORDER BY a.id`,[ids,person,teacher,actor.approvedSubjectIds]):[];
  const results=(await query(tx,`SELECT t.id "attemptId",a.id "assignmentId",a.group_id "groupId",d.title,${profileNameSql} AS student_name,r.exact_result,t.body->>'status' AS ended
    FROM ua_private.ordinary_results r JOIN ua_private.attempts t ON t.id=r.attempt_id JOIN ua_private.assignments a ON a.id=t.assignment_id
    JOIN ua_private.demos d ON d.id=a.demo_id JOIN ua_private.people p ON p.id=t.person_id
    WHERE (($3::boolean AND a.group_id=ANY($1::uuid[]) AND d.subject_id=ANY($4::text[])) OR (NOT $3 AND t.person_id=$2)) ORDER BY t.id`,
    [ids,person,teacher,actor.approvedSubjectIds])).map(({student_name,exact_result,ended,...info})=>({
    ...info,studentName:student_name,...(ended==='submitted'||ended==='expired'?{ended}:{}),earned:studentPointsHalfUp1(decodeRatio(exact_result.earned)),maximum:studentPointsHalfUp1(decodeRatio(exact_result.maximum)),
    percentage:candidateHalfUp2(decodeRatio(exact_result.percentage))}));
  if(!teacher){
    // A student's card names the subject: the Owner's list when it exists, else the two known names.
    const known=new Map([['physics','Fizika'],['math','Matematika'],['mathematics','Matematika']]);
    if(assignments.some(a=>a.subjectId&&!known.has(a.subjectId)))
      for(const s of await subjectCatalog(tx)??[])known.set(s.id,s.title);
    // A student without a group also sees the bot invitations addressed to them that are still open and unused
    // (newest per group), so the cabinet can accept one without the Telegram message. Absent when there are none.
    const invites=groups.length?[]:(await query(tx,`SELECT DISTINCT ON (i.group_id) d.token,r.name AS "groupName",
        ${profileNameSql} AS "teacherName",(extract(epoch FROM i.expires_at)*1000)::bigint AS "expiresAt"
      FROM ua_cabinet.invites i JOIN ua_cabinet.invite_delivery d ON d.invite_digest=i.digest
      JOIN ua_private.groups g ON g.id=i.group_id AND g.status='active'
      JOIN ua_cabinet.group_requests r ON r.active_group_id=g.id
      JOIN ua_private.people p ON p.id=i.created_by
      WHERE i.recipient_id=$1 AND i.expires_at>clock_timestamp()
        AND NOT EXISTS(SELECT FROM ua_cabinet.redemptions x WHERE x.invite_digest=i.digest AND x.student_id=$1)
      ORDER BY i.group_id,i.expires_at DESC`,[person])).map(row=>({...row,expiresAt:Number(row.expiresAt)}));
    // Tahlil button: the test window of the student's own result has closed.
    const analysed=results.length?new Set((await query(tx,`SELECT t.id::text FROM ua_private.attempts t
      JOIN ua_private.assignments a ON a.id=t.assignment_id
      WHERE t.id=ANY($1::uuid[]) AND t.person_id=$2 AND (a.record#>>'{admission,closesAt}')::numeric<=extract(epoch FROM clock_timestamp())*1000`,
      [results.map(r=>r.attemptId),person])).map(r=>r.id)):new Set();
    return {...base,univeracademy_id:actor.cabinetId,group:groups.length?groupView(groups[0]):null,serverNow:tx.now,
      ...(invites.length?{invites}:{}),
      assignments:assignments.filter(({format})=>!format||matchingDashboard&&format==='mixed-assignment-v1')
        .map(({cancelled,format,durationSeconds,questionCount,subjectId,closedEarlyAt,...row})=>({...row,...(format?{format:'mixed-v1'}:{}),
          subjectId:subjectId??null,subjectName:subjectId?(known.get(subjectId)??subjectId):null,
          ...positive('durationSeconds',durationSeconds),...positive('questionCount',questionCount),
          status:studentAssignmentStatus(row,tx.now,row.status,cancelled||Object.hasOwn(positive('closedEarlyAt',closedEarlyAt),'closedEarlyAt'))})),
      results:results.map(r=>analysed.has(r.attemptId)?{...r,analysisAvailable:true}:r)};
  }
  const members=await query(tx,`SELECT m.affinity_group_id,${profileNameSql} AS name,p.univeracademy_id FROM ua_private.people_registration p
    JOIN ua_private.memberships m ON m.person_id=p.id WHERE p.enabled AND m.active AND m.affinity_group_id=ANY($1::uuid[]) ORDER BY p.id`,[groups.map(g=>g.id)]);
  const rosters=new Map();
  for(const {affinity_group_id,name,univeracademy_id} of members){
    if(!rosters.has(affinity_group_id))rosters.set(affinity_group_id,[]);
    rosters.get(affinity_group_id).push({name,univeracademy_id});
  }
  return {...base,subjects,groups:groups.map(g=>({...groupView(g),members:rosters.get(g.id)??[]})),archivedGroups,
    tests,assignments:assignments.map(({attemptId,status,cancelled,format,durationSeconds,questionCount,closedEarlyAt,...a})=>({...a,...positive('closedEarlyAt',closedEarlyAt)})),results};
}
