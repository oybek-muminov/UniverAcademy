import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCabinetApi } from '../../runtime/teacher-cabinet-api.mjs';
import { createCluster, createServiceLogin } from './cluster.mjs';
import { ownerParty, party, provisionStaff, provisionStudent, testClerk } from './credentials.mjs';
import { apiOrigin, good, routes, studentOrigin } from './requests.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

// account-deletion-v2 over the real migration chain: a Telegram-confirmed student deletion, a former teacher whose
// published test stays (author blank) with another student's results intact, and the refusals.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const plainTest = title => {
  const options = ['1', '2', '3', '4'].map(markdown => ({ id: randomUUID(), blocks: [{ type: 'text', markdown }] }));
  return { title, duration_seconds: 300, questions: [{ id: randomUUID(), position: 1, expected_revision: 0, prompt_blocks: [{ type: 'text', markdown: '2+2?' }],
    options, correct_option_id: options[3].id, explanation_blocks: [] }] };
};
const hex = () => randomBytes(32).toString('hex');
const nowSeconds = () => Math.floor(Date.now() / 1000);

test('account deletion v2: Telegram confirmation, former teacher, no trace left, others untouched', { timeout: 300000 }, async t => {
  const cluster = await createCluster(), db = cluster.admin;
  let pool;
  t.after(async () => { try { await pool?.end(); } finally { await cluster.close(); } });
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  // Live shape of the control row (managed install added guards_active) and the two deletion logins.
  await db.query(`ALTER TABLE ua_private.account_deletion_control ADD COLUMN guards_active boolean NOT NULL DEFAULT false;
    UPDATE ua_private.account_deletion_control SET accepting=true,guards_active=true;
    CREATE ROLE ua_deletion_request_login NOLOGIN NOINHERIT; CREATE ROLE ua_deletion_recovery_login NOLOGIN NOINHERIT;
    GRANT USAGE ON SCHEMA ua_private TO ua_deletion_request_login,ua_deletion_recovery_login;
    GRANT EXECUTE ON FUNCTION ua_private.prepare_account_deletion(uuid,uuid,text,text,text,text,text,bigint),
      ua_private.account_deletion_status(text) TO ua_deletion_request_login;
    GRANT EXECUTE ON FUNCTION ua_private.claim_account_deletion(uuid,uuid),ua_private.due_account_deletions(),
      ua_private.mark_account_provider_deleted(uuid,uuid),ua_private.finish_account_deletion(uuid,uuid) TO ua_deletion_recovery_login`);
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
    try { await db.query(await migration(file)); }
    catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
    finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql',
    'owner-staff/001_up.sql', 'group-supervisor/001_up.sql', 'group-teachers/001_up.sql', 'invite-messages/001_up.sql','feedback/001_up.sql']) await asOperator(file);

  const login = await createServiceLogin(cluster, 'qa_deletion_v2', [
    { role: 'ua_api_login', inherit: true, set: false }, { role: 'ua_cabinet_stage', inherit: false, set: true }]);
  pool = new pg.Pool({ connectionString: login, max: 4 });
  const clerk = await testClerk();
  const api = createCabinetApi({ enabled: true, pool, teacherOrigin: party, ownerOrigin: ownerParty, studentOrigin, apiOrigin,
    verifier: clerk.verifier, liveness: clerk.liveness, allowLegacyTelegram: false,feedbackEnabled:true }, async () => { throw new Error('no media'); });
  const one = async (sql, values = []) => (await db.query(sql, values)).rows[0];

  const owner = await provisionStaff(db, 'Loyiha egasi', 'owner');
  const a = await provisionStaff(db, 'Fizika A', 'teacher');
  const c = await provisionStaff(db, 'Ketuvchi C', 'teacher');
  const d = await provisionStaff(db, 'Guruhli D', 'teacher');
  const pupil = await provisionStudent(db, 'Talaba', '0101000091', 712300091, { clerk });
  const keeper = await provisionStudent(db, 'Qoluvchi', '0101000092', 712300092, { clerk });
  const ega = routes(api, 'owner', await clerk.sign(owner.subject, { azp: ownerParty }));
  const ta = routes(api, 'teacher', await clerk.sign(a.subject));
  const tc = routes(api, 'teacher', await clerk.sign(c.subject));
  const td = routes(api, 'teacher', await clerk.sign(d.subject));
  // Retention is account-bound; exercise the real deletion executor and FORCE RLS via the existing whole-table no-trace/untouched assertions.
  await good(routes(api,'student',pupil.token).command('submitFeedback',{category:'problem',message:'Pupil sample report'}));
  await good(routes(api,'student',keeper.token).command('submitFeedback',{category:'other',message:'Keeper sample report'}));
  await good(tc.command('submitFeedback',{category:'suggestion',message:'Teacher sample report'}));

  // Realistic history: a group, two tests (one by the teacher who later leaves), both students solve both,
  // the Owner stops and restarts the pupil, the leaving teacher asks for deletion.
  const group = await good(ta.command('createGroup', { name: '11-A' }));
  for (const s of [pupil, keeper]) await good(ta.command('addMember', { groupId: group.id, univeracademy_id: s.cabinetId }));
  const testA = await good(ta.command('importTest', plainTest('A testi')));
  await good(ta.command('publishTest', { testId: testA.id }));
  const testC = await good(tc.command('importTest', plainTest('C testi')));
  await good(tc.command('publishTest', { testId: testC.id }));
  const assignments = [await good(ta.command('assignTest', { groupId: group.id, testId: testA.id })),
    await good(ega.command('assignTest', { groupId: group.id, testId: testC.id }))];
  for (const s of [pupil, keeper]) {
    const student = routes(api, 'student', s.token);
    for (const assignment of assignments) {
      const attempt = await good(student.command('startAttempt', { assignmentId: assignment.id }));
      const q = attempt.questions[0];
      await good(student.command('saveAnswer', { attemptId: attempt.id, questionId: q.id,
        optionId: q.options.find(o => o.text.startsWith('4')).id, expectedRevision: 0 }));
      await good(student.command('submitAttempt', { attemptId: attempt.id }));
    }
  }
  await good(ega.command('setStudentAccess', { studentId: pupil.id, enabled: false }));
  await good(ega.command('setStudentAccess', { studentId: pupil.id, enabled: true }));
  await good(tc.command('requestAccountDeletion', {}));
  const dGroup = await good(td.command('createGroup', { name: '9-B' }));
  // The pupil's cabinet was later renewed silently through Telegram (auth_provider 'telegram').
  const pupilAccess = hex(), renewed = randomUUID();
  await db.query(`INSERT INTO ua_private.student_families(id,person_id,expires_at_ms,auth_provider) VALUES($1,$2,$3,'telegram')`,
    [renewed, pupil.id, Date.now() + 3600000]);
  await db.query('INSERT INTO ua_private.student_access(digest,family_id,expires_at_ms,superseded) VALUES($1,$2,$3,false)',
    [pupilAccess, renewed, Date.now() + 1800000]);

  const prepare = (person, access, telegramId, authDate = nowSeconds(), id = randomUUID(), receipt = hex()) =>
    db.query('SET ROLE ua_deletion_request_login').then(() =>
      db.query('SELECT job_id::text,state FROM ua_private.prepare_account_deletion_telegram($1,$2,$3,$4,$5,$6)',
        [id, person, access, telegramId, receipt, authDate])).finally(() => db.query('RESET ROLE'));
  const refused = promise => assert.rejects(promise, /DELETION_REJECTED/);
  const recover = async () => {
    await db.query('SET ROLE ua_deletion_recovery_login');
    try {
      const [due] = (await db.query('SELECT job_id::text FROM ua_private.due_account_deletions()')).rows;
      const lease = randomUUID();
      assert.equal((await db.query('SELECT job_id FROM ua_private.claim_account_deletion($1,$2)', [due.job_id, lease])).rows.length, 1);
      assert.equal((await db.query('SELECT ua_private.mark_account_provider_deleted($1,$2) ok', [due.job_id, lease])).rows[0].ok, true);
      assert.equal((await db.query('SELECT ua_private.finish_account_deletion($1,$2) ok', [due.job_id, lease])).rows[0].ok, true);
    } finally { await db.query('RESET ROLE'); }
  };
  // Every row of every application table, as text: the "no trace" and "untouched" checks read this.
  const tables = (await db.query(`SELECT format('%I.%I',n.nspname,c.relname) t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='r' AND n.nspname IN ('ua_private','ua_cabinet') ORDER BY 1`)).rows.map(r => r.t);
  const dump = async () => {
    const out = {};
    for (const table of tables) out[table] = (await db.query(`SELECT row_to_json(x)::text j FROM ${table} x ORDER BY 1`)).rows.map(r => r.j);
    return out;
  };
  const mentioning = (all, needles) => Object.entries(all).flatMap(([table, rows]) =>
    rows.filter(row => needles.some(n => row.includes(n))).map(row => table + ' ' + row.slice(0, 160)));

  await t.test('the Migration installs through the managed operator path and keeps v1 intact', async () => {
    await asOperator('account-deletion-v2/001_up.sql');
    await assert.rejects(asOperator('account-deletion-v2/001_up.sql'), /already installed/);
    // Withdrawal before any deletion restores v1 exactly, and the install can be repeated.
    const finish = "SELECT md5(pg_get_functiondef('ua_private.finish_account_deletion(uuid,uuid)'::regprocedure)) h";
    await asOperator('account-deletion-v2/001_down.sql');
    assert.equal((await one("SELECT to_regprocedure('ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)') f")).f, null);
    assert.equal((await one("SELECT attnotnull n FROM pg_attribute WHERE attrelid='ua_cabinet.test_owners'::regclass AND attname='teacher_id'")).n, true);
    const v1 = (await one(finish)).h;
    await asOperator('account-deletion-v2/001_up.sql');
    assert.notEqual((await one(finish)).h, v1);
    assert.equal((await one(`SELECT has_function_privilege('ua_deletion_request_login',
      'ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)','EXECUTE') ok`)).ok, true);
    assert.equal((await one(`SELECT has_function_privilege('ua_cabinet_stage',
      'ua_private.prepare_account_deletion_telegram(uuid,uuid,text,bigint,text,bigint)','EXECUTE') ok`)).ok, false);
    assert.equal((await one(`SELECT pg_has_role('managed_operator','ua_deletion_executor','SET') ok`)).ok, false);
    assert.equal((await one(`SELECT has_schema_privilege('ua_deletion_executor','ua_private','CREATE') ok`)).ok, false);
  });

  await t.test('refusals: active teacher, stale or foreign Telegram proof, someone else\'s session', async () => {
    const aAccess = hex(), aFamily = randomUUID();
    await db.query("UPDATE ua_private.people SET telegram_id=712300081 WHERE id=$1", [a.id]);
    await db.query(`INSERT INTO ua_private.student_families(id,person_id,expires_at_ms,auth_provider) VALUES($1,$2,$3,'telegram')`, [aFamily, a.id, Date.now() + 3600000]);
    await db.query('INSERT INTO ua_private.student_access(digest,family_id,expires_at_ms,superseded) VALUES($1,$2,$3,false)', [aAccess, aFamily, Date.now() + 1800000]);
    await refused(prepare(a.id, aAccess, 712300081));
    await refused(prepare(pupil.id, pupilAccess, 712300091, nowSeconds() - 16 * 60));
    await refused(prepare(pupil.id, pupilAccess, 712300091, nowSeconds() + 5 * 60));
    await refused(prepare(pupil.id, pupilAccess, 712300092));
    await refused(prepare(keeper.id, pupilAccess, 712300092));
    assert.equal((await one('SELECT count(*)::int n FROM ua_private.account_deletion_jobs')).n, 0);
  });

  await t.test('a student renewed through Telegram and once stopped by the Owner is deleted without a trace', async () => {
    const before = await dump(), keeperRows = mentioning(before, [keeper.id]);
    // The search sees the pupil's results, Owner history and receipts before deletion.
    const seen = mentioning(before, [pupil.id]).map(row => row.split(' ')[0]);
    for (const table of ['ua_private.attempts', 'ua_private.exam_series', 'ua_private.grants', 'ua_private.staff_audit', 'ua_private.staff_receipts', 'ua_private.student_families'])
      assert.ok(seen.includes(table), table);
    assert.ok(keeperRows.length > 10);
    const id = randomUUID(), receipt = hex();
    assert.deepEqual((await prepare(pupil.id, pupilAccess, 712300091, nowSeconds(), id, receipt)).rows, [{ job_id: id, state: 'pending' }]);
    // A retry with the same receipt is the same job; any other receipt is refused.
    assert.deepEqual((await prepare(pupil.id, pupilAccess, 712300091, nowSeconds(), id, receipt)).rows, [{ job_id: id, state: 'pending' }]);
    await refused(prepare(pupil.id, pupilAccess, 712300091));
    // Frozen while pending: the Owner cannot act on the person.
    await assert.rejects(good(ega.command('setStudentAccess', { studentId: pupil.id, enabled: false })));
    await recover();
    const after = await dump();
    const left = mentioning(after, [pupil.id, '712300091', pupil.subject, pupil.cabinetId])
      .filter(row => !row.startsWith('ua_private.account_deletion_jobs ') && !row.startsWith('ua_private.deleted_clerk_subjects '));
    assert.deepEqual(left, []);
    assert.deepEqual(mentioning(after, [keeper.id]), keeperRows);
  });

  await t.test('the former teacher is deleted; their test, its results and the group stay', async () => {
    await good(ega.command('removeTeacher', { teacherId: c.id }));
    const cAccess = hex(), cFamily = randomUUID();
    await db.query("UPDATE ua_private.people SET telegram_id=712300083 WHERE id=$1", [c.id]);
    await db.query(`INSERT INTO ua_private.student_families(id,person_id,expires_at_ms,auth_provider) VALUES($1,$2,$3,'telegram')`, [cFamily, c.id, Date.now() + 3600000]);
    await db.query('INSERT INTO ua_private.student_access(digest,family_id,expires_at_ms,superseded) VALUES($1,$2,$3,false)', [cAccess, cFamily, Date.now() + 1800000]);
    const before = await dump(), keeperRows = mentioning(before, [keeper.id]);
    const seen = mentioning(before, [c.id]).map(row => row.split(' ')[0]);
    for (const table of ['ua_cabinet.test_owners', 'ua_cabinet.teacher_notifications', 'ua_private.staff_audit', 'ua_private.staff_identities', 'ua_private.staff_receipts'])
      assert.ok(seen.includes(table), table);
    await prepare(c.id, cAccess, 712300083);
    await recover();
    const after = await dump();
    const left = mentioning(after, [c.id, '712300083', c.subject])
      .filter(row => !row.startsWith('ua_private.account_deletion_jobs ') && !row.startsWith('ua_private.deleted_clerk_subjects '));
    assert.deepEqual(left, []);
    assert.deepEqual(mentioning(after, [keeper.id]), keeperRows);
    assert.equal((await one('SELECT teacher_id FROM ua_cabinet.test_owners WHERE version_id=$1', [testC.id])).teacher_id, null);
    // Everyone else's cabinet still opens.
    assert.equal((await good(ega.dashboard())).role, 'owner');
    await good(ega.call('snapshot'));
    await good(ta.dashboard());
    await good(routes(api, 'student', keeper.token).dashboard());
  });

  await t.test('a former teacher who opened a group: the group stays without a creator and the Owner still sees it', async () => {
    await good(ega.command('detachGroupTeacher', { groupId: dGroup.id, teacherId: d.id }));
    await good(ega.command('removeTeacher', { teacherId: d.id }));
    const dAccess = hex(), dFamily = randomUUID();
    await db.query("UPDATE ua_private.people SET telegram_id=712300084 WHERE id=$1", [d.id]);
    await db.query(`INSERT INTO ua_private.student_families(id,person_id,expires_at_ms,auth_provider) VALUES($1,$2,$3,'telegram')`, [dFamily, d.id, Date.now() + 3600000]);
    await db.query('INSERT INTO ua_private.student_access(digest,family_id,expires_at_ms,superseded) VALUES($1,$2,$3,false)', [dAccess, dFamily, Date.now() + 1800000]);
    assert.ok(mentioning(await dump(), [d.id]).some(row => row.startsWith('ua_cabinet.group_requests ')));
    await prepare(d.id, dAccess, 712300084);
    await recover();
    const left = mentioning(await dump(), [d.id, '712300084', d.subject])
      .filter(row => !row.startsWith('ua_private.account_deletion_jobs ') && !row.startsWith('ua_private.deleted_clerk_subjects '));
    assert.deepEqual(left, []);
    assert.equal((await one('SELECT teacher_id FROM ua_cabinet.group_requests WHERE active_group_id=$1 OR id=$1', [dGroup.id])).teacher_id, null);
    const snap = await good(ega.call('snapshot'));
    assert.ok(snap.groups.some(g => g.id === dGroup.id));
    await good(ega.dashboard());
    await good(ta.dashboard());
    // The Owner cannot withdraw v2 now: kept content has a blank author.
    await assert.rejects(asOperator('account-deletion-v2/001_down.sql'), /deleted teacher/);
  });
});
