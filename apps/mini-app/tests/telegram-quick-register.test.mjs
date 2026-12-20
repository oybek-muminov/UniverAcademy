import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createQuickRegisterRuntime,describeFailure} from '../src/telegram-quick-register-runtime.ts';
import {StudentClientProtocolError} from '../src/owner-client/student-client.ts';
import {createTelegramRegisterClient,readTelegramNamePrefill} from '../src/telegram-register-client.ts';
import {StudentFailure} from '../src/transport.ts';

const profile=(complete,names={})=>({person:'p1',firstName:names.first??'',lastName:names.last??'',displayId:'0000000001',registrationComplete:complete});
function setup({register,ticket=async()=>'jwt',linked=false,entry,readProfile,resumeError,renew,recoveryReturn,serverLogout,clerkSignOut,closeTelegram,freshToken,identity,botConfirmation,raw='signed-launch'}={}){
  const calls=[],registered=[];let person=null,complete=!!resumeError,names={};
  const runtime=createQuickRegisterRuntime({
    readLaunch:()=>raw,
    ...(botConfirmation?{botConfirmation:{...botConfirmation,signIn:botConfirmation.signIn??(async t=>{calls.push('ticket:'+t);return {token:await ticket(t),identity:identity?.()};})}}:{}),
    recoveryReturn,
    register:async input=>{calls.push('register');return register?register(input):{status:'ticket',ticket:'tkt'};},
    ...(renew?{renew:async input=>{calls.push('renew');assert.deepEqual(input,{init_data:raw});return renew(input);}}:{}),
    ...(clerkSignOut?{signOutClerk:clerkSignOut}:{}),
    ...(closeTelegram?{closeTelegram}:{}),
    ...(freshToken?{freshToken}:{}),
    ...(identity?{identity}:{}),
    signInWithTicket:async t=>{calls.push('ticket:'+t);return ticket(t);},
    connect:(method,signal,launch)=>{calls.push(method);assert.equal(launch,raw);return{auth:{person:()=>person,clear(){person=null;},logout:async()=>{calls.push('server-logout');if(serverLogout)await serverLogout();},
      login:async proof=>{
        if(method==='telegram_resume'){if(resumeError)throw resumeError;if(!linked)throw new StudentFailure('conflict','TELEGRAM_LINK_REQUIRED');complete=true;return person='p1';}
        if(entry)await entry(proof);assert.equal(proof,'jwt');linked=true;return person='p1';}},
      port:{profile:async()=>readProfile?readProfile():profile(complete,names),exams:async()=>[],register:async(f,l)=>{registered.push([f,l]);complete=true;names={first:f,last:l};return profile(true,names);}}};},
  });
  return{runtime,calls,registered};
}

