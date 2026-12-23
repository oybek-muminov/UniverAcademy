import {ApiFault} from '../supabase/functions/univeracademy-api/fault.ts';
const unavailable=()=>new ApiFault('SERVICE_UNAVAILABLE',503);
const userId=v=>typeof v==='string'&&/^user_[A-Za-z0-9]+$/.test(v);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const username=v=>typeof v==='string'&&/^tg[1-9][0-9]{0,15}(?:x[a-z0-9]{4,12})?$/.test(v);
const hasUsername=u=>typeof u.username==='string'&&u.username.length>0;
// Clerk answers a duplicate username with 422 form_identifier_exists on param "username".
const usernameTaken=r=>r.status===422&&object(r.value)&&Array.isArray(r.value.errors)&&
  r.value.errors.some(e=>object(e)&&e.code==='form_identifier_exists'&&object(e.meta)&&e.meta.param_name==='username');

/** Quick-registration Clerk Backend API calls only: find by external_id,
 * create a password-less user with a username, read one user's status, add a missing username, and mint a one-time sign-in token. Uses the
 * API Worker's existing secret key. Never logs or returns bodies, tokens or
 * identities; never follows redirects. Every call shares one deadline. */
export function createClerkRegisterTransport({secretKey,transport,timeoutMs=5000,maxResponseBytes=65536,signal}={}){
  if(typeof secretKey!=='string'||!secretKey||/[\r\n\0]/.test(secretKey)||typeof transport!=='function'||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000||!Number.isSafeInteger(maxResponseBytes)||maxResponseBytes<1||maxResponseBytes>1048576||
    (signal!==undefined&&!(signal instanceof AbortSignal)))throw unavailable();
  async function call(path,method,body){
    const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,timeoutMs);
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    const url='https://api.clerk.com/v1'+path;let reader;
    try{
      const response=await transport(new Request(url,{method,headers:{authorization:'Bearer '+secretKey,accept:'application/json',
        ...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,
        redirect:'manual',credentials:'omit',cache:'no-store',signal:controller.signal}));
      if(!(response instanceof Response)||response.redirected||(response.url&&response.url!==url)){void response?.body?.cancel().catch(()=>{});throw unavailable();}
      if(controller.signal.aborted){void response.body?.cancel().catch(()=>{});throw unavailable();}
      const status=response.status;
      // 422 bodies are read only to tell "username taken" apart from other form errors.
      if(status!==200&&status!==422){void response.body?.cancel().catch(()=>{});return {status,value:null};}
      if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')){
        if(status===422){void response.body?.cancel().catch(()=>{});return {status,value:null};}
        throw unavailable();
      }
      reader=response.body?.getReader();if(!reader)throw unavailable();
      let size=0;const chunks=[];
      for(;;){const part=await reader.read();if(controller.signal.aborted)throw unavailable();if(part.done)break;
        size+=part.value.byteLength;if(size>maxResponseBytes)throw unavailable();chunks.push(part.value);}
      const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
      try{return {status,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))};}catch{throw unavailable();}
    }catch(error){if(error instanceof ApiFault)throw error;throw unavailable();}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(reader){void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}}
  }
  return Object.freeze({
    async findByExternalId(externalId){
      if(!/^tg:[1-9][0-9]{0,15}$/.test(externalId))throw unavailable();
      const r=await call('/users?external_id='+encodeURIComponent(externalId)+'&limit=10','GET');
      if(r.status!==200||!Array.isArray(r.value))throw unavailable();
      // Defense in depth: keep only exact external_id matches.
      return r.value.filter(u=>object(u)&&u.external_id===externalId).map(u=>{if(!userId(u.id))throw unavailable();return Object.freeze({id:u.id,hasUsername:hasUsername(u)});});
    },
    async createUser({externalId,firstName,lastName,username:name}){
      if(!/^tg:[1-9][0-9]{0,15}$/.test(externalId)||!username(name))throw unavailable();
      const r=await call('/users','POST',{external_id:externalId,first_name:firstName,last_name:lastName,username:name,skip_password_requirement:true});
      if(usernameTaken(r))return 'username_taken';
      // Other 422: Clerk rejected the form — most commonly a concurrent request
      // already took this external_id. The caller re-reads; nothing else is assumed.
      if(r.status===422)return 'exists';
      if(r.status!==200||!object(r.value)||!userId(r.value.id)||r.value.external_id!==externalId||r.value.username!==name)throw unavailable();
      return Object.freeze({id:r.value.id,hasUsername:true});
    },
    async getUser(id){
      if(!userId(id))throw unavailable();
      const r=await call('/users/'+id,'GET');
      if(r.status===404)return null;
      if(r.status!==200||!object(r.value)||r.value.id!==id||!['banned','locked'].every(k=>typeof r.value[k]==='boolean'))throw unavailable();
      if(r.value.external_id!==null&&r.value.external_id!==undefined&&typeof r.value.external_id!=='string')throw unavailable();
      // A blocked, locked or deprovisioned account never gets a sign-in ticket.
      return Object.freeze({active:!r.value.banned&&!r.value.locked&&r.value.deprovisioned!==true,hasUsername:hasUsername(r.value),
        externalId:typeof r.value.external_id==='string'?r.value.external_id:null});
    },
    async setUsername(id,name){
      if(!userId(id)||!username(name))throw unavailable();
      const r=await call('/users/'+id,'PATCH',{username:name});
      if(usernameTaken(r))return 'taken';
      if(r.status!==200||!object(r.value)||r.value.id!==id||r.value.username!==name)throw unavailable();
      return 'ok';
    },
    // Unverified address only: Clerk itself mails the code and the user's own session verifies it.
    async createEmailAddress(id,email){
      if(!userId(id)||typeof email!=='string'||!email||email.length>254)throw unavailable();
      const r=await call('/email_addresses','POST',{user_id:id,email_address:email,verified:false,primary:false});
      if(r.status===422&&object(r.value)&&Array.isArray(r.value.errors)&&r.value.errors.some(e=>object(e)&&e.code==='form_identifier_exists'))return 'taken';
      if(r.status!==200||!object(r.value)||typeof r.value.id!=='string'||!/^idn_[A-Za-z0-9]+$/.test(r.value.id))throw unavailable();
      return r.value.id;
    },
    async createSignInToken(id,expiresInSeconds){
      if(!userId(id)||!Number.isSafeInteger(expiresInSeconds)||expiresInSeconds<120||expiresInSeconds>300)throw unavailable();
      const r=await call('/sign_in_tokens','POST',{user_id:id,expires_in_seconds:expiresInSeconds});
      if(r.status!==200||!object(r.value)||r.value.user_id!==id||typeof r.value.token!=='string'||!r.value.token)throw unavailable();
      return r.value.token;
    },
  });
}
