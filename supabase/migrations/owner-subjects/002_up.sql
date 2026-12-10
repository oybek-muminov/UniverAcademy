-- Let the Telegram delivery login read subject names, so a new teacher's notice names any listed subject
-- (not only physics and mathematics). Additive: one column-level read grant, nothing else.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $op$ BEGIN
 IF to_regclass('ua_cabinet.subjects') IS NULL OR to_regrole('ua_cabinet_delivery') IS NULL
  THEN RAISE EXCEPTION 'Expected owner-subjects 001 and the delivery role'; END IF;
END $op$;
GRANT SELECT(id,title) ON ua_cabinet.subjects TO ua_cabinet_delivery;
COMMIT;
