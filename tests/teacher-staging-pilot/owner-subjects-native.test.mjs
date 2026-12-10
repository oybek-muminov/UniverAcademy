import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, addProfile } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The Owner adds subjects and appoints a Teacher in any listed subject. Additive: owner-assign keeps working as before.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
async function install(t) {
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
  await asOperator('single-role/001_single_role.sql');
  await asOperator('owner-assign/001_up.sql');
  return { db, asOperator };
}
// One call exactly as the cabinet server makes it: the server role, inside the signed-in actor's domain transaction.
async function asServer(db, actor, sql, values, { phase = 'domain', commit = true } = {}) {
  await db.query('BEGIN');
  try {
    await db.query('SET LOCAL ROLE ua_cabinet_stage');
    await db.query("SELECT set_config('ua.phase',$1,true),set_config('ua.person_id',$2,true)", [phase, actor]);
    await db.query(sql, values);
    await db.query(commit ? 'COMMIT' : 'ROLLBACK');
  } catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
}
const rejects = (promise, message) => assert.rejects(promise, error => { assert.match(error.message, message); return true; });
const members = db => db.query(`SELECT member::regrole::text,admin_option,inherit_option,set_option FROM pg_auth_members
  WHERE roleid='ua_owner'::regrole ORDER BY 1`).then(r => r.rows);
const subjectsOf = async (db, id) => (await db.query(`SELECT (SELECT array_agg(subject_id ORDER BY subject_id) FROM ua_private.teacher_subject_approvals WHERE person_id=$1) a,
  (SELECT array_agg(subject_id ORDER BY subject_id) FROM ua_private.staff_subject_scope WHERE person_id=$1) s,(SELECT roles FROM ua_private.people WHERE id=$1) r`, [id])).rows[0];

test('the Owner adds subjects and appoints in any listed one; the old physics path and its rules are untouched', async t => {
  const { db, asOperator } = await install(t);
  const before = await members(db);
  await asOperator('owner-subjects/001_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id;
  const student = await addProfile(db, { name: 'Talaba', role: 'student', cabinetId: '5817703441', telegramId: 7100011 });
  const other = await addProfile(db, { name: 'Boshqa', role: 'student', cabinetId: '5817703442', telegramId: 7100012 });
  const add = (id, title, actor = owner, opts) => asServer(db, actor, 'SELECT ua_cabinet.owner_add_subject($1,$2,$3)', [actor, id, title], opts);

  assert.deepEqual((await db.query('SELECT id,title FROM ua_cabinet.subjects')).rows, [{ id: 'physics', title: 'Fizika' }]);
  // The server role reads the list but cannot write it directly.
  await rejects(asServer(db, owner, "INSERT INTO ua_cabinet.subjects(id,title) VALUES('x','X')"), /permission denied/);
  // Only the signed-in Owner, only in the domain phase.
  await rejects(add('math', 'Matematika', teacher), /ASSIGN_FORBIDDEN/);
  await rejects(add('math', 'Matematika', owner, { phase: 'auth' }), /ASSIGN_FORBIDDEN/);
  await rejects(asServer(db, teacher, 'SELECT ua_cabinet.owner_add_subject($1,$2,$3)', [owner, 'math', 'Matematika']), /ASSIGN_FORBIDDEN/);
  for (const [id, title] of [['Math', 'Matematika'], ['math', ' Matematika'], ['math', 'M'], ['math', 'A\nB'], ['1x', 'Kimyo']])
    await rejects(add(id, title), /SUBJECT_INVALID/);
  await add('math', 'Matematika');
  await add('ona-tili', 'Ona tili');
  await rejects(add('math', 'Algebra'), /SUBJECT_DUPLICATE/);
  await rejects(add('fizika', 'FIZIKA'), /SUBJECT_DUPLICATE/);
  assert.deepEqual((await db.query('SELECT id,title,created_by FROM ua_cabinet.subjects ORDER BY id')).rows,
    [{ id: 'math', title: 'Matematika', created_by: owner }, { id: 'ona-tili', title: 'Ona tili', created_by: owner }, { id: 'physics', title: 'Fizika', created_by: null }]);

  // The old physics-only appointment still refuses another subject; the new one takes any listed subject.
  const assignOld = (target, subject) => asServer(db, owner, 'SELECT ua_cabinet.owner_assign_teacher($1,$2,$3)', [owner, target, subject]);
  const assignNew = (target, subject, actor = owner) => asServer(db, actor, 'SELECT ua_cabinet.owner_assign_teacher_subject($1,$2,$3)', [actor, target, subject]);
  await rejects(assignOld(student, 'math'), /ASSIGN_SUBJECT_INVALID/);
  await rejects(assignNew(student, 'kimyo'), /ASSIGN_SUBJECT_INVALID/);
  await rejects(assignNew(student, 'math', teacher), /ASSIGN_FORBIDDEN/);
  await rejects(assignNew(owner, 'math'), /ASSIGN_FORBIDDEN/);
  await assignNew(student, 'math');
  assert.deepEqual(await subjectsOf(db, student), { a: ['math'], s: ['math'], r: ['teacher'] });
  await rejects(assignNew(student, 'math'), /ASSIGN_TARGET_NOT_STUDENT/);
  await assignOld(other, 'physics');
  assert.deepEqual(await subjectsOf(db, other), { a: ['physics'], s: ['physics'], r: ['teacher'] });

  // Withdrawing removes only the list and its paths; appointed teachers keep their subject. It installs again cleanly.
  await asOperator('owner-subjects/001_down.sql');
  assert.equal((await db.query("SELECT to_regclass('ua_cabinet.subjects') t")).rows[0].t, null);
  assert.deepEqual(await subjectsOf(db, student), { a: ['math'], s: ['math'], r: ['teacher'] });
  assert.ok((await db.query("SELECT to_regprocedure('ua_cabinet.owner_assign_teacher(uuid,uuid,text)') f")).rows[0].f);
  await asOperator('owner-subjects/001_up.sql');
  assert.deepEqual(await members(db), before);
});
