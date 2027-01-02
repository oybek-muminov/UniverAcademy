// One place for the three-part group rule: a group_teachers row, an open staff_group_scope row and an
// approved subject. Before the group-teachers migration the old behaviour is kept: the creator of the
// group is its one subject teacher and its default supervisor.
const query=async(tx,sql,values=[])=>(await tx.client.query({text:sql,values})).rows;
const installedCache=new WeakMap();
const createCache=new WeakMap();
// Remembered per database like the test-archive check in teacher-staging-content.mjs: "yes" for good,
// "not yet" for half a minute, so a freshly applied migration is picked up without a restart.
const installedByDb=new Map();
export async function installed(tx){
  if(installedCache.has(tx))return installedCache.get(tx);
  const where=[tx.client?.host,tx.client?.port,tx.client?.database].join('/'),known=installedByDb.get(where),at=Date.now();
  let ready=known?.ready===true||known!==undefined&&at-known.at<30000?known.ready:undefined;
  if(ready===undefined){
    const [row]=await query(tx,"SELECT to_regclass('ua_cabinet.group_teachers') IS NOT NULL AS installed");
    ready=row.installed;
    installedByDb.set(where,{ready,at});
  }
  installedCache.set(tx,ready);
  return ready;
}
// The Owner may open a group only after 002 lets group_requests carry no creator and no subject.
export async function ownerCreateReady(tx){
  if(createCache.has(tx))return createCache.get(tx);
  const [row]=await query(tx,`SELECT to_regclass('ua_cabinet.group_teachers') IS NOT NULL
    AND to_regprocedure('ua_cabinet.owner_create_group(uuid,text)') IS NOT NULL
    AND NOT (SELECT attnotnull FROM pg_attribute WHERE attrelid='ua_cabinet.group_requests'::regclass
      AND attname='teacher_id' AND NOT attisdropped) AS ready`);
  createCache.set(tx,row.ready===true);
  return row.ready===true;
}
const nameSql="NULLIF(btrim(concat_ws(' ',p.profile->>'first_name',p.profile->>'last_name')),'')";
const activeSql='(s.revoked_at_ms IS NULL AND ta.approved AND ta.revoked_at_ms IS NULL)';
// A teacher's rows in one group with the subject, display name, live-access flag and supervisor badge.
export async function teachersOf(tx,groupId){
  if(!await installed(tx)){
    const rows=await query(tx,`SELECT r.teacher_id AS "teacherId",r.subject_id AS "subjectId",${nameSql} AS name,
      (s.revoked_at_ms IS NULL AND ta.approved AND ta.revoked_at_ms IS NULL) AS active,
      (COALESCE(gs.teacher_id,r.teacher_id)=r.teacher_id) AS supervisor
      FROM ua_cabinet.group_requests r
      LEFT JOIN ua_private.people_registration p ON p.id=r.teacher_id
      LEFT JOIN ua_private.staff_group_scope s ON s.person_id=r.teacher_id AND s.group_id=r.id
      LEFT JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=r.teacher_id AND ta.subject_id=r.subject_id
      LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=r.id
      WHERE r.id=$1 AND r.active_group_id=r.id`,[groupId]);
    return rows;
  }
  return query(tx,`SELECT ${teacherRowsSql} WHERE t.group_id=$1 ORDER BY t.subject_id,t.teacher_id`,[groupId]);
}
const teacherRowsSql=`t.teacher_id AS "teacherId",t.subject_id AS "subjectId",${nameSql} AS name,
    ${activeSql} AS active,
    (gs.teacher_id=t.teacher_id AND ${activeSql}) AS supervisor
    FROM ua_cabinet.group_teachers t
    LEFT JOIN ua_private.people_registration p ON p.id=t.teacher_id
    LEFT JOIN ua_private.staff_group_scope s ON s.person_id=t.teacher_id AND s.group_id=t.group_id
    LEFT JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=t.teacher_id AND ta.subject_id=t.subject_id
    LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=t.group_id`;
