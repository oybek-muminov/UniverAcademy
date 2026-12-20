import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createTelegramRegisterApi} from '../../runtime/telegram-register-api.mjs';
import {testPolicy,clock} from '../backend/http-fixture.ts';
import {BotConfirmationCleanup} from '../../apps/telegram-bot/src/bot-confirmation-cleanup.mjs';
import {createTelegramDelivery} from '../../apps/telegram-bot/src/telegram-delivery.mjs';
const tg=4000000001,other=tg+1,person='10000000-2000-4000-8000-000000000001',otherPerson='10000000-2000-4000-8000-000000000002';
const bot='123456:fixture_only_not_a_real_bot_token',mini='https://mini.example.com',issuer='https://clerk.example.com';
const enabled={UA_TELEGRAM_REGISTER_ENABLED:'true',UA_TELEGRAM_RENEW_ENABLED:'true',UA_TELEGRAM_RECOVERY_ENABLED:'false',UA_TELEGRAM_BOT_CONFIRM_ENABLED:'true'};
const mk=(id=tg,at=clock,start,query=crypto.randomUUID())=>{
  const p=new URLSearchParams({user:JSON.stringify({id,first_name:'Fixture'}),auth_date:String(Math.floor(at/1000)),query_id:query});
  if(start)p.set('start_param',start);
  const canonical=[...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const key=createHmac('sha256','WebAppData').update(bot).digest();
  p.set('hash',createHmac('sha256',key).update(canonical).digest('hex'));return p.toString();
};
function world(){
  const w={now:clock,events:[],messages:[],tickets:[],channel:false,deliver:true,enabled:true,staff:null,external:'tg:'+tg,userId:'user_Same',personId:person,claimBarrier:null};
  const consumed=new Set();
  const rows={async renewTarget(id,digest,opts={}){
    w.events.push(['rows',opts]);if(id!==tg&&id!==other)return {kind:'none'};
    if(!w.enabled)return {kind:'disabled'};
    const userId=id===tg?w.userId:'user_Other',personId=id===tg?w.personId:otherPerson;
    if(opts.studentOnly&&w.staff)return {kind:'no_identity'};
    if(opts.expectedUserId&&opts.expectedUserId!==userId||opts.expectedPersonId&&opts.expectedPersonId!==personId)return {kind:'no_identity'};
    if(!opts.readOnly){if(consumed.has(digest))return {kind:'replayed'};consumed.add(digest);}
    return {kind:'clerk',userId,staff:w.staff,personId};
  }};
  const clerk={async getUser(id){w.events.push(['provider',id]);return {active:true,hasUsername:true,externalId:id==='user_Other'?'tg:'+other:w.external};},
    async createSignInToken(id,seconds){w.tickets.push([id,seconds]);return 'test-ticket-for-'+id;},async createUser(){throw Error('must not create');},async setUsername(){throw Error('must not change');}};
  const transport=async request=>{
    assert.equal(new URL(request.url).origin,'https://api.telegram.org');assert.equal(request.method,'POST');
    const body=await request.json();w.messages.push(body);
    return w.deliver?Response.json({ok:true,result:{chat:{id:body.chat_id,type:'private'},message_id:1}}):Response.json({ok:false,error_code:403},{status:403});
  };
  const data=new Map(),engines=new Map();
  const binding={async sendBotConfirmation(input){let engine=engines.get(input.telegram_user_id);if(!engine){const storage={get:async k=>structuredClone(data.get(input.telegram_user_id+':'+k)),put:async(k,v)=>data.set(input.telegram_user_id+':'+k,structuredClone(v)),transaction:async fn=>fn(storage),setAlarm:async()=>{},deleteAlarm:async()=>{}};engine=new BotConfirmationCleanup(storage,createTelegramDelivery(bot,(url,init)=>transport(new Request(url,init))),()=>w.now);engines.set(input.telegram_user_id,engine);}return engine.send(input);}};
  const api=createTelegramRegisterApi({allowedOrigins:[mini],getBindings:()=>{w.events.push(['bindings']);return {settings:{issuer},botToken:bot,secretKey:'fixture',sessionPolicy:testPolicy,postgres:{}};},now:()=>w.now,
    loadClient:async()=>class{},makePostgres:()=>({pool:{},close:async()=>{}}),makeRows:()=>rows,makeClerk:()=>clerk,transport,allow:()=>true,checkConfirmationChannel:async()=>w.channel});
  const call=async (action,raw,env=enabled,origin=mini)=>{const r=await api.fetch(new Request('https://api.example.com/api/v1/auth/telegram/bot-confirm/'+action,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({init_data:raw})}),{...env,TELEGRAM_MENU_SYNC:binding});return {status:r.status,body:await r.json()};};
  w.call=call;w.token=()=>new URL(w.messages.at(-1).reply_markup.inline_keyboard[0][0].url).searchParams.get('startapp');return w;
}
test('disabled flag, renew flag and wrong origin never touch private bindings',async()=>{
  const w=world();for(const env of [{},{...enabled,UA_TELEGRAM_BOT_CONFIRM_ENABLED:'false'},{...enabled,UA_TELEGRAM_RENEW_ENABLED:'false'}])assert.equal((await w.call('request',mk(),env)).status,404);
  assert.equal((await w.call('request',mk(),enabled,'https://other.example')).status,403);assert.equal(w.events.length,0);
});
test('a signed request sends a private one-use button, no token in response; replay cannot resend',async()=>{
  const w=world(),raw=mk();const start=await w.call('request',raw);assert.deepEqual(start,{status:200,body:{status:'sent'}});
  assert.equal(w.messages.length,1);assert.equal(w.messages[0].chat_id,tg);assert.equal(w.messages[0].reply_markup.inline_keyboard[0][0].text,'Tasdiqlash');
  assert.equal(w.messages[0].protect_content,true);assert.match(w.token(),/^uac1_/);assert.equal(w.tickets.length,0);
  const replay=await w.call('request',raw);assert.equal(replay.body.error.code,'BOT_CONFIRM_USED');assert.equal(w.messages.length,1);
});
test('valid deep link gets exactly one ticket, fresh raw cannot replay the same challenge',async()=>{
  const w=world();await w.call('request',mk());const token=w.token();
  const results=await Promise.all([w.call('redeem',mk(tg,w.now,token)),w.call('redeem',mk(tg,w.now,token))]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.deepEqual(w.tickets,[['user_Same',180]]);
  assert.equal((await w.call('redeem',mk(tg,w.now,token))).body.error.code,'BOT_CONFIRM_USED');
});
test('other signed Telegram, unsigned change, forged signature and expiry get no ticket',async()=>{
  const w=world();await w.call('request',mk());const token=w.token();
  assert.equal((await w.call('redeem',mk(other,w.now,token))).body.error.code,'BOT_CONFIRM_INVALID');
  const invalid=new URLSearchParams(mk(tg,w.now));invalid.set('start_param',token);assert.equal((await w.call('redeem',invalid.toString())).status,401);
  assert.equal((await w.call('redeem',mk(tg,w.now,token.slice(0,-1)+(token.endsWith('a')?'b':'a')))).status,401);
  w.now+=180001;assert.equal((await w.call('redeem',mk(tg,w.now,token))).body.error.code,'BOT_CONFIRM_EXPIRED');assert.equal(w.tickets.length,0);
});
test('legacy account, staff and disabled account cannot receive a confirmation message',async()=>{
  for(const setup of [w=>w.external=null,w=>w.staff='teacher',w=>w.staff='owner',w=>w.enabled=false]){
    const w=world();setup(w);assert.equal((await w.call('request',mk())).status,403);assert.equal(w.messages.length,0);assert.equal(w.tickets.length,0);
  }
});
test('mapping change and role change after sending invalidate redemption',async()=>{
  for(const setup of [w=>w.userId='user_Rebound',w=>w.personId=otherPerson,w=>w.staff='admin',w=>w.enabled=false]){
    const w=world();await w.call('request',mk());setup(w);assert.notEqual((await w.call('redeem',mk(tg,w.now,w.token()))).status,200);assert.equal(w.tickets.length,0);
  }
});
test('mandatory channel blocks before consumption; fresh membership can retry the still-valid challenge',async()=>{
  const w=world();await w.call('request',mk());const token=w.token();w.channel=true;
  assert.equal((await w.call('redeem',mk(tg,w.now,token))).body.error.code,'CHANNEL_MEMBERSHIP_REQUIRED');assert.equal(w.tickets.length,0);
  w.channel=false;assert.equal((await w.call('redeem',mk(tg,w.now,token))).status,200);
});
test('delivery failure never claims success and same launch cannot resend',async()=>{
  const w=world();w.deliver=false;const raw=mk();assert.equal((await w.call('request',raw)).status,503);
  assert.equal((await w.call('request',raw)).status,409);assert.equal(w.messages.length,1);assert.equal(w.tickets.length,0);
});
