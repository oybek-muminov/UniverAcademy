-- Required channels list (Owner-managed). Apply after platform-settings 001; PostgreSQL 17. Touches no stored row.
-- Adds the setting key required_channels (0..10 public channels) beside channel_gate and default_test_minutes.
-- No row or an empty list = no channel requirement (the old Worker channel is no longer used).
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.platform_settings.002',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regclass('ua_cabinet.platform_settings') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with platform-settings 001 and a database operator'; END IF;
 IF to_regprocedure('ua_cabinet.valid_required_channels(jsonb)') IS NOT NULL THEN RAISE EXCEPTION 'Required channels already installed'; END IF;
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

-- A list of public Telegram channels: 0..10 entries {"username":"@name","title":"..."}, usernames unique (case-insensitive).
CREATE FUNCTION ua_cabinet.valid_required_channels(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
 SELECT CASE WHEN jsonb_typeof(v)<>'array' OR jsonb_array_length(v)>10 THEN false ELSE
  NOT EXISTS(SELECT FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e)<>'object'
    OR (SELECT count(*) FROM jsonb_object_keys(e))<>2
    OR jsonb_typeof(e->'username')<>'string' OR jsonb_typeof(e->'title')<>'string'
    OR NOT (e->>'username') ~ '^@[A-Za-z][A-Za-z0-9_]{4,31}$'
    OR char_length(e->>'title') NOT BETWEEN 1 AND 128)
  AND (SELECT count(DISTINCT lower(e->>'username')) FROM jsonb_array_elements(v) e)=jsonb_array_length(v) END
$fn$;
REVOKE ALL ON FUNCTION ua_cabinet.valid_required_channels(jsonb) FROM PUBLIC;

DO $op$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='ua_cabinet.platform_settings'::regclass AND contype='c' LOOP
  EXECUTE format('ALTER TABLE ua_cabinet.platform_settings DROP CONSTRAINT %I',c.conname); END LOOP;
END $op$;
ALTER TABLE ua_cabinet.platform_settings
 ADD CONSTRAINT platform_settings_key_check CHECK (key IN ('channel_gate','default_test_minutes','required_channels')),
 ADD CONSTRAINT platform_settings_value_check CHECK (CASE key
   WHEN 'channel_gate' THEN jsonb_typeof(value)='boolean'
   WHEN 'default_test_minutes' THEN jsonb_typeof(value)='number' AND CASE WHEN value::text ~ '^[0-9]{1,4}$' THEN value::text::int BETWEEN 1 AND 1440 ELSE false END
   WHEN 'required_channels' THEN ua_cabinet.valid_required_channels(value)
   ELSE false END),
 ADD CONSTRAINT platform_settings_set_at_ms_check CHECK (set_at_ms>0);

CREATE OR REPLACE FUNCTION ua_cabinet.owner_set_platform_setting(p_actor uuid, p_key text, p_value jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_key IS NULL OR p_value IS NULL OR p_key NOT IN ('channel_gate','default_test_minutes','required_channels')
    OR (p_key='channel_gate' AND jsonb_typeof(p_value)<>'boolean')
    OR (p_key='default_test_minutes' AND NOT (jsonb_typeof(p_value)='number'
        AND CASE WHEN p_value::text ~ '^[0-9]{1,4}$' THEN p_value::text::int BETWEEN 1 AND 1440 ELSE false END))
    OR (p_key='required_channels' AND NOT ua_cabinet.valid_required_channels(p_value))
  THEN RAISE EXCEPTION 'SETTING_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO ua_cabinet.platform_settings(key,value,set_by,set_at_ms)
  VALUES(p_key,p_value,p_actor,(extract(epoch FROM clock_timestamp())*1000)::bigint)
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,set_by=EXCLUDED.set_by,set_at_ms=EXCLUDED.set_at_ms;
 PERFORM set_config('ua.assign_actor','',true);
END $fn$;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.platform_settings_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
