import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// A group is a set of students. Each subject in it comes from one attached teacher; the same teacher
// may teach in several groups, and a group may have no teacher at all. Only the Owner attaches,
// detaches and names a supervisor; the database re-checks the Owner and the three-part access rule.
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
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql',
    'owner-staff/001_up.sql', 'group-supervisor/001_up.sql']) await asOperator(file);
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

async function world(db) {
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id,
    admin = (await provisionStaff(db, 'Admin', 'admin')).id,
    a = (await provisionStaff(db, 'Fizika A', 'teacher')).id,
    b = (await provisionStaff(db, 'Matematika B', 'teacher')).id;
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika') ON CONFLICT DO NOTHING");
  await db.query("UPDATE ua_private.teacher_subject_approvals SET subject_id='math' WHERE person_id=$1", [b]);
  const group = async (teacherId, { active = true, subject = 'physics', name = 'G' } = {}) => {
    const id = randomUUID();
    if (active) await db.query("INSERT INTO ua_private.groups(id,revision,status) VALUES($1,1,'active')", [id]);
    await db.query('INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name,active_group_id,approved_by) VALUES($1,$2,$3,$4,$5,$6)',
      [id, teacherId, subject, name, active ? id : null, active ? teacherId : null]);
    if (active && teacherId) await db.query(`INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms) VALUES($1,$2,NULL)
      ON CONFLICT (person_id,group_id) DO UPDATE SET revoked_at_ms=NULL`, [teacherId, id]);
    return id;
  };
  return { owner, admin, a, b, group };
}

