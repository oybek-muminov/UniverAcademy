import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StaffBrowserEntry } from './staff-browser-entry.tsx';
import { AccountDashboard } from './account-dashboard.tsx';
import { localizeServerDisplay, historySummary } from './display.ts';
import type { ReactNode } from 'react';
import { StudentFailure } from './transport.ts';
import type { StudentFlow } from './flow.ts';

const StagingStudentPanel = lazy(() => import('./staging-student-panel.tsx'));
const letters = ['A', 'B', 'C', 'D'];

type StudentAppProps = {
  studentFlow: StudentFlow; mode: 'demo' | 'local_fixture' | 'telegram';
  onEnter?: () => Promise<void>; onLogout?: () => Promise<void>; demoControls?: ReactNode;
  onDeleteAccount?: () => void; deletionBusy?: boolean; stagingPilot?:boolean;
};
export type GroupSummary = {group:string; fresh:number; done:number; average:number|null};
const initials = (first?:string, last?:string) => ((first?.[0] ?? '') + (last?.[0] ?? '')).toUpperCase() || 'U';
const profileIcon = <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.2 4.2-6.5 8-6.5s7 2.3 8 6.5"/></svg>;
const testIcon = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h5"/></svg>;

export function StudentApp(props: StudentAppProps) {
  const { studentFlow } = props;
  const s = useSyncExternalStore(studentFlow.subscribe, studentFlow.snapshot, studentFlow.snapshot);
  if (props.mode === 'telegram' && s.student?.staffCabinet) return <StaffBrowserEntry role={s.student.staffCabinet} />;
  return <StudentCabinet {...props} state={s} />;
}

function StudentSnowfall() {
  return <div aria-hidden="true" className="student-snowfall">
    <style href="student-snowfall" precedence="student-decoration">{`
      .student-snowfall {
        position: fixed; inset: 0; width: min(100%, 640px); margin-inline: auto;
        overflow: hidden; pointer-events: none; z-index: 1;
      }
      .student-snowfall > i {
        position: absolute; top: -8px; aspect-ratio: 1;
        animation: student-snow-fall linear infinite;
      }
      .student-snowfall > i::before {
        content: ""; display: block; width: 100%; height: 100%; border-radius: 50%;
        background: radial-gradient(circle at 35% 30%, white, #e1f5ff 48%, #9ac6db);
        box-shadow: 0 1px 3px #598da688, 0 0 0 0.5px #8fbdd666;
        animation: student-snow-drift 3.8s ease-in-out infinite alternate;
      }
      .student-snowfall > i:nth-of-type(2n)::before { animation-duration: 2.7s; animation-delay: -2s; }
      .student-snowfall > i:nth-of-type(3n)::before { animation-duration: 4.5s; animation-delay: -5s; }
      @keyframes student-snow-fall { to { transform: translate3d(0, calc(100vh + 16px), 0); } }
      @keyframes student-snow-drift {
        from { transform: translateX(-11px); }
        to { transform: translateX(11px); }
      }
      .student-snowfall ~ :is(article.exam-card, section.card),
      .student-snowfall ~ .group-tests :is(.test-card, .empty-note) { position: relative; }
      .student-snowfall ~ :is(article.exam-card, section.card)::before,
      .student-snowfall ~ .group-tests :is(.test-card, .empty-note)::before {
        content: ""; position: absolute; pointer-events: none;
        inset: -10px 9px auto; height: 15px; transform-origin: bottom;
        background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 360 15' preserveAspectRatio='none'%3E%3Cpath fill='%23d6eaf5' d='M0 12Q4 6 22 6Q53 -3 82 5Q112 2 141 7Q168 0 196 5Q226 1 258 6Q275 -2 313 5Q352 3 360 12Q345 10 310 13T255 11T192 12T120 10T60 13T0 12Z'/%3E%3Cpath fill='white' d='M0 11Q5 6 22 6Q53 -3 82 5Q112 2 141 7Q168 0 196 5Q226 1 258 6Q275 -2 313 5Q352 3 360 11Q339 8 310 11T255 9T192 10T120 8T60 11T0 11Z'/%3E%3C/svg%3E") center / 100% 100% no-repeat;
        filter: drop-shadow(0 -1px 1px #7ca5bb66);
        animation: student-snow-settle 16s ease-out both;
      }
      .student-snowfall ~ .group-tests .empty-note {
        padding: 12px 14px; border-radius: 16px; background: #fff;
      }
      .student-snowfall ~ .group-tests .test-card .test-card::before {
        height: 11px; top: -7px; margin-inline: 5px;
      }
      .student-snowfall ~ article.exam-card:nth-of-type(even)::before,
      .student-snowfall ~ .group-tests .test-card:nth-of-type(even)::before {
        scale: -1 1; animation-duration: 19s;
      }
      @keyframes student-snow-settle { from { transform: scaleY(.12); } to { transform: scaleY(1); } }
      .shell:has(.exam-screen) .student-snowfall { display: none; }
      @media (max-width: 600px) { .student-snowfall > i:nth-of-type(n+17) { display: none; } }
      @media (prefers-reduced-motion: reduce) {
        .student-snowfall { display: none; }
        .student-snowfall ~ :is(article.exam-card, section.card)::before,
        .student-snowfall ~ .group-tests :is(.test-card, .empty-note)::before { animation: none; }
      }
    `}</style>
    {Array.from({ length: 28 }, (_, i) => {
      // Fixed phases keep the snowfall continuous when the exam list refreshes.
      const seconds = 9 + (i * 7 % 29) * 0.4;
      return <i key={i} style={{
        left: `${4 + i * 37 % 92}%`, width: 3 + i % 4, opacity: 0.45 + (i % 5) * 0.09,
        animationDuration: `${seconds}s`, animationDelay: `-${seconds * ((i * 29 + 7) % 97) / 97}s`,
      }} />;
    })}
  </div>;
}

