import test, {before, beforeEach, after} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createStagingStudentPort} from '../../apps/mini-app/src/staging-student-port.ts';

// Guruh testi ekrani: serverga tayangan soat, aloqa uzilganda javob berishning davom etishi,
// topshirgandan keyin natijaning yo'qolmasligi, ruxsat yo'qolganda haqiqiy holatning qayta o'qilishi.
// Haqiqiy ekran (jsdom) va soxta server; tashqi tarmoq yo'q.
const {JSDOM} = createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
const ts = createRequire(new URL('../../package.json',import.meta.url))('typescript');
const mini = createRequire(new URL('../../apps/mini-app/package.json',import.meta.url));

const person='person-one', group={id:'g',name:'Fizika',status:'active'}, score={title:'Harakat',attemptId:'a',earned:'1.0',maximum:'1.0',percentage:'100.00'};
const names=['window','document','location','history','navigator','HTMLElement','MutationObserver'];
const originals=new Map();
let dom,hooks,StudentApp,StudentFlow,StudentFailure,createElement,createRoot;
before(async()=>{
  dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://mini.example.org/'});
  dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
  for(const name of names){originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom.window:dom.window[name]});}
  hooks=registerHooks({load(url,context,next){
    if(url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
    if(url.endsWith('.tsx'))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{
      compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText,shortCircuit:true};
    return next(url,context);
  }});
  ({createElement}=mini('react'));({createRoot}=mini('react-dom/client'));
  ({StudentApp}=await import('../../apps/mini-app/src/student-app.tsx'));
  ({StudentFlow}=await import('../../apps/mini-app/src/flow.ts'));
  ({StudentFailure}=await import('../../apps/mini-app/src/transport.ts'));
});
beforeEach(()=>dom.window.localStorage.clear());
after(async()=>{await delay(80);hooks.deregister();dom.window.close();for(const [name,value] of originals){if(value)Object.defineProperty(globalThis,name,value);else delete globalThis[name];}});

const text=()=>document.body.textContent;
async function until(read,ms=6000){for(let i=0;i<ms/10;i++){const found=read();if(found)return found;await delay(10);}throw Error('DOM timeout: '+text());}
const button=label=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===label&&!b.disabled);
const click=async label=>(await until(()=>button(label))).click();
const net=()=>{throw new TypeError('network down');};

// handlers: {dashboard, startAttempt, resumeAttempt, saveAnswer, submitAttempt} -> Response | throws
function mount(t,handlers,{attempt,mixed=false}) {
  document.querySelector('#root').replaceChildren();
  const seen=[],data={role:'student',person_id:person,univeracademy_id:'0123456789',name:'Ali',group,
    assignments:[{id:'assignment',title:'Harakat',attemptId:null,status:'available',...(mixed?{format:'mixed-v1'}:{})}],results:[]};
  const defaults={
    dashboard:()=>Response.json({data}),
    startAttempt:()=>{data.assignments[0].status='in_progress';data.assignments[0].attemptId='a';return Response.json({data:attempt()});},
    resumeAttempt:()=>Response.json({data:attempt()}),
    saveAnswer:body=>Response.json({data:{questionId:body.questionId,optionId:body.optionId,revision:body.expectedRevision+1}}),
    submitAttempt:()=>{data.assignments[0].status='submitted';data.results=[score];return Response.json({data:score});},
  };
  const port=createStagingStudentPort({baseUrl:'https://api.example.org/api/v1',person,current:()=>person,access:fn=>fn('account-proof-in-memory'),...(mixed?{mixedV2:true}:{}),
    fetcher:async req=>{
      const path=new URL(req.url).pathname.split('/').at(-1);seen.push(path);
      const body=path==='dashboard'?undefined:await req.json();
      return (handlers[path]??defaults[path])(body,data);
    }});
  const student={person,activeGroupId:group.id,displayId:'0123456789',firstName:'Ali',lastName:'S',registrationComplete:true};
  const flow=new StudentFlow({stagingPilot:()=>port,profile:async()=>student,exams:async()=>[]});
  flow.patch({screen:'exams',exams:[],student});
  const root=createRoot(document.querySelector('#root'));
  t.after(()=>root.unmount());
  root.render(createElement(StudentApp,{studentFlow:flow,mode:'telegram',stagingPilot:true}));
  return {seen,data,stop:()=>root.unmount()};
}
const questions=[{id:'q',prompt_blocks:[{type:'text',markdown:'Tezlik?'}],options:[{id:'y',blocks:[{type:'text',markdown:'5 m/s'}]}]}];
const attemptAt=(deadline,serverNow)=>()=>({id:'a',status:'in_progress',deadlineAt:new Date(deadline).toISOString(),...(serverNow===undefined?{}:{serverNow}),answers:[],questions});
async function begin(){await click('Testni boshlash');await click('Boshlash');await until(()=>document.querySelector('input[type=radio]'));}
const FUTURE=Date.UTC(2031,0,1,12,0,0); // far from this computer's clock on purpose

