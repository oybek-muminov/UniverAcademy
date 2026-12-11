-- Withdraw group teachers. The old code falls back to the creator stored in group_requests.
-- The scope rows and supervisor rows the backfill wrote stay: they match what the old code assumes.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.group_teachers.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regclass('ua_cabinet.group_teachers') IS NULL
  THEN RAISE EXCEPTION 'Expected installed group teachers'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.group_teachers_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

DROP FUNCTION ua_cabinet.owner_retire_teacherless_group(uuid,uuid);
DROP FUNCTION ua_cabinet.owner_clear_group_supervisor(uuid,uuid);
DROP FUNCTION ua_cabinet.owner_set_group_supervisor_multi(uuid,uuid,uuid);
DROP FUNCTION ua_cabinet.owner_detach_group_teacher(uuid,uuid,uuid);
DROP FUNCTION ua_cabinet.owner_attach_group_teacher(uuid,uuid,uuid);

DROP POLICY owner_group_teacher_group_read ON ua_private.groups;
DROP POLICY owner_retire_group_read ON ua_private.groups;
DROP POLICY owner_retire_group_update ON ua_private.groups;
DROP POLICY owner_retire_group_delete ON ua_private.groups;
DROP POLICY owner_retire_member_read ON ua_private.memberships;
DROP POLICY owner_retire_assignment_read ON ua_private.assignments;
DROP POLICY owner_retire_assignment_delete ON ua_private.assignments;
DROP POLICY owner_retire_grant_delete ON ua_private.grants;
DROP POLICY owner_retire_attempt_read ON ua_private.attempts;
DROP POLICY owner_retire_scope_delete ON ua_private.staff_group_scope;
DROP POLICY owner_staff_group_insert ON ua_private.staff_group_scope;
DROP POLICY owner_staff_group_reopen ON ua_private.staff_group_scope;
DROP POLICY owner_group_teacher_scope_read ON ua_private.staff_group_scope;

DROP POLICY group_teachers_owner_all ON ua_cabinet.group_teachers;
DROP POLICY group_teachers_delivery_read ON ua_cabinet.group_teachers;
DROP POLICY group_teachers_creator_insert ON ua_cabinet.group_teachers;
DROP POLICY group_teachers_stage_read ON ua_cabinet.group_teachers;
REVOKE ALL ON ua_cabinet.group_teachers FROM ua_cabinet_stage,ua_cabinet_delivery;
DROP TABLE ua_cabinet.group_teachers;

DROP POLICY group_supervisors_owner_all ON ua_cabinet.group_supervisors;
DROP POLICY group_supervisors_delivery_read ON ua_cabinet.group_supervisors;
DROP POLICY group_supervisors_creator_insert ON ua_cabinet.group_supervisors;
DROP POLICY group_supervisors_stage_read ON ua_cabinet.group_supervisors;
REVOKE INSERT ON ua_cabinet.group_supervisors FROM ua_cabinet_stage;
REVOKE SELECT ON ua_cabinet.group_supervisors FROM ua_cabinet_delivery;
ALTER TABLE ua_cabinet.group_supervisors NO FORCE ROW LEVEL SECURITY;
ALTER TABLE ua_cabinet.group_supervisors DISABLE ROW LEVEL SECURITY;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.group_teachers_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
