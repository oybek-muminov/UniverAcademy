import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {query,uuid} from './teacher-staging-content.mjs';

// Candidate-only: the production composition intentionally does not pass this option.
// Existing unmodified schema must never expose the controls.
export async function openGroupsReady(tx){
  // Check the two optional columns and closure table together, once per transaction.
  const [features]=await query(tx,`SELECT EXISTS (
      SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('ua_cabinet.group_requests')
        AND attname='self_join_open' AND NOT attisdropped AND atttypid='boolean'::regtype AND attnotnull
      AND has_column_privilege(current_user,attrelid,attname,'SELECT')
        AND has_column_privilege(current_user,attrelid,attname,'UPDATE')
    ) AND to_regclass('ua_cabinet.group_teachers') IS NOT NULL
      AND to_regclass('ua_cabinet.group_supervisors') IS NOT NULL
      AND to_regclass('ua_cabinet.subjects') IS NOT NULL AS ok,
    EXISTS (
      SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('ua_cabinet.group_requests')
        AND attname='self_join_description' AND NOT attisdropped AND atttypid='text'::regtype AND attnotnull
        AND has_column_privilege(current_user,attrelid,attname,'SELECT')
        AND has_column_privilege(current_user,attrelid,attname,'UPDATE')
    ) AS description,
    to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL AS closures`);
  tx.earlyCloseAvailable=features.closures===true;
  tx.openGroupDescriptionReady=features.description===true;
  return features.ok===true&&tx.earlyCloseAvailable;
}
export async function listOpenGroups(tx,actor,{after=null}={}){
  if(after!==null&&!uuid(after))fail('VALIDATION_ERROR',422);
  const [m]=await query(tx,`SELECT m.active,m.affinity_group_id,p.profile->>'active_group_id' AS profile_group FROM ua_private.memberships m
    JOIN ua_private.people_registration p ON p.id=m.person_id WHERE m.person_id=$1 AND p.enabled
      AND p.roles=ARRAY['student']::text[] AND p.profile->'registration_complete'='true'::jsonb`,[actor.personId]);
  if(!m||m.active||m.affinity_group_id!==null||m.profile_group!==null)fail('GROUP_MEMBERSHIP_CONFLICT',409);
  const description=tx.openGroupDescriptionReady;
  const result=await query(tx,`SELECT r.id,r.name,${description?'r.self_join_description AS description,':''}
    (SELECT count(*)::int FROM ua_private.memberships m WHERE m.affinity_group_id=r.id AND m.active) AS "memberCount",
    COALESCE(teacher.rows,'[]'::jsonb) AS teachers,COALESCE(subject.rows,'[]'::jsonb) AS subjects
    FROM ua_cabinet.group_requests r JOIN ua_private.groups g ON g.id=r.id
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('name',t.name,'subjectId',t.subject_id) ORDER BY t.subject_id,t.name) rows
      FROM (SELECT DISTINCT concat_ws(' ',nullif(p.profile->>'first_name',''),nullif(p.profile->>'last_name','')) AS name,gt.subject_id
        FROM ua_cabinet.group_teachers gt JOIN ua_private.people_registration p ON p.id=gt.teacher_id AND p.enabled AND p.roles=ARRAY['teacher']::text[]
        JOIN ua_private.staff_access sa ON sa.person_id=p.id AND sa.approved
        JOIN ua_private.staff_group_scope sc ON sc.person_id=p.id AND sc.group_id=r.id AND sc.revoked_at_ms IS NULL
        JOIN ua_private.teacher_subject_approvals a ON a.person_id=p.id AND a.subject_id=gt.subject_id AND a.approved AND a.revoked_at_ms IS NULL
        WHERE gt.group_id=r.id) t) teacher ON true
    LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id',s.id,'title',s.title) ORDER BY s.id) rows
      FROM ua_cabinet.subjects s WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(teacher.rows,'[]'::jsonb)) t WHERE t->>'subjectId'=s.id)) subject ON true
    WHERE r.active_group_id=r.id AND g.status='active' AND r.self_join_open=true AND ($1::uuid IS NULL OR r.id>$1::uuid)
    ORDER BY r.id LIMIT 26`,[after]);
  const groups=result.slice(0,25);
  return {groups,nextAfter:result.length>groups.length?groups.at(-1).id:null};
}
export async function projectOpenGroups(tx,role,action,data){
  if(role==='student'&&action==='dashboard')return {...data,openGroupsEnabled:true};
  if(!['teacher','owner'].includes(role)||!Array.isArray(data?.groups))return data;
  const visible=data.groups.filter(g=>g.status==='active'&&(role==='owner'||g.iAmSupervisor===true)).map(g=>g.id);
  if(!visible.length)return data;
  const description=tx.openGroupDescriptionReady;
  const rows=await query(tx,`SELECT id,self_join_open${description?',self_join_description':''} FROM ua_cabinet.group_requests WHERE id=ANY($1::uuid[])`,[visible]);
  const state=new Map(rows.map(r=>[r.id,{selfJoinOpen:r.self_join_open,...(description?{selfJoinDescription:r.self_join_description}:{})}]));
  return {...data,groups:data.groups.map(g=>state.has(g.id)?{...g,...state.get(g.id)}:g)};
}
