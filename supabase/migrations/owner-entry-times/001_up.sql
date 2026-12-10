-- Owner entry times. Apply after owner-subjects; PostgreSQL 17. Additive only.
-- One guarded function gives the signed-in Owner, per person, only the first and the last sign-in time,
-- taken from the existing (never deleted) sign-in traces. The traces themselves (their digests) are never returned,
-- and the cabinet server still cannot read those tables.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.owner_entry_times.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_subjects_require_owner(uuid)') IS NULL THEN RAISE EXCEPTION 'Expected managed cabinet with owner-subjects and a database operator'; END IF;
 IF to_regprocedure('ua_cabinet.owner_entry_times(uuid)') IS NOT NULL THEN RAISE EXCEPTION 'Owner entry times already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.owner_entry_times_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- Readable by the function owner only while the function has switched this on for its own statement.
CREATE POLICY owner_entry_times_init ON ua_private.init_data_replays FOR SELECT TO ua_owner
 USING (current_setting('ua.owner_entry_times',true)='yes');
CREATE POLICY owner_entry_times_clerk ON ua_private.clerk_exchange_replays FOR SELECT TO ua_owner
 USING (current_setting('ua.owner_entry_times',true)='yes');

CREATE FUNCTION ua_cabinet.owner_entry_times(p_actor uuid) RETURNS TABLE(person_id uuid, first_ms bigint, last_ms bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 PERFORM set_config('ua.owner_entry_times','yes',true);
 RETURN QUERY SELECT x.person_id, min(x.at)::bigint, max(x.at)::bigint FROM (
   SELECT r.person_id, r.consumed_at_ms::bigint AS at FROM ua_private.init_data_replays r
   UNION ALL SELECT r.person_id, r.consumed_at_ms::bigint FROM ua_private.clerk_exchange_replays r) x
  WHERE x.person_id IS NOT NULL GROUP BY x.person_id;
 PERFORM set_config('ua.owner_entry_times','',true);
 PERFORM set_config('ua.assign_actor','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_entry_times(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_entry_times(uuid) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.owner_entry_times_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
