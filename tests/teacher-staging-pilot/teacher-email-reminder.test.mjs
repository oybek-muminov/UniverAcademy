// The teacher email reminder: shown only without a verified email, snoozable
// for 7 days, with Clerk-side add/verify/cancel supplied by the entrance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';

const {JSDOM} = createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
const origin = 'https://ustoz.univeracademy.uz';
const person = crypto.randomUUID();
const identityValue = {userId:'provider-staff',generation:'session-1'};
const success = value => new Response(JSON.stringify({data:value}), {headers:{'content-type':'application/json','cache-control':'no-store'}});
function located(response, url) { Object.defineProperty(response,'url',{value:url}); return response; }
function context(dom,t) {
  for(const [name,value] of Object.entries({window:dom.window,document:dom.window.document,location:dom.window.location,Option:dom.window.Option})) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
    t.after(() => { if(previous) Object.defineProperty(globalThis,name,previous); else delete globalThis[name]; });
  }
  t.after(() => dom.window.close());
}
async function loader(t) {
  const hooks = registerHooks({ resolve(specifier,ctx,next) {
    let value;
    if(specifier.endsWith('?raw')) value = readFileSync(new URL(specifier.split('?')[0],ctx.parentURL),'utf8');
    else if(specifier.includes('?url&no-inline')) value = '/assets/'+specifier.split('/').at(-1).split('?')[0];
    else if(specifier.endsWith('.css')) value = '';
    else return next(specifier,ctx);
    return {url:'data:text/javascript,'+encodeURIComponent('export default '+JSON.stringify(value)),shortCircuit:true};
  }});
  t.after(() => hooks.deregister());
  return (await import('../../apps/mini-app/teacher-entrance/staff-workspace.mjs')).mountAuthenticatedWorkspace;
}
async function setup(t, reminder, {presetSnooze = false} = {}) {
  const dom = new JSDOM('<div id="host"></div>',{url:origin+'/',pretendToBeVisual:true});
  context(dom,t);
  if (presetSnooze) dom.window.localStorage.setItem('ua-teacher-email-reminder:' + identityValue.userId, String(Date.now() + 86400000));
  const mountAuthenticatedWorkspace = await loader(t);
  const host = document.getElementById('host');
  const issued = new Set();
  let n = 0;
  const dispose = mountAuthenticatedWorkspace(host, {
    origin, emailReminder: reminder,
    identity: {current:()=>identityValue, subscribe:()=>()=>{}, async signOut(){}},
    async getCurrentClerkToken() { const token = 'signed.' + (++n); issued.add('Bearer ' + token); return token; },
    async fetch(url, options) {
      assert(issued.delete(options.headers.get('authorization')));
      if (new URL(url).pathname.endsWith('/available-students')) return located(success({students:[],nextCursor:null}), url);
      return located(success({role:'teacher',person_id:person,name:'Ustoz',groups:[{id:crypto.randomUUID(),name:'G1',subjectId:'physics',status:'active',members:[]}],subjects:[{id:'physics',title:'Fizika'}],tests:[],assignments:[],results:[]}), url);
    },
  });
  t.after(() => { try { dispose(); } catch { /* test globals may already be restored */ } });
  async function until(check) {
    for(let i=0;i<200;i++) { if(check()) return; await pause(5); }
    assert.fail('View did not settle: ' + host.textContent.slice(0, 240));
  }
  const banner = () => host.querySelector('.email-reminder');
  const button = name => [...(banner()?.querySelectorAll('button') ?? [])].find(b => b.textContent === name);
  return {host, until, banner, button};
}
const reminder = (over = {}) => ({
  verifiedEmails: [],
  async addEmail() {},
  async verifyEmail() {},
  async resendEmail() {},
  async cancelEmail() {},
  ...over,
});

test('reminder shows without a verified email', async t => {
  const noEmail = await setup(t, reminder());
  await noEmail.until(() => noEmail.banner()?.textContent.includes('Email kiritilmagan'));
  assert.ok(noEmail.button('Email qo‘shish'));
  assert.ok(noEmail.button('Keyinroq'));
});

test('reminder stays away when a verified email exists', async t => {
  const hasEmail = await setup(t, reminder({verifiedEmails: ['ustoz@example.uz']}));
  await hasEmail.until(() => hasEmail.host.textContent.includes('Ustoz'));
  assert.equal(hasEmail.banner(), null);
});

test('"Keyinroq" hides the reminder for 7 days on this device', async t => {
  const h = await setup(t, reminder());
  await h.until(() => h.button('Keyinroq'));
  h.button('Keyinroq').click();
  assert.equal(h.banner(), null);
  const until = Number(h.host.ownerDocument.defaultView.localStorage.getItem('ua-teacher-email-reminder:' + identityValue.userId));
  assert.ok(until > Date.now() + 6 * 86400000 && until <= Date.now() + 7 * 86400000 + 60000, String(until));
});

test('a snoozed reminder stays hidden on the next open', async t => {
  const h = await setup(t, reminder(), {presetSnooze: true});
  await h.until(() => h.host.textContent.includes('Ustoz'));
  assert.equal(h.banner(), null);
});

