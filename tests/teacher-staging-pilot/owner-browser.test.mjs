// The Ega (Owner) site's own DOM module with a controlled identity and HTTP boundary. Nothing here talks to a provider.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { mountOwnerCabinet } from '../../apps/mini-app/owner-entrance/owner-workspace.mjs';
import { createOwnerTransport } from '../../apps/mini-app/owner-entrance/owner-transport.mjs';
import { ownerOrigin } from '../../apps/mini-app/owner-entrance/owner-route.mjs';
import { requestOwnerEmailCode } from '../../apps/mini-app/owner-entrance/email-code.mjs';

const {JSDOM} = createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
const person = crypto.randomUUID(), endpoint = ownerOrigin + '/api/v1/owner/pilot/dashboard';
const identityValue = {userId:'provider-owner',generation:'session-1'};
const reply = (data,{status=200,headers={}}={}) => {
  const response = new Response(JSON.stringify(status<400?{data}:{error:data}),{status,headers:{'content-type':'application/json','cache-control':'no-store',...headers}});
  Object.defineProperty(response,'url',{value:endpoint});return response;
};
function context(dom,t) {
  for (const [name,value] of Object.entries({window:dom.window,document:dom.window.document,location:dom.window.location})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
    t.after(() => { if (previous) Object.defineProperty(globalThis,name,previous); else delete globalThis[name]; });
  }
  t.after(() => dom.window.close());
}
function setup(t,{answer=server(),url=ownerOrigin+'/'}={}) {
  const dom = new JSDOM('<div id="host"></div>',{url,pretendToBeVisual:true});
  context(dom,t);
  const host = document.getElementById('host'), calls = [];
  let identity = identityValue, notify, tokens = 0, signedOut = 0;
  const user = {current:()=>identity,subscribe(fn){notify=fn;return ()=>{};},async signOut(){signedOut++;identity=null;notify();}};
  const dispose = mountOwnerCabinet(host,{origin:ownerOrigin,identity:user,
    async getCurrentClerkToken(){return 'signed.' + (++tokens);},
    async fetch(target,options){calls.push({target,options});return answer(target,options,calls.length);}});
  t.after(dispose);
  const until = async check => { for (let i=0;i<200;i++) { if (check()) return; await pause(5); } assert.fail('Did not settle: ' + host.textContent); };
  return {host,calls,until,user,get tokens(){return tokens;},get signedOut(){return signedOut;},switchTo(next){identity=next;notify();}};
}


// --- A fake Owner server: the dashboard, the whole-cabinet snapshot and the two commands, each at its own address ---
const snapshotUrl = ownerOrigin + '/api/v1/owner/pilot/snapshot';
const commandUrl = name => ownerOrigin + '/api/v1/owner/pilot/commands/' + name;
const answerFor = (target, data, { status = 200, headers = {} } = {}) => {
  const response = new Response(JSON.stringify(status < 400 ? { data } : { error: data }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
  Object.defineProperty(response, 'url', { value: target }); return response;
};
const id = () => crypto.randomUUID();
const now = Date.UTC(2026, 11, 10, 6, 0);
function pilot() {
  const teacher = { id: id(), cabinetId: '0807896715', name: 'Madina Yusupova', telegramId: '5871204417', enabled: true, subjects: ['physics'], since: now - 8 * 864e5, deletionRequested: false };
  const group = { id: id(), name: '11-A sinf', subjectId: 'physics', teacherId: teacher.id, status: 'active', createdAt: now - 7 * 864e5, teacherIds: [teacher.id] };
  const pending = { id: id(), name: 'Olimpiada', subjectId: 'physics', teacherId: teacher.id, status: 'pending', createdAt: now - 864e5, teacherIds: [] };
  const inGroup = { id: id(), cabinetId: '0100000301', name: 'Aziz Karimov', telegramId: '711000301', enabled: true, registered: true, groupId: group.id };
  const free = { id: id(), cabinetId: '0100000302', name: 'Dilnoza Rahimova', telegramId: '711000302', enabled: true, registered: true, groupId: null };
  const test = { id: id(), title: 'MOCK-1', subjectId: 'physics', teacherId: teacher.id, status: 'published', archived: false, questionCount: 35, createdAt: now - 6 * 864e5 };
  const open = { id: id(), groupId: group.id, testId: test.id, opensAt: now - 864e5, closesAt: now + 4 * 864e5, cancelled: false };
  return { teacher, group, pending, inGroup, free, test, open, snapshot: { serverNow: now, teachers: [teacher], groups: [group, pending], students: [inGroup, free], tests: [test],
    assignments: [open], results: [{ assignmentId: open.id, studentId: inGroup.id, percentage: 84, completedAt: now - 2 * 864e5 }], live: [],
    history: [{ atMs: now - 8 * 864e5, action: 'assignTeacher', actorId: id(), targetId: teacher.id, actorName: 'Loyiha egasi', targetName: teacher.name }], staffCommands: true } };
}
function server({ data = pilot().snapshot, dashboard = {}, assign, questions, commands = {} } = {}) {
  let snapshot = data;
  return (target, options) => {
    if (target === endpoint) return answerFor(target, { role: 'owner', person_id: person, name: 'Loyiha egasi', canAssignTeacher: true, ...dashboard });
    if (target === snapshotUrl) return answerFor(target, typeof snapshot === 'function' ? snapshot() : snapshot);
    if (target.startsWith(ownerOrigin + '/api/v1/owner/pilot/questions?testId=')) return questions ? questions(target) : answerFor(target, { error: 'x' }, { status: 404 });
    if (target.startsWith(ownerOrigin + '/api/v1/owner/pilot/telegram?personId=')) return answerFor(target, { telegramId: '711000302', username: 'dilnoza_r' });
    if (target.startsWith(ownerOrigin + '/api/v1/owner/pilot/media/')) {
      const r = new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } });
      Object.defineProperty(r, 'url', { value: target }); return r;
    }
    if (target === commandUrl('assignTeacher')) {
      const body = JSON.parse(options.body), r = assign ? assign(body, options) : { id: id(), univeracademy_id: body.univeracademy_id, name: 'Yangi ustoz', subjectId: 'physics' };
      if (r?.__status) return answerFor(target, r.error, { status: r.__status });
      if (r?.__throw) throw new TypeError('network');
      return answerFor(target, r);
    }
    const name = target.startsWith(commandUrl('')) ? target.slice(commandUrl('').length) : null;
    if (name && commands[name]) {
      const r = commands[name](JSON.parse(options.body), options);
      if (r?.__status) return answerFor(target, r.error, { status: r.__status });
      return answerFor(target, r);
    }
    throw new Error('unexpected ' + target);
  };
}
const buttons = s => [...s.host.querySelectorAll('button')];
const press = (s, name) => { const b = buttons(s).find(x => x.textContent === name); assert(b, 'no button ' + name + ' in ' + s.host.textContent.slice(0, 200)); b.click(); };
const go = (s, hash) => { location.hash = hash; window.dispatchEvent(new window.HashChangeEvent('hashchange')); };
const ready = s => s.until(() => s.host.querySelector('.oc'));

