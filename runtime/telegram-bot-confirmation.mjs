// Bot-confirmation fallback; no live send unless the gated API invokes it with
// HMAC-verified init_data. The challenge never goes to the requesting Mini App.
import {fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {proofHash} from '../supabase/functions/univeracademy-api/student-state.ts';
import {BOT_CONFIRM_PREFIX,botConfirmationExpiry,createBotConfirmationToken,verifyBotConfirmationToken} from '../supabase/functions/univeracademy-api/telegram-bot-confirmation-token.ts';


const invalid=()=>fail('BOT_CONFIRM_INVALID',401);
const unreachable=()=>fail('SERVICE_UNAVAILABLE',503);


export function createBotConfirmation({verifyLaunch,rows,clerk,botToken,issuer,sendConfirmation,allow,checkChannel=async()=>false,signal,now=Date.now}){
  async function verified(raw){
    const l=await verifyLaunch(raw);
    if(!Number.isSafeInteger(l?.telegramUserId)||l.telegramUserId<=0||!/^[a-f0-9]{64}$/.test(l?.replayDigest??''))unreachable();
    return l;
  }
  const binding=(id,t)=>({issuer,telegramId:id,userId:t.userId,personId:t.personId,botToken});
  function target(t){
    if(t.kind==='replayed')fail('BOT_CONFIRM_USED',409);
    if(t.kind==='disabled')fail('ACCOUNT_DISABLED',403);
    if(t.kind!=='clerk'||t.staff!==null||!/^user_[A-Za-z0-9]+$/.test(t.userId)||!/^[0-9a-f-]{36}$/.test(t.personId??''))fail('RENEW_NOT_ELIGIBLE',403);
    return t;
  }
  async function eligible(id,t){
    const u=await clerk.getUser(t.userId);
    if(!u||u.externalId!=='tg:'+id||u.hasUsername!==true)fail('RENEW_NOT_ELIGIBLE',403);
    if(u.active!==true)fail('ACCOUNT_DISABLED',403);
  }
  async function start(raw){
    const l=await verified(raw),id=l.telegramUserId;
    // A return-link cannot be reused to initiate a second message.
    if(new URLSearchParams(raw).get('start_param')?.startsWith(BOT_CONFIRM_PREFIX))invalid();
    if(!await allow(id))fail('RATE_LIMITED',429);
    const digest=await proofHash('bot-confirm-request:'+l.replayDigest);
    const t=target(await rows.renewTarget(id,digest,{studentOnly:true}));
    await eligible(id,t);
    const token=await createBotConfirmationToken(binding(id,t),now());
    // Private Bot Worker owns delivery AND durable expiry cleanup. Do not send
    // directly from the API if that private capability is unavailable.
    if(signal?.aborted)unreachable();
    if(await sendConfirmation({telegram_user_id:id,start_param:token})!=='sent')fail('BOT_CONFIRM_DELIVERY_FAILED',503);
    return {status:'sent'};
  }
  async function redeem(raw){
    const l=await verified(raw),id=l.telegramUserId;
    // Only the field inside the verified raw Telegram launch is authoritative.
    const token=new URLSearchParams(raw).get('start_param')??'';
    const {until}=botConfirmationExpiry(token,now());
    if(!await allow(id))fail('RATE_LIMITED',429);
    const digest=await proofHash('bot-confirm-redeem:'+token);
    const t=target(await rows.renewTarget(id,digest,{studentOnly:true,readOnly:true}));
    await verifyBotConfirmationToken(token,binding(id,t),now());
    await eligible(id,t);
    if(await checkChannel(raw))fail('CHANNEL_MEMBERSHIP_REQUIRED',403);
    if(signal?.aborted)unreachable();
    if(now()>=until)fail('BOT_CONFIRM_EXPIRED',401);
    // Revalidate the exact pair and consume ONE durable replay in the same lock.
    const claimed=target(await rows.renewTarget(id,digest,{studentOnly:true,expectedUserId:t.userId,expectedPersonId:t.personId}));
    if(claimed.userId!==t.userId||claimed.personId!==t.personId)invalid();
    if(now()>=until)fail('BOT_CONFIRM_EXPIRED',401);
    await eligible(id,claimed);
    if(signal?.aborted)unreachable();
    if(now()>=until)fail('BOT_CONFIRM_EXPIRED',401);
    const ticket=await clerk.createSignInToken(claimed.userId,180);
    if(typeof ticket!=='string'||!ticket||ticket.length>4096||/[\s\x00-\x1f\x7f]/.test(ticket))unreachable();
    return {status:'ticket',ticket};
  }
  return Object.freeze({start,redeem});
}