test('new student: name card -> register -> ticket -> atomic entry -> cabinet, no second name prompt',async()=>{
  const h=setup();await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'name');
  await h.runtime.submit({firstName:' Aziz ',lastName:'Karimov'});
  assert.deepEqual(h.calls,['telegram_resume','register','ticket:tkt','telegram_atomic']);
  assert.equal(h.runtime.snapshot().phase,'ready');
  assert.deepEqual(h.registered,[['Aziz','Karimov']]);
  assert.equal(h.runtime.snapshot().flow.snapshot().screen,'exams');
});
test('returning student goes straight into the cabinet',async()=>{
  const h=setup({linked:true});await h.runtime.resume();
  assert.equal(h.runtime.snapshot().phase,'ready');assert.deepEqual(h.calls,['telegram_resume']);
});
test('already registered answer switches to the normal resume path',async()=>{
  let linked=false;const h=setup({register:async()=>{return {status:'already_registered'};}});
  await h.runtime.resume();
  // Server says another tab already finished: resume must now succeed.
  h.runtime.snapshot();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.deepEqual(h.calls,['telegram_resume','register','telegram_resume']);void linked;
});
test('double tap sends one registration only',async()=>{
  let release;const gate=new Promise(r=>release=r);
  const h=setup({register:async()=>{await gate;return {status:'ticket',ticket:'tkt'};}});
  await h.runtime.resume();
  const a=h.runtime.submit({firstName:'A',lastName:'B'}),b=h.runtime.submit({firstName:'A',lastName:'B'});
  release();await Promise.all([a,b]);
  assert.equal(h.calls.filter(c=>c==='register').length,1);
});
test('ordinary failure returns to the name card with a retry message, never to Clerk',async()=>{
  let fail=true;const h=setup({register:async()=>{if(fail)throw new StudentFailure('temporary','SERVICE_UNAVAILABLE');return {status:'ticket',ticket:'tkt'};}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().phase,'name');assert.match(h.runtime.snapshot().notice,/Qayta urinib/);
  assert.doesNotMatch(h.runtime.snapshot().notice,/Internet/);assert.equal(h.runtime.snapshot().errorCode,'SERVICE_UNAVAILABLE');
  fail=false;await h.runtime.submit({firstName:'A',lastName:'B'});assert.equal(h.runtime.snapshot().phase,'ready');
});
test('ticket sign-in failure also stays on the name card',async()=>{
  const h=setup({ticket:async()=>{throw Error('clerk down');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().phase,'name');assert.ok(!h.calls.includes('telegram_atomic'));
});
test('expired Telegram data asks to reopen from the bot',async()=>{
  const h=setup({register:async()=>{throw new StudentFailure('auth','INIT_DATA_EXPIRED');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().phase,'blocked');assert.match(h.runtime.snapshot().notice,/\/start/);
});
test('empty names are not sent',async()=>{
  const h=setup();await h.runtime.resume();await h.runtime.submit({firstName:'  ',lastName:'B'});
  assert.ok(!h.calls.includes('register'));assert.equal(h.runtime.snapshot().phase,'name');
});
test('register client: exact request, strict answers, error codes kept',async()=>{
  const seen=[];const reply=(v,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{'content-type':'application/json'}});
  let next=reply({status:'ticket',ticket:'abc'});
  const c=createTelegramRegisterClient({baseUrl:'https://api.example.com/api/v1',transport:async r=>{seen.push({url:r.url,body:await r.json(),auth:r.headers.get('authorization')});return next;}});
  assert.deepEqual(await c.register({init_data:'raw',first_name:'A',last_name:'B'}),{status:'ticket',ticket:'abc'});
  assert.deepEqual(seen[0],{url:'https://api.example.com/api/v1/auth/telegram/register',body:{init_data:'raw',first_name:'A',last_name:'B'},auth:null});
  next=reply({status:'already_registered'});assert.deepEqual(await c.register({init_data:'raw',first_name:'A',last_name:'B'}),{status:'already_registered'});
  next=reply({status:'ticket',ticket:'abc',user_id:'user_1'});await assert.rejects(c.register({init_data:'raw',first_name:'A',last_name:'B'}),e=>e.code==='CLIENT_INVALID_RESPONSE');
  next=reply({error:{code:'RATE_LIMITED'}},429);await assert.rejects(c.register({init_data:'raw',first_name:'A',last_name:'B'}),e=>e.code==='RATE_LIMITED'&&e.kind==='limited');
});
test('prefill uses Telegram names only as editable text, cleaned',()=>{
  assert.deepEqual(readTelegramNamePrefill({Telegram:{WebApp:{initDataUnsafe:{user:{first_name:'Aziz 🚀',last_name:'O‘g‘ilov'}}}}}),{firstName:'Aziz',lastName:'O‘g‘ilov'});
  assert.deepEqual(readTelegramNamePrefill({}),{firstName:'',lastName:''});
});
test('wiring: default off, chosen before other Telegram entries, no Clerk/Google window in quick path',async()=>{
  const wrapper=await readFile(new URL('../src/clerk-prebuilt-entry.tsx',import.meta.url),'utf8');
  assert.match(wrapper,/telegramQuickRegister && props\.config\.telegramEnabled && hasTelegramLaunchContext/);
  assert.ok(wrapper.indexOf('return <QuickTelegramEntry')<wrapper.indexOf('return <AtomicTelegramEntry'));
  const config=await readFile(new URL('../src/common-production-runtime.ts',import.meta.url),'utf8');
  assert.match(config,/telegramQuickRegister: env\.VITE_TELEGRAM_QUICK_REGISTER === 'true'/);
  const entry=await readFile(new URL('../src/telegram-quick-register-entry.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(entry,/SignInCard|SignIn\b|authenticateWithRedirect|oauth_google|openSignIn/);
  assert.match(entry,/strategy:'ticket'/);assert.match(entry,/getToken\(\{skipCache:true\}\)/);
  assert.match(entry,/signIn\.create\(\{strategy:'ticket',ticket\}\)/);assert.doesNotMatch(entry,/signIn\.ticket\(/);
  assert.match(entry,/className="error-code"/);
});
// Live 2026-11-27: entry 200, then the first profile read answered 401
// CLERK_SESSION_REVOKED, and the card said "check the internet".
test('a server refusal after sign-in is not called an internet problem; its code is shown',async()=>{
  const h=setup({readProfile:async()=>{throw new StudentFailure('auth','CLERK_SESSION_REVOKED');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  const s=h.runtime.snapshot();
  assert.equal(s.phase,'name');assert.doesNotMatch(s.notice,/Internet/);assert.equal(s.errorCode,'CLERK_SESSION_REVOKED');
});
test('a request that never got an answer is called a connection problem',async()=>{
  const h=setup({register:async()=>{throw new StudentFailure('temporary','CLIENT_REQUEST_UNCONFIRMED');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.match(h.runtime.snapshot().notice,/Internet aloqasi uzildi/);assert.equal(h.runtime.snapshot().errorCode,'CLIENT_REQUEST_UNCONFIRMED');
});
test('Clerk ticket failure shows Clerk\'s own code',async()=>{
  const h=setup({ticket:async()=>{throw Object.assign(Error('x'),{code:'CLERK_TICKET_form_identifier_not_found'});}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().errorCode,'CLERK_TICKET_FORM_IDENTIFIER_NOT_FOUND');assert.doesNotMatch(h.runtime.snapshot().notice,/Internet/);
});
test('blocked screen (reopen from the bot) also carries the code',async()=>{
  const h=setup({register:async()=>{throw new StudentFailure('conflict','INIT_DATA_REPLAY');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().errorCode,'INIT_DATA_REPLAY');
});
test('describeFailure separates real network loss from everything else',()=>{
  assert.deepEqual(describeFailure(new StudentFailure('offline','OFFLINE')),{code:'OFFLINE',network:true});
  assert.deepEqual(describeFailure(new StudentFailure('temporary','CLIENT_REQUEST_UNCONFIRMED')),{code:'CLIENT_REQUEST_UNCONFIRMED',network:true});
  assert.deepEqual(describeFailure(new StudentFailure('temporary','SERVICE_UNAVAILABLE')),{code:'SERVICE_UNAVAILABLE',network:false});
  assert.deepEqual(describeFailure(new StudentClientProtocolError('CLIENT_REQUEST_UNCONFIRMED')),{code:'CLIENT_REQUEST_UNCONFIRMED',network:true});
  assert.deepEqual(describeFailure(new StudentClientProtocolError('CLIENT_INVALID_RESPONSE')),{code:'CLIENT_INVALID_RESPONSE',network:false});
  assert.deepEqual(describeFailure(Object.assign(Error('n'),{code:'network_error'})),{code:'NETWORK_ERROR',network:true});
  assert.deepEqual(describeFailure(new TypeError('Failed to fetch')),{code:'NETWORK_ERROR',network:true});
  assert.deepEqual(describeFailure(Error('Something odd')),{code:'SOMETHING_ODD',network:false});
  assert.deepEqual(describeFailure(42),{code:'UNKNOWN',network:false});
});

test('recovery mode survives browser redirects without falling into registration', async () => {
  const {rememberTelegramRecovery,forgetTelegramRecovery,telegramRecoveryUrl}=await import('../src/telegram-link-flow.ts');
  const m=new Map(), store={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
  assert.equal(telegramRecoveryUrl({redirectUri:'https://mini.example.org/telegram-link'}),'https://mini.example.org/telegram-link?recover=1');
  assert.equal(rememberTelegramRecovery('',store,100),false);
  assert.equal(rememberTelegramRecovery('?recover=1',store,100),true);
  assert.equal(rememberTelegramRecovery('?code=telegram-return',store,2_000_000),true);
  forgetTelegramRecovery(store);
  assert.equal(rememberTelegramRecovery('',store,2_000_000),false);
});

// Silent renewal (2026-12-09): an existing student whose 24 h app session ended.
const ended=()=>new StudentFailure('auth','CLERK_SESSION_REVOKED');
test('session ended: one silent renewal reopens the same cabinet, no name card, no extra screen',async()=>{
  const h=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'})});
  const phases=[];h.runtime.subscribe(()=>phases.push(h.runtime.snapshot().phase));
  await h.runtime.resume();
  assert.deepEqual(h.calls,['telegram_resume','renew','ticket:tkt2','telegram_atomic']);
  assert.equal(h.runtime.snapshot().phase,'ready');assert.deepEqual(h.registered,[],'profile is not asked again');
  assert.ok(!phases.includes('name')&&!phases.includes('blocked'),phases.join());
});
test('silent renewal switched off: exactly the old re-verification screen',async()=>{
  const h=setup({resumeError:ended()});await h.runtime.resume();
  assert.deepEqual(h.calls,['telegram_resume']);
  assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().errorCode,'CLERK_SESSION_REVOKED');
});
test('staff answer shows the browser cabinet, never signs in inside Telegram',async()=>{
  const h=setup({resumeError:ended(),renew:async()=>({status:'staff',cabinet:'teacher',ticket:'handoff-2'})});await h.runtime.resume();
  assert.deepEqual(h.calls,['telegram_resume','renew']);
  const s=h.runtime.snapshot();assert.equal(s.phase,'staff');assert.equal(s.cabinet,'teacher');assert.equal(s.staffTicket,'handoff-2');assert.equal(s.flow,null);
});
test('active-session staff: renewal ticket goes to the browser handoff, never a student screen',async()=>{
  const h=setup({linked:true,renew:async()=>({status:'staff',cabinet:'teacher',ticket:'handoff-1'}),readProfile:async()=>({...profile(true),staffCabinet:'teacher'})});
  await h.runtime.resume();
  assert.deepEqual(h.calls,['telegram_resume','renew']);
  const s=h.runtime.snapshot();assert.equal(s.phase,'staff');assert.equal(s.cabinet,'teacher');assert.equal(s.staffTicket,'handoff-1');assert.equal(s.flow,null);
});
test('logout: server session, Clerk sign-out and app close run in order even when the server hangs',async()=>{
  const order=[];
  const h=setup({linked:true,serverLogout:async()=>{order.push('server');await new Promise(r=>setTimeout(r,6000));},
    clerkSignOut:async()=>{order.push('clerk');},closeTelegram:()=>{order.push('close');return true;}});
  await h.runtime.resume();
  assert.equal(h.runtime.snapshot().phase,'ready');
  await h.runtime.logout();
  assert.deepEqual(order,['server','clerk','close']);
});
test('logout outside Telegram keeps the reopen message and still signs out of Clerk',async()=>{
  let clerkOut=false;
  const h=setup({linked:true,serverLogout:async()=>{throw Error('offline');},clerkSignOut:async()=>{clerkOut=true;}});
  await h.runtime.resume();
  await h.runtime.logout();
  assert.ok(clerkOut);
  const s=h.runtime.snapshot();assert.equal(s.phase,'blocked');assert.match(s.notice,/\/start/);
});
test('renew replay with an active Clerk session enters atomically instead of failing',async()=>{
  const h=setup({resumeError:ended(),renew:async()=>{throw new StudentFailure('conflict','INIT_DATA_REPLAY');},
    identity:()=>({userId:'u1',sessionId:'s1'}),freshToken:async()=>'jwt'});
  await h.runtime.resume();
  assert.deepEqual(h.calls,['telegram_resume','renew','telegram_atomic']);
  assert.equal(h.runtime.snapshot().phase,'ready');
});
test('ticket sign-in never uses the navigating plain signOut form',async()=>{
  const entry=await readFile(new URL('../src/telegram-quick-register-entry.tsx',import.meta.url),'utf8');
  assert.match(entry,/clerk\.signOut\(\s*\(\)\s*=>\s*\{\s*\}\)/);
  assert.doesNotMatch(entry,/clerk\.signOut\(\s*\)/);
  const teacher=await readFile(new URL('../teacher-entrance/entry.mjs',import.meta.url),'utf8');
  assert.match(teacher,/clerk\.signOut\(\s*\(\)\s*=>\s*\{\s*\}\)/);
  assert.doesNotMatch(teacher,/clerk\.signOut\(\s*\)/);
});
test('a server refusal ends on the old screen; any other failure keeps its own code and message',async()=>{
  for(const [failure,phase,code,notice] of [
    [new StudentFailure('forbidden','RENEW_NOT_ELIGIBLE'),'blocked','CLERK_SESSION_REVOKED',/\/start/],
    [new StudentFailure('auth','CLERK_IDENTITY_REVOKED'),'blocked','CLERK_SESSION_REVOKED',/\/start/],
    [new StudentFailure('auth','CLERK_SESSION_REVOKED'),'blocked','CLERK_SESSION_REVOKED',/\/start/],
    [new StudentFailure('missing','NOT_FOUND'),'blocked','CLERK_SESSION_REVOKED',/\/start/],
    [new StudentFailure('temporary','SERVICE_UNAVAILABLE'),'blocked','SERVICE_UNAVAILABLE',/Qayta urinib/],
    [new StudentFailure('temporary','CLIENT_REQUEST_UNCONFIRMED'),'blocked','CLIENT_REQUEST_UNCONFIRMED',/Internet aloqasi uzildi/],
    [new StudentFailure('limited','RATE_LIMITED'),'blocked','RATE_LIMITED',/10 daqiqadan/],
    [new StudentFailure('protocol','CLIENT_INVALID_RESPONSE'),'blocked','CLIENT_INVALID_RESPONSE',/Qayta urinib/],
    [new StudentFailure('conflict','INIT_DATA_REPLAY'),'blocked','INIT_DATA_REPLAY',/Vaqt tugadi/],
    [new StudentFailure('forbidden','ACCOUNT_DISABLED'),'blocked','ACCOUNT_DISABLED',/Ustozingizga/],
    [new StudentFailure('auth','INIT_DATA_EXPIRED'),'blocked','INIT_DATA_EXPIRED',/Vaqt tugadi/],
    [new StudentFailure('conflict','TELEGRAM_LINK_REQUIRED'),'name','',/^$/],
  ]){
    const h=setup({resumeError:ended(),renew:async()=>{throw failure;}});await h.runtime.resume();
    const s=h.runtime.snapshot();
    assert.equal(s.phase,phase,failure.code);assert.equal(s.errorCode,code,failure.code);assert.match(s.notice,notice,failure.code);
    assert.ok(!h.calls.includes('telegram_atomic'),failure.code);
  }
});
test('a failed ticket sign-in or cabinet entry also falls back, and renewal is tried only once',async()=>{
  const a=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'}),ticket:async()=>{throw Object.assign(Error('x'),{code:'CLERK_TICKET_X'});}});
  await a.runtime.resume();
  assert.deepEqual(a.calls,['telegram_resume','renew','ticket:tkt2']);
  assert.equal(a.runtime.snapshot().phase,'blocked');assert.equal(a.runtime.snapshot().errorCode,'CLERK_TICKET_X','the failing step is named');
  const b=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'}),entry:async()=>{throw ended();}});
  await b.runtime.resume();
  assert.equal(b.calls.filter(c=>c==='renew').length,1);assert.equal(b.runtime.snapshot().errorCode,'CLERK_SESSION_REVOKED');
  const c=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'}),entry:async()=>{throw new StudentFailure('conflict','INIT_DATA_REPLAY');}});
  await c.runtime.resume();
  assert.equal(c.runtime.snapshot().errorCode,'INIT_DATA_REPLAY');assert.match(c.runtime.snapshot().notice,/Vaqt tugadi/);
});
test('renewal is not tried for other resume failures or on the browser recovery return',async()=>{
  for(const resumeError of [new StudentFailure('temporary','SERVICE_UNAVAILABLE'),new StudentFailure('auth','CLERK_IDENTITY_REVOKED'),new StudentFailure('forbidden','ACCOUNT_DISABLED')]){
    const h=setup({resumeError,renew:async()=>{throw Error('must not renew');}});await h.runtime.resume();
    assert.ok(!h.calls.includes('renew'),resumeError.code);assert.equal(h.runtime.snapshot().phase,'blocked');
  }
  const r=setup({resumeError:ended(),recoveryReturn:true,renew:async()=>{throw Error('must not renew');}});await r.runtime.resume();
  assert.ok(!r.calls.includes('renew'));assert.equal(r.runtime.snapshot().errorCode,'CLERK_SESSION_REVOKED');
});
test('renew client: exact request, strict answers, error codes kept',async()=>{
  const seen=[];const reply=(v,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{'content-type':'application/json'}});
  let next=reply({status:'ticket',ticket:'abc'});
  const c=createTelegramRegisterClient({baseUrl:'https://api.example.com/api/v1',transport:async r=>{seen.push({url:r.url,body:await r.json(),auth:r.headers.get('authorization')});return next;}});
  assert.deepEqual(await c.renew({init_data:'raw'}),{status:'ticket',ticket:'abc'});
  assert.deepEqual(seen[0],{url:'https://api.example.com/api/v1/auth/telegram/renew',body:{init_data:'raw'},auth:null});
  for(const cabinet of ['owner','admin','teacher']){next=reply({status:'staff',cabinet});assert.deepEqual(await c.renew({init_data:'raw'}),{status:'staff',cabinet});
    next=reply({status:'staff',cabinet,ticket:'tick-1'});assert.deepEqual(await c.renew({init_data:'raw'}),{status:'staff',cabinet,ticket:'tick-1'});}
  for(const bad of [{status:'staff',cabinet:'student'},{status:'already_registered'},{status:'ticket',ticket:'a b'},{status:'staff',cabinet:'teacher',x:1}]){
    next=reply(bad);await assert.rejects(c.renew({init_data:'raw'}),e=>e.code==='CLIENT_INVALID_RESPONSE',JSON.stringify(bad));
  }
  next=reply({error:{code:'RENEW_NOT_ELIGIBLE'}},403);await assert.rejects(c.renew({init_data:'raw'}),e=>e.code==='RENEW_NOT_ELIGIBLE'&&e.kind==='forbidden');
  next=reply({status:'staff',cabinet:'teacher'});await assert.rejects(c.register({init_data:'raw',first_name:'A',last_name:'B'}),e=>e.code==='CLIENT_INVALID_RESPONSE','register never accepts staff');
});
test('wiring: silent renewal is default off and passed to the runtime only when switched on',async()=>{
  const config=await readFile(new URL('../src/common-production-runtime.ts',import.meta.url),'utf8');
  assert.match(config,/telegramSilentRenew: env\.VITE_TELEGRAM_SILENT_RENEW === 'true'/);
  const entry=await readFile(new URL('../src/telegram-quick-register-entry.tsx',import.meta.url),'utf8');
  assert.match(entry,/\.\.\.\(config\.telegramSilentRenew\?\{renew:/);
  assert.match(entry,/state\.phase==='staff'&&state\.cabinet\)return <StaffBrowserEntry role=\{state\.cabinet\} ticket=\{state\.staffTicket\}\/>/);
});
test('cabinet entry already done but the profile read failed: the cabinet stays open, never the recovery card',async()=>{
  let reads=0;
  const ok=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'}),readProfile:async()=>{if(++reads===1)throw new StudentFailure('temporary','SERVICE_UNAVAILABLE');return profile(true);}});
  await ok.runtime.resume();assert.equal(ok.runtime.snapshot().phase,'ready');assert.equal(reads,2);
  const bad=setup({resumeError:ended(),renew:async()=>({status:'ticket',ticket:'tkt2'}),readProfile:async()=>{throw new StudentFailure('temporary','SERVICE_UNAVAILABLE');}});
  await bad.runtime.resume();
  assert.equal(bad.runtime.snapshot().phase,'blocked');assert.equal(bad.runtime.snapshot().errorCode,'SERVICE_UNAVAILABLE');
});
test('a disabled account during registration is final, not a retry loop on the name card',async()=>{
  const h=setup({register:async()=>{throw new StudentFailure('forbidden','ACCOUNT_DISABLED');}});
  await h.runtime.resume();await h.runtime.submit({firstName:'A',lastName:'B'});
  assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().errorCode,'ACCOUNT_DISABLED');
  assert.match(h.runtime.snapshot().notice,/Ustozingizga/);
});
test('returning student reaches the cabinet without any Clerk step, so the entry need not wait for Clerk',async()=>{
  const never=name=>async()=>assert.fail(name+' must not run on the normal return');
  const h=setup({linked:true,ticket:never('ticket'),renew:never('renew'),clerkSignOut:never('signOut'),freshToken:never('freshToken'),
    identity:()=>assert.fail('identity must not be read on the normal return')});
  await h.runtime.resume();
  assert.equal(h.runtime.snapshot().phase,'ready');assert.deepEqual(h.calls,['telegram_resume']);
});
test('wiring: the Telegram quick entry renders before Clerk loads; every Clerk step waits for it',async()=>{
  const mount=await readFile(new URL('../src/common-production-entry.tsx',import.meta.url),'utf8');
  assert.match(mount,/quickTelegram \? <QuickTelegramEntry config=\{config\} scope=\{options\.scope\} \/> : <>\s*<ClerkLoading>/);
  assert.match(mount,/const quickTelegram = location\.pathname === '\/' && config\.telegramQuickRegister && config\.telegramEnabled && hasTelegramLaunchContext\(options\.scope\);/);
  const entry=await readFile(new URL('../src/telegram-quick-register-entry.tsx',import.meta.url),'utf8');
  assert.match(entry,/renew:\(input:\{init_data:string\}\)=>afterClerk\(\(\)=>client\.renew\(input\)\)/);
  assert.match(entry,/signInWithTicket:ticket=>afterClerk\(/);
  assert.match(entry,/signOutClerk:\(\)=>afterClerk\(/);
  assert.match(entry,/freshToken:async\(\)=>\{try\{await clerkReady\.promise;/);
  assert.match(entry,/return !clerk\.loaded\?.*:<TelegramRecoveryCard/);
});

test('failed eligible silent ticket offers manual bot fallback, only one private request',async()=>{
  let requests=0;
  const h=setup({resumeError:new StudentFailure('auth','CLERK_SESSION_REVOKED'),renew:async()=>({status:'ticket',ticket:'old'}),
    ticket:async()=>{throw Error('CLERK_TICKET_FAILED');},botConfirmation:{request:async input=>{assert.equal(input.init_data,'signed-launch');requests++;},redeem:async()=>{throw Error('never');}}});
  await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'confirm');assert.equal(requests,0);
  await Promise.all([h.runtime.requestBotConfirmation(),h.runtime.requestBotConfirmation()]);assert.equal(requests,1);assert.equal(h.runtime.snapshot().phase,'confirmation_sent');
});
test('non-Telegram-origin and disabled accounts do not offer bot fallback',async()=>{
  for(const code of ['RENEW_NOT_ELIGIBLE','ACCOUNT_DISABLED','CLERK_IDENTITY_REVOKED']){
    const h=setup({resumeError:new StudentFailure('auth','CLERK_SESSION_REVOKED'),renew:async()=>{throw new StudentFailure('forbidden',code);},
      botConfirmation:{request:async()=>{throw Error('never');},redeem:async()=>{throw Error('never');}}});
    await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'blocked');
  }
});
test('confirmation deep-link redeems first then opens ONLY existing recovery route',async()=>{
  const raw='start_param=uac1_fixture';let redeemed=0;
  const h=setup({raw,identity:()=>({userId:'user_Same',sessionId:'sess_Fresh'}),botConfirmation:{request:async()=>{throw Error('never');},redeem:async input=>{assert.equal(input.init_data,raw);redeemed++;return {status:'ticket',ticket:'confirmed'};}}});
  await h.runtime.resume();assert.equal(redeemed,1);assert.deepEqual(h.calls,['ticket:confirmed','telegram_recover']);assert.equal(h.runtime.snapshot().phase,'ready');assert.equal(h.runtime.snapshot().flow.snapshot().student.displayId,'0000000001');assert.deepEqual(h.registered,[]);
});
test('bad confirmation link stops without ordinary resume/register or silent renew',async()=>{
  const h=setup({raw:'start_param=uac1_stale',botConfirmation:{request:async()=>{},redeem:async()=>{throw new StudentFailure('auth','BOT_CONFIRM_EXPIRED');}}});
  await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().errorCode,'BOT_CONFIRM_EXPIRED');assert.deepEqual(h.calls,[]);
});

test('confirmation ticket proof cannot be used after Clerk account switched',async()=>{
  const h=setup({raw:'start_param=uac1_fixture',identity:()=>({userId:'user_Replacement',sessionId:'sess_Replacement'}),
    botConfirmation:{request:async()=>{},redeem:async()=>({status:'ticket',ticket:'t'}),
      signIn:async()=>({token:'jwt',identity:{userId:'user_Original',sessionId:'sess_Original'}})}});
  await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'blocked');assert.equal(h.runtime.snapshot().errorCode,'RECOVERY_ACCOUNT_CHANGED');assert.deepEqual(h.calls,[]);
});
test('temporary silent-renew service refusal offers user-controlled bot request, not automatic sending',async()=>{
  let messages=0;const h=setup({resumeError:new StudentFailure('auth','CLERK_SESSION_REVOKED'),renew:async()=>{throw new StudentFailure('temporary','SERVICE_UNAVAILABLE');},botConfirmation:{request:async()=>{messages++;},redeem:async()=>{throw Error('never');}}});
  await h.runtime.resume();assert.equal(h.runtime.snapshot().phase,'confirm');assert.equal(messages,0);
});
