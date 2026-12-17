-- Account deletion v2 (pilot). Apply after the reviewed deletion subsystem, teacher-staging and group-teachers; PostgreSQL 17.
-- 1) prepare_account_deletion_telegram: a student confirms with fresh, server-verified Telegram launch data instead of a
--    Clerk re-verification (Telegram-registered accounts have no password/email, so Clerk offers no factor). It accepts
--    sessions renewed through Telegram, former teachers (no remaining teacher access) and students the Owner once
--    stopped/restarted. Anyone who still teaches, or belongs to a group as a teacher, is refused.
-- 2) finish_account_deletion also removes staff traces, the person's Owner-history rows and Telegram notices, and keeps
--    published tests, media, groups and subjects by clearing their author/creator columns ("O'chirilgan ustoz").
-- Run as the database operator in one session. Requires zero unfinished deletion jobs.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.account_deletion_v2.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR to_regprocedure('ua_private.finish_account_deletion(uuid,uuid)') IS NULL
  OR to_regprocedure('ua_private.prepare_account_deletion(uuid,uuid,text,text,text,text,text,bigint)') IS NULL
  OR (SELECT proowner FROM pg_proc WHERE oid=to_regprocedure('ua_private.finish_account_deletion(uuid,uuid)'))<>'ua_deletion_executor'::regrole
  OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ua_deletion_request_login')
  OR to_regclass('ua_cabinet.group_teachers') IS NULL OR to_regclass('ua_cabinet.teacher_notifications') IS NULL
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_private') IS DISTINCT FROM 'ua_owner'::regrole::oid
  THEN RAISE EXCEPTION 'Expected the reviewed deletion subsystem, teacher-staging, group-teachers and a database operator'; END IF;
 IF to_regprocedure('ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)') IS NOT NULL
  THEN RAISE EXCEPTION 'Account deletion v2 already installed'; END IF;
 IF EXISTS(SELECT FROM ua_private.account_deletion_jobs WHERE state<>'completed')
  THEN RAISE EXCEPTION 'Unfinished deletion jobs exist; finish them before replacing the cleanup'; END IF;
 -- Temporary SET edges for this transaction only; revoked before COMMIT.
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.v2_temporary_owner','yes',true);
 END IF;
 IF NOT pg_has_role(current_user,'ua_deletion_executor','SET') THEN
  GRANT ua_deletion_executor TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.v2_temporary_executor','yes',true);
 END IF;
END $op$;

SET LOCAL ROLE ua_owner;
-- Kept content whose author/creator may be deleted.
ALTER TABLE ua_cabinet.test_owners ALTER COLUMN teacher_id DROP NOT NULL;
ALTER TABLE ua_cabinet.media ALTER COLUMN teacher_id DROP NOT NULL;
ALTER TABLE ua_cabinet.test_archive ALTER COLUMN archived_by DROP NOT NULL;
ALTER TABLE ua_cabinet.invites ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE ua_cabinet.group_requests ALTER COLUMN teacher_id DROP NOT NULL;
-- An active group keeps working when its approver (usually the teacher who opened it) is deleted; a pending
-- request still may not carry an approver. Nothing reads approved_by.
ALTER TABLE ua_cabinet.group_requests DROP CONSTRAINT group_requests_check;
ALTER TABLE ua_cabinet.group_requests ADD CONSTRAINT group_requests_check CHECK (active_group_id IS NOT NULL OR approved_by IS NULL);
GRANT USAGE ON SCHEMA ua_cabinet TO ua_deletion_executor;
GRANT SELECT,UPDATE ON ua_cabinet.test_owners,ua_cabinet.media,ua_cabinet.test_archive,ua_cabinet.invites,
 ua_cabinet.group_requests,ua_cabinet.subjects TO ua_deletion_executor;
GRANT SELECT ON ua_cabinet.group_teachers,ua_cabinet.group_supervisors TO ua_deletion_executor;
GRANT SELECT,DELETE ON ua_cabinet.teacher_notifications TO ua_deletion_executor;
CREATE POLICY group_teachers_deletion_read ON ua_cabinet.group_teachers FOR SELECT TO ua_deletion_executor USING (true);
CREATE POLICY group_supervisors_deletion_read ON ua_cabinet.group_supervisors FOR SELECT TO ua_deletion_executor USING (true);
CREATE POLICY teacher_notice_deletion ON ua_cabinet.teacher_notifications FOR ALL TO ua_deletion_executor USING (true) WITH CHECK (true);
GRANT DELETE ON ua_private.staff_access,ua_private.staff_identities,ua_private.staff_group_scope,ua_private.staff_subject_scope,
 ua_private.teacher_subject_approvals,ua_private.staff_audit,ua_private.staff_receipts TO ua_deletion_executor;