test('the migration backfills the creator as the one subject teacher and supervisor', async t => {
  const { db, asOperator } = await install(t);
  // All prerequisites are already installed here; a later run is still refused.
  const before = await members(db);
  const { a, group } = await world(db);
  const active = await group(a), waiting = await group(a, { active: false });
  await asOperator('group-teachers/001_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  await rejects(asOperator('group-teachers/001_up.sql'), /already installed/);

  const rows = (await db.query('SELECT group_id,teacher_id,subject_id FROM ua_cabinet.group_teachers ORDER BY group_id')).rows;
  assert.deepEqual(rows, [{ group_id: active, teacher_id: a, subject_id: 'physics' }]);
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.group_teachers WHERE group_id=$1', [waiting])).rows[0].n, 0);
  assert.equal((await db.query('SELECT teacher_id FROM ua_cabinet.group_supervisors WHERE group_id=$1', [active])).rows[0].teacher_id, a);

  // A released creator was not backfilled: that group is teacherless, exactly as before.
  const released = await group(a);
  await db.query('UPDATE ua_private.staff_group_scope SET revoked_at_ms=1 WHERE person_id=$1 AND group_id=$2', [a, released]);
  await db.query('DELETE FROM ua_cabinet.group_teachers WHERE group_id=$1', [released]);
  await db.query('DELETE FROM ua_cabinet.group_supervisors WHERE group_id=$1', [released]);
  await asOperator('group-teachers/001_down.sql');
  assert.equal((await db.query("SELECT to_regclass('ua_cabinet.group_teachers') t")).rows[0].t, null);
  await asOperator('group-teachers/001_up.sql');
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.group_teachers WHERE group_id=$1', [released])).rows[0].n, 0);
  assert.deepEqual(await members(db), before);
});

test('only the Owner attaches and detaches; a subject has one teacher and a teacher is added once', async t => {
  const { db, asOperator } = await install(t);
  await asOperator('group-teachers/001_up.sql');
  const { owner, admin, a, b, group } = await world(db);
  const g = await group(a), pending = await group(a, { active: false });
  const attach = (group, teacher, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_attach_group_teacher($1,$2,$3)', [actor, group, teacher], opts);
  const detach = (group, teacher, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_detach_group_teacher($1,$2,$3)', [actor, group, teacher], opts);
  const role = async (group, teacher) => (await db.query(`SELECT t.subject_id,(s.revoked_at_ms IS NULL) open,
    EXISTS(SELECT FROM ua_cabinet.group_supervisors p WHERE p.group_id=t.group_id AND p.teacher_id=t.teacher_id) supervisor
    FROM ua_cabinet.group_teachers t LEFT JOIN ua_private.staff_group_scope s ON s.person_id=t.teacher_id AND s.group_id=t.group_id
    WHERE t.group_id=$1 AND t.teacher_id=$2`, [group, teacher])).rows[0] ?? null;

  for (const actor of [a, admin]) await rejects(attach(g, b, actor), /ASSIGN_FORBIDDEN/);
  await rejects(attach(g, b, owner, { phase: 'auth' }), /ASSIGN_FORBIDDEN/);
  await rejects(attach(pending, b), /GROUP_TEACHER_GROUP_NOT_FOUND/);
  await rejects(attach(randomUUID(), b), /GROUP_TEACHER_GROUP_NOT_FOUND/);
  await rejects(attach(g, admin), /STAFF_TARGET_NOT_TEACHER/);
  await rejects(attach(g, owner), /ASSIGN_FORBIDDEN/);

  await attach(g, b);
  assert.deepEqual(await role(g, b), { subject_id: 'math', open: true, supervisor: false }, 'the subject comes from the teacher');
  assert.equal((await db.query('SELECT 1 FROM ua_private.staff_group_scope WHERE person_id=$1 AND group_id=$2 AND revoked_at_ms IS NULL', [b, g])).rows.length, 1);
  await rejects(attach(g, b), /TEACHER_ALREADY_IN_GROUP/);

  // The creator holds physics (the group was made after the migration, so attach it explicitly).
  await attach(g, a);
  const c = (await provisionStaff(db, 'Fizika C', 'teacher')).id;
  await rejects(attach(g, c), /SUBJECT_TAKEN/);

  // Detach closes the scope row and removes the row; a second detach is refused.
  await detach(g, b);
  assert.equal(await role(g, b), null);
  assert.equal((await db.query('SELECT revoked_at_ms FROM ua_private.staff_group_scope WHERE person_id=$1 AND group_id=$2', [b, g])).rows[0].revoked_at_ms !== null, true);
  await rejects(detach(g, b), /TEACHER_NOT_IN_GROUP/);

  // Re-attaching the same teacher reopens the same scope row (the primary key never changes).
  await attach(g, b);
  assert.deepEqual(await role(g, b), { subject_id: 'math', open: true, supervisor: false });
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_private.staff_group_scope WHERE person_id=$1 AND group_id=$2', [b, g])).rows[0].n, 1);

  // One teacher may be in several groups.
  const other = await group(b, { subject: 'math' });
  await attach(other, b);
  await attach(other, a);
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.group_teachers WHERE teacher_id=$1', [b])).rows[0].n, 2);

  // The server still cannot write the table directly.
  await rejects(asServer(db, owner, "INSERT INTO ua_cabinet.group_teachers VALUES($1,$2,'physics',$2,1)", [pending, a]), /row-level security|permission denied/);
  await rejects(asServer(db, a, 'DELETE FROM ua_cabinet.group_teachers WHERE group_id=$1', [g]), /row-level security|permission denied|must be owner/);
});

test('any attached teacher can supervise; detaching a supervisor removes the badge', async t => {
  const { db, asOperator } = await install(t);
  await asOperator('group-teachers/001_up.sql');
  const { owner, a, b, group } = await world(db);
  const g = await group(a);
  const attach = target => asServer(db, owner, 'SELECT ua_cabinet.owner_attach_group_teacher($1,$2,$3)', [owner, g, target]);
  const set = (target, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_set_group_supervisor_multi($1,$2,$3)', [actor, g, target], opts);
  const clear = (actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_clear_group_supervisor($1,$2)', [actor, g], opts);
  const supervisor = async () => (await db.query('SELECT teacher_id FROM ua_cabinet.group_supervisors WHERE group_id=$1', [g])).rows[0]?.teacher_id ?? null;

  await attach(b);
  await set(b);
  assert.equal(await supervisor(), b);
  await rejects(set(b), /SUPERVISOR_UNCHANGED/);
  await rejects(set(a, b), /ASSIGN_FORBIDDEN/);
  await clear();
  assert.equal(await supervisor(), null);
  await rejects(clear(), /SUPERVISOR_NOT_SET/);
  // Not attached, not a supervisor.
  const c = (await provisionStaff(db, 'Fizika C', 'teacher')).id;
  await rejects(set(c), /SUPERVISOR_NOT_ASSIGNED/);

  // Detaching the supervisor removes the supervisor row with it.
  await set(b);
  await asServer(db, owner, 'SELECT ua_cabinet.owner_detach_group_teacher($1,$2,$3)', [owner, g, b]);
  assert.equal(await supervisor(), null);
});

test('a released creator group is retired; a group with a member is not', async t => {
  const { db, asOperator } = await install(t);
  await asOperator('group-teachers/001_up.sql');
  const { owner, a } = await world(db);
  const student = (await provisionStaff(db, 'O‘quvchi', 'student')).id;
  const group = async () => {
    const id = randomUUID();
    await db.query("INSERT INTO ua_private.groups(id,revision,status) VALUES($1,1,'active')", [id]);
    await db.query('INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name,active_group_id,approved_by) VALUES($1,$2,$3,$4,$1,$2)',
      [id, a, 'physics', 'Ega guruhi']);
    await db.query('INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms) VALUES($1,$2,NULL)', [a, id]);
    return id;
  };
  const retire = id => asServer(db, owner, 'SELECT ua_cabinet.owner_retire_teacherless_group($1,$2)', [owner, id]);
  const clean = await group();
  // The Owner check and the empty rule are real.
  await rejects(asServer(db, a, 'SELECT ua_cabinet.owner_retire_teacherless_group($1,$2)', [a, clean]), /ASSIGN_FORBIDDEN/);
  // The creator is detached first: this is the "released creator" group the function exists for.
  await asServer(db, owner, 'SELECT ua_cabinet.owner_attach_group_teacher($1,$2,$3)', [owner, clean, a]);
  await asServer(db, owner, 'SELECT ua_cabinet.owner_detach_group_teacher($1,$2,$3)', [owner, clean, a]);
  assert.deepEqual(await retire(clean), [{ owner_retire_teacherless_group: 'deleted' }]);
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.group_requests WHERE id=$1', [clean])).rows[0].n, 0);

  // A group with a member is never removed.
  const staffed = await group();
  await db.query('BEGIN');
  try {
    await db.query("UPDATE ua_private.memberships SET active=true,revision=1,affinity_group_id=$2 WHERE person_id=$1", [student, staffed]);
    await db.query("UPDATE ua_private.people SET profile=jsonb_set(profile,'{active_group_id}',to_jsonb($2::text)) WHERE id=$1", [student, staffed]);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  await rejects(retire(staffed), /GROUP_NOT_EMPTY/);
  // No foreign key leaves the old table behind.
  await rejects(retire(randomUUID()), /GROUP_NOT_FOUND/);
});