test('taken email and cancel cleanup are reported without merging accounts', async t => {
  let cancelled = false;
  const h = await setup(t, reminder({
    addEmail: async () => { throw Object.assign(Error('taken'), {code: 'EMAIL_TAKEN'}); },
    cancelEmail: async () => { cancelled = true; },
  }));
  await h.until(() => h.button('Email qo‘shish'));
  h.button('Email qo‘shish').click();
  await h.until(() => h.banner().querySelector('input[type="email"]'));
  h.banner().querySelector('input[type="email"]').value = 'band@example.uz';
  [...h.banner().querySelectorAll('button')].find(b => b.textContent === 'Kod yuborish').click();
  await h.until(() => h.banner().textContent.includes('boshqa hisobda band'));
  assert.ok(!cancelled);
  [...h.banner().querySelectorAll('button')].find(b => b.textContent === 'Bekor qilish').click();
  await h.until(() => h.button('Email qo‘shish'));
  assert.ok(cancelled, 'unverified email cleanup runs on cancel');
});

test('verified email closes the flow with the same-email warning', async t => {
  const seen = [];
  const h = await setup(t, reminder({
    addEmail: async email => { seen.push(email); },
    verifyEmail: async code => { seen.push(code); },
  }));
  await h.until(() => h.button('Email qo‘shish'));
  h.button('Email qo‘shish').click();
  await h.until(() => h.banner().querySelector('input[type="email"]'));
  h.banner().querySelector('input[type="email"]').value = 'yangi@example.uz';
  [...h.banner().querySelectorAll('button')].find(b => b.textContent === 'Kod yuborish').click();
  await h.until(() => h.banner().querySelector('input[inputmode="numeric"]'));
  h.banner().querySelector('input[inputmode="numeric"]').value = '123456';
  [...h.banner().querySelectorAll('button')].find(b => b.textContent === 'Tasdiqlash').click();
  await h.until(() => h.banner().textContent.includes('Email qo‘shildi'));
  assert.match(h.banner().textContent, /boshqa email bilan kirsangiz, bo‘sh yangi hisob ochiladi/);
  assert.deepEqual(seen, ['yangi@example.uz', '123456']);
});

test('the reminder opens as a dialog above the page, and Escape snoozes it like Keyinroq', async t => {
  const h = await setup(t, reminder());
  await h.until(() => h.banner());
  const layer = h.host.querySelector('.alert-layer');
  assert(layer && layer.contains(h.banner()), 'the reminder sits in the overlay layer, not in the page flow');
  assert.equal(h.banner().getAttribute('role'), 'dialog');
  assert(!h.host.firstElementChild.classList.contains('email-reminder'), 'nothing is pushed above the cabinet');
  h.host.ownerDocument.dispatchEvent(new h.host.ownerDocument.defaultView.KeyboardEvent('keydown', {key:'Escape'}));
  assert.equal(h.host.querySelector('.alert-layer'), null);
  assert(Number(h.host.ownerDocument.defaultView.localStorage.getItem('ua-teacher-email-reminder:' + identityValue.userId)) > Date.now());
});

test('the profile shows the email, or adds one through the same dialog starting at the address', async t => {
  const added = [];
  const r = reminder({ async addEmail(email) { added.push(email); } });
  const h = await setup(t, r, {presetSnooze: true});
  const card = () => h.host.querySelector('#profile-email');
  await h.until(() => card());
  assert.equal(h.banner(), null, 'a snoozed reminder stays away');
  assert.match(card().textContent, /Email kiritilmagan/);
  [...card().querySelectorAll('button')].find(b => b.textContent === 'Email qo‘shish').click();
  await h.until(() => h.banner());
  assert(!h.banner().querySelector('label').hidden, 'the dialog opens at the address step');
  h.banner().querySelector('input[type=email]').value = 'ustoz@example.org';
  h.button('Kod yuborish').click();
  await h.until(() => h.button('Tasdiqlash'));
  h.banner().querySelector('input[inputmode=numeric]').value = '123456';
  h.button('Tasdiqlash').click();
  await h.until(() => h.button('Yopish'));
  h.button('Yopish').click();
  assert.equal(h.host.querySelector('.alert-layer'), null);
  assert.deepEqual(added, ['ustoz@example.org']);
  assert.match(card().textContent, /ustoz@example\.org/);
  assert.equal(card().querySelector('button'), null, 'with an email there is nothing to add');
});

test('cancelling from the profile closes the dialog instead of asking the reminder question', async t => {
  const h = await setup(t, reminder(), {presetSnooze: true});
  await h.until(() => h.host.querySelector('#profile-email button'));
  h.host.querySelector('#profile-email button').click();
  await h.until(() => h.button('Bekor qilish'));
  h.button('Bekor qilish').click();
  await h.until(() => !h.host.querySelector('.alert-layer'));
});

test('a first-email reverification requirement is explained without pretending a code was sent', async t => {
  const h=await setup(t,reminder({addEmail:async()=>{throw Object.assign(Error('blocked'),{code:'EMAIL_REVERIFICATION_REQUIRED'});}}));
  await h.until(()=>h.button('Email qo‘shish'));
  h.button('Email qo‘shish').click();
  h.banner().querySelector('input[type=email]').value='teacher@example.org';
  h.button('Kod yuborish').click();
  await h.until(()=>h.banner().textContent.includes('Telegram orqali hisobni tasdiqlash'));
  assert(!h.banner().querySelector('input[inputmode=numeric]'));
  assert(h.button('Bekor qilish'));
});
