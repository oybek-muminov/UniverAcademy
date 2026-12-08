import {StaffBrowserChoices} from './staff-browser-entry.tsx';
import {AccountDeletionHost} from './account-deletion-candidate/host.tsx';
import { AtomicTelegramEntry } from './telegram-atomic-entry.tsx';
import { QuickTelegramEntry } from './telegram-quick-register-entry.tsx';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useClerk, useSession } from '@clerk/react';
import { SignInCard } from './sign-in-card.tsx';
import type { SignInFutureResource, SignUpFutureResource } from '@clerk/react/types';
import { createCommonProductionRuntime } from './common-production-runtime.ts';
import type { CommonEntryConfig } from './common-production-runtime.ts';
import { createPrebuiltSessionGate } from './clerk-prebuilt-session.ts';
import { hasTelegramLaunchContext, readTelegramBridge } from './telegram-bootstrap.ts';
import { StudentApp } from './student-app.tsx';
import type { StudentFlow } from './flow.ts';
import { createTelegramReturnLaunch } from './telegram-return-launch.ts';
import { createTelegramIdentityWatch } from './telegram-identity-watch.ts';
import { ChannelRequiredCard } from './channel-required.tsx';

// Clerk supplies the form/design. No appearance overrides, custom credential
// fields, synthetic provider or roles are installed. Telegram links use only
// reviewed server operations; a widget/cookie/lookup never grants a cabinet.
export function PrebuiltReadyEntry(props: {config:CommonEntryConfig;scope:unknown;signIn:SignInFutureResource;signUp:SignUpFutureResource}) {
  if(props.config.telegramQuickRegister && props.config.telegramEnabled && hasTelegramLaunchContext(props.scope))return <QuickTelegramEntry config={props.config} scope={props.scope}/>;
  if(props.config.telegramAtomicEnabled && hasTelegramLaunchContext(props.scope))return <AtomicTelegramEntry config={props.config} scope={props.scope}/>;
  return <LegacyPrebuiltReadyEntry {...props}/>;
}
function LegacyPrebuiltReadyEntry({ config, scope, signIn, signUp }: {
  config: CommonEntryConfig; scope: unknown; signIn: SignInFutureResource; signUp: SignUpFutureResource;
}) {
  const clerk = useClerk(), { session } = useSession();
  const latest = useRef({ clerk, signIn, signUp, scope, flow: null as StudentFlow | null });
  latest.current.clerk = clerk; latest.current.signIn = signIn; latest.current.signUp = signUp; latest.current.scope = scope;
  const webview = hasTelegramLaunchContext(scope);
  const [launch] = useState(() => config.telegramEnabled && webview
    ? createTelegramReturnLaunch(() => readTelegramBridge(latest.current.scope)) : undefined);
  const [runtime] = useState(() => createCommonProductionRuntime(config, {
    get signIn() { return latest.current.signIn; }, get signUp() { return latest.current.signUp; },
    session: () => latest.current.clerk.session ?? null,
    signOut: sessionId => latest.current.clerk.signOut({ sessionId }),
    openPopup: () => null, callbackUrl: config.callbackUrl,
  }, webview ? 'telegram_webview' : 'browser', fetch, { launch }));
  const [gate] = useState(() => createPrebuiltSessionGate(runtime, () => latest.current.clerk.session));
  const state = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  latest.current.flow = state.flow;
  const [authBusy, setAuthBusy] = useState(false), operation = useRef(0);
  const [resumePending, setResumePending] = useState(!!launch && location.pathname === '/');
  async function act(action: () => Promise<void> | void) {
    const current = ++operation.current; setAuthBusy(true);
    try { await action(); } catch { /* runtime already exposes the sanitized failure/receipt */ }
    finally { if (current === operation.current) setAuthBusy(false); }
  }
  useEffect(() => { const cleanup = gate.observe(); if (cleanup) void act(() => cleanup); }, [gate, session?.id, session?.status, session?.currentTask]);
  useEffect(() => {
    let mounted = true;
    if (launch && location.pathname === '/') void runtime.resumeSession()
      .finally(() => { if (mounted) setResumePending(false); }).catch(() => {});
    return () => { mounted = false; };
  }, [runtime, launch]);
  useEffect(() => () => gate.dispose(), [gate]);
  const ready = !!(state.step === 'ready' && state.flow && (runtime.telegramOutcome() === 'resumed' || gate.matches()));
  // A different Telegram account can be opened into this same Mini App page while it stays open.
  // The watch accepts the verified proof once a cabinet is admitted and, on a real return to the
  // app, quietly asks the server whether a changed proof still names the same person — never on an
  // unchanged proof, so an ordinary tab switch or a glance at another app never touches the server.
  const [watch] = useState(() => createTelegramIdentityWatch({
    verify: raw => { const verify = latest.current.flow?.port.verifyTelegram; return verify ? verify(raw) : Promise.resolve(true); },
  }));
  const [mismatch, setMismatch] = useState(false);
  useEffect(() => {
    if (ready) { const raw = readTelegramBridge(latest.current.scope)?.initData; if (raw) watch.accept(raw); }
    else { watch.reset(); setMismatch(false); }
  }, [ready, state.flow, watch]);
  useEffect(() => {
    if (!launch) return;
    function recheck() {
      const raw = readTelegramBridge(latest.current.scope)?.initData;
      void watch.check(raw).then(outcome => { if (outcome === 'mismatch') setMismatch(true); });
    }
    // The page's own visibilitychange is one signal; it may not fire for every way a Mini App
    // actually regains the foreground inside Telegram (e.g. reopened from the bot after switching
    // accounts, with the page never truly hidden). Telegram's own 'activated' lifecycle event,
    // when the host SDK provides it, is the more reliable signal for that case; both are kept, each
    // only re-checking the server when the bridge's raw proof has genuinely changed.
    function onVisible() { if (document.visibilityState === 'visible') recheck(); }
    document.addEventListener('visibilitychange', onVisible);
    const bridge = readTelegramBridge(latest.current.scope);
    bridge?.onEvent?.('activated', recheck);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      bridge?.offEvent?.('activated', recheck);
    };
  }, [launch, watch]);
  const examActive = ready && state.flow!.snapshot().screen === 'attempt' && !!state.flow!.snapshot().attempt?.active;
  // Outside an active exam, a confirmed mismatch blocks the cabinet immediately on the next render;
  // the actual sign-out runs in the background and never needs to finish first.
  useEffect(() => { if (mismatch && ready && !examActive) void act(() => gate.reset()); }, [mismatch, ready, examActive]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (mismatch && examActive) dialogRef.current?.showModal(); else dialogRef.current?.close();
  }, [mismatch, examActive]);
  if (ready) {
    // An exam in progress is never yanked away without warning: answers are already saved server
    // side, but the student is told plainly and confirms before the cabinet actually closes.
    if (mismatch && !examActive) return <main className="shell"><section className="card"><h1>Kabinetga kirish</h1>
      <p role="status">Kirishni yangidan tasdiqlang. Oldingi tasdiq takror yuborilmadi.</p></section></main>;
    return <AccountDeletionHost binding={runtime.deletionBinding()} enabled={config.deletionEnabled} cabinetDisplayId={state.flow?.snapshot().student?.displayId}>{actions=><>
      <StudentApp {...actions} stagingPilot={config.stagingPilotEnabled} studentFlow={state.flow!} mode="telegram" onEnter={() => act(() => gate.reset())}
        onLogout={() => act(() => gate.logout())} />
      {mismatch && examActive && <dialog ref={dialogRef} onCancel={event => event.preventDefault()}>
        <h2>Xavfsizlik tekshiruvi</h2>
        <p>Telegram hisobingiz almashtirilgan ko‘rinadi. Javoblaringiz saqlangan.</p>
        <div className="dialog-actions"><button type="button" className="primary" onClick={() => void act(() => gate.reset())}>Tushundim</button></div>
      </dialog>}
    </>}</AccountDeletionHost>;
  }
  const canContinue = session?.status === 'active' && !session.currentTask;
  const blockedReturn = runtime.telegramOutcome() === 'failed';
  if (runtime.telegramOutcome() === 'channel_required') return <main className="shell"><ChannelRequiredCard /></main>;
  return <main className="shell">
    {state.notice && !blockedReturn && <p className="notice" role="alert">{state.notice}</p>}
    {state.busy || authBusy || resumePending || blockedReturn || (state.flow && !gate.matches()) ? <section className="card"><h1>Kabinetga kirish</h1>
      <p role="status">{blockedReturn ? state.notice || 'Kirishni yangidan tasdiqlang. Oldingi tasdiq takror yuborilmadi.' : 'Kabinetga kirish tekshirilmoqda…'}</p>
      <button className="text-button" onClick={() => void act(() => gate.reset())}>Bekor qilish</button></section>
      : canContinue ? <section className="card"><h1>Kabinetga kirish</h1>
        <button className="primary" onClick={() => void act(() => gate.enter())}>Tasdiqlangan hisob bilan davom etish</button></section>
      : webview && !launch ? <section className="card"><h1>Brauzerda davom etish kerak</h1>
        <p>Bu Telegram oynasida Google bilan kirish va tashqi brauzerdan qaytish hali ulanmagan.</p></section>
      : <SignInCard inTelegram={webview} callbackUrl={config.callbackUrl} />}
    {webview && !state.busy && !authBusy && !resumePending && <StaffBrowserChoices />}
  </main>;
}
