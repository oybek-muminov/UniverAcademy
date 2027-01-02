import test from 'node:test';import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createDeletionApi} from '../../runtime/account-deletion-api.mjs';
import {createCloudflareEntrypoint} from '../../runtime/cloudflare-entry.mjs';
const origin='https://mini.example.com',apiOrigin='https://api.example.com',now=1700000000000,botToken='123456:TEST-bot-token';
const receipt=Buffer.alloc(32,42).toString('base64url');
// Real Telegram signing: secret=HMAC(key 'WebAppData', botToken); hash=HMAC(secret, sorted key=value lines).
function signedInitData({token=botToken,authDate=Math.floor(now/1000)-60,userId=777001,tamper=false}={}){
 const f={auth_date:String(authDate),query_id:'AAH',user:JSON.stringify({id:userId,first_name:'Ali'})};
 const check=Object.keys(f).sort().map(k=>k+'='+f[k]).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const hash=createHmac('sha256',secret).update(check).digest('hex');
 if(tamper)f.user=JSON.stringify({id:userId+1,first_name:'Ali'});
 return new URLSearchParams({...f,hash}).toString();}
const body=(initData=signedInitData())=>({initData,receipt,requestId:'11111111-1111-4111-8111-111111111111',confirmation:'delete-account-v1'});
function request(method='POST',path='',opts={}){const {payload,headers,...rest}=opts;return new Request(apiOrigin+'/api/v1/me/deletion'+path,{method,headers:{origin,authorization:'Bearer opaque','content-type':'application/json','x-deletion-receipt':receipt,...headers},...(method==='POST'?{body:JSON.stringify(payload??body())}:{}),...rest});}
function fixture(overrides={}){let events=[],prepared=[];const store={prepare:async v=>{events.push('prepare');prepared.push(v)},status:async()=>{events.push('status');return 'pending'}};
 const options={allowedOrigins:[origin],loadClient:async()=>{events.push('client');return class{}},now:()=>now,
 makePostgres:()=>({pool:{},close:async()=>events.push('db-close')}),makeStore:()=>store,timeoutMs:5000,closeTimeoutMs:1000,...overrides};
 const env={UA_DELETION_REQUEST_ENABLED:'true',HYPERDRIVE_DELETION_REQUEST:{connectionString:'postgres://fixture:fixture@hyperdrive.invalid:5432/fixture'},UA_TELEGRAM_BOT_TOKEN:botToken};
 return {api:createDeletionApi(options),env,events,prepared,store,options};}
