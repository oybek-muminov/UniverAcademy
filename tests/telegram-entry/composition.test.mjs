import test from 'node:test';import assert from 'node:assert/strict';import {generateKeyPair,SignJWT} from 'jose';
import {createTelegramClerkEntryApi,atomicAuthorizedParties} from '../../runtime/telegram-clerk-entry-api.mjs';
import {createCloudflareEntrypoint} from '../../runtime/cloudflare-entry.mjs';
import {testPolicy} from '../backend/http-fixture.ts';
const mini='https://mini.example.com',web='https://web.example.com',api='https://api.example.com',issuer='https://clerk.example.com',now=1000000;
const keys=await generateKeyPair('RS256');
async function jwt(azp=mini){return new SignJWT({iss:issuer,sub:'user_abc',sid:'sess_abc',iat:1000,nbf:999,exp:1100,azp,v:2,fva:[0,-1],jti:'jti'}).setProtectedHeader({alg:'RS256',kid:'a'}).sign(keys.privateKey);}
const miniToken=await jwt(),webToken=await jwt(web);
const settings={issuer,authorizedParties:[mini,web],audience:{kind:'clerk_default_no_audience'}};
const proofConfig=()=>({...settings,trustedKeys:async()=>keys.publicKey,now:()=>now});
const env=()=>({UA_TELEGRAM_ATOMIC_ENTRY_ENABLED:'true',UA_TELEGRAM_ATOMIC_AUTHORIZED_PARTIES:JSON.stringify([mini])});
const request=(token=miniToken,opts={})=>new Request(api+'/api/v1/auth/telegram/entry',{method:'POST',headers:{origin:mini,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({confirmation:'link-telegram-account-v1',init_data:'signed-launch'}),...opts});
function fixture(extra={}){const events=[];const options={allowedOrigins:[mini,web],getBindings:()=>{events.push('bindings');return {settings,secretKey:'fixture',sessionPolicy:testPolicy,botToken:'fixture',postgres:{connectionString:'postgres://f:f@hyperdrive.invalid:5432/f'}}},loadClient:async()=>{events.push('load');return class{}},makeClerk:async()=>{events.push('clerk');return {verifier:proofConfig(),liveness:async()=>{},close:async()=>events.push('clerk-close')}},transport:async()=>{},now:()=>now,makePostgres:()=>({pool:{},close:async()=>events.push('db-close')}),makeEntry:opts=>({enter:async(fresh,raw)=>{events.push('enter');assert.equal(fresh.proof.authorizedParty,mini);assert.equal(raw,'signed-launch');assert.ok(opts.botToken);return {access_token:'fake',token_type:'Bearer'}}}),timeoutMs:5000,closeTimeoutMs:1000,...extra};return {api:createTelegramClerkEntryApi(options),events,options};}
test('atomic composition signs azp subset and closes owned resources before token ACK',async()=>{const f=fixture();const r=await f.api.fetch(request(),env());assert.equal(r.status,200);assert.deepEqual(f.events,['bindings','clerk','load','enter','db-close','clerk-close']);assert.equal(r.headers.get('cloudflare-cdn-cache-control'),'no-store');});
test('web JWT cannot invoke atomic flow even with mini Origin',async()=>{const f=fixture();const r=await f.api.fetch(request(webToken),env());assert.equal(r.status,401);assert.ok(!f.events.includes('load'));assert.ok(!f.events.includes('enter'));});
test('default off, origin denial and preflight have no private I/O',async()=>{const f=fixture();assert.equal((await f.api.fetch(request(),{})).status,404);assert.equal((await f.api.fetch(request(miniToken,{headers:{origin:'https://evil.example'}}),env())).status,403);assert.equal((await f.api.fetch(new Request(api+'/api/v1/auth/telegram/entry',{method:'OPTIONS',headers:{origin:mini}}),env())).status,204);assert.deepEqual(f.events,[]);});
test('atomic parties must be exact nonempty HTTPS subset',()=>{for(const values of [[],[mini,mini],['https://other.example'],['http://mini.example.com'],['https://mini.example.com/path']])assert.throws(()=>atomicAuthorizedParties({...env(),UA_TELEGRAM_ATOMIC_AUTHORIZED_PARTIES:JSON.stringify(values)},settings));});
test('hung body cancels before verifier/DB and returns bounded503',async()=>{let cancelled=false;const f=fixture({timeoutMs:15});const r=await f.api.fetch(request(miniToken,{body:new ReadableStream({cancel(){cancelled=true}}),duplex:'half'}),env());assert.equal(r.status,503);assert.equal(cancelled,true);assert.ok(!f.events.includes('load'));assert.ok(f.events.includes('clerk-close'));});
test('late Clerk factory cleaned without creating DB',{timeout:10000},async t=>{
  const started=Promise.withResolvers(),factory=Promise.withResolvers(),closed=Promise.withResolvers();
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture({timeoutMs:15,makeClerk:()=>{started.resolve();return factory.promise;}});
  const response=f.api.fetch(request(),env());
  await started.promise;
  t.mock.timers.tick(15);
  assert.equal((await response).status,503);
  factory.resolve({close:async()=>closed.resolve()});
  await closed.promise;
  assert.ok(!f.events.includes('load'));
});
test('failed DB cleanup attempts Clerk close and suppresses token ACK',async()=>{let closed=false;const f=fixture({makePostgres:()=>({pool:{},close:async()=>{throw Error('private')}}),makeClerk:async()=>({verifier:proofConfig(),liveness:async()=>{},close:async()=>{closed=true}})});assert.equal((await f.api.fetch(request(),env())).status,503);assert.equal(closed,true);});
function entryFixture(){let settingsSeen,loaded=0,constructed=0;const entry=createCloudflareEntrypoint({now:()=>now,loadClient:async()=>{loaded++;return class{constructor(){constructed++;throw Error('no DB expected')}}},makeClerk:async settings=>{settingsSeen=settings;return {verifier:{...proofConfig(),authorizedParties:settings.authorizedParties},liveness:async()=>{},close:async()=>{}}}});const bindings={...env(),UA_API_ORIGIN:api,UA_ALLOWED_ORIGINS:JSON.stringify([mini,web]),UA_SESSION_POLICY:JSON.stringify(testPolicy),UA_CLERK_PROVIDER_SETTINGS:JSON.stringify(settings),UA_CLERK_SECRET_KEY:'fixture',HYPERDRIVE:{connectionString:'postgres://f:f@hyperdrive.invalid:5432/f'}};return {entry,bindings,seen:()=>settingsSeen,loaded:()=>loaded,constructed:()=>constructed};}
const oldRequest=(path,token=miniToken,origin=web)=>new Request(api+'/api/v1/auth/'+path,{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:'{}'});
test('atomic mode retires old Telegram link without reading bot token',async()=>{const f=entryFixture();assert.equal((await f.entry.fetch(oldRequest('telegram/link'),f.bindings)).status,404);assert.equal(f.loaded(),0);assert.equal(f.seen(),undefined);});
test('old clerk mini signed azp blocked despite spoofed web Origin; web party preserved',async()=>{const f=entryFixture();const r=await f.entry.fetch(oldRequest('clerk'),f.bindings);assert.equal(r.status,401);assert.deepEqual(f.seen().authorizedParties,[web]);assert.equal(f.constructed(),0);});
test('old clerk endpoint disabled when no web authorized parties remain',async()=>{const f=entryFixture();f.bindings.UA_CLERK_PROVIDER_SETTINGS=JSON.stringify({...settings,authorizedParties:[mini]});assert.equal((await f.entry.fetch(oldRequest('clerk'),f.bindings)).status,404);assert.equal(f.loaded(),0);});
test('default mode does not narrow generic web or mini Clerk parties',async()=>{const f=entryFixture();delete f.bindings.UA_TELEGRAM_ATOMIC_ENTRY_ENABLED;await f.entry.fetch(oldRequest('clerk'),f.bindings);assert.deepEqual(f.seen().authorizedParties,[mini,web]);});
test('old clerk accepts legitimate web signed azp through to persistence',async()=>{const f=entryFixture();await f.entry.fetch(oldRequest('clerk',webToken),f.bindings);assert.deepEqual(f.seen().authorizedParties,[web]);assert.equal(f.constructed(),1);});
const recoveryPath='/api/v1/auth/telegram/recover',recoveryConfirmation='recover-telegram-account-v1';
const recoveryEnv=()=>({UA_TELEGRAM_RECOVERY_ENABLED:'true',UA_TELEGRAM_ATOMIC_AUTHORIZED_PARTIES:JSON.stringify([mini])});
const recoveryRequest=({token=miniToken,origin=mini,confirmation=recoveryConfirmation,method='POST',suffix='',fields={}}={})=>
 new Request(api+recoveryPath+suffix,{method,headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify({init_data:'signed-launch',confirmation,...fields})}:{})});
