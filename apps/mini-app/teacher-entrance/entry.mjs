// Existing-account entrance for the separate Ustoz origin.
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ClerkProvider, ClerkFailed, ClerkLoaded, ClerkLoading, useClerk, useSession, useSignIn, useReverification } from '@clerk/react';

import { mountTeacherReadOnlyCabinet } from '../../teacher-web/src/read-only-entry.mjs';
import '../../teacher-web/src/style.css';
import { staffDestination, staffOrigin } from './staff-route.mjs';
import { createStaffTransport } from './staff-transport.mjs';
import { mountAuthenticatedWorkspace } from './staff-workspace.mjs';
import { requestTeacherEmailCode } from './email-code.mjs';

const destination = staffDestination(location);
const entranceUrl = staffOrigin + location.pathname;
const unavailable = 'Kirish hozircha mavjud emas.';
const product = destination ? destination.title + 'ga kirish' : 'Kabinetga kirish';
const heading = (body) => h('section', { className: 'status-card' }, h('h1', null, product), body);
const message = (value) => h('p', { role: 'status' }, value);

function matchingPublishingKey(key) {
  if (typeof key !== 'string' || !/^pk_live_[A-Za-z0-9+/]+={0,2}$/.test(key)) return false;
  try { return atob(key.slice('pk_live_'.length)) === 'clerk.univeracademy.uz$'; }
  catch { return false; }
}

