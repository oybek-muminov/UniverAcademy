import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCabinetApi } from '../../runtime/teacher-cabinet-api.mjs';
import { createCluster, createServiceLogin } from './cluster.mjs';
import { ownerParty, party, provisionStaff, provisionStudent, testClerk } from './credentials.mjs';
import { apiOrigin, good, rejected, routes, studentOrigin } from './requests.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// The whole 3.1 story over HTTP with group-teachers/001 installed: a physics teacher opens a group
// (no subject is asked), the Owner attaches a mathematics teacher, both give their own subject's
// test to the same group, the student solves both, and each teacher sees only their own results.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const plainTest = title => {
  const options = ['1', '2', '3', '4'].map(markdown => ({ id: randomUUID(), blocks: [{ type: 'text', markdown }] }));
  return { title, duration_seconds: 300, questions: [{ id: randomUUID(), position: 1, expected_revision: 0, prompt_blocks: [{ type: 'text', markdown: '2+2?' }],
    options, correct_option_id: options[3].id, explanation_blocks: [] }] };
};
async function bad(reply, status, code) {
  const r = await reply, body = await r.json();
  assert.equal(r.status, status, JSON.stringify(body));
  if (code) assert.equal(body.error?.code, code, JSON.stringify(body));
}

test('one group, two subjects: both teachers teach it, only the supervisor runs the roster', { timeout: 240000 }, async t => {
  const cluster = await createCluster(), db = cluster.admin;
  let pool;
  t.after(async () => { try { await pool?.end(); } finally { await cluster.close(); } });
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db, 'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const table of ['group_requests', 'test_owners', 'media', 'assignment_media', 'invites', 'redemptions', 'private_starts', 'invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.' + table + ' OWNER TO ua_owner');
  await db.query(await migration('teacher-staging/draft-edit/001_up.sql'));
  await db.query(await migration('teacher-staging/delete-archive/001_up.sql'));
  await db.query(await migration('teacher-staging/delete-archive/002_up.sql'));
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  await db.query(`CREATE ROLE managed_operator NOLOGIN BYPASSRLS NOSUPERUSER NOINHERIT;
    GRANT pg_read_all_data TO managed_operator WITH INHERIT TRUE,SET FALSE;
    GRANT ua_owner,ua_access_locator_owner,ua_deletion_executor TO managed_operator WITH ADMIN TRUE,INHERIT FALSE,SET FALSE`);
  const asOperator = async file => {
    await db.query('SET SESSION AUTHORIZATION managed_operator');
    try { await db.query(await migration(file)); } finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql',
    'owner-staff/001_up.sql', 'group-supervisor/001_up.sql', 'group-teachers/001_up.sql']) await asOperator(file);

  const login = await createServiceLogin(cluster, 'qa_group_teachers', [
    { role: 'ua_api_login', inherit: true, set: false }, { role: 'ua_cabinet_stage', inherit: false, set: true }]);
  pool = new pg.Pool({ connectionString: login, max: 4 });
  const clerk = await testClerk();
  const api = createCabinetApi({ enabled: true, pool, teacherOrigin: party, ownerOrigin: ownerParty, studentOrigin, apiOrigin,
    verifier: clerk.verifier, liveness: clerk.liveness, allowLegacyTelegram: false }, async () => { throw new Error('no media'); });

  const owner = await provisionStaff(db, 'Loyiha egasi', 'owner');
  const a = await provisionStaff(db, 'Fizika A', 'teacher');   // physics, by default
  const b = await provisionStaff(db, 'Matematika B', 'teacher');
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika') ON CONFLICT DO NOTHING");
  await db.query("UPDATE ua_private.teacher_subject_approvals SET subject_id='math' WHERE person_id=$1", [b.id]);
  await db.query("UPDATE ua_private.staff_subject_scope SET subject_id='math' WHERE person_id=$1", [b.id]);
  const c = await provisionStaff(db, 'Fizika C', 'teacher');   // second physics teacher, for SUBJECT_TAKEN
  const pupil = await provisionStudent(db, 'Talaba', '0101000091', 712300091, { clerk });
  const second = await provisionStudent(db, 'Ikkinchi', '0101000092', 712300092, { clerk });

  const ega = routes(api, 'owner', await clerk.sign(owner.subject, { azp: ownerParty }));
  const ta = routes(api, 'teacher', await clerk.sign(a.subject));
  const tb = routes(api, 'teacher', await clerk.sign(b.subject));
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];
  const groupOf = async dash => (await good(dash.dashboard())).groups.find(g => g.id === group.id);
  let group, physicsTest, mathTest, physicsAssignment, mathAssignment;

  await t.test('the physics teacher opens the group without choosing a subject and is its supervisor', async () => {
    group = await good(ta.command('createGroup', { name: '11-A' }));
    assert.equal(group.status, 'active');
    assert.deepEqual(group.teachers.map(x => [x.teacherId, x.subjectId, x.supervisor]), [[a.id, 'physics', true]]);
    assert.equal(group.mySubjectId, 'physics');
    assert.equal(group.iAmSupervisor, true);
    assert.equal((await one('SELECT subject_id s FROM ua_cabinet.group_teachers WHERE group_id=$1 AND teacher_id=$2', [group.id, a.id])).s, 'physics');
    // The Owner's own group opening still needs 002, so it stays unavailable and hidden.
    await bad(ega.command('createGroup', { name: 'Egadan' }), 409, 'FEATURE_NOT_INSTALLED');
  });

  await t.test('the Owner attaches the mathematics teacher; duplicates and taken subjects are refused', async () => {
    await good(ega.command('attachGroupTeacher', { groupId: group.id, teacherId: b.id }));
    const seen = await groupOf(tb);
    assert.equal(seen.mySubjectId, 'math');
    assert.equal(seen.iAmSupervisor, false);
    assert.deepEqual(seen.teachers.map(x => x.subjectId).sort(), ['math', 'physics']);
    await bad(ega.command('attachGroupTeacher', { groupId: group.id, teacherId: b.id }), 409, 'TEACHER_ALREADY_IN_GROUP');
    await bad(ega.command('attachGroupTeacher', { groupId: group.id, teacherId: c.id }), 409, 'SUBJECT_TAKEN');
  });

  await t.test('only the supervisor changes the roster', async () => {
    await bad(tb.command('addMember', { groupId: group.id, univeracademy_id: pupil.cabinetId }), 403, 'NOT_GROUP_SUPERVISOR');
    await good(ta.command('addMember', { groupId: group.id, univeracademy_id: pupil.cabinetId }));
  });

  await t.test('each teacher gives only their own subject test; the student solves both', async () => {
    physicsTest = await good(ta.command('importTest', plainTest('Fizika testi')));
    await good(ta.command('publishTest', { testId: physicsTest.id }));
    mathTest = await good(tb.command('importTest', plainTest('Matematika testi')));
    assert.equal(mathTest.subjectId, 'math');
    await good(tb.command('publishTest', { testId: mathTest.id }));

    physicsAssignment = await good(ta.command('assignTest', { groupId: group.id, testId: physicsTest.id }));
    await bad(ta.command('assignTest', { groupId: group.id, testId: mathTest.id }), 404);
    await bad(tb.command('assignTest', { groupId: group.id, testId: physicsTest.id }), 404);
    mathAssignment = await good(tb.command('assignTest', { groupId: group.id, testId: mathTest.id }));

    const student = routes(api, 'student', pupil.token);
    const home = await good(student.dashboard());
    assert.deepEqual(home.assignments.map(x => [x.title, x.subjectName]).sort(),
      [['Fizika testi', 'Fizika'], ['Matematika testi', 'Matematika']]);
    for (const assignment of [physicsAssignment, mathAssignment]) {
      const attempt = await good(student.command('startAttempt', { assignmentId: assignment.id }));
      const q = attempt.questions[0];
      await good(student.command('saveAnswer', { attemptId: attempt.id, questionId: q.id,
        optionId: q.options.find(o => o.text.startsWith('4')).id, expectedRevision: 0 }));
      assert.equal((await good(student.command('submitAttempt', { attemptId: attempt.id }))).percentage, '100.00');
    }
  });

  await t.test('each teacher sees only their own subject results', async () => {
    assert.deepEqual((await good(ta.dashboard())).results.map(r => r.title), ['Fizika testi']);
    assert.deepEqual((await good(tb.dashboard())).results.map(r => r.title), ['Matematika testi']);
  });

  await t.test('the Owner dashboard and snapshot load with both teachers attached', async () => {
    assert.equal((await good(ega.dashboard())).role, 'owner');
    const snap = await good(ega.call('snapshot'));
    const mine = snap.groups.find(g => g.id === group.id);
    assert.deepEqual(mine.teachers.map(x => x.subjectId).sort(), ['math', 'physics']);
    assert.equal(mine.supervisorId, a.id);
    assert.equal(snap.groupTeachers, true);
    assert.equal(snap.groupCreate, false);
  });

  await t.test('the Owner gives the mathematics test in the mathematics teacher’s name', async () => {
    const extra = await good(tb.command('importTest', plainTest('Qo‘shimcha matematika')));
    await good(tb.command('publishTest', { testId: extra.id }));
    const given = await good(ega.command('assignTest', { groupId: group.id, testId: extra.id }));
    assert.equal((await one('SELECT teacher_id t FROM ua_cabinet.test_owners WHERE version_id=$1', [extra.id])).t, b.id);
    assert.equal((await one('SELECT group_id g FROM ua_private.assignments WHERE id=$1', [given.id])).g, group.id);
    await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
    await db.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb((extract(epoch FROM now())*1000-1000)::bigint)) WHERE id=$1", [given.id]);
    await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');
  });

  await t.test('detaching with an open test is refused; after it closes the teacher leaves cleanly', async () => {
    await bad(ega.command('detachGroupTeacher', { groupId: group.id, teacherId: b.id }), 409, 'GROUP_HAS_OPEN_TEST');
    await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
    await db.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb((extract(epoch FROM now())*1000-1000)::bigint)) WHERE id=$1", [mathAssignment.id]);
    await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');
    await good(ega.command('detachGroupTeacher', { groupId: group.id, teacherId: b.id }));
    assert.equal(await groupOf(tb), undefined);
    assert.equal((await groupOf(ta)).teachers.length, 1);
    // Old mathematics results survive; physics keeps working.
    const home = await good(ta.dashboard());
    assert.deepEqual(home.results.map(r => r.title), ['Fizika testi']);
    assert.equal((await one('SELECT count(*)::int n FROM ua_private.ordinary_results')).n, 2);
  });

  await t.test('the Owner can make the other teacher supervisor; detaching them leaves the Owner in charge', async () => {
    await good(ega.command('attachGroupTeacher', { groupId: group.id, teacherId: b.id }));
    await good(ega.command('setGroupSupervisor', { groupId: group.id, teacherId: b.id }));
    await good(tb.command('addMember', { groupId: group.id, univeracademy_id: second.cabinetId }));
    await bad(ta.command('addMember', { groupId: group.id, univeracademy_id: pupil.cabinetId }), 403, 'NOT_GROUP_SUPERVISOR');
    await good(ega.command('detachGroupTeacher', { groupId: group.id, teacherId: b.id }));
    // No supervisor now: teachers cannot change the roster, the Owner still can.
    await bad(ta.command('removeMember', { groupId: group.id, univeracademy_id: second.cabinetId }), 409, 'GROUP_WITHOUT_SUPERVISOR');
    // The Owner also cannot remove a student while a test is open, so close the physics window first.
    await db.query('ALTER TABLE ua_private.assignments DISABLE TRIGGER USER');
    await db.query("UPDATE ua_private.assignments SET record=jsonb_set(record,'{admission,closesAt}',to_jsonb((extract(epoch FROM now())*1000-1000)::bigint)) WHERE id=$1", [physicsAssignment.id]);
    await db.query('ALTER TABLE ua_private.assignments ENABLE TRIGGER USER');
    await good(ega.command('removeMember', { groupId: group.id, univeracademy_id: second.cabinetId }));
    assert.equal((await groupOf(ta)).iAmSupervisor, false);
  });
});