function StudentCabinet({ studentFlow: flow, state: s, mode, onEnter, onLogout, demoControls, onDeleteAccount,
  deletionBusy = false, stagingPilot = true }: StudentAppProps & {state: ReturnType<StudentFlow['snapshot']>}) {
  const [dashboardPerson, setDashboardPerson] = useState<string | null>(null);
  const [feedbackPerson,setFeedbackPerson]=useState<string|null>(null);
  const pilot = useMemo(() => stagingPilot && mode === 'telegram' && s.student?.registrationComplete
    ? flow.port.stagingPilot?.(s.student.person) : undefined,[stagingPilot,mode,flow,s.student?.person,s.student?.registrationComplete]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [confirmation, setConfirmation] = useState<'start' | 'submit' | 'questions' | null>(null);
  const [summary, setSummary] = useState<GroupSummary | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const firstName = useRef<HTMLInputElement>(null);
  const lastName = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<HTMLHeadingElement>(null);

  useEffect(() => { setDashboardPerson(null);setFeedbackPerson(null); }, [s.student?.person]);
  useEffect(() => { focusTarget.current?.focus(); }, [s.screen, dashboardPerson]);
  useEffect(() => {
    if (confirmation) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirmation]);
  useEffect(() => {
    setQuestionIndex(0);
    setConfirmation(null);
  }, [s.attempt?.id, s.attempt?.generation]);
  useEffect(() => {
    if (s.screen !== 'attempt') setConfirmation(current => current === 'questions' ? null : current);
  }, [s.screen]);
  useEffect(() => {
    if (s.screen !== 'attempt' || s.attempt?.status !== 'in_progress') {
      setSeconds(0);
      return;
    }
    const tick = () => setSeconds(flow.remainingSeconds());
    tick(); const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [flow, s.screen, s.attempt]);
  useEffect(() => {
    const read = () => {
      if (flow.state.screen === 'attempt' && flow.state.attempt?.active) void flow.reconcile();
    };
    const visible = () => { if (document.visibilityState === 'visible') read(); };
    window.addEventListener('online', read);
    document.addEventListener('visibilitychange', visible);
    return () => { window.removeEventListener('online', read); document.removeEventListener('visibilitychange', visible); };
  }, []);

  const a = s.attempt;
  const q = a?.questions[Math.min(questionIndex, Math.max(0, a.questions.length - 1))];
  const answered = a?.questions.filter(question => a.answers[question.id]?.optionId != null).length ?? 0;
  const dashboard = !!s.student && dashboardPerson === s.student.person && s.screen !== 'attempt';
  const testing = s.screen === 'attempt' && !!a;
  const pending = s.draft?.questionId === q?.id ? s.draft : null;
  const confirmedOption = q ? a?.answers[q.id]?.optionId : null;
  const selectedOption = pending ? pending.optionId : confirmedOption;
  const locked = s.busy || s.needsRead || !!s.draft || !!flow.submitKey || seconds === 0;
  const month = new Date().getMonth();
  const winter = !!s.student && !dashboard && s.screen === 'exams' && (month === 11 || month < 2);
  const title = { welcome: 'Testga xush kelibsiz', profile: 'Avval tanishib olaylik', exams: 'Mening testlarim',
    instructions: 'Boshlashga tayyormisiz?', attempt: 'Test', lifecycle: 'Urinish holati', result: 'Natijangiz', history: 'Urinishlar tarixi' }[s.screen];

  function ordinaryExams(groupAssignments?:ReadonlySet<string>) {
    return <>
      {s.exams.filter(exam => !groupAssignments?.has(exam.id)).map(exam => <article className="card exam-card" key={exam.id}>
        <div className="card-top"><span className="subject-icon" aria-hidden="true">{testIcon}</span><span className="pill green">Sizga biriktirilgan</span></div>
        <h2>{exam.title}</h2><p>{exam.group}</p>
        <div className="exam-facts"><span><strong>{exam.count}</strong> savol</span><span><strong>{exam.durationLabel}</strong> vaqt</span></div>
        <button className="primary" disabled={s.busy} onClick={() => void flow.openExam(exam)}>Testni ko‘rish →</button>
        <button className="text-button" disabled={s.busy} onClick={() => void flow.showHistory(exam)}>Shu testning tarixi →</button>
      </article>)}
      {!s.exams.length && !groupAssignments && (s.failure
        ? <section className="card"><h2>Testlar ro‘yxati yangilanmadi</h2><p>Ulanish yoki ruxsat bilan muammo bo‘ldi, shuning uchun ro‘yxat ko‘rsatilmayapti. Pastdagi tugma bilan qayta yuklang.</p></section>
        : <section className="card"><h2>Hozircha test yo‘q</h2><p>Guruh testiga o‘qituvchi yoki administrator biriktiradi.</p></section>)}
      {!groupAssignments && <button className="text-button" disabled={s.busy} onClick={() => void (pilot ? flow.enter() : flow.showExams())}>Testlar ro‘yxatini yangilash</button>}
    </>;
  }

  return <main className={`shell${testing ? ' test-shell' : ''}`}>
    {!testing && <><header className="student-hero" style={winter ? { position: 'relative', zIndex: 2 } : undefined}>
      <div className="brand"><span className="brand-mark" aria-hidden="true">{initials(s.student?.firstName, s.student?.lastName)}</span>
      <span className="account-name">{[s.student?.firstName, s.student?.lastName].filter(Boolean).join(' ') || 'UniverAcademy'}<small>{summary?.group || 'O‘quvchi kabineti'}</small></span>
      {s.student && <button className="dashboard-button" aria-pressed={dashboard} aria-label={dashboard ? undefined : 'Profil'} disabled={s.busy || deletionBusy} onClick={() => { if (dashboard) { setDashboardPerson(null); void flow.showExams(); } else setDashboardPerson(s.student!.person); }}>{dashboard ? 'Testlar' : profileIcon}</button>}{mode !== 'telegram' && <span className="demo-badge">Lokal namuna</span>}</div>
    {mode !== 'telegram' && <p className="sample-notice">{mode === 'local_fixture' ? 'Mahalliy sintetik sinov. Haqiqiy o‘quvchi yoki Telegram hisobidan foydalanmang.' : 'Bu sinov interfeysi. Telegram va haqiqiy test xizmatiga ulanmagan. Sahifa yangilansa namuna boshidan boshlanadi.'}</p>}
    <h1 ref={focusTarget} tabIndex={-1}>
      {winter ? <span style={{ position: 'relative', display: 'inline-block' }}>
        <svg aria-hidden="true" focusable="false" viewBox="0 0 220 12" preserveAspectRatio="none"
          style={{ position: 'absolute', left: 0, top: '-.16em', width: '100%', height: '.42em', pointerEvents: 'none' }}>
          <path fill="#f5fcff" d="M1 10Q4 3 17 5Q28 -1 45 5Q53 3 64 6Q79 1 91 5Q102 3 115 6Q130 -2 150 4Q164 2 175 6Q187 1 200 5Q216 4 219 10Q204 8 192 10T165 9T135 10T100 9T67 10T33 9Q20 11 1 10Z"/>
        </svg>
        {title}
      </span> : dashboard ? 'Profil' : title}
    </h1>
    {summary && !dashboard && s.screen === 'exams' && <div className="hero-stats">
      <div><strong>{summary.fresh}</strong><span>Yangi</span></div>
      <div><strong>{summary.done}</strong><span>Yakunlangan</span></div>
      <div><strong>{summary.average === null ? '—' : summary.average + '%'}</strong><span>O‘rtacha</span></div></div>}</header></>}
    {winter && <StudentSnowfall />}
    {s.notice && <div className="notice" role="alert">{s.notice}</div>}
    {s.failure && ['exams', 'attempt', 'lifecycle'].includes(s.screen) && <button className="text-button" disabled={s.busy}
      onClick={() => void (s.screen === 'exams' ? flow.showExams() : flow.reconcile())}>Holatni qayta tekshirish</button>}

    {dashboard && s.student && <AccountDashboard key={s.student.person} student={s.student} flow={flow} busy={s.busy}
      onLogout={onLogout} onDeleteAccount={onDeleteAccount} deletionBusy={deletionBusy} feedback={feedbackPerson===s.student.person?pilot?.submitFeedback:undefined} />}
    {!dashboard && <>
    {s.screen === 'welcome' && <section className="card welcome">
      <div className="orbit" aria-hidden="true">↗</div><h2>Bilimingizni sinab ko‘ring</h2>
      <p>Testni boshlang, savollarga javob bering va natijangizni ko‘ring.</p>
      <button className="primary" disabled={s.busy} onClick={() => void (onEnter ? onEnter() : flow.enter())}>{mode === 'telegram' ? 'Qayta kirish' : mode === 'local_fixture' ? 'Sinovga kirish' : 'Namunani ochish'} <span aria-hidden="true">→</span></button>
      <small>{flow.signInMethod === 'clerk' && !flow.viaTelegram ? 'Qayta kirishda Google yoki email usulini tanlang.' : 'Haqiqiy kirish nuqtasi: @univeracademybot'}</small>
    </section>}

    {s.screen === 'profile' && <form key={s.student?.person} className="card" onSubmit={event => {
      event.preventDefault(); void flow.register(firstName.current!.value, lastName.current!.value);
    }}><h2>Ism va familiyangiz</h2><p>{mode === 'telegram' ? 'Ism va familiyangizni kiriting.' : 'Namuna uchun to‘qima ism ishlatishingiz mumkin.'}</p>
      <label htmlFor="first-name">Ism</label><input id="first-name" ref={firstName} defaultValue={s.student?.firstName ?? ''} required maxLength={100} autoComplete="given-name" placeholder="Masalan, Aziz" />
      <label htmlFor="last-name">Familiya</label><input id="last-name" ref={lastName} defaultValue={s.student?.lastName ?? ''} required maxLength={100} autoComplete="family-name" placeholder="Masalan, Karimov" />
      <button className="primary" disabled={s.busy}>Davom etish →</button>
    </form>}

    {/* Without a group too: the panel lists bot invitations addressed to the student. */}
    {s.screen === 'exams' && (pilot && s.student ?
      <Suspense fallback={<section className="card"><p role="status">Testlar yuklanmoqda…</p></section>}><StagingStudentPanel key={s.student.person} port={pilot} person={s.student.person} groupId={s.student.activeGroupId ?? null} onSummary={setSummary} onFeedbackReady={setFeedbackPerson}
        takeEntryDashboard={() => flow.port.takeEntryDashboard?.(s.exams, s.student!.person)}
        ordinaryExams={ordinaryExams} onJoined={()=>flow.enter()} onAuthLost={()=>flow.fail(new StudentFailure('auth','FRESH_LAUNCH_REQUIRED'))}/>
      </Suspense> : ordinaryExams())}

    {s.screen === 'instructions' && <section className="card">
      <span className="pill green">{s.exam?.group}</span><h2>{s.exam?.title}</h2>
      <p>{s.exam?.startNotice}</p><ul className="instructions">
        <li>{s.exam?.count} ta savol, {s.exam?.durationLabel}.</li><li>Vaqt boshlash tasdig‘idan keyin yuradi. Pauza yo‘q.</li>
        <li>Savollar orasida erkin o‘tishingiz va javobni o‘zgartirishingiz mumkin.</li>
        <li>Faqat tasdiqlangan javoblar saqlangan hisoblanadi.</li>
      </ul><button className="primary" disabled={s.busy || !s.exam?.canStart} onClick={() => setConfirmation('start')}>Boshlash</button>
      <button className="text-button" disabled={s.busy} onClick={() => void flow.showExams()}>Testlarimga qaytish</button>
    </section>}

    {s.screen === 'attempt' && a && <>
      <section className="exam-bar" aria-label="Test va vaqt"><div className="exam-clock">
        <h1 ref={focusTarget} tabIndex={-1}>{s.exam?.title || title}</h1>
        <strong className={seconds <= 60 ? 'urgent' : ''} role="timer" aria-label="Qolgan vaqt">
          {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</strong></div>
        <button type="button" className="answer-progress" aria-haspopup="dialog" aria-controls="exam-dialog"
          aria-expanded={confirmation === 'questions'}
          aria-label={`Savollarni ochish: ${answered} ta javob belgilangan, jami ${a.questions.length} ta savol. Joriy savol ${questionIndex + 1}`}
          onClick={() => setConfirmation('questions')}>
          <span className="progress-track" aria-hidden="true"><span className="progress-fill"
            style={{ width: `${a.questions.length ? answered / a.questions.length * 100 : 0}%` }} /></span>
        </button></section>
      {seconds === 0 && a.active && <div className="notice" role="status">Ko‘rsatilgan vaqt tugadi. Yakuniy holatni tekshiring.</div>}
      {q && <section className="card question"><div className="card-top"><p className="eyebrow">Savol {questionIndex + 1} / {a.questions.length}</p>
        <span className="save-state" aria-live="polite">{pending ? (s.busy ? 'Saqlanmoqda…' : 'Tasdiqlanmagan') : confirmedOption ? '✓ Tasdiqlangan' : 'Javob tanlanmagan'}</span></div>
        <fieldset disabled={locked}><legend>{q.prompt}</legend><div className="options">{q.options.map((option, i) => <label className={`option ${selectedOption === option.id ? 'selected' : ''}`} key={option.id}>
          <input type="radio" name={q.id} checked={selectedOption === option.id} onChange={() => void flow.choose(q.id, option.id)} />
          <span className="letter" aria-hidden="true">{letters[i]}</span><span>{option.text}</span></label>)}</div></fieldset>
        <button className="text-button clear" disabled={locked || !confirmedOption} onClick={() => void flow.choose(q.id, null)}>Tanlovni tozalash</button>
      </section>}
      {s.draft && !s.needsRead && !s.busy && <section className="notice"><p>Saqlanmagan tanlov {a.questions.findIndex(v => v.id === s.draft!.questionId) + 1}-savolga tegishli.</p>
        <button className="secondary" disabled={seconds === 0} onClick={() => void flow.choose(s.draft!.questionId, s.draft!.optionId, true)}>Mening tanlovimni saqlash</button>
        <button className="text-button" onClick={() => flow.keepSaved()}>Saqlangan javobni qoldirish</button></section>}
      <div className="question-actions"><button className="secondary" disabled={questionIndex === 0} onClick={() => setQuestionIndex(i => i - 1)}>← Oldingi</button>
        <button className="secondary" disabled={questionIndex >= a.questions.length - 1} onClick={() => setQuestionIndex(i => i + 1)}>Keyingi →</button></div>
      <div className="finish-actions"><button className="text-button" disabled={s.busy} onClick={() => void flow.reconcile()}>Saqlanganlarni tekshirish</button>
        <button className="primary" disabled={s.busy || s.needsRead || !!s.draft || seconds === 0} onClick={() => setConfirmation('submit')}>{flow.submitKey ? 'Topshirishni qayta tekshirish' : 'Testni topshirish'}</button></div>
    </>}

    {s.screen === 'lifecycle' && a && <section className="card">
      <span className="pill green">{a.statusLabel}</span><h2>{s.exam?.title}</h2>
      <p>{a.status === 'ready' ? 'Ruxsatli yangi urinish hali boshlanmagan. Vaqt boshlash tasdig‘idan keyin yuradi.' :
        a.status === 'cancelled' ? 'Bu urinish bekor qilingan. Eski tanlovlar yangi urinishga ko‘chirilmaydi. Tarixni ko‘rishingiz mumkin.' :
        a.status === 'recovery_lapsed' ? 'Qayta urinishga kirish oynasi tugagan. Yangi ruxsatni o‘qituvchi yoki administrator bilan aniqlashtiring.' :
        'Yakunlangan urinish natijasini qayta tekshiring. Natija yo‘qligi nol ball degani emas.'}</p>
      {a.status === 'ready' && <button className="primary" disabled={s.busy || !s.exam?.canStart} onClick={() => setConfirmation('start')}>Boshlash</button>}
      <button className="text-button" disabled={s.busy} onClick={() => void flow.reconcile()}>Saqlanganlarni tekshirish</button>
      <button className="text-button" disabled={s.busy} onClick={() => void flow.showHistory()}>Urinishlar tarixi →</button>
      <button className="text-button" disabled={s.busy} onClick={() => void flow.showExams()}>Testlarimga qaytish</button>
    </section>}

    {s.screen === 'result' && s.result && <section className="card result">
      <div className="result-mark" aria-hidden="true">✓</div><span className="pill green">{a?.statusLabel}</span><h2>Oddiy natija</h2>
      <p className="score">{localizeServerDisplay(s.result.earned, ',')}<span> / {localizeServerDisplay(s.result.maximum, ',')}</span></p><p className="percentage">{localizeServerDisplay(s.result.percentage, ',')}%</p>
      <p className="sample-result">{s.result.note}</p>
      {s.result.bonus !== null && <p>Statistik bonus: {localizeServerDisplay(s.result.bonus, ',')}</p>}
      <div className="review-note"><strong>Batafsil tahlil</strong><p>{s.result.reviewMessage}</p></div>
      <button className="primary" disabled={s.busy} onClick={() => void flow.showExams()}>Testlarimga qaytish</button>
      <button className="text-button" disabled={s.busy} onClick={() => void flow.showHistory()}>Urinishlar tarixi →</button>
    </section>}

    {s.screen === 'history' && <section className="card"><h2>O‘z urinishlaringiz</h2><p>{s.exam?.title}</p>
      {s.history.length ? s.history.map((entry, i) => <article className="history-entry" key={i}><strong>{entry.title}</strong><span>{entry.status}</span><p>{entry.result ? historySummary(entry.result, !!entry.official, ',') : entry.summary}</p></article>) : <p>Hali urinish yo‘q.</p>}
      <button className="text-button" disabled={s.busy} onClick={() => void flow.showExams()}>← Testlarimga qaytish</button></section>}

    </>}
    {demoControls}

    <dialog id="exam-dialog" ref={dialog} onCancel={() => setConfirmation(null)} onClose={() => setConfirmation(null)}
      aria-labelledby={confirmation === 'questions' ? 'questions-title' : 'confirm-title'}>
      {confirmation === 'questions' ? <>
        <div className="dialog-heading"><h2 id="questions-title">Savollar</h2>
          <button type="button" className="close-dialog" aria-label="Savollar oynasini yopish" onClick={() => setConfirmation(null)}>×</button></div>
        <p className="question-key"><span><i className="key-unanswered" aria-hidden="true" />Javobsiz</span>
          <span><i className="key-answered" aria-hidden="true" />Belgilangan</span><span><i className="key-current" aria-hidden="true" />Joriy</span></p>
        <nav className="question-nav" aria-label="Savollar">{a?.questions.map((question, i) => <button type="button" key={question.id}
          aria-current={i === questionIndex ? 'step' : undefined}
          aria-label={`${i + 1}-savol${a.answers[question.id]?.optionId != null ? ', javob tasdiqlangan' : ', javobsiz'}${i === questionIndex ? ', joriy' : ''}`}
          className={a.answers[question.id]?.optionId != null ? 'answered' : 'unanswered'}
          onClick={() => { setQuestionIndex(i); setConfirmation(null); }}>{i + 1}</button>)}</nav>
      </> : <><h2 id="confirm-title">{confirmation === 'start' ? 'Testni boshlaysizmi?' : 'Testni topshirasizmi?'}</h2>
      <p>{confirmation === 'start' ? `Tasdiqlasangiz, ${s.exam?.durationLabel} vaqt boshlanadi.` : `${answered} ta javob tasdiqlangan. ${(a?.questions.length ?? 0) - answered} ta savol javobsiz.`}</p>
      <div className="dialog-actions"><button className="secondary" onClick={() => setConfirmation(null)}>Ortga</button>
        <button className="primary" onClick={() => { const action = confirmation; setConfirmation(null); void (action === 'start' ? flow.start() : flow.submit()); }}>Ha, {confirmation === 'start' ? 'boshlash' : 'topshirish'}</button></div></>}
    </dialog>
  </main>;
}
