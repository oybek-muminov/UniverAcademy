-- Optional PostgreSQL worker, after 001. Install before passing closeWorker.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL ROLE ua_owner;
CREATE TABLE ua_cabinet.assignment_close_jobs (
  attempt_id uuid PRIMARY KEY REFERENCES ua_private.attempts(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL REFERENCES ua_private.assignments(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES ua_private.groups(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX assignment_close_jobs_pending ON ua_cabinet.assignment_close_jobs (queued_at,attempt_id);
REVOKE ALL ON ua_cabinet.assignment_close_jobs FROM PUBLIC;
GRANT SELECT,INSERT,DELETE ON ua_cabinet.assignment_close_jobs TO ua_cabinet_stage;
-- SKIP LOCKED requires UPDATE permission on at least one column.
GRANT UPDATE(queued_at) ON ua_cabinet.assignment_close_jobs TO ua_cabinet_stage;
COMMIT;
