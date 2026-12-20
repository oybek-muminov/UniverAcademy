-- Candidate only. Do not apply without operator review and coordinated runtime rollout.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.assignment_early_close.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  THEN RAISE EXCEPTION 'Expected cabinet database operator'; END IF;
 IF to_regclass('ua_cabinet.assignment_early_closures') IS NOT NULL THEN RAISE EXCEPTION 'Already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.early_close_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;
CREATE TABLE ua_cabinet.assignment_early_closures(
 assignment_id uuid PRIMARY KEY REFERENCES ua_private.assignments(id) ON DELETE CASCADE,
 closed_at_ms bigint NOT NULL CHECK (closed_at_ms>0));
REVOKE ALL ON ua_cabinet.assignment_early_closures FROM PUBLIC;
GRANT SELECT,INSERT ON ua_cabinet.assignment_early_closures TO ua_cabinet_stage;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.early_close_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
