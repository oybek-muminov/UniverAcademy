import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { createCluster, addProfile } from './cluster.mjs';
import { provisionStaff } from './credentials.mjs';
import { switchPhase, backfill } from '../../supabase/migrations/cabinet-id/migrate.mjs';
import { createStagingInviteDeliveryStore } from '../../runtime/teacher-staging-delivery.mjs';

// invite-messages keeps each bot invitation message so it can be deleted when the invitation expires or the student
// joins a group. The delivery worker writes and deletes; the cabinet server may only bring the deletion forward.
const migration = name => readFile(new URL('../../supabase/migrations/' + name, import.meta.url), 'utf8');
const rejects = (promise, message) => assert.rejects(promise, error => { assert.match(error.message, message); return true; });

test('bot invitation messages are recorded, removed when due and kept within Telegram\'s 48 hours', async t => {
  const cluster = await createCluster(), db = cluster.admin;
  t.after(() => cluster.close());
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db, 'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const table of ['group_requests', 'test_owners', 'media', 'assignment_media', 'invites', 'redemptions', 'private_starts', 'invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.' + table + ' OWNER TO ua_owner');
  await db.query(`CREATE ROLE managed_operator NOLOGIN BYPASSRLS NOSUPERUSER NOINHERIT;
    GRANT pg_read_all_data TO managed_operator WITH INHERIT TRUE,SET FALSE;
    GRANT ua_owner TO managed_operator WITH ADMIN TRUE,INHERIT FALSE,SET FALSE`);
  const asOperator = async file => {
    await db.query('SET SESSION AUTHORIZATION managed_operator');
    try { await db.query(await migration(file)); }
    catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
    finally { await db.query('RESET SESSION AUTHORIZATION'); }
  };
  const pool = new pg.Pool({ connectionString: cluster.adminUrl, max: 2 });
  pool.on('error', () => {}); // idle clients are cut when the cluster stops
  t.after(() => pool.end().catch(() => {}));
  const store = createStagingInviteDeliveryStore({ pool });

  const teacher = (await provisionStaff(db, 'Ustoz', 'teacher')).id;
  const group = randomUUID();
  await db.query("INSERT INTO ua_private.groups(id,revision,status) VALUES($1,1,'active')", [group]);
  let chat = 7000;
  // One invitation already claimed by the worker for a student who started the bot.
  async function claimed() {
    const telegramId = ++chat, student = await addProfile(db, { name: 'Oquvchi' + chat, role: 'student', telegramId });
    const digest = randomUUID().replace(/-/g, '').padEnd(64, '0'), claim = randomUUID(), id = randomUUID();
    await db.query('INSERT INTO ua_cabinet.private_starts(telegram_id) VALUES($1)', [telegramId]);
    await db.query(`INSERT INTO ua_cabinet.invites(digest,group_id,recipient_id,expires_at,created_by)
      VALUES($1,$2,$3,clock_timestamp()+interval '24 hours',$4)`, [digest, group, student, teacher]);
    await db.query(`INSERT INTO ua_cabinet.invite_delivery(id,invite_digest,telegram_id,token,status,claim_id,claimed_at)
      VALUES($1,$2,$3,$4,'claimed',$5,clock_timestamp())`, [id, digest, telegramId, 'grp_' + 'b'.repeat(32), claim]);
    return { id, claim, telegramId, student };
  }
  const message = async id => (await db.query(`SELECT m.state,m.chat_id::int,m.message_id::int,
      extract(epoch FROM m.delete_until-m.sent_at)::int AS keep, m.claim_id IS NOT NULL AS claimed
    FROM ua_cabinet.invite_messages m JOIN ua_cabinet.invite_delivery d ON d.id=m.delivery_id
    JOIN ua_cabinet.invites i ON i.digest=d.invite_digest WHERE m.delivery_id=$1`, [id])).rows[0];
  const due = id => db.query("UPDATE ua_cabinet.invite_messages SET delete_after=clock_timestamp()-interval '1 second' WHERE delivery_id=$1", [id]);

  // Before the migration a sent invitation is finished exactly as before and nothing is kept or deleted.
  const before = await claimed();
  await store.finishInviteDelivery(before.claim, { status: 'sent', chatId: before.telegramId, messageId: 11 });
  assert.equal(await store.claimInviteMessageDelete(), null);

  await asOperator('invite-messages/001_up.sql');
  await rejects(asOperator('invite-messages/001_up.sql'), /already installed/);
  assert.equal((await db.query("SELECT count(*)::int n FROM pg_auth_members WHERE roleid='ua_owner'::regrole AND member='managed_operator'::regrole AND set_option")).rows[0].n, 0,
    'the operator keeps no Owner access');

  // Sent: the message is kept for deletion when the invitation expires, at most 24 hours, inside the 48-hour limit.
  const a = await claimed();
  await store.finishInviteDelivery(a.claim, { status: 'sent', chatId: a.telegramId, messageId: 21 });
  const kept = await message(a.id);
  assert.equal(kept.state, 'sent'); assert.equal(kept.message_id, 21); assert.equal(kept.chat_id, a.telegramId);
  assert.equal(kept.keep, 48 * 3600);
  assert.equal(await store.claimInviteMessageDelete(), null, 'not due before the invitation expires');
  // A send without a confirmed message id records nothing.
  const lost = await claimed();
  await store.finishInviteDelivery(lost.claim, { status: 'unconfirmed' });
  assert.equal(await message(lost.id), undefined);

  // Due: claimed once, then deleted.
  await due(a.id);
  const job = await store.claimInviteMessageDelete();
  assert.deepEqual({ chatId: job.chatId, messageId: job.messageId }, { chatId: a.telegramId, messageId: 21 });
  assert.equal(await store.claimInviteMessageDelete(), null, 'a claimed message is not handed out twice');
  await store.finishInviteMessageDelete(job.claim, { status: 'deleted' });
  assert.equal((await message(a.id)).state, 'deleted');
  await rejects(store.finishInviteMessageDelete(job.claim, { status: 'deleted' }), /DELETE_CLAIM_LOST/);

  // A failed deletion waits and is tried again; past 48 hours it is expired instead.
  const b = await claimed();
  await store.finishInviteDelivery(b.claim, { status: 'sent', chatId: b.telegramId, messageId: 31 });
  await due(b.id);
  const retry = await store.claimInviteMessageDelete();
  await store.finishInviteMessageDelete(retry.claim, { status: 'delete_retry', delay: 60000 });
  assert.equal((await message(b.id)).state, 'delete_retry');
  assert.equal(await store.claimInviteMessageDelete(), null, 'waits for its retry time');
  await db.query(`UPDATE ua_cabinet.invite_messages SET sent_at=sent_at-interval '49 hours',delete_until=delete_until-interval '49 hours',
    delete_after=delete_after-interval '49 hours' WHERE delivery_id=$1`, [b.id]);
  assert.equal(await store.claimInviteMessageDelete(), null);
  assert.equal((await message(b.id)).state, 'expired');

  // The cabinet server can only bring the deletion forward (when the student joins a group); nothing else.
  const c = await claimed();
  await store.finishInviteDelivery(c.claim, { status: 'sent', chatId: c.telegramId, messageId: 41 });
  const asStage = async (sql, values) => {
    await db.query('BEGIN');
    try { await db.query('SET LOCAL ROLE ua_cabinet_stage'); const r = await db.query(sql, values); await db.query('COMMIT'); return r.rows; }
    catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
  };
  await asStage(`UPDATE ua_cabinet.invite_messages m SET delete_after=clock_timestamp()
    FROM ua_cabinet.invite_delivery d JOIN ua_private.people p ON p.telegram_id=d.telegram_id AND p.id=$1
    WHERE m.delivery_id=d.id AND m.state IN ('sent','delete_retry') AND m.delete_after>clock_timestamp()`, [c.student]);
  const early = await store.claimInviteMessageDelete();
  assert.equal(early.messageId, 41, 'joining a group makes the message due at once');
  await store.finishInviteMessageDelete(early.claim, { status: 'deleted' });
  await rejects(asStage("UPDATE ua_cabinet.invite_messages SET state='deleted'"), /permission denied/);
  await rejects(asStage('DELETE FROM ua_cabinet.invite_messages'), /permission denied/);

  // Withdrawn: the table goes and the worker returns to the earlier behaviour.
  await asOperator('invite-messages/001_down.sql');
  assert.equal((await db.query("SELECT to_regclass('ua_cabinet.invite_messages') IS NULL AS gone")).rows[0].gone, true);
  const after = await claimed();
  await store.finishInviteDelivery(after.claim, { status: 'sent', chatId: after.telegramId, messageId: 51 });
  assert.equal(await store.claimInviteMessageDelete(), null);
  await pool.end();
});