test('recovery flag is independent and absent/false causes no private I/O',async()=>{
 const f=fixture();
 for(const vars of [env(),{...env(),UA_TELEGRAM_RECOVERY_ENABLED:'false'},{...env(),UA_TELEGRAM_REGISTER_ENABLED:'true'}]){
  const r=await f.api.fetch(recoveryRequest(),vars);assert.equal(r.status,404);
 }
 assert.equal((await f.api.fetch(recoveryRequest(),{...recoveryEnv(),UA_TELEGRAM_RECOVERY_ENABLED:'yes'})).status,503);
 assert.equal((await f.api.fetch(request(),recoveryEnv())).status,404);
 assert.equal((await f.api.fetch(recoveryRequest({suffix:'?switch=entry'}),recoveryEnv())).status,404);
 assert.equal((await f.api.fetch(recoveryRequest({method:'OPTIONS'}),recoveryEnv())).status,204);
 assert.deepEqual(f.events,[]);
});
test('recovery selects only existing-account persistence and returns a no-store session',async()=>{
 let opts;
 const f=fixture({makeEntry:options=>{opts=options;return {enter:async(fresh,raw)=>{
  assert.equal(fresh.proof.authorizedParty,mini);assert.equal(raw,'signed-launch');
  return {access_token:'fixture-token',token_type:'Bearer'};
 }}}});
 const r=await f.api.fetch(recoveryRequest(),recoveryEnv());
 assert.equal(r.status,200);assert.equal(opts.existingOnly,true);
 assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('cloudflare-cdn-cache-control'),'no-store');
 assert.equal((await r.json()).data.access_token,'fixture-token');
 const ordinary=await f.api.fetch(request(),env());
 assert.equal(ordinary.status,200);assert.equal(opts.existingOnly,false);
});
test('recovery refuses old confirmation, client identity overrides and foreign Clerk sessions before DB',async()=>{
 for(const [options,status] of [
  [{confirmation:'link-telegram-account-v1'},422],
  [{fields:{person_id:'cannot-choose'}},422],
  [{origin:web},403],[{token:webToken},401],
 ]){
  const f=fixture();assert.equal((await f.api.fetch(recoveryRequest(options),recoveryEnv())).status,status);
  assert.ok(!f.events.includes('load'));assert.ok(!f.events.includes('enter'));
 }
 const stale=await new SignJWT({iss:issuer,sub:'user_abc',sid:'sess_abc',iat:1000,nbf:999,exp:1100,azp:mini,v:2,fva:[60,-1]}).setProtectedHeader({alg:'RS256',kid:'a'}).sign(keys.privateKey);
 const f=fixture(),r=await f.api.fetch(recoveryRequest({token:stale}),recoveryEnv());
 assert.equal(r.status,403);assert.equal((await r.json()).error.code,'REVERIFICATION_REQUIRED');assert.ok(!f.events.includes('load'));
});
test('Cloudflare entry dispatches recovery with the feature off by default',async()=>{
 const f=entryFixture();
 assert.equal((await f.entry.fetch(recoveryRequest(),f.bindings)).status,404);
 assert.equal(f.loaded(),0);assert.equal(f.seen(),undefined);
 const enabled={...f.bindings,...recoveryEnv()};delete enabled.UA_TELEGRAM_ATOMIC_ENTRY_ENABLED;
 assert.equal((await f.entry.fetch(recoveryRequest({method:'OPTIONS'}),enabled)).status,204);
 const r=await f.entry.fetch(recoveryRequest({token:webToken}),{...enabled,UA_TELEGRAM_BOT_TOKEN:'12345678:abcdefghijklmnopqrstuvwxyzABCDEF'});
 assert.equal(r.status,401);assert.equal(f.loaded(),0);assert.ok(f.seen());
});
