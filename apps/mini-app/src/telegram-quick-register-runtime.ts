import {StudentFlow} from './flow.ts';
import {StudentFailure} from './transport.ts';
import {isChannelRequired} from './channel-required.ts';
import {StudentClientProtocolError} from './owner-client/student-client.ts';
import type {createProductionOwnerConnection} from './production-connection.ts';
import type {StaffCabinet,TelegramRegisterResult,TelegramRenewResult} from './telegram-register-client.ts';

type Identity={userId:string;sessionId:string};
const same=(a:Identity|null|undefined,b:Identity)=>a?.userId===b.userId&&a?.sessionId===b.sessionId;
type Connection=ReturnType<typeof createProductionOwnerConnection>;
export type QuickNames={firstName:string;lastName:string};
export type QuickPhase='new'|'resuming'|'name'|'registering'|'recovering'|'confirm'|'confirming'|'confirmation_sent'|'ready'|'blocked'|'channel_required'|'staff';
/** errorCode: short code shown in small grey text under a failure, so the next
 * report says exactly which step failed. Empty when there is nothing to report. */
/** cabinet: set only in the "staff" phase (a teacher/admin/owner opens the browser cabinet). */
type State={phase:QuickPhase;notice:string;errorCode:string;flow:StudentFlow|null;cabinet:StaffCabinet|null;staffTicket:string|null};

const safeCode=(value:unknown)=>typeof value==='string'&&value?value.replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').toUpperCase().slice(0,64):'';
/** Only a request that never got an answer is a connection problem. A server
 * answer (401, 409, 503 ...) or a broken step in the app is not "check the internet". */
export function describeFailure(error:unknown):{code:string;network:boolean}{
  if(error instanceof StudentFailure)
    return{code:safeCode(error.code)||'UNKNOWN',network:error.kind==='offline'||(error.kind==='temporary'&&error.code==='CLIENT_REQUEST_UNCONFIRMED')};
  if(error instanceof StudentClientProtocolError){const code=safeCode(error.message)||'PROTOCOL';return{code,network:code==='CLIENT_REQUEST_UNCONFIRMED'};}
  const tagged=error&&typeof error==='object'?(error as {code?:unknown}).code:undefined;
  if(typeof tagged==='string'&&tagged)return{code:safeCode(tagged)||'UNKNOWN',network:tagged==='network_error'||tagged==='NETWORK_ERROR'};
  if(error instanceof TypeError&&/fetch|network|load failed/i.test(error.message))return{code:'NETWORK_ERROR',network:true};
  return{code:error instanceof Error&&error.message?safeCode(error.message)||'UNKNOWN':'UNKNOWN',network:false};
}

/** New student, Telegram only: name card -> server-made Clerk account ->
 * invisible ticket sign-in -> existing atomic entry. The separate existing-account
 * recovery is reachable only after the server refuses an expired session. */