// Call after installed(tx), using only group IDs from the actor's scoped read.
export async function teachersByGroup(tx,groupIds){
  const groups=new Map();
  if(!groupIds.length)return groups;
  const rows=await query(tx,`SELECT t.group_id AS "groupId",${teacherRowsSql}
    WHERE t.group_id=ANY($1::uuid[]) ORDER BY t.group_id,t.subject_id,t.teacher_id`,[groupIds]);
  for(const {groupId,...teacher} of rows){
    if(!groups.has(groupId))groups.set(groupId,[]);
    groups.get(groupId).push(teacher);
  }
  return groups;
}
// The actor's role in this group: null when any of the three conditions fails.
export async function roleIn(tx,groupId,teacherId){
  if(!await installed(tx)){
    const [row]=await query(tx,`SELECT r.subject_id AS "subjectId",
      (COALESCE(gs.teacher_id,r.teacher_id)=r.teacher_id) AS supervisor
      FROM ua_cabinet.group_requests r
      JOIN ua_private.staff_group_scope s ON s.person_id=r.teacher_id AND s.group_id=r.id AND s.revoked_at_ms IS NULL
      JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=r.teacher_id AND ta.subject_id=r.subject_id
        AND ta.approved AND ta.revoked_at_ms IS NULL
      LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=r.id
      WHERE r.id=$1 AND r.teacher_id=$2 AND r.active_group_id=r.id`,[groupId,teacherId]);
    return row??null;
  }
  const [row]=await query(tx,`SELECT t.subject_id AS "subjectId",(gs.teacher_id=t.teacher_id) AS supervisor
    FROM ua_cabinet.group_teachers t
    JOIN ua_private.staff_group_scope s ON s.person_id=t.teacher_id AND s.group_id=t.group_id AND s.revoked_at_ms IS NULL
    JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=t.teacher_id AND ta.subject_id=t.subject_id
      AND ta.approved AND ta.revoked_at_ms IS NULL
    LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=t.group_id
    WHERE t.group_id=$1 AND t.teacher_id=$2`,[groupId,teacherId]);
  return row??null;
}
export async function subjectTeacher(tx,groupId,subjectId){
  if(!await installed(tx)){
    const [row]=await query(tx,`SELECT r.teacher_id FROM ua_cabinet.group_requests r
      JOIN ua_private.staff_group_scope s ON s.person_id=r.teacher_id AND s.group_id=r.id AND s.revoked_at_ms IS NULL
      JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=r.teacher_id AND ta.subject_id=r.subject_id
        AND ta.approved AND ta.revoked_at_ms IS NULL
      WHERE r.id=$1 AND r.active_group_id=r.id AND r.subject_id=$2`,[groupId,subjectId]);
    return row?.teacher_id??null;
  }
  const [row]=await query(tx,`SELECT t.teacher_id FROM ua_cabinet.group_teachers t
    JOIN ua_private.staff_group_scope s ON s.person_id=t.teacher_id AND s.group_id=t.group_id AND s.revoked_at_ms IS NULL
    JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=t.teacher_id AND ta.subject_id=t.subject_id
      AND ta.approved AND ta.revoked_at_ms IS NULL
    WHERE t.group_id=$1 AND t.subject_id=$2`,[groupId,subjectId]);
  return row?.teacher_id??null;
}
// A supervisor must still be an attached, approved teacher; otherwise the group has none.
export async function supervisorOf(tx,groupId){
  if(!await installed(tx)){
    const [row]=await query(tx,`SELECT COALESCE(gs.teacher_id,r.teacher_id) AS teacher_id
      FROM ua_cabinet.group_requests r LEFT JOIN ua_cabinet.group_supervisors gs ON gs.group_id=r.id
      WHERE r.id=$1 AND r.active_group_id=r.id`,[groupId]);
    return row?.teacher_id??null;
  }
  const [row]=await query(tx,`SELECT gs.teacher_id FROM ua_cabinet.group_supervisors gs
    WHERE gs.group_id=$1`,[groupId]);
  if(!row)return null;
  return (await roleIn(tx,groupId,row.teacher_id))?row.teacher_id:null;
}
// Groups where the teacher currently teaches, through the three-part rule.
export async function teacherGroupIds(tx,teacherId){
  if(!await installed(tx)){
    return (await query(tx,`SELECT r.id FROM ua_cabinet.group_requests r
      JOIN ua_private.staff_group_scope s ON s.person_id=r.teacher_id AND s.group_id=r.id AND s.revoked_at_ms IS NULL
      JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=r.teacher_id AND ta.subject_id=r.subject_id
        AND ta.approved AND ta.revoked_at_ms IS NULL
      WHERE r.teacher_id=$1 AND r.active_group_id=r.id ORDER BY r.id`,[teacherId])).map(r=>r.id);
  }
  return (await query(tx,`SELECT t.group_id AS id FROM ua_cabinet.group_teachers t
    JOIN ua_private.staff_group_scope s ON s.person_id=t.teacher_id AND s.group_id=t.group_id AND s.revoked_at_ms IS NULL
    JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=t.teacher_id AND ta.subject_id=t.subject_id
      AND ta.approved AND ta.revoked_at_ms IS NULL
    WHERE t.teacher_id=$1 ORDER BY t.group_id`,[teacherId])).map(r=>r.id);
}
// Subjects in the group: every attached teacher's subject. Before the migration the request has one.
export async function subjectIdsOf(tx,groupId){
  if(!await installed(tx)){
    return (await query(tx,'SELECT subject_id FROM ua_cabinet.group_requests WHERE id=$1 AND subject_id IS NOT NULL',[groupId])).map(r=>r.subject_id);
  }
  return (await query(tx,'SELECT subject_id FROM ua_cabinet.group_teachers WHERE group_id=$1 ORDER BY subject_id',[groupId])).map(r=>r.subject_id);
}
// During creation the creator is registered in their own subject and is the first supervisor.
export async function registerCreator(tx,groupId,teacherId,subjectId){
  if(!await installed(tx))return;
  await query(tx,`INSERT INTO ua_cabinet.group_teachers(group_id,teacher_id,subject_id,set_by,set_at_ms)
    VALUES($1,$2,$3,$2,(extract(epoch FROM clock_timestamp())*1000)::bigint) ON CONFLICT DO NOTHING`,[groupId,teacherId,subjectId]);
  await query(tx,`INSERT INTO ua_cabinet.group_supervisors(group_id,teacher_id,set_by,set_at_ms)
    VALUES($1,$2,$2,(extract(epoch FROM clock_timestamp())*1000)::bigint) ON CONFLICT (group_id) DO NOTHING`,[groupId,teacherId]);
}