test('the Owner page reads the dashboard, then the snapshot, both session-bound to the Owner origin', async t => {
  const s = setup(t);
  await ready(s);
  assert.match(s.host.textContent, /Loyiha egasi/);
  assert.deepEqual(s.calls.map(c => c.target), [endpoint, snapshotUrl]);
  for (const [i, { options }] of s.calls.entries()) {
    assert.equal(options.method, 'GET'); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, 'Bearer signed.' + (i + 1)); assert.equal(options.body, undefined);
  }
});
test('a denial closes the page: Owner-only for 403, session check for 401, with no data on screen', async t => {
  for (const [status,text] of [[403,/faqat Ega uchun/],[401,/sessiyasini tekshiring/]]) {
    const s = setup(t,{answer:()=>reply({code:'X'},{status})});
    await s.until(() => /faqat Ega|sessiyasini/.test(s.host.textContent));
    assert.match(s.host.textContent,text); assert(!s.host.textContent.includes('Loyiha'));
    assert.deepEqual([...s.host.querySelectorAll('button')].map(b=>b.textContent),['Qayta tekshirish','Chiqish']);
  }
});
test('an answer that is not exactly this Owner is refused', async t => {
  for (const data of [{role:'teacher',person_id:person,name:'X'},{role:'owner',person_id:'not-a-uuid',name:'X'},{role:'owner',person_id:person,name:'  '},{role:'owner',person_id:person},null,{role:'admin',person_id:person,name:'X'}]) {
    const s = setup(t,{answer:()=>reply(data)});
    await s.until(() => /faqat Ega uchun|yuklab bo/.test(s.host.textContent));
    assert(!s.host.querySelector('h1'));
  }
});
test('a response that is redirected, unmarked, wrong-typed, oversized or from another address is never shown', async t => {
  const bad = [
    () => { const r = reply({role:'owner',person_id:person,name:'X'}); Object.defineProperty(r,'url',{value:'https://evil.example/x'}); return r; },
    () => reply({role:'owner',person_id:person,name:'X'},{headers:{'cache-control':'public'}}),
    () => reply({role:'owner',person_id:person,name:'X'},{headers:{'content-type':'text/html'}}),
    () => reply({role:'owner',person_id:person,name:'X'},{headers:{'content-length':String(10*1024*1024)}}),
    () => { const r = reply({role:'owner',person_id:person,name:'X'}); Object.defineProperty(r,'redirected',{value:true}); return r; },
    () => { throw new TypeError('network'); },
  ];
  for (const answer of bad) {
    const s = setup(t,{answer});
    await s.until(() => /yuklab bo/.test(s.host.textContent));
    assert(!s.host.querySelector('h1')); assert(!s.host.textContent.includes('X'));
  }
});
test('switching to another session clears the page and a changed person is refused', async t => {
  const s = setup(t);
  await ready(s);
  s.switchTo({userId:'someone-else',generation:'session-9'});
  assert.equal(s.host.childNodes.length,0);
  await pause(30); assert.equal(s.calls.length,2,'a different identity never triggers a read for the old session');
});
test('sign-out ends the page and goes through the identity, not around it', async t => {
  const s = setup(t);
  await ready(s);
  press(s, 'Chiqish');
  await s.until(() => s.signedOut === 1);
  assert.equal(s.host.childNodes.length,0);
});
test('the transport refuses any origin other than the page and sends the token nowhere else', async t => {
  const dom = new JSDOM('<div></div>',{url:ownerOrigin+'/',pretendToBeVisual:true}); context(dom,t);
  const make = origin => createOwnerTransport({origin,expected:identityValue,identity:{current:()=>identityValue},getCurrentClerkToken:async()=>'t.k',fetch:async()=>reply({}),signal:new AbortController().signal,onDenied(){}});
  for (const origin of ['https://ustoz.univeracademy.uz','http://ega.univeracademy.uz','https://ega.univeracademy.uz/x','https://evil.example']) assert.throws(() => make(origin));
  assert.doesNotThrow(() => make(ownerOrigin));
});
test('the Owner origin is the dedicated ega address, and the page is closed anywhere else', () => {
  assert.equal(ownerOrigin,'https://ega.univeracademy.uz');
});
test('an unknown email gets the same silent outcome as a locked one when requesting a code', async () => {
  for (const code of ['form_identifier_not_found','identifier_not_found','factor_not_found','user_locked','user_banned','sign_in_not_allowed_for_user'])
    assert.equal(await requestOwnerEmailCode({emailCode:{sendCode:async()=>{throw {code};}}},'a@b.c'),null);
  assert.equal(await requestOwnerEmailCode({id:'si_1',emailCode:{sendCode:async()=>({error:null})}},'a@b.c'),'si_1');
  await assert.rejects(requestOwnerEmailCode({emailCode:{sendCode:async()=>{throw new Error('boom');}}},'a@b.c'));
});


test('the transport builds only its Owner commands, with a valid key, and the snapshot has its own size ceiling', async t => {
  const dom = new JSDOM('<div></div>', { url: ownerOrigin + '/', pretendToBeVisual: true }); context(dom, t);
  const make = answer => createOwnerTransport({ origin: ownerOrigin, expected: identityValue, identity: { current: () => identityValue }, getCurrentClerkToken: async () => 't.k',
    fetch: answer, signal: new AbortController().signal, onDenied() {} });
  const port = make(async () => answerFor(commandUrl('assignTeacher'), {}));
  assert.throws(() => port.assignTeacher('0101000041', 'bad key with spaces'));
  assert.throws(() => port.assignTeacher('0101000041', ''));
  await assert.rejects(make(async () => answerFor(snapshotUrl, {}, { headers: { 'content-length': String(5 * 1024 * 1024) } })).snapshot());
  assert.deepEqual(await make(async () => answerFor(snapshotUrl, { ok: 1 }, { headers: { 'content-length': String(1024 * 1024) } })).snapshot(), { ok: 1 });
});

test('a malformed snapshot shows nothing, and malformed rows are dropped', async t => {
  for (const bad of [null, { teachers: [] }, { serverNow: 'x' }]) {
    const s = setup(t, { answer: server({ data: bad }) });
    await s.until(() => /yuklab bo/.test(s.host.textContent));
    assert(!s.host.querySelector('.oc'));
  }
  const p = pilot();
  const s = setup(t, { answer: server({ data: { ...p.snapshot, teachers: [p.teacher, { id: 'x', name: '', cabinetId: '1' }, null],
    students: [...p.snapshot.students, { id: id(), cabinetId: 'bad', name: 'Yomon', telegramId: null, enabled: true, registered: true, groupId: null }] } }) });
  await ready(s);
  go(s, 'oqituvchilar'); await s.until(() => s.host.querySelector('.trow'));
  assert.equal(s.host.querySelectorAll('.trow').length, 1);
  go(s, 'oquvchilar'); await s.until(() => s.host.querySelector('.srow'));
  assert.equal(s.host.querySelectorAll('.srow').length, 2);
  assert(!s.host.textContent.includes('Yomon'));
});

test('the status page counts students without a group, in groups and in total', async t => {
  const s = setup(t);
  await ready(s);
  assert.equal(s.host.querySelector('.hero .num').textContent, '1');
  assert.deepEqual([...s.host.querySelectorAll('.split dd')].map(x => x.textContent), ['1', '2']);
  assert.deepEqual([...s.host.querySelectorAll('.tiles dd')].map(x => x.textContent), ['1', '1', '1', '1', '1']);
  assert.equal(s.host.querySelector('.nav .cnt.alert')?.textContent, '1', 'one group waits for approval');
});

test('sections and in-place pages: subject, teacher, group, student and test, with a working back button', async t => {
  const p = pilot(), s = setup(t, { answer: server({ data: p.snapshot }) });
  await ready(s);
  go(s, 'fanlar'); await s.until(() => s.host.querySelector('.open'));
  s.host.querySelector('.open').click();
  await s.until(() => s.host.querySelector('.oc-main[data-kind=fan]'));
  assert.match(s.host.querySelector('.dhead h1').textContent, /Fizika/);
  [...s.host.querySelectorAll('.row-open')].find(b => b.textContent.includes('Madina')).click();
  await s.until(() => s.host.querySelector('.oc-main[data-kind=ustoz]'));
  assert.match(s.host.querySelector('.dhead button').textContent, /Fizika/, 'the back button names where it returns');
  [...s.host.querySelectorAll('.row-open')].find(b => b.textContent.includes('11-A sinf')).click();
  await s.until(() => s.host.querySelector('.oc-main[data-kind=guruh]'));
  s.host.querySelector('[data-group-tab=students]').click();
  [...s.host.querySelectorAll('.row-open')].find(b => b.textContent.includes('Aziz Karimov')).click();
  await s.until(() => s.host.querySelector('.oc-main[data-kind=oquvchi]'));
  assert.match(s.host.textContent, /84%/);
  s.host.querySelector('.dhead button').click();
  await s.until(() => s.host.querySelector('.oc-main[data-kind=guruh]'));
  go(s, 'test-' + p.test.id); await s.until(() => s.host.querySelector('.oc-main[data-kind=test]'));
  assert.match(s.host.textContent, /MOCK-1/); assert.match(s.host.textContent, /Madina Yusupova/);
  go(s, 'ustoz-not-a-uuid'); await s.until(() => !s.host.querySelector('.oc-main[data-kind]'));
  assert.match(s.host.textContent, /Guruhsiz o‘quvchilar/, 'an unknown address opens the status page');
  // Moving around reads nothing more than each opened profile's Telegram username.
  assert.deepEqual(s.calls.filter(c => !c.target.includes('/telegram?personId=')).length, 2, 'moving around reads nothing more');
});

test('a student’s results open per subject, then per test with the class distribution', async t => {
  const p = pilot(), s = setup(t, { answer: server({ data: p.snapshot }) });
  await ready(s);
  go(s, 'oquvchi-' + p.inGroup.id); await s.until(() => s.host.querySelector('.barrow'));
  assert.match(s.host.querySelector('.barrow').textContent, /Fizika.*1 test.*84%/);
  s.host.querySelector('.barrow').click();
  await s.until(() => s.host.querySelector('.sheet'));
  [...s.host.querySelectorAll('.sheet .row-open')].find(b => b.textContent.includes('MOCK-1')).click();
  await s.until(() => s.host.querySelector('.sheet .dist'));
  assert.equal(s.host.querySelectorAll('.sheet .dcol.me').length, 1);
  assert.match(s.host.querySelector('.sheet .dcol.me').textContent, /70–89%/);
  press(s, '✕'); assert(!s.host.querySelector('.sheet'));
});

test('lists search, filter and show 50 per page', async t => {
  const p = pilot(), many = Array.from({ length: 120 }, (_, i) => ({ id: id(), cabinetId: String(1000000000 + i), name: 'O‘quvchi ' + String(i).padStart(3, '0'),
    telegramId: null, enabled: true, registered: true, groupId: i % 2 ? p.group.id : null }));
  const s = setup(t, { answer: server({ data: { ...p.snapshot, students: many } }) });
  await ready(s);
  go(s, 'oquvchilar'); await s.until(() => s.host.querySelector('.srow'));
  assert.equal(s.host.querySelectorAll('.srow').length, 50);
  press(s, 'Keyingi ›'); assert.equal(s.host.querySelectorAll('.srow').length, 50);
  press(s, 'Keyingi ›'); assert.equal(s.host.querySelectorAll('.srow').length, 20);
  const group = s.host.querySelector('#st-group'); group.value = '__none'; group.dispatchEvent(new window.Event('change'));
  assert.equal(s.host.querySelectorAll('.srow').length, 50);
  const q = s.host.querySelector('input[type=search]'); q.value = '1000000004'; q.dispatchEvent(new window.Event('input'));
  assert.equal(s.host.querySelectorAll('.srow').length, 1);
});

