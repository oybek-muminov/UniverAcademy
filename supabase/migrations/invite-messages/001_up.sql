-- Bot invitation messages (invite-messages). Apply after teacher-staging; PostgreSQL 17. Additive only.
-- When the bot sends a group invitation it records the Telegram message here, so the message can be removed when the
-- invitation expires (24 hours) or as soon as the student joins a group. Telegram lets a bot delete its own message
-- only within 48 hours of sending, so delete_until bounds every attempt. Links a teacher shares by hand are not here.
-- The delivery worker (ua_cabinet_delivery) writes rows; the cabinet server (ua_cabinet_stage) may only move delete_after
-- earlier when the student joins a group.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ua.invite_messages.001',0));
DO $op$ BEGIN
 IF current_user<>session_user OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls))
  OR (SELECT nspowner FROM pg_namespace WHERE nspname='ua_cabinet') IS DISTINCT FROM 'ua_owner'::regrole::oid
  OR to_regclass('ua_cabinet.invite_delivery') IS NULL
  OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ua_cabinet_delivery')
  OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ua_cabinet_stage')
  THEN RAISE EXCEPTION 'Expected managed cabinet with teacher-staging and a database operator'; END IF;
 IF to_regclass('ua_cabinet.invite_messages') IS NOT NULL THEN RAISE EXCEPTION 'Invite messages already installed'; END IF;
 IF NOT pg_has_role(current_user,'ua_owner','SET') THEN
  IF NOT EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole
     AND admin_option AND NOT inherit_option AND NOT set_option AND grantor<>member)
   OR EXISTS(SELECT FROM pg_auth_members WHERE member=current_user::regrole AND roleid='ua_owner'::regrole AND grantor=member)
   THEN RAISE EXCEPTION 'Unexpected ua_owner administration'; END IF;
  GRANT ua_owner TO CURRENT_USER WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY CURRENT_USER;
  PERFORM set_config('ua.invite_messages_temporary_set','yes',true);
 END IF;
END $op$;
SET LOCAL ROLE ua_owner;

CREATE TABLE ua_cabinet.invite_messages(
 delivery_id uuid PRIMARY KEY REFERENCES ua_cabinet.invite_delivery(id) ON DELETE CASCADE,
 chat_id bigint NOT NULL CHECK (chat_id BETWEEN 1 AND 9007199254740991),
 message_id bigint NOT NULL CHECK (message_id BETWEEN 1 AND 9007199254740991),
 sent_at timestamptz NOT NULL,
 delete_after timestamptz NOT NULL,
 delete_until timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'sent' CHECK (state IN ('sent','deleting','delete_retry','deleted','expired')),
 claim_id uuid UNIQUE,
 claimed_at timestamptz,
 CHECK (delete_until=sent_at+interval '48 hours'),
 CHECK (delete_after<=delete_until),
 CHECK ((state='deleting')=(claim_id IS NOT NULL) AND (claim_id IS NULL)=(claimed_at IS NULL)));
CREATE INDEX invite_message_due ON ua_cabinet.invite_messages(delete_after,delivery_id) WHERE state IN ('sent','delete_retry','deleting');
GRANT SELECT,INSERT ON ua_cabinet.invite_messages TO ua_cabinet_delivery;
GRANT UPDATE(state,delete_after,claim_id,claimed_at) ON ua_cabinet.invite_messages TO ua_cabinet_delivery;
GRANT SELECT ON ua_cabinet.invite_messages TO ua_cabinet_stage;
GRANT UPDATE(delete_after) ON ua_cabinet.invite_messages TO ua_cabinet_stage;

RESET ROLE;
DO $op$ BEGIN
 IF current_setting('ua.invite_messages_temporary_set',true)='yes' THEN
  REVOKE ua_owner FROM CURRENT_USER GRANTED BY CURRENT_USER;
  IF pg_has_role(current_user,'ua_owner','SET') THEN RAISE EXCEPTION 'Temporary owner access survived'; END IF;
 END IF;
END $op$;
COMMIT;
