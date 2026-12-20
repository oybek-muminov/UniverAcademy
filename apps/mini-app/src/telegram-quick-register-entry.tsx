import {AccountDeletionHost} from './account-deletion-candidate/host.tsx';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useClerk,useSession} from '@clerk/react';
import type {CommonEntryConfig} from './common-production-runtime.ts';
import {createProductionOwnerConnection} from './production-connection.ts';
import {readTelegramBridge} from './telegram-bootstrap.ts';
import {createQuickRegisterRuntime} from './telegram-quick-register-runtime.ts';
import {createTelegramRegisterClient,readTelegramNamePrefill} from './telegram-register-client.ts';
import {StudentApp} from './student-app.tsx';
import {ChannelRequiredCard} from './channel-required.tsx';
import {TelegramRecoveryCard} from './telegram-recovery-card.tsx';
import {TelegramFeedbackReport} from './telegram-feedback-report.tsx';
import {StaffBrowserEntry} from './staff-browser-entry.tsx';
import {openTelegramRecovery, telegramRecoveryUrl, TELEGRAM_RECOVERY_APP_URL} from './telegram-link-flow.ts';

type Clerk=ReturnType<typeof useClerk>;
/** One-time ticket sign-in, invisible to the student. Any previous Clerk
 * session in this Telegram window is signed out first so the ticket account
 * is the only active one. Returns a fresh (uncached) Clerk token. */
const coded=(code:string)=>Object.assign(Error(code),{code});
/** Clerk's own answer becomes a short code (e.g. CLERK_FORM_IDENTIFIER_NOT_FOUND);
 * its "network_error" stays a connection problem. */
function clerkFailure(error:unknown,step:string):Error{
  const e=error as {code?:unknown;errors?:{code?:unknown}[]}|null;
  if(e&&e.code==='network_error')return coded('network_error');
  const code=Array.isArray(e?.errors)&&typeof e.errors[0]?.code==='string'?e.errors[0].code:'';
  return coded('CLERK_'+step+(code?'_'+code:''));
}
// signIn.create({strategy:'ticket'}) + setActive, deliberately not the ticket() shortcut
// (clerk/javascript#8219). Each step reports its own code on failure.
// The no-op callback matters: a plain signOut() navigates to the configured
// after-sign-out URL, reloading this page with the same initData — which then
// dies on INIT_DATA_REPLAY at renewal. The callback form signs out in place.
async function ticketSessionProof(clerk:Clerk,ticket:string):Promise<{token:string;identity:{userId:string;sessionId:string}}>{
  try{if(clerk.session)await clerk.signOut(()=>{});}catch(error){throw clerkFailure(error,'SIGN_OUT');}
  const signIn=clerk.client?.signIn;
  if(!signIn)throw coded('CLERK_NOT_READY');
  let attempt;try{attempt=await signIn.create({strategy:'ticket',ticket});}catch(error){throw clerkFailure(error,'TICKET');}
  if(attempt.status!=='complete'||!attempt.createdSessionId)throw coded('CLERK_TICKET_'+String(attempt.status??'INCOMPLETE'));
  try{await clerk.setActive({session:attempt.createdSessionId});}catch(error){throw clerkFailure(error,'SET_ACTIVE');}
  const session=clerk.session;
  if(!session||session.id!==attempt.createdSessionId||session.status!=='active'||session.currentTask)throw coded('CLERK_SESSION_NOT_ACTIVE');
  const identity={userId:session.user.id,sessionId:session.id};
  let token;try{token=await session.getToken({skipCache:true});}catch(error){throw clerkFailure(error,'TOKEN');}
  if(!token)throw coded('CLERK_NO_TOKEN');
  const current=clerk.session;
  if(current?.id!==identity.sessionId||current.user.id!==identity.userId||current.status!=='active'||current.currentTask)throw coded('RECOVERY_ACCOUNT_CHANGED');
  return {token,identity};
}
export async function signInWithTicket(clerk:Clerk,ticket:string):Promise<string>{return (await ticketSessionProof(clerk,ticket)).token;}
const ErrorCode=({code}:{code:string})=>code?<p className="error-code">Xato kodi: {code}</p>:null;