test('owner lists keep consistent cell counts and reserve the empty result slot',async t=>{
  const p=pilot(), second={...p.group,id:id(),name:'Boshqa guruh'};
  p.snapshot.groups.push(second);
  p.snapshot.teachers.push({...p.teacher,id:id(),name:'Ikkinchi ustoz uzun ism bilan',cabinetId:'0807896716',enabled:false});
  p.snapshot.tests.push({...p.test,id:id(),title:'Qoralama test uzun nom',status:'draft'});
  p.snapshot.assignments.push({...p.open,id:id(),groupId:second.id});
  const s=setup(t,{answer:server({data:p.snapshot})});
  await ready(s);
  for(const [hash,selector,count] of [['oqituvchilar','.trow',6],['guruhlar','.grow-row',5],['oquvchilar','.srow',4],['testlar','.xrow',7]]){
    go(s,hash);await s.until(()=>s.host.querySelector(selector));
    const rows=[...s.host.querySelectorAll(selector)];assert(rows.length>=2);
    for(const row of rows)assert.equal(row.children.length,count);
  }
  go(s,'test-'+p.test.id);await s.until(()=>s.host.querySelector('.aligned-rows'));
  const rows=[...s.host.querySelectorAll('.aligned-row')];
  assert.equal(rows.length,2);
  for(const row of rows){
    assert.equal(row.children.length,3);
    assert.equal(row.querySelectorAll('.row-value').length,2);
    assert.equal(row.lastElementChild.className,'chev');
  }
  assert(rows.some(row=>row.querySelector('.row-value').textContent===''));
  assert(rows.some(row=>row.querySelector('.row-value').textContent.includes('%')));
  assert(!s.host.querySelector('button button'));
  rows[1].click();await s.until(()=>s.host.querySelector('.oc-main[data-kind=guruh]'));
  assert.equal(s.calls.filter(x=>x.target.includes('/commands/')).length,0);
});

test('feedback inbox is lazy, safe text and review updates without dashboard refresh',async t=>{
  const p=pilot();p.snapshot.feedbackEnabled=true;
  const message={id:id(),personId:p.inGroup.id,role:'student',cabinetId:p.inGroup.cabinetId,name:p.inGroup.name,category:'problem',message:'<img src=x> Kabinet ochilmadi',createdAt:now,reviewedAt:null};const sent=[];
  const s=setup(t,{answer:server({data:p.snapshot,commands:{listFeedback:body=>{sent.push(['list',body]);return {items:[message],nextAfter:null};},reviewFeedback:body=>{sent.push(['review',body]);return {id:body.id,reviewedAt:now+5};}}})});
  await ready(s);assert.equal(sent.length,0);
  go(s,'fikrlar');await s.until(()=>s.host.querySelector('.aligned-row'));assert.deepEqual(sent,[['list',{after:null}]]);
  s.host.querySelector('.aligned-row').click();assert.match(s.host.textContent,/Kabinet ochilmadi/);assert(!s.host.querySelector('img'));assert(sent.length===1);
  press(s,'Ko‘rib chiqildi');await s.until(()=>sent.length===2&&s.host.textContent.includes('Ko‘rib chiqildi'));
  assert.deepEqual(sent[1],['review',{id:message.id}]);assert.equal(s.calls.filter(c=>c.target===snapshotUrl).length,1);
});

test('names are shown as text, never as markup', async t => {
  const p = pilot();
  const s = setup(t, { answer: server({ data: { ...p.snapshot, teachers: [{ ...p.teacher, name: '<img src=x onerror=alert(1)>' }] } }) });
  await ready(s);
  go(s, 'ustoz-' + p.teacher.id); await s.until(() => s.host.querySelector('.profile'));
  assert.equal(s.host.querySelector('img'), null);
  assert.match(s.host.querySelector('.profile h2').textContent, /<img src=x/);
});

test('requests are read-only for now: a pending group and a deletion request, with no decision buttons', async t => {
  const p = pilot(), s = setup(t, { answer: server({ data: { ...p.snapshot, teachers: [{ ...p.teacher, deletionRequested: true }] } }) });
  await ready(s);
  // The menu counts both waiting items: one group and one deletion request.
  assert.equal(s.host.querySelector('.nav .cnt.alert')?.textContent, '2');
  go(s, 'sorovlar'); await s.until(() => /Olimpiada/.test(s.host.textContent));
  assert.match(s.host.textContent, /Madina Yusupova/);
  assert(!buttons(s).some(b => /tasdiqlash|rad etish/i.test(b.textContent)));
});

