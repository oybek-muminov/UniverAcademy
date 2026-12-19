import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCabinetApi } from '../../runtime/teacher-cabinet-api.mjs';
import { createTelegramUsernameLookup } from '../../runtime/owner-telegram-profile.mjs';
import { randomBytes } from 'node:crypto';
import { createCluster, createServiceLogin } from './cluster.mjs';
import { party, ownerParty, provisionStaff, provisionStudent, testClerk } from './credentials.mjs';
import { apiOrigin, studentOrigin, routes, good, rejected } from './requests.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';

const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const plainTest = title => {
  const options = ['1', '2', '3', '4'].map(markdown => ({ id: randomUUID(), blocks: [{ type: 'text', markdown }] }));
  return { title, duration_seconds: 300, questions: [{ id: randomUUID(), position: 1, expected_revision: 0, prompt_blocks: [{ type: 'text', markdown: '2+2?' }],
    options, correct_option_id: options[3].id, explanation_blocks: [] }] };
};
async function code(reply, status, expected) {
  const r = await reply, body = await r.json();
  assert.equal(r.status, status, JSON.stringify(body)); assert.equal(body.error?.code, expected);
}

test('over HTTP the Owner stops a student, releases and removes teachers, changes a subject and a group supervisor, within the open-test rules', async t => {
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
  for (const file of ['single-role/001_single_role.sql', 'owner-assign/001_up.sql', 'owner-subjects/001_up.sql']) await asOperator(file);
  await db.query("INSERT INTO ua_cabinet.subjects(id,title) VALUES('math','Matematika')");
  const login = await createServiceLogin(cluster, 'qa_owner_staff', [
    { role: 'ua_api_login', inherit: true, set: false }, { role: 'ua_cabinet_stage', inherit: false, set: true }]);
  pool = new pg.Pool({ connectionString: login, max: 4 });
  const clerk = await testClerk();
  const owner = await provisionStaff(db, 'Loyiha egasi', 'owner');
  const a = await provisionStaff(db, 'Ustoz A', 'teacher'), b = await provisionStaff(db, 'Ustoz B', 'teacher');
  const ali = await provisionStudent(db, 'Ali', '0101000081', 712300081, { clerk });
  const vali = await provisionStudent(db, 'Vali', '0101000082', 712300082, { clerk });
  const api = createCabinetApi({ enabled: true, pool, teacherOrigin: party, studentOrigin, apiOrigin, ownerOrigin: ownerParty,
    verifier: clerk.verifier, liveness: clerk.liveness, allowLegacyTelegram: false,
    telegramUsername: async id => (asked.push(id), id === 712300081 ? 'ali_k' : null),
    channelGate: { workerEnabled: true },
    checkChannel: async name => (checked.push(name), telegram[name.toLowerCase()] ?? { ok: false, reason: 'not_found' }) }, async () => { throw new Error('no media'); });
  const asked = [], checked = [];
  const telegram = { '@physicshubuz': { ok: true, username: '@PhysicsHubUZ', title: 'Physics Hub' }, '@kimyo_uz': { ok: true, username: '@Kimyo_UZ', title: 'Kimyo' },
    '@oddiy_chat': { ok: false, reason: 'not_channel' }, '@botsiz_kanal': { ok: false, reason: 'bot_not_admin' }, '@uzilgan': { ok: false, reason: 'unavailable' } };
  const ega = routes(api, 'owner', await clerk.sign(owner.subject, { azp: ownerParty }));
  const ta = routes(api, 'teacher', await clerk.sign(a.subject)), tb = routes(api, 'teacher', await clerk.sign(b.subject));
  const enabled = async id => (await db.query('SELECT enabled FROM ua_private.people WHERE id=$1', [id])).rows[0].enabled;

  // Before the migration: unavailable, nothing changes.
  assert.equal((await good(ega.call('snapshot'))).staffCommands, false);
  await code(ega.command('setStudentAccess', { studentId: ali.id, enabled: false }), 503, 'STAFF_COMMANDS_UNAVAILABLE');
  assert.equal(await enabled(ali.id), true);
  await asOperator('owner-staff/001_up.sql');
  assert.equal((await good(ega.call('snapshot'))).staffCommands, true);

  // A teacher cannot use these commands on the Owner surface.
  await rejected(routes(api, 'owner', await clerk.sign(a.subject, { azp: ownerParty })).command('removeTeacher', { teacherId: b.id }), 403);

  // 1) Student access off and on.
  await rejected(ega.command('setStudentAccess', { studentId: ali.id }), 422);
  await code(ega.command('setStudentAccess', { studentId: a.id, enabled: false }), 409, 'TARGET_NOT_STUDENT');
  await good(ega.command('setStudentAccess', { studentId: ali.id, enabled: false }));
  assert.equal(await enabled(ali.id), false);
  await good(ega.command('setStudentAccess', { studentId: ali.id, enabled: true }));
  assert.equal(await enabled(ali.id), true);

  // A group with an open test: no release, no removal of its teacher.
  const busy = await good(ta.command('createGroup', { name: 'Band', subjectId: 'physics' }));
  await good(ega.command('addMember', { groupId: busy.id, univeracademy_id: ali.cabinetId }));
  const draft = await good(ta.command('importTest', plainTest('Sinov')));
  await good(ta.command('publishTest', { testId: draft.id }));
  await good(ega.command('assignTest', { groupId: busy.id, testId: draft.id }));
  await code(ega.command('releaseTeacher', { groupId: busy.id }), 409, 'GROUP_HAS_OPEN_TEST');
  // Owner rule: no student leaves a group with an open test.
  await code(ega.command('removeMember', { groupId: busy.id, univeracademy_id: ali.cabinetId }), 409, 'GROUP_HAS_OPEN_TEST');
  await code(ega.command('removeTeacher', { teacherId: a.id }), 409, 'TEACHER_HAS_OPEN_TEST');

  // 2) Release from a quiet group: the teacher no longer sees it, the group is without a teacher.
  const quiet = await good(tb.command('createGroup', { name: 'Tinch', subjectId: 'physics' }));
  await good(ega.command('addMember', { groupId: quiet.id, univeracademy_id: vali.cabinetId }));
  // 4) A teacher with a group keeps the subject.
  await code(ega.command('changeTeacherSubject', { teacherId: b.id, subjectId: 'math' }), 409, 'TEACHER_HAS_GROUPS');
  await good(ega.command('releaseTeacher', { groupId: quiet.id }));
  await code(ega.command('releaseTeacher', { groupId: quiet.id }), 409, 'TEACHER_NOT_IN_GROUP');
  assert.deepEqual((await good(tb.dashboard())).groups, []);
  const snap = await good(ega.call('snapshot'));
  assert.deepEqual(snap.groups.find(g => g.id === quiet.id).teacherIds, []);
  await code(ega.command('addMember', { groupId: quiet.id, univeracademy_id: ali.cabinetId }), 409, 'GROUP_WITHOUT_TEACHER');
  // Its student can still be moved to a group with a teacher, and the empty group removed.
  await code(ega.command('moveMember', { groupId: busy.id, toGroupId: quiet.id, univeracademy_id: ali.cabinetId }), 409, 'GROUP_HAS_OPEN_TEST');
  const moved = await good(ega.command('moveMember', { groupId: quiet.id, toGroupId: busy.id, univeracademy_id: vali.cabinetId }));
  assert.equal(moved.fromGroupId, quiet.id);
  assert.equal((await good(ega.command('deleteGroup', { groupId: quiet.id }))).outcome, 'deleted');

  // 4) Now without a group, B changes subject; 3) then B goes back to being a student.
  await code(ega.command('changeTeacherSubject', { teacherId: b.id, subjectId: 'kimyo' }), 422, 'VALIDATION_ERROR');
  // B publishes a physics test before moving to mathematics; it stays a physics test.
  const fromB = await good(tb.command('importTest', plainTest('B testi')));
  await good(tb.command('publishTest', { testId: fromB.id }));
  await good(ega.command('changeTeacherSubject', { teacherId: b.id, subjectId: 'math' }));
  assert.deepEqual((await good(tb.dashboard())).subjects.map(s => s.id), ['math']);
  const removed = await good(ega.command('removeTeacher', { teacherId: b.id }));
  assert.equal(removed.role, 'student');
  await rejected(tb.dashboard(), 403);
  const after = await good(ega.call('snapshot'));
  assert.ok(!after.teachers.some(x => x.id === b.id));
  assert.ok(after.history.some(h => h.action === 'removeTeacher' && h.targetId === b.id));
  // A published test belongs to its subject: the removed author's test still opens and can be given to a group.
  assert.equal(after.tests.find(x => x.id === fromB.id).teacherId, b.id);
  assert.equal((await good(ega.call('questions?testId=' + fromB.id))).questions.length, 1);
  const given = await good(ega.command('assignTest', { groupId: busy.id, testId: fromB.id }));
  assert.ok((await good(ta.dashboard())).assignments.some(x => x.id === given.id), 'the group’s teacher sees it');

  // Group supervisor: by default the teacher who opened the group; the Owner may name another teacher of the subject.
  const c = await provisionStaff(db, 'Ustoz C', 'teacher'), tc = routes(api, 'teacher', await clerk.sign(c.subject));
  const plain = await good(ega.call('snapshot'));
  assert.equal(plain.supervisorCommand, false);
  assert.equal(plain.groups.find(g => g.id === busy.id).supervisorId, a.id);
  await code(ega.command('setGroupSupervisor', { groupId: busy.id, teacherId: c.id }), 503, 'STAFF_COMMANDS_UNAVAILABLE');
  await asOperator('group-supervisor/001_up.sql');
  await rejected(ega.command('setGroupSupervisor', { groupId: busy.id }), 422);
  await code(ega.command('setGroupSupervisor', { groupId: busy.id, teacherId: a.id }), 409, 'SUPERVISOR_UNCHANGED');
  await code(ega.command('setGroupSupervisor', { groupId: busy.id, teacherId: b.id }), 409, 'TARGET_NOT_TEACHER');
  // A badge only: allowed during an open test, and C still does not see the group.
  await good(ega.command('setGroupSupervisor', { groupId: busy.id, teacherId: c.id }));
  const supervised = await good(ega.call('snapshot'));
  assert.equal(supervised.supervisorCommand, true);
  assert.equal(supervised.groups.find(g => g.id === busy.id).supervisorId, c.id);
  assert.deepEqual(supervised.groups.find(g => g.id === busy.id).teacherIds, [a.id]);
  assert.ok(supervised.history.some(h => h.action === 'setGroupSupervisor' && h.targetId === c.id));
  assert.deepEqual((await good(tc.dashboard())).groups, []);
  // An empty group with a named supervisor can still be deleted.
  const spare = await good(tc.command('createGroup', { name: 'Zaxira', subjectId: 'physics' }));
  await good(ega.command('setGroupSupervisor', { groupId: spare.id, teacherId: a.id }));
  assert.equal((await good(ega.command('deleteGroup', { groupId: spare.id }))).outcome, 'deleted');

  // Platform settings: the channel switch and the default minutes of a test whose file gives none.
  const untimed = title => { const { duration_seconds: _, ...file } = plainTest(title); return file; };
  const minutesOf = async id => (await db.query('SELECT (wire->>\'duration_seconds\')::int s FROM ua_private.test_versions WHERE id=$1', [id])).rows[0]?.s;
  const unset = await good(ega.call('snapshot'));
  assert.deepEqual([unset.settings, unset.channel], [null, { workerEnabled: true }]);
  await code(ega.command('setPlatformSetting', { key: 'channelGate', value: false }), 503, 'SETTINGS_UNAVAILABLE');
  assert.equal(await minutesOf((await good(ta.command('importTest', untimed('Vaqtsiz 1')))).id), 1800, 'the importer’s own 30 minutes');
  await asOperator('platform-settings/001_up.sql');
  const workerList = []; // No stored list: no channels (the old Worker channel is gone).
  assert.deepEqual([(await good(ega.call('snapshot'))).settings, (await good(ega.call('snapshot'))).channelsManage], [{ channelGate: null, defaultTestMinutes: null, requiredChannels: workerList }, false]);
  for (const body of [{ key: 'channelGate', value: 'no' }, { key: 'defaultTestMinutes', value: 0 }, { key: 'defaultTestMinutes', value: 1441 }, { key: 'bonus', value: true }])
    await rejected(ega.command('setPlatformSetting', body), 422);
  await rejected(routes(api, 'owner', await clerk.sign(a.subject, { azp: ownerParty })).command('setPlatformSetting', { key: 'channelGate', value: false }), 403);
  await good(ega.command('setPlatformSetting', { key: 'channelGate', value: false }));
  await good(ega.command('setPlatformSetting', { key: 'defaultTestMinutes', value: 45 }));
  const configured = await good(ega.call('snapshot'));
  assert.deepEqual(configured.settings, { channelGate: false, defaultTestMinutes: 45, requiredChannels: workerList });
  assert.ok(configured.history.some(h => h.action === 'setPlatformSetting' && h.targetId === owner.id));
  assert.equal(await minutesOf((await good(ta.command('importTest', untimed('Vaqtsiz 2')))).id), 2700);
  assert.equal(await minutesOf((await good(ta.command('importTest', plainTest('Vaqtli')))).id), 300, 'a file’s own duration wins');

  // Required channels: needs platform-settings 002; a check writes nothing; the first add starts from an empty list.
  const channelBody = username => ({ username });
  for (const action of ['checkRequiredChannel', 'addRequiredChannel', 'removeRequiredChannel'])
    await code(ega.command(action, channelBody('@Kimyo_UZ')), 503, 'SETTINGS_UNAVAILABLE');
  await asOperator('platform-settings/002_up.sql');
  assert.equal((await good(ega.call('snapshot'))).channelsManage, true);
  const traces = async () => (await db.query("SELECT (SELECT count(*) FROM ua_private.staff_receipts) r,(SELECT count(*) FROM ua_private.staff_audit) a,(SELECT count(*) FROM ua_cabinet.platform_settings WHERE key='required_channels') c")).rows[0];
  const before = await traces();
  for (const action of ['checkRequiredChannel', 'addRequiredChannel', 'removeRequiredChannel'])
    await rejected(routes(api, 'owner', await clerk.sign(a.subject, { azp: ownerParty })).command(action, channelBody('@Kimyo_UZ')), 403);
  await rejected(routes(api, 'teacher', await clerk.sign(a.subject)).command('checkRequiredChannel', channelBody('@Kimyo_UZ')), 404);
  assert.deepEqual(checked, []);
  for (const bad of ['x', 'https://example.com/kimyo_uz', '', 5, null]) await code(ega.command('checkRequiredChannel', channelBody(bad)), 422, 'CHANNEL_INVALID');
  for (const [name, status, expected] of [['@yoq_kanal', 422, 'CHANNEL_NOT_FOUND'], ['oddiy_chat', 422, 'CHANNEL_NOT_A_CHANNEL'],
    ['t.me/botsiz_kanal', 422, 'CHANNEL_BOT_NOT_ADMIN'], ['https://t.me/uzilgan', 503, 'CHANNEL_CHECK_UNAVAILABLE']])
    await code(ega.command('checkRequiredChannel', channelBody(name)), status, expected);
  assert.deepEqual(await good(ega.command('checkRequiredChannel', channelBody('kimyo_uz'))), { username: '@Kimyo_UZ', title: 'Kimyo' });
  assert.deepEqual(await traces(), before, 'a check writes no setting, receipt or history');
  // First add: the list starts empty; the new channel gets Telegram's own title.
  assert.deepEqual(await good(ega.command('addRequiredChannel', channelBody('@kimyo_uz'))), { username: '@Kimyo_UZ', title: 'Kimyo' });
  const stored = async () => (await db.query("SELECT value FROM ua_cabinet.platform_settings WHERE key='required_channels'")).rows[0]?.value;
  assert.deepEqual(await stored(), [{ username: '@Kimyo_UZ', title: 'Kimyo' }]);
  assert.deepEqual((await good(ega.call('snapshot'))).settings.requiredChannels, await stored());
  await code(ega.command('checkRequiredChannel', channelBody('@kimyo_uz')), 409, 'CHANNEL_ALREADY_LISTED');
  await code(ega.command('addRequiredChannel', channelBody('@KIMYO_UZ')), 409, 'CHANNEL_ALREADY_LISTED');
  await code(ega.command('addRequiredChannel', channelBody('@botsiz_kanal')), 422, 'CHANNEL_BOT_NOT_ADMIN');
  assert.ok((await good(ega.call('snapshot'))).history.some(h => h.action === 'addRequiredChannel' && h.targetId === owner.id));
  // The limit: ten channels.
  for (let i = 0; i < 9; i++) {
    const name = '@kanal_' + 'abcdefghi'[i];
    telegram[name] = { ok: true, username: name, title: 'Kanal ' + i };
    await good(ega.command('addRequiredChannel', channelBody(name)));
  }
  assert.equal((await stored()).length, 10);
  telegram['@ortiqcha'] = { ok: true, username: '@ortiqcha', title: 'Ortiqcha' };
  await code(ega.command('checkRequiredChannel', channelBody('@ortiqcha')), 422, 'CHANNEL_LIMIT');
  await code(ega.command('addRequiredChannel', channelBody('@ortiqcha')), 422, 'CHANNEL_LIMIT');
  // Removing: an unknown one is refused; the last one turns the switch off in the same step.
  await code(ega.command('removeRequiredChannel', channelBody('@ortiqcha')), 404, 'CHANNEL_NOT_LISTED');
  for (let i = 0; i < 9; i++) await good(ega.command('removeRequiredChannel', channelBody('@kanal_' + 'abcdefghi'[i])));
  await good(ega.command('setPlatformSetting', { key: 'channelGate', value: true }));
  assert.deepEqual(await good(ega.command('removeRequiredChannel', channelBody('@Kimyo_UZ'))), { username: '@Kimyo_UZ', gateOff: true });
  const emptied = (await good(ega.call('snapshot'))).settings;
  assert.deepEqual([emptied.requiredChannels, emptied.channelGate], [[], false]);

  // Profiles: the Telegram username (asked live) and, once installed, the first and last sign-in times.
  assert.deepEqual(await good(ega.call('telegram?personId=' + ali.id)), { telegramId: '712300081', username: 'ali_k' });
  assert.deepEqual(asked, [712300081]);
  await rejected(ega.call('telegram?personId=x'), 404);
  await rejected(ta.call('telegram?personId=' + ali.id), 404);
  assert.equal((await good(ega.call('snapshot'))).entryTimes, false);
  await asOperator('owner-entry-times/001_up.sql');
  for (const at of [1_700_000_000_000, 1_700_000_500_000])
    await db.query('INSERT INTO ua_private.init_data_replays(digest,person_id,consumed_at_ms) VALUES($1,$2,$3)', [randomBytes(32).toString('hex'), ali.id, at]);
  const timed = await good(ega.call('snapshot'));
  assert.equal(timed.entryTimes, true);
  const row = timed.students.find(x => x.id === ali.id);
  assert.deepEqual([row.firstEntryAt, row.lastEntryAt], [1_700_000_000_000, 1_700_000_500_000]);
  assert.deepEqual([timed.students.find(x => x.id === vali.id).firstEntryAt], [null]);
});

test('the Telegram username lookup asks only getChat for a numeric id and accepts only a plain username', async () => {
  assert.equal(createTelegramUsernameLookup('not-a-token'), null);
  const seen = [];
  const lookup = createTelegramUsernameLookup('123456:' + 'A'.repeat(30), async (url, init) => {
    seen.push([url, init.body]);
    return new Response(JSON.stringify({ ok: true, result: { username: seen.length === 1 ? 'ali_k' : '<b>' } }), { headers: { 'content-type': 'application/json' } });
  });
  assert.equal(await lookup(712300081), 'ali_k');
  assert.equal(await lookup(712300082), null);
  assert.equal(await lookup('712300081'), null);
  assert.deepEqual(seen.map(([url, body]) => [url.endsWith('/getChat'), JSON.parse(body)]), [[true, { chat_id: 712300081 }], [true, { chat_id: 712300082 }]]);
});
