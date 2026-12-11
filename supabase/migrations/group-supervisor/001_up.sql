-- Group supervisor (nazoratchi). Apply after owner-staff; PostgreSQL 17. Additive only.
-- Each group has one supervising teacher: by default the teacher who opened it (group_requests.teacher_id).
-- Only an Owner's change is stored here. It is a badge only: no access, role or scope changes with it.
-- The cabinet server reads the list and writes it only through owner_set_group_supervisor().
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.group_supervisor.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_staff_name(uuid,uuid)') IS NULL
  OR to_regprocedure('ua_cabinet.owner_staff_require_teacher(uuid)') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with owner-staff and a database operator'; END IF;
 IF to_regclass('ua_cabinet.group_supervisors') IS NOT NULL THEN RAISE EXCEPTION 'Group supervisor already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.group_supervisor_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- People are not referenced: resets and account removal keep working; a stale id simply shows no badge.
CREATE TABLE ua_cabinet.group_supervisors(
 group_id uuid PRIMARY KEY REFERENCES ua_cabinet.group_requests(id) ON DELETE CASCADE,
 teacher_id uuid NOT NULL,
 set_by uuid NOT NULL,
 set_at_ms bigint NOT NULL CHECK (set_at_ms>0));
GRANT SELECT ON ua_cabinet.group_supervisors TO ua_cabinet_stage;

-- An active group and an enabled teacher of that group's subject; the same teacher again is refused.
CREATE FUNCTION ua_cabinet.owner_set_group_supervisor(p_actor uuid, p_group uuid, p_teacher uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE g_subject text; g_current uuid;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_teacher);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 SELECT r.subject_id,COALESCE(s.teacher_id,r.teacher_id) INTO g_subject,g_current
  FROM ua_cabinet.group_requests r LEFT JOIN ua_cabinet.group_supervisors s ON s.group_id=r.id
  WHERE r.id=p_group AND r.active_group_id IS NOT NULL FOR UPDATE OF r;
 IF g_subject IS NULL THEN RAISE EXCEPTION 'SUPERVISOR_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM ua_cabinet.owner_staff_require_teacher(p_teacher);
 IF NOT EXISTS(SELECT FROM ua_private.teacher_subject_approvals t WHERE t.person_id=p_teacher AND t.subject_id=g_subject
    AND t.approved AND t.revoked_at_ms IS NULL) THEN RAISE EXCEPTION 'SUPERVISOR_SUBJECT' USING ERRCODE='P0001'; END IF;
 IF g_current=p_teacher THEN RAISE EXCEPTION 'SUPERVISOR_UNCHANGED' USING ERRCODE='P0001'; END IF;
 INSERT INTO ua_cabinet.group_supervisors(group_id,teacher_id,set_by,set_at_ms)
  VALUES(p_group,p_teacher,p_actor,(extract(epoch FROM clock_timestamp())*1000)::bigint)
  ON CONFLICT (group_id) DO UPDATE SET teacher_id=EXCLUDED.teacher_id,set_by=EXCLUDED.set_by,set_at_ms=EXCLUDED.set_at_ms;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_set_group_supervisor(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_set_group_supervisor(uuid,uuid,uuid) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.group_supervisor_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
