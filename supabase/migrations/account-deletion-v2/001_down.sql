-- Reverts account-deletion v2: the Clerk-only request path and the v1 cleanup come back.
-- Refuses while unfinished jobs exist or while kept content has a blank author (a deleted teacher):
-- the NOT NULL columns cannot return then. Run as the database operator.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.account_deletion_v2.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regprocedure('ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)') IS NULL
  THEN RAISE EXCEPTION 'Account deletion v2 is not installed'; END IF;
 IF EXISTS(SELECT FROM ua_private.account_deletion_jobs WHERE state<>'completed') THEN RAISE EXCEPTION 'Unfinished deletion jobs exist'; END IF;
 IF EXISTS(SELECT FROM ua_cabinet.test_owners WHERE teacher_id IS NULL) OR EXISTS(SELECT FROM ua_cabinet.media WHERE teacher_id IS NULL)
  OR EXISTS(SELECT FROM ua_cabinet.test_archive WHERE archived_by IS NULL) OR EXISTS(SELECT FROM ua_cabinet.invites WHERE created_by IS NULL)
  OR EXISTS(SELECT FROM ua_cabinet.group_requests WHERE teacher_id IS NULL OR (active_group_id IS NOT NULL AND approved_by IS NULL))
  THEN RAISE EXCEPTION 'Content of a deleted teacher exists; v2 cannot be withdrawn'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.v2_temporary_owner','yes',true);
 END IF;
 IF NOT pg_has_role(current_user,'ua_deletion_executor','SET') THEN
  GRANT ua_deletion_executor TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.v2_temporary_executor','yes',true);
 END IF;
