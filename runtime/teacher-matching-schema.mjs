import {createHash} from 'node:crypto';

// Fingerprints of the two reviewed PL/pgSQL bodies (newlines normalized).
// They pin compatibility, not authorization. No user data is read by this check.
const fingerprints=[
  '779394e88991b865630477d0b657f051f66e576aa20f1564fde8a70d994658a8',
  '2af2730581f1d3c84d65f2c4dd0eb70b11a1d0738356d443ff4a8852575fdc2d',
];
const unifiedProjectionFingerprint='31f405e2567b4bced181e5180be45f46b95dfab6ade8368a3d9f1251271ff639';
const sql=String.raw`SELECT now_check.ready,projection.prosrc AS projection,history.prosrc AS history
FROM pg_catalog.pg_proc projection
JOIN pg_catalog.pg_proc history ON history.oid=pg_catalog.to_regprocedure('ua_private.guard_history()')
JOIN pg_catalog.pg_roles invariant ON invariant.oid=projection.proowner
JOIN pg_catalog.pg_class versions ON versions.oid=pg_catalog.to_regclass('ua_private.test_versions')
CROSS JOIN LATERAL (SELECT
  pg_catalog.current_setting('session_replication_role')='origin'
  AND projection.prosecdef AND NOT history.prosecdef
  AND projection.proconfig=ARRAY['search_path=pg_catalog, ua_private']
  AND history.proconfig=ARRAY['search_path=pg_catalog, ua_private']
  AND invariant.rolname='ua_invariant_owner' AND NOT invariant.rolsuper AND NOT invariant.rolbypassrls
  AND pg_catalog.pg_get_userbyid(history.proowner)='ua_owner'
  AND versions.relrowsecurity AND versions.relforcerowsecurity
  AND NOT EXISTS(SELECT FROM (VALUES ('id'),('demo_id'),('revision'),('status'),('published_snapshot')) needed(name)
    WHERE NOT pg_catalog.has_column_privilege(invariant.oid,versions.oid,needed.name,'SELECT'))
  AND EXISTS(SELECT FROM pg_catalog.pg_policy pol WHERE pol.polrelid=versions.oid
    AND pol.polname='mixed_published_invariant_reader' AND pol.polcmd='r' AND pol.polpermissive
    AND pol.polroles=ARRAY[invariant.oid] AND pol.polwithcheck IS NULL
    AND pg_catalog.pg_get_expr(pol.polqual,pol.polrelid)=
      '((status = ''published''::text) AND ((published_snapshot ->> ''format''::text) = ''mixed-exam-publication-v1''::text))')
  AND (SELECT count(*) FROM pg_catalog.pg_trigger t
    WHERE t.tgfoid=projection.oid AND t.tgenabled IN ('O','A') AND t.tgtype=21 AND t.tgdeferrable AND t.tginitdeferred
      AND ((t.tgrelid=pg_catalog.to_regclass('ua_private.attempts') AND t.tgname='attempt_ordinary_projection')
        OR (t.tgrelid=pg_catalog.to_regclass('ua_private.ordinary_results') AND t.tgname='ordinary_attempt_projection')))=2
  AND EXISTS(SELECT FROM pg_catalog.pg_trigger t WHERE t.tgfoid=history.oid AND t.tgenabled IN ('O','A') AND t.tgtype=19
    AND NOT t.tgdeferrable AND t.tgrelid=pg_catalog.to_regclass('ua_private.attempts') AND t.tgname='immutable_history')
  AS ready) now_check
WHERE projection.oid=pg_catalog.to_regprocedure('ua_private.check_attempt_projection()')`;

export async function matchingAttemptSchemaReady(tx,{unified=false}={}){
  const {rows}=await tx.client.query({text:sql,values:[]});
  if(rows.length!==1||rows[0].ready!==true)return false;
  return ['projection','history'].every((key,i)=>{
    const body=rows[0][key];
    return typeof body==='string'&&
      createHash('sha256').update(body.replace(/\r\n/g,'\n')).digest('hex')===(unified&&i===0?unifiedProjectionFingerprint:fingerprints[i]);
  });
}