// --- The one Owner command of this stage: make a free student a Teacher, after an explicit confirmation ---
async function openAppointment(s, name = 'Dilnoza Rahimova') {
  await ready(s);
  go(s, 'oqituvchilar'); await s.until(() => buttons(s).some(b => b.textContent === '+ Ustoz tayinlash'));
  press(s, '+ Ustoz tayinlash');
  await s.until(() => s.host.querySelector('.sheet'));
  assert(!s.host.querySelector('.sheet').textContent.includes('Aziz Karimov'), 'a student in a group is not offered');
  assert.match(s.host.querySelector('.sheet').textContent, new RegExp(name));
  press(s, 'Tanlash');
  await s.until(() => buttons(s).some(b => b.textContent === 'Tasdiqlash' || b.textContent === 'Davom etish'));
}
test('appointing sends one assignTeacher with a key, then reloads and opens the new Teacher', async t => {
  const p = pilot(); let sent;
  const s = setup(t, { answer: server({ data: () => sent ? { ...p.snapshot, teachers: [...p.snapshot.teachers, { ...p.teacher, id: sent.id, name: 'Dilnoza Rahimova', cabinetId: p.free.cabinetId }] } : p.snapshot,
    assign: body => (sent = { id: id(), univeracademy_id: body.univeracademy_id, name: 'Dilnoza Rahimova', subjectId: 'physics' }) }) });
  await openAppointment(s);
  assert.equal(s.calls.length, 2, 'choosing a student sends nothing');
  press(s, 'Tasdiqlash');
  await s.until(() => s.host.querySelector('.oc-main[data-kind=ustoz]'));
  const command = s.calls.find(c => c.target === commandUrl('assignTeacher'));
  assert.deepEqual(JSON.parse(command.options.body), { univeracademy_id: p.free.cabinetId, subjectId: 'physics' });
  assert.match(command.options.headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
  assert.match(s.host.textContent, /Dilnoza Rahimova/);
});
test('a refused appointment shows the reason; cancelling sends nothing', async t => {
  const s = setup(t, { answer: server({ assign: () => ({ __status: 409, error: { code: 'TARGET_IN_GROUP' } }) }) });
  await openAppointment(s);
  press(s, 'Bekor qilish'); assert(!s.host.querySelector('.sheet'));
  assert.equal(s.calls.length, 2);
  press(s, '+ Ustoz tayinlash'); await s.until(() => s.host.querySelector('.sheet')); press(s, 'Tanlash');
  await s.until(() => buttons(s).some(b => b.textContent === 'Tasdiqlash' || b.textContent === 'Davom etish'));
  press(s, 'Tasdiqlash');
  await s.until(() => /guruhda/.test(s.host.querySelector('.sheet [role=status]')?.textContent ?? ''));
});
test('a lost answer to the appointment is reported as unknown, never as done', async t => {
  const s = setup(t, { answer: server({ assign: () => ({ __throw: true }) }) });
  await openAppointment(s);
  press(s, 'Tasdiqlash');
  await s.until(() => /Natija noma/.test(s.host.textContent));
  assert(!/endi fizika ustozi/.test(s.host.textContent));
});
test('a denial on the command closes the page like a denied read', async t => {
  const s = setup(t, { answer: server({ assign: () => ({ __status: 403, error: { code: 'FORBIDDEN' } }) }) });
  await openAppointment(s);
  press(s, 'Tasdiqlash');
  await s.until(() => /faqat Ega uchun/.test(s.host.textContent));
  assert(!s.host.querySelector('.oc'));
});
test('without the database function, appointing stays switched off', async t => {
  const s = setup(t, { answer: server({ dashboard: { canAssignTeacher: false } }) });
  await openAppointment(s);
  assert.equal(buttons(s).find(b => b.textContent === 'Davom etish').disabled, true);
  assert.match(s.host.textContent, /Ustoz tayinlash hozir mavjud emas/);
});

test('a test’s questions open with the correct answers marked, text-only and with images from the Owner address', async t => {
  const p = pilot(), media = id();
  const opt = (markdown, extra = []) => ({ id: id(), blocks: [{ type: 'text', markdown }, ...extra] });
  const q = { id: id(), text: 'x', blocks: [{ type: 'text', markdown: '<img src=x onerror=alert(1)> Tezlik qaysi?' },
    { type: 'image', alt: 'Grafik', asset: { asset_id: media, url: '/api/v1/owner/pilot/media/' + media, expires_at: 'x', content_type: 'image/png' } }],
    options: [opt('2 m/s'), opt('5 m/s'), opt('10 m/s'), opt('15 m/s')] };
  const seen = [];
  const s = setup(t, { answer: server({ data: p.snapshot, questions: target => { seen.push(target); return answerFor(target, { title: p.test.title, questions: [q], answers: { [q.id]: [q.options[1].id] } }); } }) });
  await ready(s);
  go(s, '#test-' + p.test.id);
  await s.until(() => /Savollarni ko‘rish/.test(s.host.textContent));
  await pause(50); // let the browser's own hashchange land before pressing
  press(s, 'Savollarni ko‘rish');
  await s.until(() => s.host.querySelector('.qcard'));
  assert.deepEqual(seen, [ownerOrigin + '/api/v1/owner/pilot/questions?testId=' + p.test.id]);
  const ok = [...s.host.querySelectorAll('.qopt.ok')].map(e => e.textContent);
  assert.equal(ok.length, 1); assert.match(ok[0], /5 m\/s/);
  assert(!s.host.querySelector('.qcard img[src="x"]')); assert.match(s.host.textContent, /<img src=x onerror=alert\(1\)>/);
  await s.until(() => s.calls.some(c => c.target === ownerOrigin + '/api/v1/owner/pilot/media/' + media));
});
test('questions that cannot be read show a plain message', async t => {
  const p = pilot();
  const s = setup(t, { answer: server({ data: p.snapshot, questions: target => answerFor(target, { code: 'NOT_FOUND' }, { status: 404 }) }) });
  await ready(s);
  go(s, '#test-' + p.test.id);
  await s.until(() => /Savollarni ko‘rish/.test(s.host.textContent));
  await pause(50); // let the browser's own hashchange land before pressing
  press(s, 'Savollarni ko‘rish');
  await s.until(() => /Savollarni yuklab bo‘lmadi/.test(s.host.textContent));
});

// --- Owner commands carried out through the teacher: pick, confirm, send one command, reload ---
const settle = () => pause(60); // let the browser's own hashchange land before pressing
async function openPage(s, hash, text) { await ready(s); go(s, hash); await s.until(() => text.test(s.host.textContent)); await settle(); }
const inSheet = (s, name) => { const b = [...s.host.querySelectorAll('.sheet button')].filter(x => x.textContent === name); assert(b.length, 'no sheet button ' + name); b[0].click(); };
test('adding a student to a group sends one addMember with a key, then reloads with a notice', async t => {
  const p = pilot(), sent = [];
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { addMember: (body, o) => { sent.push([body, o.headers['Idempotency-Key']]); return { id: p.group.id, name: p.group.name }; } } }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=students]').click();
  press(s, 'O‘quvchi qo‘shish');
  await s.until(() => s.host.querySelector('.sheet'));
  assert.match(s.host.querySelector('.sheet').textContent, /Dilnoza Rahimova/); assert.doesNotMatch(s.host.querySelector('.sheet').textContent, /Aziz Karimov/);
  inSheet(s, 'Tanlash'); inSheet(s, 'Tasdiqlash');
  await s.until(() => /guruhiga qo‘shildi/.test(s.host.textContent));
  assert.deepEqual(sent.map(x => x[0]), [{ groupId: p.group.id, univeracademy_id: p.free.cabinetId }]);
  assert.match(sent[0][1], /^[0-9a-f-]{36}$/);
  assert.equal(s.calls.filter(c => c.target === snapshotUrl).length, 2);
});
test('moving a student lists only the other active groups and sends moveMember', async t => {
  const p = pilot(), other = { ...p.group, id: id(), name: 'Boshqa guruh' }, sent = [];
  p.snapshot.groups.push(other);
  p.open.closesAt = now - 1000; // the group's test is closed, so the student may leave
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { moveMember: body => { sent.push(body); return { id: other.id, fromGroupId: p.group.id }; } } }) });
  await openPage(s, '#oquvchi-' + p.inGroup.id, /Boshqa guruhga o‘tkazish/);
  press(s, 'Boshqa guruhga o‘tkazish');
  await s.until(() => s.host.querySelector('.sheet'));
  const sheet = s.host.querySelector('.sheet').textContent;
  assert.match(sheet, /Boshqa guruh/); assert.doesNotMatch(sheet, /11-A sinf/); assert.doesNotMatch(sheet, /Olimpiada/);
  inSheet(s, 'Tanlash'); inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  assert.deepEqual(sent[0], { groupId: p.group.id, toGroupId: other.id, univeracademy_id: p.inGroup.cabinetId });
});
test('a busy group offers no delete; a refused command shows the reason and keeps the page', async t => {
  const p = pilot(), empty = { ...p.group, id: id(), name: 'Bo‘sh guruh' };
  p.snapshot.groups.push(empty);
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { deleteGroup: () => ({ __status: 409, error: { code: 'GROUP_NOT_EMPTY' } }) } }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=students]').click();
  assert(!buttons(s).some(b => b.textContent === 'Guruhni o‘chirish'));
  go(s, '#guruh-' + empty.id); await s.until(() => buttons(s).some(b => b.textContent === 'Guruhni o‘chirish')); await settle();
  press(s, 'Guruhni o‘chirish');
  assert.match(s.host.querySelector('.sheet').textContent, /ortga qaytarib bo‘lmaydi/);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => /o‘chirib bo‘lmaydi/.test(s.host.textContent));
  assert.equal(s.calls.filter(c => c.target === snapshotUrl).length, 1);
});
test('a waiting group is approved from its page; a test with an open assignment cannot be deleted', async t => {
  const p = pilot(), sent = [];
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { approveGroup: body => { sent.push(body); return { id: p.pending.id, status: 'active' }; } } }) });
  await openPage(s, '#guruh-' + p.pending.id, /Guruhni tasdiqlash/);
  assert(!buttons(s).some(b => b.textContent === 'O‘quvchi qo‘shish'));
  press(s, 'Guruhni tasdiqlash'); inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  assert.deepEqual(sent[0], { groupId: p.pending.id });
  await s.until(() => /guruhi tasdiqlandi/.test(s.host.textContent));
  go(s, '#test-' + p.test.id); await s.until(() => /Guruhga berish/.test(s.host.textContent));
  assert(!buttons(s).some(b => b.textContent === 'Testni o‘chirish'));
});

// --- Subjects: the Owner adds one, then appoints a Teacher in it ---
test('without the subject list, adding a subject is not offered and appointing stays physics-only', async t => {
  const p = pilot();
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#fanlar', /Fan qo‘shish hali yoqilmagan/);
  assert(!buttons(s).some(b => b.textContent === 'Fan qo‘shish'));
});
test('the Owner adds a subject by name; a duplicate is explained; the new subject can be chosen when appointing', async t => {
  const p = pilot(), sent = [];
  p.snapshot.subjects = [{ id: 'physics', title: 'Fizika', createdAt: 1 }, { id: 'math', title: 'Matematika', createdAt: 2 }];
  let dup = true;
  const s = setup(t, { answer: server({ data: p.snapshot,
    commands: { addSubject: body => { sent.push(body); return (dup = !dup) ? { id: 'kimyo', title: body.title } : { __status: 409, error: { code: 'SUBJECT_DUPLICATE' } }; } },
    assign: body => { sent.push(body); return { id: id(), univeracademy_id: body.univeracademy_id, name: 'Dilnoza Rahimova', subjectId: body.subjectId }; } }) });
  await openPage(s, '#fanlar', /Matematika/);
  press(s, 'Fan qo‘shish');
  await s.until(() => s.host.querySelector('.sheet input'));
  const input = s.host.querySelector('.sheet input');
  input.value = 'matematika'; inSheet(s, 'Davom etish');
  assert.match(s.host.querySelector('.sheet').textContent, /allaqachon bor/); assert.equal(sent.length, 0, 'a listed name is refused before anything is sent');
  input.value = '  Kimyo  '; inSheet(s, 'Davom etish');
  assert.match(s.host.querySelector('.sheet').textContent, /Yangi fan qo‘shish\s*Kimyo/); assert.equal(sent.length, 0, 'nothing is sent before confirming');
  inSheet(s, 'Tasdiqlash');
  await s.until(() => /allaqachon bor/.test(s.host.textContent));
  inSheet(s, 'Tasdiqlash');
  await s.until(() => /fani qo‘shildi/.test(s.host.textContent));
  const flash = s.host.querySelector('.flash.top');
  assert(flash && !s.host.querySelector('.oc-main').contains(flash), 'the result floats above the page instead of pushing the section down');
  assert.deepEqual(sent.slice(0, 2), [{ title: 'Kimyo' }, { title: 'Kimyo' }]);
  go(s, '#oquvchi-' + p.free.id); await s.until(() => buttons(s).some(b => b.textContent === 'Ustoz qilib tayinlash')); await settle();
  press(s, 'Ustoz qilib tayinlash');
  await s.until(() => s.host.querySelector('.sheet select'));
  const pick = s.host.querySelector('.sheet select');
  assert.deepEqual([...pick.options].map(o => o.textContent), ['Fizika', 'Matematika']);
  pick.value = 'math'; inSheet(s, 'Davom etish');
  assert.match(s.host.querySelector('.sheet').textContent, /Matematika ustozi bo‘ladi/); assert.equal(sent.length, 2);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 3);
  assert.deepEqual(sent[2], { univeracademy_id: p.free.cabinetId, subjectId: 'math' });
});
test('with an empty subject list, appointing asks to add a subject first and sends nothing', async t => {
  const p = pilot(); p.snapshot.subjects = [];
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#oquvchi-' + p.free.id, /Ustoz qilib tayinlash/);
  press(s, 'Ustoz qilib tayinlash');
  await s.until(() => /Avval “Fanlar” bo‘limida fan qo‘shing/.test(s.host.textContent));
  assert.equal(buttons(s).find(b => b.textContent === 'Davom etish').disabled, true);
  assert.equal(s.calls.filter(c => c.target.includes('/commands/')).length, 0);
});

