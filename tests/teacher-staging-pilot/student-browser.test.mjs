import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire,registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {createStagingStudentPort} from '../../apps/mini-app/src/staging-student-port.ts';

const {JSDOM} = createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
const ts = createRequire(new URL('../../package.json',import.meta.url))('typescript');
const mini = createRequire(new URL('../../apps/mini-app/package.json',import.meta.url));

test('normal ready StudentApp accepts a scoped invitation and saves and submits a rich group test',async t=>{
  const token='grp_'+'x'.repeat(32), person='person-one';
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://mini.example.org/?invite='+token});
  let mountedRoot;
  // JSDOM implements dialog markup but omits the native close method.
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  const originals=new Map();
  for(const name of ['window','document','location','history','navigator','HTMLElement','MutationObserver']){
    originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom.window:dom.window[name]});
  }
  const hooks=registerHooks({load(url,context,next){
    if(url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
    if(url.endsWith('.tsx'))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{
      compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}
    }).outputText,shortCircuit:true};
    return next(url,context);
  }});
  t.after(async()=>{mountedRoot?.unmount();await delay(20);hooks.deregister();dom.window.close();for(const [name,value] of originals){if(value)Object.defineProperty(globalThis,name,value);else delete globalThis[name];}});
  const {createElement}=mini('react'),{createRoot}=mini('react-dom/client');
  const {StudentApp}=await import('../../apps/mini-app/src/student-app.tsx');
  const {StudentFlow}=await import('../../apps/mini-app/src/flow.ts');
  const group={id:'g',name:'Fizika',status:'active'}, score={title:'Harakat',attemptId:'a',earned:'1.0',maximum:'1.0',percentage:'100.00'};
  const data={role:'student',person_id:person,univeracademy_id:'0123456789',name:'Ali',group:null,assignments:[],results:[]};
  const testAttempt={id:'a',status:'in_progress',deadlineAt:new Date(Date.now()+60000).toISOString(),answers:[],questions:[{
    id:'q',prompt_blocks:[{type:'text',markdown:'Tezlik?'},{type:'formula',latex:'v=s/t',display:'inline'}],
    options:[{id:'y',blocks:[{type:'text',markdown:'5 m/s'}]}],
  },{id:'q2',prompt_blocks:[{type:'text',markdown:'Ikkinchi savol'}],options:[{id:'z',blocks:[{type:'text',markdown:'Soniyalar'}]}]}]};
  const seen=[],submitKeys=[];let dashboardReply=()=>Response.json({data});
  const port=createStagingStudentPort({baseUrl:'https://api.example.org/api/v1',person,current:()=>person,access:fn=>fn('account-proof-in-memory'),
    fetcher: async req=>{
      const path=new URL(req.url).pathname.split('/').at(-1);seen.push(path);assert.equal(req.headers.get('authorization'),'Bearer account-proof-in-memory');
      if(path==='dashboard')return dashboardReply();
      const body=await req.json();assert(req.headers.get('Idempotency-Key'));
      if(path==='acceptInvite'){assert.deepEqual(body,{token});data.group=group;data.assignments=[{id:'assignment',title:'Harakat',attemptId:null,status:'available'}];return Response.json({data:group});}
      if(path==='startAttempt'){data.assignments[0].status='in_progress';data.assignments[0].attemptId='a';return Response.json({data:testAttempt});}
      if(path==='resumeAttempt')return Response.json({data:testAttempt});
      if(path==='saveAnswer'){assert.deepEqual(body,{attemptId:'a',questionId:'q',optionId:'y',expectedRevision:0});const row={questionId:'q',optionId:'y',revision:1};testAttempt.answers=[row];return Response.json({data:row});}
      assert.equal(path,'submitAttempt');submitKeys.push(req.headers.get('Idempotency-Key'));
      if(submitKeys.length<=4)return Response.json({error:{code:'MEMBERSHIP_BUSY'}},{status:409});
      data.assignments[0].status='submitted';data.results=[score];return Response.json({data:score});
    }});
  const student=()=>({person,activeGroupId:data.group?.id??null,displayId:'0123456789',firstName:'Ali',lastName:'S',registrationComplete:true});
  const flow=new StudentFlow({stagingPilot:expected=>{assert.equal(expected,person);return port},profile:async()=>student(),exams:async()=>[ordinary,overlap]});
  const ordinary={id:'ordinary',title:'Oddiy imtihon',group:'Fan',count:4,durationLabel:'5 daqiqa'};
  const overlap={...ordinary,id:'assignment',title:'Oddiy manbada ham mavjud'};
  flow.patch({screen:'exams',exams:[ordinary,overlap],student:student()});
  const root=createRoot(document.querySelector('#root'));
  mountedRoot=root;
  root.render(createElement(StudentApp,{studentFlow:flow,mode:'telegram',stagingPilot:true}));
  async function until(read){for(let i=0;i<250;i++){const found=read();if(found)return found;await delay(10);}throw Error('Student DOM timeout: '+document.body.textContent);}
  const button=label=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===label&&!b.disabled);
  const click=async label=>(await until(()=>button(label))).click();
  await until(()=>button('Taklifni qabul qilish'));
  assert(document.body.textContent.includes(ordinary.title));
  assert(document.body.textContent.includes(overlap.title));
  assert(!button('Testni boshlash'));
  await click('Taklifni qabul qilish');await until(()=>button('Testni boshlash'));
  assert(document.body.textContent.includes(ordinary.title));
  assert(!document.body.textContent.includes(overlap.title));
  await click('Testni boshlash');
  assert(!seen.includes('startAttempt'));await click('Ortga qaytish');await click('Testni boshlash');await click('Boshlash');
  await until(()=>document.querySelector('math'));assert(!location.search.includes('invite'));
  (await until(()=>document.querySelector('input[type=radio]'))).click();
  // The choice shows at once and is saved in the background; the screen does not lock.
  assert(document.querySelector('input:checked'));assert(!document.querySelector('fieldset').disabled);
  await until(()=>seen.includes('saveAnswer')&&!document.body.textContent.includes('saqlanmoqda'));
  assert.equal(document.querySelectorAll('fieldset').length,1);
  assert(!document.querySelector('nav[aria-label="Savollar"]'),'question map only on the last question');
  assert(!button('Testni yakunlash'),'finish only on the last question');
  await click('Keyingi');await until(()=>document.body.textContent.includes('Ikkinchi savol'));
  assert(!document.querySelector('math'));assert(document.querySelector('[aria-label="2-savol, javobsiz"]'));
  document.querySelector('[aria-label="1-savol, javob saqlangan"]').click();await until(()=>document.querySelector('input:checked'));
  await click('Keyingi');
  await click('Testni yakunlash');assert(!seen.includes('submitAttempt'));
  assert(document.querySelector('[aria-label="2-savolga qaytish"]'),'unanswered questions are listed');
  await click('Testga qaytish');assert(!seen.includes('submitAttempt'));await click('Testni yakunlash');await click('Yakunlash');
  await until(()=>document.body.textContent.includes('Testni yakunlash vaqtincha band')&&button('Yakunlash'));
  assert.equal(submitKeys.length,4);assert.equal(new Set(submitKeys).size,1);
  assert(document.querySelector('[aria-label="1-savol, javob saqlangan"]'));
  await click('Yakunlash');
  await until(()=>document.body.textContent.includes('100%'));
  assert.equal(submitKeys.length,5);assert.equal(new Set(submitKeys).size,1);
  assert(!document.body.textContent.includes('Sinov hisobiga'));
  assert(!button('Kabinetga qaytish'));
  (await until(()=>document.querySelector('dialog[open] [aria-label="Oynani yopish"]'))).click();
  await until(()=>!document.querySelector('dialog.student-result-sheet[open]'));
  dashboardReply=()=>Response.json({data:{...data,person_id:'another',group:{...group,name:'Begona guruh'}}});
  await click('Yangilash');await until(()=>document.body.textContent.includes(overlap.title));
  assert(!document.body.textContent.includes('Begona guruh'));
  assert(!button('Testni boshlash'));
  // An ID-enrolled student discovers the group directly, without the invitation in the URL.
  dashboardReply=()=>Response.json({data});
  await click('Yangilash');
  await until(()=>document.body.textContent.includes('Guruh testlari'));
  assert(!document.body.textContent.includes(overlap.title));
  assert(document.body.textContent.includes(ordinary.title));
  // Removing membership drops group content and restores overlapping ordinary exam IDs.
  dashboardReply=()=>Response.json({data:{...data,group:null}});
  await click('Yangilash');
  await until(()=>document.body.textContent.includes(overlap.title));
  assert(!document.body.textContent.includes('Guruhim'));
  assert(!document.body.textContent.includes('Harakat'));
  const before=seen.length;
  data.group=null;
  await click('Testlar ro‘yxatini yangilash');await delay(50);
  assert.equal(seen.length,before,'ordinary refresh of an ungrouped student never probes the pilot');
  data.group=group;
  dashboardReply=()=>Response.json({data});
  await click('Testlar ro‘yxatini yangilash');await until(()=>document.body.textContent.includes('Guruh testlari'));
  assert(!location.search.includes('invite'));
});

