import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCabinetApi } from '../../runtime/teacher-cabinet-api.mjs';
import { cleanSubjectTitle, subjectIdFor } from '../../runtime/owner-subjects.mjs';
import { createCluster, createServiceLogin } from './cluster.mjs';
import { issuer, party, ownerParty, provisionStaff, provisionStudent, testClerk } from './credentials.mjs';
import { apiOrigin, studentOrigin, routes, good, rejected } from './requests.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');

test('subject names are cleaned and given stable ids; physics and mathematics keep the ids already in use', () => {
  assert.equal(cleanSubjectTitle('  Ona   tili '), 'Ona tili');
  for (const bad of ['', 'A', 'x'.repeat(41), '<b>', '-Kimyo', 'Kimyo;', 7]) assert.throws(() => cleanSubjectTitle(bad));
  assert.deepEqual(['Fizika', 'MATEMATIKA', 'Ona tili', 'O‘zbek tili', 'Ingliz tili 2', 'Кимё'].map(subjectIdFor),
    ['physics', 'math', 'ona-tili', 'ozbek-tili', 'ingliz-tili-2', subjectIdFor('Кимё')]);
  assert.match(subjectIdFor('Кимё'), /^s-[0-9a-f]{12}$/);
});

test('over HTTP the Owner adds a subject and appoints a Teacher in it; before the migration only physics works', async t => {
  const cluster = await createCluster(), db = cluster.admin;
  let pool;
  t.after(async () => { try { await pool?.end(); } finally { await cluster.close(); } });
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
    try { await db.query(await migration(file)); } finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql']) await asOperator(file);
  const login = await createServiceLogin(cluster, 'qa_owner_subjects', [
    { role: 'ua_api_login', inherit: true, set: false }, { role: 'ua_cabinet_stage', inherit: false, set: true }]);
  pool = new pg.Pool({ connectionString: login, max: 4 });
  const clerk = await testClerk();
  const owner = await provisionStaff(db, 'Loyiha egasi', 'owner'), teacher = await provisionStaff(db, 'Ustoz', 'teacher');
  const a = await provisionStudent(db, 'Birinchi', '0101000071', 712300071, { clerk });
  const b = await provisionStudent(db, 'Ikkinchi', '0101000072', 712300072, { clerk });
  const api = createCabinetApi({ enabled: true, pool, teacherOrigin: party, studentOrigin, apiOrigin, ownerOrigin: ownerParty,
    verifier: clerk.verifier, liveness: clerk.liveness, allowLegacyTelegram: false }, async () => { throw new Error('no media'); });
  const ega = routes(api, 'owner', await clerk.sign(owner.subject, { azp: ownerParty }));
  const subjectsOf = async id => (await db.query('SELECT array_agg(subject_id ORDER BY subject_id) s FROM ua_private.teacher_subject_approvals WHERE person_id=$1', [id])).rows[0].s;

  // Before the migration: no list, no adding, physics only.
  assert.equal((await good(ega.call('snapshot'))).subjects, null);
  await rejected(ega.command('addSubject', { title: 'Matematika' }), 503);
  await rejected(ega.command('assignTeacher', { univeracademy_id: a.cabinetId, subjectId: 'math' }), 422);

  await asOperator('owner-subjects/001_up.sql');
  assert.deepEqual((await good(ega.call('snapshot'))).subjects.map(s => [s.id, s.title]), [['physics', 'Fizika']]);
  // Only the Owner adds; a teacher's token is refused on the Owner surface.
  await rejected(routes(api, 'owner', await clerk.sign(teacher.subject, { azp: ownerParty })).command('addSubject', { title: 'Kimyo' }), 403);
  await rejected(ega.command('addSubject', { title: 'x' }), 422);
  const key = randomUUID();
  const added = await good(ega.command('addSubject', { title: ' Matematika ' }, key));
  assert.deepEqual(added, { id: 'math', title: 'Matematika' });
  assert.deepEqual(await good(ega.command('addSubject', { title: ' Matematika ' }, key)), added);
  const duplicate = await ega.command('addSubject', { title: 'matematika' });
  assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).error.code, 'SUBJECT_DUPLICATE');
  const snap = await good(ega.call('snapshot'));
  assert.deepEqual(snap.subjects.map(s => s.id), ['physics', 'math']);
  assert.ok(snap.history.some(h => h.action === 'addSubject'));

  await rejected(ega.command('assignTeacher', { univeracademy_id: a.cabinetId, subjectId: 'kimyo' }), 422);
  assert.deepEqual(await good(ega.command('addSubject', { title: 'Kimyo' })), { id: 'kimyo', title: 'Kimyo' });
  assert.equal((await good(ega.command('assignTeacher', { univeracademy_id: a.cabinetId, subjectId: 'kimyo' }))).subjectId, 'kimyo');
  assert.deepEqual(await subjectsOf(a.id), ['kimyo']);
  // With physics taken off the list (as the pre-pilot reset does), physics cannot be appointed until the Owner adds it again.
  await db.query("DELETE FROM ua_cabinet.subjects WHERE id='physics'");
  await rejected(ega.command('assignTeacher', { univeracademy_id: b.cabinetId }), 422);
  assert.deepEqual(await subjectsOf(b.id), null);
  assert.deepEqual(await good(ega.command('addSubject', { title: 'Fizika' })), { id: 'physics', title: 'Fizika' });
  await good(ega.command('assignTeacher', { univeracademy_id: b.cabinetId }));
  assert.deepEqual(await subjectsOf(b.id), ['physics']);
  // The new chemistry teacher sees the subject by the name the Owner gave it.
  await db.query('INSERT INTO ua_private.staff_identities(issuer,provider_subject,person_id) VALUES($1,$2,$3)', [issuer, a.subject, a.id]);
  const own = routes(api, 'teacher', await clerk.sign(a.subject));
  assert.deepEqual((await good(own.dashboard())).subjects, [{ id: 'kimyo', title: 'Kimyo' }]);
});