test('while the group has an open test, the Owner sees a warning instead of move and remove', async t => {
  const p = pilot();
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#oquvchi-' + p.inGroup.id, /ochiq test bor/);
  for (const name of ['Boshqa guruhga o‘tkazish', 'Guruhdan chiqarish']) assert(!buttons(s).some(b => b.textContent === name));
  assert(buttons(s).some(b => b.textContent === 'Kirishni to‘xtatish'));
  go(s, '#guruh-' + p.group.id); await s.until(() => /Ochiq testlar/.test(s.host.textContent)); await settle(); s.host.querySelector('[data-group-tab=students]').click();
  assert(!buttons(s).some(b => b.textContent === 'Ustozni bo‘shatish'));
});
test('the Owner stops a student’s access, releases a teacher and removes the teacher role, each after a confirmation', async t => {
  const p = pilot(), sent = [];
  p.open.closesAt = now - 1000;
  const record = name => body => { sent.push([name, body]); return { id: body.studentId ?? body.teacherId ?? id() }; };
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { setStudentAccess: record('access'), releaseTeacher: record('release'), removeTeacher: record('remove') } }) });
  await openPage(s, '#oquvchi-' + p.free.id, /Kirishni to‘xtatish/);
  press(s, 'Kirishni to‘xtatish'); assert.equal(sent.length, 0); inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  await openPage(s,'#guruh-'+p.group.id,/Ochiq testlar/); s.host.querySelector('[data-group-tab=teachers]').click();
  press(s, 'Ustozni bo‘shatish'); inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 2);
  go(s, '#ustoz-' + p.teacher.id); await s.until(() => buttons(s).some(b => b.textContent === 'Ustozlikdan olish')); await settle();
  assert(!buttons(s).some(b => b.textContent === 'Fanini o‘zgartirish'), 'a teacher with a group keeps the subject');
  press(s, 'Ustozlikdan olish');
  assert.match(s.host.querySelector('.sheet').textContent, /ortga qaytarib bo‘lmaydi/);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 3);
  assert.deepEqual(sent, [['access', { studentId: p.free.id, enabled: false }], ['release', { groupId: p.group.id }], ['remove', { teacherId: p.teacher.id }]]);
});
test('a group without a teacher offers neither students nor tests', async t => {
  const p = pilot(); p.group.teacherIds = []; p.open.closesAt = now - 1000;
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=teachers]').click(); assert.match(s.host.textContent,/Guruh ustozsiz/);
  for (const name of ['O‘quvchi qo‘shish', 'Test berish', 'Ustozni bo‘shatish']) assert(!buttons(s).some(b => b.textContent === name));
});
test('a teacher without groups can move to another listed subject after a confirmation', async t => {
  const p = pilot(), sent = [];
  p.group.teacherIds = []; p.snapshot.groups = [p.group];
  p.snapshot.subjects = [{ id: 'physics', title: 'Fizika', createdAt: 1 }, { id: 'math', title: 'Matematika', createdAt: 2 }];
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { changeTeacherSubject: body => { sent.push(body); return { id: body.teacherId, subjectId: body.subjectId }; } } }) });
  await openPage(s, '#ustoz-' + p.teacher.id, /Fanini o‘zgartirish/);
  press(s, 'Fanini o‘zgartirish');
  await s.until(() => s.host.querySelector('.sheet'));
  assert.doesNotMatch(s.host.querySelector('.sheet').textContent, /Fizika\s*Tanlash/);
  inSheet(s, 'Tanlash');
  assert.match(s.host.querySelector('.sheet').textContent, /Fizika → Matematika/);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  assert.deepEqual(sent[0], { teacherId: p.teacher.id, subjectId: 'math' });
});
test('without the owner-staff commands installed, their buttons are left out', async t => {
  const p = pilot(); p.snapshot.staffCommands = false; p.open.closesAt = now - 1000;
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#ustoz-' + p.teacher.id, /Madina Yusupova/);
  assert(!buttons(s).some(b => ['Ustozlikdan olish', 'Fanini o‘zgartirish'].includes(b.textContent)));
  go(s, '#oquvchi-' + p.free.id); await s.until(() => /Ustoz qilib tayinlash/.test(s.host.textContent));
  assert(!buttons(s).some(b => b.textContent === 'Kirishni to‘xtatish'));
});
test('giving a test lists every published test of the group’s subject, from any author', async t => {
  const p = pilot(), sent = [];
  const otherAuthor = { ...p.teacher, id: id(), cabinetId: '0807896716', name: 'Boshqa Ustoz' };
  const theirs = { ...p.test, id: id(), title: 'Boshqaning testi', teacherId: otherAuthor.id };
  const maths = { ...p.test, id: id(), title: 'Matematika testi', subjectId: 'math' };
  p.snapshot.teachers.push(otherAuthor); p.snapshot.tests.push(theirs, maths); p.open.closesAt = now - 1000;
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { assignTest: body => { sent.push(body); return { id: id() }; } } }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=tests]').click();
  press(s, 'Test berish');
  await s.until(() => s.host.querySelector('.sheet'));
  const sheet = s.host.querySelector('.sheet').textContent;
  assert.match(sheet, /Boshqaning testi/); assert.match(sheet, /Boshqa Ustoz/); assert.doesNotMatch(sheet, /Matematika testi|MOCK-1/);
  const pick = [...s.host.querySelectorAll('.sheet .line')].find(l => /Boshqaning testi/.test(l.textContent));
  pick.querySelector('button').click();
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  assert.deepEqual(sent[0], { groupId: p.group.id, testId: theirs.id });
});


test('both assignment pickers exclude every previously assigned demo, including versions and cancelled tests', async t => {
  const p = pilot(), sent = [];
  p.test.demoId = p.open.demoId = id();
  p.open.closesAt = now - 1000;
  const cancelled = { ...p.test, id:id(), demoId:id(), title:'Cancelled test' };
  const version = { ...p.test, id:id(), title:'New version of same demo' };
  const mixed = { ...p.test, id:id(), demoId:id(), title:'Fresh mixed test' };
  const second = { ...p.group, id:id(), name:'Second active group' };
  p.snapshot.groups.push(second);
  p.snapshot.tests.push(cancelled, version, mixed);
  p.snapshot.assignments.push({ ...p.open, id:id(), testId:cancelled.id, demoId:cancelled.demoId, cancelled:true });
  const s = setup(t, {answer:server({data:p.snapshot,commands:{assignTest:body=>{sent.push(body);return {id:id()};}}})});
  await openPage(s,'#guruh-'+p.group.id,/Ochiq testlar/); s.host.querySelector('[data-group-tab=tests]').click();
  press(s,'Test berish');
  const sheet = ()=>s.host.querySelector('.sheet');
  const list = ()=>sheet().textContent;
  assert.match(list(),/Fresh mixed test/);
  assert.doesNotMatch(list(),/MOCK-1|Cancelled test|New version of same demo/);
  go(s,'#test-'+version.id); await s.until(()=>buttons(s).some(b=>b.textContent==='Guruhga berish')); await settle();
  press(s,'Guruhga berish');
  assert.match(list(),/Second active group/);assert.doesNotMatch(list(),/11-A sinf/);
  const pick=[...sheet().querySelectorAll('.line')].find(l=>/Second active group/.test(l.textContent));
  pick.querySelector('button').click();inSheet(s,'Tasdiqlash');
  await s.until(()=>sent.length===1);
  assert.deepEqual(sent[0],{groupId:second.id,testId:version.id});
});

test('assignment errors explain duplicate, mixed schema and temporary contention without losing the confirmation', async t => {
  const p=pilot(), codes=['ASSIGNMENT_CONFLICT','MATCHING_SCHEMA_UNAVAILABLE','MEMBERSHIP_BUSY'], seen=[];
  p.snapshot.assignments=[];p.snapshot.results=[];
  const s=setup(t,{answer:server({data:p.snapshot,commands:{assignTest:body=>{
    const code=codes[seen.length];seen.push(body);return {__status:code==='MATCHING_SCHEMA_UNAVAILABLE'?503:409,error:{code}};
  }}})});
  await openPage(s,'#guruh-'+p.group.id,/Ochiq testlar/); s.host.querySelector('[data-group-tab=tests]').click();
  press(s,'Test berish');s.host.querySelector('.sheet .line button').click();
  for(const expected of [/oldin berilgan/,/Tizim sozlamasini tekshirish kerak/,/hozir band/]){
    inSheet(s,'Tasdiqlash');
    await s.until(()=>expected.test(s.host.querySelector('.sheet [role=status]')?.textContent??''));
  }
  assert.equal(seen.length,3);
  assert(seen.every(b=>b.groupId===p.group.id&&b.testId===p.test.id));
});
test('a profile shows the Telegram username asked on opening and the first and last sign-in times', async t => {
  const p = pilot(); p.snapshot.entryTimes = true;
  p.free.firstEntryAt = Date.UTC(2026, 11, 1, 7, 0); p.free.lastEntryAt = Date.UTC(2026, 11, 9, 13, 30);
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#oquvchi-' + p.free.id, /Telegram username/);
  await s.until(() => /@dilnoza_r/.test(s.host.textContent));
  assert(s.calls.some(c => c.target === ownerOrigin + '/api/v1/owner/pilot/telegram?personId=' + p.free.id && c.options.method === 'GET'));
  assert.match(s.host.textContent, /Ro‘yxatdan o‘tgan \(birinchi kirish\)1-dekabr 2026/);
  assert.match(s.host.textContent, /Oxirgi kirish9-dekabr 2026/);
});

