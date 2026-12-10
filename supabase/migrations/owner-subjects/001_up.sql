-- Owner subjects. Apply after owner-assign; PostgreSQL 17. Additive only: nothing existing is changed or removed.
-- 1) ua_cabinet.subjects — the subject list. It starts with the one subject the data already uses (physics).
-- 2) ua_cabinet.owner_add_subject() — the signed-in Owner adds one subject.
-- 3) ua_cabinet.owner_assign_teacher_subject() — the same guarded appointment as owner_assign_teacher(), for any listed subject.
--    The old physics-only function and its policies stay as they are.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.owner_subjects.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_assign_teacher(uuid,uuid,text)') IS NULL THEN RAISE EXCEPTION 'Expected managed cabinet with owner-assign and a database operator'; END IF;
 IF to_regclass('ua_cabinet.subjects') IS NOT NULL THEN RAISE EXCEPTION 'Owner subjects already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.owner_subjects_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

CREATE TABLE ua_cabinet.subjects(
 id text COLLATE "C" PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{0,39}$'),
 title text NOT NULL CHECK (title=btrim(title) AND char_length(title) BETWEEN 2 AND 40 AND title !~ '[[:cntrl:]]'),
 title_key text GENERATED ALWAYS AS (lower(title)) STORED UNIQUE,
 created_by uuid REFERENCES ua_private.people(id),
 created_at timestamptz NOT NULL DEFAULT now());
INSERT INTO ua_cabinet.subjects(id,title) VALUES('physics','Fizika');
-- The server reads the list; only the function below adds to it.
GRANT SELECT ON ua_cabinet.subjects TO ua_cabinet_stage;

-- Appointing in a listed subject. These are new permissive policies beside the physics-only ones, bound to the
-- table owner (the function owner) and open only for the one person the function names.
CREATE POLICY owner_subjects_approval_insert ON ua_private.teacher_subject_approvals FOR INSERT TO ua_owner
 WITH CHECK (person_id::text=current_setting('ua.assign_target',true) AND approved AND revoked_at_ms IS NULL
  AND subject_id IN (SELECT s.id FROM ua_cabinet.subjects s));
CREATE POLICY owner_subjects_scope_insert ON ua_private.staff_subject_scope FOR INSERT TO ua_owner
 WITH CHECK (person_id::text=current_setting('ua.assign_target',true) AND revoked_at_ms IS NULL
  AND subject_id IN (SELECT s.id FROM ua_cabinet.subjects s));

-- The Owner check, shared by both functions: only inside the signed-in Owner's own domain transaction.
-- It reads through owner-assign's existing actor policies (ua.assign_actor).
CREATE FUNCTION ua_cabinet.owner_subjects_require_owner(p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF current_setting('ua.phase',true) IS DISTINCT FROM 'domain' OR p_actor IS NULL
    OR current_setting('ua.person_id',true) IS DISTINCT FROM p_actor::text
  THEN RAISE EXCEPTION 'ASSIGN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM set_config('ua.assign_actor',p_actor::text,true);
 IF NOT EXISTS(SELECT FROM ua_private.people p JOIN ua_private.staff_access a ON a.person_id=p.id
    WHERE p.id=p_actor AND p.enabled AND p.roles=ARRAY['owner']::text[] AND a.approved)
  THEN RAISE EXCEPTION 'ASSIGN_FORBIDDEN' USING ERRCODE='42501'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_subjects_require_owner(uuid) FROM PUBLIC;

CREATE FUNCTION ua_cabinet.owner_add_subject(p_actor uuid, p_id text, p_title text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_id IS NULL OR p_id COLLATE "C" !~ '^[a-z][a-z0-9-]{0,39}$' OR p_title IS NULL OR p_title<>btrim(p_title)
    OR char_length(p_title) NOT BETWEEN 2 AND 40 OR p_title ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'SUBJECT_INVALID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM ua_cabinet.subjects s WHERE s.id=p_id OR s.title_key=lower(p_title))
  THEN RAISE EXCEPTION 'SUBJECT_DUPLICATE' USING ERRCODE='23505'; END IF;
 INSERT INTO ua_cabinet.subjects(id,title,created_by) VALUES(p_id,p_title,p_actor);
 PERFORM set_config('ua.assign_actor','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_add_subject(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_add_subject(uuid,text,text) TO ua_cabinet_stage;

-- Same checks and writes as owner_assign_teacher(), except the subject may be any listed one.
CREATE FUNCTION ua_cabinet.owner_assign_teacher_subject(p_actor uuid, p_target uuid, p_subject text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE target record; changed integer;
BEGIN
 IF p_target IS NULL OR p_actor=p_target THEN RAISE EXCEPTION 'ASSIGN_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_subject IS NULL OR NOT EXISTS(SELECT FROM ua_cabinet.subjects s WHERE s.id=p_subject)
  THEN RAISE EXCEPTION 'ASSIGN_SUBJECT_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM set_config('ua.assign_target',p_target::text,true);
 SELECT p.enabled,p.roles,(p.profile->'registration_complete')='true'::jsonb AS complete,
        EXISTS(SELECT FROM ua_private.memberships m WHERE m.person_id=p.id AND m.active) AS grouped
   INTO target FROM ua_private.people p WHERE p.id=p_target;
 IF NOT FOUND OR NOT target.enabled THEN RAISE EXCEPTION 'ASSIGN_TARGET_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 IF target.roles IS DISTINCT FROM ARRAY['student']::text[] THEN RAISE EXCEPTION 'ASSIGN_TARGET_NOT_STUDENT' USING ERRCODE='P0001'; END IF;
 IF target.complete IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'ASSIGN_TARGET_INCOMPLETE' USING ERRCODE='P0001'; END IF;
 IF target.grouped THEN RAISE EXCEPTION 'ASSIGN_TARGET_IN_GROUP' USING ERRCODE='P0001'; END IF;
 UPDATE ua_private.people SET roles=ARRAY['teacher']::text[] WHERE id=p_target AND enabled AND roles=ARRAY['student']::text[];
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'ASSIGN_TARGET_NOT_STUDENT' USING ERRCODE='P0001'; END IF;
 INSERT INTO ua_private.staff_access(person_id,approved,manage_roster,manage_content,all_groups,all_subjects)
  VALUES(p_target,true,false,false,false,false);
 INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved,revoked_at_ms) VALUES(p_target,p_subject,true,NULL);
 INSERT INTO ua_private.staff_subject_scope(person_id,subject_id,revoked_at_ms) VALUES(p_target,p_subject,NULL);
 PERFORM set_config('ua.assign_actor','',true);
 PERFORM set_config('ua.assign_target','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_assign_teacher_subject(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_assign_teacher_subject(uuid,uuid,text) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.owner_subjects_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
