import { createOwnerTransport, uuid } from './owner-transport.mjs';
import { ownerTitle } from './owner-route.mjs';
import { renderBlocks } from '../src/rich-blocks.mjs';
import { BUCKETS, GOOD, average, buildModel, bucketOf, cleanSnapshot, distribution, goodShare, overview, page, subjectName } from './owner-model.mjs';

// The Owner's page: a left section list and one working area. Every screen is drawn from a fresh server answer
// for exactly this signed-in session; a changed session, a denial or a wrong answer replaces the page with a closed notice.
// All server text goes in through text nodes — never as HTML.

const MON = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const tz = ms => new Date(ms + 5 * 36e5), p2 = n => String(n).padStart(2, '0');
const day = ms => { if (ms === null) return '—'; const d = tz(ms); return d.getUTCDate() + '-' + MON[d.getUTCMonth()]; };
const full = ms => { if (ms === null) return '—'; const d = tz(ms); return `${d.getUTCDate()}-${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
const col = hue => `oklch(0.58 0.15 ${hue})`;
const reasons = {
  not_student: 'Bu odam o‘quvchi emas (allaqachon xodim).',
  incomplete: 'Bu o‘quvchi ro‘yxatdan o‘tishni tugatmagan.',
  in_group: 'Bu o‘quvchi guruhda. Avval uni guruhdan chiqarish kerak.',
};
const faultTexts = {
  TARGET_NOT_STUDENT: 'Bu odam o‘quvchi emas, shuning uchun ustoz qilib bo‘lmaydi.',
  TARGET_INCOMPLETE: reasons.incomplete, TARGET_IN_GROUP: reasons.in_group,
  NOT_FOUND: 'Bunday ID topilmadi.', TEACHER_APPOINTMENT_UNAVAILABLE: 'Ustoz tayinlash hozir mavjud emas.',
  SUBJECT_DUPLICATE: 'Bunday nomli fan allaqachon bor.', VALIDATION_ERROR: 'Ma’lumot noto‘g‘ri. Tekshirib, qayta urinib ko‘ring.',
  SUBJECTS_UNAVAILABLE: 'Fan qo‘shish hozir mavjud emas.',
  GROUP_HAS_OPEN_TEST: 'Guruhda ochiq test bor. Test muddati tugagach qayta urinib ko‘ring.',
  TEACHER_HAS_OPEN_TEST: 'Ustozning guruhlaridan birida ochiq test bor. Test muddati tugagach qayta urinib ko‘ring.',
  GROUP_WITHOUT_TEACHER: 'Guruh ustozsiz. Ustozsiz guruhga o‘quvchi qo‘shilmaydi va test berilmaydi.',
  TARGET_NOT_TEACHER: 'Bu odam ustoz emas.', TEACHER_NOT_IN_GROUP: 'Ustoz bu guruhda emas.',
  TEACHER_HAS_GROUPS: 'Ustozning guruhi bor. Fanni faqat guruhi yo‘q ustozga o‘zgartirish mumkin.',
  STAFF_COMMANDS_UNAVAILABLE: 'Bu amal hozir mavjud emas.',
  GROUP_NOT_EMPTY: 'Guruhda o‘quvchi yoki ochiq test bor, shuning uchun o‘chirib bo‘lmaydi.',
  TEACHER_UNAVAILABLE: 'Bu guruh yoki testning ustozi hozir faol emas, shuning uchun amalni bajarib bo‘lmaydi.',
  EMPTY_GROUP: 'Guruhda o‘quvchi yo‘q. Avval o‘quvchi qo‘shing.', GROUP_MEMBERSHIP_CONFLICT: 'Bu o‘quvchi allaqachon boshqa guruhda.',
  ACTIVE_EXAM_OR_RECOVERY: 'O‘quvchi hozir test ishlayapti. Test tugagach qayta urinib ko‘ring.',
  MEMBERSHIP_BUSY: 'Guruh yoki o\u2018quvchi ma\u2019lumoti hozir band. Birozdan keyin qayta urinib ko\u2018ring.',
  TEST_IN_USE: 'Bu testning ochiq topshirig‘i bor. Muddati tugagach o‘chirish mumkin.', GROUP_PENDING: 'Guruh hali tasdiqlanmagan.',
  GROUP_ARCHIVED: 'Guruh arxivda.', ASSIGNMENT_CONFLICT: 'Bu test shu guruhga oldin berilgan. Ro\u2018yxatni yangilab, boshqa testni tanlang.', TEST_NOT_PUBLISHED: 'Test hali nashr qilinmagan.',
  MATCHING_SCHEMA_UNAVAILABLE: 'Bu test turini guruhga berish hozircha mavjud emas. Tizim sozlamasini tekshirish kerak.',
  VERSION_FROZEN: 'Bu turdagi testni hozircha o‘chirib bo‘lmaydi.',
  SUPERVISOR_UNCHANGED: 'Bu ustoz allaqachon shu guruh nazoratchisi.', SUBJECT_MISMATCH: 'Ustoz boshqa fanda. Nazoratchi guruhga biriktirilgan ustoz bo‘ladi.',
  TEACHER_ALREADY_IN_GROUP: 'Bu ustoz allaqachon shu guruhda.',
  SUBJECT_TAKEN: 'Bu fanda guruhda ustoz bor. Avval o‘sha ustozni bo‘shating.',
  GROUP_WITHOUT_SUPERVISOR: 'Guruhda nazoratchi yo‘q. O‘quvchilarni hozircha Ega boshqaradi.',
  NOT_GROUP_SUPERVISOR: 'Bu amalni faqat guruh nazoratchisi bajaradi.',
  GROUP_HAS_OTHER_TEACHERS: 'Guruhda boshqa ustozlar bor. Guruhni faqat yakka ustoz o‘chira oladi.',
  FEATURE_NOT_INSTALLED: 'Ega guruhi hozircha bu muhitda yoqilmagan.',
  SETTINGS_UNAVAILABLE: 'Sozlamani saqlash hozir mavjud emas.',
  CHANNEL_INVALID: 'Kanal manzilini @kanal_nomi yoki https://t.me/kanal_nomi ko‘rinishida yozing.',
  CHANNEL_ALREADY_LISTED: 'Bu kanal ro‘yxatda bor.', CHANNEL_LIMIT: 'Ko‘pi bilan 10 ta kanal qo‘shish mumkin.',
  CHANNEL_NOT_FOUND: 'Bunday kanal topilmadi. Manzilni tekshiring.', CHANNEL_NOT_A_CHANNEL: 'Bu kanal emas (guruh yoki boshqa chat). Faqat ochiq kanal qo‘shiladi.',
  CHANNEL_BOT_NOT_ADMIN: 'UniverAcademy boti bu kanalda admin emas. Avval botni kanalga admin qiling.',
  CHANNEL_CHECK_UNAVAILABLE: 'Telegram hozir javob bermadi. Birozdan keyin qayta urinib ko‘ring.', CHANNEL_NOT_LISTED: 'Bu kanal ro‘yxatda yo‘q.',
};
const ACTIONS = {
  assignTeacher: 'Ustoz tayinlandi', createGroup: 'Guruh yaratildi', approveGroup: 'Guruh tasdiqlandi', addMember: 'Guruhga o‘quvchi qo‘shildi',
  addSubject: 'Fan qo‘shildi', setStudentAccess: 'O‘quvchi kirishi o‘zgartirildi', releaseTeacher: 'Ustoz guruhdan bo‘shatildi',
  removeTeacher: 'Ustozlikdan olindi', changeTeacherSubject: 'Ustoz fani o‘zgartirildi', setGroupSupervisor: 'Guruh nazoratchisi almashtirildi',
  attachGroupTeacher: 'Ustoz guruhga biriktirildi', detachGroupTeacher: 'Ustoz guruhdan bo‘shatildi', clearGroupSupervisor: 'Nazoratchi olib tashlandi',
  setPlatformSetting: 'Sozlama o‘zgartirildi', addRequiredChannel: 'Majburiy kanal qo‘shildi', removeRequiredChannel: 'Majburiy kanal olib tashlandi', removeMember: 'Guruhdan o‘quvchi chiqarildi', moveMember: 'O‘quvchi boshqa guruhga o‘tkazildi', deleteGroup: 'Guruh o‘chirildi', importTest: 'Test yuklandi', updateDraft: 'Test tahrirlandi',
  publishTest: 'Test nashr qilindi', assignTest: 'Test guruhga berildi', deleteTest: 'Test o‘chirildi', createInvite: 'Taklifnoma yaratildi',
  sendInvite: 'Taklifnoma yuborildi', requestAccountDeletion: 'Hisobni o‘chirish so‘raldi',
};
const SECTIONS = [
  ['holat', 'Univer Academy'], ['fanlar', 'Fanlar'], ['adminlar', 'Adminlar'], ['oqituvchilar', 'O‘qituvchilar'],
  ['guruhlar', 'Guruhlar'], ['oquvchilar', 'O‘quvchilar'], ['testlar', 'Testlar'], ['sorovlar', 'So‘rovlar'],
];
// Section icons from the mockup: fixed shapes only, built as SVG nodes (never parsed from text).
const ICONS = {
  holat: [['rect', { x: 3, y: 3, width: 7, height: 9, rx: 1.5 }], ['rect', { x: 14, y: 3, width: 7, height: 5, rx: 1.5 }], ['rect', { x: 14, y: 12, width: 7, height: 9, rx: 1.5 }], ['rect', { x: 3, y: 16, width: 7, height: 5, rx: 1.5 }]],
  fanlar: [['path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z' }], ['path', { d: 'M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5' }]],
  adminlar: [['path', { d: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z' }]],
  oqituvchilar: [['circle', { cx: 9, cy: 8, r: 3.5 }], ['path', { d: 'M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5' }], ['path', { d: 'M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.4 3.6 5.2' }]],
  guruhlar: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2.5 }], ['path', { d: 'M3 9h18M8 4v16' }]],
  oquvchilar: [['path', { d: 'M2 9l10-5 10 5-10 5z' }], ['path', { d: 'M6 11v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5' }], ['path', { d: 'M22 9v6' }]],
  testlar: [['path', { d: 'M7 3h7l5 5v13H7z' }], ['path', { d: 'M14 3v5h5' }], ['path', { d: 'M10 14l2 2 4-4' }]],
  sorovlar: [['path', { d: 'M4 4h16v12H8l-4 4z' }], ['path', { d: 'M9 9h6M9 12h4' }]],
  sozlamalar: [['circle', { cx: 12, cy: 12, r: 3 }], ['path', { d: 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z' }]],
};
const DETAIL = { fan: 'fanlar', ustoz: 'oqituvchilar', guruh: 'guruhlar', oquvchi: 'oquvchilar', test: 'testlar' };

export function mountOwnerCabinet(host, options) {
  const doc = host.ownerDocument;
  const expected = options.identity.current();
  const groupTabs = new Map();
  let controller, boundPerson = null, disposed = false, notice = '', reopenChannels = false;
  const sameIdentity = () => {
    const now = options.identity.current();
    return expected && now && now.userId === expected.userId && now.generation === expected.generation;
  };

  const svgNs = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const svg = doc.createElementNS(svgNs, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const [tag, attrs] of ICONS[name==='fikrlar'?'sorovlar':name]) { const el = doc.createElementNS(svgNs, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); svg.append(el); }
    return svg;
  }
  // h('tag.class', {attrs}, ...children): strings become text nodes; on* are listeners; --x are CSS variables.
  function h(spec, props, ...children) {
    const [tag, ...classes] = spec.split('.');
    const node = doc.createElement(tag || 'div');
    if (classes.length) node.className = classes.join(' ');
    for (const [k, v] of Object.entries(props ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k.startsWith('--')) node.style.setProperty(k, v);
      else if (k === 'class') node.className += (node.className ? ' ' : '') + v;
      else node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) node.append(c instanceof doc.defaultView.Node ? c : String(c));
    return node;
  }
  const button = (name, click, cls = '', props = {}) => h('button.btn' + (cls ? '.' + cls : ''), { type: 'button', onclick: click, ...props }, name);
  function clear() { controller?.abort(); controller = null; host.replaceChildren(); }
  function panel(text, actions = []) {
    host.replaceChildren(h('section.status-card', null, h('p', { role: 'status' }, text), ...actions));
  }
  async function signout() {
    clear();
    try { if (sameIdentity()) await options.identity.signOut(expected); }
    catch { if (!disposed && sameIdentity()) panel('Chiqishni yakunlab bo‘lmadi.', [button('Qayta urinish', signout)]); }
  }

  function render(data, snapRaw, port, signal, flash) {
    let m;
    try { m = buildModel(cleanSnapshot(snapRaw)); } catch { panel('Kabinetni yuklab bo‘lmadi.', [button('Qayta urinish', open)]); return; }
    const active = () => !signal.aborted && sameIdentity();
    const sections=snapRaw.feedbackEnabled===true?[...SECTIONS,['fikrlar','Fikr-mulohazalar']]:SECTIONS;
    const ov = overview(m);
    const chip = id => h('span.schip', { '--sc': col(m.hue(id)) }, subjectName(id));
    const badge = (text, kind) => h('span.badge.' + kind, null, text);
    const groupVisibility = g => g.status === 'active' && typeof g.selfJoinOpen === 'boolean'
      ? h('span.badge.mute', {'data-group-visibility':g.selfJoinOpen?'open':'closed',title:'Ommaviy kirish'},
          h('span',{'aria-hidden':'true'},g.selfJoinOpen?'\u{1F310} ':'\u{1F512} '),g.selfJoinOpen?'Ochiq':'Yopiq') : null;
    const empty = (title, body, ...actions) => h('div.empty', null, h('b', null, title), body ? h('span', null, body) : null, ...actions);
    const studentName = s => s.name ?? 'Ism kiritilmagan';
    const statsCard = items => h('dl.card.stats' + (items.length === 3 ? '.c3' : ''), null, items.map(([l, v]) => h('div', null, h('dt', null, l), h('dd', null, v))));
    // Telegram username, asked when the profile opens; sign-in times come with the snapshot (when installed).
    const username = p => {
      const cell = h('span', { role: 'status' }, p.telegramId ? 'yuklanmoqda…' : '—');
      if (p.telegramId) void port.telegram(p.id).then(r => { if (active() && cell.isConnected) cell.textContent = r?.username ? '@' + r.username : 'yo‘q (Telegram’da ko‘rsatilmagan)'; },
        () => { if (active() && cell.isConnected) cell.textContent = 'aniqlab bo‘lmadi'; });
      return cell;
    };
    const entryRows = p => m.snap.entryTimes ? [['Ro‘yxatdan o‘tgan (birinchi kirish)', p.firstEntryAt ? full(p.firstEntryAt) : '—'], ['Oxirgi kirish', p.lastEntryAt ? full(p.lastEntryAt) : '—']] : [];
    const kv = (title, rows) => h('section.card', null, h('div.cardhead', null, title), h('dl.kv', null, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
    const section = (title, ...body) => h('section', null, h('h3.group-title', null, title), ...body);
    const rowsList = items => {
      const columns = items.reduce((n, [, , right]) => Math.max(n, right.length), 1);
      return h('ul.card.rows.aligned-rows', { '--value-columns': String(columns), '--value-width': (columns * 150) + 'px' },
        items.map(([props, left, right]) => h('li', null, h('button.row-open.aligned-row', { type: 'button', ...props },
          h('span.t', null, ...left),
          h('span.r', null, Array.from({ length: columns }, (_, i) => h('span.row-value', null, right[i]))),
          h('span.chev', { 'aria-hidden': 'true' }, '›')))));
    };
    const pager = (res, set) => res.pages > 1 ? h('div.pager', null, h('span', null, `${res.index * 50 + 1}–${res.index * 50 + res.rows.length} / ${res.total}`),
      h('span.tools', null, button('‹ Oldingi', () => set(res.index - 1), 'small', { disabled: res.index === 0 }), h('span', null, `${res.index + 1} / ${res.pages}`),
        button('Keyingi ›', () => set(res.index + 1), 'small', { disabled: res.index >= res.pages - 1 }))) : res.total ? h('div.pager', null, h('span', null, res.total + ' ta')) : null;
    const select = (label, id, options, value, change) => h('label', null, label, ' ', h('select.sel', { id, onchange: e => change(e.target.value) },
      options.map(([v, t]) => h('option', { value: v, selected: v === value }, t))));
    const search = (placeholder, value, change) => h('label.search', null, h('input', { type: 'search', placeholder, 'aria-label': placeholder, value,
      oninput: e => change(e.target.value) }));

    // Bar rows (HTML, not SVG): one bar per item, value as a percentage.
    const bars = items => h('div.bars', null, items.map(it => h('div.bar', null, h('span.bl', null, it.label),
      h('span.track', null, h('span.fill', { '--w': it.value + '%', '--c': it.color })), h('b', null, it.value + '%'))));
    const distChart = (pcts, mark = -1) => {
      const b = distribution(pcts), n = pcts.length || 1, max = Math.max(1, ...b);
      return h('div.dist', null, b.map((v, i) => h('div.dcol', { class: mark >= 0 ? (i === mark ? 'me' : 'dim') : i >= 3 ? 'hi' : '' },
        h('span.dv', null, Math.round(v / n * 100) + '%'), h('span.dcolbar', { '--h': Math.max(2, Math.round(v / max * 100)) + 'px' }), h('span.dl', null, BUCKETS[i]))));
    };
    const results = (title, testRows, withBars = true) => {
      const done = testRows.map(t => ({ t, p: m.resultsOfTest(t.id).map(r => r.percentage) })).filter(x => x.p.length);
      if (!done.length) return section(title, empty('Hali natija yo‘q', 'Birinchi test topshirilgach natijalar shu yerda chiqadi.'));
      const all = done.flatMap(x => x.p);
      return section(title,
        withBars && done.length ? h('div.card.chart', null, h('div.cap', null, h('span', null, `${GOOD}% va undan yuqori ishlaganlar`), h('span', null, done.length > 1 ? 'Tepada — osonroq, pastda — qiyinroq' : '')),
          bars(done.map(x => ({ label: x.t.title, value: goodShare(x.p) })).sort((a, b) => b.value - a.value))) : null,
        h('div.card.chart', null, h('div.cap', null, h('span', null, 'Natijalar taqsimoti'), h('span', null, 'Ishlaganlarning necha foizi qaysi oraliqda')), distChart(all)));
    };

    // ---------- Navigation: section + a stack of in-place pages ----------
    const nav = { view: 'holat', stack: [] };
    const workspace = h('main.oc-main', { tabindex: '-1' });
    const sheetHost = h('div.oc-sheets');
    const navLinks = new Map();
    function fromHash() {
      const raw = (doc.defaultView.location.hash || '').slice(1);
      const [kind, id] = raw.split(/-(.+)/);
      if (DETAIL[kind] && id) {
        const pageFor = { fan: () => m.subjects.some(s => s.id === id) && subjectPage(id), ustoz: () => uuid(id) && m.T.get(id) && teacherPage(id),
          guruh: () => uuid(id) && m.G.get(id) && groupPage(id), oquvchi: () => uuid(id) && m.S.get(id) && studentPage(id), test: () => uuid(id) && m.X.get(id) && testPage(id) }[kind]();
        if (pageFor) { nav.view = DETAIL[kind]; nav.stack = [pageFor]; return; }
      }
      nav.view = sections.some(([k]) => k === raw) || raw === 'sozlamalar' ? raw : 'holat'; nav.stack = [];
    }
    function go(p) { nav.stack.push(p); draw('enter'); }
    function back() { nav.stack.pop(); if (!nav.stack.length && doc.defaultView.location.hash.includes('-')) doc.defaultView.location.hash = nav.view; else draw('leave'); }
    function draw(dir) {
      for (const [k, a] of navLinks) a.toggleAttribute('aria-current', k === nav.view);
      const top = nav.stack.at(-1);
      if (!top) { workspace.replaceChildren(...sectionView(nav.view)); workspace.removeAttribute('data-kind'); workspace.style.removeProperty('--lvl'); workspace.style.removeProperty('--lvl-soft'); }
      else {
        workspace.dataset.kind = top.kind;
        if (top.hue !== undefined) { workspace.style.setProperty('--lvl', col(top.hue)); workspace.style.setProperty('--lvl-soft', `color-mix(in srgb,${col(top.hue)} 14%,var(--card))`); }
        else { workspace.style.removeProperty('--lvl'); workspace.style.removeProperty('--lvl-soft'); }
        const label = nav.stack.length > 1 ? nav.stack.at(-2).title : (sections.find(([k]) => k === nav.view)?.[1] ?? 'Ortga');
        const body = h('div.content.d-body' + (dir ? '.' + dir : ''), null, ...top.body());
        workspace.replaceChildren(h('div.toolbar.dbar', null, h('div.dhead', null, button('‹ ' + label, back, 'backbtn'), h('h1', null, top.title))), body);
      }
      // The result of the last command floats above the page once (like an alert) and fades by itself.
      if (flash) {
        const toast = h('p.flash.top', { role: 'status' }, flash);
        (workspace.parentElement ?? workspace).append(toast);
        doc.defaultView.setTimeout(() => toast.remove(), 5000);
        flash = '';
      }
      workspace.scrollTop = 0;
    }
    const onHash = () => { if (active()) { fromHash(); draw(); } };
    doc.defaultView.addEventListener('hashchange', onHash);
    signal.addEventListener('abort', () => doc.defaultView.removeEventListener('hashchange', onHash), { once: true });
    const link = (kind, id) => () => { doc.defaultView.location.hash = kind + '-' + id; };

    // ---------- Sheet (overlay) for actions and a student's statistics ----------
    let sheetStack = [];
    function sheet() {
      const top = sheetStack.at(-1);
      if (!top) { sheetHost.replaceChildren(); return; }
      const bar = h('div.sheet-bar', null, h('div', null, sheetStack.length > 1 ? button('‹ ' + sheetStack.at(-2).title, () => { sheetStack.pop(); sheet(); }) : null),
        h('div.title', null, top.title), h('div.right', null, button('✕', closeSheet, 'icon', { 'aria-label': 'Yopish' })));
      const box = h(top.compact?'div.sheet.compact':'div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': top.title, 'data-kind': top.kind ?? 'sorov' }, bar, h('div.sheet-body', null, ...top.body()));
      if (top.hue !== undefined) { box.style.setProperty('--lvl', col(top.hue)); box.style.setProperty('--lvl-soft', `color-mix(in srgb,${col(top.hue)} 14%,var(--card))`); }
      sheetHost.replaceChildren(h('div.scrim', { onclick: e => { if (e.target === e.currentTarget) closeSheet(); } }, box));
      box.querySelector('button')?.focus();
    }
    function openSheet(p) { sheetStack = [p]; sheet(); }
    function pushSheet(p) { sheetStack.push(p); sheet(); }
    function closeSheet() { sheetStack = []; sheet(); }
    const onKey = e => { if (e.key === 'Escape' && sheetStack.length) closeSheet(); };
    doc.addEventListener('keydown', onKey);
    signal.addEventListener('abort', () => doc.removeEventListener('keydown', onKey), { once: true });

    // ---------- Sections ----------
    function toolbar(title, sub, ...tools) {
      return h('div.toolbar', null, h('div', null, h('h1', null, title), sub ? h('p.sub', null, sub) : null), tools.length ? h('div.tools', null, ...tools) : null);
    }
    const state = { q: {}, f: {}, p: {} };
    const keep = (view, key, value) => { state[key][view] = value; if (key !== 'p') state.p[view] = 0; draw(); };
    const feedbackState={items:[],after:null,loaded:false,pending:false,error:''};
    const feedbackLabel={problem:'Muammo',suggestion:'Taklif',other:'Boshqa fikr'};
    async function loadFeedback(after=null){
      if(feedbackState.pending||!active())return;
      feedbackState.pending=true;feedbackState.error='';
      try{const page=await port.listFeedback(after);if(!active())return;feedbackState.items=page.items;feedbackState.after=page.nextAfter;feedbackState.loaded=true;}
      catch{if(active())feedbackState.error='Murojaatlar yuklanmadi. Qayta urinib ko‘ring.';}
      finally{feedbackState.pending=false;if(active()&&nav.view==='fikrlar'&&!nav.stack.length)draw();}
    }
    function feedbackDetail(row){
      let busy=false,error='';const reviewKey=crypto.randomUUID();
      const page={title:'Murojaat',kind:'sorov',body:()=>[
        h('div.card.chart',null,h('div.chips',null,badge(feedbackLabel[row.category],'mute'),row.reviewedAt?badge('Ko‘rib chiqildi','good'):badge('Yangi','warn')),
          h('h2',null,row.name??'Foydalanuvchi'),h('p',null,(row.role==='teacher'?'Ustoz':'O‘quvchi')+' · ID '+(row.cabinetId??'—')+' · '+full(row.createdAt)),h('p.feedback-message',null,row.message)),
        h('div.actions',null,m.T.get(row.personId)?button('Profilni ochish',()=>go(teacherPage(row.personId)),'small'):m.S.get(row.personId)?button('Profilni ochish',()=>go(studentPage(row.personId)),'small'):null,
          row.reviewedAt?null:button('Ko‘rib chiqildi',async()=>{if(busy||!active())return;busy=true;error='';draw();try{const result=await port.reviewFeedback(row.id,reviewKey);if(active())row.reviewedAt=result.reviewedAt;}catch{if(active())error='Holat tasdiqlanmadi. Qayta urinib ko‘ring.';}finally{busy=false;if(active()&&nav.stack.at(-1)===page)draw();}},'primary',{disabled:busy})),h('p',{role:'status'},error)]};return page;
    }
    function sectionView(view) {
      const content = (...c) => h('div.content', null, ...c);
      if(view==='fikrlar'){
        if(!feedbackState.loaded&&!feedbackState.pending&&!feedbackState.error)void loadFeedback(null);
        const rows=feedbackState.items;
        return [toolbar('Fikr-mulohazalar',feedbackState.loaded?'Bu sahifada '+rows.filter(row=>!row.reviewedAt).length+' ta yangi':null,
          button('Yangilash',()=>{void loadFeedback(null);draw();},'small',{disabled:feedbackState.pending})),content(
          feedbackState.pending?h('p',{role:'status'},'Yuklanmoqda…'):null,feedbackState.error?h('p.rule',{role:'status'},feedbackState.error):null,
          rows.length?rowsList(rows.map(row=>[{onclick:()=>go(feedbackDetail(row))},[h('b',null,row.name??'Foydalanuvchi'),h('span',null,feedbackLabel[row.category]+' · ID '+(row.cabinetId??'—'))],[full(row.createdAt),row.reviewedAt?badge('Ko‘rib chiqildi','good'):badge('Yangi','warn')]])):feedbackState.loaded&&!feedbackState.pending?empty('Hozircha murojaat yo‘q.',null):null,
          feedbackState.after?button('Keyingi ›',()=>{void loadFeedback(feedbackState.after);draw();},'small',{disabled:feedbackState.pending}):null)];
      }
      if (view === 'holat') return [toolbar('Univer Academy', 'Platformaning hozirgi holati'), content(
        section('O‘quvchilar', h('div.card.hero', null, h('div', null, h('div.label', null, 'Guruhsiz o‘quvchilar'), h('div.num', null, ov.freeStudents),
          h('p', null, 'Ro‘yxatdan o‘tgan, lekin hali hech bir guruhga kirmagan o‘quvchilar. Ustoz, admin va Ega bu songa kirmaydi.')),
          h('dl.split', null, h('div', null, h('dt', null, 'Guruhdagi o‘quvchilar'), h('dd', null, ov.inGroups)), h('div', null, h('dt', null, 'Jami o‘quvchilar'), h('dd', null, ov.allStudents))))),
        section('Platforma', h('dl.tiles', null, [['Fanlar', ov.subjects], ['Faol ustozlar', ov.teachers], ['Faol guruhlar', ov.groups],
          ['Hozir ochiq topshiriqlar', ov.openAssignments], ['So‘nggi 7 kundagi topshirishlar', ov.submittedWeek]].map(([l, v]) => h('div.card.tile', null, h('dt', null, l), h('dd', null, v))))),
        section('E’tibor kerak', h('ul.card.list', null, [['Ochiq testi yo‘q faol guruhlar', 'Hozir ochiq topshirig‘i yo‘q guruhlar', ov.groupsWithoutOpen]].map(([t, s, v]) =>
          h('li', null, h('div.t', null, h('b', null, t), h('span', null, s)), h('span.val', null, String(v), v > 0 ? badge('Ko‘rib chiqing', 'warn') : badge('Hammasi joyida', 'ok')))))))];
      if (view === 'fanlar') return [toolbar('Fanlar', m.subjects.length ? m.subjects.length + ' ta fan' : 'Hozircha fan yo‘q'), content(
        m.subjects.length ? h('div.subjects', null, m.subjects.map(s => {
          const teachers = m.snap.teachers.filter(t => t.subjects.includes(s.id)), tests = m.snap.tests.filter(t => t.subjectId === s.id && !t.archived);
          const groups = m.activeGroups.filter(g => g.subjectId === s.id), students = groups.reduce((a, g) => a + m.studentsOf(g.id).length, 0);
          const share = goodShare(tests.flatMap(t => m.resultsOfTest(t.id).map(r => r.percentage)));
          return h('button.open', { type: 'button', '--sc': col(s.hue), onclick: link('fan', s.id) },
            h('div.top', null, h('h3', null, h('span.sdot', { 'aria-hidden': 'true' }), s.name), h('span.chev', { 'aria-hidden': 'true' }, '›')),
            h('dl', null, [['Ustozlar', teachers.length], ['Testlar', tests.length], ['O‘quvchilar', students]].map(([l, v]) => h('div', null, h('dt', null, l), h('dd', null, v)))),
            h('div.foot', null, share === null ? 'Hali natija yo‘q' : `${GOOD}% va undan yuqori: ${share}%`));
        })) : empty('Hozircha fan yo‘q', 'Fan qo‘shing, so‘ng shu fanga ustoz tayinlang.'),
        m.snap.subjects === null ? h('p.note', null, 'Fan qo‘shish hali yoqilmagan. Hozircha ustozlar fizika fanida tayinlanadi.')
          : ownBox([button('Fan qo‘shish', () => openSheet(subjectAdd()), 'owner')]))];
      if (view === 'adminlar') return [toolbar('Adminlar', 'Hozircha bo‘sh'), content(empty('Bu bo‘lim keyinroq ochiladi', 'Admin tayinlash va ularning huquqlari shu yerda boshqariladi.'))];
      if (view === 'oqituvchilar') {
        const sort = state.f.oqSort ?? 'name';
        const res = page(m.snap.teachers, { q: state.q.oq ?? '', fields: [t => t.name, t => t.cabinetId], pageIndex: state.p.oq ?? 0,
          sort: { name: (a, b) => a.name.localeCompare(b.name), subject: (a, b) => (a.subjects[0] ?? '').localeCompare(b.subjects[0] ?? '') || a.name.localeCompare(b.name), since: (a, b) => (b.since ?? 0) - (a.since ?? 0) }[sort] });
        return [toolbar('O‘qituvchilar', m.snap.teachers.length ? m.snap.teachers.length + ' ta o‘qituvchi' : 'Hozircha o‘qituvchi yo‘q',
          search('Ism yoki ID', state.q.oq ?? '', v => keep('oq', 'q', v)),
          select('Tartib', 'oq-sort', [['name', 'Ism bo‘yicha'], ['subject', 'Fan bo‘yicha'], ['since', 'Tayinlangan sana (yangi avval)']], sort, v => { state.f.oqSort = v; draw(); }),
          button('+ Ustoz tayinlash', () => openSheet(appointList()), 'primary')),
        content(m.snap.teachers.length ? (res.rows.length ? h('ul.card.rows', null, res.rows.map(t => h('li', null, h('button.row-open.trow', { type: 'button', onclick: link('ustoz', t.id) },
          h('span.t', null, h('b', null, t.name), h('span', null, 'ID ' + t.cabinetId)), h('span.chips', null, t.subjects.map(chip)),
          h('span.mutednum', null, `${m.teacherGroups(t.id).length} guruh · ${m.teacherGroups(t.id).reduce((a, g) => a + m.studentsOf(g.id).length, 0)} o‘quvchi`),
          h('span.mutednum', null, 'Tayinlangan: ' + day(t.since)), t.enabled ? badge('Faol', 'good') : badge('To‘xtatilgan', 'warn'), h('span.chev', { 'aria-hidden': 'true' }, '›')))))
          : empty('Hech kim topilmadi', null)) : empty('Hozircha o‘qituvchi yo‘q', 'Guruhsiz o‘quvchilardan birini tanlab ustoz qiling.', button('Ustoz tayinlash', () => openSheet(appointList()), 'primary')),
        pager(res, i => keep('oq', 'p', i)))];
      }
      if (view === 'guruhlar') {
        const f = state.f.gr ?? {};
        const res = page(m.snap.groups, { q: state.q.gr ?? '', fields: [g => g.name], pageIndex: state.p.gr ?? 0, sort: (a, b) => a.name.localeCompare(b.name),
          keep: g => (!f.subj || groupSubjects(g).includes(f.subj)) && (!f.state || g.status === f.state) &&
            (!f.size || (() => { const n = m.studentsOf(g.id).length; return f.size === '0' ? n === 0 : f.size === '1-10' ? n >= 1 && n <= 10 : f.size === '11-20' ? n >= 11 && n <= 20 : n >= 21; })()) &&
            (!f.act || (m.assignmentsOf(g.id).some(m.isOpen) === (f.act === 'on'))) });
        const setF = (k, v) => { state.f.gr = { ...f, [k]: v }; state.p.gr = 0; draw(); };
        return [toolbar('Guruhlar', m.snap.groups.length ? m.activeGroups.length + ' ta faol guruh' : 'Hozircha guruh yo‘q',
          m.snap.groupCreate ? button('Guruh ochish', () => openSheet(groupAdd()), 'primary') : null, search('Guruh nomi', state.q.gr ?? '', v => keep('gr', 'q', v))),
          content(h('div.filters', null, select('Fan', 'gr-subj', [['', 'Hammasi'], ...m.subjects.map(s => [s.id, s.name])], f.subj ?? '', v => setF('subj', v)),
            select('O‘quvchilar', 'gr-size', [['', 'Hammasi'], ['0', 'Bo‘sh (0)'], ['1-10', '1–10'], ['11-20', '11–20'], ['21-', '21 va ko‘p']], f.size ?? '', v => setF('size', v)),
            select('Faollik', 'gr-act', [['', 'Hammasi'], ['on', 'Ochiq testi bor'], ['off', 'Ochiq testi yo‘q']], f.act ?? '', v => setF('act', v)),
            select('Holat', 'gr-state', [['', 'Hammasi'], ['active', 'Faol'], ['pending', 'Tasdiq kutmoqda'], ['archived', 'Arxivda']], f.state ?? '', v => setF('state', v))),
          m.snap.groups.length ? (res.rows.length ? h('ul.card.rows', null, res.rows.map(g => {
            const open = m.assignmentsOf(g.id).filter(m.isOpen).length;
            const supervisorId = g.listedSupervisorId;
            const supervisorName = supervisorId ? m.T.get(supervisorId)?.name ?? g.teachers.find(t=>t.teacherId===supervisorId)?.name : null;
            const supervisorLabel = supervisorId ? 'Nazoratchi: ' + (supervisorName ?? 'noma\u2019lum') : 'Nazoratchi yo\u2018q';
            return h('li', null, h('button.row-open.grow-row', { type: 'button', onclick: link('guruh', g.id) },
              h('span.t', null, h('b', null, g.name, ' ', groupVisibility(g)), h('span', null, day(g.createdAt) + 'da yaratilgan')),
              h('span.mutednum.group-supervisor', {title:supervisorLabel}, supervisorLabel), h('span.mutednum', null, m.studentsOf(g.id).length + ' o‘quvchi'),
              g.status === 'pending' ? badge('Tasdiq kutmoqda', 'warn') : g.status === 'archived' ? badge('Arxivda', 'mute') : open ? badge('Ochiq test: ' + open, 'good') : badge('Ochiq test yo‘q', 'mute'),
              h('span.chev', { 'aria-hidden': 'true' }, '›')));
          })) : empty('Filtrga mos guruh topilmadi', null)) : empty('Hozircha guruh yo‘q', 'Guruhlarni ustozlar yaratadi. Birinchi guruh yaratilgach shu yerda chiqadi.'),
          pager(res, i => keep('gr', 'p', i)))];
      }
      if (view === 'oquvchilar') {
        const f = state.f.st ?? {}, sort = f.sort ?? 'name';
        const res = page(m.snap.students, { q: state.q.st ?? '', fields: [s => s.name, s => s.cabinetId], pageIndex: state.p.st ?? 0,
          sort: { name: (a, b) => studentName(a).localeCompare(studentName(b)), id: (a, b) => (a.cabinetId ?? '').localeCompare(b.cabinetId ?? '') }[sort],
          keep: s => (!f.group || (f.group === '__none' ? !s.groupId : s.groupId === f.group)) && (!f.state || (f.state === 'off' ? !s.enabled : f.state === 'unreg' ? !s.registered : s.enabled && s.registered)) });
        const setF = (k, v) => { state.f.st = { ...f, [k]: v }; state.p.st = 0; draw(); };
        return [toolbar('O‘quvchilar', m.snap.students.length ? `${ov.allStudents} ta o‘quvchi · ${ov.freeStudents} tasi guruhsiz` : 'Hozircha o‘quvchi yo‘q',
          search('Ism yoki ID', state.q.st ?? '', v => keep('st', 'q', v)),
          select('Tartib', 'st-sort', [['name', 'Ism bo‘yicha'], ['id', 'ID bo‘yicha']], sort, v => setF('sort', v))),
        content(h('div.filters', null, select('Guruh', 'st-group', [['', 'Hammasi'], ['__none', 'Guruhsiz'], ...[...m.activeGroups].sort((a, b) => a.name.localeCompare(b.name)).map(g => [g.id, g.name])], f.group ?? '', v => setF('group', v)),
          select('Holat', 'st-state', [['', 'Hammasi'], ['ok', 'Faol'], ['unreg', 'Ro‘yxatdan o‘tishni tugatmagan'], ['off', 'Kirishi to‘xtatilgan']], f.state ?? '', v => setF('state', v))),
          m.snap.students.length ? (res.rows.length ? h('ul.card.rows', null, res.rows.map(s => h('li', null, h('button.row-open.srow', { type: 'button', onclick: link('oquvchi', s.id) },
            h('span.t', null, h('b', null, studentName(s)), h('span', null, s.cabinetId ? 'ID ' + s.cabinetId : 'ID hali berilmagan')),
            h('span', null, s.groupId && m.G.get(s.groupId) ? h('span.mutednum', null, m.G.get(s.groupId).name) : badge('Guruhsiz', 'warn')),
            !s.enabled ? badge('To‘xtatilgan', 'warn') : !s.registered ? badge('Ro‘yxat tugamagan', 'mute') : m.snap.live.some(l => l.studentId === s.id && !m.isEarlyClosed(m.A.get(l.assignmentId))) ? badge('Test ishlayapti', 'ok') : badge('Faol', 'good'),
            h('span.chev', { 'aria-hidden': 'true' }, '›')))))
            : empty('Filtrga mos o‘quvchi topilmadi', null)) : empty('Hozircha o‘quvchi yo‘q', 'O‘quvchilar Telegram bot orqali ro‘yxatdan o‘tgach shu yerda chiqadi.'),
          pager(res, i => keep('st', 'p', i)))];
      }
      if (view === 'testlar') {
        const f = state.f.tx ?? {}, sort = f.sort ?? 'new';
        const used = t => m.snap.assignments.some(a => a.testId === t.id), open = t => m.snap.assignments.some(a => a.testId === t.id && m.isOpen(a));
        const share = t => goodShare(m.resultsOfTest(t.id).map(r => r.percentage)) ?? -1;
        const rows = m.snap.tests.filter(t => !t.archived);
        const res = page(rows, { q: state.q.tx ?? '', fields: [t => t.title, t => m.T.get(t.teacherId)?.name], pageIndex: state.p.tx ?? 0,
          keep: t => (!f.subj || t.subjectId === f.subj) && (!f.state || t.status === f.state) && (!f.use || (f.use === 'open' ? open(t) : f.use === 'used' ? used(t) : !used(t))),
          sort: { new: (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0), name: (a, b) => a.title.localeCompare(b.title),
            done: (a, b) => m.resultsOfTest(b.id).length - m.resultsOfTest(a.id).length, easy: (a, b) => share(b) - share(a),
            hard: (a, b) => (share(a) < 0 ? 999 : share(a)) - (share(b) < 0 ? 999 : share(b)) }[sort] });
        const setF = (k, v) => { state.f.tx = { ...f, [k]: v }; state.p.tx = 0; draw(); };
        return [toolbar('Testlar', rows.length ? rows.length + ' ta test' : 'Hozircha test yo‘q', search('Test nomi yoki muallif', state.q.tx ?? '', v => keep('tx', 'q', v)),
          select('Saralash', 'tx-sort', [['new', 'Yangi yuklanganlar avval'], ['name', 'Nomi bo‘yicha'], ['done', 'Ko‘p topshirilgan avval'], ['easy', 'Osondan qiyinga'], ['hard', 'Qiyindan osonga']], sort, v => setF('sort', v))),
        content(h('div.filters', null, select('Fan', 'tx-subj', [['', 'Hammasi'], ...m.subjects.map(s => [s.id, s.name])], f.subj ?? '', v => setF('subj', v)),
          select('Holat', 'tx-state', [['', 'Hammasi'], ['published', 'Nashr qilingan'], ['draft', 'Qoralama']], f.state ?? '', v => setF('state', v)),
          select('Ishlatilishi', 'tx-use', [['', 'Hammasi'], ['open', 'Ochiq topshirig‘i bor'], ['used', 'Guruhga berilgan'], ['unused', 'Hech qayerga berilmagan']], f.use ?? '', v => setF('use', v))),
          rows.length ? (res.rows.length ? h('ul.card.rows', null, res.rows.map(t => {
            const p = goodShare(m.resultsOfTest(t.id).map(r => r.percentage)), groups = new Set(m.snap.assignments.filter(a => a.testId === t.id).map(a => a.groupId)).size;
            return h('li', null, h('button.row-open.xrow', { type: 'button', onclick: link('test', t.id) },
              h('span.t', null, h('b', null, t.title), h('span', null, `${authorName(t)} · ${t.questionCount} savol · ${day(t.createdAt)}`)), h('span', null, chip(t.subjectId)),
              t.status !== 'published' ? badge('Qoralama', 'mute') : open(t) ? badge('Ochiq topshiriq', 'good') : badge('Nashr qilingan', 'ok'),
              h('span.mutednum', null, groups ? groups + ' guruh' : 'Berilmagan'), h('span.mutednum', null, m.resultsOfTest(t.id).length + ' topshirgan'),
              h('span.mutednum', { title: `${GOOD}% va undan yuqori ishlaganlar` }, p === null ? '—' : p + '%'), h('span.chev', { 'aria-hidden': 'true' }, '›')));
          })) : empty('Filtrga mos test topilmadi', null)) : empty('Hozircha test yo‘q', 'Testlarni ustozlar yuklaydi.'),
          pager(res, i => keep('tx', 'p', i)))];
      }
      if (view === 'sorovlar') {
        const pending = m.snap.groups.filter(g => g.status === 'pending'), deletion = m.snap.teachers.filter(t => t.deletionRequested);
        return [toolbar('So‘rovlar', (pending.length + deletion.length) + ' ta so‘rov'), content(
          h('p.note', null, 'Guruhni tasdiqlash uchun uni oching. Hisobni o‘chirish so‘rovini bajarish uchun ustozni oching va “Ustozlikdan olish”ni bosing: u oddiy o‘quvchiga aylanadi va hisobini Telegram’dagi kabinetidan o‘zi o‘chiradi.'),
          section('Guruh ochish', pending.length ? rowsList(pending.map(g => [{ onclick: link('guruh', g.id) },
            [h('b', null, g.name), h('span', null, `${m.T.get(g.teacherId)?.name ?? '—'} · ${day(g.createdAt)}`)], [chip(g.subjectId), badge('Kutilmoqda', 'warn')]]))
            : empty('Javob kutayotgan guruh yo‘q', null)),
          section('Hisobni o‘chirish', deletion.length ? rowsList(deletion.map(t => [{ onclick: link('ustoz', t.id) }, [h('b', null, t.name), h('span', null, 'O‘qituvchi')], [badge('So‘ralgan', 'warn')]]))
            : empty('So‘rov yo‘q', null)))];
      }
      if (view === 'sozlamalar') {
        const set = m.snap.settings, ch = m.snap.channel;
        // Changeable once platform-settings is installed.
        const live = {
          'Testni ishlash vaqti': set && (() => { const min = set.defaultTestMinutes ?? 30;
            return h('div.setrow', null, h('div', null, h('div.lbl', null, 'Testni ishlash vaqti'), h('div.desc', null, 'Faylida vaqt yozilmagan yangi testlar uchun. Berilgan testlarga ta’sir qilmaydi.')),
              h('div.chips', null, h('span.mutednum', null, min + ' daqiqa'), button('O‘zgartirish', () => openSheet(minutesSheet(min)), 'small'))); })(),
          'Telegram kanalga a’zolik sharti': set && (() => { const on = set.channelGate ?? ch?.workerEnabled ?? false, chs = set.requiredChannels, names = chs.map(c => c.username).join(', ');
            return h('div.setrow', null, h('div', null, h('div.lbl', null, 'Telegram kanalga a’zolik sharti'),
              h('div.desc', null, chs.length ? `Kabineti bor o‘quvchi barcha kanallarga a’zo bo‘lmasa, kabinet ochilmaydi: ${names}.` : 'Kanal qolmagan — avval kanal qo‘shing.')),
              chs.length ? h('div.chips', null, on ? badge('Yoqilgan', 'good') : badge('O‘chirilgan', 'mute'), button(on ? 'O‘chirish' : 'Yoqish', () => openSheet(confirmSheet({ kind: 'sorov',
                what: 'Telegram kanalga a’zolik sharti', heading: on ? 'O‘chirish' : 'Yoqish', rule: on ? `O‘quvchilardan ${names} kanallariga a’zolik so‘ralmaydi.` : `Kabineti bor o‘quvchi barcha kanallarga (${names}) a’zo bo‘lmaguncha kabinet ochilmaydi.`,
                run: key => port.setPlatformSetting('channelGate', !on, key), done: `Kanal sharti ${on ? 'o‘chirildi' : 'yoqildi'}.`, hash: 'sozlamalar' })), 'small')) : badge(on ? 'Yoqilgan' : 'O‘chirilgan', 'mute')); })(),
          'Majburiy kanallar': set && (() => m.snap.channelsManage
            ? h('div.setrow', null, h('div', null, h('div.lbl', null, 'Majburiy kanallar'), h('div.desc', null, 'Qaysi kanallarga a’zo bo‘lish shart.')),
              h('div.chips', null, h('span.mutednum', null, `${set.requiredChannels.length} ta kanal`), button('Boshqarish ›', () => go(channelsPage()), 'small')))
            : null)(),
        };
        const rows = [['Test qoidalari', ['Testni ishlash vaqti', 'Topshiriqning standart muddati', 'Statistik bonus', 'Natijani o‘quvchiga ko‘rsatish']],
          ['Ro‘yxatdan o‘tish', ['Yangi o‘quvchilarni qabul qilish', 'Telegram kanalga a’zolik sharti', 'Majburiy kanallar', 'O‘quvchilar chegarasi']],
          ['Xabarnomalar', ['Ustoz tayinlanganda', 'Guruh so‘roviga javob berilganda', 'Boshqa so‘rovlarga javob berilganda', 'Ega amallari haqida ustozga xabar', 'Yangi so‘rov kelganda Egaga xabar']],
          ['Baholash', ['“Yaxshi natija” chegarasi']], ['Ma’lumotlar', ['Natijalarni Excel’ga yuklab olish', 'O‘quvchilar ro‘yxatini yuklab olish']]];
        return [toolbar('Sozlamalar', 'Platformaning umumiy qoidalari'), content(
          h('p.note', null, set ? 'Faol qatorlarni shu yerdan o‘zgartirish mumkin. Qolganlari keyingi bosqichda qo‘shiladi.' : 'Sozlamalarni kabinetdan o‘zgartirish keyingi bosqichda qo‘shiladi. Hozircha ular server tomonida belgilangan.'),
          ...rows.map(([title, items]) => section(title, h('div.card', null, items.map(label => live[label] || h('div.setrow.off', null, h('div.lbl', null, label), badge('Keyinroq', 'mute')))))),
          section('Ega hisobi', h('div.card', null, h('div.setrow', null, h('div', null, h('div.lbl', null, 'Kirish usuli'), h('div.desc', null, 'Ega kabinetiga qanday kirasiz')), h('span.mutednum', null, 'Elektron pochta kodi')),
            h('div.setrow', null, h('div', null, h('div.lbl', null, 'Amallar tarixi'), h('div.desc', null, 'Ustozlar va Ega bajargan barcha amallar')), button('Ochish', () => go(historyPage()))))))];
      }
      return [];
    }

    // ---------- In-place pages ----------
    function subjectPage(id) {
      const s = m.subjects.find(x => x.id === id);
      return { title: s.name, kind: 'fan', hue: s.hue, body: () => {
        const teachers = m.snap.teachers.filter(t => t.subjects.includes(id)), tests = m.snap.tests.filter(t => t.subjectId === id && !t.archived);
        const groups = m.activeGroups.filter(g => g.subjectId === id), students = groups.reduce((a, g) => a + m.studentsOf(g.id).length, 0);
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Fan'), h('h2', null, s.name))),
          statsCard([['Ustozlar', teachers.length], ['Testlar', tests.length], ['Guruhlar', groups.length], ['O‘quvchilar', students]]),
          section('O‘qituvchilar', teachers.length ? rowsList(teachers.map(t => [{ onclick: () => go(teacherPage(t.id)) }, [h('b', null, t.name), h('span', null, 'ID ' + t.cabinetId)], [`${m.teacherGroups(t.id).length} guruh`]]))
            : empty('Bu fanga hali ustoz tayinlanmagan.', null)),
          section('Testlar', tests.length ? rowsList(tests.map(t => [{ onclick: () => go(testPage(t.id)) }, [h('b', null, t.title), h('span', null, `${authorName(t)} · ${t.questionCount} savol`)],
            [t.status === 'published' ? m.resultsOfTest(t.id).length + ' topshirgan' : badge('Qoralama', 'mute')]])) : empty('Bu fanda hali test yuklanmagan.', null)),
          results('Natijalar', tests)];
      } };
    }
    function historyOf(id) {
      return m.snap.history.filter(e => e.actorId === id || e.targetId === id).map(e => h('li', null,
        h('span', null, (ACTIONS[e.action] ?? e.action) + (e.actorId !== id && e.actorName ? ' · ' + e.actorName : '') + (e.targetId !== id && e.targetName ? ' · ' + e.targetName : '')), h('span', null, full(e.atMs))));
    }
    function teacherPage(id) {
      const t = m.T.get(id);
      return { title: t.name, kind: 'ustoz', body: () => {
        const groups = m.teacherGroups(id), tests = m.teacherTests(id), hist = historyOf(id);
        return [h('div.profile', null, h('div.big', { 'aria-hidden': 'true' }, t.name.split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase()),
          h('div.grow', null, h('div.kind', null, 'O‘qituvchi'), h('h2', null, t.name), h('div.chips', null, t.subjects.map(chip), t.enabled ? badge('Faol', 'good') : badge('To‘xtatilgan', 'warn'))),
          h('div.contact', null, copyButton('Telegram ID’ni nusxalash', t.telegramId))),
          statsCard([['Guruhlar', groups.length], ['O‘quvchilar', groups.reduce((a, g) => a + m.studentsOf(g.id).length, 0)], ['Testlar', tests.length],
            ['Ochiq topshiriqlar', groups.reduce((a, g) => a + m.assignmentsOf(g.id).filter(m.isOpen).length, 0)]]),
          h('div.cols', null, kv('Shaxsiy ma’lumotlar', [['Ism va familiya', t.name], ['UniverAcademy ID', t.cabinetId], ['Telegram ID', t.telegramId ?? '—'], ['Telegram username', username(t)], ...entryRows(t)]),
            kv('Huquqlar', [['Fanlar', t.subjects.map(subjectName).join(', ') || '—'], ['Tayinlangan', full(t.since)], ['Xodimlik', t.enabled ? 'Tasdiqlangan' : 'To‘xtatilgan'],
              ['Nazoratchi', m.snap.groups.filter(g => g.status === 'active' && g.supervisorId === id).map(g => '🏅 ' + g.name).join(', ') || '—'],
              ['Hisobni o‘chirish so‘rovi', t.deletionRequested ? 'So‘ralgan' : 'Yo‘q']])),
          section('Guruhlari', groups.length ? rowsList(groups.map(g => [{ onclick: () => go(groupPage(g.id)) }, [h('b', null, g.name), h('span', null, m.studentsOf(g.id).length + ' o‘quvchi')],
            [m.assignmentsOf(g.id).some(m.isOpen) ? badge('Ochiq test bor', 'good') : badge('Ochiq test yo‘q', 'mute')]])) : empty('Hali guruh yo‘q.', null)),
          section('Yuklagan testlari', tests.length ? rowsList(tests.map(x => [{ onclick: () => go(testPage(x.id)) }, [h('b', null, x.title), h('span', null, x.questionCount + ' savol')],
            [x.status === 'published' ? m.resultsOfTest(x.id).length + ' topshirgan' : badge('Qoralama', 'mute')]])) : empty('Hali test yuklamagan.', null)),
          teacherActions(t, groups),
          section('Tarix', hist.length ? h('ul.card.list.plain', null, hist) : empty('Hali yozuv yo‘q.', null))];
      } };
    }
    function groupPage(id) {
      const g = m.G.get(id), here = 'guruh-' + id;
      return { title: g.name, kind: 'guruh', body: () => {
        const students = m.studentsOf(id), tasks = m.assignmentsOf(id), open = tasks.filter(m.isOpen);
        const subjects = groupSubjects(g), teachers = g.teachers ?? [], isActive = g.status === 'active';
        const blocked = a => !a.cancelled && Number.isSafeInteger(a.closesAt) && a.closesAt > m.now;
        const busy = tasks.some(blocked);
        const actions = groupActions(g, students, tasks, busy);
        const currentTab = groupTabs.get(id) ?? 'teachers';
        const tabs = [['teachers','Ustozlar'],['tests','Testlar'],['students','O\u2018quvchilar']];
        const profileRow = (name, sub, onclick, extra, supervisor=false) => h('li.group-detail-row', {class:supervisor?'supervisor-row':''},
          button(name, onclick, 'group-profile row-open', {disabled:!onclick, title:sub}), h('span.group-row-meta',null,sub), h('div.group-row-actions',null,...extra));
        const sortedTeachers = [...teachers].sort((a,b)=>Number(b.teacherId===g.supervisorId)-Number(a.teacherId===g.supervisorId));
        if(g.supervisorId && !sortedTeachers.some(t=>t.teacherId===g.supervisorId))
          sortedTeachers.unshift({teacherId:g.supervisorId,subjectId:null,supervisor:true,displayOnly:true});
        const teacherRows = sortedTeachers.length ? h('ul.card.rows.group-teacher-list',null,sortedTeachers.map(t=>{
          const info=m.T.get(t.teacherId), supervisor=t.teacherId===g.supervisorId, controls=[];
          const name=info?.name ?? t.name ?? 'Noma\u2019lum ustoz';
          if(supervisor)controls.push(badge('Nazoratchi','good'));
          if(isActive&&m.snap.groupTeachers&&m.snap.supervisorCommand&&supervisor)
            controls.push(button('Olib tashlash',()=>openSheet(confirmSheet({kind:'guruh',what:'Nazoratchini olib tashlash',heading:g.name,
              rule:'Guruh ustozlari qoladi; o\u2018quvchilarni vaqtincha Ega boshqaradi.',
              run:key=>port.clearGroupSupervisor(g.id,key),done:'Guruhda nazoratchi qolmadi.',hash:here})),'small'));
          if(isActive&&!t.displayOnly&&m.snap.groupTeachers&&m.snap.supervisorCommand&&!supervisor)
            controls.push(button('Nazoratchi qilish',()=>openSheet(confirmSheet({kind:'guruh',what:'Guruh nazoratchisi',heading:name,
              rule:g.name+' guruhining yangi nazoratchisi: '+name,
              run:key=>port.setGroupSupervisor(g.id,t.teacherId,key),done:name+' guruh nazoratchisi.',hash:here})),'small'));
          if(isActive&&!t.displayOnly&&m.snap.groupTeachers){
            const subjectBusy=tasks.some(a=>blocked(a)&&(!m.X.get(a.testId)||m.X.get(a.testId).subjectId===t.subjectId));
            controls.push(button('Bo\u2018shatish',()=>openSheet(confirmSheet({kind:'guruh',what:'Ustozni guruhdan bo\u2018shatish',heading:name,
              rule:g.name+' guruhida '+subjectName(t.subjectId)+' ustozi qolmaydi. Avvalgi natijalar saqlanadi.',
              run:key=>port.detachGroupTeacher(g.id,t.teacherId,key),done:name+' guruhidan bo\u2018shatildi.',hash:here})),'small',
              {disabled:subjectBusy,title:subjectBusy?'Bu fanda hali test muddati tugamagan.':undefined}));
          }
          const sub=[t.subjectId?subjectName(t.subjectId):null,info?'ID '+info.cabinetId:null].filter(Boolean).join(' / ');
          return profileRow(name,sub,info?()=>go(teacherPage(t.teacherId)):null,controls,supervisor);
        })) : empty('Guruh ustozsiz','Ustozsiz guruhga o\u2018quvchi qo\u2018shilmaydi va test berilmaydi.');
        const studentRows=students.length?h('ul.card.rows.group-student-list',null,students.map(s=>profileRow(studentName(s),s.cabinetId?'ID '+s.cabinetId:'',
          ()=>go(studentPage(s.id)),isActive&&s.cabinetId?[button('Guruhdan chiqarish',()=>openSheet(confirmSheet({kind:'guruh',what:'Guruhdan chiqarish',heading:studentName(s),
            rule:studentName(s)+' guruhdan chiqariladi. Natijalari saqlanadi.',
            run:key=>port.removeMember(g.id,s.cabinetId,key),done:studentName(s)+' guruhdan chiqarildi.',hash:here})),'small',
            {disabled:busy,title:busy?'Test muddati tugagach chiqarish mumkin.':undefined})]:[]))):empty('Guruhda o\u2018quvchi yo\u2018q.',null);
        const sortedTasks=[...tasks].sort((a,b)=>Number(m.isOpen(b))-Number(m.isOpen(a))||(b.opensAt??0)-(a.opensAt??0));
        const testRows=sortedTasks.length?h('ul.card.rows.group-test-list',null,sortedTasks.map(a=>{
          const tst=m.X.get(a.testId), count=m.snap.results.filter(r=>r.assignmentId===a.id).length;
          const status=a.cancelled?'Bekor qilingan':m.isEarlyClosed(a)?'Muddatidan oldin yakunlangan':m.isOpen(a)?(a.opensAt>m.now?'Rejalashtirilgan: '+full(a.opensAt):day(a.closesAt)+' gacha ochiq'):day(a.closesAt)+'da yopilgan';
          const state=m.isOpen(a)?badge(a.opensAt>m.now?'Rejalashtirilgan':'Ochiq','good'):badge('Yopilgan','mute');
          return h('li',null,h('button.row-open.group-test-row',{type:'button',onclick:()=>tst&&go(testPage(tst.id))},
            h('b.group-test-name',null,tst?.title??'Test'),h('span.group-test-date',null,status),
            h('span.group-test-subject',null,tst?chip(tst.subjectId):null),h('span.group-test-count',null,count+' ta natija'),h('span.group-test-state',null,state)));
        })):empty('Bu guruhga hali test berilmagan.',null);
        const pctsBySubject=subjects.map(sid=>{const mine=tasks.filter(a=>m.X.get(a.testId)?.subjectId===sid);const ps=m.snap.results.filter(r=>mine.some(a=>a.id===r.assignmentId)).map(r=>r.percentage);return {sid,n:ps.length,share:goodShare(ps)};}).filter(x=>x.n);
        const stats=pctsBySubject.length?h('div.card.chart',null,h('div.cap',null,h('span',null,'Fan bo\u2018yicha: testlarni '+GOOD+'% va undan yuqori ishlaganlar')),
          bars(pctsBySubject.map(x=>({label:subjectName(x.sid),value:x.share,color:col(m.hue(x.sid))})))):empty('Hali natija yo\u2018q.',null);
        const contentByTab={
          students:[studentRows, actions.students],
          teachers:[teacherRows, actions.teachers],
          tests:[testRows,actions.tests]
        };
        const tabNav=h('div.group-tabs',{role:'tablist','aria-label':'Guruh bo\u2018limlari'},tabs.map(([key,label],i)=>button(label,()=>{
          groupTabs.set(id,key);draw();workspace.querySelector('[data-group-tab="'+key+'"]')?.focus();
        },'group-tab', {role:'tab',id:'group-tab-'+key,'aria-selected':String(currentTab===key),'aria-controls':'group-tab-panel','data-group-tab':key,tabindex:currentTab===key?'0':'-1',
          onkeydown:e=>{const offset=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;if(!offset&&!['Home','End'].includes(e.key))return;e.preventDefault();
            const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+offset+tabs.length)%tabs.length;
            groupTabs.set(id,tabs[next][0]);draw();workspace.querySelector('[data-group-tab="'+tabs[next][0]+'"]')?.focus();}})));
        return [h('div.headline.group-headline',null,h('div',null,h('div.kind',null,'Guruh'),h('h2',null,g.name),h('p',null,day(g.createdAt)+'da yaratilgan')),actions.header),
          statsCard([['O\u2018quvchilar',students.length],['Ustozlar',teachers.length],['Ochiq testlar',open.length],['Yopilgan testlar',tasks.length-open.length]]),
          actions.misc, tabNav, h('section.group-panel',{role:'tabpanel',id:'group-tab-panel','aria-labelledby':'group-tab-'+currentTab},...contentByTab[currentTab]),section('Statistika',stats)];
      }};
    }
    function studentRows(s) {
      const g = s.groupId ? m.G.get(s.groupId) : null, mine = m.resultsOfStudent(s.id);
      const current = (g ? m.assignmentsOf(g.id) : []).map(a => { const r = mine.find(x => x.assignmentId === a.id), tst = m.X.get(a.testId);
        return { a, tst, r, st: r ? 'done' : !m.isEarlyClosed(a) && m.snap.live.some(l => l.assignmentId === a.id && l.studentId === s.id) ? 'live' : m.isOpen(a) ? 'wait' : 'missed' }; });
      const past = mine.filter(r => !current.some(c => c.a.id === r.assignmentId)).map(r => { const a = m.A.get(r.assignmentId); return { a, tst: a && m.X.get(a.testId), r, st: 'done', old: true }; });
      return [...current, ...past].filter(x => x.tst);
    }
    function studentPage(id) {
      const s = m.S.get(id);
      return { title: studentName(s), kind: 'oquvchi', body: () => {
        const g = s.groupId ? m.G.get(s.groupId) : null, rows = studentRows(s), done = rows.filter(r => r.st === 'done');
        const subs = [...new Set(rows.map(r => r.tst.subjectId))].map(sid => { const ps = done.filter(r => r.tst.subjectId === sid).map(r => r.r.percentage); return { sid, n: ps.length, avg: average(ps) }; });
        const canAppoint = !g && s.enabled && s.registered && s.cabinetId && data.canAssignTeacher === true;
        return [h('div.profile', null, h('div.big', { 'aria-hidden': 'true' }, studentName(s).split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase()),
          h('div.grow', null, h('div.kind', null, 'O‘quvchi'), h('h2', null, studentName(s)), h('div.chips', null, g ? badge(g.name, 'mute') : badge('Guruhsiz', 'warn'),
            !s.enabled ? badge('Kirishi to‘xtatilgan', 'warn') : !s.registered ? badge('Ro‘yxat tugamagan', 'mute') : badge('Faol', 'good'))),
          h('div.contact', null, copyButton('Telegram ID’ni nusxalash', s.telegramId))),
          statsCard([['Berilgan testlar', rows.length], ['Topshirgan', done.length], ['O‘tkazib yuborgan', rows.filter(r => r.st === 'missed').length], [`${GOOD}% va undan yuqori`, done.filter(r => r.r.percentage >= GOOD).length]]),
          studentActions(s, g, canAppoint),
          h('div.cols', null, kv('Shaxsiy ma’lumotlar', [['Ism va familiya', studentName(s)], ['UniverAcademy ID', s.cabinetId ?? '—'], ['Telegram ID', s.telegramId ?? '—'], ['Telegram username', username(s)], ...entryRows(s)]),
            kv('Guruh', [['Guruh', g ? h('button.namebtn', { type: 'button', onclick: () => go(groupPage(g.id)) }, g.name + ' ›') : 'Guruhsiz'],
              ['Guruh ustozlari', g ? g.teacherIds.map(t => m.T.get(t)?.name).filter(Boolean).join(', ') || '—' : '—']])),
          section('Natijalar', subs.length ? h('div.card', null, subs.map(x => h('button.barrow', { type: 'button', '--sc': col(m.hue(x.sid)), onclick: () => openSheet(studentSubject(s, x.sid)) },
            h('span.sname', null, subjectName(x.sid), h('span.tcount', null, x.n + ' test')), h('span.track', null, h('span.fill', { '--w': (x.avg ?? 0) + '%' })),
            h('span.pc', null, x.avg === null ? '—' : x.avg + '%'), h('span.chev', { 'aria-hidden': 'true' }, '›'))))
            : empty(g ? 'Guruhiga hali test berilmagan.' : 'Guruhga qo‘shilgach, natijalar shu yerda chiqadi.', null)),
          h('p.note', null, 'O‘quvchining har bir savolga bergan javobi bu yerda ko‘rsatilmaydi — faqat natija foizi.')];
      } };
    }
    function studentSubject(s, sid) {
      return { title: subjectName(sid), kind: 'fan', hue: m.hue(sid), body: () => {
        const rows = studentRows(s).filter(r => r.tst.subjectId === sid), done = rows.filter(r => r.st === 'done');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Fan · ' + studentName(s)), h('h2', null, subjectName(sid)), h('p', null, `${rows.length} ta test berilgan, ${done.length} tasi topshirilgan`))),
          statsCard([['O‘rtacha natija', average(done.map(r => r.r.percentage)) === null ? '—' : average(done.map(r => r.r.percentage)) + '%'], ['Topshirgan', done.length], [`${GOOD}% va undan yuqori`, done.filter(r => r.r.percentage >= GOOD).length]]),
          section('Testlar', rowsList(rows.map(r => [{ onclick: () => pushSheet(studentTest(s, r)) },
            [h('b', null, r.tst.title), h('span', null, r.st === 'done' ? day(r.r.completedAt) + 'da topshirgan' + (r.old ? ' · oldingi guruhida' : '') : r.st === 'live' ? 'Hozir ishlayapti' : r.st === 'wait' ? day(r.a.closesAt) + ' gacha ochiq' : m.isEarlyClosed(r.a) ? 'Muddatidan oldin yakunlangan' : 'Muddati o‘tgan, topshirmagan')],
            [r.st === 'done' ? h('span.score' + (r.r.percentage >= GOOD ? '.hi' : r.r.percentage < 50 ? '.lo' : ''), null, r.r.percentage + '%') : r.st === 'live' ? badge('Ishlayapti', 'ok') : r.st === 'wait' ? badge('Kutilmoqda', 'mute') : badge('O‘tkazib yuborilgan', 'warn')]])))];
      } };
    }
    function studentTest(s, r) {
      return { title: r.tst.title, kind: 'test', body: () => {
        const all = m.resultsOfTest(r.tst.id).map(x => x.percentage), mark = r.r ? bucketOf(r.r.percentage) : -1;
        const groupPcts = m.snap.results.filter(x => x.assignmentId === r.a.id).map(x => x.percentage);
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Test · ' + studentName(s)), h('h2', null, r.tst.title), h('p', null, `${subjectName(r.tst.subjectId)} · ${r.tst.questionCount} savol`))),
          statsCard([['O‘quvchi natijasi', r.r ? r.r.percentage + '%' : '—'], ['Topshirgan', r.r ? day(r.r.completedAt) : '—'], [`Guruhda ${GOOD}%+`, goodShare(groupPcts) === null ? '—' : goodShare(groupPcts) + '%']]),
          all.length ? section('Shu testni ishlagan barcha o‘quvchilar', h('div.card.chart', null, h('div.cap', null, h('span', null, `Natijalar taqsimoti · ${all.length} ta natija`)), distChart(all, mark))) : null];
      } };
    }
    function testPage(id) {
      const t = m.X.get(id);
      return { title: t.title, kind: 'test', body: () => {
        const tasks = m.snap.assignments.filter(a => a.testId === id), pcts = m.resultsOfTest(id).map(r => r.percentage), author = m.T.get(t.teacherId);
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Test'), h('h2', null, t.title), h('p', null, `${day(t.createdAt)}da yuklangan · ${t.questionCount} savol`)),
          h('div.chips', null, chip(t.subjectId), badge(t.status === 'published' ? 'Nashr qilingan' : 'Qoralama', t.status === 'published' ? 'good' : 'mute'),
            button('Savollarni ko‘rish', () => go(questionsPage(id)), 'primary'))),
          statsCard([['Savollar', t.questionCount], ['Guruhlar', new Set(tasks.map(a => a.groupId)).size], ['Topshirganlar', pcts.length], [`${GOOD}% va undan yuqori`, goodShare(pcts) === null ? '—' : goodShare(pcts) + '%']]),
          testActions(t, tasks),
          kv('Ma’lumot', [['Fan', subjectName(t.subjectId)], ['Muallif', author ? h('button.namebtn', { type: 'button', onclick: () => go(teacherPage(author.id)) }, author.name + ' ›')
              : m.S.get(t.teacherId) ? h('button.namebtn', { type: 'button', onclick: () => go(studentPage(t.teacherId)) }, studentName(m.S.get(t.teacherId)) + ' ›') : t.teacherId ? '—' : 'O‘chirilgan ustoz'],
            ['Yuklangan', full(t.createdAt)], ['Holati', t.status === 'published' ? 'Nashr qilingan' : 'Qoralama']]),
          pcts.length ? section('Natijalar', h('div.card.chart', null, h('div.cap', null, h('span', null, 'Natijalar taqsimoti')), distChart(pcts))) : null,
          section('Qaysi guruhlarga berilgan', tasks.length ? rowsList(tasks.filter(a => m.G.get(a.groupId)).map(a => {
            const rs = m.snap.results.filter(r => r.assignmentId === a.id).map(r => r.percentage), share = goodShare(rs);
            return [{ onclick: () => go(groupPage(a.groupId)) }, [h('b', null, m.G.get(a.groupId).name), h('span', null, (a.cancelled ? 'Bekor qilingan' : m.isEarlyClosed(a) ? 'Muddatidan oldin yakunlangan' : m.isOpen(a) ? day(a.closesAt) + ' gacha ochiq' : day(a.closesAt) + 'da yopilgan') + ` · ${rs.length} topshirgan`)],
              [share === null ? null : `${GOOD}%+: ${share}%`, m.isOpen(a) ? badge('Ochiq', 'good') : badge('Yopilgan', 'mute')]];
          })) : empty(t.status === 'published' ? 'Hali hech bir guruhga berilmagan.' : 'Test hali nashr qilinmagan.', null)),
          h('p.note', null, 'O‘quvchilarning har bir savolga bergan javoblari faqat ustoz kabinetida ko‘rinadi.')];
      } };
    }
    // One test's questions, as its author previews them, with the correct answers marked.
    function questionsPage(id) {
      const t = m.X.get(id);
      return { title: 'Savollar', kind: 'test', body: () => {
        const box = h('div.qbox', null, h('p.note', { role: 'status' }, 'Savollar yuklanmoqda…'));
        void port.questions(id).then(view => { if (active() && box.isConnected) box.replaceChildren(...questionsView(view)); },
          error => { if (active() && box.isConnected) box.replaceChildren(h('p.rule', { role: 'status' }, 'Savollarni yuklab bo‘lmadi. Qayta urinib ko‘ring.')); });
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Test · savollar'), h('h2', null, t.title)), chip(t.subjectId)), box];
      } };
    }
    function questionsView(view) {
      const answers = view && typeof view.answers === 'object' && view.answers ? view.answers : {};
      const correct = (key, value) => Array.isArray(answers[key]) && answers[key].includes(value);
      const mediaUrl = /^\/api\/v1\/owner\/pilot\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
      const loadAsset = block => { const mediaId = mediaUrl.exec(block?.asset?.url ?? '')?.[1]; if (!mediaId) throw new Error('image'); return port.image(mediaId); };
      const blocks = list => renderBlocks(h('div.qblocks'), Array.isArray(list) ? list.filter(b => b && typeof b === 'object') : [], { loadAsset, signal, loadKatex: () => import('katex') });
      const letters = 'ABCDEFGH';
      const choiceCard = (n, qid, prompt, options) => h('div.qcard', null, h('div.qhead', null, h('span.qnum', null, n + '.'), blocks(prompt)),
        h('div.qopts', null, (Array.isArray(options) ? options : []).map((o, j) => h('div.qopt' + (correct(qid, o?.id) ? '.ok' : ''), null,
          h('b', null, letters[j] + ')'), blocks(o?.blocks), correct(qid, o?.id) ? h('span.tick', { 'aria-label': 'to‘g‘ri javob' }, '✓') : null))));
      const writtenCard = (n, r) => h('div.qcard', null, h('div.qhead', null, h('span.qnum', null, n + '.'), blocks(r.prompt_blocks), h('span.badge.mute', null, 'Yozma javob')),
        ...(Array.isArray(r.parts) ? r.parts : []).map(p => h('div.qpart', null, h('div.qhead', null, h('b', null, (p.label ?? '') + ')'), blocks(p.prompt_blocks)),
          ...(Array.isArray(p.fields) ? p.fields : []).map(f => h('div.qwritten', null, (f.label ? f.label + ': ' : '') + 'to‘g‘ri javob — ',
            h('span.qopt.ok', null, (answers[f.id] ?? ['—']).join(' / ') + (f.unit ? ' ' + f.unit : '')))))));
      const matchingCard = (n, g) => {
        const choices = Array.isArray(g?.choices) ? g.choices : [];
        const label = cid => choices.find(c => c.id === cid)?.label ?? '—';
        return h('div.qcard', null, h('div.qhead', null, h('span.qnum', null, n + '.'), blocks(g?.prompt_blocks), h('span.badge.mute', null, 'Moslashtirish')),
          h('div.qopts', null, choices.map(c => h('div.qopt', null, h('b', null, (c.label ?? '') + ')'), blocks(c.blocks)))),
          h('div.qitems', null, (Array.isArray(g?.items) ? g.items : []).map(it => h('div.qitem', null, h('span.qnum', null, it.position + '.'), blocks(it.prompt_blocks),
            h('span.qopt.ok', null, '→ ' + label((answers[it.id] ?? [])[0]) + ' ✓')))));
      };
      const cards = Array.isArray(view?.questions) ? view.questions.map((q, i) => choiceCard(i + 1, q.id, q.blocks ?? q.prompt_blocks, q.options))
        : Array.isArray(view?.rows) ? view.rows.map((row, i) => { const r = row?.record ?? {};
          return r.type === 'matching' ? matchingCard(i + 1, r.group) : r.type === 'written' ? writtenCard(i + 1, r) : choiceCard(i + 1, r.id ?? row?.id, r.prompt_blocks, r.options); }) : [];
      return [h('p.note', null, `${cards.length} ta savol · to‘g‘ri javoblar yashil bilan belgilangan`), cards.length ? h('div.card', null, cards) : empty('Bu testda savol yo‘q.', null)];
    }
    function groupAdd() {
      return { title: 'Guruh ochish', kind: 'guruh', body: () => {
        const status = h('p', { role: 'status' });
        const input = h('input', { type: 'text', maxlength: '100', placeholder: 'Masalan, Fizika 01', 'aria-label': 'Guruh nomi', autocomplete: 'off' });
        const next = button('Davom etish', () => {
          const name = input.value.trim().replace(/\s+/g, ' ');
          if (!name) { status.textContent = 'Guruh nomini yozing.'; return; }
          if (name.length > 100) { status.textContent = 'Guruh nomi 100 belgidan oshmasin.'; return; }
          pushSheet(confirmSheet({ kind: 'guruh', what: 'Yangi guruh', heading: name, rule: 'Guruh ustozsiz ochiladi. Keyin ustoz biriktirasiz.',
            run: key => port.createGroup(name, key), done: `“${name}” guruhi ochildi.`, hash: 'guruhlar' }));
        }, 'primary');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Yangi guruh'), h('h2', null, 'Guruh ochish'))),
          h('label.field', null, h('span', null, 'Guruh nomi'), input),
          h('p.rule', null, 'Fan va ustoz keyin tanlanadi. Ustozsiz guruhga test berilmaydi.'),
          h('div.actions', null, button('Bekor qilish', closeSheet), next), status];
      } };
    }
    function subjectAdd() {
      return { title: 'Fan qo‘shish', kind: 'fan', body: () => {
        const status = h('p', { role: 'status' });
        const input = h('input', { type: 'text', maxlength: '40', placeholder: 'Masalan, Kimyo', 'aria-label': 'Fan nomi', autocomplete: 'off' });
        const next = button('Davom etish', () => {
          const title = input.value.trim().replace(/\s+/g, ' ');
          if (title.length < 2) { status.textContent = 'Fan nomini yozing (kamida 2 harf).'; return; }
          if (m.subjects.some(x => x.name.toLocaleLowerCase('uz') === title.toLocaleLowerCase('uz'))) { status.textContent = faultTexts.SUBJECT_DUPLICATE; return; }
          pushSheet(confirmSheet({ kind: 'fan', what: 'Yangi fan qo‘shish', heading: title, run: key => port.createSubject(title, key),
            done: made => `“${made?.title ?? title}” fani qo‘shildi. Endi shu fanga ustoz tayinlash mumkin.`, hash: 'fanlar' }));
        }, 'primary');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Yangi fan'), h('h2', null, 'Fan qo‘shish'))),
          h('label.field', null, h('span', null, 'Fan nomi'), input),
          h('p.rule', null, 'Harf, raqam, bo‘sh joy, apostrof va chiziqcha; 2–40 belgi. Bir xil nomli fan ikki marta qo‘shilmaydi.'),
          h('div.actions', null, button('Bekor qilish', closeSheet), next), status];
      } };
    }
    function minutesSheet(current) {
      return { title: 'Testni ishlash vaqti', kind: 'sorov', body: () => {
        const status = h('p', { role: 'status' });
        const input = h('input', { type: 'number', min: '1', max: '1440', step: '1', inputmode: 'numeric', value: String(current), 'aria-label': 'Daqiqa' });
        const next = button('Davom etish', () => {
          const n = Number(input.value);
          if (!Number.isInteger(n) || n < 1 || n > 1440) { status.textContent = '1 dan 1440 gacha butun son yozing (1440 daqiqa = 24 soat).'; return; }
          if (n === current) { status.textContent = 'Hozirgi vaqt ham shu.'; return; }
          pushSheet(confirmSheet({ kind: 'sorov', what: 'Testni ishlash vaqti', heading: n + ' daqiqa', rule: `${current} → ${n} daqiqa. Faylida vaqt yozilmagan yangi testlarga qo‘yiladi.`,
            run: key => port.setPlatformSetting('defaultTestMinutes', n, key), done: `Testni ishlash vaqti endi ${n} daqiqa.`, hash: 'sozlamalar' }));
        }, 'primary');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Sozlamalar'), h('h2', null, 'Testni ishlash vaqti'))),
          h('label.field', null, h('span', null, 'Daqiqa'), input),
          h('div.actions', null, button('Bekor qilish', closeSheet), next), status];
      } };
    }
    // Required channels: list, preview of the student's screen, add (check first, then confirm) and remove.
    const gateOn = () => m.snap.settings?.channelGate ?? m.snap.channel?.workerEnabled ?? false;
    function channelsPage() {
      const chs = m.snap.settings?.requiredChannels ?? [];
      return { title: 'Majburiy kanallar', kind: 'sorov', body: () => [
        h('div.headline', null, h('div', null, h('div.kind', null, 'Sozlamalar'), h('h2', null, 'Majburiy kanallar'),
          h('p', null, 'Kabineti bor o‘quvchi barcha kanallarga a’zo bo‘lmaguncha kabinet ochilmaydi. Ustozlar va yangi ro‘yxatdan o‘tayotganlardan so‘ralmaydi.')),
          button('Kanal qo‘shish', () => openSheet(channelAdd()), 'primary', { disabled: chs.length >= 10 })),
        chs.length ? h('div.card', null, chs.map(c => h('div.line.channel-row', null, h('div.t', null, h('b', null, c.title), h('span', null, c.username)),
          h('div.chips', null, h('a.btn.small', { href: 'https://t.me/' + c.username.slice(1), target: '_blank', rel: 'noopener noreferrer' }, 'Kanalni ochish'),
            button('Olib tashlash', () => openSheet(confirmSheet({ kind: 'sorov', what: 'Kanalni olib tashlash', heading: c.title,
              rule: 'O‘quvchilardan bu kanalga a’zolik endi so‘ralmaydi.' + (chs.length === 1 ? ' Bu oxirgi kanal: olib tashlansa, a’zolik sharti ham o‘chadi.' : ''),
              run: async key => { const r = await port.removeRequiredChannel(c.username, key); reopenChannels = true; return r; },
              done: r => r?.gateOff ? 'Kanal olib tashlandi. A’zolik sharti ham o‘chirildi.' : 'Kanal olib tashlandi.', hash: 'sozlamalar' })), 'small.danger')))))
          : empty('Kanal yo‘q — a’zolik sharti o‘chirilgan.', null),
        chs.length ? section('O‘quvchi ko‘radigan ekran', h('div.stuview', null, h('b', null, 'Kanallarga a’zo bo‘ling'),
          ...chs.map(c => h('div.pill', null, `${c.title} — kanalga o‘tish`)), h('div.pill', null, 'Tekshirish'))) : null,
        h('p.rule', null, 'Qo‘shishdan oldin UniverAcademy botini kanalga admin qilib qo‘ying — aks holda Telegram a’zolikni tekshirishga ruxsat bermaydi. Hozircha faqat ochiq (@manzili bor) kanallar.')] };
    }
    function channelAdd() {
      return { title: 'Kanal qo‘shish', kind: 'sorov', body: () => {
        const status = h('p', { role: 'status' });
        const input = h('input', { type: 'text', maxlength: '100', placeholder: '@kanal_nomi yoki https://t.me/kanal_nomi', 'aria-label': 'Kanal', autocomplete: 'off' });
        const next = button('Tekshirish', async () => {
          if (!input.value.trim()) { status.textContent = faultTexts.CHANNEL_INVALID; return; }
          next.disabled = true; status.textContent = 'Tekshirilmoqda…';
          try {
            const found = await port.checkRequiredChannel(input.value.trim());
            if (!active()) return;
            if (!/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(found?.username) || typeof found.title !== 'string' || !found.title) throw Object.assign(new Error('answer'), {});
            status.textContent = '';
            pushSheet(confirmSheet({ kind: 'sorov', what: 'Kanal qo‘shish', heading: found.title, meta: found.username + ' · bot admin ✓',
              rule: 'Tasdiqlangach, kabineti bor o‘quvchilardan shu kanalga ham a’zolik so‘raladi.' + (gateOn() ? '' : ' A’zolik sharti hozir o‘chirilgan — uni Sozlamalarda yoqasiz.'),
              run: async key => { const r = await port.addRequiredChannel(found.username, key); reopenChannels = true; return r; },
              done: `“${found.title}” kanali qo‘shildi.`, hash: 'sozlamalar' }));
          } catch (error) {
            if (!active()) return;
            status.textContent = error.uncertain ? 'Natija noma’lum. Qayta urinib ko‘ring.' : (faultTexts[error.code] ?? 'Tekshirib bo‘lmadi. Qayta urinib ko‘ring.');
          } finally { next.disabled = false; }
        }, 'primary');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Majburiy kanallar'), h('h2', null, 'Kanal qo‘shish'))),
          h('label.field', null, h('span', null, 'Kanal manzili'), input),
          h('p.rule', null, 'Avval UniverAcademy botini kanalga admin qiling. Faqat ochiq (@manzili bor) kanallar.'),
          h('div.actions', null, button('Bekor qilish', closeSheet), next), status];
      } };
    }
    function historyPage() {
      return { title: 'Amallar tarixi', kind: 'sorov', body: () => [h('div.headline', null, h('div', null, h('div.kind', null, 'Sozlamalar'), h('h2', null, 'Amallar tarixi'))),
        m.snap.history.length ? h('ul.card.list.plain', null, m.snap.history.map(e => h('li', null, h('span', null, [ACTIONS[e.action] ?? e.action, e.actorName, e.targetName].filter(Boolean).join(' · ')), h('span', null, full(e.atMs)))))
          : empty('Hozircha amal bajarilmagan.', null)] };
    }
    function copyButton(label, value) {
      if (!value) return null;
      const b = button(label, async () => {
        try { await doc.defaultView.navigator.clipboard.writeText(value); b.textContent = 'Nusxalandi'; }
        catch { b.textContent = 'Telegram ID: ' + value; }
      });
      return b;
    }

    // ---------- Teacher appointment (the one Owner command of this stage) ----------
    function appointList() {
      return { title: 'Ustoz tayinlash', kind: 'ustoz', body: () => {
        const free = m.snap.students.filter(s => s.enabled && s.registered && !s.groupId && s.cabinetId);
        const result = h('div');
        const draw = q => { const n = q.trim().toLowerCase(); const hits = free.filter(s => !n || studentName(s).toLowerCase().includes(n) || s.cabinetId.includes(n));
          result.replaceChildren(hits.length ? h('div.card', null, hits.map(s => h('div.line', null, h('div.t', null, h('b', null, studentName(s)), h('span', null, 'ID ' + s.cabinetId)),
            button('Tanlash', () => pushSheet(appointConfirm(s)), 'small')))) : empty(free.length ? 'Hech kim topilmadi.' : 'Guruhsiz o‘quvchi yo‘q.', null)); };
        draw('');
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Yangi o‘qituvchi'), h('h2', null, 'Ustoz tayinlash'), h('p', null, 'Ro‘yxatdan o‘tgan, lekin hali guruhga kirmagan o‘quvchilar'))),
          data.canAssignTeacher === true ? null : h('p.rule', null, 'Ustoz tayinlash hozir mavjud emas.'),
          search('Ism, familiya yoki ID', '', draw), result];
      } };
    }
    function appointConfirm(s) {
      // The subject: any listed one once the subject list exists; physics until then. An empty list means "add a subject first".
      const choices = m.snap.subjects === null ? [{ id: 'physics', title: subjectName('physics') }] : m.snap.subjects;
      const confirm = subject => confirmSheet({ kind: 'ustoz', what: 'Ustoz tayinlash', heading: studentName(s),
        rule: `ID ${s.cabinetId} · ${subjectName(subject)} ustozi bo‘ladi`,
        run: async key => {
          const made = await port.assignTeacher(s.cabinetId, key, subject);
          if (made?.univeracademy_id !== s.cabinetId || !uuid(made?.id)) throw Object.assign(new Error('answer'), {});
          return made;
        },
        done: () => `${studentName(s)} endi ${subjectName(subject).toLocaleLowerCase('uz')} ustozi. Unga Telegramda xabar yuboriladi.`, hash: made => 'ustoz-' + made.id });
      if (data.canAssignTeacher === true && choices.length === 1) return confirm(choices[0].id);
      return { title: studentName(s), kind: 'ustoz', body: () => {
        const pick = h('select', { 'aria-label': 'Fan' }, choices.map(c => h('option', { value: c.id }, c.title)));
        const ready = data.canAssignTeacher === true && choices.length > 0;
        return [h('div.headline', null, h('div', null, h('div.kind', null, 'Yangi o‘qituvchi'), h('h2', null, studentName(s)), h('p', null, 'ID ' + s.cabinetId + ' · hozir o‘quvchi'))),
          data.canAssignTeacher !== true ? h('p.rule', null, 'Ustoz tayinlash hozir mavjud emas.') : !choices.length ? h('p.rule', null, 'Avval “Fanlar” bo‘limida fan qo‘shing.') : h('label.field', null, h('span', null, 'Qaysi fan ustozi?'), pick),
          h('div.actions', null, button('Bekor qilish', closeSheet), button('Davom etish', () => pushSheet(confirm(pick.value)), 'primary', { disabled: !ready }))];
      } };
    }

    // ---------- Owner commands carried out through the group's or test's teacher: pick, confirm, then reload ----------
    // Every Owner command ends here: the action, the name it applies to in large type, then Tasdiqlash / Bekor qilish.
    // Nothing is sent before "Tasdiqlash" is pressed.
    function confirmSheet({ title = 'Tasdiqlash', kind, what, heading, meta = '', rule = '', final = false, run, done, hash }) {
      const key = crypto.randomUUID();
      return { title, kind, body: () => {
        const status = h('p', { role: 'status' });
        let busy = false;
        const yes = button('Tasdiqlash', async () => {
          if (busy || !active()) return;
          busy = true; yes.disabled = true; status.textContent = 'Bajarilmoqda…';
          try {
            const result = await run(key);
            if (!active()) return;
            notice = typeof done === 'function' ? done(result) : done;
            doc.defaultView.location.hash = typeof hash === 'function' ? hash(result) : hash; closeSheet(); void open();
          } catch (error) {
            if (!active()) return;
            status.textContent = error.uncertain ? 'Natija noma’lum. Ro‘yxatni yangilab tekshiring.' : (faultTexts[error.code] ?? 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.');
          } finally { busy = false; yes.disabled = false; }
        }, 'primary');
        return [h('div.confirm', null, h('div.kind', null, what), h('div.big', null, heading), meta ? h('p.sub', null, meta) : null, rule ? h('p.sub', null, rule) : null,
          final ? h('p.final', null, 'Buni ortga qaytarib bo‘lmaydi.') : null),
          h('div.actions', null, yes, button('Bekor qilish', closeSheet)), status];
      } };
    }
    function pickSheet({ title, kind, what, heading, items, none, pick }) {
      return { title, kind, body: () => {
        const result = h('div');
        const list = q => { const n = q.trim().toLowerCase(), hits = items.filter(x => !n || x.find.toLowerCase().includes(n));
          result.replaceChildren(hits.length ? h('div.card', null, hits.map(x => h('div.line', null, h('div.t', null, h('b', null, x.name), h('span', null, x.sub)),
            button('Tanlash', () => pushSheet(pick(x)), 'small')))) : empty(items.length ? 'Hech narsa topilmadi.' : none, null)); };
        list('');
        return [h('div.headline', null, h('div', null, h('div.kind', null, what), h('h2', null, heading))), items.length > 8 ? search('Qidirish', '', list) : null, result];
      } };
    }
    const ownBox = buttons => (buttons = buttons.filter(Boolean)).length ? h('div.ownbox', null, h('h4', null, 'Ega huquqi'), ...buttons) : null;
    const holderOf = x => x.teacherIds.find(id => m.T.get(id));
    // Every subject taught in the group; a teacherless group still keeps its old creator subject for filters.
    const groupSubjects = g => [...new Set([...(g.teachers ?? []).map(t => t.subjectId), g.subjectId].filter(Boolean))];
    // Who uploaded a test, even after that person stopped being a teacher (the name is only a signature).
    const personName = id => m.T.get(id)?.name ?? (m.S.get(id) && studentName(m.S.get(id))) ?? '—';
    // A deleted teacher's published tests stay with no author (account-deletion-v2).
    const authorName = t => t.teacherId ? personName(t.teacherId) : 'O‘chirilgan ustoz';
    const groupItem = x => ({ name: x.name, sub: `${subjectName(x.subjectId)} · ${m.T.get(holderOf(x))?.name ?? 'ustozsiz'} · ${m.studentsOf(x.id).length} o‘quvchi`, find: x.name + ' ' + (m.T.get(holderOf(x))?.name ?? ''), g: x });
    // A student can join only a group that still has a teacher.
    const activeGroups = except => m.snap.groups.filter(x => x.status === 'active' && x.id !== except && holderOf(x)).map(groupItem);
    // The server reserves each group/demo pair permanently, including ended/cancelled assignments.
    const alreadyAssigned = (groupId, t) => m.assignmentsOf(groupId).some(a =>
      a.testId === t.id || (uuid(t.demoId) && a.demoId === t.demoId));
    function groupActions(g, students, tasks, busy) {
      const teachers=g.teachers??[], hasTeachers=teachers.length>0, subjects=groupSubjects(g), here='guruh-'+g.id;
      const teacher=m.T.get(g.teacherId)?.name??'Ustoz';
      const result={header:null,misc:null,students:null,teachers:null,tests:null};
      if(g.status==='pending'){
        result.header=badge('Tasdiq kutmoqda','warn');
        result.misc=button('Guruhni tasdiqlash',()=>openSheet(confirmSheet({kind:'guruh',what:'Guruh so\u2018rovi',heading:g.name,
          rule:teacher+' guruhi ochiladi.',run:key=>port.approveGroup(g.id,key),done:g.name+' guruhi tasdiqlandi.',hash:here})),'primary');
        return result;
      }
      if(g.status!=='active'){result.header=badge('Arxivda','mute');return result;}
      const footer=(...nodes)=>h('div.group-footer',null,...nodes);
      const confirm=(label,config,props={})=>button(label,()=>openSheet(confirmSheet({kind:'guruh',hash:here,...config})), 'small',props);
      if(typeof g.selfJoinOpen==='boolean'){
        const toggle=button('Ommaviy guruh',()=>openSheet(confirmSheet({kind:'guruh',what:'Ommaviy kirish',heading:g.name,
          rule:g.selfJoinOpen?'Guruhsiz yangi o\u2018quvchilar mustaqil qo\u2018shila olmaydi. Mavjud a\u2019zolar saqlanadi.':'Guruhsiz o\u2018quvchilar taklifsiz mustaqil qo\u2018shila oladi.',
          run:key=>port.setGroupJoinOpen(g.id,!g.selfJoinOpen,key),done:g.selfJoinOpen?'Ommaviy kirish yopildi.':'Ommaviy kirish ochildi.',hash:here})),
          'group-switch',{role:'switch','aria-checked':String(g.selfJoinOpen),'aria-label':'Ommaviy guruh',title:g.selfJoinOpen?'Ommaviy kirishni yopish':'Ommaviy kirishni ochish'});
        toggle.append(h('span.group-switch-track',{'aria-hidden':'true'}));
        result.header=h('div.group-public-controls',null,toggle,typeof g.selfJoinDescription==='string'?button('Tavsif',()=>openSheet(descriptionSheet(g,here)),'small'):null);
      }
      const free=m.snap.students.filter(s=>s.enabled&&s.registered&&!s.groupId&&s.cabinetId).map(s=>({name:studentName(s),sub:'ID '+s.cabinetId,find:studentName(s)+' '+s.cabinetId,s}));
      const tests=m.snap.tests.filter(t=>subjects.includes(t.subjectId)&&t.status==='published'&&!t.archived&&!alreadyAssigned(g.id,t))
        .map(t=>({name:t.title,sub:subjectName(t.subjectId)+' / '+t.questionCount+' savol / '+authorName(t),find:t.title+' '+authorName(t),t}));
      if(hasTeachers){
        result.students=footer(button('O\u2018quvchi qo\u2018shish',()=>openSheet(pickSheet({title:'O\u2018quvchi qo\u2018shish',kind:'guruh',what:g.name,heading:'Guruhsiz o\u2018quvchilar',items:free,none:'Guruhsiz o\u2018quvchi yo\u2018q.',
          pick:x=>confirmSheet({kind:'guruh',what:'Guruhga qo\u2018shish',heading:x.name,rule:x.name+' '+g.name+' guruhiga qo\u2018shiladi.',
            run:key=>port.addMember(g.id,x.s.cabinetId,key),done:x.name+' guruhiga qo\u2018shildi.',hash:here})})),'primary'));
        result.tests=footer(button('Test berish',()=>openSheet(pickSheet({title:'Test berish',kind:'guruh',what:g.name,heading:'Guruh fanlari testlari',items:tests,none:'Bu guruhga berilmagan nashr qilingan test mavjud emas.',
          pick:x=>confirmSheet({kind:'guruh',what:'Test berish',heading:x.name,rule:x.name+' testi '+g.name+' guruhiga hozirdan boshlab beriladi. O\u2018quvchilarga Telegramda xabar boradi.',
            run:key=>port.assignTest(g.id,x.t.id,key),done:x.name+' testi guruhga berildi.',hash:here})})),'primary'));
      }
      if(m.snap.groupTeachers){
        const taken=new Set(subjects), candidates=m.snap.teachers.filter(x=>x.enabled&&!g.teacherIds.includes(x.id)&&x.subjects.some(s=>!taken.has(s)));
        result.teachers=footer(h('span',{title:candidates.length?'':'Ustozlar yetarli'},button('Ustoz qo\u2018shish',()=>openSheet(pickSheet({title:'Ustoz qo\u2018shish',kind:'guruh',what:g.name,
          heading:'Bo\u2018sh fandagi ustozlar',none:'Biriktirish uchun bo\u2018sh fanli ustoz yo\u2018q.',
          items:candidates.map(x=>({name:x.name,sub:x.subjects.filter(s=>!taken.has(s)).map(subjectName).join(', ')+' / ID '+x.cabinetId,find:x.name+' '+x.cabinetId,x})),
          pick:x=>confirmSheet({kind:'guruh',what:'Ustoz biriktirish',heading:x.name,rule:x.name+' guruhga '+x.x.subjects.filter(s=>!taken.has(s)).map(subjectName).join(', ')+' ustozi bo\u2018lib qo\u2018shiladi. U nazoratchi bo\u2018lmaydi.',
            run:key=>port.attachGroupTeacher(g.id,x.x.id,key),done:x.name+' guruhiga biriktirildi.',hash:here})})),'primary',{disabled:!candidates.length,title:candidates.length?undefined:'Ustozlar yetarli'})));
      }else{
        result.teachers=footer(hasTeachers&&m.snap.staffCommands?confirm('Ustozni bo\u2018shatish',{what:'Ustozni guruhdan bo\u2018shatish',heading:teacher,rule:g.name+' guruhi ustozsiz qoladi.',
          run:key=>port.releaseTeacher(g.id,key),done:teacher+' guruhidan bo\u2018shatildi.'},{disabled:busy}):null,
          m.snap.supervisorCommand?button('Nazoratchini almashtirish',()=>openSheet(pickSheet({title:'Nazoratchini almashtirish',kind:'guruh',what:g.name,
            heading:subjectName(g.subjectId)+' fani ustozlari',none:'Bu fanda boshqa faol ustoz yo\u2018q.',
            items:m.snap.teachers.filter(x=>x.enabled&&x.id!==g.supervisorId&&x.subjects.includes(g.subjectId)).map(x=>({name:x.name,sub:'ID '+x.cabinetId,find:x.name+' '+x.cabinetId,x})),
            pick:x=>confirmSheet({kind:'guruh',what:'Guruh nazoratchisi',heading:x.name,rule:g.name+' guruhi nazoratchisi: '+personName(g.supervisorId)+' \u2192 '+x.name,
              run:key=>port.setGroupSupervisor(g.id,x.x.id,key),done:x.name+' endi guruh nazoratchisi.',hash:here})})),'small'):null);
      }
      result.misc=h('div.group-misc',null, !students.length&&!busy?confirm('Guruhni o\u2018chirish',{what:'Guruhni o\u2018chirish',heading:g.name,
        rule:g.name+' guruhi o\u2018chiriladi. Guruhda o\u2018quvchi va ochiq test yo\u2018q.',final:true,run:key=>port.deleteGroup(g.id,key),done:g.name+' guruhi o\u2018chirildi.',hash:'guruhlar'}):null);
      return result;
    }
    function descriptionSheet(g,here){
      let key=crypto.randomUUID(),sentValue;
      return {title:'Guruh tavsifi',kind:'guruh',compact:true,body:()=>{
        const input=h('textarea',{maxlength:500,rows:5,'aria-label':'Guruh kimlar uchun?',placeholder:'Guruh kimlar uchun?'},g.selfJoinDescription);
        const status=h('p',{role:'status'});let busy=false;
        const save=button('Saqlash',async()=>{
          if(busy||!active())return;
          const value=input.value.trim();if(value.length>500){status.textContent='Tavsif 500 belgidan oshmasligi kerak.';return;}
          if(sentValue!==undefined&&sentValue!==value)key=crypto.randomUUID();sentValue=value;
          busy=true;save.disabled=true;input.disabled=true;status.textContent='Saqlanmoqda.';
          try{
            const fresh=await port.snapshot();
            if(!active()||!input.isConnected)return;
            const current=fresh.groups?.find(row=>row.id===g.id);
            if(current?.status!=='active'||current.selfJoinOpen!==g.selfJoinOpen||
              (current.selfJoinDescription!==g.selfJoinDescription&&current.selfJoinDescription!==value)){
              status.textContent='Guruh holati yoki tavsifi o\u2018zgargan. Kabinetni yangilang va qayta urinib ko\u2018ring.';
              return;
            }
            await port.setGroupJoinOpen(g.id,g.selfJoinOpen,key,value);
            if(!active())return;
            notice='Guruh tavsifi saqlandi.';doc.defaultView.location.hash=here;closeSheet();void open();
          }catch(error){
            if(active())status.textContent=error.uncertain?'Natija noma\u2019lum. Ro\u2018yxatni yangilab tekshiring.':(faultTexts[error.code]??'Saqlab bo\u2018lmadi. Qayta urinib ko\u2018ring.');
          }finally{busy=false;save.disabled=false;input.disabled=false;}
        },'primary');
        return [h('label.field.group-description',null,'Guruh kimlar uchun?',input),h('div.actions',null,save,button('Bekor qilish',closeSheet)),status];
      }};
    }
    function studentActions(s, g, canAppoint) {
      const name = studentName(s), here = 'oquvchi-' + s.id;
      const access = !s.registered || !m.snap.staffCommands ? null : button(s.enabled ? 'Kirishni to‘xtatish' : 'Kirishni ochish', () => openSheet(confirmSheet({ kind: 'oquvchi',
        what: s.enabled ? 'Kirishni to‘xtatish' : 'Kirishni ochish', heading: name, rule: s.enabled ? 'Ilovaga kira olmaydi, natijalari saqlanadi' : 'Ilovaga yana kira oladi',
        run: key => port.setStudentAccess(s.id, !s.enabled, key), done: `${name}: kirish ${s.enabled ? 'to‘xtatildi' : 'ochildi'}.`, hash: here })), 'owner');
      if (g && m.assignmentsOf(g.id).some(m.isOpen)) return ownBox([h('p.rule', null, `“${g.name}” guruhida ochiq test bor: test muddati tugaguncha o‘quvchini chiqarish yoki ko‘chirish mumkin emas.`), access]);
      if (g) return ownBox([
        button('Boshqa guruhga o‘tkazish', () => openSheet(pickSheet({ title: 'O‘tkazish', kind: 'oquvchi', what: name, heading: 'Qaysi guruhga?', items: activeGroups(g.id), none: 'Boshqa faol guruh yo‘q.',
          pick: x => confirmSheet({ kind: 'oquvchi', what: 'Boshqa guruhga o‘tkazish', heading: name, rule: `${name} “${g.name}” guruhidan “${x.name}” guruhiga o‘tadi.`,
            run: key => port.moveMember(g.id, x.g.id, s.cabinetId, key), done: `${name} “${x.name}” guruhiga o‘tkazildi.`, hash: here }) })), 'owner'),
        button('Guruhdan chiqarish', () => openSheet(confirmSheet({ kind: 'oquvchi', what: 'Guruhdan chiqarish', heading: name,
          rule: `${name} “${g.name}” guruhidan chiqariladi va guruhsiz o‘quvchilar ro‘yxatiga qaytadi. Natijalari saqlanadi.`,
          run: key => port.removeMember(g.id, s.cabinetId, key), done: `${name} guruhdan chiqarildi.`, hash: here })), 'owner'), access]);
      if (!s.enabled || !s.registered || !s.cabinetId) return ownBox([access]);
      return ownBox([
        button('Guruhga qo‘shish', () => openSheet(pickSheet({ title: 'Guruhga qo‘shish', kind: 'oquvchi', what: name, heading: 'Qaysi guruhga?', items: activeGroups(null), none: 'Faol guruh yo‘q.',
          pick: x => confirmSheet({ kind: 'oquvchi', what: 'Guruhga qo‘shish', heading: name, rule: `${name} “${x.name}” guruhiga qo‘shiladi.`,
            run: key => port.addMember(x.g.id, s.cabinetId, key), done: `${name} “${x.name}” guruhiga qo‘shildi.`, hash: here }) })), 'owner'),
        canAppoint ? button('Ustoz qilib tayinlash', () => openSheet(appointConfirm(s)), 'owner') : null, access]);
    }
    function teacherActions(t, groups) {
      if (!m.snap.staffCommands) return null;
      const here = 'ustoz-' + t.id, openTest = groups.some(g => m.assignmentsOf(g.id).some(m.isOpen));
      const waiting = m.snap.groups.some(g => g.status === 'pending' && g.teacherId === t.id);
      const others = (m.snap.subjects ?? []).filter(x => !t.subjects.includes(x.id)).map(x => ({ name: x.title, sub: '', find: x.title, x }));
      return ownBox([
        groups.length || waiting ? null : button('Fanini o‘zgartirish', () => openSheet(pickSheet({ title: 'Fanini o‘zgartirish', kind: 'ustoz', what: t.name, heading: 'Yangi fan',
          items: others, none: 'Boshqa fan yo‘q. Avval “Fanlar” bo‘limida fan qo‘shing.',
          pick: c => confirmSheet({ kind: 'ustoz', what: 'Ustoz fanini o‘zgartirish', heading: t.name, rule: `${t.subjects.map(subjectName).join(', ')} → ${c.name}`,
            run: key => port.changeTeacherSubject(t.id, c.x.id, key), done: `${t.name} endi ${c.name.toLocaleLowerCase('uz')} ustozi.`, hash: here }) })), 'owner'),
        openTest ? h('p.rule', null, 'Ustozning guruhlaridan birida ochiq test bor: test muddati tugaguncha ustozlikdan olib bo‘lmaydi.')
          : button('Ustozlikdan olish', () => openSheet(confirmSheet({ kind: 'ustoz', what: 'Ustozlikdan olish', heading: t.name,
            rule: groups.length ? `Oddiy o‘quvchiga aylanadi; ${groups.length} ta guruhi ustozsiz qoladi` : 'Oddiy o‘quvchiga aylanadi', final: true,
            run: key => port.removeTeacher(t.id, key), done: `${t.name} ustozlikdan olindi va o‘quvchiga aylandi.`, hash: 'oqituvchilar' })), 'owner')]);
    }
    function testActions(t, tasks) {
      if (t.archived) return null;
      const here = 'test-' + t.id, used = tasks.length > 0;
      // Every active group teaching the test's subject that still has a teacher.
      const groups = m.snap.groups.filter(x => x.status === 'active' && groupSubjects(x).includes(t.subjectId) && x.teacherIds.some(id => m.T.get(id)) && !alreadyAssigned(x.id,t)).map(groupItem);
      return ownBox([
        t.status === 'published' ? button('Guruhga berish', () => openSheet(pickSheet({ title: 'Guruhga berish', kind: 'test', what: t.title, heading: `${subjectName(t.subjectId)} fani guruhlari`, items: groups, none: 'Bu test hali berilmagan mos faol guruh mavjud emas.',
          pick: x => confirmSheet({ kind: 'test', what: 'Test berish', heading: t.title, rule: `“${t.title}” testi “${x.name}” guruhiga hozirdan boshlab beriladi. O‘quvchilarga Telegramda xabar boradi.`,
            run: key => port.assignTest(x.g.id, t.id, key), done: `“${t.title}” testi “${x.name}” guruhiga berildi.`, hash: here }) })), 'owner') : null,
        tasks.some(m.isOpen) ? null : button('Testni o‘chirish', () => openSheet(confirmSheet({ kind: 'test', what: 'Testni o‘chirish', heading: t.title,
          rule: used ? `“${t.title}” testi arxivga o‘tadi: ustoz uni endi ko‘rmaydi, lekin o‘quvchilarning natijalari saqlanadi.` : `“${t.title}” testi butunlay o‘chiriladi. U hech qaysi guruhga berilmagan.`, final: true, run: key => port.deleteTest(t.id, key), done: used ? `“${t.title}” testi arxivga o‘tkazildi.` : `“${t.title}” testi o‘chirildi.`, hash: 'testlar' })), 'owner')]);
    }

    // ---------- Shell ----------
    const side = h('aside.oc-side', { 'aria-label': 'Bo‘limlar' },
      h('ul.nav', null, sections.map(([k, label]) => { const a = h('a', { href: '#' + k }, icon(k), label,
        k === 'oqituvchilar' ? h('span.cnt', null, m.snap.teachers.length || '') : k === 'guruhlar' ? h('span.cnt', null, m.activeGroups.length || '') :
        k === 'oquvchilar' ? h('span.cnt', null, ov.allStudents || '') : k === 'testlar' ? h('span.cnt', null, m.snap.tests.filter(t => !t.archived).length || '') :
        k === 'sorovlar' && ov.requests ? h('span.cnt.alert', null, ov.requests) : null); navLinks.set(k, a); return h('li', null, a); })),
      h('ul.nav.nav-bottom', null, h('li', null, (() => { const a = h('a', { href: '#sozlamalar' }, icon('sozlamalar'), 'Sozlamalar'); navLinks.set('sozlamalar', a); return a; })())),
      // Re-reads everything from the server and returns to the same section (the section lives in the address).
      h('div.side-foot', null, h('div.who', null, h('b', null, data.name), h('span', null, 'Ega')), button('Yangilash', () => { notice = ''; void open(); }), button('Chiqish', signout)));
    host.replaceChildren(h('div.oc', { 'aria-label': ownerTitle }, side, workspace, sheetHost));
    fromHash();
    // After a channel change the page opens again on the channel list.
    if (reopenChannels && nav.view === 'sozlamalar' && !nav.stack.length && m.snap.channelsManage) nav.stack.push(channelsPage());
    reopenChannels = false; draw();
    return () => doc.defaultView.removeEventListener('hashchange', onHash);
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
      const snap = await port.snapshot();
      if (signal.aborted || !sameIdentity()) return;
      render(data, snap, port, signal, notice);
      notice = '';
    } catch { if (!signal.aborted) { clear(); panel('Kabinetni yuklab bo‘lmadi.', [button('Qayta urinish', open)]); } }
  }
  const unsubscribe = options.identity.subscribe(() => { clear(); if (sameIdentity()) void open(); });
  const resume = () => { if (doc.visibilityState !== 'hidden' && !controller) void open(); };
  doc.addEventListener('visibilitychange', resume);
  void open();
  return () => { disposed = true; clear(); unsubscribe(); doc.removeEventListener('visibilitychange', resume); };
}