test('a group shows its supervisor; the Owner changes it to another teacher of the subject after a confirmation', async t => {
  const p = pilot(), sent = [];
  const other = { ...p.teacher, id: id(), cabinetId: '0807896717', name: 'Nodir Karimov' };
  const maths = { ...p.teacher, id: id(), cabinetId: '0807896718', name: 'Matematik Ustoz', subjects: ['math'] };
  p.snapshot.teachers.push(other, maths); p.snapshot.supervisorCommand = true;
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { setGroupSupervisor: body => { sent.push(body); return { id: body.teacherId, groupId: body.groupId }; } } }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=teachers]').click();
  // No supervisorId in the snapshot: the teacher who opened the group.
  assert.match(s.host.textContent,/Madina Yusupova/);assert.match(s.host.textContent,/Nazoratchi/);assert.doesNotMatch(s.host.textContent,/Guruhni ochgan/);
  press(s, 'Nazoratchini almashtirish');
  await s.until(() => s.host.querySelector('.sheet'));
  const sheet = s.host.querySelector('.sheet').textContent;
  assert.match(sheet, /Nodir Karimov/); assert.doesNotMatch(sheet, /Matematik Ustoz/); assert.doesNotMatch(sheet, new RegExp(p.teacher.name + '\\s*ID'));
  inSheet(s, 'Tanlash');
  assert.match(s.host.querySelector('.sheet').textContent, new RegExp(p.teacher.name + ' → Nodir Karimov'));
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  assert.deepEqual(sent[0], { groupId: p.group.id, teacherId: other.id });
});
test('a named supervisor shows on the group and the teacher; without the list installed there is no change button', async t => {
  const p = pilot();
  const other = { ...p.teacher, id: id(), cabinetId: '0807896717', name: 'Nodir Karimov' };
  p.snapshot.teachers.push(other); p.group.supervisorId = other.id;
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#guruh-' + p.group.id, /Ochiq testlar/); s.host.querySelector('[data-group-tab=teachers]').click();
  assert.match(s.host.textContent,/Nodir Karimov/);assert.match(s.host.textContent,/Nazoratchi/);
  assert(!buttons(s).some(b => b.textContent === 'Nazoratchini almashtirish'));
  go(s, '#ustoz-' + other.id); await s.until(() => new RegExp('🏅 ' + p.group.name).test(s.host.textContent));
});

test('group list shows only confirmed supervisor, while subject filter and full detail stay intact', async t => {
  const p=pilot();
  const supervisor={...p.teacher,id:id(),name:'Nodir Karimov',cabinetId:'0807896717',subjects:['math']};
  p.snapshot.teachers.push(supervisor);
  p.group.supervisorId=supervisor.id;
  p.group.teacherIds=[p.teacher.id,supervisor.id];
  p.group.teachers=[
    {teacherId:p.teacher.id,subjectId:'physics',name:p.teacher.name,active:true,supervisor:false},
    {teacherId:supervisor.id,subjectId:'math',name:supervisor.name,active:true,supervisor:true}
  ];
  p.group.selfJoinOpen=true;
  const missing={...p.group,id:id(),name:'Null supervisor',supervisorId:null,teachers:undefined,teacherIds:[p.teacher.id]};
  const legacy={...missing,id:id(),name:'Legacy supervisor',supervisorId:undefined};
  const unknown={...missing,id:id(),name:'Unknown supervisor',supervisorId:id()};
  p.snapshot.groups.push(missing,legacy,unknown);
  const s=setup(t,{answer:server({data:p.snapshot})});
  await openPage(s,'#guruhlar',/Unknown supervisor/);
  const row=name=>[...s.host.querySelectorAll('.grow-row')].find(r=>r.textContent.includes(name));
  const label=name=>row(name).querySelector('.group-supervisor').textContent;
  assert.equal(label(p.group.name),'Nazoratchi: Nodir Karimov');
  assert.equal(label(missing.name),'Nazoratchi yo\u2018q');
  assert.equal(label(legacy.name),'Nazoratchi yo\u2018q');
  assert.equal(label(unknown.name),'Nazoratchi: noma\u2019lum');
  assert.doesNotMatch(row(p.group.name).textContent,/Madina Yusupova|Fizika|Matematika/);
  assert.match(row(p.group.name).textContent,/Ochiq test: 1/);
  assert.equal(row(p.group.name).children.length,5);
  assert.equal(row(p.group.name).querySelector('[data-group-visibility]').dataset.groupVisibility,'open');
  const filter=s.host.querySelector('#gr-subj');
  filter.value='math';filter.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert(row(p.group.name));assert(!row(legacy.name));
  row(p.group.name).click();await s.until(()=>s.host.querySelector('.oc-main[data-kind=guruh]')); s.host.querySelector('[data-group-tab=teachers]').click();
  assert.match(s.host.textContent,/Madina Yusupova/);assert.match(s.host.textContent,/Nodir Karimov/);
  assert.match(s.host.textContent,/Fizika/);assert.match(s.host.textContent,/Matematika/);
});

test('group tabs retain selection; profile and row actions are siblings; guarded removals and completed ordering',async t=>{
  const p=pilot(),sent=[];
  const maths={...p.teacher,id:id(),name:'Math teacher',cabinetId:'0807896718',subjects:['math']};
  p.snapshot.teachers.push(maths);
  p.snapshot.groupTeachers=true;p.snapshot.supervisorCommand=true;
  p.group.supervisorId=maths.id;p.group.teacherIds=[p.teacher.id,maths.id];
  p.group.teachers=[{teacherId:p.teacher.id,subjectId:'physics',name:p.teacher.name,active:true,supervisor:false},
    {teacherId:maths.id,subjectId:'math',name:maths.name,active:true,supervisor:true}];
  p.open.closedEarlyAt=now-10;
  const future={...p.test,id:id(),title:'Scheduled test',subjectId:'physics'};
  const ended={...p.test,id:id(),title:'Expired test'};
  p.snapshot.tests.push(future,ended);p.snapshot.assignments.push({...p.open,id:id(),testId:future.id,closedEarlyAt:undefined,opensAt:now+1000,closesAt:now+10000},
    {...p.open,id:id(),testId:ended.id,closedEarlyAt:undefined,opensAt:now-10000,closesAt:now-1000});
  const s=setup(t,{answer:server({data:p.snapshot,commands:{setGroupSupervisor:body=>{sent.push(body);p.group.supervisorId=body.teacherId;return {id:body.teacherId,groupId:body.groupId};}}})});
  await openPage(s,'#guruh-'+p.group.id,/Ochiq testlar/);
  const tab=k=>s.host.querySelector('[data-group-tab="'+k+'"]');
  assert.equal(tab('teachers').getAttribute('aria-selected'),'true');
  assert.deepEqual([...s.host.querySelectorAll('[role=tab]')].map(x=>x.dataset.groupTab),['teachers','tests','students']);
  assert([...s.host.querySelectorAll('h3')].some(x=>x.textContent==='Statistika'));
  tab('students').click();
  assert(!s.host.querySelector('.ownbox'));
  const remove=buttons(s).find(b=>b.textContent==='Guruhdan chiqarish');assert(remove.disabled);remove.click();assert(!s.host.querySelector('.sheet'));
  tab('teachers').click();
  assert.equal(s.host.querySelector('.supervisor-row button.group-profile').textContent,maths.name);
  assert.equal(s.host.querySelector('.group-detail-row button.group-profile').textContent,maths.name);
  assert(!s.host.querySelector('button button'));
  const rows=[...s.host.querySelectorAll('.group-detail-row')],teacherRow=rows.find(r=>r.textContent.includes(p.teacher.name));
  const release=row=>[...row.querySelectorAll('button')].find(b=>b.textContent==='Bo\u2018shatish');
  assert(release(teacherRow).disabled);assert(!release(rows[0]).disabled);
  const add=buttons(s).find(b=>b.textContent==='Ustoz qo\u2018shish');assert(add.disabled);assert.equal(add.title,'Ustozlar yetarli');
  teacherRow.querySelector('.group-row-actions button').click();
  assert.equal(s.host.querySelector('.oc-main').dataset.kind,'guruh');
  inSheet(s,'Tasdiqlash');await s.until(()=>sent.length===1&&tab('teachers')?.getAttribute('aria-selected')==='true'&&!s.host.querySelector('.sheet'));
  assert.equal(s.host.querySelector('.supervisor-row button.group-profile').textContent,p.teacher.name);
  tab('tests').click();
  assert.match(s.host.querySelector('.group-panel .rows li:first-child').textContent,/Scheduled test/);
  assert(!s.host.querySelector('.group-panel').textContent.includes('%'));
  assert(s.host.querySelector('.group-test-row .group-test-count'));
  press(s,'Yangilash');await s.until(()=>tab('tests')?.getAttribute('aria-selected')==='true');
  assert.equal(location.hash,'#guruh-'+p.group.id);
});

