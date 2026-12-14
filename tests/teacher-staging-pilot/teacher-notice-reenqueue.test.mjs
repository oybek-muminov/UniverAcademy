import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCluster, addProfile} from './cluster.mjs';

const migration = name => readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');

test('a re-appointed teacher is notified again; a live notice is never duplicated (002)', async t => {
  const cluster = await createCluster();
  t.after(()=>cluster.close());
  const db = cluster.admin;
  await cluster.installDeletion();
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  await db.query(await migration('teacher-notifications/002_reenqueue.sql'));

  const id = await addProfile(db,{name:'Ustoz',role:'student',cabinetId:'0000000021',telegramId:700000021});
  await db.query("UPDATE ua_private.people SET roles=ARRAY['teacher'],profile=jsonb_set(profile,'{roles}','[\"teacher\"]') WHERE id=$1",[id]);
  await db.query("INSERT INTO ua_private.staff_access(person_id,approved,manage_roster,manage_content,all_groups,all_subjects) VALUES($1,true,false,false,false,false)",[id]);
  await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'physics',true)",[id]);
  const row = async () => (await db.query('SELECT state,chat_id,message_id,sent_at FROM ua_cabinet.teacher_notifications WHERE person_id=$1',[id])).rows[0];
  assert.equal((await row()).state, 'queued', 'first appointment queues one notice');

  // A second grant in the same appointment cycle never duplicates it.
  await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'math',true)",[id]);
  assert.equal((await db.query('SELECT count(*)::int n FROM ua_cabinet.teacher_notifications WHERE person_id=$1',[id])).rows[0].n, 1);
  assert.equal((await row()).state, 'queued');

  // Notice delivered and cleaned up: re-appointment re-queues exactly once.
  await db.query("UPDATE ua_cabinet.teacher_notifications SET state='deleted',chat_id=NULL,message_id=NULL,sent_at=NULL,delete_after=NULL,delete_until=NULL WHERE person_id=$1",[id]);
  await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'chemistry',true)",[id]);
  const again = await row();
  assert.equal(again.state, 'queued', 're-appointment after a finished notice re-queues it');
  assert.equal(again.chat_id, null);

  // A live sent notice is never reset by another grant.
  await db.query("UPDATE ua_cabinet.teacher_notifications SET state='sent',chat_id=123,message_id=7,sent_at=now(),delete_after=now()+interval '24 hours',delete_until=now()+interval '48 hours' WHERE person_id=$1",[id]);
  await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'biology',true)",[id]);
  assert.equal((await row()).state, 'sent', 'a live sent notice is left untouched');

  // Down restores the once-per-person behaviour.
  await db.query(await migration('teacher-notifications/002_down.sql'));
  await db.query("UPDATE ua_cabinet.teacher_notifications SET state='expired',chat_id=NULL,message_id=NULL,sent_at=NULL,delete_after=NULL,delete_until=NULL WHERE person_id=$1",[id]);
  await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'geography',true)",[id]);
  assert.equal((await row()).state, 'expired', 'after down, a finished notice stays finished');
});
