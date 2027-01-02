import {useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {MATCHING_FORMAT} from './staging-matching.ts';
import type {MixedAnswer,MixedCommands,MixedQuestion,WrittenValue} from './staging-matching.ts';
import {PendingAnswers} from './pending-answers.ts';
import type {Edit,OpenAttempt} from './pending-answers.ts';
import {isMembershipBusyFailure,readStagingInvite} from './staging-student-port.ts';
import type {AttemptAnalysis, AttemptReview, EntryGroupDashboard, PilotCommands, PilotDashboard, PilotResult, SubmitRetry, OpenGroup, OpenGroupPage, QuestionBlock, StagingStudentPort} from './staging-student-port.ts';
import {openingLabel,nextScheduleDelay,tashkentTime,analysisUnlockLabel} from './group-test-schedule.mjs';
import {isTransient,failureOutcome,remainingSeconds,resyncDelay,clockText,reviewCell,resultLevel,stepIndex} from './staging-panel-policy.mjs';
import {renderBlocks} from './rich-blocks.mjs';
import {asFailure, createOperationJournal, failureMessage, StudentFailure} from './transport.ts';
import './rich-blocks.css';
import StudentResultSheet from './student-result-sheet.tsx';
import type {GroupSummary} from './student-app.tsx';

// "15.0" → "15"; fractional points keep their digits.
const points = (value:string) => String(Number(value));
const testIcon = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 17h5"/></svg>;
const doneIcon = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10"/></svg>;
const refreshIcon = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>;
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
    <p>Har bir savolga {question.choices[0].label}&ndash;{question.choices.at(-1)?.label} variantlaridan birini bosing. Bir variant bir necha marta tanlanishi mumkin.</p>
    <ol className="matching-exam-choices" aria-label={'Umumiy '+question.choices[0].label+'-'+question.choices.at(-1)?.label+' variantlari'}>
      {question.choices.map(choice=><li key={choice.id}><strong>{choice.label}.</strong> <Rich blocks={choice.blocks} port={port}/></li>)}
    </ol>
    {question.items.map((item,i)=><fieldset className="matching-exam-item" key={item.id} disabled={disabled}>
      <legend>{first+i}. <Rich blocks={item.prompt_blocks} port={port}/></legend>
      <div className="matching-picks" role="radiogroup" aria-label={(first+i)+'-savol javobi'}>
        {question.choices.map(choice=>{const on=label(item.id)===choice.id;
          return <button type="button" role="radio" key={choice.id} aria-checked={on} className={on?'on':undefined}
            onClick={()=>selected(item.id,on?null:choice.id)}>{choice.label}</button>;})}
      </div>
    </fieldset>)}
  </section>;
}