END $op$;
-- Replacing the executor's function needs CREATE while it is replaced.
SET LOCAL ROLE ua_owner;
GRANT CREATE ON SCHEMA ua_private TO ua_deletion_executor;
RESET ROLE;
SET LOCAL ROLE ua_deletion_executor;
DROP FUNCTION ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint);
CREATE OR REPLACE FUNCTION ua_private.finish_account_deletion(p_id uuid,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, ua_private AS $f$
DECLARE j record; t bigint:=floor(extract(epoch FROM clock_timestamp())*1000); BEGIN
 SELECT * INTO j FROM ua_private.account_deletion_jobs WHERE id=p_id;
 IF NOT FOUND OR j.state<>'provider_deleted' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until_ms<=t THEN RETURN false; END IF;
 -- Same global lock order as prepare; no simultaneous deletion for this person.
 PERFORM pg_advisory_xact_lock(1430348620,hashtext('['||to_json(j.issuer)::text||','||to_json(j.subject)::text||']'));
 PERFORM 1 FROM ua_private.clerk_identities WHERE issuer=j.issuer AND subject=j.subject FOR UPDATE;
 PERFORM 1 FROM ua_private.people WHERE id=j.person_id AND NOT enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DELETION_INVARIANT'; END IF;
 SELECT * INTO j FROM ua_private.account_deletion_jobs WHERE id=p_id FOR UPDATE;
 t:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF j.state<>'provider_deleted' OR j.lease_id IS DISTINCT FROM p_lease OR j.lease_until_ms<=t THEN RETURN false; END IF;
 INSERT INTO ua_private.deleted_clerk_subjects VALUES(j.issuer,j.subject,t) ON CONFLICT DO NOTHING;
 INSERT INTO ua_private.deleted_proof_digests SELECT 'telegram',digest,t FROM ua_private.init_data_replays WHERE person_id=j.person_id ON CONFLICT DO NOTHING;
 INSERT INTO ua_private.deleted_proof_digests SELECT 'clerk',digest,t FROM ua_private.clerk_exchange_replays WHERE person_id=j.person_id ON CONFLICT DO NOTHING;
 DELETE FROM ua_private.answers WHERE attempt_id IN(SELECT id FROM ua_private.attempts WHERE person_id=j.person_id);
 DELETE FROM ua_private.ordinary_results WHERE attempt_id IN(SELECT id FROM ua_private.attempts WHERE person_id=j.person_id);
 DELETE FROM ua_private.attempt_cancellations WHERE person_id=j.person_id;
 DELETE FROM ua_private.command_receipts WHERE person_id=j.person_id;
 DELETE FROM ua_private.statistical_bonuses WHERE person_id=j.person_id;
 -- Existing attempt/series FKs and people/membership FK are deferred.
 DELETE FROM ua_private.attempts WHERE person_id=j.person_id;
 DELETE FROM ua_private.exam_series WHERE person_id=j.person_id;
 DELETE FROM ua_private.grants WHERE person_id=j.person_id;
 DELETE FROM ua_private.student_access WHERE family_id IN(SELECT id FROM ua_private.student_families WHERE person_id=j.person_id);
 DELETE FROM ua_private.student_refresh WHERE family_id IN(SELECT id FROM ua_private.student_families WHERE person_id=j.person_id);
 DELETE FROM ua_private.clerk_family_bindings WHERE person_id=j.person_id;
 DELETE FROM ua_private.student_families WHERE person_id=j.person_id;
 DELETE FROM ua_private.clerk_student_sessions WHERE person_id=j.person_id;
 DELETE FROM ua_private.clerk_identities WHERE person_id=j.person_id;
 DELETE FROM ua_private.init_data_replays WHERE person_id=j.person_id;
 DELETE FROM ua_private.clerk_exchange_replays WHERE person_id=j.person_id;
 DELETE FROM ua_private.memberships WHERE person_id=j.person_id;
 DELETE FROM ua_private.people WHERE id=j.person_id;
 UPDATE ua_private.account_deletion_jobs SET state='completed',completed_at_ms=t,lease_id=NULL,lease_until_ms=NULL WHERE id=p_id;
 RETURN true;
END $f$;
RESET ROLE;
SET LOCAL ROLE ua_owner;
REVOKE CREATE ON SCHEMA ua_private FROM ua_deletion_executor;
DROP POLICY group_teachers_deletion_read ON ua_cabinet.group_teachers;
DROP POLICY group_supervisors_deletion_read ON ua_cabinet.group_supervisors;
DROP POLICY teacher_notice_deletion ON ua_cabinet.teacher_notifications;
REVOKE ALL ON ua_cabinet.test_owners,ua_cabinet.media,ua_cabinet.test_archive,ua_cabinet.invites,ua_cabinet.group_requests,
 ua_cabinet.subjects,ua_cabinet.group_teachers,ua_cabinet.group_supervisors,ua_cabinet.teacher_notifications FROM ua_deletion_executor;
REVOKE USAGE ON SCHEMA ua_cabinet FROM ua_deletion_executor;
REVOKE DELETE ON ua_private.staff_access,ua_private.staff_identities,ua_private.staff_group_scope,ua_private.staff_subject_scope,
 ua_private.teacher_subject_approvals,ua_private.staff_audit,ua_private.staff_receipts FROM ua_deletion_executor;
ALTER TABLE ua_cabinet.test_owners ALTER COLUMN teacher_id SET NOT NULL;
ALTER TABLE ua_cabinet.media ALTER COLUMN teacher_id SET NOT NULL;
ALTER TABLE ua_cabinet.test_archive ALTER COLUMN archived_by SET NOT NULL;
ALTER TABLE ua_cabinet.invites ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE ua_cabinet.group_requests ALTER COLUMN teacher_id SET NOT NULL;
ALTER TABLE ua_cabinet.group_requests DROP CONSTRAINT group_requests_check;
ALTER TABLE ua_cabinet.group_requests ADD CONSTRAINT group_requests_check CHECK ((approved_by IS NULL) = (active_group_id IS NULL));
RESET ROLE;
DO $close$ BEGIN
 IF current_setting('ua.v2_temporary_executor',true)='yes' THEN REVOKE ua_deletion_executor FROM CURRENT_USER GRANTED BY CURRENT_USER; END IF;
 IF current_setting('ua.v2_temporary_owner',true)='yes' THEN REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER; END IF;
END $close$;
COMMIT;
