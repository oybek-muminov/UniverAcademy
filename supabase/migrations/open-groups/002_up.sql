-- Additive group description; existing public/private states remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF to_regclass('ua_cabinet.group_requests') IS NULL OR to_regclass('ua_cabinet.group_teachers') IS NULL
   OR to_regclass('ua_cabinet.group_supervisors') IS NULL OR to_regclass('ua_cabinet.subjects') IS NULL
   OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('ua_cabinet.group_requests')
     AND attname='self_join_open' AND NOT attisdropped AND atttypid='boolean'::regtype AND attnotnull) THEN
   RAISE EXCEPTION 'Open groups require the current cabinet group and subject schema';
 END IF;
END $$;
SELECT pg_advisory_xact_lock(hashtextextended('ua.open_groups.002',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT relowner FROM pg_class WHERE oid=to_regclass('ua_cabinet.group_requests')) IS DISTINCT FROM 'ua_owner'::regrole::oid
  THEN RAISE EXCEPTION 'Expected managed cabinet group table and a database operator'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.open_groups_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;
ALTER TABLE ua_cabinet.group_requests ADD COLUMN self_join_description text NOT NULL DEFAULT '' CHECK (char_length(self_join_description)<=500);
GRANT UPDATE(self_join_description) ON ua_cabinet.group_requests TO ua_cabinet_stage;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.open_groups_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
