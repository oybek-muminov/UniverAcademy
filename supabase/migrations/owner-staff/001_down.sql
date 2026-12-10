-- Withdraw the Owner staff commands. Drain Owner-site transactions first. Changes already made stay as they are
-- (stopped students stay stopped, removed teachers stay students); only the four functions and their policies go.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.owner_staff.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regprocedure('ua_cabinet.owner_remove_teacher(uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'Expected installed owner staff commands'; END IF;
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
DROP FUNCTION ua_cabinet.owner_change_teacher_subject(uuid,uuid,text);
DROP FUNCTION ua_cabinet.owner_remove_teacher(uuid,uuid);
DROP FUNCTION ua_cabinet.owner_release_teacher(uuid,uuid,uuid);
DROP FUNCTION ua_cabinet.owner_set_student_enabled(uuid,uuid,boolean);
DROP FUNCTION ua_cabinet.owner_staff_require_teacher(uuid);
DROP FUNCTION ua_cabinet.owner_staff_done();
DROP FUNCTION ua_cabinet.owner_staff_name(uuid,uuid);
DROP POLICY owner_staff_people_read ON ua_private.people;
DROP POLICY owner_staff_student_toggle ON ua_private.people;
DROP POLICY owner_staff_teacher_to_student ON ua_private.people;
DROP POLICY owner_staff_access_read ON ua_private.staff_access;
DROP POLICY owner_staff_access_delete ON ua_private.staff_access;
DROP POLICY owner_staff_approval_read ON ua_private.teacher_subject_approvals;
DROP POLICY owner_staff_approval_delete ON ua_private.teacher_subject_approvals;
DROP POLICY owner_staff_approval_insert ON ua_private.teacher_subject_approvals;
DROP POLICY owner_staff_subject_read ON ua_private.staff_subject_scope;
DROP POLICY owner_staff_subject_delete ON ua_private.staff_subject_scope;
DROP POLICY owner_staff_subject_insert ON ua_private.staff_subject_scope;
DROP POLICY owner_staff_group_read ON ua_private.staff_group_scope;
DROP POLICY owner_staff_group_close ON ua_private.staff_group_scope;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.owner_staff_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