test('a student without a group sees a bot invitation in the cabinet and accepts it there, without the Telegram link',async t=>{
  const token='grp_'+'k'.repeat(32), other='grp_'+'m'.repeat(32), person='person-two';
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://mini.example.org/'});
  let mountedRoot;
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  const originals=new Map();
  for(const name of ['window','document','location','history','navigator','HTMLElement','MutationObserver']){
    originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom.window:dom.window[name]});
  }
  const hooks=registerHooks({load(url,context,next){
    if(url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
    if(url.endsWith('.tsx'))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{
      compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}
    }).outputText,shortCircuit:true};
    return next(url,context);
  }});
  t.after(async()=>{mountedRoot?.unmount();await delay(20);hooks.deregister();dom.window.close();for(const [name,value] of originals){if(value)Object.defineProperty(globalThis,name,value);else delete globalThis[name];}});
  const {createElement}=mini('react'),{createRoot}=mini('react-dom/client');
  const {StudentApp}=await import('../../apps/mini-app/src/student-app.tsx');
  const {StudentFlow}=await import('../../apps/mini-app/src/flow.ts');
  const group={id:'g2',name:'Fizika 1-guruh',status:'active'};
  const expiresAt=Date.now()+3600000;
  const data={role:'student',person_id:person,univeracademy_id:'0123456780',name:'Vali',group:null,assignments:[],results:[],
    invites:[{token,groupName:'Fizika 1-guruh',teacherName:'Oybek Mominov',expiresAt},{token:other,groupName:'Matematika',teacherName:'Ustoz M',expiresAt}]};
  const seen=[];
  const port=createStagingStudentPort({baseUrl:'https://api.example.org/api/v1',person,current:()=>person,access:fn=>fn('proof'),
    fetcher: async req=>{
      const path=new URL(req.url).pathname.split('/').at(-1);seen.push(path);
      if(path==='dashboard')return Response.json({data});
      const body=await req.json();
      assert.equal(path,'acceptInvite');assert.deepEqual(body,{token},'the chosen card\'s invitation is accepted');
      data.group=group;delete data.invites;data.assignments=[{id:'as',title:'Mexanika',attemptId:null,status:'available'}];
      return Response.json({data:group});
    }});
  const student=()=>({person,activeGroupId:data.group?.id??null,displayId:'0123456780',firstName:'Vali',lastName:'S',registrationComplete:true});
  const flow=new StudentFlow({stagingPilot:()=>port,profile:async()=>student(),exams:async()=>[]});
  flow.patch({screen:'exams',exams:[],student:student()});
  const root=createRoot(document.querySelector('#root'));mountedRoot=root;
  root.render(createElement(StudentApp,{studentFlow:flow,mode:'telegram',stagingPilot:true}));
  async function until(read){for(let i=0;i<250;i++){const found=read();if(found)return found;await delay(10);}throw Error('Student DOM timeout: '+document.body.textContent);}
  await until(()=>document.body.textContent.includes('Ustoz Oybek Mominov sizni guruhga taklif qildi'));
  assert(document.body.textContent.includes('Matematika'),'every open invitation is listed');
  assert(!document.body.textContent.includes('Hozircha test yo‘q'));
  const cards=[...document.querySelectorAll('article')].filter(a=>a.textContent.includes('taklif qildi'));
  assert.equal(cards.length,2);
  cards.find(a=>a.textContent.includes('Fizika 1-guruh')).querySelector('button').click();
  await until(()=>document.body.textContent.includes('Siz «Fizika 1-guruh» guruhiga qo‘shildingiz.'));
  await until(()=>document.body.textContent.includes('Guruh testlari')&&document.body.textContent.includes('Mexanika'));
  assert(!document.body.textContent.includes('taklif qildi'),'the invitations disappear once the student has a group');
  assert.equal(seen.filter(p=>p==='acceptInvite').length,1);
});

