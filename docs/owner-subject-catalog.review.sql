-- REVIEW ONLY. No production migration or runtime EXECUTE grant.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND rolsuper)
    OR to_regclass('ua_cabinet.subject_catalog') IS NOT NULL
    OR to_regrole('ua_subject_catalog_definer') IS NOT NULL THEN
    RAISE EXCEPTION 'SUBJECT_CATALOG_PREFLIGHT';
  END IF;
  IF EXISTS (SELECT 1 FROM ua_private.staff_subject_scope WHERE lower(btrim(subject_id)) IN ('math','mathematics'))
    OR EXISTS (SELECT 1 FROM ua_private.teacher_subject_approvals WHERE lower(btrim(subject_id)) IN ('math','mathematics')) THEN
    RAISE EXCEPTION 'SUBJECT_CATALOG_MATH_ALIAS_REVIEW';
  END IF;
END;
$preflight$;
CREATE ROLE ua_subject_catalog_definer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA ua_cabinet, ua_private TO ua_subject_catalog_definer;
CREATE TABLE ua_cabinet.subject_catalog (
  subject_id text COLLATE "C" PRIMARY KEY CHECK (subject_id ~ '^[a-z][a-z0-9-]{0,39}$' AND subject_id <> 'mathematics'),
  title text COLLATE "C" NOT NULL CHECK (title = btrim(title) AND title ~ '^[A-Za-z][A-Za-z0-9 ''-]{0,63}$'),
  title_key text COLLATE "C" GENERATED ALWAYS AS (lower(title)) STORED UNIQUE,
  CHECK ((subject_id = 'math') = (title_key = 'matematika'))
);
INSERT INTO ua_cabinet.subject_catalog(subject_id,title) VALUES ('physics','Fizika');
CREATE TABLE ua_cabinet.subject_catalog_add_receipt (
  actor uuid NOT NULL, command_key uuid NOT NULL, subject_id text NOT NULL REFERENCES ua_cabinet.subject_catalog(subject_id),
  title text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(actor,command_key), UNIQUE(subject_id)
);
REVOKE ALL ON ua_cabinet.subject_catalog, ua_cabinet.subject_catalog_add_receipt FROM PUBLIC, ua_cabinet_stage, ua_api_login;
GRANT INSERT(subject_id,title) ON ua_cabinet.subject_catalog TO ua_subject_catalog_definer;
GRANT SELECT(actor,command_key,subject_id,title), INSERT(actor,command_key,subject_id,title) ON ua_cabinet.subject_catalog_add_receipt TO ua_subject_catalog_definer;
-- PostgreSQL requires UPDATE privilege/policy for row locks. WITH CHECK false forbids actual updates.
GRANT SELECT(id,enabled,roles), UPDATE(id) ON ua_private.people TO ua_subject_catalog_definer;
GRANT SELECT(person_id,approved), UPDATE(person_id) ON ua_private.staff_access TO ua_subject_catalog_definer;
CREATE POLICY subject_catalog_people_read ON ua_private.people FOR SELECT TO ua_subject_catalog_definer
 USING (id::text=current_setting('ua.person_id',true));
CREATE POLICY subject_catalog_people_lock ON ua_private.people FOR UPDATE TO ua_subject_catalog_definer
 USING (id::text=current_setting('ua.person_id',true)) WITH CHECK (false);
CREATE POLICY subject_catalog_access_read ON ua_private.staff_access FOR SELECT TO ua_subject_catalog_definer
 USING (person_id::text=current_setting('ua.person_id',true));
CREATE POLICY subject_catalog_access_lock ON ua_private.staff_access FOR UPDATE TO ua_subject_catalog_definer
 USING (person_id::text=current_setting('ua.person_id',true)) WITH CHECK (false);
CREATE FUNCTION ua_cabinet.owner_add_subject(p_actor uuid,p_key uuid,p_id text,p_title text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE prior record; canonical_title text;
BEGIN
  IF p_actor IS NULL OR current_setting('ua.phase',true) IS DISTINCT FROM 'domain'
    OR current_setting('ua.person_id',true) IS DISTINCT FROM p_actor::text THEN
    RAISE EXCEPTION 'SUBJECT_CATALOG_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'SUBJECT_CATALOG_ISOLATION' USING ERRCODE='25001';
  END IF;
  PERFORM p.id FROM ua_private.people p WHERE p.id=p_actor AND p.enabled AND p.roles=ARRAY['owner']::text[] FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUBJECT_CATALOG_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM a.person_id FROM ua_private.staff_access a WHERE a.person_id=p_actor AND a.approved FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUBJECT_CATALOG_FORBIDDEN' USING ERRCODE='42501'; END IF;
  canonical_title := btrim(p_title);
  IF p_key IS NULL OR p_id IS NULL OR canonical_title IS NULL
    OR p_id COLLATE "C" !~ '^[a-z][a-z0-9-]{0,39}$' OR p_id='mathematics'
    OR canonical_title COLLATE "C" !~ '^[A-Za-z][A-Za-z0-9 ''-]{0,63}$'
    OR ((p_id='math') <> (lower(canonical_title COLLATE "C")='matematika')) THEN
    RAISE EXCEPTION 'SUBJECT_CATALOG_INPUT' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ua.subject_catalog:'||p_actor::text||':'||p_key::text,0));
  SELECT r.subject_id,r.title INTO prior FROM ua_cabinet.subject_catalog_add_receipt r WHERE r.actor=p_actor AND r.command_key=p_key;
  IF FOUND THEN
    IF prior.subject_id<>p_id OR lower(prior.title COLLATE "C")<>lower(canonical_title COLLATE "C") THEN
      RAISE EXCEPTION 'SUBJECT_CATALOG_KEY_CONFLICT' USING ERRCODE='23505';
    END IF;
    RETURN jsonb_build_object('subjectId',prior.subject_id,'title',prior.title);
  END IF;
  INSERT INTO ua_cabinet.subject_catalog(subject_id,title) VALUES(p_id,canonical_title) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'SUBJECT_CATALOG_DUPLICATE' USING ERRCODE='23505'; END IF;
  INSERT INTO ua_cabinet.subject_catalog_add_receipt(actor,command_key,subject_id,title) VALUES(p_actor,p_key,p_id,canonical_title);
  RETURN jsonb_build_object('subjectId',p_id,'title',canonical_title);
END;
$fn$;
ALTER FUNCTION ua_cabinet.owner_add_subject(uuid,uuid,text,text) OWNER TO ua_subject_catalog_definer;
REVOKE ALL ON FUNCTION ua_cabinet.owner_add_subject(uuid,uuid,text,text) FROM PUBLIC, ua_cabinet_stage, ua_api_login;
COMMIT;
