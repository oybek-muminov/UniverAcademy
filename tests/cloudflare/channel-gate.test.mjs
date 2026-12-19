import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createCloudflareEntrypoint} from '../../runtime/cloudflare-entry.mjs';
import {checkTelegramChannel,normalizeChannelInput} from '../../runtime/channel-membership.mjs';
import {channelGateBlocks} from '../../runtime/channel-gate-api.mjs';
import {clock,testPolicy} from '../backend/http-fixture.ts';

// Kanal a'zoligi (server tomoni): yangi o'quvchi / a'zo / a'zo emas / xodim / Telegram xatosi.
// Telegram, baza va Clerk soxta; tashqi so'rov yo'q.
const api='https://api.channel-gate.invalid',ui='https://mini.channel-gate.invalid',issuer='https://clerk.channel-gate.invalid';
const fresh=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');
// Kanallarning yagona manbai — bazadagi ro'yxat. Cloudflare'dagi UA_REQUIRED_CHANNEL* hech narsa qilmaydi.
const gateEnv={UA_CHANNEL_GATE_ENABLED:'true'};
const dbList=[{username:'@PhysicsHubUZ',title:'Physics Hub UZ'}];
const dbConfig=async()=>({enabled:null,channels:dbList});
async function signed(token,id=4000000123){
 const enc=new TextEncoder(),fields=new URLSearchParams({auth_date:String(Math.floor(clock/1000)),user:JSON.stringify({id,first_name:'Sinov'})});
 const data=[...fields].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const seed=await crypto.subtle.importKey('raw',enc.encode('WebAppData'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const secret=await crypto.subtle.sign('HMAC',seed,enc.encode(token));const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 fields.set('hash',Buffer.from(await crypto.subtle.sign('HMAC',key,enc.encode(data))).toString('hex'));return fields.toString();
}
const telegramReply=status=>Response.json({ok:true,result:{status}});
const down=()=>new Response('bad gateway',{status:502});

// ---- 1) qaror mantiqi: har holat alohida ----
async function decide({readConfig=dbConfig,reply='left',linked=true,staff=false,env=gateEnv,token=`123456:${'A'.repeat(30)}`,raw}={}){
 const calls=[];
 const result=await channelGateBlocks({
  request:new Request(api+'/x',{method:'POST',body:JSON.stringify({init_data:raw??await signed(token)})}),env,
  bindings:{botToken:token,sessionPolicy:testPolicy},now:()=>clock,
  fetcher:async(url,init)=>{calls.push(JSON.parse(init.body));if(reply==='throw')throw Error('network');return typeof reply==='function'?reply():telegramReply(reply);},
  isLinked:async()=>{if(linked==='throw')throw Error('db');return linked;},
  isStaff:async()=>{if(staff==='throw')throw Error('db');return staff;},readConfig});
 return {result,calls};
}
test('a‘zo emas + kabineti bor + xodim emas -> to‘xtatiladi',async()=>{
 const {result,calls}=await decide();assert.equal(result.url,'https://t.me/PhysicsHubUZ');
 assert.deepEqual(calls,[{chat_id:'@PhysicsHubUZ',user_id:4000000123}]);
});
for(const status of ['left','kicked'])test('holat '+status+' -> to‘xtatiladi',async()=>assert.ok((await decide({reply:status})).result));
for(const status of ['member','administrator','creator'])test('holat '+status+' -> kiritiladi (baza so‘ralmaydi)',async()=>assert.equal((await decide({reply:status,linked:'throw'})).result,null));
test('yangi o‘quvchi (kabineti yo‘q) kanal so‘ralmasdan kiritiladi',async()=>assert.equal((await decide({linked:false})).result,null));
test('xodim kiritiladi',async()=>assert.equal((await decide({staff:true})).result,null));
test('xodimligi noaniq (baza xatosi) -> kiritiladi',async()=>assert.equal((await decide({staff:'throw'})).result,null));
test('kabineti borligi noaniq (baza xatosi) -> kiritiladi',async()=>assert.equal((await decide({linked:'throw'})).result,null));
for(const reply of ['throw','down'])test('Telegram xatosi ('+reply+') -> kiritiladi',async()=>assert.equal((await decide({reply:reply==='down'?down:reply})).result,null));
test('Telegram "kanal topilmadi" desa (bot admin emas) -> kiritiladi',async()=>
 assert.equal((await decide({reply:()=>Response.json({ok:false,error_code:400,description:'Bad Request: chat not found'},{status:400})})).result,null));
for(const [label,env] of [['o‘chiq',{}],['false',{...gateEnv,UA_CHANNEL_GATE_ENABLED:'false'}]])
 test('tekshiruv '+label+' -> hech kim to‘xtatilmaydi, Telegram so‘ralmaydi',async()=>{const {result,calls}=await decide({env});assert.equal(result,null);assert.equal(calls.length,0);});
// Ega kabinetidagi yoq/o'chir Cloudflare qiymatidan ustun; yozilmagan bo'lsa Cloudflare qiymati.
const offEnv={UA_CHANNEL_GATE_ENABLED:'false'};
test('Ega o‘chirgan -> hech kim to‘xtatilmaydi, Telegram so‘ralmaydi',async()=>{
 const {result,calls}=await decide({readConfig:async()=>({enabled:false,channels:dbList})});assert.equal(result,null);assert.equal(calls.length,0);
});
test('Ega yoqgan, Cloudflare’da o‘chiq -> to‘xtatiladi',async()=>{
 const seen=[];const {result}=await decide({env:offEnv,readConfig:async id=>(seen.push(id),{enabled:true,channels:dbList})});
 assert.equal(result.url,'https://t.me/PhysicsHubUZ');assert.deepEqual(seen,[4000000123]);
});
test('Ega qiymati yozilmagan -> Cloudflare qiymati',async()=>{
 assert.ok((await decide()).result);
 assert.equal((await decide({env:offEnv})).result,null);
});
test('baza xatosi -> kanal sharti yo‘q',async()=>{
 const {result,calls}=await decide({readConfig:async()=>{throw Error('db');}});assert.equal(result,null);assert.equal(calls.length,0);
});
test('faqat Cloudflare kanali (ro‘yxat yo‘q) -> hech kim to‘xtatilmaydi',async()=>{
 const env={...gateEnv,UA_REQUIRED_CHANNEL:'@PhysicsHubUZ',UA_REQUIRED_CHANNEL_URL:'https://t.me/PhysicsHubUZ'};
 for(const readConfig of [null,async()=>({enabled:true,channels:null}),async()=>false]){
  const {result,calls}=await decide({env,readConfig});assert.equal(result,null);assert.equal(calls.length,0);
 }
});
test('imzosi noto‘g‘ri ma‘lumot -> to‘xtatilmaydi (odatiy resume o‘z xatosini beradi)',async()=>{
 const {result,calls}=await decide({raw:'auth_date=1&hash=bad'});assert.equal(result,null);assert.equal(calls.length,0);
});

// Ega kiritgan kanallar ro'yxati (DB); hammasiga a'zo bo'lish kerak.
const list=[{username:'@AlphaChan',title:'Alfa'},{username:'@BetaChan',title:'Beta'}];
const perChannel=map=>async(url,init)=>{const r=map[JSON.parse(init.body).chat_id];return r==='down'?down():telegramReply(r??'member');};
test('ro‘yxat tekshiriladi',async()=>{
 const {calls}=await decide({readConfig:async()=>({enabled:null,channels:list}),reply:'member'});
 assert.deepEqual(calls.map(c=>c.chat_id),['@AlphaChan','@BetaChan']);
});
test('ro‘yxat: bo‘sh -> to‘xtatilmaydi, Telegram so‘ralmaydi',async()=>{
 const {result,calls}=await decide({readConfig:async()=>({enabled:true,channels:[]})});assert.equal(result,null);assert.equal(calls.length,0);
});
test('ro‘yxat: hammasiga a‘zo -> kiritiladi',async()=>assert.equal((await decide({readConfig:async()=>({enabled:true,channels:list}),reply:'member'})).result,null));
test('ro‘yxat: bittasida a‘zo emas -> faqat o‘sha kanal missing’da',async()=>{
 const {result}=await decide({readConfig:async()=>({enabled:true,channels:list}),reply:()=>telegramReply('left')});
 assert.equal(result.missing.length,2);
 const r=await channelGateBlocks({request:new Request(api+'/x',{method:'POST',body:JSON.stringify({init_data:await signed(`123456:${'A'.repeat(30)}`)})}),env:gateEnv,
  bindings:{botToken:`123456:${'A'.repeat(30)}`,sessionPolicy:testPolicy},now:()=>clock,fetcher:perChannel({'@BetaChan':'left'}),
  isLinked:async()=>true,isStaff:async()=>false,readConfig:async()=>({enabled:true,channels:list})});
 assert.deepEqual(r.missing.map(c=>c.channel),['@BetaChan']);
});
test('ro‘yxat: bittasi noaniq (Telegram xatosi) -> shu kanal to‘xtatmaydi',async()=>{
 const r=await channelGateBlocks({request:new Request(api+'/x',{method:'POST',body:JSON.stringify({init_data:await signed(`123456:${'A'.repeat(30)}`)})}),env:gateEnv,
  bindings:{botToken:`123456:${'A'.repeat(30)}`,sessionPolicy:testPolicy},now:()=>clock,fetcher:perChannel({'@AlphaChan':'down','@BetaChan':'member'}),
  isLinked:async()=>true,isStaff:async()=>false,readConfig:async()=>({enabled:true,channels:list})});
 assert.equal(r,null);
});
test('eski port (oddiy boolean) kanal bermaydi -> to‘xtatilmaydi',async()=>{
 for(const v of [false,true])assert.equal((await decide({readConfig:async()=>v})).result,null);
});

// ---- 2) haqiqiy kirish nuqtasi orqali ----
function fixture({reply='left',state='linked',staffRole=null,env:extra=gateEnv,readConfig=dbConfig}={}){
 const botToken="654321:"+fresh(),telegramCalls=[],staffCalls=[];const url=new URL('postgres://hyperdrive.invalid:5432/inert');url.username=fresh();url.password=fresh();
 const env={UA_API_ORIGIN:api,UA_ALLOWED_ORIGINS:JSON.stringify([ui]),UA_SESSION_POLICY:JSON.stringify(testPolicy),
  UA_CLERK_PROVIDER_SETTINGS:JSON.stringify({issuer,authorizedParties:[ui],audience:{kind:'clerk_default_no_audience'},jwksCacheMs:300000,jwksCooldownMs:0,timeoutMs:1000,maxJwksBytes:65536}),
  UA_CLERK_SECRET_KEY:fresh(),HYPERDRIVE:{connectionString:url.toString()},UA_TELEGRAM_LOOKUP_TIMEOUT_MS:'3000',UA_TELEGRAM_BOT_TOKEN:botToken,...extra};
 class Client extends EventEmitter{
  async connect(){}
  async query(q){
   if(['BEGIN','BEGIN READ ONLY','ROLLBACK','COMMIT'].includes(q.text)||q.text.startsWith("SELECT set_config('ua."))return {rows:[],rowCount:0};
   if(/clock_timestamp/.test(q.text))return {rows:[{now_ms:String(clock)}],rowCount:1};
   if(q.text==='SELECT state FROM ua_private.lookup_telegram_start($1::bigint)')return {rows:[{state}],rowCount:1};
   if(q.text.includes('locate_telegram_return'))return {rows:[],rowCount:0};
   throw Error('Unexpected inert SQL');
  }
  async end(){}
 }
 const entry=createCloudflareEntrypoint({loadClient:async()=>Client,
  makeClerk:async()=>({verifier:{issuer,authorizedParties:[ui],audience:{kind:'clerk_default_no_audience'},trustedKeys:()=>{throw Error('no bypass');},now:()=>clock},
   liveness:async()=>{throw Error('provider must not run');},async close(){}}),
  transport:async request=>{const body=await request.json();telegramCalls.push(body);if(reply==='throw')throw Error('network');return reply==='down'?down():telegramReply(reply);},
  readConfig,readStaff:async input=>{staffCalls.push(input);if(staffRole==='throw')throw Error('db');return staffRole;},now:()=>clock});
 const resume=async()=>entry.fetch(new Request(api+'/api/v1/auth/telegram/resume',{method:'POST',headers:{origin:ui},body:JSON.stringify({init_data:await signed(botToken)})}),env);
 return {resume,telegramCalls,staffCalls,env};
}
test('kirish nuqtasi: a‘zo emas, kabineti bor -> 403 CHANNEL_MEMBERSHIP_REQUIRED + kanal havolasi',async()=>{
 const f=fixture(),r=await f.resume();assert.equal(r.status,403);
 const body=await r.json();assert.equal(body.error.code,'CHANNEL_MEMBERSHIP_REQUIRED');assert.equal(body.error.channel_url,'https://t.me/PhysicsHubUZ');
 assert.equal(r.headers.get('access-control-allow-origin'),ui);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.deepEqual(f.staffCalls,[{telegramUserId:4000000123}]);
});
test('kirish nuqtasi: yangi o‘quvchi (kabineti yo‘q) -> kanal so‘ralmaydi, odatiy "Clerk kerak" javobi',async()=>{
 const f=fixture({state:'needs_clerk'}),r=await f.resume();assert.equal(r.status,409);assert.equal((await r.json()).error.code,'TELEGRAM_LINK_REQUIRED');
 assert.equal(f.staffCalls.length,0);
});
test('kirish nuqtasi: a‘zo -> odatiy oqim, xodim bazasi so‘ralmaydi',async()=>{
 const f=fixture({reply:'member'}),r=await f.resume();assert.equal(r.status,409);assert.equal((await r.json()).error.code,'TELEGRAM_LINK_REQUIRED');assert.equal(f.staffCalls.length,0);
});
test('kirish nuqtasi: xodim -> to‘xtatilmaydi',async()=>{
 const f=fixture({staffRole:'teacher'}),r=await f.resume();assert.equal(r.status,409);
});
test('kirish nuqtasi: xodim bazasi xato -> to‘xtatilmaydi',async()=>{
 const f=fixture({staffRole:'throw'}),r=await f.resume();assert.equal(r.status,409);
});
for(const reply of ['down','throw'])test('kirish nuqtasi: Telegram xatosi ('+reply+') -> to‘xtatilmaydi',async()=>{
 const f=fixture({reply}),r=await f.resume();assert.equal(r.status,409);
});
test('kirish nuqtasi: tekshiruv o‘chiq -> Telegram\'ga umuman so‘rov yo‘q',async()=>{
 const f=fixture({env:{}}),r=await f.resume();assert.equal(r.status,409);assert.equal(f.telegramCalls.length,0);
});
test('kirish nuqtasi: "faqat ro‘yxatdan o‘tish" rejimi kabineti borligini yashirmaydi',async()=>{
 const f=fixture({env:{...gateEnv,UA_TELEGRAM_START_MODE:'registration_only'}}),r=await f.resume();assert.equal(r.status,403);
});
// Live 2026-12-09: teacher authoring flags on the shared Worker made every student resume 503.
test('kirish nuqtasi: ustoz kabineti bayroqlari o‘quvchi kirishini buzmaydi',async()=>{
 const env={...gateEnv,UA_MATCHING_DRAFT_AUTHORING:'true',UA_UNIFIED_EDITOR_AUTHORING:'true',UA_UNIFIED_EXAMS_ENABLED:'true'};
 const f=fixture({reply:'member',env}),r=await f.resume();assert.equal(r.status,409);assert.equal((await r.json()).error.code,'TELEGRAM_LINK_REQUIRED');
});

// Ochiq GET /api/v1/channels/required
async function channelsRoute(readConfig,env=gateEnv){
 const f=fixture({env}); // fixture env + entry; readConfig'li alohida entry
 const entry=createCloudflareEntrypoint({loadClient:async()=>{throw Error('no db');},makeClerk:async()=>{throw Error('no clerk');},readConfig,now:()=>clock});
 return entry.fetch(new Request(api+'/api/v1/channels/required',{headers:{origin:ui}}),f.env);
}
test('GET kanallar: ro‘yxat bazadan',async()=>{
 const r=await channelsRoute(async()=>({enabled:true,channels:list}));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.deepEqual(await r.json(),{channels:[{url:'https://t.me/AlphaChan',title:'Alfa'},{url:'https://t.me/BetaChan',title:'Beta'}]});
});
test('GET kanallar: baza bo‘sh/xato yoki faqat Cloudflare kanali -> bo‘sh ro‘yxat',async()=>{
 const env={...gateEnv,UA_REQUIRED_CHANNEL:'@PhysicsHubUZ',UA_REQUIRED_CHANNEL_URL:'https://t.me/PhysicsHubUZ'};
 for(const cfg of [async()=>({enabled:null,channels:null}),async()=>({enabled:true,channels:[]}),async()=>{throw Error('db');}])
  assert.deepEqual(await (await channelsRoute(cfg,env)).json(),{channels:[]});
});
test('GET kanallar: o‘chiq -> bo‘sh ro‘yxat',async()=>{
 assert.deepEqual(await (await channelsRoute(async()=>({enabled:false,channels:list}))).json(),{channels:[]});
 assert.deepEqual(await (await channelsRoute(async()=>({enabled:null,channels:null}),{})).json(),{channels:[]});
});

// ---- Ega kanal qo'shayotganda: manzilni tozalash va Telegram tekshiruvi ----
test('kanal manzili: @name, name, t.me havolalari -> @name; boshqasi -> null',()=>{
 for(const x of ['@Kimyo_UZ','Kimyo_UZ','https://t.me/Kimyo_UZ','t.me/Kimyo_UZ',' http://t.me/Kimyo_UZ '])assert.equal(normalizeChannelInput(x),'@Kimyo_UZ');
 for(const x of ['','@ab','1abcde','https://example.com/kimyo','@kimyo uz','https://t.me/+abcdef',null,5])assert.equal(normalizeChannelInput(x),null);
});
const ok=result=>Response.json({ok:true,result});
const bad=(code,description)=>Response.json({ok:false,error_code:code,description},{status:code});
const botToken=`777001:${'A'.repeat(30)}`;
async function tgCheck(handlers,username='@Kimyo_UZ'){
 const calls=[];
 const result=await checkTelegramChannel({token:botToken,username,fetcher:async(url,init)=>{
  const method=url.split('/').pop();calls.push([method,JSON.parse(init.body),init.redirect]);
  const h=handlers[method];if(h==='throw')throw Error('network');return typeof h==='function'?h():h;}});
 return {result,calls};
}
test('Telegram tekshiruvi: ochiq kanal + bot admin -> ok, Telegramdagi nom va sarlavha',async()=>{
 for(const status of ['administrator','creator']){
  const {result,calls}=await tgCheck({getChat:ok({type:'channel',username:'Kimyo_UZ',title:'Kimyo'}),getChatMember:ok({status})});
  assert.deepEqual(result,{ok:true,username:'@Kimyo_UZ',title:'Kimyo'});
  assert.deepEqual(calls,[['getChat',{chat_id:'@Kimyo_UZ'},'manual'],['getChatMember',{chat_id:'@Kimyo_UZ',user_id:777001},'manual']]);
 }
});
for(const [label,handlers,reason] of [
 ['chat not found',{getChat:bad(400,'Bad Request: chat not found')},'not_found'],
 ['guruh',{getChat:ok({type:'supergroup',username:'Kimyo_UZ',title:'G'})},'not_channel'],
 ['shaxsiy chat',{getChat:ok({type:'private'})},'not_channel'],
 ['bot a’zo emas',{getChat:ok({type:'channel',username:'Kimyo_UZ',title:'K'}),getChatMember:ok({status:'left'})},'bot_not_admin'],
 ['bot oddiy a’zo',{getChat:ok({type:'channel',username:'Kimyo_UZ',title:'K'}),getChatMember:ok({status:'member'})},'bot_not_admin'],
 ['getChatMember 400',{getChat:ok({type:'channel',username:'Kimyo_UZ',title:'K'}),getChatMember:bad(400,'Bad Request: user not found')},'bot_not_admin'],
 ['getChat 429',{getChat:bad(429,'Too Many Requests')},'unavailable'],
 ['getChat 500',{getChat:()=>new Response('x',{status:502})},'unavailable'],
 ['tarmoq xatosi',{getChat:'throw'},'unavailable'],
 ['buzuq javob',{getChat:()=>new Response('not json')},'unavailable'],
 ['juda katta javob',{getChat:()=>new Response('{"ok":true,"result":"'+'x'.repeat(70000)+'"}')},'unavailable'],
 ['getChatMember 5xx',{getChat:ok({type:'channel',username:'Kimyo_UZ',title:'K'}),getChatMember:()=>new Response('x',{status:500})},'unavailable'],
]) test('Telegram tekshiruvi: '+label+' -> '+reason,async()=>assert.deepEqual((await tgCheck(handlers)).result,{ok:false,reason}));
test('Telegram tekshiruvi: noto‘g‘ri nom yoki token Telegramga so‘rov yubormaydi',async()=>{
 const {result,calls}=await tgCheck({},'kimyo');assert.deepEqual([result,calls.length],[{ok:false,reason:'not_found'},0]);
 assert.deepEqual(await checkTelegramChannel({token:'x',username:'@Kimyo_UZ',fetcher:async()=>{throw Error('no');}}),{ok:false,reason:'unavailable'});
});
