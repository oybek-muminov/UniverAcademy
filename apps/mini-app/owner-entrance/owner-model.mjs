// Pure helpers for the Owner cabinet: clean the server snapshot, then derive lists and statistics.
// Nothing here touches the page or the network, so it can be checked on its own.

export const PER_PAGE = 50;
export const GOOD = 70; // "yaxshi natija" chegarasi, foizda
export const BUCKETS = ['0–29%', '30–49%', '50–69%', '70–89%', '90–100%'];
const SUBJECT_NAMES = { physics: 'Fizika', math: 'Matematika', mathematics: 'Matematika' };
// Har bir fanga takrorlanmaydigan rang: avval tayyor ro'yxat, keyin "oltin burchak"; o'qituvchi (185°) va test (320°) ranglariga yaqinlari tashlab ketiladi.
const HUES = [262, 30, 150, 355, 90, 215, 55, 120, 240, 10];

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const cabinet = v => typeof v === 'string' && /^[0-9]{10}$/.test(v);
const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 300;
const subjectId = v => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(v);
const time = v => v === null || (Number.isSafeInteger(v) && v >= 0 && v <= 253402300799999);
const digits = v => v === null || (typeof v === 'string' && /^[0-9]{1,20}$/.test(v));
const list = (v, max) => Array.isArray(v) ? v.slice(0, max) : [];

// shortcut: one page shows one snapshot, so the latest snapshot's subject list names subjects page-wide; pass names explicitly if two snapshots ever coexist.
let listed = new Map();
export const subjectName = id => listed.get(id) ?? SUBJECT_NAMES[id] ?? id;
export function bucketOf(p) { return p < 30 ? 0 : p < 50 ? 1 : p < 70 ? 2 : p < 90 ? 3 : 4; }
const far = (h, used) => ![185, 320].some(x => Math.abs(((h - x + 540) % 360) - 180) < 22) && used.every(u => Math.abs(((h - u + 540) % 360) - 180) >= 14);
export function hueFor(index, used = []) {
  if (index < HUES.length) return HUES[index];
  for (let i = index; i < index + 400; i++) { const h = Math.round(i * 137.508) % 360; if (far(h, used)) return h; }
  return Math.round(index * 137.508) % 360;
}

