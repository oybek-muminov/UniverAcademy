import {test} from 'node:test';import assert from 'node:assert/strict';
import pg from '../account-deletion/tooling/node_modules/pg/lib/index.js';
import {expand} from '../../supabase/migrations/cabinet-id/migrate.mjs';
import {TelegramClerkEntryRows} from '../../supabase/functions/univeracademy-api/storage/telegram-clerk-entry-rows.ts';
import {TelegramRegisterRows} from '../../supabase/functions/univeracademy-api/storage/telegram-register-rows.ts';
import {testPolicy,testNumbers,botKey} from '../backend/http-fixture.ts';
const url=process.env.UA_SCHEMA_NATIVE_URL;
const issuer='https://clerk.native.example',tg=4000000222;
async function signed(id=tg,query=crypto.randomUUID(),start){
 const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'Native'}),query_id:query});
 if(start)p.set('start_param',start);
 const enc=new TextEncoder(),data=[...p].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
 const seed=await crypto.subtle.importKey('raw',enc.encode('WebAppData'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const key=await crypto.subtle.importKey('raw',await crypto.subtle.sign('HMAC',seed,enc.encode(botKey)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 p.set('hash',Buffer.from(await crypto.subtle.sign('HMAC',key,enc.encode(data))).toString('hex'));return p.toString();
}
const digest=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
const fresh=(userId,sessionId)=>{const now=Date.now();return {firstFactorVerifiedAfter:now-60000,proof:{kind:'clerk_verified',issuer,userId,sessionId,notBefore:now-1000,expiresAt:now+120000,authorizedParty:'https://mini.native.example',tokenId:crypto.randomUUID()}};};
test('quick registration, its read-only checks and silent renewal under the restricted API login',{skip:!url},async()=>{
 if(!['127.0.0.1','localhost'].includes(new URL(url).hostname))throw Error('Disposable loopback database only');
 const {nativeFixture}=await import('../telegram-entry/native-fixture.mjs');const fixture=await nativeFixture({url});const admin=fixture.admin;
 try{
  await expand(admin);
  const clients=[];
  // Statement names are dropped: node-pg refuses one name with two SQL spellings ("ua_clock"), which the
  // production driver accepts. Only the HTTP reads below are affected; the SQL itself is unchanged.
  const pool={connect:async()=>{const c=new pg.Client({connectionString:url});await c.connect();await c.query('SET SESSION AUTHORIZATION ua_api_login');clients.push(c);return {query:(a,v)=>typeof a==='object'&&a?c.query({text:a.text,values:a.values}):c.query(a,v),release:()=>{void c.end();}};}};
  const rows=new TelegramRegisterRows({pool,issuer});
  const count=async()=>Number((await admin.query('SELECT (SELECT count(*) FROM ua_private.people)+(SELECT count(*) FROM ua_private.clerk_identities)+(SELECT count(*) FROM ua_private.init_data_replays) n')).rows[0].n);
  const before=await count();
  assert.equal(await rows.telegramLinked(tg),false);
  assert.equal(await rows.clerkMapped('user_Fresh'),false);
  assert.equal(await count(),before,'checks must not write');
  // The real atomic entry then creates the cabinet for the same Telegram + Clerk user.
  const deps={mode:'local_candidate',sessionPolicy:testPolicy,numericPresentation:testNumbers,verifier:{issuer,now:Date.now},
   liveness:async who=>({...who,status:'active',accountEnabled:true,expiresAt:Date.now()+3600000,firstName:'Aziz',lastName:'Karimov'})};
  const session=await new TelegramClerkEntryRows({pool,botToken:botKey,deps}).enter(fresh('user_Fresh','sess_Fresh'),await signed());
  // Live failure 2026-11-27: entry 200, then GET /me 401 CLERK_SESSION_REVOKED after one Clerk check,
  // because the database clock ran a few ms ahead of the API clock. The cabinet must open regardless.
  {const {createConfiguredHttpHandler}=await import('../../supabase/functions/univeracademy-api/configured-http.ts');
   let calls=0;const live=async(...a)=>{calls++;await new Promise(r=>setTimeout(r,50));return deps.liveness(...a);};
   for(const skew of [0,-5,-50,-500,40]){
    const verifier={issuer,authorizedParties:['https://mini.native.example'],audience:{kind:'clerk_default_no_audience'},trustedKeys:()=>{throw Error('no signature path');},now:()=>Date.now()+skew};
    const h=createConfiguredHttpHandler({mode:'production',storage:{kind:'postgres',pool},sessionPolicy:testPolicy,numericPresentation:testNumbers,now:Date.now,clerk:{verifier,liveness:live}});
    const auth={authorization:'Bearer '+session.access_token,accept:'application/json'};
    const me=await h(new Request('https://api.native.example/api/v1/me',{headers:auth}));
    assert.equal(me.status,200,`GET /me with API clock ${skew}ms: `+await me.clone().text());
    const exams=await h(new Request('https://api.native.example/api/v1/exams',{headers:auth}));
    assert.equal(exams.status,200,`GET /exams with API clock ${skew}ms: `+await exams.clone().text());
   }
   assert.ok(calls>=10,'every cabinet read still checks the Clerk session');}
  // Silent renewal (2026-11-28): the app session ended; the same Clerk user signs in again
  // with a new Clerk session and fresh Telegram data. The atomic entry must reopen the SAME cabinet.
  // The first app session is still running: renewal is allowed anyway (variant 1,
  // owner decision 2026-12-14) — the signed launch itself is the credential.
  assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'clerk',userId:'user_Fresh',staff:null});
  assert.deepEqual(await rows.renewTarget(tg+5,digest()),{kind:'none'});
  {const again=await new TelegramClerkEntryRows({pool,botToken:botKey,deps}).enter(fresh('user_Fresh','sess_Second'),await signed());
   assert.equal(again.profile.person_id,session.profile.person_id,'renewal reopens the same cabinet');
   assert.notEqual(again.access_token,session.access_token);
   const {createConfiguredHttpHandler}=await import('../../supabase/functions/univeracademy-api/configured-http.ts');
   const verifier={issuer,authorizedParties:['https://mini.native.example'],audience:{kind:'clerk_default_no_audience'},trustedKeys:()=>{throw Error('no signature path');},now:Date.now};
   const h=createConfiguredHttpHandler({mode:'production',storage:{kind:'postgres',pool},sessionPolicy:testPolicy,numericPresentation:testNumbers,now:Date.now,clerk:{verifier,liveness:deps.liveness}});
   const me=await h(new Request('https://api.native.example/api/v1/me',{headers:{authorization:'Bearer '+again.access_token,accept:'application/json'}}));
   assert.equal(me.status,200,await me.clone().text());}
  // The silent path in the Mini App: telegram_resume is refused because every app session has
  // ended, then the SAME init_data goes to the atomic entry. The refused resume must not consume it.
  {const {TelegramReturnRows}=await import('../../supabase/functions/univeracademy-api/storage/telegram-return-rows.ts');
   // Expiry is immutable history; a first revocation ends the family the same way for resume.
   await admin.query('UPDATE ua_private.student_families SET revoked_at_ms=$1 WHERE revoked_at_ms IS NULL',[Date.now()-1000]);
   const raw=await signed();
   const resume=new TelegramReturnRows({pool,botToken:botKey,sessionPolicy:testPolicy,now:Date.now,verifier:{issuer},liveness:deps.liveness});
   await assert.rejects(resume.resume(raw),e=>e?.code==='CLERK_SESSION_REVOKED','expired sessions cannot be resumed');
   const renewed=await new TelegramClerkEntryRows({pool,botToken:botKey,deps}).enter(fresh('user_Fresh','sess_Third'),raw);
   assert.equal(renewed.profile.person_id,session.profile.person_id,'same init_data reopens the same cabinet after the refused resume');
   await assert.rejects(new TelegramClerkEntryRows({pool,botToken:botKey,deps}).enter(fresh('user_Fresh','sess_Fourth'),raw),e=>e?.code==='INIT_DATA_REPLAY','and is then consumed exactly once');}
  // Owner rule 2026-12-14 (variant 1): family state no longer gates renewal — a
  // still-running, logged-out or revoked session renews on a genuine launch.
  {const replays=async()=>Number((await admin.query('SELECT count(*) n FROM ua_private.init_data_replays')).rows[0].n);
   const before=await replays();
   assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'clerk',userId:'user_Fresh',staff:null},'latest session still running');
   await admin.query('UPDATE ua_private.student_families SET revoked_at_ms=$1 WHERE revoked_at_ms IS NULL',[Date.now()]);
   assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'clerk',userId:'user_Fresh',staff:null},'logged out / revoked');
   assert.equal(await replays(),before+2,'each renewal is recorded once');
   // A separate student whose short-lived session simply runs out (production uses one fixed TTL,
   // so the newest session is the one with the latest expiry).
   const tg2=tg+7,short={...deps,sessionPolicy:{...testPolicy,accessTtlMs:1500,familyTtlMs:1500}};
   const first=await new TelegramClerkEntryRows({pool,botToken:botKey,deps:short}).enter(fresh('user_Short','sess_S1'),await signed(tg2));
   assert.deepEqual(await rows.renewTarget(tg2,digest()),{kind:'clerk',userId:'user_Short',staff:null},'not yet expired');
   await new Promise(r=>setTimeout(r,1800));
   const {verifyTelegramLaunch}=await import('../../supabase/functions/univeracademy-api/telegram-return.ts');
   const raw=await signed(tg2),launch=await verifyTelegramLaunch(raw,botKey,testPolicy,Date.now());
   const mark=await replays();
   assert.deepEqual(await rows.renewTarget(tg2,launch.replayDigest),{kind:'clerk',userId:'user_Short',staff:null},'expired naturally');
   assert.equal(await replays(),mark+1,'the renewal is recorded once');
   assert.deepEqual(await rows.renewTarget(tg2,launch.replayDigest),{kind:'replayed'},'one launch, one ticket');
   assert.equal(await replays(),mark+1);
   // The renewal marker is separate: the same launch still opens the same cabinet exactly once.
   const reopened=await new TelegramClerkEntryRows({pool,botToken:botKey,deps:short}).enter(fresh('user_Short','sess_S2'),raw);
   assert.equal(reopened.profile.person_id,first.profile.person_id);
   await assert.rejects(new TelegramClerkEntryRows({pool,botToken:botKey,deps}).enter(fresh('user_Short','sess_S3'),raw),e=>e?.code==='INIT_DATA_REPLAY');
   // Logged out, then the session would have expired anyway: still renewed (variant 1).
   await admin.query("UPDATE ua_private.student_families SET revoked_at_ms=$1 WHERE revoked_at_ms IS NULL AND person_id=$2",[Date.now(),first.profile.person_id]);
   await new Promise(r=>setTimeout(r,1800));
   assert.deepEqual(await rows.renewTarget(tg2,digest()),{kind:'clerk',userId:'user_Short',staff:null},'logged out before expiry');}

  // Bot confirmation uses the same durable replay table but a separate digest
  // namespace. Read-only lookup must not spend a grant; the locked claim must
  // bind both the person and Clerk identity and allow exactly one contender.
  {const mark=digest();
   const p=session.profile.person_id;
   const expected={kind:'clerk',userId:'user_Fresh',staff:null,personId:p};
   const before=await count();
   assert.deepEqual(await rows.renewTarget(tg,mark,{studentOnly:true,readOnly:true}),expected);
   assert.equal(await count(),before);
   assert.deepEqual(await rows.renewTarget(tg,mark,{studentOnly:true,expectedPersonId:crypto.randomUUID()}),{kind:'no_identity'});
   assert.deepEqual(await rows.renewTarget(tg,mark,{studentOnly:true,expectedUserId:'user_Other'}),{kind:'no_identity'});
   assert.equal(await count(),before);
   const claims=await Promise.all([1,2].map(()=>rows.renewTarget(tg,mark,{studentOnly:true,expectedPersonId:p,expectedUserId:'user_Fresh'})));
   assert.deepEqual(claims.map(c=>c.kind).sort(),['clerk','replayed']);
   assert.equal(await count(),before+1);
   const confirmed=await new TelegramClerkEntryRows({pool,botToken:botKey,deps,existingOnly:true,newPersonId:()=>{throw Error('no new account');}}).enter(fresh('user_Fresh','sess_Confirmed'),await signed());
   assert.equal(confirmed.profile.person_id,p);
   const {createBotConfirmationToken}=await import('../../supabase/functions/univeracademy-api/telegram-bot-confirmation-token.ts');
   const {proofHash}=await import('../../supabase/functions/univeracademy-api/student-state.ts');
   const token=await createBotConfirmationToken({issuer,telegramId:tg,userId:'user_Fresh',personId:p,botToken:botKey},Date.now());
   const confirmedRows=new TelegramClerkEntryRows({pool,botToken:botKey,deps,existingOnly:true,botConfirmationEnabled:true,newPersonId:()=>{throw Error('no new account');}});
   await assert.rejects(confirmedRows.enter(fresh('user_Fresh','sess_NotRedeemed'),await signed(tg,crypto.randomUUID(),token)),e=>e?.code==='BOT_CONFIRM_INVALID');
   const receipt=await proofHash('bot-confirm-redeem:'+token);
   assert.deepEqual(await rows.renewTarget(tg,receipt,{studentOnly:true,expectedUserId:'user_Fresh',expectedPersonId:p}),expected);
   await assert.rejects(new TelegramClerkEntryRows({pool,botToken:botKey,deps,existingOnly:true}).enter(fresh('user_Fresh','sess_Off'),await signed(tg,crypto.randomUUID(),token)),e=>e?.code==='BOT_CONFIRM_INVALID');
   await assert.rejects(new TelegramClerkEntryRows({pool,botToken:botKey,deps,botConfirmationEnabled:true}).enter(fresh('user_Fresh','sess_Entry'),await signed(tg,crypto.randomUUID(),token)),e=>e?.code==='BOT_CONFIRM_INVALID');
   const finished=await confirmedRows.enter(fresh('user_Fresh','sess_BotConfirmed'),await signed(tg,crypto.randomUUID(),token));
   assert.equal(finished.profile.person_id,p);
   await assert.rejects(confirmedRows.enter(fresh('user_Fresh','sess_BotReplay'),await signed(tg,crypto.randomUUID(),token)),e=>e?.code==='BOT_CONFIRM_USED');

   // Recovery refuses an unmapped account rather than provisioning it.
   await assert.rejects(new TelegramClerkEntryRows({pool,botToken:botKey,deps,existingOnly:true,newPersonId:()=>{throw Error('no new account');}}).enter(fresh('user_Unmapped','sess_Unmapped'),await signed(tg+199)),e=>e?.code==='TELEGRAM_LINK_REQUIRED'||e?.code==='IDENTITY_LINK_CONFLICT');
  }

  // Staff are recognised from the cabinet's own roles; disabled cabinets get nothing.
  const setRoles=role=>admin.query(`UPDATE ua_private.people SET roles=ARRAY[$2]::text[],profile=jsonb_set(profile,'{roles}',jsonb_build_array($2::text)) WHERE telegram_id=$1`,[tg,role]);
  await setRoles('teacher');
  assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'clerk',userId:'user_Fresh',staff:'teacher'});
  assert.deepEqual(await rows.renewTarget(tg,digest(),{studentOnly:true}),{kind:'no_identity'});
  await setRoles('student');await admin.query("UPDATE ua_private.people SET enabled=false WHERE telegram_id=$1",[tg]);
  assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'disabled'});
  await admin.query("UPDATE ua_private.people SET enabled=true WHERE telegram_id=$1",[tg]);
  await admin.query("UPDATE ua_private.clerk_identities SET enabled=false WHERE subject='user_Fresh'");
  // Same answer as resume for a revoked Clerk link: CLERK_IDENTITY_REVOKED, not "account disabled".
  assert.deepEqual(await rows.renewTarget(tg,digest()),{kind:'no_identity'});
  await admin.query("UPDATE ua_private.clerk_identities SET enabled=true WHERE subject='user_Fresh'");
  assert.equal(session.profile.first_name,'Aziz');assert.equal(session.profile.last_name,'Karimov');
  assert.equal(await rows.telegramLinked(tg),true,'second tap now sees an existing cabinet');
  assert.equal(await rows.clerkMapped('user_Fresh'),true);
  assert.equal(await rows.telegramLinked(tg+1),false);
  const after=await count();assert.equal(await rows.clerkMapped('user_Other'),false);assert.equal(await count(),after);
 }finally{await fixture.close();}
});
