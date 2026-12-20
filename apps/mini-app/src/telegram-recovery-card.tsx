import {useEffect,useRef,useState} from 'react';
import {useClerk,useSession,useSignIn,useSignUp,useReverification} from '@clerk/react';
import {reverificationError} from '@clerk/shared/authorization-errors';
import {openTelegramRecovery,telegramRecoveryUrl} from './telegram-link-flow.ts';
import {SignInCard} from './sign-in-card.tsx';
import {readTelegramBridge} from './telegram-bootstrap.ts';
import {createClerkSdkAdapter} from './clerk-sdk-adapter.ts';
import type {CommonEntryConfig} from './common-production-runtime.ts';
import type {createQuickRegisterRuntime} from './telegram-quick-register-runtime.ts';

const policy={level:'first_factor',afterMinutes:4} as const;
import {TelegramFeedbackReport} from './telegram-feedback-report.tsx';
export function TelegramRecoveryCard({config,scope,runtime,busy,notice}:{config:CommonEntryConfig;scope:unknown;runtime:ReturnType<typeof createQuickRegisterRuntime>;busy:boolean;notice:string}){
  const clerk=useClerk(),{session}=useSession(),{signIn}=useSignIn(),{signUp}=useSignUp();
  const latest=useRef({clerk,signIn,signUp});latest.current={clerk,signIn,signUp};
  const [provider]=useState(()=>createClerkSdkAdapter({
    get signIn(){const value=latest.current.signIn;if(!value)throw Error('CLERK_NOT_READY');return value;},
    get signUp(){const value=latest.current.signUp;if(!value)throw Error('CLERK_NOT_READY');return value;},
    session:()=>latest.current.clerk.session??null,signOut:sessionId=>latest.current.clerk.signOut({sessionId}),
    openPopup:()=>null,callbackUrl:config.callbackUrl,
  },{existingOnly:true}));
  useEffect(()=>()=>provider.cancel?.(),[provider]);
  const [useEmailFallback,setUseEmailFallback]=useState(false);
  const [email,setEmail]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState('');
  const [working,setWorking]=useState(false),[error,setError]=useState('');
  const inFlight=useRef(false);
  const authorize=useReverification(async(expected:{userId:string;sessionId:string})=>{
    const current=latest.current.clerk.session;
    const same=()=>latest.current.clerk.session===current&&current?.status==='active'&&!current.currentTask&&current.id===expected.sessionId&&current.user.id===expected.userId;
    if(!current||!same())return null;
    if(!current.checkAuthorization({reverification:policy}))return reverificationError(policy);
    const token=await current.getToken({skipCache:true});
    return same()&&token?{token}:null;
  });
  const active=session?.status==='active'&&!session.currentTask?session:null;
  const locked=busy||working;
  const platform=readTelegramBridge(scope)?.platform;
  const mobileGoogle=config.telegramMobileRecoveryGoogle&&(platform==='android'||platform==='android_x'||platform==='ios');
  const browserRoute=config.telegramBrowserLink?telegramRecoveryUrl(config.telegramBrowserLink):null;
  const act=async(action:()=>Promise<void>)=>{
    if(inFlight.current||busy)return;
    inFlight.current=true;setWorking(true);setError('');
    try{await action();}catch(value){
      const reason=value&&typeof value==='object'&&'code' in value?value.code:undefined;
      setError(reason==='INVALID_CODE'?'Kod mos kelmadi. Qayta tekshiring.':reason==='CODE_EXPIRED'?'Kod muddati tugadi. Yangisini so‘rang.':
        'Tasdiqlash yakunlanmadi. Kabinetga bog‘langan emailni tekshiring va qayta urinib ko‘ring.');
    }finally{inFlight.current=false;setWorking(false);}
  };
  return <main className="shell"><section className="card"><p className="eyebrow">UniverAcademy</p><h1>Kabinetga qayta kirish</h1>
    {notice&&notice!=='Kabinetni Telegram botidan /start orqali qayta oching.'&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {active?<><p>Tanlangan hisob: <strong>{active.user.primaryEmailAddress?.emailAddress||active.user.fullName||'Kirish hisobi'}</strong></p>
      <button className="primary" type="button" disabled={locked} onClick={()=>void act(async()=>{
        const expected={userId:active.user.id,sessionId:active.id};
        await runtime.recover(expected,async()=>{const result=await authorize(expected);return result&&'token' in result?result.token:null;});
      })}>Shu hisob bilan davom etish</button>
      <button type="button" disabled={locked} onClick={()=>void act(async()=>{await clerk.signOut({sessionId:active.id});setChallenge('');setCode('');})}>Boshqa hisobni tanlash</button>
    </>:config.telegramClerkRecovery&&!useEmailFallback?<>
      <SignInCard inTelegram={true} existingOnly recoveryGoogle={mobileGoogle} callbackUrl={config.callbackUrl+'?mini-recovery=1'}/>
      <button className="text-button" type="button" disabled={locked} onClick={()=>setUseEmailFallback(true)}>Email kodi bilan boshqa usulda kirish</button>
    </>:<form onSubmit={event=>{event.preventDefault();void act(async()=>{
      if(challenge){await provider.verifyCode(challenge,code.trim());setCode('');setChallenge('');}
      else setChallenge((await provider.sendCode(email.trim())).challenge);
    });}}>
      <p>Kabinetga avval bog‘langan email bilan kiring.</p>
      {challenge?<><label htmlFor="recover-code">Emailga kelgan kod</label>
        <input id="recover-code" autoComplete="one-time-code" inputMode="numeric" required maxLength={12} value={code} onChange={event=>setCode(event.target.value)} disabled={locked}/></>
        :<><label htmlFor="recover-email">Email</label>
        <input id="recover-email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event=>setEmail(event.target.value)} disabled={locked}/></>}
      <button className="primary" type="submit" disabled={locked||!signIn}>{challenge?'Kodni tasdiqlash':'Kod yuborish'}</button>
      {challenge&&<button type="button" disabled={locked} onClick={()=>{provider.cancel?.();setChallenge('');setCode('');setError('');}}>Emailni o‘zgartirish yoki yangi kod so‘rash</button>}
    </form>}
    {browserRoute&&!locked&&<a className="text-button" href={browserRoute} target="_blank" rel="noopener noreferrer" onClick={event=>{if(openTelegramRecovery(scope,browserRoute))event.preventDefault();}}>Google bilan brauzerda davom etish</a>}
    {locked&&<p role="status">Tasdiq tekshirilmoqda.</p>}
  </section>{!locked&&<TelegramFeedbackReport config={config} scope={scope} code="CLERK_SESSION_REVOKED"/>}</main>;
}