export function createQuickRegisterRuntime(options:{
  readLaunch():string;
  register(input:{init_data:string;first_name:string;last_name:string}):Promise<TelegramRegisterResult>;
  /** Present only when silent renewal is switched on: an existing student whose
   * app session ended is signed in again once, without any screen. */
  renew?(input:{init_data:string}):Promise<TelegramRenewResult>;
  botConfirmation?:{request(input:{init_data:string}):Promise<void>;redeem(input:{init_data:string}):Promise<{status:'ticket';ticket:string}>;signIn(ticket:string):Promise<{token:string;identity:Identity}>};
  /** Signs in with the one-time ticket and returns a fresh Clerk token. */
  signInWithTicket(ticket:string):Promise<string>;
  /** Clerk sign-out without page navigation (callback form); used by logout. */
  signOutClerk?():Promise<void>;
  /** Closes the Mini App surface; true when a Telegram close was performed. */
  closeTelegram?():boolean;
  /** Fresh token for the already-active Clerk session (replay guard). */
  freshToken?():Promise<string|null>;
  recoveryReturn?: boolean;
  identity?():Identity|null;
  connect(method:'telegram_resume'|'telegram_atomic'|'telegram_recover',signal:AbortSignal,raw:string):Connection;
}){
  let state:State={phase:'new',notice:'',errorCode:'',flow:null,cabinet:null,staffTicket:null},epoch=0,disposed=false,connection:Connection|null=null,abort:AbortController|null=null,raw:string|null=null;
  let recoveryOwner:Identity|null=null;
  // One silent attempt per opened Mini App: a second refusal goes to the normal path, never a loop.
  let renewTried=false;
  const listeners=new Set<()=>void>();
  const set=(next:Partial<State>)=>{if(!disposed){state=Object.freeze({...state,...next});listeners.forEach(f=>f());}};
  const coded=(code:string)=>Object.assign(Error(code),{code});
  const launch=()=>{const value=options.readLaunch();if(!value||(raw!==null&&value!==raw))throw coded('LAUNCH_CHANGED');raw??=value;return value;};
  const check=(n:number)=>{if(disposed||n!==epoch)throw coded('SUPERSEDED');launch();};
  const reopen='Kabinetni Telegram botidan /start orqali qayta oching.';
  async function open(method:'telegram_resume'|'telegram_atomic'|'telegram_recover',proof:string,n:number,names?:QuickNames,owner?:Identity){
    const guard=()=>{check(n);if(owner&&!same(options.identity?.(),owner))throw coded('RECOVERY_ACCOUNT_CHANGED');};guard();
    abort=new AbortController();connection=options.connect(method,abort.signal,launch());
    const target=connection;
    const person=await target.auth.login(proof);
    try{guard();}catch(error){target.auth.clear();throw error;}
    if(!person||target.auth.person()!==person)throw coded('PROFILE_MISMATCH');
    const flow=new StudentFlow(target.port,undefined,undefined,'clerk');flow.viaTelegram=true;await flow.enter();guard();
    const student=flow.snapshot().student;
    const failure=flow.snapshot().failure;
    if(failure)throw failure instanceof StudentFailure?failure:coded('PROFILE_READ_FAILED');
    if(student?.person!==person)throw coded('PROFILE_MISMATCH');
    // Staff on an active session: ask the renewal once for the browser handoff
    // ticket (staff renewals record no replay, so this is safe after resume).
    // Without a ticket the ready screen keeps the bare browser link as before.
    if(student.staffCabinet&&options.renew&&!owner){
      let staffTicket:string|null=null;
      try{
        const renewed=await options.renew({init_data:launch()});check(n);
        if(renewed.status==='staff')staffTicket=renewed.ticket??null;
      }catch{/* fall through to the bare link */}
      if(staffTicket){set({phase:'staff',cabinet:student.staffCabinet,staffTicket,flow:null,notice:'',errorCode:''});return;}
    }
    // The names were just typed on our own card: finish the profile with them
    // instead of asking a second time inside the cabinet.
    if(names&&!student.registrationComplete&&!student.staffCabinet){await flow.register(names.firstName,names.lastName);check(n);}
    recoveryOwner=owner??null;
    set({phase:'ready',flow,notice:'',errorCode:''});
  }
  const clear=(notice=reopen,errorCode='')=>{epoch++;abort?.abort();connection?.auth.clear();connection=null;recoveryOwner=null;set({phase:'blocked',flow:null,notice,errorCode,staffTicket:null});};
  const failureNotice=(error:unknown)=>{
    const {code,network}=describeFailure(error);
    if(code==='INIT_DATA_EXPIRED'||code==='INIT_DATA_REPLAY'||code==='INIT_DATA_INVALID')return 'Vaqt tugadi. '+reopen;
    if(code==='RATE_LIMITED')return 'Juda ko‘p urinish bo‘ldi. 10 daqiqadan keyin qayta urinib ko‘ring.';
    if(code==='VALIDATION_ERROR')return 'Ism va familiyani faqat harflar bilan yozing.';
    if(code==='IDENTITY_LINK_CONFLICT')return 'Bu Telegram hisobi bilan muammo bor. Ustozingizga murojaat qiling.';
    if(code==='ACCOUNT_DISABLED')return 'Hisobingiz faol emas. Ustozingizga murojaat qiling.';
    if(network)return 'Internet aloqasi uzildi. Internetni tekshirib, qayta urinib ko‘ring.';
    return 'Kabinetni ochishda xatolik yuz berdi. Qayta urinib ko‘ring. Takrorlansa, pastdagi kodni ustozingizga yuboring.';
  };
  /** Server answers meaning "no silent renewal for this account": the existing re-verification path applies. */
  const refused=['RENEW_NOT_ELIGIBLE','CLERK_SESSION_REVOKED','CLERK_IDENTITY_REVOKED','NOT_FOUND'];
  /** The cabinet session exists but a later step (profile read) failed: keep it
   * open and let the cabinet ask, exactly like a fresh registration does. */
  async function keepEstablished(n:number):Promise<boolean>{
    if(!connection?.auth.person())return false;
    const flow=new StudentFlow(connection.port,undefined,undefined,'clerk');flow.viaTelegram=true;
    try{await flow.enter();check(n);if(!flow.snapshot().failure){set({phase:'ready',flow,notice:'',errorCode:''});return true;}}catch{/* fall through */}
    return false;
  }
  /** Session ended for an existing cabinet: ask the server for a one-time ticket for the
   * same account and reopen the cabinet. A refusal by the server ends on exactly the screen
   * the student would have seen without silent renewal (CLERK_SESSION_REVOKED); any other
   * failure keeps its own code and message so the report says which step failed. */
  async function silentRenew(n:number,renew:NonNullable<typeof options.renew>){
    let studentTicket=false;
    try{
      const result=await renew({init_data:launch()});check(n);
      if(result.status==='staff'){set({phase:'staff',cabinet:result.cabinet,staffTicket:result.ticket??null,flow:null,notice:'',errorCode:''});return;}
      studentTicket=true;
      const token=await options.signInWithTicket(result.ticket);check(n);
      await open('telegram_atomic',token,n);
    }catch(error){
      if(disposed||n!==epoch)return;
      const established=!!connection?.auth.person();
      // The atomic entry has already used this launch: never send the student to a recovery that needs it again.
      if(established&&await keepEstablished(n))return;
      if(disposed||n!==epoch)return;
      // The launch was already spent on a renewal (e.g. the page reloaded during
      // sign-in): if Clerk now holds an active session, enter atomically with
      // its fresh token instead of failing on the replay.
      if(describeFailure(error).code==='INIT_DATA_REPLAY'&&options.freshToken&&options.identity?.()){
        try{
          const token=await options.freshToken();check(n);
          if(token){await open('telegram_atomic',token,n);return;}
        }catch{ if(disposed||n!==epoch)return; }
      }
      connection?.auth.clear();connection=null;
      const {code}=describeFailure(error);
      if(!established&&code==='TELEGRAM_LINK_REQUIRED')set({phase:'name',notice:'',errorCode:'',flow:null});
      else if(!established&&options.botConfirmation&&(studentTicket||['INIT_DATA_REPLAY','CLERK_SESSION_REVOKED','SERVICE_UNAVAILABLE','CLIENT_REQUEST_UNCONFIRMED'].includes(code))&&!['INIT_DATA_EXPIRED','INIT_DATA_INVALID','IDENTITY_LINK_CONFLICT','ACCOUNT_DISABLED','RENEW_NOT_ELIGIBLE','CLERK_IDENTITY_REVOKED','RATE_LIMITED','LAUNCH_CHANGED'].includes(code))set({phase:'confirm',flow:null,notice:'Telegram botidagi shaxsiy xabar orqali kabinetingizni tasdiqlang.',errorCode:code});
      else if(!established&&refused.includes(code))clear(reopen,'CLERK_SESSION_REVOKED');
      else clear(failureNotice(error),code);
    }
  }
  const fatal=(error:unknown)=>error instanceof StudentFailure&&['INIT_DATA_EXPIRED','INIT_DATA_REPLAY','INIT_DATA_INVALID','IDENTITY_LINK_CONFLICT','ACCOUNT_DISABLED'].includes(error.code);
  async function resume(){
    if(disposed)return;const n=++epoch;set({phase:'resuming',notice:'',errorCode:''});
    try{
      const current=launch();
      // Client detection is navigation only; server verifies signed start_param.
      if(new URLSearchParams(current).get('start_param')?.startsWith('uac1_')){
        if(!options.botConfirmation){clear(reopen,'BOT_CONFIRM_INVALID');return;}
        try{const result=await options.botConfirmation.redeem({init_data:current});check(n);
          const proof=await options.botConfirmation.signIn(result.ticket);check(n);
          if(!same(options.identity?.(),proof.identity))throw coded('RECOVERY_ACCOUNT_CHANGED');
          await open('telegram_recover',proof.token,n,undefined,proof.identity);
        }catch(error){if(disposed||n!==epoch)return;connection?.auth.clear();connection=null;
          if(isChannelRequired(error))set({phase:'channel_required',notice:'',errorCode:'',flow:null});
          else clear('Tasdiqlash amalga oshmadi. '+reopen,describeFailure(error).code);
        }return;
      }
      await open('telegram_resume',current,n);
    }
    catch(error){
      if(disposed||n!==epoch)return;const established=!!connection?.auth.person();connection?.auth.clear();connection=null;
      if(!established&&isChannelRequired(error))set({phase:'channel_required',notice:'',errorCode:'',flow:null});
      else if(!established&&error instanceof StudentFailure&&error.kind==='conflict'&&error.code==='TELEGRAM_LINK_REQUIRED'){
        if(options.recoveryReturn)clear('Avvalgi kabinet uchun Telegram bog‘lanishi tasdiqlanmadi.','TELEGRAM_LINK_REQUIRED');
        else set({phase:'name',notice:'',errorCode:''});
      }
      else if(!established&&options.renew&&!options.recoveryReturn&&!renewTried&&error instanceof StudentFailure&&error.code==='CLERK_SESSION_REVOKED'){
        renewTried=true;await silentRenew(n,options.renew);
      }
      else clear(reopen,describeFailure(error).code);
    }
  }
  return {
    snapshot:()=>state,subscribe(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn);};},
    resume:async()=>{if(state.phase==='new')await resume();},
    async requestBotConfirmation(){
      if(disposed||state.phase!=='confirm'||!options.botConfirmation)return;
      const n=++epoch;set({phase:'confirming',notice:'',errorCode:''});
      try{await options.botConfirmation.request({init_data:launch()});check(n);set({phase:'confirmation_sent',notice:'Botga xabar yuborildi. Mini App oynasini yoping va botdagi Tasdiqlash tugmasini bosing.',errorCode:''});}
      catch(error){if(disposed||n!==epoch)return;clear('Tasdiqlash yuborilmadi yoki uning natijasi noma’lum. Botdagi xabarni tekshiring; kerak bo‘lsa kabinetni yangidan oching.',describeFailure(error).code);}
    },
    async submit(names:QuickNames){
      if(state.phase!=='name'||disposed)return; // also blocks double taps
      const firstName=names.firstName.trim().replace(/\s+/g,' '),lastName=names.lastName.trim().replace(/\s+/g,' ');
      if(!firstName||!lastName){set({notice:'Ism va familiyani kiriting.',errorCode:''});return;}
      const n=++epoch;set({phase:'registering',notice:'',errorCode:''});
      try{
        const result=await options.register({init_data:launch(),first_name:firstName,last_name:lastName});check(n);
        if(result.status==='already_registered'){epoch++;state={...state,phase:'new'};await resume();return;}
        const token=await options.signInWithTicket(result.ticket);check(n);
        await open('telegram_atomic',token,n,{firstName,lastName});
      }catch(error){
        if(disposed||n!==epoch)return;
        // Cabinet exists; only the profile step failed. Keep it open and let the cabinet ask.
        if(await keepEstablished(n))return;
        if(disposed||n!==epoch)return;
        connection?.auth.clear();connection=null;
        const errorCode=describeFailure(error).code;
        if(fatal(error))clear(failureNotice(error),errorCode);
        else set({phase:'name',notice:failureNotice(error),errorCode,flow:null});
      }
    },
    async recover(expected:Identity,verify:()=>Promise<string|null>){
      if(disposed||state.phase!=='blocked'||state.errorCode!=='CLERK_SESSION_REVOKED'||!same(options.identity?.(),expected))return;
      const n=++epoch;set({phase:'recovering',notice:'',errorCode:''});
      try{
        check(n);const token=await verify();check(n);
        if(!same(options.identity?.(),expected))throw coded('RECOVERY_ACCOUNT_CHANGED');
        if(!token)throw coded('REVERIFICATION_REQUIRED');
        await open('telegram_recover',token,n,undefined,expected);
      }catch(error){
        if(disposed||n!==epoch)return;
        const {code}=describeFailure(error);connection?.auth.clear();connection=null;
        if(['CLIENT_REQUEST_UNCONFIRMED','CLIENT_INVALID_RESPONSE','SERVICE_UNAVAILABLE','LAUNCH_CHANGED'].includes(code)){
          clear('Qayta kirish tasdiqlanmadi. Kabinetni Telegram botidan yangidan oching.',code);return;
        }
        if(fatal(error)&&code!=='IDENTITY_LINK_CONFLICT'){clear(failureNotice(error),code);return;}
        const notice=code==='IDENTITY_LINK_CONFLICT'||code==='TELEGRAM_LINK_REQUIRED'
          ? 'Bu hisob Telegram kabinetingizga bog‘lanmagan. Avval bog‘langan hisobingizni tanlang.'
          : ['RECOVERY_ACCOUNT_CHANGED','REVERIFICATION_REQUIRED'].includes(code)
            ? 'Hisob tasdiqlanmadi. Qaysi hisob bilan kirayotganingizni tekshiring.' : failureNotice(error);
        set({phase:'blocked',notice,errorCode:'CLERK_SESSION_REVOKED',flow:null});
      }
    },
    matchesRecoveryIdentity(){
      if(!recoveryOwner)return true;
      try{launch();return same(options.identity?.(),recoveryOwner);}catch{return false;}
    },
    deletionBinding(){
      const target=connection,personId=target?.auth.person();
      if(!target||!personId||state.phase!=='ready')return null;
      return{personId,port:target.auth.createDeletionPort(personId),isCurrent:()=>connection===target&&target.auth.person()===personId,
        clearMatching:()=>{if(connection===target&&target.auth.person()===personId){target.auth.clearMatching(personId);clear();}}};
    },
    reset(){clear();},
    async logout(){
      const pending=connection?.auth.logout();clear();
      // Server logout first, but never block the rest on it: even offline the
      // Clerk sign-out and the app close must happen.
      if(pending){try{await Promise.race([pending,new Promise(r=>setTimeout(r,5000))]);}catch{/* cannot claim remote acknowledgement */}pending.catch(()=>{});}
      try{await options.signOutClerk?.();}catch{/* still close below */}
      try{options.closeTelegram?.();}catch{/* outside Telegram the reopen message stays */}
    },
    dispose(){clear();disposed=true;listeners.clear();},
  };
}
