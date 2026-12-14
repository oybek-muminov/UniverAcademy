import { staffDestination } from './staff-route.mjs';
import { createStaffTransport, uuid } from './staff-transport.mjs';

export function button(doc, name, click) {
  const node = doc.createElement('button');
  node.type = 'button';
  node.textContent = name;
  node.onclick = click;
  return node;
}
export function alternateCabinet(doc, role) {
  const link = doc.createElement('a');
  link.href = role === 'teacher' ? '/admin' : '/';
  link.textContent = role === 'teacher' ? 'Admin bo‘limi' : 'O‘qituvchi kabineti';
  return link;
}
export function mountAuthenticatedWorkspace(host, options) {
  const doc = host.ownerDocument, win = doc.defaultView;
  const destination = staffDestination(win.location);
  if (!destination) {
    host.textContent = 'Kirish hozircha mavjud emas.';
    return () => {};
  }
  const {role} = destination;
  const expected = options.identity.current();
  let boundPerson = null, controller, cleanup, disposed = false;
  // `check` exists only while a verified cabinet is on screen; it re-reads the server's permission without touching the screen.
  let check = null, checking = false, note = null, slowTimer;
  function sameIdentity() {
    const now = options.identity.current();
    return expected && now && now.userId === expected.userId && now.generation === expected.generation;
  }
  function clear() {
    controller?.abort(); controller = null;
    check = null; checking = false; note = null; win.clearTimeout(slowTimer);
    cleanup?.(); cleanup = null;
    host.replaceChildren();
  }
  // Optional email reminder (teacher only): shown when the signed-in Clerk
  // user has no verified email. Adding an email is voluntary and never gates
  // the cabinet; "Keyinroq" snoozes it on this device for 7 days.
  const EMAIL_SNOOZE_MS = 7 * 86400000;
  function snoozed() {
    try { return Number(win.localStorage.getItem('ua-teacher-email-reminder:' + expected.userId) || 0) > Date.now(); }
    catch { return false; }
  }
  function snooze() {
    try { win.localStorage.setItem('ua-teacher-email-reminder:' + expected.userId, String(Date.now() + EMAIL_SNOOZE_MS)); } catch {}
  }
  function showEmailReminder() {
    const reminder = options.emailReminder;
    if (role !== 'teacher' || !reminder || !Array.isArray(reminder.verifiedEmails) ||
        reminder.verifiedEmails.length || typeof reminder.addEmail !== 'function' || snoozed()) return;
    const box = doc.createElement('section');
    box.className = 'card email-reminder';
    const text = doc.createElement('p'); text.setAttribute('role', 'status');
    const row = doc.createElement('div'); row.className = 'email-reminder-row';
    const field = doc.createElement('label'); field.className = 'email-reminder-field';
    const input = doc.createElement('input'); input.type = 'email'; input.autocomplete = 'email'; input.required = true;
    const codeInput = doc.createElement('input'); codeInput.inputMode = 'numeric'; codeInput.autocomplete = 'one-time-code'; codeInput.required = true;
    let stage = 'ask', busy = false, emailValue = '', flash = null;
    const render = () => {
      row.replaceChildren();
      field.hidden = stage === 'ask';
      if (stage === 'ask') {
        text.textContent = 'Email kiritilmagan. Email qo‘shsangiz, kompyuterdan ham shu email bilan kira olasiz.';
        row.append(button(doc, 'Email qo‘shish', () => { stage = 'email'; render(); }),
          button(doc, 'Keyinroq', () => { snooze(); box.remove(); }));
      } else if (stage === 'email') {
        text.textContent = 'Email manzilini kiriting. Shu manzilga tasdiqlash kodi yuboriladi.';
        field.replaceChildren('Elektron pochta ', input);
        row.append(button(doc, 'Kod yuborish', () => void submitEmail()),
          button(doc, 'Bekor qilish', () => void cancel()));
      } else if (stage === 'code') {
        text.textContent = `Kod ${emailValue} manziliga yuborildi. Uni kiriting.`;
        field.replaceChildren('Tasdiqlash kodi ', codeInput);
        row.append(button(doc, 'Tasdiqlash', () => void submitCode()),
          button(doc, 'Kod qayta yuborish', () => void resend()),
          button(doc, 'Bekor qilish', () => void cancel()));
      } else {
        field.hidden = true;
        text.textContent = 'Email qo‘shildi. Kompyuterda kirganda aynan shu emailni ishlating (Google bilan kirsangiz ham shu email bo‘lsin). Diqqat: boshqa email bilan kirsangiz, bo‘sh yangi hisob ochiladi va kabinet uni kiritmaydi.';
        row.append(button(doc, 'Yopish', () => box.remove()));
      }
      if (flash) { text.textContent = flash; flash = null; }
    };
    async function submitEmail() {
      if (busy) return;
      emailValue = input.value.trim();
      if (!emailValue || emailValue.length > 254) { text.textContent = 'Email manzilini to‘liq kiriting.'; return; }
      busy = true;
      try { await reminder.addEmail(emailValue); stage = 'code'; }
      catch (error) { flash = error?.code === 'EMAIL_TAKEN' ? 'Bu email boshqa hisobda band. Boshqa email kiriting yoki ega bilan bog‘laning.' : 'Kod yuborilmadi. Qayta urinib ko‘ring.'; }
      finally { busy = false; render(); }
    }
    async function resend() {
      if (busy) return;
      busy = true;
      try { if (reminder.resendEmail) await reminder.resendEmail(); else await reminder.addEmail(emailValue); text.textContent = `Kod ${emailValue} manziliga qayta yuborildi.`; }
      catch { text.textContent = 'Kod qayta yuborilmadi. Qayta urinib ko‘ring.'; }
      finally { busy = false; }
    }
    async function submitCode() {
      if (busy) return;
      const code = codeInput.value.trim();
      if (!code) return;
      busy = true;
      try { await reminder.verifyEmail(code); stage = 'done'; reminder.verifiedEmails.push(emailValue); }
      catch { flash = 'Kod mos kelmadi. Yuborilgan kodni tekshirib, qayta kiriting.'; }
      finally { busy = false; render(); }
    }
    async function cancel() {
      if (busy) return;
      busy = true;
      try { await reminder.cancelEmail?.(); } catch { /* an unverified address may already be gone */ }
      busy = false; stage = 'ask'; render();
    }
    box.append(text, field, row);
    render();
    host.prepend(box);
  }
  function notify(text, action) {
    if (!text) { note?.remove(); note = null; return; }
    if (!note) { note = doc.createElement('div'); note.className = 'session-note'; note.setAttribute('role', 'status'); }
    const message = doc.createElement('span'); message.textContent = text;
    note.replaceChildren(message, ...(action ? [action] : []));
    host.prepend(note);
  }
  // Returning to the tab: keep the page and any unsent typing, check permission quietly in the background.
  async function recheck() {
    const run = check, own = controller;
    if (!run || checking || disposed || !sameIdentity()) return;
    checking = true;
    win.clearTimeout(slowTimer);
    slowTimer = win.setTimeout(() => { if (check === run) notify('Ruxsat tekshirilmoqda…'); }, 400);
    try {
      await run();
      if (check === run && !own.signal.aborted) notify('');
    } catch {
      // A real denial already replaced the page through `denied`. Anything else is only a failed look-up.
      if (check === run && !own.signal.aborted) notify('Ruxsatni tekshirib bo‘lmadi. Yozganlaringiz saqlangan.', button(doc, 'Qayta tekshirish', () => void recheck()));
    } finally {
      if (check === run) { win.clearTimeout(slowTimer); checking = false; }
    }
  }
  function panel(text, actions = []) {
    const section = doc.createElement('section'); section.className = 'status-card';
    const body = doc.createElement('p'); body.setAttribute('role','status'); body.textContent = text;
    section.append(body, ...actions); host.replaceChildren(section);
  }
  async function signout() {
    clear();
    try { if (sameIdentity()) await options.identity.signOut(expected); }
    catch { if (!disposed && sameIdentity()) panel('Chiqishni yakunlab bo‘lmadi.', [button(doc, 'Qayta urinish', signout)]); }
  }
  async function open() {
    clear();
    if (disposed || !sameIdentity() || doc.visibilityState === 'hidden') return;
    controller = new AbortController();
    const { signal } = controller;
    panel('Ruxsat tekshirilmoqda…');
    function denied(status) {
      if (signal.aborted) return;
      clear();
      const actions = [button(doc, 'Qayta tekshirish', open), button(doc,'Chiqish',signout)];
      if (status === 403) actions.unshift(alternateCabinet(doc, role));
      panel(status === 403 ? 'Bu bo‘lim uchun ruxsat berilmagan.' : 'Kirish sessiyasini tekshiring.', actions);
    }
    const port = createStaffTransport({...options, role, signal, expected, onDenied:denied});
    async function dashboard() {
      const data = await port.request('dashboard');
      if (signal.aborted || !sameIdentity()) throw Error('Sessiya o‘zgardi.');
      if (data?.role !== role || !uuid(data.person_id) || boundPerson && data.person_id !== boundPerson ||
          !Array.isArray(data.groups) || role === 'teacher' && !['subjects','tests','assignments','results'].every(key => Array.isArray(data[key]))) {
        denied(403); throw Error('Kabinetni tasdiqlab bo‘lmadi.');
      }
      boundPerson = data.person_id;
      return data;
    }
    const verify = async () => { await dashboard(); };
    try {
      const [data, views] = await Promise.all([dashboard(), import('./staff-views.mjs')]);
      if (signal.aborted || !sameIdentity()) return;
      check = verify;
      const lifecycle = {signal, dashboard, signout};
      cleanup = role === 'teacher' ? views.teacherView(host, port, data, lifecycle) : views.adminView(host, data, lifecycle);
      showEmailReminder();
    } catch {
      if (!signal.aborted) { clear(); panel('Kabinetni yuklab bo‘lmadi.', [button(doc, 'Qayta urinish', open)]); }
    }
  }
  const unsubscribe = options.identity.subscribe(() => { clear(); if (sameIdentity()) void open(); });
  // Leaving the tab never clears the cabinet: unsent typing must survive switching windows.
  const resume = () => {
    if (doc.visibilityState === 'hidden') return;
    if (!controller) void open(); else void recheck();
  };
  const pageshow = event => {
    if (!event.persisted || doc.visibilityState === 'hidden') return;
    if (!controller) void open(); else void recheck();
  };
  win.addEventListener('pageshow', pageshow);
  doc.addEventListener('visibilitychange', resume);
  void open();
  return () => {
    disposed = true; clear(); unsubscribe();
    win.removeEventListener('pageshow', pageshow);
    doc.removeEventListener('visibilitychange', resume);
  };
}