test('soat serverning vaqtiga tayanadi: telefon soati noto‘g‘ri bo‘lsa ham qolgan vaqt to‘g‘ri',async t=>{
  mount(t,{},{attempt:attemptAt(FUTURE,FUTURE-125000)});await begin();
  const timer=await until(()=>document.querySelector('[role=timer]'));
  assert.match(timer.textContent,/^02:0[45]$/);
  assert(!text().includes('Vaqt tugadi'));
  assert(!document.querySelector('fieldset').disabled);
});

test('aloqa uzilsa javob yo‘qolmaydi: o‘sha javob o‘zi qayta yuboriladi va saqlanadi, ekran qulflanmaydi',async t=>{
  let saves=0;const bodies=[];
  const {seen}=mount(t,{saveAnswer:body=>{saves++;bodies.push(JSON.stringify(body));if(saves===1)net();return Response.json({data:{questionId:body.questionId,optionId:body.optionId,revision:body.expectedRevision+1}});}},
    {attempt:attemptAt(FUTURE,FUTURE-3600000)});
  await begin();
  document.querySelector('input[type=radio]').click();
  await until(()=>text().includes('qayta urinilmoqda'));
  assert(!document.querySelector('fieldset').disabled,'javob berish ochiq qolishi kerak');
  assert(document.querySelector('input:checked'),'tanlangan javob ko‘rinib turadi');
  await until(()=>saves===2&&!text().includes('qayta urinilmoqda'));
  assert.equal(bodies[0],bodies[1],'aynan o‘sha javob qayta yuboriladi');
  assert(document.querySelector('input:checked'));
  assert(!seen.includes('resumeAttempt'),'qayta o‘qish shart emas');
});

test('yozma javob maydondan chiqmasdan ham yozish to‘xtagach o‘zi saqlanadi (vaqt tugab qolsa ham yo‘qolmaydi)',async t=>{
  const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const written={format:'mixed-v1',id:u(1),status:'in_progress',deadlineAt:new Date(FUTURE).toISOString(),serverNow:FUTURE-3600000,questionCount:1,instructions:[],
    questions:[{id:u(2),position:1,prompt_blocks:[{type:'text',markdown:'Tezlikni toping.'}],type:'written',version:1,
      parts:[{id:u(3),label:'a',prompt_blocks:[{type:'text',markdown:'Javob'}],fields:[{id:u(4),label:'Javob',unit:'m/s',mode:'number'}]}]}],answers:[]};
  const saved=[];
  mount(t,{saveAnswer:body=>{saved.push(body);return Response.json({data:{format:'mixed-v1',question_id:body.questionId,item_id:body.itemId,
    revision:body.expectedRevision+1,written_values:body.writtenValues}});}},{attempt:()=>written,mixed:true});
  await click('Testni boshlash');await click('Boshlash');
  const input=await until(()=>document.querySelector('.exam-card input[type=text]'));
  input.focus();
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,'64');
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(saved.length,0,'har harfda emas, yozish to‘xtagach saqlanadi');
  await until(()=>saved.length===1,4000);
  assert.equal(document.activeElement,input,'o‘quvchi maydondan chiqmagan');
  assert.deepEqual(saved[0].writtenValues,[{field_id:u(4),value:'64'}]);
  await until(()=>text().includes('Saqlandi'));
});