test('relocated group actions send exact attach, clear, detach and remove commands and refresh the chosen tab',async t=>{
  const p=pilot(),sent=[];
  const maths={...p.teacher,id:id(),name:'Matematika ustozi',cabinetId:'0807896721',subjects:['math']};
  const rowFor=(teacher,supervisor=false)=>({teacherId:teacher.id,subjectId:teacher.subjects[0],name:teacher.name,active:true,supervisor});
  p.snapshot.teachers.push(maths);p.snapshot.groupTeachers=true;p.snapshot.supervisorCommand=true;
  p.group.supervisorId=p.teacher.id;p.group.teacherIds=[p.teacher.id];p.group.teachers=[rowFor(p.teacher,true)];
  p.open.closesAt=now-1000;
  const record=(name,update)=>body=>{sent.push([name,body]);return update(body);};
  const s=setup(t,{answer:server({data:p.snapshot,commands:{
    attachGroupTeacher:record('attachGroupTeacher',body=>{
      p.group.teacherIds.push(body.teacherId);p.group.teachers.push(rowFor(maths));return {id:body.teacherId,groupId:body.groupId,subjectId:'math'};
    }),
    clearGroupSupervisor:record('clearGroupSupervisor',body=>{
      p.group.supervisorId=null;p.group.teachers.forEach(row=>row.supervisor=false);return {groupId:body.groupId};
    }),
    detachGroupTeacher:record('detachGroupTeacher',body=>{
      p.group.teacherIds=p.group.teacherIds.filter(x=>x!==body.teacherId);p.group.teachers=p.group.teachers.filter(x=>x.teacherId!==body.teacherId);return {id:body.teacherId,groupId:body.groupId};
    }),
    removeMember:record('removeMember',body=>{
      p.inGroup.groupId=null;return {id:p.inGroup.id,groupId:body.groupId,status:'removed'};
    })
  }})});
  const groupHash='#guruh-'+p.group.id;
  await openPage(s,groupHash,/Ochiq testlar/);
  const tab=key=>s.host.querySelector('[data-group-tab="'+key+'"]');
  const selected=key=>tab(key)?.getAttribute('aria-selected')==='true';
  const row=name=>[...s.host.querySelectorAll('.group-detail-row')].find(r=>r.querySelector('.group-profile')?.textContent===name);
  const action=(name,label)=>[...row(name).querySelectorAll('.group-row-actions button')].find(b=>b.textContent===label);
  const stillGroup=()=>{assert.equal(location.hash,groupHash);assert.equal(s.host.querySelector('.oc-main').dataset.kind,'guruh');assert(!s.host.querySelector('button button'));};
  const refreshed=async(key,check)=>{await s.until(()=>selected(key)&&!s.host.querySelector('.sheet')&&check());stillGroup();};
  assert(selected('teachers'));
  press(s,'Ustoz qo\u2018shish');assert.equal(sent.length,0);stillGroup();
  assert.match(s.host.querySelector('.sheet').textContent,/Matematika ustozi/);
  inSheet(s,'Tanlash');assert.equal(sent.length,0);inSheet(s,'Tasdiqlash');
  await refreshed('teachers',()=>!!row(maths.name));
  assert.deepEqual(sent,[['attachGroupTeacher',{groupId:p.group.id,teacherId:maths.id}]]);
  const full=buttons(s).find(b=>b.textContent==='Ustoz qo\u2018shish');assert(full.disabled);
  action(p.teacher.name,'Olib tashlash').click();stillGroup();assert.equal(sent.length,1);
  inSheet(s,'Bekor qilish');assert.equal(sent.length,1);assert(row(p.teacher.name).classList.contains('supervisor-row'));
  action(p.teacher.name,'Olib tashlash').click();inSheet(s,'Tasdiqlash');
  await refreshed('teachers',()=>!s.host.querySelector('.supervisor-row'));
  assert(row(p.teacher.name));assert(row(maths.name));assert.deepEqual(sent[1],['clearGroupSupervisor',{groupId:p.group.id}]);
  const detach=action(maths.name,'Bo\u2018shatish');assert(!detach.disabled);detach.click();stillGroup();assert.equal(sent.length,2);
  inSheet(s,'Tasdiqlash');await refreshed('teachers',()=>!row(maths.name));
  assert(row(p.teacher.name));assert.deepEqual(sent[2],['detachGroupTeacher',{groupId:p.group.id,teacherId:maths.id}]);
  assert(!buttons(s).find(b=>b.textContent==='Ustoz qo\u2018shish').disabled);
  tab('students').click();
  const remove=action(p.inGroup.name,'Guruhdan chiqarish');assert(!remove.disabled);remove.click();stillGroup();assert.equal(sent.length,3);
  inSheet(s,'Bekor qilish');assert.equal(sent.length,3);assert(row(p.inGroup.name));
  action(p.inGroup.name,'Guruhdan chiqarish').click();inSheet(s,'Tasdiqlash');
  await refreshed('students',()=>!row(p.inGroup.name));
  assert.deepEqual(sent[3],['removeMember',{groupId:p.group.id,univeracademy_id:p.inGroup.cabinetId}]);
  assert.equal(sent.length,4);
});
test('Settings: the default test minutes and the channel switch change after a confirmation', async t => {
  const p = pilot(), sent = [];
  p.snapshot.settings = { channelGate: null, defaultTestMinutes: null, requiredChannels: [{ username: '@PhysicsHubUZ', title: 'Physics Hub' }] };
  p.snapshot.channel = { workerEnabled: true };
  const s = setup(t, { answer: server({ data: p.snapshot, commands: { setPlatformSetting: body => { sent.push(body); return body; } } }) });
  await openPage(s, '#sozlamalar', /30 daqiqa/);
  assert.match(s.host.textContent, /@PhysicsHubUZ/); assert.match(s.host.textContent, /Yoqilgan/);
  press(s, 'O‘zgartirish');
  await s.until(() => s.host.querySelector('.sheet input'));
  const input = s.host.querySelector('.sheet input');
  input.value = '0'; inSheet(s, 'Davom etish');
  assert.match(s.host.querySelector('.sheet').textContent, /1 dan 1440 gacha/);
  input.value = '90'; inSheet(s, 'Davom etish');
  assert.match(s.host.querySelector('.sheet').textContent, /30 → 90 daqiqa/);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 1);
  await openPage(s, '#sozlamalar', /O‘chirish/);
  press(s, 'O‘chirish');
  await s.until(() => s.host.querySelector('.sheet'));
  inSheet(s, 'Tasdiqlash');
  await s.until(() => sent.length === 2);
  assert.deepEqual(sent, [{ key: 'defaultTestMinutes', value: 90 }, { key: 'channelGate', value: false }]);
});
test('Required channels: the row, the page, adding after a check, and removing the last one', async t => {
  const p = pilot(), sent = [], checks = [];
  let list = [{ username: '@PhysicsHubUZ', title: 'Physics Hub' }];
  const settings = () => ({ ...p.snapshot, channelsManage: true, settings: { channelGate: false, defaultTestMinutes: null, requiredChannels: list } });
  const s = setup(t, { answer: server({ data: settings, commands: {
    checkRequiredChannel: body => { checks.push(body.username); return body.username === 'yoq_kanal' ? { __status: 422, error: { code: 'CHANNEL_NOT_FOUND' } } : { username: '@Kimyo_UZ', title: 'Kimyo' }; },
    addRequiredChannel: body => { sent.push(['add', body.username]); list = [...list, { username: '@Kimyo_UZ', title: 'Kimyo' }]; return { username: '@Kimyo_UZ', title: 'Kimyo' }; },
    removeRequiredChannel: body => { sent.push(['remove', body.username]); list = list.filter(c => c.username !== body.username); return { username: body.username, gateOff: !list.length }; } } }) });
  await openPage(s, '#sozlamalar', /1 ta kanal/);
  assert.match(s.host.textContent, /barcha kanallarga a’zo bo‘lmasa, kabinet ochilmaydi: @PhysicsHubUZ\./);
  press(s, 'Boshqarish ›');
  await s.until(() => /Kanalni ochish/.test(s.host.textContent));
  assert.match(s.host.textContent, /Physics Hub — kanalga o‘tish/); assert.match(s.host.textContent, /faqat ochiq \(@manzili bor\) kanallar/);
  const link = s.host.querySelector('a[href="https://t.me/PhysicsHubUZ"]'); assert.equal(link.target, '_blank');
  press(s, 'Kanal qo‘shish');
  await s.until(() => s.host.querySelector('.sheet input'));
  const input = s.host.querySelector('.sheet input');
  input.value = 'yoq_kanal'; inSheet(s, 'Tekshirish');
  await s.until(() => /Bunday kanal topilmadi/.test(s.host.querySelector('.sheet').textContent));
  input.value = 'https://t.me/Kimyo_UZ'; inSheet(s, 'Tekshirish');
  await s.until(() => /bot admin ✓/.test(s.host.querySelector('.sheet').textContent));
  assert.match(s.host.querySelector('.sheet').textContent, /Kanal qo‘shish[\s\S]*Kimyo[\s\S]*@Kimyo_UZ · bot admin ✓[\s\S]*A’zolik sharti hozir o‘chirilgan/);
  assert.deepEqual(sent, [], 'nothing is added before Tasdiqlash');
  inSheet(s, 'Tasdiqlash');
  await s.until(() => /Kimyo — kanalga o‘tish/.test(s.host.textContent) && !s.host.querySelector('.sheet'));
  assert.deepEqual([sent, checks], [[['add', '@Kimyo_UZ']], ['yoq_kanal', 'https://t.me/Kimyo_UZ']]);
  // Removing the last channel switches the condition off.
  list = [list[0]];
  press(s, 'Yangilash'); await settle();
  await openPage(s, '#sozlamalar', /1 ta kanal/); press(s, 'Boshqarish ›'); await s.until(() => /Kanalni ochish/.test(s.host.textContent));
  press(s, 'Olib tashlash');
  await s.until(() => s.host.querySelector('.sheet'));
  assert.match(s.host.querySelector('.sheet').textContent, /Bu oxirgi kanal: olib tashlansa, a’zolik sharti ham o‘chadi\./);
  inSheet(s, 'Tasdiqlash');
  await s.until(() => /Kanal yo‘q — a’zolik sharti o‘chirilgan\./.test(s.host.textContent));
  assert.deepEqual(sent.at(-1), ['remove', '@PhysicsHubUZ']);
});
test('Settings stay read-only until the settings list is installed, and say when no channel is set', async t => {
  const p = pilot();
  const s = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s, '#sozlamalar', /keyingi bosqichda/);
  assert(!buttons(s).some(b => ['O‘zgartirish', 'Yoqish', 'O‘chirish'].includes(b.textContent)));
  p.snapshot.settings = { channelGate: true, defaultTestMinutes: 45, requiredChannels: [] }; p.snapshot.channel = null;
  const s2 = setup(t, { answer: server({ data: p.snapshot }) });
  await openPage(s2, '#sozlamalar', /45 daqiqa/);
  assert.match(s2.host.textContent, /Kanal qolmagan — avval kanal qo‘shing/);
  assert.match(s2.host.textContent, /Majburiy kanallar[\s\S]*Keyinroq/, 'no management until it is installed');
  assert(!buttons(s2).some(b => ['Yoqish', 'O‘chirish'].includes(b.textContent)));
});

