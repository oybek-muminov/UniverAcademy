-- Withdraw the delivery login's read of subject names; notices then name physics and mathematics only.
BEGIN;
REVOKE SELECT(id,title) ON ua_cabinet.subjects FROM ua_cabinet_delivery;
COMMIT;
