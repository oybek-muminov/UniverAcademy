import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import {createCabinetApi} from '../../runtime/teacher-cabinet-api.mjs';
import {createCluster,createServiceLogin} from './cluster.mjs';
import {ownerParty,party,provisionStaff,testClerk} from './credentials.mjs';
import {apiOrigin,good,rejected,routes,studentOrigin} from './requests.mjs';
import {switchPhase,backfill} from '../../supabase/migrations/cabinet-id/migrate.mjs';

// addEmail: a live teacher adds an unverified address to their own Clerk account; nobody else, no database write.
const migration=name=>readFile(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
const never=async()=>assert.fail('Unexpected provider or external call');

test('a teacher adds an email only to their own Clerk account',{timeout:120000},async t=>{
  const cluster=await createCluster(),db=cluster.admin;
  let pool;
  t.after(async()=>{try{await pool?.end();}finally{await cluster.close();}});
  await db.query("SET statement_timeout='20s'");
  await cluster.installDeletion();
  await switchPhase(db,'forward'); await backfill(db);
  await db.query(await migration('teacher-staging/up.sql'));
  await db.query('ALTER SCHEMA ua_cabinet OWNER TO ua_owner');
  await db.query(await migration('teacher-notifications/001_teacher_notifications.sql'));
  const login=await createServiceLogin(cluster,'qa_teacher_email',[
    {role:'ua_api_login',inherit:true,set:false},{role:'ua_cabinet_stage',inherit:false,set:true}]);
  pool=new pg.Pool({connectionString:login,max:2,connectionTimeoutMillis:5000,statement_timeout:6000,lock_timeout:4000});
  const provider=await testClerk(),calls=[];
  const base={enabled:true,pool,teacherOrigin:party,ownerOrigin:ownerParty,studentOrigin,apiOrigin,
    verifier:provider.verifier,liveness:provider.liveness,allowLegacyTelegram:false};
  const cabinet=createCabinetApi({...base,addClerkEmail:async(userId,email)=>{calls.push([userId,email]);return email.startsWith('band@')?'taken':'idn_abc123';}},never);
  const me=await provisionStaff(db,'Ustoz Bir','teacher'),owner=await provisionStaff(db,'Ega Kishi','owner');
  const teacher=routes(cabinet,'teacher',await provider.sign(me.subject));

  const done=await good(teacher.command('addEmail',{email:'  Ustoz@Example.UZ '}));
  assert.deepEqual(done,{id:'idn_abc123'});
  assert.deepEqual(calls,[[me.subject,'ustoz@example.uz']],'only the token owner, address tidied');

  await rejected(teacher.command('addEmail',{email:'band@example.uz'}),409);
  for(const input of [{email:'yaroqsiz'},{email:'a@b.uz',userId:'user_other'},{}])
    await rejected(teacher.command('addEmail',input),422);
  assert.equal(calls.length,2,'invalid input never reaches Clerk');
  // The Owner cabinet has no such command; without the Clerk port the command does not exist.
  await rejected(routes(cabinet,'owner',await provider.sign(owner.subject,{azp:ownerParty})).command('addEmail',{email:'e@x.uz'}),404);
  await rejected(routes(createCabinetApi(base,never),'teacher',await provider.sign(me.subject)).command('addEmail',{email:'e@x.uz'}),404);
  assert.equal(calls.length,2);
});
