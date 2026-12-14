-- Re-notify a teacher who was removed and appointed again. PostgreSQL 17.
-- Only the enqueue trigger function changes: a finished notice (deleted,
-- expired or rejected) is re-queued once per person; a queued/sending/sent
-- notice is left untouched, so one appointment still yields one notice.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.teacher_notifications.002',0));

DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regclass('ua_cabinet.teacher_notifications') IS NULL
  OR to_regprocedure('ua_cabinet.enqueue_teacher_notification()') IS NULL
  THEN RAISE EXCEPTION 'Expected managed cabinet with teacher notifications v1'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.notice002_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

-- The receipt guard freezes finished notices; allow exactly one transition
-- out of them: the owner's own re-queue of a fully cleared row (the enqueue
-- function above is SECURITY DEFINER, so its updates run as ua_owner).
CREATE OR REPLACE FUNCTION ua_cabinet.guard_teacher_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 IF OLD.state IN ('deleted','expired','rejected') AND NEW.state='queued'
  AND current_user::regrole='ua_owner'::regrole
  AND NEW.claim_id IS NULL AND NEW.claimed_at IS NULL AND NEW.chat_id IS NULL
  AND NEW.message_id IS NULL AND NEW.sent_at IS NULL AND NEW.delete_after IS NULL
  AND NEW.delete_until IS NULL AND NEW.blocked_at IS NULL
 THEN RETURN NEW; END IF;
 IF (OLD.state IN ('unconfirmed','deleted','expired','rejected') AND NEW.state<>OLD.state)
  OR (OLD.state='sending' AND NEW.state IN('sending','sent') AND NEW.chat_id IS DISTINCT FROM OLD.chat_id)
  OR (OLD.state IN ('sent','deleting','delete_retry') AND
      (NEW.state NOT IN('sent','deleting','delete_retry','deleted','expired','rejected')
       OR (NEW.state IN('sent','deleting','delete_retry') AND
          ROW(NEW.chat_id,NEW.message_id,NEW.sent_at,NEW.delete_after,NEW.delete_until)
           IS DISTINCT FROM ROW(OLD.chat_id,OLD.message_id,OLD.sent_at,OLD.delete_after,OLD.delete_until))))
 THEN RAISE EXCEPTION 'Invalid teacher notification receipt transition'; END IF;
 RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION ua_cabinet.enqueue_teacher_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE person uuid; previous_scope text; has_subject boolean;
BEGIN
 IF TG_TABLE_NAME='people' THEN person=NEW.id; ELSE person=NEW.person_id; END IF;
 IF TG_TABLE_NAME<>'teacher_subject_approvals' THEN
  previous_scope=current_setting('ua.teacher_notice_person',true);
  PERFORM set_config('ua.teacher_notice_person',person::text,true);
  SELECT EXISTS(SELECT FROM ua_private.teacher_subject_approvals
    WHERE person_id=person AND approved AND revoked_at_ms IS NULL) INTO has_subject;
  PERFORM set_config('ua.teacher_notice_person',coalesce(previous_scope,''),true);
  IF NOT has_subject THEN RETURN NULL; END IF;
 END IF;
 -- First appointment inserts the notice. A finished notice (deleted after
 -- delivery, expired or rejected) is re-queued so a later re-appointment
 -- notifies again; anything live or sent recently is left untouched.
 INSERT INTO ua_cabinet.teacher_notifications(person_id) VALUES(person)
 ON CONFLICT(person_id) DO UPDATE SET
   state='queued',available_at=clock_timestamp(),claim_id=NULL,claimed_at=NULL,
   chat_id=NULL,message_id=NULL,sent_at=NULL,delete_after=NULL,delete_until=NULL,blocked_at=NULL
 WHERE ua_cabinet.teacher_notifications.state IN ('deleted','expired','rejected');
 RETURN NULL;
END $fn$;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.notice002_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
