-- DRY RUN of 001_up.sql: runs the whole migration in a transaction, prints checks, then ROLLS BACK.
-- Nothing is written to the database. Run with the operator connection, e.g.:
--   psql "$OPERATOR_DSN" -X -v ON_ERROR_STOP=1 -f supabase/migrations/group-teachers/001_dryrun.sql
-- Expected: the checks below print counts/lists (informational), and the final SELECT shows
-- must_be_null as empty (NULL) -- proof the rollback left no table behind.
-- Send the output back before applying 001 for real. Never point this at a database you cannot roll back.
-- Group teachers (ko'p fanli guruh). Apply after owner-staff and group-supervisor; PostgreSQL 17.
-- Additive only: one new table, its policies, and guarded Owner commands. Existing columns stay untouched.
-- A group is no longer tied to one subject: each row (group, teacher, subject) is one subject teacher.
-- Access is only ever the three together: this row, an open staff_group_scope row, and an approved subject.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.group_teachers.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regprocedure('ua_cabinet.owner_staff_name(uuid,uuid)') IS NULL
  OR to_regprocedure('ua_cabinet.owner_staff_require_teacher(uuid)') IS NULL
  OR to_regprocedure('ua_cabinet.owner_staff_done()') IS NULL
  OR to_regclass('ua_cabinet.group_supervisors') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with owner-staff and group-supervisor'; END IF;
 IF to_regclass('ua_cabinet.group_teachers') IS NOT NULL THEN RAISE EXCEPTION 'Group teachers already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.group_teachers_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- One teacher per subject: a group may have no rows (a teacherless group) and a teacher appears once.
-- People are not referenced so account deletion and resets keep working; a stale row grants nothing by itself.
CREATE TABLE ua_cabinet.group_teachers(
 group_id uuid NOT NULL REFERENCES ua_cabinet.group_requests(id) ON DELETE CASCADE,
 teacher_id uuid NOT NULL,
 subject_id text NOT NULL,
 set_by uuid NOT NULL,
 set_at_ms bigint NOT NULL CHECK (set_at_ms>0),
 PRIMARY KEY (group_id,teacher_id),
 UNIQUE (group_id,subject_id));
ALTER TABLE ua_cabinet.group_teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE ua_cabinet.group_teachers FORCE ROW LEVEL SECURITY;

-- The cabinet reads the list; a teacher may add only their own creator row on their own active request.
GRANT SELECT,INSERT ON ua_cabinet.group_teachers TO ua_cabinet_stage;
CREATE POLICY group_teachers_stage_read ON ua_cabinet.group_teachers FOR SELECT TO ua_cabinet_stage USING(true);
CREATE POLICY group_teachers_creator_insert ON ua_cabinet.group_teachers FOR INSERT TO ua_cabinet_stage
 WITH CHECK (EXISTS(SELECT FROM ua_cabinet.group_requests r WHERE r.id=group_id AND r.active_group_id=r.id
   AND r.teacher_id=group_teachers.teacher_id AND r.subject_id=group_teachers.subject_id));
-- Every other write goes through the guarded Owner functions below.
CREATE POLICY group_teachers_owner_all ON ua_cabinet.group_teachers FOR ALL TO ua_owner USING(true) WITH CHECK(true);

GRANT SELECT(group_id,teacher_id,subject_id) ON ua_cabinet.group_teachers TO ua_cabinet_delivery;
CREATE POLICY group_teachers_delivery_read ON ua_cabinet.group_teachers FOR SELECT TO ua_cabinet_delivery USING(true);

-- The supervisor list existed as a badge only. It now has an insert rule for the group's creator and
-- is read by the delivery worker; the Owner keeps the only other write path.
ALTER TABLE ua_cabinet.group_supervisors ENABLE ROW LEVEL SECURITY;
ALTER TABLE ua_cabinet.group_supervisors FORCE ROW LEVEL SECURITY;
GRANT INSERT ON ua_cabinet.group_supervisors TO ua_cabinet_stage;
GRANT SELECT(group_id,teacher_id) ON ua_cabinet.group_supervisors TO ua_cabinet_delivery;
CREATE POLICY group_supervisors_stage_read ON ua_cabinet.group_supervisors FOR SELECT TO ua_cabinet_stage USING(true);
CREATE POLICY group_supervisors_creator_insert ON ua_cabinet.group_supervisors FOR INSERT TO ua_cabinet_stage
 WITH CHECK (EXISTS(SELECT FROM ua_cabinet.group_requests r WHERE r.id=group_id AND r.active_group_id=r.id
   AND r.teacher_id=group_supervisors.teacher_id));
CREATE POLICY group_supervisors_delivery_read ON ua_cabinet.group_supervisors FOR SELECT TO ua_cabinet_delivery USING(true);
CREATE POLICY group_supervisors_owner_all ON ua_cabinet.group_supervisors FOR ALL TO ua_owner USING(true) WITH CHECK(true);

-- Re-attaching a released teacher needs the reverse of owner_staff_group_close: reopen exactly the named
-- person and group. The function writes both settings only after the Owner check.
CREATE POLICY owner_staff_group_insert ON ua_private.staff_group_scope FOR INSERT TO ua_owner
 WITH CHECK (person_id::text=current_setting('ua.staff_target',true)
  AND group_id::text=current_setting('ua.staff_group',true) AND revoked_at_ms IS NULL);
CREATE POLICY owner_staff_group_reopen ON ua_private.staff_group_scope FOR UPDATE TO ua_owner
 USING (person_id::text=current_setting('ua.staff_target',true)
  AND group_id::text=current_setting('ua.staff_group',true) AND revoked_at_ms IS NOT NULL)
 WITH CHECK (person_id::text=current_setting('ua.staff_target',true)
  AND group_id::text=current_setting('ua.staff_group',true) AND revoked_at_ms IS NULL);
-- The one-time backfill reads every open scope row; nothing else may use this switch.
CREATE POLICY owner_group_teacher_scope_read ON ua_private.staff_group_scope FOR SELECT TO ua_owner
 USING (current_setting('ua.group_teachers_backfill',true)='yes' OR current_setting('ua.retire_group',true)<>'');
-- The guarded functions lock one active group; a plain read policy is enough for the lock.
CREATE POLICY owner_group_teacher_group_read ON ua_private.groups FOR SELECT TO ua_owner USING(true);
-- Retiring a group that has no creator row (an Owner-opened group) reads and removes only the named group.
CREATE POLICY owner_retire_group_read ON ua_private.groups FOR SELECT TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_group_update ON ua_private.groups FOR UPDATE TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND id::text=current_setting('ua.retire_group',true))
 WITH CHECK (current_setting('ua.retire_group',true)<>'' AND id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_group_delete ON ua_private.groups FOR DELETE TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_member_read ON ua_private.memberships FOR SELECT TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND affinity_group_id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_assignment_read ON ua_private.assignments FOR SELECT TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND group_id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_assignment_delete ON ua_private.assignments FOR DELETE TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND group_id::text=current_setting('ua.retire_group',true));
