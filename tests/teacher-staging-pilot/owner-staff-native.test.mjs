import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCluster, addProfile } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The Owner stops/reopens a student, releases a teacher from a group, removes the teacher role and changes a
// teacher's subject: each through one guarded function, for exactly the person (and group) it names.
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
    await db.query(sql, values);
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
}
const rejects = (promise, message) => assert.rejects(promise, error => { assert.match(error.message, message); return true; });
const members = db => db.query(`SELECT member::regrole::text,admin_option,inherit_option,set_option FROM pg_auth_members
  WHERE roleid='ua_owner'::regrole ORDER BY 1`).then(r => r.rows);

test('the Owner stops a student, releases and removes a teacher and changes a subject, and nothing wider', async t => {
  const { db, asOperator } = await install(t);
  const before = await members(db);
  await asOperator('owner-staff/001_up.sql');
  assert.deepEqual(await members(db), before, 'the operator keeps no Owner role access');
  const owner = (await provisionStaff(db, 'Ega', 'owner')).id, admin = (await provisionStaff(db, 'Admin', 'admin')).id;
  const teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id, other = (await provisionStaff(db, 'Boshqa ustoz', 'teacher')).id;
  const student = await addProfile(db, { name: 'Talaba', role: 'student', cabinetId: '5817703451', telegramId: 7100021 });
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika')");
  const call = (fn, args, actor = owner, opts) => asServer(db, actor, `SELECT ua_cabinet.${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')})`, args, opts);
  const person = async id => (await db.query(`SELECT p.enabled,p.roles,p.profile->'roles' AS profile_roles,
    (SELECT count(*)::int FROM ua_private.staff_access a WHERE a.person_id=p.id) access,
    (SELECT array_agg(subject_id ORDER BY subject_id) FROM ua_private.teacher_subject_approvals s WHERE s.person_id=p.id) subjects,
    (SELECT array_agg(subject_id ORDER BY subject_id) FROM ua_private.staff_subject_scope s WHERE s.person_id=p.id) scopes,
    (SELECT count(*)::int FROM ua_private.staff_group_scope s WHERE s.person_id=p.id AND s.revoked_at_ms IS NULL) open_groups
    FROM ua_private.people p WHERE p.id=$1`, [id])).rows[0];
  const group = async (teacherId, name) => {
    const id = randomUUID();
    await db.query("INSERT INTO ua_private.groups(id,revision,status) VALUES($1,1,'active')", [id]);
    await db.query('INSERT INTO ua_cabinet.group_requests(id,teacher_id,subject_id,name,active_group_id,approved_by) VALUES($1,$2,$3,$4,$1,$2)', [id, teacherId, 'physics', name]);
    await db.query('INSERT INTO ua_private.staff_group_scope(person_id,group_id,revoked_at_ms) VALUES($1,$2,NULL)', [teacherId, id]);
    return id;
  };

  // Only the signed-in Owner, in the domain phase, never on themself.
  for (const actor of [teacher, admin]) await rejects(call('owner_set_student_enabled', [actor, student, false], actor), /ASSIGN_FORBIDDEN/);
  await rejects(call('owner_set_student_enabled', [owner, student, false], owner, { phase: 'auth' }), /ASSIGN_FORBIDDEN/);
  await rejects(call('owner_remove_teacher', [owner, owner]), /ASSIGN_FORBIDDEN/);

  // 1) A student's access: off, then on. Teachers, admins and the Owner are not students.
  await call('owner_set_student_enabled', [owner, student, false]);
  assert.equal((await person(student)).enabled, false);
  await call('owner_set_student_enabled', [owner, student, true]);
  assert.equal((await person(student)).enabled, true);
  for (const id of [teacher, admin]) await rejects(call('owner_set_student_enabled', [owner, id, false]), /STAFF_TARGET_NOT_STUDENT/);
  assert.equal((await person(teacher)).enabled, true);

  // 2) Releasing closes exactly one teacher's access to exactly one group.
  const g1 = await group(teacher, 'A'), g2 = await group(other, 'B');
  await rejects(call('owner_release_teacher', [owner, teacher, g2]), /STAFF_NOT_IN_GROUP/);
  // 4) A teacher with a group keeps the subject.
  await rejects(call('owner_change_teacher_subject', [owner, teacher, 'math']), /STAFF_HAS_GROUPS/);
  await call('owner_release_teacher', [owner, teacher, g1]);
  assert.equal((await person(teacher)).open_groups, 0);
  assert.equal((await person(other)).open_groups, 1);
  await rejects(call('owner_release_teacher', [owner, teacher, g1]), /STAFF_NOT_IN_GROUP/);
  await rejects(call('owner_change_teacher_subject', [owner, teacher, 'kimyo']), /ASSIGN_SUBJECT_INVALID/);
  await call('owner_change_teacher_subject', [owner, teacher, 'math']);
  assert.deepEqual((await person(teacher)), { ...(await person(teacher)), subjects: ['math'], scopes: ['math'], access: 1 });
  await rejects(call('owner_change_teacher_subject', [owner, admin, 'math']), /STAFF_TARGET_NOT_TEACHER/);

  // 3) Removing: back to a student with no staff rows and every group access closed; admins are never removed.
  await rejects(call('owner_remove_teacher', [owner, admin]), /STAFF_TARGET_NOT_TEACHER/);
  await rejects(call('owner_remove_teacher', [owner, student]), /STAFF_TARGET_NOT_TEACHER/);
  await call('owner_remove_teacher', [owner, other]);
  const removed = await person(other);
  assert.deepEqual([removed.roles, removed.access, removed.subjects, removed.scopes, removed.open_groups, removed.enabled], [['student'], 0, null, null, 0, true]);
  assert.deepEqual(removed.profile_roles ?? ['student'], ['student']);
  assert.equal(Number((await db.query('SELECT count(*) n FROM ua_private.staff_group_scope WHERE person_id=$1', [other])).rows[0].n), 1, 'the closed access stays as history');
  // The same person can be appointed again.
  await asServer(db, owner, 'SELECT ua_cabinet.owner_assign_teacher_subject($1,$2,$3)', [owner, other, 'math']);
  assert.deepEqual((await person(other)).roles, ['teacher']);
  assert.equal((await person(admin)).access, 1);

  // The server role still has no direct write to roles, access or scopes.
  await rejects(asServer(db, owner, "UPDATE ua_private.people SET roles=ARRAY['student'] WHERE id=$1", [teacher]), /permission denied|policy/);
  await rejects(asServer(db, owner, 'DELETE FROM ua_private.staff_access WHERE person_id=$1', [teacher]), /permission denied|policy/);

  // Withdraw and install again; changes already made stay.
  await asOperator('owner-staff/001_down.sql');
  assert.equal((await db.query("SELECT to_regprocedure('ua_cabinet.owner_remove_teacher(uuid,uuid)') f")).rows[0].f, null);
  assert.deepEqual((await person(teacher)).subjects, ['math']);
  await asOperator('owner-staff/001_up.sql');
  assert.deepEqual(await members(db), before);
});
