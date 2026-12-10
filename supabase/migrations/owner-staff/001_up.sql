-- Owner staff and access commands. Apply after owner-assign and owner-subjects; PostgreSQL 17. Additive only.
-- Four guarded functions, each callable by the cabinet server only inside the signed-in Owner's own transaction:
--   owner_set_student_enabled(actor, student, enabled)   — stop or reopen one student's access (enabled flag only)
--   owner_release_teacher(actor, teacher, group)          — close one teacher's access to one group (history kept)
--   owner_remove_teacher(actor, teacher)                  — the reverse of owner_assign_teacher(): back to student
--   owner_change_teacher_subject(actor, teacher, subject) — a teacher with no group moves to another listed subject
-- Business checks the server already owns (no running test, no open assignment) stay in the server.
-- The new row policies bind only ua_owner (the function owner) and open for exactly the one person (and group)
-- named by settings the functions write after the Owner check.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.owner_staff.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_subjects_require_owner(uuid)') IS NULL
  OR to_regprocedure('ua_cabinet.owner_assign_teacher(uuid,uuid,text)') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with owner-assign, owner-subjects and a database operator'; END IF;
 IF to_regprocedure('ua_cabinet.owner_remove_teacher(uuid,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Owner staff commands already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.owner_staff_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- One named person (ua.staff_target) and, for a release, one named group (ua.staff_group).
CREATE POLICY owner_staff_people_read ON ua_private.people FOR SELECT TO ua_owner
 USING (id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_student_toggle ON ua_private.people FOR UPDATE TO ua_owner
 USING (id::text=current_setting('ua.staff_target',true) AND roles=ARRAY['student']::text[])
 WITH CHECK (id::text=current_setting('ua.staff_target',true) AND roles=ARRAY['student']::text[]);
CREATE POLICY owner_staff_teacher_to_student ON ua_private.people FOR UPDATE TO ua_owner
 USING (id::text=current_setting('ua.staff_target',true) AND roles=ARRAY['teacher']::text[] AND current_setting('ua.staff_remove',true)='yes')
 WITH CHECK (id::text=current_setting('ua.staff_target',true) AND roles=ARRAY['student']::text[]);
CREATE POLICY owner_staff_access_read ON ua_private.staff_access FOR SELECT TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_access_delete ON ua_private.staff_access FOR DELETE TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true) AND current_setting('ua.staff_remove',true)='yes'
  AND NOT manage_roster AND NOT manage_content AND NOT all_groups AND NOT all_subjects);
CREATE POLICY owner_staff_approval_read ON ua_private.teacher_subject_approvals FOR SELECT TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_approval_delete ON ua_private.teacher_subject_approvals FOR DELETE TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_approval_insert ON ua_private.teacher_subject_approvals FOR INSERT TO ua_owner
 WITH CHECK (person_id::text=current_setting('ua.staff_target',true) AND approved AND revoked_at_ms IS NULL
  AND subject_id IN (SELECT s.id FROM ua_cabinet.subjects s));
CREATE POLICY owner_staff_subject_read ON ua_private.staff_subject_scope FOR SELECT TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_subject_delete ON ua_private.staff_subject_scope FOR DELETE TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
CREATE POLICY owner_staff_subject_insert ON ua_private.staff_subject_scope FOR INSERT TO ua_owner
 WITH CHECK (person_id::text=current_setting('ua.staff_target',true) AND revoked_at_ms IS NULL
  AND subject_id IN (SELECT s.id FROM ua_cabinet.subjects s));
CREATE POLICY owner_staff_group_read ON ua_private.staff_group_scope FOR SELECT TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true));
-- Closing access only: an open row may become closed, never the reverse; the group is the named one or, on removal, any.
CREATE POLICY owner_staff_group_close ON ua_private.staff_group_scope FOR UPDATE TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true) AND revoked_at_ms IS NULL
  AND (group_id::text=current_setting('ua.staff_group',true) OR current_setting('ua.staff_remove',true)='yes'))
 WITH CHECK (person_id::text=current_setting('ua.staff_target',true) AND revoked_at_ms IS NOT NULL);