-- Creating a function owned by the executor needs CREATE while it is created.
GRANT CREATE ON SCHEMA ua_private TO ua_deletion_executor;

SET LOCAL ROLE ua_deletion_executor;
CREATE FUNCTION ua_private.prepare_account_deletion_telegram(p_id uuid,p_person uuid,p_access text,p_telegram_id bigint,
 p_receipt text,p_auth_date bigint)
RETURNS TABLE(job_id uuid,state text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, ua_private AS $f$
DECLARE t bigint:=floor(extract(epoch FROM clock_timestamp())*1000); person record; ident record; j record; BEGIN
 -- p_auth_date: Telegram auth_date (seconds), already signature-checked by the server; at most 15 minutes old.
 IF NOT COALESCE(p_access ~ '^[0-9a-f]{64}$' AND p_receipt ~ '^[0-9a-f]{64}$' AND p_id IS NOT NULL AND p_person IS NOT NULL
  AND p_telegram_id>0 AND p_auth_date*1000<=t+60000 AND p_auth_date*1000>t-900000,false)
  THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 SELECT c.issuer,c.subject INTO ident FROM ua_private.clerk_identities c WHERE c.person_id=p_person;
 IF NOT FOUND OR (SELECT count(*) FROM ua_private.clerk_identities WHERE person_id=p_person)<>1
  THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 -- Same lock order as the Clerk path and the existing auth code: identity advisory, mapping, person.
 PERFORM pg_advisory_xact_lock(1430348620,hashtext('['||to_json(ident.issuer)::text||','||to_json(ident.subject)::text||']'));
 PERFORM 1 FROM ua_private.clerk_identities WHERE issuer=ident.issuer AND subject=ident.subject AND person_id=p_person FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 SELECT * INTO person FROM ua_private.people WHERE id=p_person FOR UPDATE;
 IF NOT FOUND OR person.roles IS DISTINCT FROM ARRAY['student']::text[] OR person.telegram_id IS DISTINCT FROM p_telegram_id
  THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 t:=floor(extract(epoch FROM clock_timestamp())*1000);
 IF p_auth_date*1000>t+60000 OR p_auth_date*1000<=t-900000 THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM ua_private.account_deletion_jobs WHERE person_id=p_person;
 -- A retry must present the same high-entropy receipt.
 IF FOUND THEN
  IF j.id=p_id AND j.issuer=ident.issuer AND j.subject=ident.subject AND j.receipt_digest=p_receipt THEN RETURN QUERY SELECT j.id,j.state; RETURN; END IF;
  RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501';
 END IF;
 IF NOT person.enabled OR NOT EXISTS(SELECT 1 FROM ua_private.account_deletion_control WHERE accepting AND guards_active)
  OR NOT EXISTS(SELECT 1 FROM ua_private.clerk_identities WHERE person_id=p_person AND enabled)
  -- The caller's current cabinet session, whichever way it was renewed.
  OR NOT EXISTS(SELECT 1 FROM ua_private.student_access a JOIN ua_private.student_families f ON f.id=a.family_id
    WHERE a.digest=p_access AND a.expires_at_ms>t AND NOT a.superseded AND f.person_id=p_person
    AND f.expires_at_ms>t AND f.revoked_at_ms IS NULL)
  -- Still a teacher in any way: Owner must remove the teacher first.
  OR EXISTS(SELECT 1 FROM ua_private.staff_access WHERE person_id=p_person)
  OR EXISTS(SELECT 1 FROM ua_private.teacher_subject_approvals WHERE person_id=p_person)
  OR EXISTS(SELECT 1 FROM ua_private.staff_subject_scope WHERE person_id=p_person)
  OR EXISTS(SELECT 1 FROM ua_private.staff_group_scope WHERE person_id=p_person AND revoked_at_ms IS NULL)
  OR EXISTS(SELECT 1 FROM ua_cabinet.group_teachers WHERE teacher_id=p_person)
  OR EXISTS(SELECT 1 FROM ua_cabinet.group_supervisors WHERE teacher_id=p_person)
 THEN RAISE EXCEPTION 'DELETION_REJECTED' USING ERRCODE='42501'; END IF;
 INSERT INTO ua_private.account_deletion_jobs(id,person_id,issuer,subject,receipt_digest,state,created_at_ms)
 VALUES(p_id,p_person,ident.issuer,ident.subject,p_receipt,'pending',t);
 UPDATE ua_private.people SET enabled=false WHERE id=p_person;
 UPDATE ua_private.clerk_identities SET enabled=false WHERE person_id=p_person;
 UPDATE ua_private.student_families SET revoked_at_ms=coalesce(revoked_at_ms,t),logout_retain_until_ms=greatest(coalesce(logout_retain_until_ms,0),t+86400000) WHERE person_id=p_person AND revoked_at_ms IS NULL;
 UPDATE ua_private.clerk_student_sessions SET retired_at_ms=coalesce(retired_at_ms,t) WHERE person_id=p_person AND retired_at_ms IS NULL;
 RETURN QUERY SELECT p_id,'pending'::text;
END $f$;
REVOKE ALL ON FUNCTION ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint) TO ua_deletion_request_login;

