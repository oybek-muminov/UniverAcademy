-- Local candidate, after 002. Stop old consumers before upgrading; they ignore retry times.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL ROLE ua_owner;
ALTER TABLE ua_cabinet.assignment_close_jobs
  ADD COLUMN failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN failed_at timestamptz,
  ADD COLUMN last_error varchar(32);
UPDATE ua_cabinet.assignment_close_jobs SET available_at=queued_at;
ALTER TABLE ua_cabinet.assignment_close_jobs ALTER COLUMN available_at SET DEFAULT clock_timestamp();
CREATE INDEX assignment_close_jobs_ready ON ua_cabinet.assignment_close_jobs
  (available_at,attempt_id) WHERE failed_at IS NULL;
DROP INDEX ua_cabinet.assignment_close_jobs_pending;
REVOKE UPDATE(queued_at) ON ua_cabinet.assignment_close_jobs FROM ua_cabinet_stage;
GRANT UPDATE(failures,available_at,failed_at,last_error) ON ua_cabinet.assignment_close_jobs TO ua_cabinet_stage;
COMMIT;
