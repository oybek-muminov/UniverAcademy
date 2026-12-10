import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, addProfile } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The Owner reads, per person, only the first and last sign-in times; never the sign-in traces themselves.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');

test('the Owner reads first and last sign-in times only, and the cabinet server still cannot read the traces', async t => {
  const cluster = await createCluster(), db = cluster.admin;
  t.after(() => cluster.close());
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db, 'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  await db.query(`CREATE ROLE managed_operator NOLOGIN BYPASSRLS NOSUPERUSER NOINHERIT;
    GRANT pg_read_all_data TO managed_operator WITH INHERIT TRUE,SET FALSE;
    GRANT ua_owner,ua_access_locator_owner,ua_deletion_executor TO managed_operator WITH ADMIN TRUE,INHERIT FALSE,SET FALSE`);
  const asOperator = async file => {
    await db.query('SET SESSION AUTHORIZATION managed_operator');
    try { await db.query(await migration(file)); }
    catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
    finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql', 'owner-entry-times/001_up.sql']) await asOperator(file);
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id;
  const a = await addProfile(db, { name: 'Ali', role: 'student', cabinetId: '5817703461', telegramId: 7100031 });
  const b = await addProfile(db, { name: 'Vali', role: 'student', cabinetId: '5817703462', telegramId: 7100032 });
  const trace = (table, person, at) => db.query(`INSERT INTO ua_private.${table}(digest,person_id,consumed_at_ms) VALUES($1,$2,$3)`, [randomBytes(32).toString('hex'), person, at]);
  await trace('init_data_replays', a, 1000); await trace('init_data_replays', a, 5000); await trace('clerk_exchange_replays', a, 3000);
  await trace('clerk_exchange_replays', b, 7000);
  const asServer = async (actor, sql, values, phase = 'domain') => {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE ua_cabinet_stage');
      await db.query("SELECT set_config('ua.phase',$1,true),set_config('ua.person_id',$2,true)", [phase, actor]);
      const rows = (await db.query(sql, values)).rows;
      await db.query('COMMIT'); return rows;
    } catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
  };
  const rows = await asServer(owner, 'SELECT person_id,first_ms,last_ms FROM ua_cabinet.owner_entry_times($1) ORDER BY first_ms', [owner]);
  assert.deepEqual(rows.map(r => [r.person_id, Number(r.first_ms), Number(r.last_ms)]), [[a, 1000, 5000], [b, 7000, 7000]]);
  for (const [actor, phase] of [[teacher, 'domain'], [owner, 'auth']])
    await assert.rejects(asServer(actor, 'SELECT * FROM ua_cabinet.owner_entry_times($1)', [actor], phase), /ASSIGN_FORBIDDEN/);
  // The traces stay closed to the cabinet server, also right after the function ran.
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE ua_cabinet_stage');
    await db.query("SELECT set_config('ua.phase','domain',true),set_config('ua.person_id',$1,true)", [owner]);
    await db.query('SELECT * FROM ua_cabinet.owner_entry_times($1)', [owner]);
    await assert.rejects(db.query('SELECT digest FROM ua_private.init_data_replays'), /permission denied/);
  } finally { await db.query('ROLLBACK'); }
  await assert.rejects(asServer(owner, 'SELECT digest FROM ua_private.init_data_replays', []), /permission denied/);
  await asOperator('owner-entry-times/001_down.sql');
  assert.equal((await db.query("SELECT to_regprocedure('ua_cabinet.owner_entry_times(uuid)') f")).rows[0].f, null);
  await asOperator('owner-entry-times/001_up.sql');
});