test('open groups are fetched only on demand, paginated, confirmed, and refreshed without replacing the account',async t=>{
  const person='open-group-student', id='00000000-0000-4000-8000-000000000001', next='00000000-0000-4000-8000-000000000002';
  const dom=new JSDOM('<div id="root"></div>',{url:'https://mini.example.org/'});
  dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
  const originals=new Map();
  for(const name of ['window','document','location','history','navigator','HTMLElement','MutationObserver']){
    originals.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom.window:dom.window[name]});
  }
  const hooks=registerHooks({load(url,context,nextHook){
    if(url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
    if(url.endsWith('.tsx'))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{
      compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}
    }).outputText,shortCircuit:true};
    return nextHook(url,context);
  }});
  const {createElement}=mini('react'),{createRoot}=mini('react-dom/client');
  const {StudentApp}=await import('../../apps/mini-app/src/student-app.tsx');
  const {StudentFlow}=await import('../../apps/mini-app/src/flow.ts');
  const root=createRoot(document.querySelector('#root'));
  t.after(async()=>{root.unmount();await delay(20);hooks.deregister();dom.window.close();for(const [name,value] of originals){if(value)Object.defineProperty(globalThis,name,value);else delete globalThis[name];}});
  const data={role:'student',person_id:person,univeracademy_id:'0123456780',name:'Vali',group:null,assignments:[],results:[],openGroupsEnabled:true};
  const row={id,name:'Mexanika',subjects:[{id:'physics',title:'Fizika'}],teachers:[{name:'Ustoz Ali',subjectId:'physics'}],memberCount:2,description:'9-sinf <img src=x onerror=alert(1)> uchun'};
  const seen=[];let joins=0;
  const port=createStagingStudentPort({baseUrl:'https://api.example.org/api/v1',person,current:()=>person,access:fn=>fn('proof'),
    fetcher:async req=>{
      const url=new URL(req.url), path=url.pathname.split('/').at(-1);seen.push(path+url.search);
      if(path==='dashboard')return Response.json({data});
      if(path==='open-groups')return Response.json({data:{groups:url.search?[]:[row],nextAfter:url.search?null:next}});
      assert.equal(path,'joinOpenGroup');assert.deepEqual(await req.json(),{groupId:id});assert(req.headers.get('idempotency-key'));joins++;
      if(joins===1)return Response.json({error:{code:'NOT_FOUND'}},{status:404});
      data.group={id,name:row.name,status:'active'};data.assignments=[{id:'assignment',title:'Faol test',attemptId:null,status:'available'}];
      return Response.json({data:data.group});
    }});
  const student=()=>({person,activeGroupId:data.group?.id??null,displayId:'0123456780',firstName:'Vali',lastName:'S',registrationComplete:true});
  const flow=new StudentFlow({stagingPilot:()=>port,profile:async()=>student(),exams:async()=>[]});
  flow.patch({screen:'exams',exams:[],student:student()});
  root.render(createElement(StudentApp,{studentFlow:flow,mode:'telegram',stagingPilot:true}));
  async function until(read){for(let i=0;i<250;i++){const found=read();if(found)return found;await delay(10);}throw Error('Student DOM timeout: '+document.body.textContent);}
  const button=label=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===label&&!b.disabled);
  const click=async label=>(await until(()=>button(label))).click();
  await until(()=>button('Guruhga qo`shilish'));
  assert(!seen.some(p=>p.startsWith('open-groups')));
  await click('Guruhga qo`shilish');await until(()=>document.body.textContent.includes('Ustoz Ali'));
  assert(document.body.textContent.includes(row.description));assert(!document.querySelector('img[src=x]'));
  await click('Yana ko`rsatish');await until(()=>seen.includes('open-groups?after='+next));
  await click('Tanlash');assert.equal(joins,0);await click('Bekor qilish');assert.equal(joins,0);
  await click('Tanlash');await click('Tasdiqlash');await until(()=>document.body.textContent.includes('Bu guruhga hozir'));
  assert.equal(joins,1);await click('Guruhga qo`shilish');await click('Tanlash');await click('Tasdiqlash');
  await until(()=>document.body.textContent.includes('Faol test')&&!document.body.textContent.includes('Ochiq guruhlar'));
  assert.equal(joins,2);assert.equal(flow.snapshot().student.person,person);assert.equal(flow.snapshot().student.activeGroupId,id);
});