CREATE FUNCTION ua_cabinet.owner_staff_name(p_actor uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF p_target IS NULL OR p_actor=p_target THEN RAISE EXCEPTION 'ASSIGN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 PERFORM set_config('ua.staff_target',p_target::text,true);
 PERFORM set_config('ua.staff_group','',true);
 PERFORM set_config('ua.staff_remove','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_staff_name(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION ua_cabinet.owner_staff_done() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM set_config('ua.staff_target','',true); PERFORM set_config('ua.staff_group','',true);
 PERFORM set_config('ua.staff_remove','',true); PERFORM set_config('ua.assign_actor','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_staff_done() FROM PUBLIC;

-- A teacher: enabled, role exactly teacher, an approved teacher access row without any staff powers.
CREATE FUNCTION ua_cabinet.owner_staff_require_teacher(p_target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT EXISTS(SELECT FROM ua_private.people p JOIN ua_private.staff_access a ON a.person_id=p.id
    WHERE p.id=p_target AND p.enabled AND p.roles=ARRAY['teacher']::text[]
      AND NOT a.manage_roster AND NOT a.manage_content AND NOT a.all_groups AND NOT a.all_subjects)
  THEN RAISE EXCEPTION 'STAFF_TARGET_NOT_TEACHER' USING ERRCODE='P0001'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_staff_require_teacher(uuid) FROM PUBLIC;

CREATE FUNCTION ua_cabinet.owner_set_student_enabled(p_actor uuid, p_target uuid, p_enabled boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE changed integer;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_target);
 IF p_enabled IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 UPDATE ua_private.people SET enabled=p_enabled WHERE id=p_target AND roles=ARRAY['student']::text[];
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'STAFF_TARGET_NOT_STUDENT' USING ERRCODE='P0001'; END IF;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_set_student_enabled(uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_set_student_enabled(uuid,uuid,boolean) TO ua_cabinet_stage;

CREATE FUNCTION ua_cabinet.owner_release_teacher(p_actor uuid, p_target uuid, p_group uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE changed integer;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_target);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM set_config('ua.staff_group',p_group::text,true);
 UPDATE ua_private.staff_group_scope SET revoked_at_ms=(extract(epoch FROM clock_timestamp())*1000)::bigint
  WHERE person_id=p_target AND group_id=p_group AND revoked_at_ms IS NULL;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'STAFF_NOT_IN_GROUP' USING ERRCODE='P0002'; END IF;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_release_teacher(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_release_teacher(uuid,uuid,uuid) TO ua_cabinet_stage;

-- Back to a student: role, then the teacher access, subjects and subject scope go; group access is closed (history kept).
CREATE FUNCTION ua_cabinet.owner_remove_teacher(p_actor uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE changed integer;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_target);
 PERFORM ua_cabinet.owner_staff_require_teacher(p_target);
 PERFORM set_config('ua.staff_remove','yes',true);
 UPDATE ua_private.staff_group_scope SET revoked_at_ms=(extract(epoch FROM clock_timestamp())*1000)::bigint
  WHERE person_id=p_target AND revoked_at_ms IS NULL;
 DELETE FROM ua_private.staff_subject_scope WHERE person_id=p_target;
 DELETE FROM ua_private.teacher_subject_approvals WHERE person_id=p_target;
 DELETE FROM ua_private.staff_access WHERE person_id=p_target;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'STAFF_TARGET_NOT_TEACHER' USING ERRCODE='P0001'; END IF;
 -- The stored profile must mirror the roles column (people_profile_shape).
 UPDATE ua_private.people SET roles=ARRAY['student']::text[],profile=jsonb_set(profile,'{roles}','["student"]'::jsonb)
  WHERE id=p_target AND enabled AND roles=ARRAY['teacher']::text[];
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'STAFF_TARGET_NOT_TEACHER' USING ERRCODE='P0001'; END IF;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_remove_teacher(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_remove_teacher(uuid,uuid) TO ua_cabinet_stage;

-- Only a teacher with no group (open or waiting): the old subject's tests stay in that subject.
CREATE FUNCTION ua_cabinet.owner_change_teacher_subject(p_actor uuid, p_target uuid, p_subject text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_target);
 PERFORM ua_cabinet.owner_staff_require_teacher(p_target);
 IF p_subject IS NULL OR NOT EXISTS(SELECT FROM ua_cabinet.subjects s WHERE s.id=p_subject)
  THEN RAISE EXCEPTION 'ASSIGN_SUBJECT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM ua_cabinet.group_requests r WHERE r.teacher_id=p_target AND (r.active_group_id IS NULL
     OR EXISTS(SELECT FROM ua_private.staff_group_scope s WHERE s.person_id=p_target AND s.group_id=r.active_group_id AND s.revoked_at_ms IS NULL)))
  THEN RAISE EXCEPTION 'STAFF_HAS_GROUPS' USING ERRCODE='P0001'; END IF;
 DELETE FROM ua_private.staff_subject_scope WHERE person_id=p_target;
 DELETE FROM ua_private.teacher_subject_approvals WHERE person_id=p_target;
 INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved,revoked_at_ms) VALUES(p_target,p_subject,true,NULL);
 INSERT INTO ua_private.staff_subject_scope(person_id,subject_id,revoked_at_ms) VALUES(p_target,p_subject,NULL);
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_change_teacher_subject(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_change_teacher_subject(uuid,uuid,text) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.owner_staff_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
