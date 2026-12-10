-- Withdraw Owner subjects. Drain Owner-site transactions first. Teachers already appointed keep their role and subject;
-- only the subject list, its two functions and its two policies are removed. owner-assign stays installed.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.owner_subjects.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regclass('ua_cabinet.subjects') IS NULL THEN RAISE EXCEPTION 'Expected installed owner subjects'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.owner_subjects_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;
DROP FUNCTION ua_cabinet.owner_assign_teacher_subject(uuid,uuid,text);
DROP FUNCTION ua_cabinet.owner_add_subject(uuid,text,text);
DROP FUNCTION ua_cabinet.owner_subjects_require_owner(uuid);
DROP POLICY owner_subjects_approval_insert ON ua_private.teacher_subject_approvals;
DROP POLICY owner_subjects_scope_insert ON ua_private.staff_subject_scope;
DROP TABLE ua_cabinet.subjects;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.owner_subjects_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