CREATE OR REPLACE FUNCTION ua_private.finish_account_deletion(p_id uuid,p_lease uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, ua_private AS $f$
DECLARE j record; t bigint:=floor(extract(epoch FROM clock_timestamp())*1000); pid text; BEGIN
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
 pid:=j.person_id::text;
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
 -- v2: former-teacher traces and the person's Owner history (rows naming them as actor or target, and any
 -- Owner receipt whose request or answer carries their id).
 DELETE FROM ua_private.staff_group_scope WHERE person_id=j.person_id;
 DELETE FROM ua_private.staff_subject_scope WHERE person_id=j.person_id;
 DELETE FROM ua_private.teacher_subject_approvals WHERE person_id=j.person_id;
 DELETE FROM ua_private.staff_identities WHERE person_id=j.person_id;
 DELETE FROM ua_private.staff_access WHERE person_id=j.person_id;
 -- Each history row points at its receipt, so rows of receipts that name the person go first.
 DELETE FROM ua_private.staff_audit a USING ua_private.staff_receipts r WHERE a.actor_id=r.actor_id AND a.command_key=r.key
  AND (r.actor_id=j.person_id OR strpos(r.payload,pid)>0 OR strpos(r.response::text,pid)>0);
 DELETE FROM ua_private.staff_audit WHERE actor_id=j.person_id OR target_id=j.person_id;
 DELETE FROM ua_private.staff_receipts WHERE actor_id=j.person_id OR strpos(payload,pid)>0 OR strpos(response::text,pid)>0;
 -- Kept content: published tests, images, groups and subjects stay, without their author.
 UPDATE ua_cabinet.test_owners SET teacher_id=NULL WHERE teacher_id=j.person_id;
 UPDATE ua_cabinet.media SET teacher_id=NULL WHERE teacher_id=j.person_id;
 UPDATE ua_cabinet.test_archive SET archived_by=NULL WHERE archived_by=j.person_id;
 UPDATE ua_cabinet.invites SET created_by=NULL WHERE created_by=j.person_id;
 UPDATE ua_cabinet.group_requests SET teacher_id=NULL WHERE teacher_id=j.person_id;
 UPDATE ua_cabinet.group_requests SET approved_by=NULL WHERE approved_by=j.person_id;
 UPDATE ua_cabinet.subjects SET created_by=NULL WHERE created_by=j.person_id;
 -- Telegram notices keep the chat id; remove them before the FK would only blank the person.
 DELETE FROM ua_cabinet.teacher_notifications WHERE person_id=j.person_id;
 -- Invitations to this person, their bot deliveries/messages and redemptions cascade; private_starts is
 -- cleared by the people trigger.
 DELETE FROM ua_private.memberships WHERE person_id=j.person_id;
 DELETE FROM ua_private.people WHERE id=j.person_id;
 UPDATE ua_private.account_deletion_jobs SET state='completed',completed_at_ms=t,lease_id=NULL,lease_until_ms=NULL WHERE id=p_id;
 RETURN true;
END $f$;

RESET ROLE;
SET LOCAL ROLE ua_owner;
REVOKE CREATE ON SCHEMA ua_private FROM ua_deletion_executor;
RESET ROLE;
DO $close$ BEGIN
 IF current_setting('ua.v2_temporary_executor',true)='yes' THEN
  REVOKE ua_deletion_executor FROM CURRENT_USER GRANTED BY CURRENT_USER; END IF;
 IF current_setting('ua.v2_temporary_owner',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER; END IF;
 IF has_schema_privilege('ua_deletion_executor','ua_private','CREATE')
  OR (SELECT proowner FROM pg_proc WHERE oid=to_regprocedure('ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)'))<>'ua_deletion_executor'::regrole
  OR has_function_privilege('ua_cabinet_stage','ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)','EXECUTE')
  OR NOT has_function_privilege('ua_deletion_request_login','ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)','EXECUTE')
  THEN RAISE EXCEPTION 'Unexpected v2 ownership or execute rights'; END IF;
END $close$;
COMMIT;