function SignedInCabinet({ sessionId, userId }) {
  const clerk = useClerk();
  const host = useRef(null);
  const verifiedCreate=useReverification(async({emailAddress,expectedSession,expectedUser})=>{
    if(clerk.session?.id!==expectedSession||clerk.user?.id!==expectedUser)throw Error("SESSION_CHANGED");
    const user=clerk.user;
    try{return await user.createEmailAddress({emailAddress});}
    catch(error){
      const needs=error?.errors?.some?.(item=>item.code==='session_reverification_required');
      const missing=user.emailAddresses?.every(e=>e.verification?.status!=='verified')&&user.phoneNumbers?.every(p=>p.verification?.status!=='verified')&&user.passwordEnabled===false&&!user.passkeys?.length&&!user.enterpriseAccounts?.length;
      if(needs&&missing)throw Object.assign(Error('EMAIL_REVERIFICATION_REQUIRED'),{code:'EMAIL_REVERIFICATION_REQUIRED'});
      throw error;
    }
  });
  const createRef=useRef(verifiedCreate);createRef.current=verifiedCreate;
  useLayoutEffect(() => {
    function currentSession() {
      const session = clerk.session;
      return session?.id === sessionId && session.user?.id === userId &&
        session.status === 'active' && !session.currentTask ? session : null;
    }
    const identity = {
      current: () => currentSession() ? { userId, generation: sessionId } : null,
      subscribe(notify) {
        let active = Boolean(currentSession());
        return clerk.addListener(() => {
          const next = Boolean(currentSession());
          if (next !== active) { active = next; notify(); }
        });
      },
      async signOut() {
        if (!currentSession()) throw new Error('Session changed');
        await clerk.signOut({ sessionId, redirectUrl: entranceUrl });
      },
    };
    const pendingEmail = { current: null };
    const options = { origin:staffOrigin, identity, getCurrentClerkToken: () => currentSession()?.getToken(), fetch: window.fetch.bind(window),
      // Optional email reminder: Clerk-only operations, no server/DB change.
      // Telegram identity (external_id, username, ticket sign-in) is untouched.
      emailReminder: {
        verifiedEmails: (clerk.user?.emailAddresses ?? []).filter(e => e.verification?.status === 'verified').map(e => e.emailAddress),
        async addEmail(emailAddress) {
          const user=currentSession()?.user;
          if(!user)throw Error('CLERK_NOT_READY');
          const same=()=>currentSession()?.user?.id===userId;
          let created=pendingEmail.current;
          if(created&&created.emailAddress.toLowerCase()!==emailAddress.toLowerCase())throw Error('EMAIL_PENDING');
          try { if(!created)created=await createRef.current({emailAddress,expectedSession:sessionId,expectedUser:userId}).catch(async error=>{
              // A Telegram-only account has no factor Clerk can re-check: the server adds the address, Clerk still mails the code.
              if(error?.code!=='EMAIL_REVERIFICATION_REQUIRED')throw error;
              const port=createStaffTransport({...options,role:'teacher',signal:AbortSignal.timeout(20000),expected:{userId,generation:sessionId},onDenied:()=>{}});
              let added;
              try{added=await port.request('commands/addEmail',{email:emailAddress},crypto.randomUUID());}
              catch(failure){if(failure?.status===409)throw Object.assign(Error('EMAIL_TAKEN'),{code:'EMAIL_TAKEN'});throw failure;}
              const user=currentSession()?.user;if(!user)throw Error('SESSION_CHANGED');
              await user.reload();
              return user.emailAddresses?.find(e=>e.id===added?.id)??null;
            });
            if(!same())throw Error('SESSION_CHANGED');if(!created)throw Object.assign(Error('REVERIFICATION_CANCELLED'),{code:'REVERIFICATION_CANCELLED'}); }
          catch (error) {
            if (error?.errors?.some?.(item => item.code === 'form_identifier_exists'))
              throw Object.assign(Error('EMAIL_TAKEN'), { code: 'EMAIL_TAKEN' });
            throw error;
          }
          if(typeof created?.prepareVerification!=='function')throw Object.assign(Error('EMAIL_REVERIFICATION_REQUIRED'),{code:'EMAIL_REVERIFICATION_REQUIRED'});
          pendingEmail.current = created;
          await created.prepareVerification({ strategy: 'email_code' });
        },
        async verifyEmail(code) {
          if (!pendingEmail.current||!currentSession()) throw new Error('NO_PENDING_EMAIL');
          const result=await pendingEmail.current.attemptVerification({ code });
          if(!currentSession()||result?.verification?.status!=='verified')throw Error('EMAIL_NOT_VERIFIED');
          pendingEmail.current = null;
        },
        async resendEmail() { if (!currentSession()||!pendingEmail.current)throw Error('NO_PENDING_EMAIL');await pendingEmail.current.prepareVerification({strategy:'email_code'}); },
        async cancelEmail() { const pending = pendingEmail.current; pendingEmail.current = null; if (pending&&currentSession()&&pending.verification?.status!=='verified') await pending.destroy(); },
      } };
    if (import.meta.env.VITE_USTOZ_CABINET_WRITE_ENABLED !== 'true') {
      return mountTeacherReadOnlyCabinet(host.current, options);
    }
    return mountAuthenticatedWorkspace(host.current, options);
  }, [clerk, sessionId, userId]);
  return h('div', { ref: host });
}