// Malformed rows are dropped, never shown as text of unknown shape.
export function cleanSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || !Number.isSafeInteger(raw.serverNow)) throw new Error('snapshot');
  const teachers = list(raw.teachers, 5000).filter(t => t && uuid(t.id) && cabinet(t.cabinetId) && text(t.name) && digits(t.telegramId) &&
    typeof t.enabled === 'boolean' && Array.isArray(t.subjects) && t.subjects.every(subjectId) && time(t.since) && typeof t.deletionRequested === 'boolean');
  // A group may have no subject and no teacher (an Owner-opened or a fully released group). The older server
  // sends one teacherId/subjectId; that becomes a one-row list so the page works with both answers.
  const groupTeacher = t => t && uuid(t.teacherId) && subjectId(t.subjectId) && (t.name === null || text(t.name)) &&
    typeof t.active === 'boolean' && typeof t.supervisor === 'boolean';
  const cleanGroup = g => {
    if (!g || !uuid(g.id) || !text(g.name) || !['active', 'archived', 'pending'].includes(g.status) || !time(g.createdAt)) return null;
    const hasList = Array.isArray(g.teachers);
    const idsKnown = Array.isArray(g.teacherIds);
    const rowIds = idsKnown ? g.teacherIds.filter(uuid) : [];
    const teachers = hasList ? g.teachers.filter(groupTeacher) : [];
    // An old answer that lists teacherIds is taken as it stands: a released creator (empty list)
    // stays teacherless instead of being resurrected from the legacy teacherId field, while a
    // listed teacher still becomes the one synthesized row.
    if (!teachers.length && !hasList && (rowIds.length || !idsKnown) && uuid(g.teacherId) && subjectId(g.subjectId))
      teachers.push({ teacherId: g.teacherId, subjectId: g.subjectId, name: null, active: true,
        supervisor: uuid(g.supervisorId) ? g.supervisorId === g.teacherId : true });
    const single = teachers.length === 1 ? teachers[0].subjectId : null;
    return {
      ...g, subjectId: subjectId(g.subjectId) ? g.subjectId : single,
      teacherId: uuid(g.teacherId) ? g.teacherId : teachers[0]?.teacherId ?? null,
      teacherIds: rowIds.length ? rowIds : teachers.map(t => t.teacherId), teachers,
      // The group list must not present an inferred legacy creator as a confirmed supervisor.
      listedSupervisorId: uuid(g.supervisorId) ? g.supervisorId : null,
      // With the new answer a missing supervisorId means "no supervisor"; the old answer keeps the creator.
      supervisorId: uuid(g.supervisorId) ? g.supervisorId : hasList || idsKnown && !rowIds.length ? null : uuid(g.teacherId) ? g.teacherId : null,
    };
  };
  const groups = list(raw.groups, 2000).map(cleanGroup).filter(Boolean);
  const students = list(raw.students, 5000).filter(s => s && uuid(s.id) && (s.cabinetId === null || cabinet(s.cabinetId)) && (s.name === null || text(s.name)) &&
    digits(s.telegramId) && typeof s.enabled === 'boolean' && typeof s.registered === 'boolean' && (s.groupId === null || uuid(s.groupId)));
  const tests = list(raw.tests, 2000).filter(t => t && uuid(t.id) && text(t.title) && subjectId(t.subjectId) && (t.teacherId === null || uuid(t.teacherId)) &&
    typeof t.status === 'string' && typeof t.archived === 'boolean' && Number.isSafeInteger(t.questionCount) && t.questionCount >= 0 && time(t.createdAt));
  const assignments = list(raw.assignments, 5000).filter(a => a && uuid(a.id) && (a.groupId === null || uuid(a.groupId)) && uuid(a.testId) &&
    time(a.opensAt) && time(a.closesAt) && typeof a.cancelled === 'boolean');
  const results = list(raw.results, 20000).filter(r => r && uuid(r.assignmentId) && uuid(r.studentId) &&
    typeof r.percentage === 'number' && r.percentage >= 0 && r.percentage <= 100 && time(r.completedAt));
  const live = list(raw.live, 20000).filter(r => r && uuid(r.assignmentId) && uuid(r.studentId));
  const history = list(raw.history, 300).filter(h => h && time(h.atMs) && h.atMs !== null && typeof h.action === 'string' && /^[A-Za-z]{1,40}$/.test(h.action) &&
    (h.actorId === null || uuid(h.actorId)) && (h.targetId === null || uuid(h.targetId)) &&
    (h.actorName === null || text(h.actorName)) && (h.targetName === null || text(h.targetName)));
  // null: the subject list is not installed yet (adding subjects is then unavailable).
  const subjects = raw.subjects == null ? null : list(raw.subjects, 200).filter(s => s && subjectId(s.id) && text(s.title) && s.title.length <= 40);
  // Sign-in times are optional numbers; anything else becomes unknown.
  const entry = p => ({ ...p, firstEntryAt: Number.isSafeInteger(p.firstEntryAt) && p.firstEntryAt > 0 ? p.firstEntryAt : null,
    lastEntryAt: Number.isSafeInteger(p.lastEntryAt) && p.lastEntryAt > 0 ? p.lastEntryAt : null });
  // null: platform-settings not installed. Each value is optional (null = the server's own default).
  const rs = raw.settings, settings = rs && typeof rs === 'object' ? { channelGate: typeof rs.channelGate === 'boolean' ? rs.channelGate : null,
    defaultTestMinutes: Number.isSafeInteger(rs.defaultTestMinutes) && rs.defaultTestMinutes >= 1 && rs.defaultTestMinutes <= 1440 ? rs.defaultTestMinutes : null,
    // The list students are held to (stored list; none means empty).
    requiredChannels: list(rs.requiredChannels, 10).filter(c => c && /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c.username) && text(c.title)).map(c => ({ username: c.username, title: c.title })) } : null;
  const rc = raw.channel, channel = rc && typeof rc === 'object' && typeof rc.workerEnabled === 'boolean' ? { workerEnabled: rc.workerEnabled } : null;
  return { serverNow: raw.serverNow, subjects, staffCommands: raw.staffCommands === true, supervisorCommand: raw.supervisorCommand === true,
    groupTeachers: raw.groupTeachers === true, groupCreate: raw.groupCreate === true, settings, channelsManage: raw.channelsManage === true, channel, entryTimes: raw.entryTimes === true, teachers: teachers.map(entry), groups, students: students.map(entry), tests, assignments, results, live, history };
}

