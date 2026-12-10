import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import {createCluster, createServiceLogin, addProfile} from './cluster.mjs';
import {createStagingInviteDeliveryStore} from '../../runtime/teacher-staging-delivery.mjs';
import {sendTeacherNotice} from '../../apps/telegram-bot/src/teacher-notice.mjs';

const migration = name => readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');

test('a new teacher’s notice names the subject from the Owner’s list once the delivery login may read it', async t => {
  const cluster = await createCluster();
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  const db = cluster.admin;
  await cluster.installDeletion();
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  for (const [n,tg] of [['0000000011',700000011],['0000000012',700000012]]) {
    const id = await addProfile(db,{name:'Ustoz',role:'student',cabinetId:n,telegramId:tg});
    await db.query("UPDATE ua_private.people SET roles=ARRAY['teacher'],profile=jsonb_set(profile,'{roles}','[\"teacher\"]') WHERE id=$1",[id]);
    await db.query('INSERT INTO ua_private.staff_access(person_id,approved,manage_roster,manage_content,all_groups,all_subjects) VALUES($1,true,false,false,false,false)',[id]);
    await db.query("INSERT INTO ua_private.teacher_subject_approvals(person_id,subject_id,approved) VALUES($1,'kimyo',true)",[id]);
  }
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  // The subject list as owner-subjects 001 leaves it (only the columns this notice reads matter here).
  await db.query("CREATE TABLE ua_cabinet.subjects(id text PRIMARY KEY,title text NOT NULL); INSERT INTO ua_cabinet.subjects VALUES('physics','Fizika'),('kimyo','Kimyo')");
  const login = await createServiceLogin(cluster,'notice_subject_probe',[{role:'ua_cabinet_delivery',set:true}]);
  pool = new pg.Pool({connectionString:login,max:2});
  const store = createStagingInviteDeliveryStore({pool}).teacherNotifications;
  const at = Date.UTC(2026,11,11,9,5), sent = [];
  const deliver = async (method,body) => { sent.push(body.text); return {kind:'rejected'}; };
  // Without the read grant the first notice cannot name the subject; after it, the second one does.
  await sendTeacherNotice(store,deliver,()=>at);
  await db.query(await migration('owner-subjects/002_up.sql'));
  await sendTeacherNotice(store,deliver,()=>at);
  assert.deepEqual(sent,['UniverAcademy’da sizga o‘qituvchi huquqi berildi.\nVaqti: 11-dekabr 2026, 14:05',
    'UniverAcademy’da sizga kimyo o‘qituvchisi huquqi berildi.\nVaqti: 11-dekabr 2026, 14:05']);
  await db.query(await migration('owner-subjects/002_down.sql'));
});
