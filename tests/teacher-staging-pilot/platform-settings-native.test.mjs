import { readFile } from 'node:fs/promises';
import { createStagingInviteDeliveryStore } from '../../runtime/teacher-staging-delivery.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The Owner changes two platform settings through one guarded function; the cabinet server and the Telegram
// delivery login only read them.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
async function install(t) {
  const cluster = await createCluster(), db = cluster.admin;
  t.after(() => cluster.close());
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db, 'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const table of ['group_requests', 'test_owners', 'media', 'assignment_media', 'invites', 'redemptions', 'private_starts', 'invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.' + table + ' OWNER TO ua_owner');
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
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql']) await asOperator(file);
  return { db, asOperator };
}
async function asServer(db, actor, sql, values, { phase = 'domain' } = {}) {
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE ua_cabinet_stage');
    await db.query("SELECT set_config('ua.phase',$1,true),set_config('ua.person_id',$2,true)", [phase, actor]);
    const result = await db.query(sql, values);
    await db.query('COMMIT');
    return result.rows;
  } catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
}
const rejects = (promise, message) => assert.rejects(promise, error => { assert.match(error.message, message); return true; });
const members = db => db.query(`SELECT member::regrole::text,admin_option,inherit_option,set_option FROM pg_auth_members
  WHERE roleid='ua_owner'::regrole ORDER BY 1`).then(r => r.rows);

test('only the signed-in Owner writes the platform settings, within their bounds; the servers only read them', async t => {
  const { db, asOperator } = await install(t);
  const before = await members(db);
  await asOperator('platform-settings/001_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  await rejects(asOperator('platform-settings/001_up.sql'), /already installed/);
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, admin = (await provisionStaff(db, 'Admin', 'admin')).id;
  const teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id;
  const set = (key, value, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_set_platform_setting($1,$2,$3::jsonb)', [actor, key, JSON.stringify(value)], opts);
  const stored = async () => Object.fromEntries((await db.query('SELECT key,value FROM ua_cabinet.platform_settings')).rows.map(r => [r.key, r.value]));

  for (const actor of [teacher, admin]) await rejects(set('channel_gate', false, actor), /ASSIGN_FORBIDDEN/);
  await rejects(set('channel_gate', false, owner, { phase: 'auth' }), /ASSIGN_FORBIDDEN/);
  for (const [key, value] of [['channel_gate', 'false'], ['channel_gate', 0], ['default_test_minutes', 0], ['default_test_minutes', 1441],
    ['default_test_minutes', 30.5], ['default_test_minutes', '30'], ['default_test_minutes', 1e20], ['other', true]])
    await rejects(set(key, value), /SETTING_INVALID/);
  assert.deepEqual(await stored(), {});

  await set('channel_gate', false); await set('default_test_minutes', 90);
  assert.deepEqual(await stored(), { channel_gate: false, default_test_minutes: 90 });
  await set('channel_gate', true); await set('default_test_minutes', 1440);
  assert.deepEqual(await stored(), { channel_gate: true, default_test_minutes: 1440 });

  // Both logins read; neither writes directly.
  assert.equal((await asServer(db, owner, 'SELECT count(*)::int n FROM ua_cabinet.platform_settings', [])).at(0).n, 2);
  await rejects(asServer(db, owner, "UPDATE ua_cabinet.platform_settings SET value='false'", []), /permission denied/);
  await db.query('BEGIN'); await db.query('SET LOCAL ROLE ua_cabinet_delivery');
  assert.equal((await db.query("SELECT value FROM ua_cabinet.platform_settings WHERE key='channel_gate'")).rows[0].value, true);
  await rejects(db.query("DELETE FROM ua_cabinet.platform_settings"), /permission denied/);
  await db.query('ROLLBACK');
  // The bot asks through the delivery store.
  const store = createStagingInviteDeliveryStore({ pool: { connect: async () => ({ query: q => db.query(q), release() {} }) } });
  assert.equal(await store.readChannelSwitch(), true);
  await set('channel_gate', false);
  assert.equal(await store.readChannelSwitch(), false);

  await asOperator('platform-settings/001_down.sql');
  assert.equal(await store.readChannelSwitch(), null, 'without the table: not set');
  assert.equal((await db.query("SELECT to_regclass('ua_cabinet.platform_settings') t")).rows[0].t, null);
  await asOperator('platform-settings/001_up.sql');
  assert.deepEqual(await members(db), before);
});

test('002 adds the Owner-set required channels list without touching stored settings; 002_down withdraws it', async t => {
  const { db, asOperator } = await install(t);
  const before = await members(db);
  await asOperator('platform-settings/001_up.sql');
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id;
  const set = (key, value, actor = owner) => asServer(db, actor, 'SELECT ua_cabinet.owner_set_platform_setting($1,$2,$3::jsonb)', [actor, key, JSON.stringify(value)]);
  const stored = async () => Object.fromEntries((await db.query('SELECT key,value FROM ua_cabinet.platform_settings')).rows.map(r => [r.key, r.value]));
  await set('channel_gate', true); await set('default_test_minutes', 90);
  await rejects(set('required_channels', []), /SETTING_INVALID/);

  await asOperator('platform-settings/002_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  await rejects(asOperator('platform-settings/002_up.sql'), /already installed/);
  assert.deepEqual(await stored(), { channel_gate: true, default_test_minutes: 90 }, 'existing rows untouched');

  const ch = (username, title = 'Kanal') => ({ username, title });
  await rejects(set('required_channels', [ch('@PhysicsHubUZ')], teacher), /ASSIGN_FORBIDDEN/);
  for (const value of [{}, 'x', [ch('PhysicsHubUZ')], [ch('@ab')], [ch('@PhysicsHubUZ', '')], [ch('@PhysicsHubUZ', 'x'.repeat(129))],
    [{ ...ch('@PhysicsHubUZ'), extra: 1 }], [{ username: '@PhysicsHubUZ' }], [ch('@PhysicsHubUZ'), ch('@physicshubuz')],
    Array.from({ length: 11 }, (_, i) => ch('@Channel' + i))])
    await rejects(set('required_channels', value), /SETTING_INVALID/);
  await set('required_channels', [ch('@PhysicsHubUZ', 'Physics Hub UZ'), ch('@MathHubUZ', 'Math Hub UZ')]);
  await set('required_channels', []);
  assert.deepEqual((await stored()).required_channels, []);
  // The table check guards direct writes too (the Owner function is the only writer in practice).
  await rejects(db.query(`INSERT INTO ua_cabinet.platform_settings VALUES('required_channels','[1]','${owner}',1)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`), /platform_settings_value_check/);
  await rejects(db.query(`INSERT INTO ua_cabinet.platform_settings VALUES('other','true','${owner}',1)`), /platform_settings_key_check/);

  await asOperator('platform-settings/002_down.sql');
  assert.deepEqual(await stored(), { channel_gate: true, default_test_minutes: 90 });
  await rejects(set('required_channels', []), /SETTING_INVALID/);
  await set('default_test_minutes', 45);
  await asOperator('platform-settings/002_up.sql');
  assert.deepEqual(await members(db), before);
});