export function QuickTelegramEntry({config,scope,recoveryReturn=false}:{config:CommonEntryConfig;scope:unknown;recoveryReturn?:boolean}){
  const clerk=useClerk(),{session}=useSession();
  const latest=useRef({clerk,scope});latest.current={clerk,scope};
  // The cabinet return (resume) needs no Clerk, so this entry renders before Clerk loads.
  // Every step that does use Clerk waits here first; a failed Clerk load fails only those steps.
  const [clerkReady]=useState(()=>{const ready={} as {promise:Promise<void>;resolve():void;reject(error:unknown):void};
    ready.promise=new Promise<void>((resolve,reject)=>{ready.resolve=resolve;ready.reject=reject;});ready.promise.catch(()=>{});return ready;});
  useEffect(()=>{if(clerk.loaded)clerkReady.resolve();else if(clerk.status==='error')clerkReady.reject(coded('CLERK_NOT_READY'));},[clerk.loaded,clerk.status,clerkReady]);
  const afterClerk=<T,>(work:()=>Promise<T>)=>clerkReady.promise.then(work);
  const [prefill]=useState(()=>readTelegramNamePrefill(scope));
  const [firstName,setFirstName]=useState(prefill.firstName),[lastName,setLastName]=useState(prefill.lastName);
  const [runtime]=useState(()=>{
    const client=createTelegramRegisterClient({baseUrl:config.apiBaseUrl,transport:request=>fetch(request)});
    return createQuickRegisterRuntime({
      readLaunch:()=>{if(!config.telegramEnabled)throw Error('Telegram disabled');return readTelegramBridge(latest.current.scope)?.initData??'';},
      recoveryReturn,
      identity:()=>{const s=latest.current.clerk.session;return s?.status==='active'&&!s.currentTask?{userId:s.user.id,sessionId:s.id}:null;},
      register:input=>client.register(input),
      // Renewal is always followed by Clerk steps (ticket sign-in, or the replay check's identity()).
      ...(config.telegramSilentRenew?{renew:(input:{init_data:string})=>afterClerk(()=>client.renew(input))}:{}),
      ...(config.telegramBotConfirm?{botConfirmation:{request:input=>client.requestBotConfirmation(input),redeem:input=>client.redeemBotConfirmation(input),signIn:ticket=>afterClerk(()=>ticketSessionProof(latest.current.clerk,ticket))}}:{}),
      signInWithTicket:ticket=>afterClerk(()=>signInWithTicket(latest.current.clerk,ticket)),
      signOutClerk:()=>afterClerk(async()=>{const c=latest.current.clerk;if(c.session)await c.signOut(()=>{});}),
      closeTelegram:()=>{const bridge=readTelegramBridge(latest.current.scope);if(typeof bridge?.close==='function'){bridge.close();return true;}return false;},
      freshToken:async()=>{try{await clerkReady.promise;const s=latest.current.clerk.session;return s?.status==='active'&&!s.currentTask?await s.getToken({skipCache:true}):null;}catch{return null;}},
      connect:(loginMethod,loginSignal,atomicInitData)=>createProductionOwnerConnection({mode:'production',baseUrl:config.apiBaseUrl,contractSha256:config.contractSha256},fetch,{loginMethod,loginSignal,atomicInitData,stagingPilotEnabled:config.stagingPilotEnabled}),
    });
  });
  const state=useSyncExternalStore(runtime.subscribe,runtime.snapshot);
  useEffect(()=>{void runtime.resume();return()=>runtime.dispose();},[runtime]);
  const matchesRecovery=runtime.matchesRecoveryIdentity();
  useEffect(()=>{if(!matchesRecovery)runtime.reset();},[matchesRecovery,runtime,session?.id]);
  useEffect(()=>{
    if(state.phase!=='ready'||!config.telegramInAppRecovery)return;
    const recheck=()=>{if(!runtime.matchesRecoveryIdentity())runtime.reset();};
    const visible=()=>{if(document.visibilityState==='visible')recheck();};
    const bridge=readTelegramBridge(latest.current.scope);
    document.addEventListener('visibilitychange',visible);bridge?.onEvent?.('activated',recheck);
    return()=>{document.removeEventListener('visibilitychange',visible);bridge?.offEvent?.('activated',recheck);};
  },[state.phase,config.telegramInAppRecovery,runtime]);
  if(!matchesRecovery)return <main className="shell"><section className="card"><h1>Hisob o‘zgardi</h1><p>Kabinetni Telegram botidan qayta oching.</p></section></main>;
  if(state.phase==='ready'&&state.flow)return <AccountDeletionHost binding={runtime.deletionBinding()} enabled={config.deletionEnabled} cabinetDisplayId={state.flow.snapshot().student?.displayId}>{actions=><StudentApp {...actions} stagingPilot={config.stagingPilotEnabled} studentFlow={state.flow!} mode="telegram" onEnter={async()=>runtime.reset()} onLogout={()=>runtime.logout()}/>}</AccountDeletionHost>;
  if(state.phase==='channel_required')return <main className="shell"><ChannelRequiredCard/></main>;
  if(state.phase==='confirm'||state.phase==='confirming'||state.phase==='confirmation_sent')return <main className="shell"><section className="card"><h1>Kabinetni tasdiqlash</h1><p role="status">{state.notice||'Tasdiqlash xabari tayyorlanmoqda.'}</p>{state.phase==='confirm'&&<button className="primary" type="button" onClick={()=>void runtime.requestBotConfirmation()}>Telegram orqali tasdiqlash</button>}{state.phase==='confirmation_sent'&&<button className="primary" type="button" onClick={()=>readTelegramBridge(scope)?.close?.()}>Botga qaytish</button>}</section></main>;
  if(state.phase==='staff'&&state.cabinet)return <StaffBrowserEntry role={state.cabinet} ticket={state.staffTicket}/>;
  if(state.phase==='name'||state.phase==='registering'){
    // Telegram Web runs the app inside a browser frame where the sign-in cookie is refused,
    // so registration cannot finish there; say so before the name is typed.
    const platform=readTelegramBridge(scope)?.platform;
    if(platform==='weba'||platform==='webk'||platform==='web')return <main className="shell"><section className="card"><p className="eyebrow">UniverAcademy</p>
      <h1>Telegram ilovasidan oching</h1>
      <p>Ro‘yxatdan o‘tish brauzerdagi Telegram Web’da ishlamaydi. Botni telefoningizdagi yoki kompyuterdagi Telegram ilovasida oching.</p>
    </section></main>;
    const busy=state.phase==='registering';
    return <main className="shell"><form className="card" onSubmit={event=>{event.preventDefault();void runtime.submit({firstName,lastName});}}>
      <p className="eyebrow">UniverAcademy</p>
      <h1>Ism va familiyangiz</h1>
      <p>Kabinetingizni ochish uchun ismingizni tekshiring va «Davom etish»ni bosing.</p>
      <label htmlFor="quick-first-name">Ism</label>
      <input id="quick-first-name" value={firstName} onChange={e=>setFirstName(e.target.value)} required maxLength={64} autoComplete="given-name" placeholder="Masalan, Aziz" disabled={busy}/>
      <label htmlFor="quick-last-name">Familiya</label>
      <input id="quick-last-name" value={lastName} onChange={e=>setLastName(e.target.value)} required maxLength={64} autoComplete="family-name" placeholder="Masalan, Karimov" disabled={busy}/>
      {state.notice&&<p className="notice" role="alert">{state.notice}</p>}
      <button className="primary" type="submit" disabled={busy||!firstName.trim()||!lastName.trim()}>
        {busy?'Kabinet tayyorlanmoqda…':state.notice?'Qayta urinish':'Davom etish'}
      </button>
      {busy&&<p role="status">Kabinet tayyorlanmoqda…</p>}
      {!busy&&<ErrorCode code={state.errorCode}/>}
    </form></main>;
  }
  if(config.telegramInAppRecovery&&(state.phase==='recovering'||(state.phase==='blocked'&&state.errorCode==='CLERK_SESSION_REVOKED')))
    return !clerk.loaded?<main className="shell"><section className="card"><h1>O‘quvchi kabineti</h1><p role="status">{clerk.status==='error'?'Kirish xizmati javob bermadi. Keyinroq qayta urinib ko‘ring.':'Kirish oynasi tayyorlanmoqda…'}</p></section>{clerk.status==='error'&&<TelegramFeedbackReport config={config} scope={scope} code="CLERK_NOT_READY"/>}</main>:<TelegramRecoveryCard config={config} scope={scope} runtime={runtime} busy={state.phase==='recovering'} notice={state.notice}/>;
  if(recoveryReturn&&state.phase==='blocked'&&['INIT_DATA_EXPIRED','INIT_DATA_INVALID','INIT_DATA_REPLAY'].includes(state.errorCode))
    return <main className="shell"><section className="card"><h1>Kabinetga qaytish</h1><p>Telegram tasdig‘ini yangilash kerak.</p><a className="primary" href={TELEGRAM_RECOVERY_APP_URL}>Kabinetga qaytish</a></section></main>;
  const recovery = state.phase === 'blocked' && state.errorCode === 'CLERK_SESSION_REVOKED' && config.telegramBrowserLink
    ? telegramRecoveryUrl(config.telegramBrowserLink) : null;
  return <main className="shell"><section className="card"><p className="eyebrow">UniverAcademy</p><h1>O‘quvchi kabineti</h1>
    <p role={state.phase==='blocked'?'alert':'status'}>{recovery ? 'Eski kabinetingizga kirish uchun avvalgi hisobingizni qayta tasdiqlang.' : state.phase==='blocked'?state.notice:'Kabinet ochilmoqda…'}</p>
    {recovery && <a className="primary" href={recovery} target="_blank" rel="noopener noreferrer" onClick={event => {
      if (openTelegramRecovery(scope,recovery)) event.preventDefault();
    }}>Mavjud hisobimga kirish</a>}
    {state.phase==='blocked'&&<ErrorCode code={state.errorCode}/>}
  </section>{state.phase==='blocked'&&<TelegramFeedbackReport config={config} scope={scope} code={state.errorCode}/>}</main>;
}