function EmailCodeEntrance() {
  const { isLoaded, isSignedIn, session } = useSession();
  const { signIn } = useSignIn();
  const running = useRef(false), attemptId = useRef(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const [challenge, setChallenge] = useState(null);
  // One-time ticket handed over in the URL fragment from the Mini App (staff
  // renews never record a replay): sign in with it once, then clear it from the URL.
  const clerk = useClerk();
  const ticketTried = useRef(false);
  const ticket = useRef((() => { try { const fromQuery = new URLSearchParams(location.search).get('ticket'); if (fromQuery) return fromQuery; const m = location.hash.match(/(?:^#|&)ticket=([^&]+)/); return m ? decodeURIComponent(m[1]) : null; } catch { return null; } })()).current;
  const [ticketBusy, setTicketBusy] = useState(Boolean(ticket));
  const signingOut = useRef(false);
  useEffect(() => {
    if (!ticket || ticketTried.current || !isLoaded) return;
    // The ticket is single-use: drop it from the address bar before anything else.
    history.replaceState(null, '', location.pathname);
    const failed = () => { ticketTried.current = true; setNotice('Havola bilan kirish bo‘lmadi. Email bilan kiring.'); setTicketBusy(false); };
    // A ticket names its own account: whoever was signed in on this browser is signed out first.
    // The effect runs again once signed out, with the fresh signIn object.
    if (isSignedIn || clerk.session) {
      if (!signingOut.current) { signingOut.current = true; clerk.signOut(() => {}).catch(failed); }
      return;
    }
    ticketTried.current = true;
    void (async () => {
      try {
        if (typeof signIn?.ticket !== 'function' || typeof signIn.finalize !== 'function') throw new Error('ticket sign-in unavailable');
        // Future API: methods resolve to { error } and the outcome lives on signIn itself.
        const { error } = await signIn.ticket({ ticket });
        if (error || signIn.status !== 'complete') throw new Error('ticket not accepted');
        const done = await signIn.finalize({ navigate: () => {} });
        if (done.error) throw new Error('ticket not finalized');
        setTicketBusy(false);
      } catch { failed(); }
    })();
  }, [ticket, isLoaded, isSignedIn, signIn, clerk]);
  if (!isLoaded || ticketBusy) return heading(message(ticketBusy ? 'Kabinetga kirilmoqda…' : 'Kirish oynasi tayyorlanmoqda…'));
  if (isSignedIn && session?.status === 'active' && !session.currentTask && session.user?.id &&
      (import.meta.env.VITE_USTOZ_CABINET_WRITE_ENABLED === 'true' ||
        destination.role === 'teacher' && import.meta.env.VITE_USTOZ_CABINET_READ_ENABLED === 'true')) {
    return h(SignedInCabinet, { key: session.id + '/' + session.user.id, sessionId: session.id, userId: session.user.id });
  }
  if (isSignedIn) return heading(message(session?.status === 'active' && !session.currentTask
    ? 'Clerk hisobingizga kirdingiz. Kabinetga ruxsatni tekshirish va kabinet ma’lumotlari hozircha ulanmagan.'
    : 'Kirishni yakunlash uchun hisobingizda qo‘shimcha tasdiqlash kerak.'));
  if (!signIn || typeof signIn.emailCode?.sendCode !== 'function' ||
      typeof signIn.emailCode?.verifyCode !== 'function' || typeof signIn.finalize !== 'function')
    return heading(message(unavailable));

  async function finish() {
    if (!attemptId.current || signIn.id !== attemptId.current) throw new Error();
    if (signIn.status === 'complete') {
      const { error } = await signIn.finalize({ navigate: () => {} });
      if (error) setNotice('Kirishni yakunlab bo‘lmadi.');
      return;
    }
    if (challenge === 'primary' && ['needs_client_trust', 'needs_second_factor'].includes(signIn.status) &&
        signIn.supportedSecondFactors?.some(factor => factor.strategy === 'email_code') &&
        typeof signIn.mfa?.sendEmailCode === 'function') {
      const { error } = await signIn.mfa.sendEmailCode();
      if (!error) {
        setChallenge('secondary');
        setNotice('Qo‘shimcha tasdiqlash kodini kiriting.');
        return;
      }
    }
    setNotice('Kirishni yakunlash uchun qo‘shimcha tekshiruv kerak. Bu sahifada ushbu usul mavjud emas.');
  }

  async function submit(event) {
    event.preventDefault();
    if (running.current) return;
    const fields = new FormData(event.currentTarget);
    const email = fields.get('email'), code = fields.get('code');
    const field = event.currentTarget.elements.namedItem(challenge ? 'code' : 'email');
    if (challenge && field instanceof HTMLInputElement) field.value = '';
    fields.delete('email'); fields.delete('code');
    if (challenge ? (typeof code !== 'string' || !code.trim()) :
        (typeof email !== 'string' || !email.trim() || email.trim().length > 254)) return;
    running.current = true;
    setBusy(true);
    setNotice('');
    try {
      if (!challenge) {
        attemptId.current = null;
        attemptId.current = await requestTeacherEmailCode(signIn, email.trim());
        if (field instanceof HTMLInputElement) field.value = '';
        setChallenge('primary');
        setNotice('Agar bu elektron pochta mavjud hisobga bog‘langan bo‘lsa, tasdiqlash kodi yuboriladi.');
        return;
      }

      if (!attemptId.current || signIn.id !== attemptId.current) { setNotice('Kod tasdiqlanmadi.'); return; }
      let result;
      if (challenge === 'primary' && signIn.status === 'needs_first_factor')
        result = await signIn.emailCode.verifyCode({ code: code.trim() });
      else if (challenge === 'secondary' && ['needs_client_trust', 'needs_second_factor'].includes(signIn.status) &&
          typeof signIn.mfa?.verifyEmailCode === 'function')
        result = await signIn.mfa.verifyEmailCode({ code: code.trim() });
      if (!result || result.error) { setNotice('Kod tasdiqlanmadi.'); return; }
      await finish();
    } catch {
      if (!challenge) {
        setNotice('Kod so‘rovini bajarib bo‘lmadi. Birozdan so‘ng yana urinib ko‘ring.');
      } else setNotice('Kirishni yakunlab bo‘lmadi.');
    } finally { running.current = false; setBusy(false); }
  }

  async function startAgain() {
    if (running.current || typeof signIn.reset !== 'function') return;
    running.current = true;
    setBusy(true);
    try {
      if (attemptId.current && signIn.id === attemptId.current) {
        const { error } = await signIn.reset();
        if (error) throw new Error();
      }
      attemptId.current = null;
      setChallenge(null);
      setNotice('');
    } catch { setNotice('Kirishni qayta boshlashning iloji bo‘lmadi.'); }
    finally { running.current = false; setBusy(false); }
  }

  if (challenge) return heading(h('form', { method: 'post', onSubmit: submit },
    h('label', null, 'Tasdiqlash kodi', h('input', { name: 'code', inputMode: 'numeric', autoComplete: 'one-time-code', required: true })),
    h('button', { type: 'submit', disabled: busy }, busy ? 'Tekshirilmoqda…' : 'Tasdiqlash'),
    h('button', { type: 'button', disabled: busy, onClick: startAgain }, 'Qayta boshlash'),
    message(notice)));
  return heading(h('form', { method: 'post', onSubmit: submit },
    h('p', null, 'Mavjud Clerk hisobingizga bog‘langan elektron pochtani kiriting. Yangi hisob ochilmaydi.'),
    h('label', null, 'Elektron pochta', h('input', { name: 'email', type: 'email', autoComplete: 'username', required: true })),
    h('button', { type: 'submit', disabled: busy }, busy ? 'Tayyorlanmoqda…' : 'Kod yuborish'),
    message(notice)));
}

const mount = document.getElementById('app');
const key = import.meta.env.VITE_USTOZ_CLERK_PUBLISHABLE_KEY;
if (mount) {
  const root = createRoot(mount);
  if (destination) document.title = 'UniverAcademy · ' + destination.title;
  if (!destination ||
      import.meta.env.VITE_USTOZ_EXISTING_EMAIL_SIGNIN_APPROVED !== 'true' || !matchingPublishingKey(key)) {
    root.render(heading(message(unavailable)));
  } else {
    root.render(h(ClerkProvider, { publishableKey: key, prefetchUI: false, signInUrl: entranceUrl },
      h(ClerkLoading, null, heading(message('Kirish oynasi tayyorlanmoqda…'))),
      h(ClerkFailed, null, heading(message(unavailable))),
      h(ClerkLoaded, null, h(EmailCodeEntrance))));
  }
}
