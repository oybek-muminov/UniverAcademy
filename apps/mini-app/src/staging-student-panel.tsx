import {useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {MATCHING_FORMAT} from './staging-matching.ts';
import type {MixedAnswer,MixedAttempt,MixedCommands,MixedQuestion,MixedSaveCommand,WrittenValue} from './staging-matching.ts';
type OpenAttempt=(PilotAttempt & {format?:undefined})|MixedAttempt;
import {readStagingInvite} from './staging-student-port.ts';
import type {EntryGroupDashboard, PilotAttempt, PilotCommands, PilotDashboard, PilotResult, QuestionBlock, StagingStudentPort} from './staging-student-port.ts';
import {openingLabel,nextScheduleDelay} from './group-test-schedule.mjs';
import {isTransient,failureOutcome,remainingSeconds,resyncDelay,clockText} from './staging-panel-policy.mjs';
import {renderBlocks} from './rich-blocks.mjs';
import {asFailure, createOperationJournal, failureMessage, StudentFailure} from './transport.ts';
import './rich-blocks.css';

function Rich({blocks,port}:{blocks:QuestionBlock[];port:StagingStudentPort}) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = host.current!, controller = new AbortController();
    node.replaceChildren();
    renderBlocks(node,blocks,{loadKatex:() => import('katex'),loadAsset:port.media,signal:controller.signal});
    return () => { controller.abort(); node.replaceChildren(); };
  },[blocks,port]);
  return <span ref={host}/>;
}
function MatchingPage({question,first,answers,disabled,port,selected}:{
  question:Extract<MixedQuestion,{type:'matching'}>;first:number;answers:MixedAnswer[];disabled:boolean;
  port:StagingStudentPort;selected(itemId:string,optionId:string|null):void;
}) {
  const label=(itemId:string)=>answers.find(x=>x.question_id===question.id&&x.item_id===itemId)?.choice_id??'';
  return <section className="matching-exam-block" aria-label={'Moslashtirish savollari '+first+' dan '+(first+question.items.length-1)+' gacha'}>
    <h3>{first}&ndash;{first+question.items.length-1}. Moslashtiring</h3>
    <Rich blocks={question.prompt_blocks} port={port}/>
    <p>Har bir savolga {question.choices[0].label}&ndash;{question.choices.at(-1)?.label} variantlaridan birini tanlang. Bir variant bir necha marta tanlanishi mumkin.</p>
    <ol className="matching-exam-choices" aria-label={'Umumiy '+question.choices[0].label+'-'+question.choices.at(-1)?.label+' variantlari'}>
      {question.choices.map(choice=><li key={choice.id}><strong>{choice.label}.</strong> <Rich blocks={choice.blocks} port={port}/></li>)}
    </ol>
    {question.items.map((item,i)=><fieldset className="matching-exam-item" key={item.id} disabled={disabled}>
      <legend>{first+i}. <Rich blocks={item.prompt_blocks} port={port}/></legend>
      <label>{first+i}-savol javobi <select value={label(item.id)} onChange={e=>selected(item.id,e.currentTarget.value||null)}>
        <option value="">Javobsiz</option>
        {question.choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select></label>
    </fieldset>)}
  </section>;
}

function WrittenPage({question,first,attemptId,answers,pending,disabled,port,changed,save}:{
  question:Extract<MixedQuestion,{type:'written'}>;first:number;attemptId:string;answers:MixedAnswer[];
  pending:Record<string,WrittenValue[]>;disabled:boolean;port:StagingStudentPort;
  changed(key:string,values:WrittenValue[]):void;save(partId:string,values:WrittenValue[]):void;
}){
  return <section className="matching-exam-block" aria-label={first+'-savol: yozma javob'}>
    <h3>{first}. Yozma javob</h3><Rich blocks={question.prompt_blocks} port={port}/>
    {question.parts.map(p=>{
      const key=attemptId+'/'+question.id+'/'+p.id;
      const saved=answers.find(a=>a.question_id===question.id&&a.item_id===p.id)?.written_values;
      const values=pending[key]??saved??p.fields.map(f=>({field_id:f.id,value:null}));
      return <fieldset disabled={disabled} key={p.id} className="matching-exam-item">
        <legend>{first}({p.label})</legend><Rich blocks={p.prompt_blocks} port={port}/>
        {p.fields.map((f,i)=><label key={f.id}>{f.label||'Javob'}{f.unit?' ('+f.unit+')':''}
          <input type="text" inputMode={f.mode==='number'?'decimal':'text'} maxLength={160}
            value={values[i].value??''} onChange={event=>{
              const value=event.currentTarget.value||null;
              changed(key,values.map((v,k)=>k===i?{field_id:f.id,value}:v));
            }} onBlur={()=>{if(pending[key])save(p.id,values);}}/></label>)}
        <small role="status" className="save-note">{pending[key]?'Yozilmoqda…':saved?'Saqlandi ✓':''}</small>
      </fieldset>;
    })}
  </section>;
}

const messages: Record<string,string> = {
  TEST_CLIENT_UPDATE_REQUIRED:'Testni ishlash uchun ilovani qayta oching va so‘nggi versiyani yuklang.',
  ADMISSION_CLOSED:'Hozir bu testni boshlash mumkin emas. Guruh jadvalini yangilang.',
  INVALID_INVITE:'Taklif topilmadi yoki bu hisob uchun berilmagan.',
  INVITE_EXPIRED:'Taklif muddati tugagan. O‘qituvchidan yangi taklif so‘rang.',
  GROUP_MEMBERSHIP_CONFLICT:'Siz boshqa guruhga biriktirilgansiz. Adminga murojaat qiling.',
  ATTEMPT_EXPIRED:'Vaqt tugadi. Saqlangan javoblaringiz hisobga olinadi.',
  ATTEMPT_TERMINAL:'Bu test allaqachon yakunlangan.',
  ATTEMPT_SUPERSEDED:'Urinish yangilangan. Holat qayta o‘qiladi.',
  REVISION_CONFLICT:'Javob holati o‘zgargan. Saqlangan javoblar qayta o‘qiladi.',
  EXAM_ACCESS_REVOKED:'Bu testga kirish huquqingiz yopilgan.',
  NOT_FOUND:'Test topilmadi. Ro‘yxat qayta o‘qiladi.',
};
export default function StagingStudentPanel({port,person,onAuthLost,onJoined,ordinaryExams,takeEntryDashboard}:{
  takeEntryDashboard?(): EntryGroupDashboard | undefined;
  port:StagingStudentPort;person:string;onAuthLost():void;onJoined():Promise<void>;ordinaryExams(groupAssignments?:ReadonlySet<string>):ReactNode;
}) {
  const [dashboard,setDashboard] = useState<PilotDashboard|null>(null);
  const [attempt,setAttempt] = useState<OpenAttempt|null>(null), [result,setResult] = useState<PilotResult|null>(null);
  const [attemptTitle,setAttemptTitle] = useState('');
  const [startIntent,setStartIntent] = useState<PilotDashboard['assignments'][number]|null>(null);
  const [questionIndex,setQuestionIndex] = useState(0);
  const [pendingWritten,setPendingWritten]=useState<Record<string,WrittenValue[]>>({});
  const [invite,setInvite] = useState(() => readStagingInvite()), [notice,setNotice] = useState(''), [busy,setBusy] = useState(false);
  const [previouslyGrouped,setPreviouslyGrouped] = useState(false);
  const [confirm,setConfirm] = useState(false), [needsRead,setNeedsRead] = useState(false);
  // Timer: server time at receipt plus local monotonic elapsed time; the phone's wall clock is not used.
  const [clock,setClock] = useState<{serverNow:number;receivedAt:number}|null>(null), [seconds,setSeconds] = useState<number|null>(null);
  const [syncDue,setSyncDue] = useState(false), [reloadDue,setReloadDue] = useState(false), retries = useRef(0);
  const mounted = useRef(false), lock = useRef(false), dashboardReceived = useRef(0);
  const attemptRef = useRef<OpenAttempt|null>(null); attemptRef.current = attempt;
  const saves = useRef<Promise<void>>(Promise.resolve()), saveEpoch = useRef(0), [saving,setSaving] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [journal] = useState(() => {
    try { return createOperationJournal(window.sessionStorage); } catch { return createOperationJournal(); }
  });
  async function command<K extends keyof PilotCommands>(action:K, body:PilotCommands[K][0]) {
    // Only digests of the actor and payload are journalled. Persisted retry keys
    // cannot reveal a student's selected answer or invitation.
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([person,action,body])));
    const scope = Array.from(new Uint8Array(bytes),n => n.toString(16).padStart(2,'0')).join('');
    const value = await port.command(action,body,journal.key(scope));
    journal.clear(scope);
    return value;
  }
  async function matchingCommand<K extends keyof MixedCommands>(action:K,body:MixedCommands[K][0]) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([person,MATCHING_FORMAT,action,body])));
    const scope=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
    const value=await port.mixedCommand(action,body,journal.key(scope));
    journal.clear(scope);
    return value;
  }
  function readAttempt(id:string,format?:typeof MATCHING_FORMAT) {
    return format===MATCHING_FORMAT ? matchingCommand('resumeAttempt',{attemptId:id}) : command('resumeAttempt',{attemptId:id});
  }
  async function refresh(entry?:EntryGroupDashboard, keepResult = false) {
    let next:PilotDashboard;
    try { next = entry?.dashboard ?? await port.dashboard(); }
    catch (error) {
      // A dropped connection leaves the screen as it is. Any other failure (wrong person, bad shape,
      // lost access) means the shown group content can no longer be trusted, so it is removed.
      if (mounted.current && !isTransient(asFailure(error).kind)) { setDashboard(null); setAttempt(null); setResult(null); setStartIntent(null); }
      throw error;
    }
    if (!mounted.current) return;
    dashboardReceived.current = entry?.receivedAt ?? performance.now();
    setPreviouslyGrouped(next.group?.status === 'active');
    setStartIntent(null); setDashboard(next); setAttempt(null); if (!keepResult) setResult(null);
    setNeedsRead(false); setConfirm(false); setSyncDue(false); retries.current = 0;
    return next;
  }
  function fail(error:unknown) {
    const failure = asFailure(error);
    if (failure.kind === 'auth') { setDashboard(null); setAttempt(null); setResult(null); onAuthLost(); return; }
    const outcome = failureOutcome(failure.kind, !!attemptRef.current);
    if (outcome.scopeLost) {
      // Scope was lost: hide protected content, then read the real state once instead of leaving an empty page.
      setAttempt(null); setDashboard(null); setResult(null); setStartIntent(null); setConfirm(false); setSyncDue(false); setReloadDue(true);
    } else if (outcome.resync) {
      setConfirm(false);
      if (outcome.lockAnswers) setNeedsRead(true);
      setSyncDue(true);
    }
    if (failure.code === 'ADMISSION_CLOSED') setStartIntent(null);
    setNotice(messages[failure.code] ?? (attemptRef.current && isTransient(failure.kind)
      ? 'Aloqa muammosi: oxirgi amal tasdiqlanmadi. Qayta urinib ko‘ring; aloqa tiklanganda saqlangan javoblar o‘zi tekshiriladi.'
      : failureMessage(failure,'clerk')));
  }
  async function run(operation:()=>Promise<unknown>, keepNotice = false) {
    if (lock.current) return;
    lock.current = true; setBusy(true); if (!keepNotice) setNotice('');
    try { await operation(); }
    catch (error) { if (mounted.current) fail(error); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    mounted.current = true;
    void run(() => refresh(takeEntryDashboard?.()));
    return () => { mounted.current = false; };
  },[port]);
  useEffect(() => {
    if (!dashboard || busy || attempt || result || startIntent) return;
    const delay = nextScheduleDelay(dashboard, performance.now() - dashboardReceived.current);
    if (delay === null) return;
    const timer = setTimeout(() => void run(refresh), delay);
    return () => clearTimeout(timer);
  },[dashboard,busy,attempt,result,startIntent,port]);
  useEffect(() => {
    if (!attempt || !clock) { setSeconds(null); return; }
    const tick = () => setSeconds(remainingSeconds({deadlineAt:attempt.deadlineAt,serverNow:clock.serverNow,receivedAt:clock.receivedAt,now:performance.now()}));
    tick(); const interval = setInterval(tick,250);
    return () => clearInterval(interval);
  },[attempt?.id,attempt?.deadlineAt,clock]);
  const timeIsUp = !!attempt && seconds === 0;
  useEffect(() => {
    if (!timeIsUp) return;
    setNeedsRead(true); setConfirm(false); setNotice('Vaqt tugadi. Natija tekshirilmoqda…'); retries.current = 0; setSyncDue(true);
  },[timeIsUp,attempt?.id]);
  // Re-read the saved state automatically after a failure, when the connection returns and when the app comes back.
  useEffect(() => {
    const delay = resyncDelay(retries.current);
    if (!syncDue || !attempt || busy || delay === null) return;
    const timer = setTimeout(() => {
      retries.current += 1;
      void run(async () => {
        const fresh = await readAttempt(attempt.id,attempt.format);
        await adopt(fresh);
        if (fresh.status !== 'in_progress') setNotice('Vaqt tugadi. Natija ro‘yxatda ko‘rinadi.');
      }, true);
    }, delay);
    return () => clearTimeout(timer);
  },[syncDue,attempt?.id,busy]);
  useEffect(() => {
    if (!attempt) return;
    const wake = () => { if (document.visibilityState === 'visible') { retries.current = 0; setSyncDue(true); } };
    window.addEventListener('online',wake); document.addEventListener('visibilitychange',wake);
    return () => { window.removeEventListener('online',wake); document.removeEventListener('visibilitychange',wake); };
  },[attempt?.id]);
  useEffect(() => {
    if (!reloadDue || busy) return;
    setReloadDue(false);
    void run(refresh,true);
  },[reloadDue,busy]);
  async function adopt(data:OpenAttempt, title?:string) {
    if (data.status !== 'in_progress') {
      if(data.format!==MATCHING_FORMAT||!data.result){await refresh();return;}
      setAttempt(null);setConfirm(false);setNeedsRead(false);setSyncDue(false);
      setResult({...data.result,title:title??attemptTitle});
      try {await refresh(undefined,true);}
      catch(error){if(!isTransient(asFailure(error).kind))throw error;setNotice('Natija saqlandi. Ro`yxatni keyinroq yangilang.');}
      return;
    }
    if (!Array.isArray(data.questions) || !data.questions.length || !Array.isArray(data.answers)) {
      throw new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
    }
    if(attempt?.id!==data.id){setQuestionIndex(0);setPendingWritten({});}
    if (title) setAttemptTitle(title);
    setStartIntent(null);
    setClock({serverNow:Number.isSafeInteger(data.serverNow) ? data.serverNow! : Date.now(),receivedAt:performance.now()});
    setAttempt(data); setConfirm(false); setNeedsRead(false); setSyncDue(false); retries.current = 0;
  }
  const feedback = <p role="status">{notice}</p>;
  function putAttempt(next:OpenAttempt) { attemptRef.current = next; setAttempt(next); }
  // The answer shows at once and saves run one after another in the background, so the screen never locks.
  // A failure drops the saves queued behind it; the usual recovery then re-reads the real state.
  function queueSave(apply:(a:OpenAttempt)=>OpenAttempt, send:(a:OpenAttempt)=>Promise<(a:OpenAttempt)=>OpenAttempt>) {
    const start = attemptRef.current;
    if (!start || needsRead || timeIsUp) return;
    putAttempt(apply(start)); setNotice('');
    const epoch = saveEpoch.current; setSaving(n=>n+1);
    saves.current = saves.current.then(async () => {
      const now = attemptRef.current;
      if (epoch !== saveEpoch.current || !now || now.id !== start.id) return;
      try {
        const merge = await send(now), latest = attemptRef.current;
        if (mounted.current && latest?.id === start.id) putAttempt(merge(latest));
      } catch (error) { saveEpoch.current++; if (mounted.current) fail(error); }
    }).finally(() => { if (mounted.current) setSaving(n=>n-1); });
  }
  function saveChoice(questionId:string, optionId:string) {
    type Answer = PilotAttempt['answers'][number];
    const same = (x:Answer) => x.questionId === questionId;
    queueSave(a => { const p = a as PilotAttempt; return {...p, answers:[...p.answers.filter(x=>!same(x)), {questionId, optionId, revision:p.answers.find(same)?.revision ?? 0}]} as OpenAttempt; },
      async now => {
        const ack = await command('saveAnswer',{attemptId:now.id, questionId, optionId, expectedRevision:(now as PilotAttempt).answers.find(same)?.revision ?? 0});
        return latest => { const p = latest as PilotAttempt; return {...p, answers:p.answers.map(x=>same(x)?{...x, revision:ack.revision}:x)} as OpenAttempt; };
      });
  }
  function saveMixed(questionId:string, itemId:string|null, change:{optionId:string|null}|{writtenValues:WrittenValue[]}) {
    const same = (x:MixedAnswer) => x.question_id === questionId && x.item_id === itemId;
    const local = (revision:number):MixedAnswer => 'writtenValues' in change
      ? {question_id:questionId, item_id:itemId, revision, written_values:change.writtenValues}
      : {question_id:questionId, item_id:itemId, revision, choice_id:change.optionId};
    if ('writtenValues' in change) {
      const key = attemptRef.current?.id+'/'+questionId+'/'+itemId;
      setPendingWritten(all => { const next = {...all}; delete next[key]; return next; });
    }
    queueSave(a => { const m = a as MixedAttempt; return {...m, answers:[...m.answers.filter(x=>!same(x)), local(m.answers.find(same)?.revision ?? 0)]}; },
      async now => {
        const ack = await matchingCommand('saveAnswer',{attemptId:now.id, questionId, itemId,
          expectedRevision:(now as MixedAttempt).answers.find(same)?.revision ?? 0, ...change} as MixedSaveCommand);
        return latest => { const m = latest as MixedAttempt; return {...m, answers:m.answers.map(x=>same(x)?{...x, revision:ack.revision}:x)}; };
      });
  }
  // Written answers save when the field is left; anything still typed is saved before moving on or finishing.
  function flushWritten() {
    const id = attemptRef.current?.id;
    for (const [key,values] of Object.entries(pendingWritten)) {
      const [owner,questionId,partId] = key.split('/');
      if (owner === id) saveMixed(questionId, partId, {writtenValues:values});
    }
  }
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; },[questionIndex,attempt?.id]);
  if (attempt) {
    const locked = busy || needsRead || timeIsUp;
    let pages:{label:string;done:boolean}[], body:ReactNode, saved:number, count:number;
    const index = Math.min(questionIndex, attempt.questions.length-1);
    const choiceOptions = (name:string, options:{id:string;blocks:QuestionBlock[]}[], checked:(id:string)=>boolean, pick:(id:string)=>void) =>
      options.map((opt,i)=><label className="option" key={opt.id}><input type="radio" name={name} checked={checked(opt.id)}
        onChange={()=>pick(opt.id)}/><span className="letter" aria-hidden="true">{String.fromCharCode(65+i)}</span><Rich blocks={opt.blocks} port={port}/></label>);
    if (attempt.format===MATCHING_FORMAT) {
      const savedByQuestion = new Map<string,number>();
      const answered = (a:MixedAnswer) => a.written_values ? a.written_values.every(v=>v.value!==null&&v.value.trim()!=='') : a.choice_id!==null;
      for (const a of attempt.answers) if (answered(a)) savedByQuestion.set(a.question_id,(savedByQuestion.get(a.question_id)??0)+1);
      let first = 1, pageFirst = 1;
      pages = attempt.questions.map((q,i) => {
        const size = q.type==='matching' ? q.items.length : 1, slots = q.type==='written' ? q.parts.length : size;
        if (i===index) pageFirst = first;
        const page = {label:size===1 ? String(first) : first+'–'+(first+size-1), done:savedByQuestion.get(q.id)===slots};
        first += size; return page;
      });
      count = attempt.scoreCount ?? attempt.questionCount; saved = attempt.answers.filter(answered).length;
      const q = attempt.questions[index];
      body = q.type==='matching' ? <MatchingPage key={q.id} question={q} first={pageFirst} answers={attempt.answers}
          disabled={locked} port={port} selected={(item,choice)=>saveMixed(q.id,item,{optionId:choice})}/> :
        q.type==='written' ? <WrittenPage question={q} first={pageFirst} attemptId={attempt.id} answers={attempt.answers} pending={pendingWritten}
          changed={(key,values)=>setPendingWritten(all=>({...all,[key]:values}))} disabled={locked} port={port}
          save={(part,values)=>saveMixed(q.id,part,{writtenValues:values})}/> :
        <fieldset key={q.id} disabled={locked}><legend><span className="exam-qnum">{pageFirst}-savol</span><Rich blocks={q.prompt_blocks} port={port}/></legend>
          {choiceOptions(q.id, q.options, id=>attempt.answers.some(a=>a.question_id===q.id&&a.item_id===null&&a.choice_id===id), id=>saveMixed(q.id,null,{optionId:id}))}
        </fieldset>;
    } else {
      const answered = new Set(attempt.answers.filter(a=>a.optionId!==null).map(a=>a.questionId));
      pages = attempt.questions.map((q,i)=>({label:String(i+1), done:answered.has(q.id)}));
      count = attempt.questions.length; saved = answered.size;
      const q = attempt.questions[index], current = attempt.answers.find(a=>a.questionId===q.id);
      body = <fieldset key={q.id} disabled={locked}><legend><span className="exam-qnum">{index+1}-savol</span><Rich blocks={q.prompt_blocks} port={port}/></legend>
        {choiceOptions(q.id, q.options, id=>current?.optionId===id, id=>saveChoice(q.id,id))}
      </fieldset>;
    }
    const last = index===pages.length-1, ratio = count ? saved/count : 0;
    const color = ratio===1 ? '#173f32' : ratio>=2/3 ? '#1f7449' : ratio>=1/3 ? '#2f8f5b' : '#8cc9a2';
    const go = (i:number) => { flushWritten(); setConfirm(false); setQuestionIndex(i); };
    const submit = () => void run(async () => {
      const epoch = saveEpoch.current;
      await saves.current;
      if (epoch !== saveEpoch.current || !attemptRef.current) return;
      if (attempt.format===MATCHING_FORMAT) { await adopt(await matchingCommand('submitAttempt',{attemptId:attempt.id})); return; }
      const score = await command('submitAttempt',{attemptId:attempt.id});
      // The score is on screen as soon as the server confirms; reloading the list afterwards cannot take it away.
      setAttempt(null); setConfirm(false); setNeedsRead(false); setSyncDue(false); setResult({...score,title:attemptTitle});
      try { await refresh(undefined,true); }
      catch (error) { if (!isTransient(asFailure(error).kind)) throw error; setNotice('Natija saqlandi. Ro‘yxatni keyinroq yangilang.'); }
    });
    return <div className="exam-screen">
      <header className="exam-top">
        <div className="exam-progress">
          <div className="exam-progress-line"><span>Savol <strong>{pages[index].label}</strong>/{count}</span>
            <span>{saved} / {count} javob{saving>0?' · saqlanmoqda…':''}</span></div>
          <div className="progress-track" role="progressbar" aria-label="Javob berilgan savollar" aria-valuemin={0} aria-valuemax={count} aria-valuenow={saved}>
            <span className="progress-fill" style={{width:Math.max(2,ratio*100)+'%',background:color}}/></div>
        </div>
        {seconds!==null && <strong role="timer" aria-label="Qolgan vaqt" className={'exam-timer'+(seconds<=300?' urgent':'')}>{clockText(seconds)}</strong>}
      </header>
      <div className="exam-body" ref={bodyRef}>
        {notice && <p role="status" className="notice">{notice}</p>}
        <p className="exam-title">{attemptTitle||'Guruh testi'}</p>
        {attempt.format===MATCHING_FORMAT && index===0 && attempt.instructions.length>0 && <Rich blocks={attempt.instructions} port={port}/>}
        <section className="exam-card">{body}</section>
        {last && <section className="exam-card exam-map"><h2>Barcha savollar</h2>
          <nav className="question-nav" aria-label="Savollar">
            {pages.map((page,i)=><button type="button" key={i} aria-current={i===index?'step':undefined}
              aria-label={page.label+'-savol, '+(page.done?'javob saqlangan':'javobsiz')} className={page.done?'answered':'unanswered'} onClick={()=>go(i)}>{page.label}</button>)}
          </nav>
          <p>Yashil — javob saqlangan. Raqamni bossangiz, o‘sha savolga o‘tasiz.</p></section>}
      </div>
      <div className="exam-foot">
        <button className="secondary" disabled={index===0} onClick={()=>go(index-1)}>Oldingi</button>
        {last ? <button className="primary" disabled={busy||needsRead||timeIsUp} onClick={()=>{ flushWritten(); setConfirm(true); }}>Testni yakunlash</button>
          : <button className="primary" onClick={()=>go(index+1)}>Keyingi</button>}
      </div>
      {confirm && <div className="exam-modal"><div role="dialog" aria-modal="true" aria-labelledby="finish-title">
        <h2 id="finish-title">Testni yakunlaysizmi?</h2>
        {notice && <p role="status" className="notice">{notice}</p>}
        <p>{saved} / {count} savolga javob berildi.</p>
        {pages.some(page=>!page.done) ? <div className="exam-missing"><p>Javobsiz savollar:</p>
          {pages.map((page,i)=>page.done ? null : <button type="button" key={i} aria-label={page.label+'-savolga qaytish'} onClick={()=>go(i)}>{page.label}</button>)}</div>
          : <p>Barcha savollarga javob berdingiz.</p>}
        <div className="exam-modal-actions"><button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Testga qaytish</button>
          <button className="primary" autoFocus disabled={busy||timeIsUp} onClick={submit}>Yakunlash</button></div>
      </div></div>}
    </div>;
  }
  if (result) return <section className="card">{feedback}<h2>Test natijasi</h2><p>{result.title}</p><p>{result.earned} / {result.maximum} ball · {result.percentage}%</p>
    <button disabled={busy} onClick={()=>void run(refresh)}>Kabinetga qaytish</button></section>;
  const grouped = dashboard?.group?.status === 'active';
  if (!grouped && !invite && !previouslyGrouped) return <>{notice && feedback}{ordinaryExams()}</>;
  const assignedAttempts = new Set(dashboard?.assignments.map(exam => exam.attemptId));
  const resultByAttempt = new Map<string,PilotResult>();
  for (const row of dashboard?.results ?? []) {
    const id = row.attemptId;
    if (id !== undefined && !resultByAttempt.has(id)) resultByAttempt.set(id, row);
  }
  return <><section className="card">{feedback}<h2>Guruhim</h2>
    {dashboard && <><p>{dashboard.group?.name ?? 'Hozircha guruhga biriktirilmagansiz.'}</p>
      {invite && <button disabled={busy} onClick={()=>void run(async()=>{
        const group = await command('acceptInvite',{token:invite});
        const joined = await refresh();
        if (!mounted.current) return;
        if (joined?.group?.id !== group.id || joined.group.status !== 'active') throw new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
        await onJoined();
        if (!mounted.current) return;
        const url = new URL(location.href); url.searchParams.delete('invite'); history.replaceState(null,'',url);
        setInvite(null); setNotice('Siz «'+joined.group.name+'» guruhiga qo‘shildingiz.');
      })}>Taklifni qabul qilish</button>}
    </>}
    {dashboard && grouped && <><h2>Guruh testlari</h2>
      {!dashboard.assignments.length && <p>Hozircha sizga guruh testi tayinlanmagan.</p>}
      {dashboard.assignments.map(exam => {
        const result = exam.attemptId === null ? undefined : resultByAttempt.get(exam.attemptId);
        return <section key={exam.id}><h3>{exam.title}</h3>
        {exam.status==='scheduled' && exam.opensAt !== undefined ? <p>{openingLabel(exam.opensAt)}</p> :
          exam.status==='closed' ? <p>Testni boshlash muddati tugagan.</p> :
          exam.status==='available' ? <button disabled={busy} onClick={()=>setStartIntent(exam)}>Testni boshlash</button> :
          exam.status==='in_progress' && exam.attemptId ? <button disabled={busy} onClick={()=>void run(async()=>adopt(await readAttempt(exam.attemptId!,exam.format),exam.title))}>Testni davom ettirish</button> :
          result ? <button disabled={busy} onClick={()=>setResult(result)}>Natijani ko‘rish</button> :
          <p>Test yakunlangan.</p>}</section>;
      })}
      {dashboard.results.filter(row => row.attemptId === undefined || !assignedAttempts.has(row.attemptId)).map(row=>
        <section key={row.attemptId}><h3>{row.title}</h3><button disabled={busy} onClick={()=>setResult(row)}>Natijani ko‘rish</button></section>)}</>}
    <button disabled={busy} onClick={()=>void run(refresh)}>Guruhni yangilash</button></section>
    {startIntent && dashboard && <div className="exam-modal"><div role="dialog" aria-modal="true" aria-labelledby="start-title">
      <h2 id="start-title">Testni boshlaysizmi?</h2>
      <p>{startIntent.title}. Boshlashingiz bilan test vaqti ketadi va uni to‘xtatib bo‘lmaydi.</p>
      <div className="exam-modal-actions"><button className="secondary" disabled={busy} onClick={()=>setStartIntent(null)}>Ortga qaytish</button>
        <button className="primary" autoFocus disabled={busy} onClick={()=>void run(async()=>adopt(await (startIntent.format===MATCHING_FORMAT
          ?matchingCommand('startAttempt',{assignmentId:startIntent.id}):command('startAttempt',{assignmentId:startIntent.id})),startIntent.title))}>Boshlash</button></div>
    </div></div>}
    {ordinaryExams(grouped ? new Set(dashboard!.assignments.map(exam => exam.id)) : undefined)}</>;
}