test('Mini App yashirilsa yoki yopilsa yozilgan javob 1,5 soniyani kutmasdan darhol saqlanadi',async t=>{
  const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const written={format:'mixed-v1',id:u(1),status:'in_progress',deadlineAt:new Date(FUTURE).toISOString(),serverNow:FUTURE-3600000,questionCount:1,instructions:[],
    questions:[{id:u(2),position:1,prompt_blocks:[{type:'text',markdown:'Tezlikni toping.'}],type:'written',version:1,
      parts:[{id:u(3),label:'a',prompt_blocks:[{type:'text',markdown:'Javob'}],fields:[{id:u(4),label:'Javob',unit:'m/s',mode:'number'}]}]}],answers:[]};
  const saved=[];
  mount(t,{saveAnswer:body=>{saved.push(body);return Response.json({data:{format:'mixed-v1',question_id:body.questionId,item_id:body.itemId,
    revision:body.expectedRevision+1,written_values:body.writtenValues}});}},{attempt:()=>written,mixed:true});
  await click('Testni boshlash');await click('Boshlash');
  const input=await until(()=>document.querySelector('.exam-card input[type=text]'));
  input.focus();
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,'72');
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  await new Promise(r=>setTimeout(r,50));
  assert.equal(saved.length,0);
  Object.defineProperty(dom.window.document,'visibilityState',{configurable:true,get:()=>'hidden'});
  t.after(()=>{delete dom.window.document.visibilityState;});
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  await until(()=>saved.length===1,600);
  assert.deepEqual(saved[0].writtenValues,[{field_id:u(4),value:'72'}]);
  await new Promise(r=>setTimeout(r,1700));
  assert.equal(saved.length,1,'taymer ikkinchi marta yubormaydi');
});
test('holat o‘zgargan xatoda (conflict) javob berish avval qayta o‘qilguncha qulflanadi',async t=>{
  let reads=0;
  const {seen}=mount(t,{saveAnswer:()=>Response.json({error:{code:'REVISION_CONFLICT',request_id:'r'}},{status:409}),
    resumeAttempt:()=>{reads++;return Response.json({data:attemptAt(FUTURE,FUTURE-3600000)()});}},{attempt:attemptAt(FUTURE,FUTURE-3600000)});
  await begin();
  document.querySelector('input[type=radio]').click();
  await until(()=>text().includes('Javob holati o‘zgargan'));
  assert(document.querySelector('fieldset').disabled);
  await until(()=>reads>=1 && button('Qayta yuborish'));
  assert.equal(button('Testni yakunlash'),undefined);
  await click('Serverdagini qoldirish');
  await until(()=>!document.querySelector('fieldset').disabled);
  assert.equal(seen.filter(x=>x==='saveAnswer').length,1);
  assert(seen.includes('resumeAttempt'));
});

test('yakunlash javobini kutganda ikkinchi marta topshirib bo‘lmaydi va ball avtomatik chiqadi',async t=>{
  const reply=Promise.withResolvers();
  const {seen}=mount(t,{submitAttempt:()=>reply.promise},{attempt:attemptAt(FUTURE,FUTURE-3600000)});
  await begin();
  await click('Testni yakunlash');await click('Yakunlash');
  await until(()=>text().includes('Test yakunlanmoqda'));
  assert(document.querySelector('.exam-submitting[role=status]'));
  assert.equal(document.querySelector('.exam-screen button'),null);
  await until(()=>seen.includes('submitAttempt'));
  assert.equal(seen.filter(x=>x==='submitAttempt').length,1);
  reply.resolve(Response.json({data:score}));
  await until(()=>text().includes('100%'));
  assert.equal(document.querySelector('.exam-submitting'),null);
});

test('topshirilgandan keyin ro‘yxatni yangilash uzilsa ham natija ekranda qoladi',async t=>{
  let dashboards=0;
  mount(t,{dashboard:(_,data)=>{if(++dashboards>=2)net();return Response.json({data});}},{attempt:attemptAt(FUTURE,FUTURE-3600000)});
  await begin();
  document.querySelector('input[type=radio]').click();await until(()=>!text().includes('saqlanmoqda'));
  await click('Testni yakunlash');await click('Yakunlash');
  await until(()=>text().includes('100%'));
  await until(()=>text().includes('Natija saqlandi'));
  assert(text().includes('100%'));
});

