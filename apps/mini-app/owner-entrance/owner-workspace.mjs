import { createOwnerMathCatalogPanel } from './owner-subject-panel.mjs';
import { createOwnerTransport, uuid, validGroupRevision } from './owner-transport.mjs';
import { ownerTitle } from './owner-route.mjs';


const subjectNames = { physics: 'Fizika' };
const cabinetId = value => typeof value === 'string' && /^[0-9]{10}$/.test(value);
const reasons = {
  not_student: 'Bu odam o‘quvchi emas (allaqachon xodim).',
  incomplete: 'Bu o‘quvchi ro‘yxatdan o‘tishni tugatmagan.',
  in_group: 'Bu o‘quvchi guruhda. Avval uni guruhdan chiqarish kerak.',
};
const faultTexts = {
  TARGET_NOT_STUDENT: 'Bu odam o‘quvchi emas, shuning uchun ustoz qilib bo‘lmaydi.',
  TARGET_INCOMPLETE: reasons.incomplete,
  TARGET_IN_GROUP: reasons.in_group,
  NOT_FOUND: 'Bunday ID topilmadi.',
  TEACHER_APPOINTMENT_UNAVAILABLE: 'Ustoz tayinlash hozir mavjud emas.',
};
const historyTime = new Intl.DateTimeFormat('uz-Latn-UZ',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Tashkent'});
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;
const overviewLabels = {
  activeTeachers: 'Faol ustozlar', activeStudents: 'Faol o‘quvchilar', activeGroups: 'Faol guruhlar',
  openAssignments: 'Hozir ochiq topshiriqlar', submittedLast7Days: 'So‘nggi 7 kundagi topshirishlar',
  pendingGroups: 'Tasdiq kutayotgan guruhlar', groupsWithoutUpcomingAssignment: 'Ochiq yoki rejalangan topshirig‘i yo‘q faol guruhlar',
};
// Only well-formed teachers from the server are shown; anything else is dropped, never displayed as text of unknown shape.
const cleanTeachers = list => (Array.isArray(list) ? list : []).filter(t => t && typeof t.name === 'string' && t.name.trim() && cabinetId(t.univeracademy_id) &&
  Array.isArray(t.subjects) && t.subjects.every(x => typeof x === 'string')).slice(0, 200);

// The Owner's page. Every screen is rebuilt from a fresh server answer for exactly this signed-in session;
// a changed session, a denial or a wrong answer replaces the page with a closed notice.
export function mountOwnerCabinet(host, options) {
  const doc = host.ownerDocument, win = doc.defaultView;
  const expected = options.identity.current();
  let controller, boundPerson = null, disposed = false, notice = '';
  const sameIdentity = () => {
    const now = options.identity.current();
    return expected && now && now.userId === expected.userId && now.generation === expected.generation;
  };
  const button = (name, click) => { const node = doc.createElement('button'); node.type = 'button'; node.textContent = name; node.onclick = click; return node; };
  function clear() { controller?.abort(); controller = null; host.replaceChildren(); }
  function panel(text, actions = []) {
    const section = doc.createElement('section'); section.className = 'status-card';
    const body = doc.createElement('p'); body.setAttribute('role', 'status'); body.textContent = text;
    section.append(body, ...actions); host.replaceChildren(section);
  }
  async function signout() {
    clear();
    try { if (sameIdentity()) await options.identity.signOut(expected); }
    catch { if (!disposed && sameIdentity()) panel('Chiqishni yakunlab bo‘lmadi.', [button('Qayta urinish', signout)]); }
  }

  // One screen from one fresh server answer: who is signed in, the Teachers made so far, and how to make a new one.
  function render(data, port, signal, flash) {
    const element = (tag, text, className) => { const node = doc.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const section = element('section', undefined, 'status-card owner-workspace');
    const header = element('header', undefined, 'owner-header');
    header.append(element('p', 'UNIVERACADEMY', 'owner-brand'), element('h1', ownerTitle), element('p', data.name));
    section.append(header);
    if (flash) { const done = element('p', flash); done.setAttribute('role', 'status'); section.append(done); }
    const counters = Object.entries(overviewLabels);
    if (data.overview && counters.every(([key]) => nonnegativeInteger(data.overview[key]))) {
      section.append(element('h2', 'Umumiy holat'));
      for (const [start, end] of [[0, 5], [5, counters.length]]) {
        if (start) section.append(element('h3', 'E’tibor kerak'));
        const summary = element('dl', undefined, 'owner-metrics');
        for (const [key, label] of counters.slice(start, end)) {
          const metric = element('div', undefined, 'owner-metric');
          metric.append(element('dt', label), element('dd', String(data.overview[key])));
          summary.append(metric);
        }
        section.append(summary);
      }
    }
    const teachers = cleanTeachers(data.teachers);
    section.append(element('h2', 'Ustozlar'));
    if (!teachers.length) section.append(element('p', 'Hozircha ustoz yo‘q.'));
    else {
      const list = element('ul');
      for (const t of teachers) list.append(element('li', t.name + ' · ID ' + t.univeracademy_id + (t.subjects.length ? ' · ' + t.subjects.map(x => subjectNames[x] ?? x).join(', ') : '') + (nonnegativeInteger(t.activeGroupCount) ? ' · Faol guruhlar: ' + t.activeGroupCount : '')));
      section.append(list);
    }
    if (Array.isArray(data.appointmentHistory)) {
      section.append(element('h2', 'Ustoz tayinlash tarixi'));
      const events = data.appointmentHistory.slice(0, 12).filter(x => x && nonnegativeInteger(x.atMs) &&
        x.atMs <= 253402300799999 && typeof x.actorName === 'string' && typeof x.targetName === 'string');
      if (!events.length) section.append(element('p', 'Hozircha tayinlash qayd etilmagan.'));
      else {
        const log = element('dl');
        for (const event of events) log.append(element('dt', historyTime.format(event.atMs)),
          element('dd', (event.actorName.trim() || 'Ega') + ': ' + (event.targetName.trim() || 'Hisob mavjud emas')));
        section.append(log);
      }
    }
    if (Array.isArray(data.accountRequestHistory)) {
      const requests = element('section');
      requests.append(element('h2', 'Hisobni o‘chirish so‘rovlari'));
      const entries = data.accountRequestHistory.slice(0, 12).filter(x => x && nonnegativeInteger(x.atMs) &&
        x.atMs <= 253402300799999 && typeof x.teacherName === 'string' && x.teacherName.trim());
      if (!entries.length) requests.append(element('p', 'Hozircha ustozlardan so‘rov qayd etilmagan.'));
      else {
        requests.append(element('p', 'Bu ro‘yxat faqat ko‘rish uchun. Hech qanday hisob avtomatik o‘chirilmaydi.'));
        const log = element('dl');
        for (const entry of entries) log.append(element('dt', historyTime.format(entry.atMs)), element('dd', entry.teacherName));
        requests.append(log);
      }
      section.append(requests);
    }
    const groups = element('section', undefined, 'owner-card');
    groups.append(element('h2', 'Guruhlar'));
    const groupStatus = element('p');
    groupStatus.setAttribute('role', 'status');
    const groupList = element('div'), groupDetail = element('div');
    groupDetail.setAttribute('aria-live', 'polite');
    const firstPage = button('Guruhlarni ko`rish', () => void loadGroups(null));
    groups.append(firstPage, groupStatus, groupList, groupDetail);
    section.append(groups);
    if (Object.getOwnPropertyDescriptor(data, 'canAddSubject')?.value === true) {
      const catalog = createOwnerMathCatalogPanel(doc, {enabled:true, addSubject:port.addSubject, isCurrent:sameIdentity, signal});
      if (catalog) section.append(catalog);
    }
    const groupText = value => typeof value === 'string' && value.trim().length > 0;
    const groupRow = row => row && uuid(row.id) && row.id === row.id.toLowerCase() && groupText(row.name) && groupText(row.subjectId);
    const groupSubject = id => Object.hasOwn(subjectNames, id) ? subjectNames[id] : id === 'mathematics' ? 'Matematika' : id;
    const active = () => !signal.aborted && sameIdentity();
    let groupBusy = false;
    async function groupRead(job, failed) {
      if (groupBusy || !active()) return;
      groupBusy = true;
      for (const action of groups.querySelectorAll('button')) action.disabled = true;
      try { await job(); }
      catch (error) { if (active()) failed(error); }
      finally {
        groupBusy = false;
        for (const action of groups.querySelectorAll('button')) action.disabled = false;
      }
    }
    async function loadGroups(after) {
      await groupRead(async () => {
        groupStatus.textContent = 'Guruhlar yuklanmoqda.';
        groupDetail.replaceChildren();
        const page = await port.groups(after);
        if (!active()) return;
        if (page?.transferEnabled !== false || !Array.isArray(page.groups) || page.groups.length > 20 ||
            !page.groups.every(groupRow) ||
            page.groups.some((row, i) => row.id <= (i ? page.groups[i - 1].id : after ?? '')) ||
            (page.nextAfter !== null && (page.groups.length !== 20 || page.nextAfter !== page.groups.at(-1).id))) throw new Error('groups');
        const list = element('ul');
        for (const group of page.groups) {
          const item = element('li');
          item.append(button(group.name + ' (' + groupSubject(group.subjectId) + ')', () => void openGroup(group)));
          list.append(item);
        }
        groupList.replaceChildren(list);
        if (page.nextAfter !== null) groupList.append(button('Keyingi sahifa', () => void loadGroups(page.nextAfter)));
        firstPage.textContent = after === null ? 'Ro`yxatni yangilash' : 'Birinchi sahifaga qaytish';
        groupStatus.textContent = page.groups.length ? 'Tafsilot uchun guruhni tanlang.' :
          after === null ? 'Hozircha faol guruh yo`q.' : 'Bu sahifada faol guruh yo`q.';
      }, error => {
        if (error.status === 404) groupList.replaceChildren();
        groupStatus.textContent = error.status === 404 ? 'Guruhlar bo`limi hozir mavjud emas.' :
          'Guruhlarni yuklab bo`lmadi. Qayta urinib ko`ring.';
      });
    }
    async function openGroup(group, snapshot = null) {
      await groupRead(async () => {
        groupDetail.replaceChildren(element('p', 'Guruh tafsilotlari yuklanmoqda.'));
        const detail = await port.group(group.id, snapshot);
        if (!active()) return;
        if (!groupRow(detail) || detail.id !== group.id || detail.transferEnabled !== false ||
            (detail.currentTeacher !== null && !groupText(detail.currentTeacher?.displayName)) ||
            !validGroupRevision(detail.revision) || (snapshot && detail.revision !== snapshot.revision) ||
            !Array.isArray(detail.destinations) || detail.destinations.length > 20 ||
            detail.destinations.some((row, i) => !uuid(row?.id) || row.id !== row.id.toLowerCase() ||
              !groupText(row.displayName) || row.id <= (i ? detail.destinations[i - 1].id : snapshot?.after ?? '')) ||
            (detail.nextAfter !== null && (detail.destinations.length !== 20 || detail.nextAfter !== detail.destinations.at(-1).id)) ||
            (detail.blocker !== null && (typeof detail.blocker !== 'string' || detail.destinations.length))) throw new Error('group');
        groupDetail.replaceChildren(element('h3', detail.name), element('p', 'Fan: ' + groupSubject(detail.subjectId)),
          element('p', 'Hozirgi ustoz: ' + (detail.currentTeacher?.displayName ?? 'Ma`lumot mavjud emas')));
        groupDetail.append(element('h4', "Mos ustozlar (faqat ko‘rish)"));
        if (detail.blocker !== null) {
          const message = new Map([
            ['EXAM_NOT_CLOSED', 'Guruhning imtihoni hali yopilmagan.'],
            ['GROUP_SCOPE_UNAVAILABLE', "Guruh bo‘yicha ustoz vakolati tasdiqlanmadi."],
            ['DATA_UNAVAILABLE', "Guruh bo‘yicha ma’lumot yetarli emas."],
          ]).get(detail.blocker) ?? "Hozir mos ustozlarni ko‘rsatib bo‘lmadi.";
          groupDetail.append(element('p', message));
        } else if (!detail.destinations.length) {
          groupDetail.append(element('p', snapshot ? 'Bu sahifada boshqa mos ustoz yo‘q.' : 'Hozircha mos ustoz topilmadi.'));
        } else {
          const list = element('ul');
          for (const row of detail.destinations) list.append(element('li', row.displayName));
          groupDetail.append(list);
        }
        if (detail.nextAfter !== null) groupDetail.append(button('Keyingi ustozlar', () =>
          void openGroup(group, { revision: detail.revision, after: detail.nextAfter })));
        if (snapshot) groupDetail.append(button('Birinchi ustozlar sahifasi', () => void openGroup(group)));
      }, error => {
        if (error.status === 409) {
          groupDetail.replaceChildren(element('p', "Guruh ma’lumoti o‘zgargan. Tafsilotni yangilang."),
            button('Guruh tafsilotini yangilash', () => void openGroup(group)));
          return;
        }
        groupDetail.replaceChildren(element('p', error.status === 404 ? 'Guruh mavjud emas. Ro`yxatni yangilang.' :
          'Guruh tafsilotlarini yuklab bo`lmadi. Qayta urinib ko`ring.'));
      });
    }
    section.append(element('h2', 'O‘qituvchi tayinlash'));
    if (data.canAssignTeacher !== true) section.append(element('p', 'Ustoz tayinlash hozir mavjud emas. O‘quvchini ID bo‘yicha topish mumkin.'));
    const label = element('label', 'O‘quvchining 10 xonali UniverAcademy ID raqami');
    const input = doc.createElement('input');
    input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 10; input.autocomplete = 'off'; input.name = 'univeracademy_id';
    label.append(doc.createElement('br'), input);
    const find = button('Topish', () => void lookup());
    const result = element('div'); result.setAttribute('aria-live', 'polite');
    const searchRow = element('div', undefined, 'owner-search');
    searchRow.append(label, find);
    section.append(searchRow, result, doc.createElement('hr'), button('Chiqish', signout));
    host.replaceChildren(section);
    let busy = false, found = null, key = null;
    const say = (text, ...actions) => { const line = element('p', text); line.setAttribute('role', 'status'); result.replaceChildren(line, ...actions); };
    const guard = async job => {
      if (busy || signal.aborted || !sameIdentity()) return;
      busy = true; find.disabled = true;
      try { await job(); }
      catch (error) {
        if (signal.aborted || !sameIdentity()) return;
        if (error.uncertain) say('Natija noma‘lum. Ro‘yxatni yangilab tekshiring.', button('Yangilash', open));
        else say(faultTexts[error.code] ?? 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.');
      } finally { busy = false; find.disabled = false; }
    };
    async function lookup() {
      const id = input.value.trim();
      found = null; key = null;
      if (!cabinetId(id)) { say('ID aynan 10 ta raqamdan iborat bo‘lishi kerak.'); return; }
      await guard(async () => {
        const student = await port.findStudent(id);
        if (signal.aborted || !sameIdentity() || input.value.trim() !== id) return;
        if (!student || student.found !== true || student.univeracademy_id !== id || typeof student.name !== 'string' || !student.name.trim()) { say('Bunday ID topilmadi.'); return; }
        found = { id, name: student.name.trim(), role: student.role, eligible: student.eligible === true, reason: student.reason };
        const target = found;
        key = crypto.randomUUID();
        const profileButton = button(target.name, () => showProfile(target, profileButton));
        profileButton.setAttribute('aria-haspopup', 'dialog');
        say('Profil topildi. ID: ' + id, profileButton);
      });
    }
    function showProfile(target, trigger) {
      if (signal.aborted || !sameIdentity() || found !== target || input.value.trim() !== target.id ||
          result.querySelector('dialog')) return;
      const dialog = element('dialog', undefined, 'owner-profile');
      dialog.setAttribute('aria-label', 'Topilgan profil');
      const finish = () => { dialog.remove(); if (trigger.isConnected) trigger.focus(); };
      dialog.addEventListener('close', finish, { once: true });
      const close = button('Profilni yopish', () => {
        if (typeof dialog.close === 'function') dialog.close();
        finish();
      });
      const roleNames = { student: 'O`quvchi', teacher: 'O`qituvchi', admin: 'Admin', owner: 'Ega' };
      const currentRole = Object.hasOwn(roleNames, target.role) ? roleNames[target.role] : 'Ko`rsatilmagan';
      const mayAssign = target.eligible && data.canAssignTeacher === true;
      const admin = button('Admin', null); admin.disabled = true;
      const actions = element('div', undefined, 'owner-profile-actions');
      if (mayAssign) actions.append(button('Ustoz qilish', () => { finish(); confirm(); }));
      else {
        const teacher = button('O`qituvchi', null); teacher.disabled = true;
        actions.append(teacher);
      }
      actions.append(admin);
      dialog.append(element('h2', target.name), element('p', 'UniverAcademy ID: ' + target.id),
        element('p', 'Hozirgi maqom: ' + currentRole), element('h3', 'Maqom tayinlash'), actions,
        element('p', 'Admin tayinlash hozircha faol emas.'));
      if (!mayAssign) dialog.append(element('p', !target.eligible && Object.hasOwn(reasons, target.reason)
        ? reasons[target.reason] : 'Ustoz tayinlash hozir mavjud emas.'));
      dialog.append(close);
      result.append(dialog);
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    }
    function confirm() {
      if (!found?.eligible || signal.aborted || !sameIdentity() || found.id !== input.value.trim() || data.canAssignTeacher !== true) return;
      const target = found, commandKey = key;
      say(target.name + ' fizika ustozi bo‘ladi va unga Telegramda xabar boradi. Tasdiqlaysizmi?',
        button('Ha, ustoz qilish', () => void guard(async () => {
          if (found !== target || input.value.trim() !== target.id) return;
          const made = await port.assignTeacher(target.id, commandKey);
          if (signal.aborted || !sameIdentity()) return;
          if (made?.univeracademy_id !== target.id) throw Object.assign(new Error('answer'), {});
          notice = target.name + ' endi fizika ustozi. Unga Telegramda xabar yuboriladi.';
          void open();
        })), button('Bekor qilish', () => { found = null; key = null; say('Bekor qilindi.'); }));
    }
    input.addEventListener('input', () => { found = null; key = null; result.replaceChildren(); });
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void lookup(); } });
  }
  async function open() {
    clear();
    if (disposed || !sameIdentity() || doc.visibilityState === 'hidden') return;
    controller = new AbortController();
    const { signal } = controller;
    panel('Ruxsat tekshirilmoqda…');
    const denied = status => {
      if (signal.aborted) return;
      clear();
      panel(status === 403 ? 'Bu kabinet faqat Ega uchun.' : 'Kirish sessiyasini tekshiring.', [button('Qayta tekshirish', open), button('Chiqish', signout)]);
    };
    const port = createOwnerTransport({ ...options, signal, expected, onDenied: denied });
    try {
      const data = await port.dashboard();
      if (signal.aborted || !sameIdentity()) return;
      if (data?.role !== 'owner' || !uuid(data.person_id) || boundPerson && data.person_id !== boundPerson || typeof data.name !== 'string' || !data.name.trim()) {
        denied(403); return;
      }
      boundPerson = data.person_id;
      render(data, port, signal, notice);
      notice = '';
    } catch { if (!signal.aborted) { clear(); panel('Kabinetni yuklab bo‘lmadi.', [button('Qayta urinish', open)]); } }
  }
  const unsubscribe = options.identity.subscribe(() => { clear(); if (sameIdentity()) void open(); });
  const resume = () => { if (doc.visibilityState !== 'hidden' && !controller) void open(); };
  doc.addEventListener('visibilitychange', resume);
  void open();
  return () => { disposed = true; clear(); unsubscribe(); doc.removeEventListener('visibilitychange', resume); };
}