const code=async r=>(await r.json()).error?.code;
test('real signed initData accepted: prepare gets telegram proof, DB closes before ACK',async()=>{const f=fixture();const r=await f.api.fetch(request(),f.env);assert.equal(r.status,202);assert.deepEqual(f.events,['client','prepare','db-close']);assert.deepEqual(f.prepared[0].proof,{telegramUserId:777001,authDate:now/1000-60});assert.equal(f.prepared[0].accessToken,'opaque');assert.equal(r.headers.get('cloudflare-cdn-cache-control'),'no-store');});
test('bad signature rejected 401, store never prepares',async()=>{const f=fixture();for(const initData of [signedInitData({tamper:true}),signedInitData({token:'999:other'})]){const r=await f.api.fetch(request('POST','',{payload:body(initData)}),f.env);assert.equal(r.status,401);}assert.ok(!f.events.includes('prepare'));});
test('auth_date older than 900 s rejected INIT_DATA_EXPIRED',async()=>{const f=fixture();const r=await f.api.fetch(request('POST','',{payload:body(signedInitData({authDate:now/1000-901}))}),f.env);assert.equal(r.status,401);assert.equal(await code(r),'INIT_DATA_EXPIRED');assert.ok(!f.events.includes('prepare'));const ok=await f.api.fetch(request('POST','',{payload:body(signedInitData({authDate:now/1000-900}))}),f.env);assert.equal(ok.status,202);});
test('auth_date too far in the future rejected',async()=>{const f=fixture();const r=await f.api.fetch(request('POST','',{payload:body(signedInitData({authDate:now/1000+120}))}),f.env);assert.equal(r.status,401);assert.ok(!f.events.includes('prepare'));});
test('enabled but bot token missing or unsafe gives 503 without opening DB',async()=>{for(const bad of [undefined,'','tok\nen']){const f=fixture();if(bad===undefined)delete f.env.UA_TELEGRAM_BOT_TOKEN;else f.env.UA_TELEGRAM_BOT_TOKEN=bad;assert.equal((await f.api.fetch(request(),f.env)).status,503);assert.deepEqual(f.events,[]);}});
test('extra key or old clerk-token-only shape rejected 400 before any resource',async()=>{const f=fixture();const {initData,...old}=body();for(const payload of [{...body(),clerkToken:'jwt'},old]){const r=await f.api.fetch(request('POST','',{payload,headers:{'x-clerk-token':'jwt'}}),f.env);assert.equal(r.status,400);}assert.deepEqual(f.events,[]);});
test('status while acceptance disabled opens only request DB, no bot token needed',async()=>{const f=fixture();f.env.UA_DELETION_REQUEST_ENABLED='false';delete f.env.UA_TELEGRAM_BOT_TOKEN;const r=await f.api.fetch(request('GET','/status'),f.env);assert.equal(r.status,200);assert.deepEqual(f.events,['client','status','db-close']);});
test('default absent and explicitly disabled never submit or read private keys',async()=>{for(const mode of [undefined,'false']){const f=fixture();delete f.env.UA_DELETION_REQUEST_ENABLED;if(mode)f.env.UA_DELETION_REQUEST_ENABLED=mode;Object.defineProperty(f.env,'UA_TELEGRAM_BOT_TOKEN',{get(){throw Error('read private')}});assert.equal((await f.api.fetch(request(),f.env)).status,404);assert.deepEqual(f.events,[]);}});
test('preflight and denied origin never initialize resources',async()=>{const f=fixture();const env=new Proxy({}, {get(){throw Error('secret read')},getOwnPropertyDescriptor(){throw Error('descriptor read')}});assert.equal((await f.api.fetch(request('OPTIONS'),env)).status,204);assert.equal((await f.api.fetch(request('GET','/status',{headers:{origin:'https://evil.example'}}),env)).status,403);assert.deepEqual(f.events,[]);});
test('hung body has deadline, no private initialization',async()=>{const f=fixture({timeoutMs:15});let cancelled=false;const req=request('POST','',{body:new ReadableStream({cancel(){cancelled=true}}),duplex:'half'});assert.equal((await f.api.fetch(req,f.env)).status,503);assert.deepEqual(f.events,[]);assert.equal(cancelled,true);});
test('DB close failure does not acknowledge acceptance',async()=>{const f=fixture({makePostgres:()=>({pool:{},close:async()=>{throw Error('private')}})});assert.equal((await f.api.fetch(request(),f.env)).status,503);});
test('late DB client loader past deadline never prepares',{timeout:10000},async t=>{
  const started=Promise.withResolvers(),loader=Promise.withResolvers();
  // Start the deadline only on the simulated timer. A slow signature check
  // must not accidentally turn this into a different timeout test.
  t.mock.timers.enable({apis:['setTimeout']});
  const f=fixture({timeoutMs:15,loadClient:()=>{started.resolve();return loader.promise;}});
  const result=f.api.fetch(request(),f.env);
  await started.promise;
  t.mock.timers.tick(15);
  assert.equal((await result).status,503);
  loader.resolve(class{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.events,[]);
});
test('entry dispatches deletion preflight before legacy CORS without private bindings',async()=>{const entry=createCloudflareEntrypoint();const r=await entry.fetch(request('OPTIONS','',{headers:{origin,'access-control-request-method':'POST','access-control-request-headers':'content-type'}}),{UA_API_ORIGIN:apiOrigin,UA_ALLOWED_ORIGINS:JSON.stringify([origin])});assert.equal(r.status,204);assert.match(r.headers.get('access-control-allow-headers'),/content-type/);assert.doesNotMatch(r.headers.get('access-control-allow-headers'),/x-clerk-token/);});
