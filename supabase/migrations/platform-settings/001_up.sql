-- Platform settings the Owner changes from the cabinet. Apply after owner-subjects; PostgreSQL 17. Additive only.
-- Two settings, each optional (no row = the server's own default):
--   channel_gate          boolean   whether a returning student must be in the Telegram channel (channel itself stays in Worker settings)
--   default_test_minutes  1..1440   duration of a new test whose file gives none
-- The cabinet server and the Telegram delivery login read them; only owner_set_platform_setting() writes.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.platform_settings.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_subjects_require_owner(uuid)') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with owner-subjects and a database operator'; END IF;
 IF to_regclass('ua_cabinet.platform_settings') IS NOT NULL THEN RAISE EXCEPTION 'Platform settings already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.platform_settings_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

CREATE TABLE ua_cabinet.platform_settings(
 key text COLLATE "C" PRIMARY KEY CHECK (key IN ('channel_gate','default_test_minutes')),
 value jsonb NOT NULL CHECK (CASE key
   WHEN 'channel_gate' THEN jsonb_typeof(value)='boolean'
   WHEN 'default_test_minutes' THEN jsonb_typeof(value)='number' AND CASE WHEN value::text ~ '^[0-9]{1,4}$' THEN value::text::int BETWEEN 1 AND 1440 ELSE false END
   ELSE false END),
 set_by uuid NOT NULL,
 set_at_ms bigint NOT NULL CHECK (set_at_ms>0));
GRANT SELECT ON ua_cabinet.platform_settings TO ua_cabinet_stage, ua_cabinet_delivery;

CREATE FUNCTION ua_cabinet.owner_set_platform_setting(p_actor uuid, p_key text, p_value jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_key IS NULL OR p_value IS NULL OR p_key NOT IN ('channel_gate','default_test_minutes')
    OR (p_key='channel_gate' AND jsonb_typeof(p_value)<>'boolean')
    OR (p_key='default_test_minutes' AND NOT (jsonb_typeof(p_value)='number'
        AND CASE WHEN p_value::text ~ '^[0-9]{1,4}$' THEN p_value::text::int BETWEEN 1 AND 1440 ELSE false END))
  THEN RAISE EXCEPTION 'SETTING_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO ua_cabinet.platform_settings(key,value,set_by,set_at_ms)
  VALUES(p_key,p_value,p_actor,(extract(epoch FROM clock_timestamp())*1000)::bigint)
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,set_by=EXCLUDED.set_by,set_at_ms=EXCLUDED.set_at_ms;
 PERFORM set_config('ua.assign_actor','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_set_platform_setting(uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_set_platform_setting(uuid,text,jsonb) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.platform_settings_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