function WrittenPage({question,first,answers,queue,disabled,port,changed,save}:{
  question:Extract<MixedQuestion,{type:'written'}>;first:number;answers:MixedAnswer[];
  queue:PendingAnswers;disabled:boolean;port:StagingStudentPort;
  changed(partId:string,values:WrittenValue[]):void;save():void;
}){
  return <section className="matching-exam-block" aria-label={first+'-savol: yozma javob'}>
    <h3>{first}. Yozma javob</h3><Rich blocks={question.prompt_blocks} port={port}/>
    {question.parts.map(p=>{
      const pending=queue.pending(question.id,p.id);
      const saved=answers.find(a=>a.question_id===question.id&&a.item_id===p.id)?.written_values;
      const values=saved??p.fields.map(f=>({field_id:f.id,value:null}));
      return <fieldset disabled={disabled} key={p.id} className="matching-exam-item">
        <legend>{first}({p.label})</legend><Rich blocks={p.prompt_blocks} port={port}/>
        {p.fields.map((f,i)=><label key={f.id}>{f.label||'Javob'}{f.unit?' ('+f.unit+')':''}
          <input type="text" inputMode={f.mode==='number'?'decimal':'text'} maxLength={160}
            value={values[i].value??''} onChange={event=>{
              const value=event.currentTarget.value||null;
              changed(p.id,values.map((v,k)=>k===i?{field_id:f.id,value}:v));
            }} onBlur={()=>{if(pending)save();}}/></label>)}
        <small role="status" className="save-note">{pending?'Saqlanmoqda…':saved?'Saqlandi ✓':''}</small>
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
const testsLoading = <section className="card"><p role="status">Testlar yuklanmoqda…</p></section>;

// Mark icon of a review cell (correct / wrong / blank); the cell itself carries the aria-label.
const CellIcon = ({kind}:{kind:string}) => <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d={kind==='correct'?'M2.5 6.4l2.3 2.3 4.7-5':kind==='wrong'?'M3.2 3.2l5.6 5.6M8.8 3.2L3.2 8.8':'M3 6h6'}/></svg>;
export default function StagingStudentPanel({port,person,groupId=null,onAuthLost,onJoined,ordinaryExams,takeEntryDashboard,onSummary,onFeedbackReady}:{
  groupId?:string|null; takeEntryDashboard?(): EntryGroupDashboard | undefined; onSummary?(summary:GroupSummary|null):void; onFeedbackReady?(person:string|null):void;
  port:StagingStudentPort;person:string;onAuthLost():void;onJoined():Promise<void>;ordinaryExams(groupAssignments?:ReadonlySet<string>):ReactNode;
}) {
  const [dashboard,setDashboard] = useState<PilotDashboard|null>(null);
  const [attempt,setAttempt] = useState<OpenAttempt|null>(null), [result,setResult] = useState<PilotResult|null>(null);
  const [attemptTitle,setAttemptTitle] = useState('');
  const [attemptClosesAt,setAttemptClosesAt]=useState<number|undefined>(undefined),[resultClosesAt,setResultClosesAt]=useState<number|undefined>(undefined);
  const resultScope=useRef<{port:StagingStudentPort;person:string}|null>(null);
  const [resultView,setResultView]=useState<'result'|'analysis'>('result');
  const [resultReadError,setResultReadError]=useState(false), [resultReadRetry,setResultReadRetry]=useState(0);
  const [review,setReview] = useState<AttemptReview|null>(null), [analysis,setAnalysis] = useState<AttemptAnalysis|null>(null), [detail,setDetail] = useState<number|null>(null);
  const [startIntent,setStartIntent] = useState<PilotDashboard['assignments'][number]|null>(null);
  const [questionIndex,setQuestionIndex] = useState(0);
  const [typing,setTyping]=useState(false);
  const [invite,setInvite] = useState(() => readStagingInvite()), [notice,setNotice] = useState(''), [busy,setBusy] = useState(false);
  const [previouslyGrouped,setPreviouslyGrouped] = useState(false);
  const [openGroups,setOpenGroups]=useState<OpenGroupPage|null>(null);
  const [joinIntent,setJoinIntent]=useState<OpenGroup|null>(null);
  // Until the first group answer arrives, "no tests" would be a false statement.
  const [firstLoad,setFirstLoad] = useState(true);
  const [confirm,setConfirm] = useState(false), [needsRead,setNeedsRead] = useState(false);
  const [submitting,setSubmitting] = useState(false);
  // Timer: server time at receipt plus local monotonic elapsed time; the phone's wall clock is not used.
  const [clock,setClock] = useState<{serverNow:number;receivedAt:number}|null>(null), [seconds,setSeconds] = useState<number|null>(null);
  const [syncDue,setSyncDue] = useState(false), [reloadDue,setReloadDue] = useState(false), retries = useRef(0);
  const mounted = useRef(false), lock = useRef(false), dashboardReceived = useRef(0);
  const currentPort=useRef(port);currentPort.current=port;
  const submitAbort=useRef<AbortController|null>(null);
  const attemptRef = useRef<OpenAttempt|null>(null); attemptRef.current = attempt;
  const queueRef=useRef<PendingAnswers|null>(null), inFlight=useRef<PendingAnswers|null>(null);
  const [attempts,setAttempts]=useState(0), retrying=attempts>0;
  const bodyRef = useRef<HTMLDivElement>(null);
  const [journal] = useState(() => {
    try { return createOperationJournal(window.sessionStorage); } catch { return createOperationJournal(); }
  });
  async function command<K extends keyof PilotCommands>(action:K, body:PilotCommands[K][0], retry?:SubmitRetry) {
    // Only digests of the actor and payload are journalled. Persisted retry keys
    // cannot reveal a student's selected answer or invitation.
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([person,action,body])));
    const scope = Array.from(new Uint8Array(bytes),n => n.toString(16).padStart(2,'0')).join('');
    const value = await port.command(action,body,journal.key(scope),retry);
    journal.clear(scope);
    return value;
  }
  function showResult(row:PilotResult,view:'result'|'analysis'='result',closesAt?:number){
    setResultClosesAt(closesAt??dashboard?.assignments.find(a=>a.attemptId===row.attemptId)?.closesAt);
    resultScope.current={port,person};setReview(null);setAnalysis(null);setDetail(null);setResultReadError(false);setResultView(view);setResult(row);
  }
  function closeResult(){resultScope.current=null;setResult(null);setReview(null);setAnalysis(null);setDetail(null);setResultReadError(false);setResultView('result');}
  async function matchingCommand<K extends keyof MixedCommands>(action:K,body:MixedCommands[K][0],retry?:SubmitRetry) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([person,MATCHING_FORMAT,action,body])));
    const scope=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
    const value=await port.mixedCommand(action,body,journal.key(scope),retry);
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
    finally { if (mounted.current) setFirstLoad(false); }
    if (!mounted.current) return;
    dashboardReceived.current = entry?.receivedAt ?? performance.now();
    onFeedbackReady?.(next.feedbackEnabled===true?person:null);
    setPreviouslyGrouped(next.group?.status === 'active');
    if(next.group!==null||next.openGroupsEnabled!==true){setOpenGroups(null);setJoinIntent(null);}
    queueRef.current=null;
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
      : failureMessage(failure,'telegram')));
  }
  async function run(operation:()=>Promise<unknown>, keepNotice = false) {
    if (lock.current) return;
    lock.current = true; setBusy(true); if (!keepNotice) setNotice('');
    try { await operation(); }
    catch (error) { if (mounted.current) fail(error); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  // The header above the list shows the group name and these counts; the panel owns the data.
  useEffect(() => {
    if (!onSummary) return;
    if (!dashboard || dashboard.group?.status !== 'active') { onSummary(null); return; }
    const scores = dashboard.results.map(row => Number(row.percentage)).filter(Number.isFinite);
    onSummary({group:dashboard.group.name, done:dashboard.results.length,
      fresh:dashboard.assignments.filter(row => row.status === 'available' || row.status === 'in_progress').length,
      average:scores.length ? Math.round(scores.reduce((sum,n) => sum+n, 0)/scores.length) : null});
    return () => onSummary(null);
  },[dashboard,onSummary]);
  useEffect(() => {
    mounted.current = true;
    void run(() => refresh(takeEntryDashboard?.()));
    return () => { mounted.current = false; queueRef.current=null; submitAbort.current?.abort(); };
  },[port]);
  // The profile's group changed outside this panel (joined or removed elsewhere): read the group content again.
  // Accepting an invitation here already read it, so the same group causes no second request.
  const seenGroup = useRef(groupId);
  useEffect(() => {
    if (seenGroup.current === groupId) return;
    seenGroup.current = groupId;
    if (dashboard && (dashboard.group?.status === 'active' ? dashboard.group.id : null) !== groupId) void run(() => refresh());
  },[groupId]);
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
  // One editable page per authorized attempt. A waiting page must re-read after handover.
  const scope = attempt ? JSON.stringify([person,attempt.id]) : null;
  const [owner,setOwner] = useState<string|null>(null);
  const [waiting,setWaiting] = useState(false);
  const otherPage = !!(scope && window.navigator.locks && owner!==scope);
  useEffect(()=>{
    if (!scope || !window.navigator.locks) return;
    const manager=window.navigator.locks, name='ua.exam:'+scope;
    const controller=new AbortController();
    const {signal}=controller;
    let release:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;});
    async function acquire() {
      await manager.request(name,{ifAvailable:true},async lock=>{
        if (signal.aborted) return;
        if (!lock) { setWaiting(true); return; }
        setOwner(scope);
        await held;
      });
      if (signal.aborted) return;
      await manager.request(name,{signal},async()=>{
        if (signal.aborted) return;
        retries.current=0;
        setWaiting(false);setNeedsRead(true);setSyncDue(true);setConfirm(false);
        setOwner(scope);
        await held;
      });
    }
    void acquire().catch(()=>{
      if (!signal.aborted) setNotice('Test oynasini ochib bo‘lmadi. Sahifani qayta oching.');
    });
    return ()=>{controller.abort(); release(); setOwner(null); setWaiting(false);};
  },[scope]);
  const timeIsUp = !!attempt && seconds === 0;
  useEffect(() => {
    if (!timeIsUp || otherPage) return;
    setNeedsRead(true); setConfirm(false); setNotice('Vaqt tugadi. Natija tekshirilmoqda…'); retries.current = 0; setSyncDue(true);
  },[timeIsUp,attempt?.id,otherPage]);
  // Re-read the saved state automatically after a failure, when the connection returns and when the app comes back.
  useEffect(() => {
    const delay = resyncDelay(retries.current);
    if (otherPage || (queueRef.current?.size && !needsRead) || !syncDue || !attempt || busy || delay === null) return;
    const timer = setTimeout(() => {
      retries.current += 1;
      void run(async () => {
        const fresh = await readAttempt(attempt.id,attempt.format);
        await adopt(fresh);
        if (fresh.status !== 'in_progress') setNotice('Vaqt tugadi. Natija ro‘yxatda ko‘rinadi.');
      }, true);
    }, delay);
    return () => clearTimeout(timer);
  },[syncDue,attempt?.id,busy,needsRead,attempt,otherPage]);
  useEffect(() => {
    if (!attempt) return;
    const wake = (e:Event) => {
      if (e.type!=='online' && document.visibilityState!=='visible') return;
      retries.current=0;
      if (queueRef.current?.size && !needsRead && !queueRef.current.conflict) setAttempts(0);
      else setSyncDue(true);
    };
    function storage(event:StorageEvent) {
      if (otherPage || !queueRef.current?.changedElsewhere() || event.storageArea!==window.localStorage) return;
      setConfirm(false);setNeedsRead(true);retries.current=0;setSyncDue(true);
    }
    window.addEventListener('storage',storage);
    window.addEventListener('online',wake); document.addEventListener('visibilitychange',wake);
    return () => { window.removeEventListener('storage',storage); window.removeEventListener('online',wake); document.removeEventListener('visibilitychange',wake); };
  },[attempt?.id,needsRead,otherPage]);
  useEffect(() => {
    if (!reloadDue || busy) return;
    setReloadDue(false);
    void run(refresh,true);
  },[reloadDue,busy]);
  async function adopt(data:OpenAttempt, title?:string, closesAt?:number) {
    const next = new PendingAnswers(person,data,queueRef.current ?? undefined);
    // A rejected command must be reviewed before another send, even if the revision is unchanged.
    if (queueRef.current?.conflict && next.size && !next.conflict) next.paused=true;
    queueRef.current=next;
    setAttempts(0);setTyping(false);
    if (data.status !== 'in_progress') {
      if(data.format!==MATCHING_FORMAT||!data.result){await refresh();return;}
      setAttempt(null);setConfirm(false);setNeedsRead(false);setSyncDue(false);
      showResult({...data.result,title:title??attemptTitle},'result',closesAt??attemptClosesAt);
      try {await refresh(undefined,true);}
      catch(error){if(!isTransient(asFailure(error).kind))throw error;setNotice('Natija saqlandi. Ro‘yxatni keyinroq yangilang.');}
      return;
    }
    if (!Array.isArray(data.questions) || !data.questions.length || !Array.isArray(data.answers)) {
      throw new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
    }
    if(attempt?.id!==data.id){setQuestionIndex(0);setAttemptClosesAt(closesAt);}
    else if(closesAt!==undefined)setAttemptClosesAt(closesAt);
    if (title) setAttemptTitle(title);
    setStartIntent(null);
    setClock({serverNow:Number.isSafeInteger(data.serverNow) ? data.serverNow! : Date.now(),receivedAt:performance.now()});
    publish(next); setConfirm(false); setNeedsRead(false); setSyncDue(false); retries.current = 0;
  }
  const feedback = <p role="status">{notice}</p>;
  function publish(queue:PendingAnswers) {
    const next=queue.view;
    attemptRef.current=next;
    setAttempt(next);
  }
  function record(edit:Edit) {
    const queue=queueRef.current;
    if (otherPage || !queue || needsRead || timeIsUp || lock.current || queue.conflict || queue.paused) return;
    queue.record(edit);
    setConfirm(false);
    setNotice('');
    publish(queue);
  }
  function saveChoice(questionId:string,optionId:string) {
    record({questionId,itemId:null,optionId});
  }
  function saveMixed(questionId:string,itemId:string|null,change:{optionId:string|null}) {
    record({questionId,itemId,...change});
  }
  function flushWritten() { setTyping(false); }
  const queue=attempt ? queueRef.current : null;
  const saving=queue?.size ?? 0;
  const blocked=!!(queue?.conflict || queue?.paused);
  const unsaved=saving>0 || blocked;
  useEffect(()=>{
    if (!unsaved || otherPage) return;
    const leave=(event:BeforeUnloadEvent)=>{ event.preventDefault(); event.returnValue=true; };
    window.addEventListener('beforeunload',leave);
    return ()=>window.removeEventListener('beforeunload',leave);
  },[unsaved,otherPage]);
  // One immutable head per attempt. New edits cannot reset the retry limit or drop the head.
  useEffect(()=>{
    if (otherPage || !queue || !saving || blocked || typing || needsRead || timeIsUp || busy || !clock || inFlight.current===queue) return;
    const live=()=>mounted.current && currentPort.current===port && queueRef.current===queue;
    const timer=setTimeout(()=>{
      if (!live() || lock.current || clock.serverNow+performance.now()-clock.receivedAt>=Date.parse(queue.confirmed.deadlineAt)) return;
      inFlight.current=queue;
      void queue.sendNext(port,live).then(()=>{
        if (!live()) return;
        setAttempts(0);
        publish(queue);
      },error=>{
        if (!live()) return;
        if (isTransient(asFailure(error).kind)) setAttempts(n=>n+1);
        else {
          queue.conflict=true;
          fail(error);
          setNeedsRead(true);
          setSyncDue(true);
        }
      }).finally(()=>{
        if (inFlight.current===queue) inFlight.current=null;
      });
    },attempts ? Math.min(resyncDelay(attempts-1) ?? 5000,
      Math.max(250, Date.parse(queue.confirmed.deadlineAt)-clock.serverNow-(performance.now()-clock.receivedAt)-700)) : 0);
    return ()=>clearTimeout(timer);
  },[queue,saving,blocked,typing,needsRead,timeIsUp,busy,clock,attempts,port,attempt,otherPage]);

  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; },[questionIndex,attempt?.id]);
  // Result and analysis are separate views. Fetch only the selected view, once per opening.
  const resultAuthorized=resultScope.current?.port===port&&resultScope.current.person===person;
  const reviewId = resultAuthorized&&resultView==='result' ? result?.attemptId : undefined;
  const analysisId = resultAuthorized&&resultView==='analysis' ? result?.attemptId : undefined;
  useEffect(()=>{if(resultScope.current&&(resultScope.current.port!==port||resultScope.current.person!==person))closeResult();},[port,person]);
  useEffect(() => {
    if(!reviewId||review)return;
    let live=true;const active=()=>live&&mounted.current&&currentPort.current===port;
    command('reviewAttempt',{attemptId:reviewId}).then(value=>{if(active())setReview(value);},
      error=>{if(active()){if(asFailure(error).kind==='auth'||failureOutcome(asFailure(error).kind,false).scopeLost)fail(error);else setResultReadError(true);}});
    return ()=>{live=false;};
  },[reviewId,review,resultReadRetry,port]);
  useEffect(()=>{
    if(!analysisId||analysis)return;
    let live=true;const active=()=>live&&mounted.current&&currentPort.current===port;
    command('attemptAnalysis',{attemptId:analysisId}).then(value=>{if(active())setAnalysis(value);},
      error=>{if(active()){if(asFailure(error).kind==='auth'||failureOutcome(asFailure(error).kind,false).scopeLost)fail(error);else setResultReadError(true);}});
    return ()=>{live=false;};
  },[analysisId,analysis,resultReadRetry,port]);
  // A written answer also saves 1.5 s after typing stops, so text typed just before the time runs out is kept.
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(flushWritten, 1500);
    // Closing or hiding the Mini App would drop the last seconds of typing: save them at once.
    const hidden = () => { if (document.visibilityState === 'hidden') flushWritten(); };
    document.addEventListener('visibilitychange', hidden); window.addEventListener('pagehide', flushWritten);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', flushWritten); };
  },[typing,attempt]);
  if (attempt) {
    const locked = busy || needsRead || timeIsUp || otherPage;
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
        const page = {label:size===1 ? String(first) : first+'–'+(first+size-1), done:!queue?.pending(q.id) && savedByQuestion.get(q.id)===slots};
        first += size; return page;
      });
      count = attempt.scoreCount ?? attempt.questionCount; saved = attempt.answers.filter(answered).length;
      const q = attempt.questions[index];
      body = q.type==='matching' ? <MatchingPage key={q.id} question={q} first={pageFirst} answers={attempt.answers}
          disabled={locked||blocked} port={port} selected={(item,choice)=>saveMixed(q.id,item,{optionId:choice})}/> :
        q.type==='written' ? <WrittenPage question={q} first={pageFirst} answers={attempt.answers} queue={queue!}
          changed={(itemId,writtenValues)=>{setTyping(true);record({questionId:q.id,itemId,writtenValues});}}
          disabled={locked||blocked} port={port} save={flushWritten}/> :
        <fieldset key={q.id} disabled={locked||blocked}><legend><span className="exam-qnum">{pageFirst}-savol</span><Rich blocks={q.prompt_blocks} port={port}/></legend>
          {choiceOptions(q.id, q.options, id=>attempt.answers.some(a=>a.question_id===q.id&&a.item_id===null&&a.choice_id===id), id=>saveMixed(q.id,null,{optionId:id}))}
        </fieldset>;
    } else {
      const answered = new Set(attempt.answers.filter(a=>a.optionId!==null).map(a=>a.questionId));
      pages = attempt.questions.map((q,i)=>({label:String(i+1), done:!queue?.pending(q.id) && answered.has(q.id)}));
      count = attempt.questions.length; saved = answered.size;
      const q = attempt.questions[index], current = attempt.answers.find(a=>a.questionId===q.id);
      body = <fieldset key={q.id} disabled={locked||blocked}><legend><span className="exam-qnum">{index+1}-savol</span><Rich blocks={q.prompt_blocks} port={port}/></legend>
        {choiceOptions(q.id, q.options, id=>current?.optionId===id, id=>saveChoice(q.id,id))}
      </fieldset>;
    }
    const last = index===pages.length-1, ratio = count ? saved/count : 0;
    const color = ratio===1 ? '#173f32' : ratio>=2/3 ? '#1f7449' : ratio>=1/3 ? '#2f8f5b' : '#8cc9a2';
    const go = (i:number) => { flushWritten(); setConfirm(false); setQuestionIndex(i); };
    const submit = () => void run(async () => {
      if (otherPage || !queue || queueRef.current!==queue || queue.size || queue.conflict || queue.paused || needsRead || typing) return;
      if (queue.changedElsewhere()) {
        setConfirm(false);setNeedsRead(true);retries.current=0;setSyncDue(true);
        return;
      }
      const live=()=>mounted.current&&currentPort.current===port&&queueRef.current===queue&&attemptRef.current?.id===attempt.id;
      const beforeDeadline=()=>clock!==null&&clock.serverNow+Math.max(0,performance.now()-clock.receivedAt)<Date.parse(attempt.deadlineAt);
      if(!live())return;
      const expire=()=>{setNeedsRead(true);setConfirm(false);setNotice('Vaqt tugadi. Natija tekshirilmoqda.');retries.current=0;setSyncDue(true);};
      if(!beforeDeadline()){expire();return;}
      const controller=new AbortController();submitAbort.current=controller;
      setSubmitting(true);
      const retry={signal:controller.signal,canRetry:()=>live()&&beforeDeadline()};
      let score:PilotResult;
      try {
        if (attempt.format===MATCHING_FORMAT) { const data=await matchingCommand('submitAttempt',{attemptId:attempt.id},retry);if(live())await adopt(data);return; }
        score=await command('submitAttempt',{attemptId:attempt.id},retry);
      } catch(error){
        if(!live())return;
        if(!isMembershipBusyFailure(error))throw error;
        if(!beforeDeadline())expire();
        else setNotice('Testni yakunlash vaqtincha band. Javoblar saqlangan. Birozdan keyin Yakunlash tugmasini yana bosing.');
        return;
      } finally {
        if(submitAbort.current===controller)submitAbort.current=null;
        if(mounted.current)setSubmitting(false);
      }
      if(!live())return;
      // The score is on screen as soon as the server confirms; reloading the list afterwards cannot take it away.
      setAttempt(null); setConfirm(false); setNeedsRead(false); setSyncDue(false); showResult({...score,title:attemptTitle,attemptId:attempt.id},'result',attemptClosesAt);
      try { await refresh(undefined,true); }
      catch (error) { if (!isTransient(asFailure(error).kind)) throw error; setNotice('Natija saqlandi. Ro‘yxatni keyinroq yangilang.'); }
    });
    if(submitting)return <div className="exam-screen">
      <div className="exam-modal"><div className="exam-submitting" role="status" aria-live="polite" aria-atomic="true">
        <div className="exam-submit-ring" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h9l4 4v14H5V3zM14 3v5h5M8 12h7M8 16h5"/>
          </svg>
        </div>
        <h2>Test yakunlanmoqda…</h2>
        <p>Javoblaringiz tekshirilmoqda. Natija tayyor bo‘lganda shu yerda ko‘rinadi.</p>
      </div></div>
    </div>;
    return <div className="exam-screen">
      <header className="exam-top">
        <div className="exam-progress">
          <div className="exam-progress-line"><span>Savol <strong>{pages[index].label}</strong>/{count}</span>
            <span className={retrying?'save-retry':undefined}>{retrying?'Aloqa yo‘q · qayta urinilmoqda…':saved+' / '+count+' javob'+(saving>0?' · saqlanmoqda…':'')}</span></div>
          <div className="progress-track" role="progressbar" aria-label="Javob berilgan savollar" aria-valuemin={0} aria-valuemax={count} aria-valuenow={saved}>
            <span className="progress-fill" style={{width:Math.max(2,ratio*100)+'%',background:color}}/></div>
        </div>
        {seconds!==null && <strong role="timer" aria-label="Qolgan vaqt" className={'exam-timer'+(seconds<=300?' urgent':'')}>{clockText(seconds)}</strong>}
      </header>
      <div className="exam-body" ref={bodyRef}>
        {notice && <p role="status" className="notice">{notice}</p>}
        {otherPage && <p role="status" className="notice">{waiting
          ? 'Test boshqa oynada ochiq. Shu yerda davom etish uchun avvalgi oynani yoping.'
          : 'Test oynasi tekshirilmoqda…'}</p>}
        {queue?.volatile && saving>0 && <p role="alert">Qurilmada saqlab bo‘lmadi. Javoblar yuborilguncha sahifani yopmang.</p>}
        {blocked && queue ? <p role="alert">Javoblar tasdiqlanmadi. Serverdagini qoldirsangiz, qurilmadagi yuborilmagan o‘zgarishlar bekor qilinadi.
          {queue.paused && <button disabled={locked} onClick={()=>{queue.paused=false;setNotice('');publish(queue);}}>Qayta yuborish</button>}
          <button disabled={locked} onClick={()=>{queue.keepServer();setNotice('');publish(queue);}}>Serverdagini qoldirish</button></p>
          : saving>0 && last && <p role="status">Javoblar saqlangach testni yakunlay olasiz.</p>}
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
        {last ? <button className="primary" disabled={locked||unsaved} onClick={()=>{ flushWritten(); setConfirm(true); }}>Testni yakunlash</button>
          : <button className="primary" onClick={()=>go(index+1)}>Keyingi</button>}
      </div>
      {confirm && <div className="exam-modal"><div role="dialog" aria-modal="true" aria-labelledby="finish-title">
        <h2 id="finish-title">Testni yakunlaysizmi?</h2>
        {notice && <p role="status" className="notice">{notice}</p>}
        <p>{saved} / {count} savolga javob berildi.</p>
        {pages.some(page=>!page.done) ? <div className="exam-missing"><p>Javobsiz savollar:</p>
          {pages.map((page,i)=>page.done ? null : <button type="button" key={i} aria-label={page.label+'-savolga qaytish'} onClick={()=>go(i)}>{page.label}</button>)}</div>
          : <p>Barcha savollarga javob berdingiz.</p>}
        <p className="analysis-unlock-note">{analysisUnlockLabel(attemptClosesAt)}</p>
      <div className="exam-modal-actions"><button className="secondary" disabled={busy} onClick={()=>setConfirm(false)}>Testga qaytish</button>
          <button className="primary" autoFocus disabled={locked||unsaved} onClick={submit}>Yakunlash</button></div>
      </div></div>}
    </div>;
  }
  let resultContent:ReactNode=null;
  const readStatus=(title:string)=><p role="status">{resultReadError?<><span>{title} yuklanmadi. </span><button type="button" className="secondary" onClick={()=>{setResultReadError(false);setResultReadRetry(n=>n+1);}}>Qayta urinish</button></>:title+" yuklanmoqda..."}</p>;
  if (result && resultView==='analysis' && analysis) { const open = detail === null ? null : analysis.items[detail] ?? null, last = analysis.items.length-1, closeSheet = ()=>setDetail(null);
    resultContent = <section className="review-analysis">
    <h2>{result.title || 'Test'}</h2>
    {!open && <><div className="review-card"><div className="review-grid" role="group" aria-label="Savollar tahlili">
      {analysis.items.map((item,index) => { const cell = reviewCell(item.result);
        return <button type="button" key={item.label} className={'review-cell tap '+cell.className+(index===detail?' sel':'')} aria-label={item.label+'-savol, '+cell.word} onClick={()=>setDetail(index)}><b>{item.label}</b><CellIcon kind={cell.className}/></button>; })}</div></div>
    <p className="review-hint">Savolni ko‘rish uchun raqamni bosing</p>
    </>}{open && <div className="analysis-detail"><button type="button" className="back-link" onClick={closeSheet}>‹ Savollar</button>
      <div className="sheet-head"><b id="analysis-title">{open.label}-savol</b><span>{(detail ?? 0)+1} / {analysis.items.length}</span>
        <button type="button" className="sheet-close" aria-label="Yopish" onClick={closeSheet}>×</button></div>
      {open.group_prompt_blocks.length > 0 && <div className="analysis-block"><Rich blocks={open.group_prompt_blocks} port={port}/></div>}
      <div className="analysis-block sheet-q"><Rich blocks={open.prompt_blocks} port={port}/></div>
      <div className="answer-group">
        <div className="answer-row"><span className={'chip '+(open.result==='correct'?'correct':open.result==='wrong'?'wrong':'blank')}>{open.your_answer.label ?? '—'}</span>
          <div><small>Sizning javobingiz</small>{open.your_answer.label===null ? <span>Javob berilmagan</span> : open.your_answer.blocks.length > 0 && <Rich blocks={open.your_answer.blocks} port={port}/>}</div>
          {open.your_answer.label!==null && <span className={'chip tail '+(open.result==='correct'?'correct':'wrong')} aria-label={open.result==='correct'?'to‘g‘ri':'xato'}><CellIcon kind={open.result==='correct'?'correct':'wrong'}/></span>}</div>
        <div className="answer-row"><span className="chip correct">{open.correct_answer.label}</span>
          <div><small>To‘g‘ri javob</small>{open.correct_answer.blocks.length > 0 && <Rich blocks={open.correct_answer.blocks} port={port}/>}</div>
          <span className="chip tail correct" aria-hidden="true"><CellIcon kind="correct"/></span></div></div>
      {open.explanation_blocks.length > 0 && <div className="analysis-explanation"><small>Ustoz izohi</small><Rich blocks={open.explanation_blocks} port={port}/></div>}
      <div className="sheet-nav"><button type="button" className="circle" aria-label="Oldingi savol" disabled={detail === 0} onClick={()=>setDetail(stepIndex(detail!,-1,analysis.items.length))}>‹</button>
        <button type="button" className="primary wide" onClick={()=>detail === last ? closeSheet() : setDetail(stepIndex(detail!,1,analysis.items.length))}>{detail === last ? 'Yopish' : 'Keyingi savol ›'}</button></div>
    </div>}</section>; }
  else if(result && resultView==='analysis'){resultContent=<section className="review-analysis"><h2>{result.title || 'Test'}</h2>{readStatus('Tahlil')}</section>;}
  else if (result) {
    const percent = Math.max(0, Math.min(100, Number(result.percentage) || 0)), shown = Math.round(percent), level = resultLevel(shown);
    const count = (kind:string) => review?.items.filter(item => reviewCell(item.result).className === kind).length ?? 0;
    resultContent = <section className="result-screen">{notice&&feedback}
      <div><p className="result-kicker">Test yakunlandi</p><h2>{result.title}</h2></div>
      <div className={'result-card '+level.className}>
        <div className="result-ring"><svg viewBox="0 0 120 120" role="img" aria-label={'Natija: '+shown+' foiz, '+level.word}>
          <defs><linearGradient id={'ring-'+level.className} x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="g1"/><stop offset="1" className="g2"/></linearGradient></defs>
          <circle className="result-ring-track" cx="60" cy="60" r="50"/><circle className="result-ring-fill" stroke={'url(#ring-'+level.className+')'} cx="60" cy="60" r="50" strokeDasharray="314.2" strokeDashoffset={314.2*(1-percent/100)}/></svg>
          <div><strong>{shown}%</strong></div></div>
        <div className="result-facts"><div><small>To‘plangan ball</small><strong>{points(result.earned)} <em>/ {points(result.maximum)}</em></strong></div>
          <div><span className="result-level"><i/>{level.word}</span></div></div>
      </div>
      {result.attemptId && !review && readStatus('Savollar natijasi')}
      {review && <><div className="review-head"><h3>Savollar</h3><span>{count('correct')} to‘g‘ri · {count('wrong')} xato · {count('blank')} javobsiz</span></div>
        <div className="review-card"><div className="review-grid" role="list" aria-label="Savollar natijasi">
        {review.items.map(item => { const cell = reviewCell(item.result);
          return <span role="listitem" key={item.label} className={'review-cell '+cell.className} aria-label={item.label+'-savol, '+cell.word}><b>{item.label}</b><CellIcon kind={cell.className}/></span>; })}</div>
        <p className="review-legend"><span><i className="correct"/>to‘g‘ri</span><span><i className="wrong"/>xato</span><span><i className="blank"/>javobsiz</span></p></div></>}
      {review?.analysisAvailable!==true && result.analysisAvailable!==true && !dashboard?.results.some(r=>r.attemptId===result.attemptId&&r.analysisAvailable===true) && !(Number.isSafeInteger(resultClosesAt)&&Number.isSafeInteger(dashboard?.serverNow)&&dashboard!.serverNow!>=resultClosesAt!) && <p className="analysis-unlock-note">{analysisUnlockLabel(resultClosesAt)}</p>}
      </section>;
  }
  const resultModal=resultAuthorized&&result&&resultContent?<StudentResultSheet title={resultView==='result'?'Natija':'Tahlil'} onClose={closeResult} contentKey={resultView+'/'+String(detail)}>{resultContent}</StudentResultSheet>:null;
  // After access is revoked the old dashboard is hidden until the new list arrives.
  if (!dashboard && previouslyGrouped && (reloadDue || busy)) return <>{feedback}{testsLoading}</>;
  const grouped = dashboard?.group?.status === 'active';
  const invites = !grouped && !invite ? dashboard?.invites ?? [] : [];
  const canSelfJoin = dashboard?.group===null && dashboard.openGroupsEnabled===true && !invite;
  if (!grouped && !invite && !previouslyGrouped && !invites.length && !canSelfJoin) return <>{notice && feedback}{firstLoad ? testsLoading : ordinaryExams()}{resultModal}</>;
  const assignedAttempts = new Set(dashboard?.assignments.map(exam => exam.attemptId));
  const resultByAttempt = new Map<string,PilotResult>();
  for (const row of dashboard?.results ?? []) {
    const id = row.attemptId;
    if (id !== undefined && !resultByAttempt.has(id)) resultByAttempt.set(id, row);
  }
  // One path for a link invitation and for one listed in the cabinet: the server joins the group, the list is read again.
  const accept = (token:string) => run(async()=>{
    const group = await command('acceptInvite',{token});
    const joined = await refresh();
    if (!mounted.current) return;
    if (joined?.group?.id !== group.id || joined.group.status !== 'active') throw new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
    await onJoined();
    if (!mounted.current) return;
    const url = new URL(location.href); url.searchParams.delete('invite'); history.replaceState(null,'',url);
    setInvite(null); setNotice('Siz «'+joined.group.name+'» guruhiga qo‘shildingiz.');
  });
  const loadOpenGroups = (after:string|null=null) => run(async()=>{
    const page=await port.openGroups(after);
    if(!mounted.current)return;
    setJoinIntent(null);
    setOpenGroups(prior=>after!==null&&prior?{groups:[...prior.groups,...page.groups.filter(group=>!prior.groups.some(g=>g.id===group.id))],nextAfter:page.nextAfter}:page);
  });
  const joinOpenGroup=(group:OpenGroup)=>run(async()=>{
    try {
      const result=await command('joinOpenGroup',{groupId:group.id});
      const joined=await refresh();
      if(!mounted.current)return;
      if(joined?.group?.id!==result.id||joined.group.status!=='active')throw new StudentFailure('protocol','RESPONSE_INVARIANT_FAILED');
      await onJoined();
      if(!mounted.current)return;
      setOpenGroups(null);setJoinIntent(null);setNotice('Siz '+joined.group.name+' guruhiga qo`shildingiz.');
    } catch(error){
      const fault=asFailure(error);
      if(!['NOT_FOUND','GROUP_ARCHIVED','GROUP_MEMBERSHIP_CONFLICT'].includes(fault.code))throw error;
      setOpenGroups(null);setJoinIntent(null);
      const next=await refresh();
      if(!mounted.current)return;
      if(next?.group?.status==='active')await onJoined();
      if(!mounted.current)return;
      setNotice(next?.group?.status==='active'?'Siz allaqachon guruhga biriktirilgansiz. Kabinet yangilandi.':'Bu guruhga hozir qo`shilib bo`lmaydi. Guruhlar ro`yxatini qayta oching.');
    }
  });
  const facts = (exam:PilotDashboard['assignments'][number]) => [exam.subjectName,exam.questionCount && exam.questionCount+' savol',
    exam.durationSeconds && Math.round(exam.durationSeconds/60)+' daqiqa'].filter(Boolean).join(' · ');
  const card = (key:string, title:string, meta:string, badge:ReactNode, body:ReactNode, tone:'new'|'done'|'wait') =>
    <article className="test-card" key={key}>
      <div className="test-card-top"><span className={'test-tile '+tone} aria-hidden="true">{tone==='done'?doneIcon:testIcon}</span>
        <div><h3>{title}</h3>{meta && <span>{meta}</span>}</div>{badge}</div>
      {body}</article>;
  return <><section className="group-tests">{feedback}
    {dashboard && !grouped && !invites.length && <article className="test-card"><h3>{dashboard.group?.name ?? 'Hozircha guruhga biriktirilmagansiz.'}</h3>
      {invite && <button className="primary" disabled={busy} onClick={()=>void accept(invite)}>Taklifni qabul qilish</button>}</article>}
    {invites.map(row => <article className="test-card" key={row.token}><h3>{row.groupName}</h3>
      <p>Ustoz {row.teacherName} sizni guruhga taklif qildi. Taklif {tashkentTime(row.expiresAt)} gacha (Toshkent vaqti) amal qiladi.</p>
      <button className="primary" disabled={busy} onClick={()=>void accept(row.token)}>Taklifni qabul qilish</button></article>)}
    {canSelfJoin && <article className="test-card"><h3>Ochiq guruhlar</h3>
      {!openGroups && <button className="primary" disabled={busy} onClick={()=>void loadOpenGroups()}>Guruhga qo&#96;shilish</button>}
      {openGroups && <>
        <button className="tinted" disabled={busy} onClick={()=>{setOpenGroups(null);setJoinIntent(null);}}>Ro&#96;yxatni yopish</button>
        {openGroups.groups.length===0 && <p>Hozircha ochiq guruh yo&#96;q.</p>}
        {openGroups.groups.map(group=><div className="test-card" key={group.id}><h3>{group.name}</h3>
          <p>{group.subjects.map(s=>s.title).join(', ') || 'Fan belgilanmagan'} | {group.memberCount} a&#96;zo</p>
          {group.description && <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{group.description}</p>}
          {group.teachers.length>0 && <p>{group.teachers.map(t=>t.name+' ('+(group.subjects.find(s=>s.id===t.subjectId)?.title??t.subjectId)+')').join(', ')}</p>}
          {joinIntent?.id===group.id?<><p role="status">{group.name} guruhiga qo&#96;shilishni tasdiqlaysizmi?</p>
            <button className="primary" disabled={busy} onClick={()=>void joinOpenGroup(group)}>Tasdiqlash</button>
            <button className="tinted" disabled={busy} onClick={()=>setJoinIntent(null)}>Bekor qilish</button></>:<button className="primary" disabled={busy} onClick={()=>setJoinIntent(group)}>Tanlash</button>}
        </div>)}
        {openGroups.nextAfter && <button className="tinted" disabled={busy} onClick={()=>void loadOpenGroups(openGroups.nextAfter)}>Yana ko&#96;rsatish</button>}
      </>}
    </article>}
    <div className="section-head">{dashboard && grouped && <h2>Guruh testlari</h2>}
      <button className="refresh-button" disabled={busy} onClick={()=>void run(refresh)}>{refreshIcon}Yangilash</button></div>
    {dashboard && grouped && <>
      {!dashboard.assignments.length && <p className="empty-note">Hozircha sizga guruh testi tayinlanmagan.</p>}
      {dashboard.assignments.map(exam => {
        const result = exam.attemptId === null ? undefined : resultByAttempt.get(exam.attemptId);
        if (exam.status==='available') return card(exam.id,exam.title,facts(exam),<span className="badge new">Yangi</span>,
          <button className="primary" disabled={busy} onClick={()=>setStartIntent(exam)}>Testni boshlash</button>,'new');
        if (exam.status==='in_progress' && exam.attemptId) return card(exam.id,exam.title,facts(exam),<span className="badge going">Davom etmoqda</span>,
          <button className="primary" disabled={busy} onClick={()=>void run(async()=>adopt(await readAttempt(exam.attemptId!,exam.format),exam.title,exam.closesAt))}>Testni davom ettirish</button>,'new');
        if (exam.status==='scheduled' && exam.opensAt !== undefined) return card(exam.id,exam.title,facts(exam),<span className="badge">Kutilmoqda</span>,
          <p className="card-note">{openingLabel(exam.opensAt)}</p>,'wait');
        if (exam.status==='closed') return card(exam.id,exam.title,facts(exam),<span className="badge">Muddati tugagan</span>,
          <p className="card-note">Testni boshlash muddati tugagan.</p>,'wait');
        if (result) return card(exam.id,exam.title,facts(exam),<strong className="card-score">{Math.round(Number(result.percentage)||0)}%</strong>,
          <><span className="score-bar"><span style={{width:Math.max(0,Math.min(100,Number(result.percentage)||0))+'%'}}/></span>
          <div className="card-actions"><button className="secondary" disabled={busy} onClick={()=>showResult(result)}>Natija</button>
          {result.analysisAvailable && result.attemptId && <button className="secondary" disabled={busy} onClick={()=>showResult(result,'analysis')}>Tahlil</button>}</div></>,'done');
        return card(exam.id,exam.title,facts(exam),<span className="badge">Yakunlangan</span>,<p className="card-note">Test yakunlangan.</p>,'done');
      })}
      {dashboard.results.filter(row => row.attemptId === undefined || !assignedAttempts.has(row.attemptId)).map((row,i)=>
        card(row.attemptId ?? row.title ?? `result-${i}`,row.title ?? 'Guruh testi','',<strong className="card-score">{Math.round(Number(row.percentage)||0)}%</strong>,
          <div className="card-actions"><button className="secondary" disabled={busy} onClick={()=>showResult(row)}>Natija</button>
          {row.analysisAvailable && row.attemptId && <button className="secondary" disabled={busy} onClick={()=>showResult(row,'analysis')}>Tahlil</button>}</div>,'done'))}</>}
    </section>
    {startIntent && dashboard && <div className="exam-modal"><div role="dialog" aria-modal="true" aria-labelledby="start-title">
      <h2 id="start-title">Testni boshlaysizmi?</h2>
      <p>Boshlashingiz bilan vaqt ketadi va uni to‘xtatib bo‘lmaydi.</p>
      <dl className="start-facts"><div><dt>Test nomi</dt><dd>{startIntent.title}</dd></div>
        {startIntent.questionCount ? <div><dt>Savollar soni</dt><dd>{startIntent.questionCount} ta</dd></div> : null}
        {startIntent.durationSeconds ? <div><dt>Beriladigan vaqt</dt><dd>{Math.round(startIntent.durationSeconds/60)} daqiqa</dd></div> : null}</dl>
      <div className="exam-modal-actions"><button className="secondary" disabled={busy} onClick={()=>setStartIntent(null)}>Ortga qaytish</button>
        <button className="primary" autoFocus disabled={busy} onClick={()=>void run(async()=>adopt(await (startIntent.format===MATCHING_FORMAT
          ?matchingCommand('startAttempt',{assignmentId:startIntent.id}):command('startAttempt',{assignmentId:startIntent.id})),startIntent.title,startIntent.closesAt))}>Boshlash</button></div>
    </div></div>}
    {/* With invitations listed, an empty "no tests" card would contradict them: an empty set keeps only real exams. */}
    {ordinaryExams(grouped ? new Set(dashboard!.assignments.map(exam => exam.id)) : invites.length ? new Set<string>() : undefined)}{resultModal}</>;
}
