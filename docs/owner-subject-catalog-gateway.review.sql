-- Review only. Do not apply as a migration.
-- S1 SHA256 001536021f2aebf80291ead0b26b8d3a2d6d74d221a90c5b3bd434b536ec8e97.
-- Reference blobs: 7d77dd5378a15e35dc4b9f458a2d24c95b99a12c, 15e2089c1e4a116de4adfa5da43726843320868d,
-- 5886e4af176c83183a63268f3624e6b68e75dda0, 39b995d337dda754b00e482211c41cfb68746239.
-- Execution HOLD: inverse lock order in privileged identity/admin writers and exact baseline ACL need review.
BEGIN;
CREATE ROLE ua_subject_gateway LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE ua_subject_gateway_caller NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT ua_subject_gateway_caller TO ua_subject_gateway WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
CREATE ROLE ua_subject_gateway_definer NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT USAGE ON SCHEMA ua_cabinet TO ua_subject_gateway_caller, ua_subject_gateway_definer;
GRANT USAGE ON SCHEMA ua_private TO ua_subject_gateway_definer;
GRANT EXECUTE ON FUNCTION ua_private.lock_clerk_identity(text,text), ua_private.lock_people(uuid[])
  TO ua_subject_gateway_definer;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_add_subject(uuid,uuid,text,text) TO ua_subject_gateway_definer;

CREATE FUNCTION ua_cabinet.owner_add_subject_for_clerk(p_issuer text,p_subject text,p_expected_actor uuid,p_key uuid,p_id text,p_title text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $gateway$
DECLARE first_mapping record; checked_mapping record; actor uuid; person_count integer; result jsonb;
BEGIN
  IF session_user <> 'ua_subject_gateway' OR current_setting('transaction_isolation') <> 'read committed'
      OR NOT coalesce(p_issuer ~ '^https://[A-Za-z0-9.-]+$' AND p_subject ~ '^user_[A-Za-z0-9]+$'
                      AND p_subject !~ '[[:space:]]' AND p_issuer !~ '[[:space:]]',false)
      OR p_expected_actor IS NULL OR char_length(p_issuer)>255 OR char_length(p_subject)>255 THEN
    RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  -- Issuer and subject come only from the backend's verified signed/live session.
  -- Under the restricted alphabet, this produces the exact JS JSON.stringify identity lock key.
  PERFORM pg_advisory_xact_lock(1430348620,hashtext('['||to_json(p_issuer)::text||','||to_json(p_subject)::text||']'));
  PERFORM set_config('ua.phase','auth',true),set_config('ua.person_id','',true),
    set_config('ua.person_ids','[]',true),set_config('ua.telegram_id','',true),
    set_config('ua.clerk_issuer',p_issuer,true),set_config('ua.clerk_subject',p_subject,true);
  SELECT * INTO STRICT first_mapping FROM ua_private.lock_clerk_identity(p_issuer,p_subject);
  IF first_mapping.enabled IS DISTINCT FROM true OR first_mapping.person_id IS DISTINCT FROM p_expected_actor THEN
    RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  actor:=first_mapping.person_id;
  PERFORM set_config('ua.person_id',actor::text,true),set_config('ua.person_ids',jsonb_build_array(actor)::text,true);
  SELECT count(*)::int INTO person_count FROM ua_private.lock_people(ARRAY[actor]) AS locked WHERE locked.id=actor;
  IF person_count<>1 THEN RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM set_config('ua.person_id','',true),set_config('ua.person_ids','[]',true);
  SELECT * INTO STRICT checked_mapping FROM ua_private.lock_clerk_identity(p_issuer,p_subject);
  IF checked_mapping.enabled IS DISTINCT FROM true OR checked_mapping.person_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM set_config('ua.person_id',actor::text,true),set_config('ua.person_ids',jsonb_build_array(actor)::text,true),
    set_config('ua.phase','domain',true);
  result:=ua_cabinet.owner_add_subject(actor,p_key,p_id,p_title);
  PERFORM set_config('ua.phase','deny',true),set_config('ua.person_id','',true),
    set_config('ua.person_ids','[]',true),set_config('ua.telegram_id','',true),
    set_config('ua.clerk_issuer','',true),set_config('ua.clerk_subject','',true);
  RETURN result;
EXCEPTION WHEN no_data_found OR too_many_rows THEN
  RAISE EXCEPTION 'SUBJECT_GATEWAY_FORBIDDEN' USING ERRCODE='42501';
END;
$gateway$;
ALTER FUNCTION ua_cabinet.owner_add_subject_for_clerk(text,text,uuid,uuid,text,text) OWNER TO ua_subject_gateway_definer;
REVOKE ALL ON FUNCTION ua_cabinet.owner_add_subject_for_clerk(text,text,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_add_subject_for_clerk(text,text,uuid,uuid,text,text) TO ua_subject_gateway_caller;
-- Caller must use SET LOCAL ROLE on the dedicated physical lease; session_user remains the dedicated login.
-- Intentionally non-installable review source. Complete exact effective ACL/default ACL/ownership
-- assertions and independent lock-order proof before proposing any separate executable artifact.
ROLLBACK;