test('a student without a group sees the bot invitation in the cabinet; accepting it makes its message due at once', async t => {
  const { runStagingPilot } = await import('../../runtime/teacher-staging-store.mjs');
  const cluster = await createCluster(), db = cluster.admin;
  t.after(() => cluster.close());
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const table of ['group_requests', 'test_owners', 'media', 'assignment_media', 'invites', 'redemptions', 'private_starts', 'invite_delivery'])
    await db.query('ALTER TABLE ua_cabinet.' + table + ' OWNER TO ua_owner');
  await db.query(await migration('invite-messages/001_up.sql'));
  async function person(role, cabinetId, telegramId) {
    const personId = await addProfile(db, { name: role, role, cabinetId, telegramId });
    if (role === 'teacher') {
      await db.query('INSERT INTO ua_private.staff_access VALUES($1,true,false,false,false,false)', [personId]);
      await db.query("INSERT INTO ua_private.staff_subject_scope VALUES($1,'physics',NULL)", [personId]);
      await db.query("INSERT INTO ua_private.teacher_subject_approvals VALUES($1,'physics',true,NULL)", [personId]);
    }
    return { personId, role };
  }
  const teacher = await person('teacher', null, null), student = await person('student', '0100000017', 9001), other = await person('student', '0100000018', 9002);
  await db.query('INSERT INTO ua_cabinet.private_starts(telegram_id) VALUES(9001),(9002)');
  async function call(actor, action, input = {}, key = randomUUID()) {
    await db.query('BEGIN');
    try {
      await db.query('SELECT 1 FROM ua_private.people WHERE id=$1 FOR UPDATE', [actor.personId]);
      await db.query('SET LOCAL ROLE ua_cabinet_stage');
      const result = await runStagingPilot({ client: db, personIds: [actor.personId], now: Date.now() }, actor, action, input, key);
      await db.query('COMMIT'); return result;
    } catch (e) { await db.query('ROLLBACK'); throw e; }
  }
  const g = await call(teacher, 'createGroup', { name: 'Fizika 1' });
  assert.equal((await call(student, 'dashboard')).invites, undefined, 'no invitation, no field');
  await call(teacher, 'sendInvite', { groupId: g.id, univeracademy_id: '0100000017' });
  await call(teacher, 'sendInvite', { groupId: g.id, univeracademy_id: '0100000018' });
  // A hand-shared link (no recipient) is never listed.
  await call(teacher, 'createInvite', { groupId: g.id });
  const [shown, ...rest] = (await call(student, 'dashboard')).invites;
  assert.deepEqual(rest, []);
  assert.equal(shown.groupName, 'Fizika 1'); assert.equal(shown.teacherName, 'teacher Sinov');
  assert.match(shown.token, /^grp_[A-Za-z0-9_-]{32}$/); assert.ok(shown.expiresAt > Date.now());
  // Pretend the worker sent both messages.
  for (const tg of [9001, 9002]) await db.query(`INSERT INTO ua_cabinet.invite_messages(delivery_id,chat_id,message_id,sent_at,delete_after,delete_until)
    SELECT d.id,d.telegram_id,5,c.ts,c.ts+interval '24 hours',c.ts+interval '48 hours'
    FROM ua_cabinet.invite_delivery d,(SELECT clock_timestamp() AS ts) c WHERE d.telegram_id=$1`, [tg]);
  assert.equal((await call(student, 'acceptInvite', { token: shown.token })).id, g.id);
  const after = await call(student, 'dashboard');
  assert.equal(after.group.id, g.id); assert.equal(after.invites, undefined, 'a grouped student sees no invitations');
  const due = async tg => (await db.query(`SELECT m.delete_after<=clock_timestamp() AS due FROM ua_cabinet.invite_messages m
    JOIN ua_cabinet.invite_delivery d ON d.id=m.delivery_id WHERE d.telegram_id=$1`, [tg])).rows[0].due;
  assert.equal(await due(9001), true, 'the joining student\'s message is due at once');
  assert.equal(await due(9002), false, 'another student\'s message keeps its expiry');
});