test('ruxsat yo‘qolsa test yashiriladi, sababi aytiladi va haqiqiy holat qayta o‘qiladi',async t=>{
  let dashboards=0;
  const reload=Promise.withResolvers();
  const {seen}=mount(t,{dashboard:async(_,data)=>{if(++dashboards>1)await reload.promise;return Response.json({data});},
    saveAnswer:()=>Response.json({error:{code:'EXAM_ACCESS_REVOKED',request_id:'r'}},{status:403})},{attempt:attemptAt(FUTURE,FUTURE-3600000)});
  await begin();
  const before=dashboards;
  document.querySelector('input[type=radio]').click();
  await until(()=>!document.querySelector('input[type=radio]'));
  await until(()=>dashboards>before);
  await until(()=>text().includes('Bu testga kirish huquqingiz yopilgan.'));
  assert(!text().includes('Hozircha test yo‘q'));
  assert(text().includes('Testlar yuklanmoqda'));
  reload.resolve();
  await until(()=>!text().includes('Testlar yuklanmoqda'));
  assert(!text().includes('Hozircha test yo‘q'));
  assert(seen.filter(p=>p==='dashboard').length>=2);
});

test('vaqt tugasa test qulflanadi, natija avtomatik tekshiriladi va ro‘yxatga qaytiladi',async t=>{
  const {seen}=mount(t,{resumeAttempt:(_,data)=>{data.assignments[0].status='expired';return Response.json({data:{id:'a',status:'expired',deadlineAt:new Date(FUTURE).toISOString(),answers:[],questions:[]}});}},
    {attempt:attemptAt(FUTURE,FUTURE-600)});
  await begin();
  await until(()=>document.querySelector('fieldset')?.disabled||text().includes('Vaqt tugadi'));
  await until(()=>seen.includes('resumeAttempt'));
  await until(()=>!document.querySelector('input[type=radio]')&&text().includes('Vaqt tugadi'),8000);
  assert(text().includes('Test yakunlangan.'));
});

test('oddiy ro‘yxat yuklanmasa "Hozircha test yo‘q" emas, haqiqiy sabab aytiladi',async t=>{
  const student={person,displayId:'0123456789',firstName:'Ali',lastName:'S',registrationComplete:true};
  let fail=true;
  const flow=new StudentFlow({profile:async()=>student,exams:async()=>{if(fail)throw new StudentFailure('forbidden','FORBIDDEN');return [];}});
  flow.patch({screen:'exams',exams:[],student});
  document.querySelector('#root').replaceChildren();
  const root=createRoot(document.querySelector('#root'));t.after(()=>root.unmount());
  root.render(createElement(StudentApp,{studentFlow:flow,mode:'telegram',stagingPilot:false}));
  await until(()=>text().includes('Hozircha test yo‘q'));              // xato bo‘lmaganda oddiy bo‘sh ro‘yxat
  await click('Testlar ro‘yxatini yangilash');
  await until(()=>text().includes('Testlar ro‘yxati yangilanmadi'));
  assert(!text().includes('Hozircha test yo‘q'));
  fail=false;await click('Testlar ro‘yxatini yangilash');
  await until(()=>text().includes('Hozircha test yo‘q'));
});

