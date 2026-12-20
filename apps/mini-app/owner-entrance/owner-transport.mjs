// Reads and commands for the Owner cabinet, each bound to one signed-in session. The token is fetched inside each
// request and is only ever sent to the Owner origin; nothing is stored.
const limit = 64 * 1024;
// The whole-cabinet snapshot is larger than one screen's reply; it still has a fixed ceiling.
const snapshotLimit = 4 * 1024 * 1024;
// A test image: PNG only, with the server's own upload ceiling.
const imageLimit = 8 * 1024 * 1024;
const fail = (message = 'Kabinetdan ma’lumot olib bo‘lmadi.', info = {}) => Object.assign(new Error(message), info);
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const validGroupRevision = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(value) && Number.isSafeInteger(Number(value));
const commandNames = new Set(['findStudent', 'assignTeacher', 'addSubject', 'assignTest', 'addMember', 'removeMember', 'moveMember', 'deleteGroup', 'deleteTest', 'approveGroup', 'setStudentAccess', 'releaseTeacher', 'removeTeacher', 'changeTeacherSubject', 'setGroupSupervisor', 'setGroupJoinOpen', 'clearGroupSupervisor', 'attachGroupTeacher', 'detachGroupTeacher', 'createGroup', 'setPlatformSetting', 'checkRequiredChannel', 'addRequiredChannel', 'removeRequiredChannel', 'listFeedback', 'reviewFeedback']);

