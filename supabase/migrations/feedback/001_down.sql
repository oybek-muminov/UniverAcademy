-- Disable UA_FEEDBACK_ENABLED before any rollback. Never discard saved reports.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.feedback.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regclass('ua_cabinet.feedback') IS NULL THEN RAISE EXCEPTION 'Expected installed feedback'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
  THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.feedback_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;
LOCK TABLE ua_cabinet.feedback IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM ua_cabinet.feedback LIMIT 1) THEN RAISE EXCEPTION 'Feedback contains reports; keep table and disable flag'; END IF; END $$;
DROP FUNCTION ua_cabinet.owner_review_feedback(uuid,uuid),ua_cabinet.owner_list_feedback(uuid,uuid),ua_cabinet.submit_feedback(uuid,text,text,text,text),ua_cabinet.feedback_require_actor(uuid,text);
DROP TABLE ua_cabinet.feedback;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.feedback_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