const active=attemptAt(FUTURE,FUTURE-3600000);
const pendingKeys=()=>Object.keys(dom.window.localStorage).filter(k=>k.startsWith('ua.pending.'));
const choose=()=>document.querySelector('input[type=radio]').click();
test('offline choice survives remount and blocks submission until the exact receipt arrives',async t=>{
  const first=mount(t,{saveAnswer:net},{attempt:active});
  await begin();choose();
  await until(()=>text().includes('qayta urinilmoqda'));
  assert.equal(button('Testni yakunlash'),undefined);
  const [key]=pendingKeys();
  const raw=dom.window.localStorage.getItem(key);
  assert.ok(raw && !/account-proof|Tezlik|5 m/.test(raw));
  first.stop();
  const gate=Promise.withResolvers();
  const second=mount(t,{saveAnswer:()=>gate.promise},{attempt:active});
  await begin();await until(()=>second.seen.includes('saveAnswer'));
  assert.ok(document.querySelector('input:checked'));
  assert.equal(button('Testni yakunlash'),undefined);
  assert.equal(dom.window.localStorage.getItem(key),raw);
  assert.ok(!second.seen.includes('submitAttempt'));
  gate.resolve(Response.json({data:{questionId:'q',optionId:'y',revision:1}}));
  await until(()=>button('Testni yakunlash'));
  assert.deepEqual(pendingKeys(),[]);
  await click('Testni yakunlash');await click('Yakunlash');
  await until(()=>text().includes('100%'));
});
test('lost receipt is reconciled without submitting a duplicate edit',async t=>{
  const first=mount(t,{saveAnswer:net},{attempt:active});
  await begin();choose();await until(()=>text().includes('qayta urinilmoqda'));first.stop();
  const second=mount(t,{},{attempt:()=>({...active(),answers:[{questionId:'q',optionId:'y',revision:1}]})});
  await begin();await until(()=>button('Testni yakunlash'));
  assert.ok(document.querySelector('input:checked'));
  assert.deepEqual(pendingKeys(),[]);assert.ok(!second.seen.includes('saveAnswer'));
});
test('written answer survives page exit before blur and debounce',async t=>{
  const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const written={format:'mixed-v1',id:u(1),status:'in_progress',deadlineAt:new Date(FUTURE).toISOString(),serverNow:FUTURE-3600000,questionCount:1,instructions:[],
    questions:[{id:u(2),position:1,prompt_blocks:[{type:'text',markdown:'Tezlikni toping.'}],type:'written',version:1,
      parts:[{id:u(3),label:'a',prompt_blocks:[{type:'text',markdown:'Javob'}],fields:[{id:u(4),label:'Javob',unit:'m/s',mode:'number'}]}]}],answers:[]};

  const props={attempt:()=>written,mixed:true};
  const first=mount(t,{saveAnswer:net},props);
  await click('Testni boshlash');await click('Boshlash');
  const input=await until(()=>document.querySelector('.exam-card input[type=text]'));
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value').set.call(input,'72');
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(pendingKeys().length,1);
  first.stop();
  const saved=[];
  mount(t,{saveAnswer:body=>{saved.push(body);return Response.json({data:{format:'mixed-v1',question_id:body.questionId,item_id:body.itemId,
    revision:body.expectedRevision+1,written_values:body.writtenValues}});}},props);
  await click('Testni boshlash');await click('Boshlash');
  await until(()=>text().includes('Saqlandi'));
  assert.equal(document.querySelector('.exam-card input').value,'72');
  assert.equal(saved.length,1);assert.equal(saved[0].writtenValues[0].value,'72');
  assert.deepEqual(pendingKeys(),[]);
});

test('a second page waits for ownership and reloads the authorized attempt before editing',async t=>{
  let grant;
  const nav=window.navigator;
  Object.defineProperty(nav,'locks',{configurable:true,value:{
    request:async(name,opts,callback)=>{
      assert.match(name,/ua\.exam:/);
      if(opts.ifAvailable) return callback(null);
      return new Promise(resolve=>{grant=()=>resolve(callback({name}));});
    },
  }});
  t.after(()=>{delete nav.locks;});
  const {seen}=mount(t,{},{attempt:active});
  await begin();
  await until(()=>text().includes('Test boshqa oynada ochiq'));
  assert(document.querySelector('fieldset').disabled);
  assert.equal(button('Testni yakunlash'),undefined);
  assert(!seen.includes('submitAttempt'));
  grant();
  await until(()=>seen.includes('resumeAttempt')&&!document.querySelector('fieldset').disabled);
  choose();
  await until(()=>seen.includes('saveAnswer')&&button('Testni yakunlash'));
});
test('stale confirmation cannot bypass a pending edit in another window without Web Locks',async t=>{
  const {PendingAnswers}=await import('../../apps/mini-app/src/pending-answers.ts');
  const {seen}=mount(t,{},{attempt:active});
  await begin();await click('Testni yakunlash');
  await until(()=>button('Yakunlash'));
  const other=new PendingAnswers(person,active());
  other.record({questionId:'q',itemId:null,optionId:'y'});
  await click('Yakunlash');
  await until(()=>seen.includes('resumeAttempt'));
  assert.ok(!seen.includes('submitAttempt'));
  await until(()=>seen.includes('saveAnswer')&&button('Testni yakunlash'));
  assert.ok(document.querySelector('input:checked'));
});