export function createOwnerTransport({ origin, expected, identity, getCurrentClerkToken, fetch: send, signal, onDenied }) {
  if (typeof getCurrentClerkToken !== 'function' || !expected?.generation || !expected.userId ||
      new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin || location.origin !== origin) throw fail();
  async function request(tail, { method, body, key, max = limit, image = false }) {
    const bound = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const check = () => {
      bound.throwIfAborted();
      const current = identity.current();
      if (!current || current.userId !== expected.userId || current.generation !== expected.generation) throw fail();
    };
    check();
    const token = await getCurrentClerkToken({ expected, signal: bound });
    check();
    if (typeof token !== 'string' || !token.length || token.length > 8185 || /[^\x21-\x7e]/u.test(token)) throw fail();
    const endpoint = origin + '/api/v1/owner/pilot/' + tail;
    const headers = { Authorization: 'Bearer ' + token, Accept: image ? 'image/png' : 'application/json' };
    if (method === 'POST') { headers['Content-Type'] = 'application/json'; headers['Idempotency-Key'] = key; }
    let response;
    try {
      response = await send(endpoint, { method, signal: bound, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) });
    } catch { throw fail('Server javobi olinmadi. Ulanishni tekshirib, qayta urinib ko‘ring.', { uncertain: true }); }
    check();
    if (response.redirected || response.url !== endpoint || !/(^|,)\s*no-store\s*(,|$)/i.test(response.headers.get('cache-control') ?? '')) throw fail();
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => {});
      onDenied(response.status);
      throw fail('Bu kabinetga kirish uchun ruxsat kerak.', { status: response.status });
    }
    if (Number(response.headers.get('content-length')) > max) throw fail();
    if (image) {
      if (!response.ok || response.headers.get('content-type') !== 'image/png') throw fail(undefined, { status: response.status });
      const blob = await response.blob();
      check();
      if (blob.size > max) throw fail();
      return new Blob([blob], { type: 'image/png' });
    }
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) throw fail(undefined, { status: response.status });
    const text = await response.text();
    check();
    if (text.length > max) throw fail();
    let packet; try { packet = JSON.parse(text); } catch { throw fail(); }
    if (!response.ok) throw fail(undefined, { status: response.status, code: typeof packet?.error?.code === 'string' ? packet.error.code : undefined });
    if (!packet || typeof packet !== 'object' || !Object.hasOwn(packet, 'data')) throw fail();
    return packet.data;
  }
  const command = (name, body, key) => {
    if (!commandNames.has(name) || typeof key !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(key)) throw fail();
    return request('commands/' + name, { method: 'POST', body, key });
  };
  const groupId = value => {
    if (!uuid(value) || value !== value.toLowerCase()) throw fail();
    return value;
  };
  return {
    dashboard: () => request('dashboard', { method: 'GET' }),
    snapshot: () => request('snapshot', { method: 'GET', max: snapshotLimit }),
    telegram: personId => request('telegram?personId=' + groupId(personId), { method: 'GET' }),
    questions: testId => request('questions?testId=' + groupId(testId), { method: 'GET', max: snapshotLimit }),
    image: mediaId => request('media/' + groupId(mediaId), { method: 'GET', max: imageLimit, image: true }),
    groups: (after = null) => request(after === null ? 'groups' : 'groups?after=' + groupId(after), { method: 'GET' }),
    group: (id, snapshot = null) => {
      const tail = 'groups?groupId=' + groupId(id);
      if (snapshot !== null && !validGroupRevision(snapshot.revision)) throw fail();
      const query = snapshot === null ? tail : tail + '&revision=' + snapshot.revision + '&after=' + groupId(snapshot.after);
      return request(query, { method: 'GET' });
    },
    async listFeedback(after=null){
      const data=await request('commands/listFeedback',{method:'POST',body:{after:after===null?null:groupId(after)},key:crypto.randomUUID(),max:128*1024});
      if(!Array.isArray(data?.items)||data.items.length>25||!(data.nextAfter===null||uuid(data.nextAfter))||data.nextAfter===after&&after!==null)throw fail();
      if(data.items.some(row=>!row||!uuid(row.id)||!uuid(row.personId)||!['student','teacher'].includes(row.role)||!['problem','suggestion','other'].includes(row.category)||typeof row.message!=='string'||Array.from(row.message).length>1000||!Number.isSafeInteger(row.createdAt)||row.createdAt<=0||!(row.reviewedAt===null||Number.isSafeInteger(row.reviewedAt)&&row.reviewedAt>=row.createdAt)||!(row.name===null||typeof row.name==='string')||!(row.cabinetId===null||typeof row.cabinetId==='string')))throw fail();
      if(new Set(data.items.map(row=>row.id)).size!==data.items.length||data.nextAfter!==null&&data.nextAfter!==data.items.at(-1)?.id)throw fail();return data;
    },
    async reviewFeedback(id,key){const data=await command('reviewFeedback',{id:groupId(id)},key);if(data?.id!==id||!Number.isSafeInteger(data.reviewedAt)||data.reviewedAt<=0)throw fail();return data;},
    findStudent: cabinetId => command('findStudent', { univeracademy_id: cabinetId }, crypto.randomUUID()),
    assignTeacher: (cabinetId, key, subjectId = 'physics') => command('assignTeacher', { univeracademy_id: cabinetId, subjectId }, key),
    // The earlier, unwired Mathematics-only panel keeps its own call unchanged.
    addSubject: (subject, key) => {
      if (subject?.subjectId !== 'math' || subject?.title !== 'Matematika' ||
          !uuid(key) || key !== key.toLowerCase()) throw fail();
      return command('addSubject', {subjectId:'math',title:'Matematika'}, key);
    },
    createSubject: (title, key) => command('addSubject', { title }, key),
    setStudentAccess: (studentId, enabled, key) => command('setStudentAccess', { studentId: groupId(studentId), enabled: enabled === true }, key),
    releaseTeacher: (id, key) => command('releaseTeacher', { groupId: groupId(id) }, key),
    createGroup: (name, key) => {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw fail();
      return command('createGroup', { name: name.trim() }, key);
    },
    attachGroupTeacher: (id, teacherId, key) => command('attachGroupTeacher', { groupId: groupId(id), teacherId: groupId(teacherId) }, key),
    detachGroupTeacher: (id, teacherId, key) => command('detachGroupTeacher', { groupId: groupId(id), teacherId: groupId(teacherId) }, key),
    clearGroupSupervisor: (id, key) => command('clearGroupSupervisor', { groupId: groupId(id) }, key),
    removeTeacher: (teacherId, key) => command('removeTeacher', { teacherId: groupId(teacherId) }, key),
    changeTeacherSubject: (teacherId, subjectId, key) => command('changeTeacherSubject', { teacherId: groupId(teacherId), subjectId }, key),
    setPlatformSetting: (name, value, key) => command('setPlatformSetting', { key: name, value }, key),
    checkRequiredChannel: username => command('checkRequiredChannel', { username }, crypto.randomUUID()),
    addRequiredChannel: (username, key) => command('addRequiredChannel', { username }, key),
    removeRequiredChannel: (username, key) => command('removeRequiredChannel', { username }, key),
    setGroupSupervisor: (id, teacherId, key) => command('setGroupSupervisor', { groupId: groupId(id), teacherId: groupId(teacherId) }, key),
    async setGroupJoinOpen(id, open, key, description) {
      if(typeof open!=='boolean'||description!==undefined&&(typeof description!=='string'||description.length>500))throw new TypeError('Guruh sozlamasini tekshiring.');
      const value=await command('setGroupJoinOpen',{groupId:groupId(id),open,...(description===undefined?{}:{description})},key);
      if(value?.id!==id||value?.open!==open||description!==undefined&&value?.description!==description)throw new Error('Guruh sozlamasi tasdiqlanmadi. Qayta tekshiring.');
      return value;
    },
    addMember: (id, cabinetId, key) => command('addMember', { groupId: groupId(id), univeracademy_id: cabinetId }, key),
    removeMember: (id, cabinetId, key) => command('removeMember', { groupId: groupId(id), univeracademy_id: cabinetId }, key),
    moveMember: (id, to, cabinetId, key) => command('moveMember', { groupId: groupId(id), toGroupId: groupId(to), univeracademy_id: cabinetId }, key),
    assignTest: (id, testId, key) => command('assignTest', { groupId: groupId(id), testId: groupId(testId) }, key),
    deleteGroup: (id, key) => command('deleteGroup', { groupId: groupId(id) }, key),
    deleteTest: (testId, key) => command('deleteTest', { testId: groupId(testId) }, key),
    approveGroup: (id, key) => command('approveGroup', { groupId: groupId(id) }, key),
  };
}
