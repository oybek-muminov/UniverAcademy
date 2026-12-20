-- Text feedback, opt-in only. No dashboard queries, no background jobs, no raw login data.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.feedback.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regclass('ua_private.people') IS NULL OR NOT has_column_privilege('ua_owner','ua_private.people','id','REFERENCES')
  OR to_regprocedure('ua_cabinet.owner_subjects_require_owner(uuid)') IS NULL
  THEN RAISE EXCEPTION 'Expected cabinet owner and database operator'; END IF;
 IF to_regclass('ua_cabinet.feedback') IS NOT NULL THEN RAISE EXCEPTION 'Feedback already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.feedback_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;
CREATE TABLE ua_cabinet.feedback(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 person_id uuid NOT NULL REFERENCES ua_private.people(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('student','teacher')),
 category text NOT NULL CHECK(category IN ('problem','suggestion','other')),
 message text NOT NULL CHECK(char_length(message) BETWEEN 1 AND 1000 AND octet_length(message)<=4000),
 request_digest text NOT NULL CHECK(request_digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
 created_at_ms bigint NOT NULL CHECK(created_at_ms>0),
 reviewed_at_ms bigint CHECK(reviewed_at_ms>=created_at_ms),
 UNIQUE(person_id,request_digest)
);
CREATE INDEX feedback_person_recent ON ua_cabinet.feedback(person_id,created_at_ms DESC);
CREATE INDEX feedback_page_order ON ua_cabinet.feedback(created_at_ms DESC,id DESC);
ALTER TABLE ua_cabinet.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE ua_cabinet.feedback FORCE ROW LEVEL SECURITY;
CREATE POLICY feedback_function_owner ON ua_cabinet.feedback TO ua_owner USING (true) WITH CHECK(true);
REVOKE ALL ON ua_cabinet.feedback FROM PUBLIC,ua_cabinet_stage,ua_api_login,ua_cabinet_delivery;
DO $acl$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
  EXECUTE format('REVOKE ALL ON ua_cabinet.feedback FROM %I',r);
 END LOOP;
END $acl$;

-- actorFor in the runtime independently checks current enabled role and teacher subject approval.
CREATE FUNCTION ua_cabinet.feedback_require_actor(p_actor uuid,p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE previous text := coalesce(current_setting('ua.assign_actor',true),'');
BEGIN
 IF p_actor IS NULL OR p_role IS NULL OR p_role NOT IN ('student','teacher','owner') OR current_setting('ua.phase',true) IS DISTINCT FROM 'domain'
 OR current_setting('ua.person_id',true) IS DISTINCT FROM p_actor::text
 OR current_setting('ua.person_ids',true) IS DISTINCT FROM jsonb_build_array(p_actor)::text
 THEN RAISE EXCEPTION 'FEEDBACK_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM set_config('ua.assign_actor',p_actor::text,true);
 IF NOT EXISTS(SELECT FROM ua_private.people p WHERE p.id=p_actor AND p.enabled AND p.roles=ARRAY[p_role]::text[]
    AND (p_role<>'student' OR p.profile->'registration_complete'='true'::jsonb))
 OR (p_role<>'student' AND NOT EXISTS(SELECT FROM ua_private.staff_access a WHERE a.person_id=p_actor AND a.approved))
 THEN RAISE EXCEPTION 'FEEDBACK_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM set_config('ua.assign_actor',previous,true);
END $fn$;

CREATE FUNCTION ua_cabinet.submit_feedback(p_actor uuid,p_role text,p_category text,p_message text,p_digest text) RETURNS TABLE(outcome text,report_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE previous ua_cabinet.feedback%ROWTYPE; created uuid; at_ms bigint;
BEGIN
 IF p_role IS NULL OR p_role NOT IN ('student','teacher') THEN RAISE EXCEPTION 'FEEDBACK_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ua_cabinet.feedback_require_actor(p_actor,p_role);
 IF p_category IS NULL OR p_category NOT IN ('problem','suggestion','other') OR p_message IS NULL
  OR char_length(p_message) NOT BETWEEN 1 AND 1000 OR octet_length(p_message)>4000 OR btrim(p_message)=''
  OR p_digest IS NULL OR p_digest COLLATE "C" !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'FEEDBACK_INVALID' USING ERRCODE='22023'; END IF;
 -- One actor at a time, retries before the bounded quota check.
 PERFORM pg_advisory_xact_lock(hashtextextended('ua.feedback.actor:'||p_actor::text,0));
 SELECT * INTO previous FROM ua_cabinet.feedback WHERE person_id=p_actor AND request_digest=p_digest;
 IF FOUND THEN
  IF previous.role<>p_role OR previous.category<>p_category OR previous.message<>p_message
  THEN RETURN QUERY SELECT 'conflict'::text,NULL::uuid; RETURN; END IF;
  RETURN QUERY SELECT 'ok'::text,previous.id; RETURN;
 END IF;
 at_ms := floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF (SELECT count(*) FROM (SELECT 1 FROM ua_cabinet.feedback WHERE person_id=p_actor AND created_at_ms>at_ms-3600000 LIMIT 5) recent)>=5
 THEN RETURN QUERY SELECT 'limited'::text,NULL::uuid; RETURN; END IF;
 INSERT INTO ua_cabinet.feedback(person_id,role,category,message,request_digest,created_at_ms)
 VALUES(p_actor,p_role,p_category,p_message,p_digest,at_ms) RETURNING id INTO created;
 RETURN QUERY SELECT 'ok'::text,created;
END $fn$;

CREATE FUNCTION ua_cabinet.owner_list_feedback(p_actor uuid,p_after uuid)
RETURNS TABLE(id uuid,person_id uuid,role text,category text,message text,created_at_ms bigint,reviewed_at_ms bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE cursor_ms bigint;
BEGIN
 PERFORM ua_cabinet.feedback_require_actor(p_actor,'owner');
 IF p_after IS NOT NULL THEN
  SELECT f.created_at_ms INTO cursor_ms FROM ua_cabinet.feedback f WHERE f.id=p_after;
  IF NOT FOUND THEN RAISE EXCEPTION 'FEEDBACK_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 END IF;
 RETURN QUERY SELECT f.id,f.person_id,f.role,f.category,f.message,f.created_at_ms,f.reviewed_at_ms
 FROM ua_cabinet.feedback f WHERE p_after IS NULL OR (f.created_at_ms,f.id)<(cursor_ms,p_after)
 ORDER BY f.created_at_ms DESC,f.id DESC LIMIT 26;
END $fn$;

CREATE FUNCTION ua_cabinet.owner_review_feedback(p_actor uuid,p_id uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE answer bigint;
BEGIN
 PERFORM ua_cabinet.feedback_require_actor(p_actor,'owner');
 UPDATE ua_cabinet.feedback f SET reviewed_at_ms=coalesce(f.reviewed_at_ms,greatest(f.created_at_ms,floor(extract(epoch FROM clock_timestamp())*1000)::bigint))
 WHERE f.id=p_id RETURNING f.reviewed_at_ms INTO answer;
 IF NOT FOUND THEN RAISE EXCEPTION 'FEEDBACK_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 RETURN answer;
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.feedback_require_actor(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ua_cabinet.submit_feedback(uuid,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ua_cabinet.owner_list_feedback(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION ua_cabinet.owner_review_feedback(uuid,uuid) FROM PUBLIC;
DO $acl$ DECLARE r text; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','ua_api_login','ua_cabinet_delivery','ua_cabinet_stage') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION ua_cabinet.feedback_require_actor(uuid,text),ua_cabinet.submit_feedback(uuid,text,text,text,text),ua_cabinet.owner_list_feedback(uuid,uuid),ua_cabinet.owner_review_feedback(uuid,uuid) FROM %I',r);
 END LOOP;
END $acl$;
GRANT EXECUTE ON FUNCTION ua_cabinet.submit_feedback(uuid,text,text,text,text),ua_cabinet.owner_list_feedback(uuid,uuid),ua_cabinet.owner_review_feedback(uuid,uuid) TO ua_cabinet_stage;
DO $$ BEGIN
 IF has_table_privilege('ua_cabinet_stage','ua_cabinet.feedback','SELECT,INSERT,UPDATE,DELETE') OR has_function_privilege('ua_cabinet_stage','ua_cabinet.feedback_require_actor(uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected direct feedback permission'; END IF;
END $$;
RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.feedback_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