test('the sidebar refresh reads the dashboard and snapshot again and stays in the same section', async t => {
  const p = pilot(), s = setup(t, { answer: server({ data: p.snapshot }) });
  await ready(s);
  go(s, 'fanlar'); await s.until(() => s.host.querySelector('.open'));
  const before = s.calls.length;
  press(s, 'Yangilash');
  await s.until(() => s.calls.length >= before + 2 && s.host.querySelector('.open'));
  assert.deepEqual(s.calls.slice(before).map(c => c.target), [endpoint, snapshotUrl], 'one fresh dashboard and snapshot read');
  assert.equal(location.hash, '#fanlar', 'the same section opens again');
});

test('owner can explicitly open and close an existing active group; old and pending groups have no toggle',async t=>{
  const p=pilot(),sent=[];
  p.group.selfJoinOpen=false; p.group.selfJoinDescription='Boshlangich'; p.pending.selfJoinOpen=false;
  p.snapshot.groups.push({...p.group,id:id(),name:'Ochiq sinf',selfJoinOpen:true},
    {...p.group,id:id(),name:'Eski sinf',selfJoinOpen:undefined},
    {...p.group,id:id(),name:'Arxiv sinf',status:'archived',selfJoinOpen:true});
  const s=setup(t,{answer:server({data:p.snapshot,commands:{setGroupJoinOpen:body=>{
    sent.push(body);p.group.selfJoinOpen=body.open;if(body.description!==undefined)p.group.selfJoinDescription=body.description;return {id:body.groupId,open:body.open,description:p.group.selfJoinDescription};
  }}})});
  await openPage(s,'#guruhlar',/Ochiq sinf/);
  const groupRow=name=>[...s.host.querySelectorAll('.grow-row')].find(r=>r.textContent.includes(name));
  const marker=row=>row?.querySelector('[data-group-visibility]');
  assert.equal(marker(groupRow(p.group.name)).textContent,'\u{1F512} Yopiq');
  assert.equal(marker(groupRow('Ochiq sinf')).textContent,'\u{1F310} Ochiq');
  for(const name of ['Eski sinf','Arxiv sinf',p.pending.name])assert(!marker(groupRow(name)));
  assert.match(groupRow(p.group.name).textContent,/Ochiq test:/);
  await openPage(s,'#guruh-'+p.group.id,/Ommaviy guruh/);
  const toggle=()=>s.host.querySelector('[role=switch]');
  assert.equal(toggle().getAttribute('aria-checked'),'false');
  assert.equal(toggle().textContent,'Ommaviy guruh');assert(toggle().querySelector('.group-switch-track'));
  assert(!s.host.querySelector('textarea'));
  press(s,'Tavsif');
  const desc=()=>s.host.querySelector('.sheet textarea');
  assert.equal(desc().value,'Boshlangich');assert.equal(desc().maxLength,500);
  desc().value='Tashlab ketilgan';inSheet(s,'Bekor qilish');assert.equal(sent.length,0);
  press(s,'Tavsif');assert.equal(desc().value,'Boshlangich');desc().value='7-sinf';
  inSheet(s,'Saqlash');
  await s.until(()=>sent.length===1&&toggle()&&!s.host.querySelector('.sheet'));
  assert.deepEqual(sent,[{groupId:p.group.id,open:false,description:'7-sinf'}]);
  toggle().click();await s.until(()=>s.host.querySelector('.sheet'));assert.equal(sent.length,1);inSheet(s,'Tasdiqlash');
  await s.until(()=>toggle()?.getAttribute('aria-checked')==='true');
  assert.deepEqual(sent,[{groupId:p.group.id,open:false,description:'7-sinf'},{groupId:p.group.id,open:true}]);
  press(s,'Tavsif');assert.equal(desc().value,'7-sinf');inSheet(s,'Bekor qilish');
  toggle().click();inSheet(s,'Tasdiqlash');await s.until(()=>toggle()?.getAttribute('aria-checked')==='false');
  assert.deepEqual(sent,[{groupId:p.group.id,open:false,description:'7-sinf'},{groupId:p.group.id,open:true},{groupId:p.group.id,open:false}]);
  await openPage(s,'#guruh-'+p.pending.id,/Olimpiada/);
  assert(!toggle());
});


test('description save refuses stale openness before issuing a command',async t=>{
  const p=pilot(),sent=[];p.group.selfJoinOpen=false;p.group.selfJoinDescription='Eski tavsif';
  const s=setup(t,{answer:server({data:p.snapshot,commands:{setGroupJoinOpen:body=>{sent.push(body);return {id:p.group.id,open:body.open,description:body.description};}}})});
  await openPage(s,'#guruh-'+p.group.id,/Ommaviy guruh/);
  press(s,'Tavsif');s.host.querySelector('.sheet textarea').value='Yangi tavsif';
  p.group.selfJoinOpen=true;
  inSheet(s,'Saqlash');await s.until(()=>s.host.querySelector('.sheet [role=status]')?.textContent.includes('o\u2018zgargan'));
  assert.equal(sent.length,0);assert.equal(s.host.querySelector('.sheet textarea').value,'Yangi tavsif');
  inSheet(s,'Bekor qilish');assert(!s.host.querySelector('.sheet'));
});
test('the Owner treats a durable early closure as ended while preserving the scheduled deadline and result',async t=>{
  const p=pilot();
  const original=p.open.closesAt;
  p.open.closedEarlyAt=now-1000;
  const s=setup(t,{answer:server({data:p.snapshot})});
  await openPage(s,'#guruh-'+p.group.id,/Ochiq testlar/); s.host.querySelector('[data-group-tab=students]').click(); assert(buttons(s).find(b=>b.textContent==='Guruhdan chiqarish').disabled); s.host.querySelector('[data-group-tab=tests]').click();
  assert.match(s.host.textContent,/Muddatidan oldin yakunlangan/);
  assert.doesNotMatch(s.host.textContent,/Guruhda ochiq test bor/);
  assert.match(s.host.textContent,/1 ta natija/);
  await openPage(s,'#test-'+p.test.id,/Muddatidan oldin yakunlangan/);
  const {cleanSnapshot,buildModel,overview}=await import('../../apps/mini-app/owner-entrance/owner-model.mjs');
  const m=buildModel(cleanSnapshot(p.snapshot));
  assert.equal(m.isOpen(m.A.get(p.open.id)),false);
  assert.equal(overview(m).openAssignments,0);
  assert.equal(m.A.get(p.open.id).closesAt,original);
  assert.equal(m.resultsOfTest(p.test.id).length,1);
});