test('ordinary test restores a pending choice only for the same student and generation',async()=>{
  const a={...active(),assignmentId:'exam',generation:2,answers:{},deadline:new Date(FUTURE).toISOString(),
    serverTime:new Date(FUTURE-60000).toISOString()};
  let submitted=0;
  const open=async (who,generation=2)=>{
    const flow=new StudentFlow({save:async()=>{throw new StudentFailure('offline','NETWORK_ERROR');},submit:async()=>{submitted++;}});
    flow.patch({student:{person:who},exam:{id:'exam'}});
    await flow.adopt({...a,generation});
    return flow;
  };
  await (await open(person)).choose('q','y');
  assert.equal((await open('other')).state.draft,null);
  assert.equal((await open(person,3)).state.draft,null);
  const restored=await open(person);
  assert.deepEqual(restored.state.draft,{questionId:'q',optionId:'y'});
  await restored.submit();assert.equal(submitted,0);
  restored.keepSaved();
  assert.equal((await open(person)).state.draft,null);
});

test('matching answer is scoped to its item and retries the same request key',async()=>{
  const {PendingAnswers}=await import('../../apps/mini-app/src/pending-answers.ts');
  const a={...active(),format:'mixed-v1',questions:[{id:'q',type:'matching',items:[{id:'i'}],choices:[{id:'y'}]}]};
  const q=new PendingAnswers(person,a);
  q.record({questionId:'q',itemId:'i',optionId:'y'});
  let key;
  await assert.rejects(q.sendNext({mixedCommand:async(_,body,k)=>{key=k;net();}},()=>true));
  const restored=new PendingAnswers(person,a);
  assert.equal(restored.view.answers[0].choice_id,'y');
  await restored.sendNext({mixedCommand:async(_,body,k)=>{
    assert.equal(k,key);assert.equal(body.itemId,'i');assert.equal(body.optionId,'y');
  }},()=>true);
  assert.equal(restored.size,0);
  assert.deepEqual(pendingKeys(),[]);
});
test('denied device storage warns, stays blocked and retries in memory when online',async t=>{
  const proto=dom.window.Storage.prototype;
  const original=proto.setItem;
  proto.setItem=function(key,value){if(key.startsWith('ua.pending.'))throw Error('quota');return original.call(this,key,value);};
  t.after(()=>{proto.setItem=original;});
  let online=false;
  mount(t,{saveAnswer:()=>online?Response.json({data:{questionId:'q',optionId:'y',revision:1}}):net()},{attempt:active});
  await begin();choose();await until(()=>text().includes('qayta urinilmoqda'));
  assert.match(text(),/sahifani yopmang/);assert.equal(button('Testni yakunlash'),undefined);
  online=true;window.dispatchEvent(new window.Event('online'));
  await until(()=>button('Testni yakunlash'));assert.ok(document.querySelector('input:checked'));
});
test('draft scope, ordered revisions, corrupted state and terminal attempts',async()=>{
  const {PendingAnswers}=await import('../../apps/mini-app/src/pending-answers.ts');
  const a=active(), edit={questionId:'q',itemId:null,optionId:'y'};
  a.questions=[{...questions[0],options:[...questions[0].options,{id:'z'}]}];
  const q=new PendingAnswers(person,a);q.record(edit);
  const gate=Promise.withResolvers();
  const first=q.sendNext({command:()=>gate.promise},()=>true);
  q.record({...edit,optionId:'z'});q.record(edit);q.record({...edit,optionId:'z'});
  assert.equal(q.size,2);
  gate.resolve({...edit,revision:1});await first;
  assert.equal(q.view.answers[0].optionId,'z');
  assert.equal(new PendingAnswers('other',a).size,0);
  assert.equal(new PendingAnswers(person,{...a,id:'other'}).size,0);
  const restored=new PendingAnswers(person,q.confirmed);
  assert.equal(restored.size,1);
  await assert.rejects(restored.sendNext({command:async()=>({...edit,revision:2})},()=>true));
  assert.equal(restored.size,1);
  assert.ok(new PendingAnswers(person,{...a,answers:[{...edit,revision:2}]}).conflict);
  dom.window.localStorage.setItem(pendingKeys()[0],'[{}]');
  assert.ok(new PendingAnswers(person,a).conflict);
  new PendingAnswers(person,{...a,status:'expired'});
  assert.deepEqual(pendingKeys(),[]);
});