// One model object for the page: lookups plus derived figures.
export function buildModel(snap) {
  const isEarlyClosed = a => Number.isSafeInteger(a?.closedEarlyAt) && a.closedEarlyAt > 0;
  const byId = rows => new Map(rows.map(r => [r.id, r]));
  const T = byId(snap.teachers), G = byId(snap.groups), S = byId(snap.students), X = byId(snap.tests), A = byId(snap.assignments);
  listed = new Map((snap.subjects ?? []).map(s => [s.id, s.title]));
  const ids = new Set([...(snap.subjects ?? []).map(s => s.id), ...snap.teachers.flatMap(t => t.subjects),
    ...snap.groups.flatMap(g => [...(g.teachers ?? []).map(t => t.subjectId), g.subjectId]),
    ...snap.tests.map(t => t.subjectId)].filter(Boolean));
  // Pilot fanlari doim bir xil rangda: fizika birinchi (ko'k), matematika ikkinchi; qolganlari alifbo bo'yicha.
  const order = id => ['physics', 'math', 'mathematics'].indexOf(id) >>> 0;
  const subjects = [...ids].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map((id, i, all) => ({ id, name: subjectName(id), hue: hueFor(i, all.slice(0, i).map((_, j) => hueFor(j))) }));
  const hue = id => subjects.find(s => s.id === id)?.hue ?? 220;
  const now = snap.serverNow;
  const isOpen = a => !a.cancelled && !isEarlyClosed(a) && a.opensAt !== null && a.closesAt !== null && a.opensAt < a.closesAt && a.closesAt > now;
  const activeGroups = snap.groups.filter(g => g.status === 'active');
  const studentsOf = gid => snap.students.filter(s => s.groupId === gid);
  const assignmentsOf = gid => snap.assignments.filter(a => a.groupId === gid);
  const resultsOfTest = tid => snap.results.filter(r => A.get(r.assignmentId)?.testId === tid);
  const resultsOfStudent = sid => snap.results.filter(r => r.studentId === sid);
  // Only groups the teacher still holds; a released group is without a teacher.
  const teacherGroups = tid => activeGroups.filter(g => g.teacherIds.includes(tid));
  const teacherTests = tid => snap.tests.filter(t => t.teacherId === tid && !t.archived);
  return { snap, T, G, S, X, A, subjects, hue, now, isOpen, isEarlyClosed, activeGroups, studentsOf, assignmentsOf, resultsOfTest, resultsOfStudent, teacherGroups, teacherTests };
}

export function distribution(percentages) {
  const b = [0, 0, 0, 0, 0];
  for (const p of percentages) b[bucketOf(p)]++;
  return b;
}
export function goodShare(percentages) {
  return percentages.length ? Math.round(percentages.filter(p => p >= GOOD).length / percentages.length * 100) : null;
}
export const average = percentages => percentages.length ? Math.round(percentages.reduce((a, b) => a + b, 0) / percentages.length) : null;

export function overview(m) {
  const students = m.snap.students.filter(s => s.enabled && s.registered);
  const inGroups = students.filter(s => s.groupId && m.G.get(s.groupId)?.status === 'active').length;
  const weekAgo = m.now - 7 * 864e5;
  return {
    freeStudents: students.length - inGroups, inGroups, allStudents: students.length,
    subjects: m.subjects.length,
    teachers: m.snap.teachers.filter(t => t.enabled).length,
    groups: m.activeGroups.length,
    openAssignments: m.snap.assignments.filter(a => m.isOpen(a) && (!a.groupId || m.G.get(a.groupId)?.status === 'active')).length,
    submittedWeek: m.snap.results.filter(r => r.completedAt !== null && r.completedAt >= weekAgo).length,
    groupsWithoutOpen: m.activeGroups.filter(g => !m.assignmentsOf(g.id).some(m.isOpen)).length,
    pendingGroups: m.snap.groups.filter(g => g.status === 'pending').length,
    // Everything waiting in "So'rovlar": groups to approve and account deletion requests.
    requests: m.snap.groups.filter(g => g.status === 'pending').length + m.snap.teachers.filter(t => t.deletionRequested).length,
  };
}

// Search, filter, sort and page one list. `q` is matched case-insensitively against the given fields.
export function page(rows, { q = '', fields = [], keep = () => true, sort = null, pageIndex = 0 } = {}) {
  const needle = q.trim().toLowerCase().replace(/^@/, '');
  let hits = rows.filter(r => keep(r) && (!needle || fields.some(f => String(f(r) ?? '').toLowerCase().includes(needle))));
  if (sort) hits = [...hits].sort(sort);
  const pages = Math.max(1, Math.ceil(hits.length / PER_PAGE)), index = Math.min(Math.max(0, pageIndex), pages - 1);
  return { total: hits.length, pages, index, rows: hits.slice(index * PER_PAGE, index * PER_PAGE + PER_PAGE) };
}
