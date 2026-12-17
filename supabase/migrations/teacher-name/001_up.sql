-- Teacher name. Apply after owner-subjects; PostgreSQL 17. Additive only.
-- One guarded function lets a signed-in, approved teacher change only their own first and last name.
-- The cabinet server still cannot write ua_private.people: roles, access and every other field stay out of reach.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.teacher_name.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_subjects_require_owner(uuid)') IS NULL THEN RAISE EXCEPTION 'Expected managed cabinet with owner-subjects and a database operator'; END IF;
 IF to_regprocedure('ua_cabinet.teacher_set_name(uuid,text,text)') IS NOT NULL THEN RAISE EXCEPTION 'Teacher name already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.teacher_name_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- These policies bind only the table owner (the function owner). They open exactly one row: the teacher named by a
-- setting the function itself writes after checking the session, and the update keeps that row an enabled teacher.
CREATE POLICY teacher_name_people_read ON ua_private.people FOR SELECT TO ua_owner
 USING (id::text=current_setting('ua.name_actor',true));
CREATE POLICY teacher_name_people_update ON ua_private.people FOR UPDATE TO ua_owner
 USING (id::text=current_setting('ua.name_actor',true) AND enabled AND roles=ARRAY['teacher']::text[])
 WITH CHECK (id::text=current_setting('ua.name_actor',true) AND enabled AND roles=ARRAY['teacher']::text[]);
CREATE POLICY teacher_name_access_read ON ua_private.staff_access FOR SELECT TO ua_owner
 USING (person_id::text=current_setting('ua.name_actor',true));

-- The server checks the full letter rule; the database keeps its own floor: trimmed, 1–64 characters, no control characters.
CREATE FUNCTION ua_cabinet.teacher_set_name(p_actor uuid, p_first text, p_last text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF current_setting('ua.phase',true) IS DISTINCT FROM 'domain' OR p_actor IS NULL
    OR current_setting('ua.person_id',true) IS DISTINCT FROM p_actor::text
  THEN RAISE EXCEPTION 'NAME_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM set_config('ua.name_actor',p_actor::text,true);
 IF NOT EXISTS(SELECT FROM ua_private.people p JOIN ua_private.staff_access a ON a.person_id=p.id
    WHERE p.id=p_actor AND p.enabled AND p.roles=ARRAY['teacher']::text[] AND a.approved)
  THEN RAISE EXCEPTION 'NAME_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_first IS NULL OR p_last IS NULL OR p_first<>btrim(p_first) OR p_last<>btrim(p_last)
    OR char_length(p_first) NOT BETWEEN 1 AND 64 OR char_length(p_last) NOT BETWEEN 1 AND 64
    OR p_first ~ '[[:cntrl:]]' OR p_last ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'NAME_INVALID' USING ERRCODE='22023'; END IF;
 UPDATE ua_private.people SET profile=profile||jsonb_build_object('first_name',p_first,'last_name',p_last) WHERE id=p_actor;
 PERFORM set_config('ua.name_actor','',true);
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.teacher_set_name(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.teacher_set_name(uuid,text,text) TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.teacher_name_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