CREATE POLICY owner_retire_grant_delete ON ua_private.grants FOR DELETE TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND EXISTS(SELECT FROM ua_private.assignments a
   WHERE a.id=grants.assignment_id AND a.group_id::text=current_setting('ua.retire_group',true)));
CREATE POLICY owner_retire_attempt_read ON ua_private.attempts FOR SELECT TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND EXISTS(SELECT FROM ua_private.assignments a
   WHERE a.id=attempts.assignment_id AND a.group_id::text=current_setting('ua.retire_group',true)));
CREATE POLICY owner_retire_scope_delete ON ua_private.staff_group_scope FOR DELETE TO ua_owner
 USING (current_setting('ua.retire_group',true)<>'' AND group_id::text=current_setting('ua.retire_group',true));

-- Subject is taken from the teacher's one approved subject. The same teacher twice and a subject already
-- taught in this group are refused; the scope row is opened (or reopened) so the three-part rule holds.
CREATE FUNCTION ua_cabinet.owner_attach_group_teacher(p_actor uuid, p_group uuid, p_teacher uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE g_subject text; n_subject int; changed int;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_teacher);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM set_config('ua.staff_group',p_group::text,true);
 PERFORM 1 FROM ua_cabinet.group_requests r WHERE r.id=p_group AND r.active_group_id=r.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GROUP_TEACHER_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM 1 FROM ua_private.groups g WHERE g.id=p_group AND g.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'GROUP_TEACHER_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM ua_cabinet.owner_staff_require_teacher(p_teacher);
 SELECT count(*),min(subject_id) INTO n_subject,g_subject FROM ua_private.teacher_subject_approvals t
  WHERE t.person_id=p_teacher AND t.approved AND t.revoked_at_ms IS NULL;
 IF n_subject<>1 THEN RAISE EXCEPTION 'GROUP_TEACHER_SUBJECT' USING ERRCODE='P0001'; END IF;
 IF EXISTS(SELECT FROM ua_cabinet.group_teachers t WHERE t.group_id=p_group AND t.teacher_id=p_teacher)
  THEN RAISE EXCEPTION 'TEACHER_ALREADY_IN_GROUP' USING ERRCODE='P0001'; END IF;
 IF EXISTS(SELECT FROM ua_cabinet.group_teachers t WHERE t.group_id=p_group AND t.subject_id=g_subject AND t.teacher_id<>p_teacher)
  THEN RAISE EXCEPTION 'SUBJECT_TAKEN' USING ERRCODE='P0001'; END IF;
 INSERT INTO ua_cabinet.group_teachers(group_id,teacher_id,subject_id,set_by,set_at_ms)
  VALUES(p_group,p_teacher,g_subject,p_actor,(extract(epoch FROM clock_timestamp())*1000)::bigint);
 IF EXISTS(SELECT FROM ua_private.staff_group_scope s WHERE s.person_id=p_teacher AND s.group_id=p_group) THEN
  UPDATE ua_private.staff_group_scope SET revoked_at_ms=NULL
   WHERE person_id=p_teacher AND group_id=p_group AND revoked_at_ms IS NOT NULL;
 ELSE
  INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms) VALUES(p_teacher,p_group,NULL);
 END IF;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_attach_group_teacher(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_attach_group_teacher(uuid,uuid,uuid) TO ua_cabinet_stage;

-- Removing the last teacher of a subject removes the subject from the group; old assignments and results stay.
CREATE FUNCTION ua_cabinet.owner_detach_group_teacher(p_actor uuid, p_group uuid, p_teacher uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE changed int;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_teacher);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM set_config('ua.staff_group',p_group::text,true);
 PERFORM 1 FROM ua_cabinet.group_requests r WHERE r.id=p_group AND r.active_group_id=r.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GROUP_TEACHER_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 DELETE FROM ua_cabinet.group_teachers WHERE group_id=p_group AND teacher_id=p_teacher;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'TEACHER_NOT_IN_GROUP' USING ERRCODE='P0001'; END IF;
 UPDATE ua_private.staff_group_scope SET revoked_at_ms=(extract(epoch FROM clock_timestamp())*1000)::bigint
  WHERE person_id=p_teacher AND group_id=p_group AND revoked_at_ms IS NULL;
 DELETE FROM ua_cabinet.group_supervisors WHERE group_id=p_group AND teacher_id=p_teacher;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_detach_group_teacher(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_detach_group_teacher(uuid,uuid,uuid) TO ua_cabinet_stage;

-- Any attached teacher with an open scope and a live subject approval may supervise, not only the creator.
CREATE FUNCTION ua_cabinet.owner_set_group_supervisor_multi(p_actor uuid, p_group uuid, p_teacher uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE g_current uuid;
BEGIN
 PERFORM ua_cabinet.owner_staff_name(p_actor,p_teacher);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM ua_cabinet.group_requests r WHERE r.id=p_group AND r.active_group_id=r.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SUPERVISOR_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 PERFORM ua_cabinet.owner_staff_require_teacher(p_teacher);
 IF NOT EXISTS(SELECT FROM ua_cabinet.group_teachers gt
   JOIN ua_private.staff_group_scope s ON s.person_id=gt.teacher_id AND s.group_id=gt.group_id AND s.revoked_at_ms IS NULL
   JOIN ua_private.teacher_subject_approvals ta ON ta.person_id=gt.teacher_id AND ta.subject_id=gt.subject_id
     AND ta.approved AND ta.revoked_at_ms IS NULL
   WHERE gt.group_id=p_group AND gt.teacher_id=p_teacher)
  THEN RAISE EXCEPTION 'SUPERVISOR_NOT_ASSIGNED' USING ERRCODE='P0001'; END IF;
 SELECT teacher_id INTO g_current FROM ua_cabinet.group_supervisors WHERE group_id=p_group;
 IF g_current=p_teacher THEN RAISE EXCEPTION 'SUPERVISOR_UNCHANGED' USING ERRCODE='P0001'; END IF;
 INSERT INTO ua_cabinet.group_supervisors(group_id,teacher_id,set_by,set_at_ms)
  VALUES(p_group,p_teacher,p_actor,(extract(epoch FROM clock_timestamp())*1000)::bigint)
  ON CONFLICT (group_id) DO UPDATE SET teacher_id=EXCLUDED.teacher_id,set_by=EXCLUDED.set_by,set_at_ms=EXCLUDED.set_at_ms;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_set_group_supervisor_multi(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_set_group_supervisor_multi(uuid,uuid,uuid) TO ua_cabinet_stage;

-- The group stays teacher-run; it simply has no supervisor row, so the Owner manages members.
CREATE FUNCTION ua_cabinet.owner_clear_group_supervisor(p_actor uuid, p_group uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE changed int;
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM ua_cabinet.group_requests r WHERE r.id=p_group AND r.active_group_id=r.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SUPERVISOR_GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 DELETE FROM ua_cabinet.group_supervisors WHERE group_id=p_group;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'SUPERVISOR_NOT_SET' USING ERRCODE='P0001'; END IF;
 PERFORM ua_cabinet.owner_staff_done();
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_clear_group_supervisor(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_clear_group_supervisor(uuid,uuid) TO ua_cabinet_stage;

-- Removing a group that has no creator (an Owner-opened group): same rule as the teacher path.
-- A member, or a student who started a test, keeps the group; started work archives it, otherwise it goes.
CREATE FUNCTION ua_cabinet.owner_retire_teacherless_group(p_actor uuid, p_group uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE g_status text; n_member int; used boolean;
BEGIN
 PERFORM ua_cabinet.owner_subjects_require_owner(p_actor);
 IF p_group IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT' USING ERRCODE='22023'; END IF;
 PERFORM set_config('ua.retire_group',p_group::text,true);
 SELECT g.status INTO g_status FROM ua_private.groups g
  WHERE g.id=p_group AND EXISTS(SELECT FROM ua_cabinet.group_requests r WHERE r.id=p_group AND r.active_group_id=p_group)
  FOR UPDATE;
 IF g_status IS NULL THEN RAISE EXCEPTION 'GROUP_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 SELECT count(*) INTO n_member FROM ua_private.memberships m WHERE m.affinity_group_id=p_group;
 IF n_member>0 THEN RAISE EXCEPTION 'GROUP_NOT_EMPTY' USING ERRCODE='P0001'; END IF;
 SELECT EXISTS(SELECT FROM ua_private.attempts t JOIN ua_private.assignments a ON a.id=t.assignment_id
  WHERE a.group_id=p_group) INTO used;
 IF g_status='active' AND NOT used THEN
  DELETE FROM ua_private.grants g USING ua_private.assignments a
   WHERE a.group_id=p_group AND g.assignment_id=a.id;
  DELETE FROM ua_cabinet.assignment_media m USING ua_private.assignments a
   WHERE a.group_id=p_group AND m.assignment_id=a.id;
  DELETE FROM ua_private.assignments WHERE group_id=p_group;
  DELETE FROM ua_cabinet.invites WHERE group_id=p_group;
  DELETE FROM ua_cabinet.group_supervisors WHERE group_id=p_group;
  DELETE FROM ua_cabinet.group_teachers WHERE group_id=p_group;
  DELETE FROM ua_private.staff_group_scope WHERE group_id=p_group;
  DELETE FROM ua_cabinet.group_requests WHERE id=p_group AND active_group_id=p_group;
  DELETE FROM ua_private.groups WHERE id=p_group;
  PERFORM set_config('ua.retire_group','',true);
  PERFORM ua_cabinet.owner_staff_done();
  RETURN 'deleted';
 END IF;
 UPDATE ua_private.groups SET status='archived',revision=revision+1 WHERE id=p_group;
 PERFORM set_config('ua.retire_group','',true);
 PERFORM ua_cabinet.owner_staff_done();
 RETURN 'archived';
END $fn$;
REVOKE ALL ON FUNCTION ua_cabinet.owner_retire_teacherless_group(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_cabinet.owner_retire_teacherless_group(uuid,uuid) TO ua_cabinet_stage;

-- Only active groups and only when the creator still holds an open scope row. Re-running is safe.
SELECT set_config('ua.group_teachers_backfill','yes',true);
INSERT INTO ua_cabinet.group_teachers(group_id,teacher_id,subject_id,set_by,set_at_ms)
SELECT r.id,r.teacher_id,r.subject_id,r.teacher_id,(extract(epoch FROM clock_timestamp())*1000)::bigint
FROM ua_cabinet.group_requests r
WHERE r.active_group_id=r.id
  AND EXISTS(SELECT FROM ua_private.staff_group_scope s
    WHERE s.group_id=r.id AND s.person_id=r.teacher_id AND s.revoked_at_ms IS NULL)
ON CONFLICT DO NOTHING;

-- The current default supervisor (the creator) becomes an explicit row, once per group.
INSERT INTO ua_cabinet.group_supervisors(group_id,teacher_id,set_by,set_at_ms)
SELECT t.group_id,t.teacher_id,t.teacher_id,t.set_at_ms FROM ua_cabinet.group_teachers t
JOIN ua_cabinet.group_requests r ON r.id=t.group_id AND r.teacher_id=t.teacher_id
WHERE NOT EXISTS(SELECT FROM ua_cabinet.group_supervisors g WHERE g.group_id=t.group_id)
ON CONFLICT DO NOTHING;
SELECT set_config('ua.group_teachers_backfill','',true);

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.group_teachers_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;

-- ===== Dry-run checks (inside the transaction, before rollback) =====
SELECT count(*) AS backfilled_teacher_rows FROM ua_cabinet.group_teachers;
SELECT count(*) AS active_groups FROM ua_cabinet.group_requests WHERE active_group_id=id;
-- (a) Open scope rows of someone other than the group's creator in active groups (informational).
SELECT r.id AS group_id,s.person_id AS other_person FROM ua_cabinet.group_requests r
  JOIN ua_private.staff_group_scope s ON s.group_id=r.id AND s.revoked_at_ms IS NULL AND s.person_id<>r.teacher_id
  WHERE r.active_group_id=r.id ORDER BY 1,2;
-- (b) Active groups whose creator's subject is no longer approved (they get no backfill row).
SELECT r.id AS group_id,r.teacher_id,r.subject_id FROM ua_cabinet.group_requests r
  WHERE r.active_group_id=r.id AND NOT EXISTS(SELECT 1 FROM ua_private.teacher_subject_approvals ta
    WHERE ta.person_id=r.teacher_id AND ta.subject_id=r.subject_id AND ta.approved AND ta.revoked_at_ms IS NULL)
  ORDER BY 1;
-- (c) Supervisors the new rule would not recognise: no group_teachers row after backfill.
SELECT gs.group_id,gs.teacher_id FROM ua_cabinet.group_supervisors gs
  WHERE NOT EXISTS(SELECT 1 FROM ua_cabinet.group_teachers gt WHERE gt.group_id=gs.group_id AND gt.teacher_id=gs.teacher_id)
  ORDER BY 1,2;
ROLLBACK;
SELECT to_regclass('ua_cabinet.group_teachers') AS must_be_null;
