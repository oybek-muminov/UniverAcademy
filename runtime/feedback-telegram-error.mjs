import {ApiFault,fail} from '../supabase/functions/univeracademy-api/fault.ts';
import {verifyTelegramInitData} from '../supabase/functions/univeracademy-api/telegram.ts';
import {createRegisterLimiter} from '../supabase/functions/univeracademy-api/telegram-register.ts';
import {PostgresTransactions} from '../supabase/functions/univeracademy-api/storage/postgres-transaction.ts';
import {setTrustedPhase,setTrustedTelegram,canonicalPersonId} from '../supabase/functions/univeracademy-api/storage/trusted-server-context.ts';
import {transactionPoolPort} from '../supabase/functions/univeracademy-api/storage/transaction-pool-port.ts';
import {createCloudflarePostgres} from './cloudflare-postgres.mjs';
import {isHyperdriveConnectionString} from './hyperdrive-connection-string.mjs';
import {cabinetPool} from './cloudflare-cabinet.mjs';
import {feedbackText,runFeedback} from './feedback.mjs';
export const FEEDBACK_ERROR_PATH='/api/v1/feedback/telegram-error';
const codes=new Set(['CLERK_NOT_READY','CLERK_SESSION_REVOKED','SESSION_REVOKED','APP_SESSION_EXPIRED','SERVICE_UNAVAILABLE','INIT_DATA_EXPIRED','INIT_DATA_INVALID','INIT_DATA_REPLAY','TELEGRAM_LINK_REQUIRED','FRESH_LAUNCH_REQUIRED','NETWORK_ERROR','network_error','OTHER']);
const allow=createRegisterLimiter({limit:12,windowMs:600000,maxKeys:5000});
const verifiedCode=value=>codes.has(value)?value:'OTHER';
async function smallJson(request){
  const reader=request.body?.getReader();if(!reader)fail('FEEDBACK_INVALID',422);
  const chunks=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>24000){await reader.cancel();fail('FEEDBACK_INVALID',422);}chunks.push(value);}}
  finally{reader.releaseLock();}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));}catch{fail('FEEDBACK_INVALID',422);}
}
export function createTelegramFeedbackApi({allowedOrigins,loadClient,now=Date.now,makePostgres=createCloudflarePostgres,limiter=allow}){
  return {async fetch(request,env){
    const origin=request.headers.get('origin'),allowed=origin&&allowedOrigins.includes(origin)&&origin===env.UA_CABINET_STUDENT_ORIGIN;
    const headers={'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','vary':'Origin',...(allowed?{'access-control-allow-origin':origin}:{})};
    const reply=(status,data)=>Response.json(data,{status,headers});
    const reject=(status,code)=>reply(status,{error:{code,message:code}});
    if(env.UA_FEEDBACK_ENABLED!=='true'||env.UA_FEEDBACK_ERROR_ENABLED!=='true'||env.UA_CABINET_RUNTIME!=='worker'||env.UA_CABINET_STAGING_ENABLED!=='true')return reject(404,'NOT_FOUND');
    if(!allowed)return reject(403,'FORBIDDEN');
    const url=new URL(request.url);
    if(url.pathname!==FEEDBACK_ERROR_PATH||url.search||url.hash)return reject(404,'NOT_FOUND');
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...headers,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type','access-control-max-age':'600'}});
    if(request.method!=='POST')return reject(405,'METHOD_NOT_ALLOWED');
    if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||Number(request.headers.get('content-length'))>24000)return reject(422,'FEEDBACK_INVALID');
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15000)]);let resource;
    try{
      const body=await smallJson(new Request(request,{signal}));
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='code,init_data,key,message'
        ||typeof body.init_data!=='string'||body.init_data.length>16384||typeof body.key!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.key)||typeof body.message!=='string'||Array.from(body.message).length>900)fail('FEEDBACK_INVALID',422);
      const {message}=feedbackText({category:'problem',message:body.message});
      const code=verifiedCode(body.code),seconds=Math.floor(now()/1000);
      const proof=await verifyTelegramInitData(body.init_data,env.UA_TELEGRAM_BOT_TOKEN,{notBeforeSeconds:Math.max(0,seconds-900),notAfterSeconds:seconds+60});
      signal.throwIfAborted();
      if(!limiter(proof.telegramUserId))fail('FEEDBACK_LIMIT',429);
      // A signed launch may report a fault but never create or recover a session.
      const issuer=JSON.parse(env.UA_CLERK_PROVIDER_SETTINGS??'{}').issuer,connectionString=env.CABINET_HYPERDRIVE?.connectionString;
      if(typeof issuer!=='string'||new URL(issuer).origin!==issuer||!issuer.startsWith('https://')||!isHyperdriveConnectionString(connectionString))fail('SERVICE_UNAVAILABLE',503);
      const Client=await loadClient();signal.throwIfAborted();
      resource=makePostgres(Client,{connectionString},{signal});
      const pool=transactionPoolPort(cabinetPool(resource.pool));
      const data=await new PostgresTransactions(pool).runPrepared({
        async prepare(client){
          await client.query({text:'SELECT pg_advisory_xact_lock($1::bigint)',values:[(-BigInt(proof.telegramUserId)).toString()]});
          const rows=(await client.query({text:'SELECT person_id::text FROM ua_private.locate_telegram_return($1::bigint,$2::text)',values:[proof.telegramUserId,issuer]})).rows;
          const ids=[...new Set(rows.map(x=>x.person_id))];
          if(rows.length>2||ids.length!==1||!canonicalPersonId(ids[0]))fail('FEEDBACK_LINK_REQUIRED',403);
          return ids;
        },beforeCommit(){signal.throwIfAborted();}
      },async tx=>{
        const personId=tx.personIds[0];
        const rows=(await tx.client.query({text:'SELECT enabled,roles,telegram_id::text,profile FROM ua_private.people WHERE id=$1',values:[personId]})).rows;
        const p=rows[0];
        if(rows.length!==1||p?.telegram_id!==String(proof.telegramUserId)||p.enabled!==true||!Array.isArray(p.roles)||p.roles.length!==1||p.roles[0]!=='student'||p.profile?.registration_complete!==true)
          fail('FEEDBACK_LINK_REQUIRED',403);
        await setTrustedTelegram(tx.client,proof.telegramUserId);
        await setTrustedPhase(tx.client,'domain');
        await tx.client.query({text:'SET LOCAL ROLE ua_cabinet_stage',values:[]});
        return runFeedback(tx,{personId,role:'student'},'submitFeedback',{category:'problem',message:'Kirish xatosi: '+code+'\n'+message},'telegram-error:'+body.key);
      });
      await resource.close();signal.throwIfAborted();return reply(200,{data});
    }catch(e){const known=e instanceof ApiFault;return reject(known?e.status:503,known?e.code:'SERVICE_UNAVAILABLE');}
    finally{try{await resource?.close();}catch{}}
  }};
}
