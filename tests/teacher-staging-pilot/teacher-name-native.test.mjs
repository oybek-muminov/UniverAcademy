import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,testClerk} from './credentials.mjs';
import {apiOrigin,good,rejected,routes,studentOrigin} from './requests.mjs';
import {switchPhase,backfill} from '../../supabase/migrations/cabinet-id/migrate.mjs';

// teacher-name: a signed-in teacher changes only their own first and last name, through one guarded function.
// The cabinet server still cannot write the people table, another person's name, or anything but the two names.
const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const never=async()=>assert.fail('Unexpected provider or external call');

test('a teacher changes their own name; nothing else and nobody else changes',{timeout:120000},async t=>{
  const cluster=await createCluster(),db=cluster.admin;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db,'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  await db.query(`CREATE ROLE managed_operator NOLOGIN BYPASSRLS NOSUPERUSER NOINHERIT;
    GRANT pg_read_all_data TO managed_operator WITH INHERIT TRUE,SET FALSE;
    GRANT ua_owner,ua_access_locator_owner,ua_deletion_executor TO managed_operator WITH ADMIN TRUE,INHERIT FALSE,SET FALSE`);
  const asOperator=async file=>{
    await db.query('SET SESSION AUTHORIZATION managed_operator');
    try{await db.query(await migration(file));}
    catch(error){await db.query('ROLLBACK').catch(()=>{});throw error;}
    finally{await db.query('RESET SESSION AUTHORIZATION');}
  };
  for(const file of ['single-role/001_single_role.sql','owner-assign/001_up.sql','owner-subjects/001_up.sql'])await asOperator(file);

  const login=await createServiceLogin(cluster,'qa_teacher_name',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:login,max:2,connectionTimeoutMillis:5000,statement_timeout:6000,lock_timeout:4000});
  const provider=await testClerk();
  const cabinet=createCabinetApi({enabled:true,pool,teacherOrigin:party,ownerOrigin:ownerParty,studentOrigin,apiOrigin,
    verifier:provider.verifier,liveness:provider.liveness,allowLegacyTelegram:false},never);
  const me=await provisionStaff(db,'Eski Ism','teacher'),other=await provisionStaff(db,'Boshqa Ustoz','teacher');
  const owner=await provisionStaff(db,'Ega Kishi','owner');
  const teacher=routes(cabinet,'teacher',await provider.sign(me.subject));
  const row=async id=>(await db.query('SELECT roles,enabled,profile FROM ua_private.people WHERE id=$1',[id])).rows[0];
  const audits=async()=>(await db.query("SELECT count(*)::int n FROM ua_private.staff_audit WHERE action='updateName' AND actor_id=$1",[me.id])).rows[0].n;
  const before=await row(me.id),otherBefore=await row(other.id);

  // Before the migration the command answers "not available" and changes nothing.
  const early=await teacher.command('updateName',{first_name:'Yangi',last_name:'Ism'});
  assert.equal(early.status,503);assert.equal((await early.json()).error.code,'NAME_UNAVAILABLE');
  assert.deepEqual(await row(me.id),before);

  await asOperator('teacher-name/001_up.sql');
  await assert.rejects(asOperator('teacher-name/001_up.sql'),/already installed/);
  assert.equal((await db.query("SELECT count(*)::int n FROM pg_auth_members WHERE roleid='ua_owner'::regrole AND member='managed_operator'::regrole AND set_option")).rows[0].n,0,
    'the operator keeps no Owner access');

  // A good name is tidied (spaces, NFC) and saved; the dashboard shows it; one history row is written.
  const done=await good(teacher.command('updateName',{first_name:'  Mo‘minjon ',last_name:'Abdulla-Xo‘ja   O‘g‘li'}));
  assert.deepEqual(done,{id:me.id,first_name:'Mo‘minjon',last_name:'Abdulla-Xo‘ja O‘g‘li'});
  assert.equal((await good(teacher.dashboard())).name,'Mo‘minjon Abdulla-Xo‘ja O‘g‘li');
  const after=await row(me.id);
  assert.deepEqual({...after.profile,first_name:undefined,last_name:undefined},{...before.profile,first_name:undefined,last_name:undefined},
    'every other profile field stays');
  assert.deepEqual([after.roles,after.enabled],[before.roles,before.enabled]);
  assert.equal(await audits(),1);
  assert.deepEqual(await row(other.id),otherBefore,'another teacher is untouched');

  // Bad names and extra fields are refused before anything is written.
  for(const input of [{first_name:'Ali2',last_name:'Valiyev'},{first_name:'',last_name:'Valiyev'},{first_name:'A'.repeat(65),last_name:'B'},
    {first_name:'<b>',last_name:'X'},{first_name:'Ali',last_name:'Vali',roles:['owner']},{first_name:'Ali'},{first_name:'Ali',last_name:7}])
    await rejected(teacher.command('updateName',input),422);
  const named=await teacher.command('updateName',{first_name:'Ali2',last_name:'Valiyev'});
  assert.equal((await named.json()).error.code,'NAME_INVALID','the page can explain the name rule');
  assert.deepEqual(await row(me.id),after);assert.equal(await audits(),1);

  // The Owner cabinet has no such command; the cabinet server can neither write people nor rename someone else.
  await rejected(routes(cabinet,'owner',await provider.sign(owner.subject,{azp:ownerParty})).command('updateName',{first_name:'A',last_name:'B'}),404);
  const asServer=async(actor,sql,values)=>{
    await db.query('BEGIN');
    try{
      await db.query('SET LOCAL ROLE ua_cabinet_stage');
      await db.query("SELECT set_config('ua.phase','domain',true),set_config('ua.person_id',$1,true)",[actor]);
      return (await db.query(sql,values)).rows;
    }finally{await db.query('ROLLBACK');}
  };
  await assert.rejects(asServer(me.id,'SELECT ua_cabinet.teacher_set_name($1,$2,$3)',[other.id,'Bosqin','Ism']),/NAME_FORBIDDEN/);
  await assert.rejects(asServer(owner.id,'SELECT ua_cabinet.teacher_set_name($1,$2,$3)',[owner.id,'Ega','Ism']),/NAME_FORBIDDEN/);
  await assert.rejects(asServer(me.id,'SELECT ua_cabinet.teacher_set_name($1,$2,$3)',[me.id,' Bo‘sh','Ism']),/NAME_INVALID/);
  await assert.rejects(asServer(me.id,"UPDATE ua_private.people SET roles=ARRAY['owner'] WHERE id=$1",[me.id]),/permission denied/);
  await db.query('UPDATE ua_private.staff_access SET approved=false WHERE person_id=$1',[me.id]);
  await assert.rejects(asServer(me.id,'SELECT ua_cabinet.teacher_set_name($1,$2,$3)',[me.id,'Ali','Vali']),/NAME_FORBIDDEN/);
  await db.query('UPDATE ua_private.staff_access SET approved=true WHERE person_id=$1',[me.id]);

  await asOperator('teacher-name/001_down.sql');
  assert.equal((await db.query("SELECT to_regprocedure('ua_cabinet.teacher_set_name(uuid,text,text)') f")).rows[0].f,null);
  assert.equal((await row(me.id)).profile.first_name,'Mo‘minjon','names already changed stay');
  await asOperator('teacher-name/001_up.sql');
});
