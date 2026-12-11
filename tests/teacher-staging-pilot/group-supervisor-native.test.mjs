import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The Owner names a group's supervisor: a badge only, stored through one guarded function, for an active group
// and an enabled teacher of the group's subject. Nothing else about the teacher changes.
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

test('the Owner changes a group supervisor within the group subject, and nothing else changes', async t => {
  const { db, asOperator } = await install(t);
  // Needs owner-staff first.
  await rejects(asOperator('group-supervisor/001_up.sql'), /Expected managed cabinet with owner-staff/);
  await asOperator('owner-staff/001_up.sql');
  const before = await members(db);
  await asOperator('group-supervisor/001_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  await rejects(asOperator('group-supervisor/001_up.sql'), /already installed/);

  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, admin = (await provisionStaff(db, 'Admin', 'admin')).id;
  const a = (await provisionStaff(db, 'Ustoz A', 'teacher')).id, c = (await provisionStaff(db, 'Ustoz C', 'teacher')).id;
  const m = (await provisionStaff(db, 'Ustoz M', 'teacher')).id;
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika')");
  await db.query("UPDATE ua_private.teacher_subject_approvals SET subject_id='math' WHERE person_id=$1", [m]);
  const group = async (teacherId, { active = true } = {}) => {
    const id = randomUUID();
    if (active) await db.query("INSERT INTO ua_private.groups(id,revision,status) VALUES($1,1,'active')", [id]);
    await db.query('INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name,active_group_id,approved_by) VALUES($1,$2,$3,$4,$5,$6)',
      [id, teacherId, 'physics', 'G', active ? id : null, active ? teacherId : null]);
    if (active) await db.query('INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms) VALUES($1,$2,NULL)', [teacherId, id]);
    return id;
  };
  const g = await group(a), waiting = await group(a, { active: false });
  const set = (target, groupId = g, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_set_group_supervisor($1,$2,$3)', [actor, groupId, target], opts);
  const supervisor = async id => (await db.query('SELECT teacher_id FROM ua_cabinet.group_supervisors WHERE group_id=$1', [id])).rows[0]?.teacher_id ?? null;
  const access = async id => (await db.query(`SELECT p.roles,(SELECT count(*)::int FROM ua_private.staff_group_scope s WHERE s.person_id=p.id AND s.revoked_at_ms IS NULL) open_groups
    FROM ua_private.people p WHERE p.id=$1`, [id])).rows[0];

  // Only the signed-in Owner, in the domain phase.
  for (const actor of [a, admin]) await rejects(set(c, g, actor), /ASSIGN_FORBIDDEN/);
  await rejects(set(c, g, owner, { phase: 'auth' }), /ASSIGN_FORBIDDEN/);
  // An active group, a teacher (not admin, not Owner), of the group's subject, not the current supervisor.
  await rejects(set(c, waiting), /SUPERVISOR_GROUP_NOT_FOUND/);
  await rejects(set(c, randomUUID()), /SUPERVISOR_GROUP_NOT_FOUND/);
  await rejects(set(admin), /STAFF_TARGET_NOT_TEACHER/);
  await rejects(set(owner), /ASSIGN_FORBIDDEN/);
  await rejects(set(m), /SUPERVISOR_SUBJECT/);
  await rejects(set(a), /SUPERVISOR_UNCHANGED/);
  assert.equal(await supervisor(g), null, 'by default the teacher who opened the group supervises it');

  const cBefore = await access(c), aBefore = await access(a);
  await set(c);
  assert.equal(await supervisor(g), c);
  assert.deepEqual([await access(c), await access(a)], [cBefore, aBefore], 'a badge only: roles and group access stay');
  await rejects(set(c), /SUPERVISOR_UNCHANGED/);
  await set(a);
  assert.equal(await supervisor(g), a);

  // The server reads the list but never writes it directly.
  assert.equal((await asServer(db, owner, 'SELECT count(*)::int n FROM ua_cabinet.group_supervisors', [])).at(0).n, 1);
  await rejects(asServer(db, owner, 'UPDATE ua_cabinet.group_supervisors SET teacher_id=$1', [c]), /permission denied/);
  await rejects(asServer(db, owner, 'INSERT INTO ua_cabinet.group_supervisors VALUES($1,$2,$2,1)', [waiting, c]), /permission denied/);

  // Deleting the group removes its row.
  await db.query('DELETE FROM ua_cabinet.group_requests WHERE id=$1', [g]);
  assert.equal(Number((await db.query('SELECT count(*) n FROM ua_cabinet.group_supervisors')).rows[0].n), 0);

  // Withdraw and install again.
  await asOperator('group-supervisor/001_down.sql');
  assert.equal((await db.query("SELECT to_regclass('ua_cabinet.group_supervisors') t")).rows[0].t, null);
  await asOperator('group-supervisor/001_up.sql');
  assert.deepEqual(await members(db), before);
});
