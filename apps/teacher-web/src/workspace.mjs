import { normalizeFileDuration } from '../../../packages/test-content/duration.mjs';
import { fallbackToOrdinary, mixedPublishInput, mixedReadInput, mixedStudentPreview } from './mixed-draft-access.mjs';

// A saved draft is read through the teacher-authorized route. Project only learner-visible fields.
export function savedMixedTeacherPreview(packet,expectedId){
  const draft=packet?.draft;
  if(packet?.format!=='mixed-v1'||packet.id!==expectedId||!Array.isArray(draft?.rows)||!draft.rows.length||
    !Array.isArray(draft.instructions_blocks))throw Error('Qoralamani ko‘rib bo‘lmadi.');
  const block=b=>{
    if(b?.type==='text')return {type:'text',markdown:b.markdown};
    if(b?.type==='formula')return {type:'formula',latex:b.latex,display:b.display};
    if(b?.type==='image')return {type:'image',asset_id:b.asset_id,alt:b.alt,...(typeof b.caption==='string'?{caption:b.caption}:{})};
    throw Error('Savol mazmunini ko‘rsatib bo‘lmadi.');
  };
  const blocks=v=>v.map(block);
  const questions=draft.rows.map(({record:q})=>{
    if(q.type==='matching')return {type:'matching',prompt_blocks:blocks(q.group.prompt_blocks),
      choices:q.group.choices.map(c=>({id:c.id,label:c.label,blocks:blocks(c.blocks)})),
      items:q.group.items.map(i=>({prompt_blocks:blocks(i.prompt_blocks)}))};
    if(Object.hasOwn(q,'type')||!Array.isArray(q.options)||q.options.length!==4)throw Error('Savol turi qo‘llanmaydi.');
    return {prompt_blocks:blocks(q.prompt_blocks),options:q.options.map(c=>({blocks:blocks(c.blocks)}))};
  });
  return {title:draft.title,instructions_blocks:blocks(draft.instructions_blocks),questions};
}

export function queueMatchingUploadPilot(form,options,onError,load=()=>import('./matching-upload-pilot.mjs')){
  if(!form||Object.getOwnPropertyDescriptor(options,'matchingUploadEnabled')?.value!==true)return ()=>{};
  let closed=false, cleanup;
  void Promise.resolve().then(()=>closed?null:load()).then(module=>{
    if(!closed&&module)cleanup=module.mountMatchingUploadPilot(form,{request:options.request});
  }).catch(()=>{if(!closed)onError();});
  return ()=>{closed=true;cleanup?.();};
}

// Multi-subject groups: only the supervisor runs the roster and may delete a group it teaches alone.
// An older server sends no teachers list, so everything stays as before.
export function teacherGroupView(group, subjects = []) {
  if (!group.teachers) return { manage: true, deletable: true, roles: '' };
  const title = id => subjects.find(row => row.id === id)?.title
    ?? { physics: 'Fizika', math: 'Matematika', mathematics: 'Matematika' }[id] ?? id;
  const mine = group.mySubjectId ? 'Sizning faningiz: ' + title(group.mySubjectId) + (group.iAmSupervisor ? ' · Nazoratchi' : '') + '.' : '';
  const others = group.teachers.filter(t => t.subjectId !== group.mySubjectId)
    .map(t => (t.name ?? 'Ustoz') + ' (' + title(t.subjectId) + (t.supervisor ? ', nazoratchi' : '') + ')');
  const rest = others.length ? ' Boshqa ustozlar: ' + others.join(', ') + '.' : '';
  const note = group.iAmSupervisor ? '' : ' O‘quvchilarni guruh nazoratchisi qo‘shadi va chiqaradi.';
  const manage = group.iAmSupervisor === true;
  return { manage, deletable: manage && group.teachers.length <= 1, roles: (mine + rest + note).trim() };
}

function groupVisibilityLabel(group) {
  return group.status === 'active' && typeof group.selfJoinOpen === 'boolean'
    ? group.selfJoinOpen ? '\u{1F310} Ochiq' : '\u{1F512} Yopiq' : '';
}

export function groupStatusLabel(status) {
  if (status === 'active') return 'Faol guruh';
  if (status === 'archived') return 'Arxivlangan guruh';
  return 'Guruh faol emas';
}

function mountStudentPicker(el, readAvailableStudents, addMembers, sendInvites) {
  const list = el('available-list'), add = el('available-add'), send = el('available-send'), all = el('available-all');
  const chosen = () => [...list.selectedOptions].map(option => ({id:option.value, name:option.dataset.name}));
  const rowBox=el('available-rows');
  const sync = () => {add.disabled=send.disabled=!list.selectedOptions.length;for(const checkbox of rowBox.querySelectorAll('input'))checkbox.checked=Array.from(list.options).some(opt=>opt.value===checkbox.value&&opt.selected);};
  const previous = el('available-previous'), next = el('available-next'), retry = el('available-retry');
  const status = el('available-status');
  let group = null, pages = [null], nextCursor = null, controller, fetching = false;

  function clear() {
    controller?.abort();
    fetching = false;
    el('available-form').removeAttribute('aria-busy');
    nextCursor = null;
    list.replaceChildren();rowBox.replaceChildren();
    el('available-label').hidden = el('available-hint').hidden = add.hidden = send.hidden = all.hidden = true;
    add.disabled = send.disabled = true;
    previous.hidden = next.hidden = retry.hidden = true;
    status.textContent = '';
  }
  async function readPage() {
    clear();
    if (!group) return;
    const signal = (controller = new AbortController()).signal;
    const after = pages.at(-1);
    fetching = true;
    status.textContent = 'O‘quvchilar yuklanmoqda…';
    el('available-form').setAttribute('aria-busy', 'true');
    try {
      const data = await readAvailableStudents(group, after, signal);
      if (signal.aborted) return;
      if (!Array.isArray(data?.students) || data.students.some(row =>
        typeof row?.name !== 'string' || typeof row.univeracademy_id !== 'string' || !/^[0-9]{10}$/.test(row.univeracademy_id)) ||
        data.nextCursor !== null && (typeof data.nextCursor !== 'string' || !/^[0-9]{10}$/.test(data.nextCursor) || data.nextCursor <= (after ?? ''))) {
        throw Error('O‘quvchilar ro‘yxatini o‘qib bo‘lmadi.');
      }
      const options = data.students.map(row => {
        const option = new Option(row.name + ' · ' + row.univeracademy_id, row.univeracademy_id);
        option.dataset.name = row.name;
        return option;
      });
      list.replaceChildren(...options);
      list.selectedIndex = -1;
      rowBox.replaceChildren(...options.map(option=>{const row=document.createElement('label');row.className='available-row';const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=option.value;checkbox.onchange=()=>{option.selected=checkbox.checked;sync();};const name=document.createElement('strong');name.textContent=option.dataset.name;const id=document.createElement('span');id.textContent=option.value;row.append(checkbox,name,id);return row;}));
      el('available-label').hidden = el('available-hint').hidden = true; add.hidden = send.hidden = all.hidden = !options.length;
      nextCursor = data.nextCursor;
      next.hidden = nextCursor === null;
      status.textContent = options.length ? 'Bu sahifada ' + options.length + ' ta o‘quvchi.' :
        after ? 'Bu sahifada o‘quvchi qolmagan.' : 'Hozircha guruhga kirmagan o‘quvchi yo‘q.';
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = error.message || 'O‘quvchilar ro‘yxatini yuklab bo‘lmadi.';
      retry.hidden = false;
    } finally {
      if (!signal.aborted) {
        fetching = false;
        previous.hidden = pages.length === 1;
        el('available-form').removeAttribute('aria-busy');
      }
    }
  }
  function show(groupId, refresh = false) {
    if (groupId === group && !refresh) return;
    group = groupId;
    pages = [null];
    el('available-students').hidden = !group;
    void readPage();
  }
  previous.onclick = () => { if (pages.length > 1) { pages.pop(); void readPage(); } };
  next.onclick = () => { if (nextCursor) { pages.push(nextCursor); void readPage(); } };
  retry.onclick = readPage;
  list.onchange = sync;
  all.onclick = () => { for (const option of list.options) option.selected = true; sync(); };
  el('available-form').onsubmit = event => {
    event.preventDefault();
    const rows = chosen();
    if (!group || !rows.length) return;
    void (event.submitter?.value === 'send' ? sendInvites : addMembers)(group, rows);
  };
  return { show, refresh(afterMutation = false) {
    if (group && (afterMutation || !fetching || pages.length > 1)) show(group, true);
  } };
}

function mountStudentPreview(el, render) {
  const dialog = el('student-dialog'), close = el('close-preview'), body = el('preview-content');
  let version = 0, opener, controller;
  let background = [];
  function dismiss(restore = true) {
    version++; controller?.abort();
    if (!dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else {
      dialog.removeAttribute('open');
      for (const sibling of background) sibling.removeAttribute('inert');
      background = [];
    }
    body.replaceChildren();
    if (restore && opener?.isConnected) opener.focus();
    opener = null;
  }
  close.onclick = () => dismiss();
  dialog.oncancel = event => { event.preventDefault(); dismiss(); };
  dialog.onclick = event => { if (event.target === dialog) dismiss(); };
  dialog.onkeydown = event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
    if (event.key !== 'Tab') return;
    const controls=[...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]')].filter(n=>!n.closest('[hidden]')&&(n.type!=='radio'||n.checked||!Array.from(body.querySelectorAll('input[type=radio]:checked')).some(r=>r.name===n.name)));
    const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  };
  async function open(trigger, read) {
    const current = ++version;
    controller?.abort(); controller = new AbortController();
    opener = trigger;
    el('preview-heading').textContent = 'O‘quvchi ko‘rinishi';
    body.textContent = 'Test yuklanmoqda…';
    body.setAttribute('aria-busy', 'true');
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else {
        dialog.classList.add('preview-fallback');
        background = [...dialog.parentElement.children].filter(node => node !== dialog && !node.hasAttribute('inert'));
        for (const sibling of background) sibling.setAttribute('inert', '');
        dialog.setAttribute('open', '');
      }
    }
    close.focus();
    try {
      const draft = await read();
      if (current !== version) return;
      el('preview-heading').textContent = 'O‘quvchi ko‘rinishi · ' + draft.title;
      render(body, draft, controller.signal);
    } catch (error) {
      if (current === version) body.textContent = error.message || 'Testni ochib bo‘lmadi.';
    } finally {
      if (current === version) body.removeAttribute('aria-busy');
    }
  }
  return {open, dismiss};
}

// Same shape the student sees: 6.0 / 7.0 (85.71%) -> 6 / 7 (86%).
const scoreText = result => Number(result.earned) + ' / ' + Number(result.maximum);
const percentText = result => Math.round(Number(result.percentage)) + '%';
const tabs = ['new', 'drafts', 'published'];
const matchingFormat='mixed-v1';
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function confirmedMatchingAssignment(value,input){
  return value&&typeof value==='object'&&Object.keys(value).length===9&&
    value.format===matchingFormat&&typeof value.id==='string'&&value.id.length===36&&idPattern.test(value.id)&&
    typeof value.title==='string'&&value.title.length>0&&value.testId===input.testId&&value.groupId===input.groupId&&
    value.publicationRevision===input.expectedRevision&&Number.isSafeInteger(value.opensAt)&&Number.isSafeInteger(value.closesAt)&&
    value.opensAt<value.closesAt&&value.timezone==='Asia/Tashkent'&&(input.startsAt===undefined||value.opensAt===input.startsAt)&&
    (input.endsAt===undefined||value.closesAt===input.endsAt);
}
const tashkent = new Intl.DateTimeFormat('uz-UZ', {
  timeZone: 'Asia/Tashkent', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
function scheduledStart(value) {
  const start = tashkentTime(value);
  return start === null || start <= Date.now() ? null : start;
}
// A datetime-local value read as Tashkent time (UTC+5, no daylight saving); null when it is not a real minute.
function tashkentTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const at = Date.parse(value + ':00+05:00');
  if (!Number.isFinite(at)) return null;
  return new Date(at + 5 * 3600000).toISOString().slice(0, 16) === value ? at : null;
}

// Mounted by both the standalone local rehearsal and the authenticated staff entrance.
// Sessions, authorization, media transport and invitation destinations belong to each host.
export function mountTeacherWorkspace(root, options) {
  const {
  readDashboard, readAvailableStudents, request, upload, renderBlocks, mountTeacherEditor, showStudentView,
  mountVisualFormula, inviteLink, sentMessage, hashNavigation = false, drafts = null, signOut = null,
  }=options;
  const unifiedEditor=Object.getOwnPropertyDescriptor(options,'unifiedEditorAuthoringEnabled')?.value===true;
  const matchingAssignment=()=>Object.getOwnPropertyDescriptor(options,'matchingAssignmentEnabled')?.value===true&&
    dashboard?.matchingAssignmentEnabled===true;
  const controls = new Map([...root.querySelectorAll('[id]')].map(item => [item.id, item]));
  const el = id => controls.get(id);
  const stopMatching=queueMatchingUploadPilot(el('test-form'),options,()=>notice('', 'Moslashtirish sinov oynasini ochib bo‘lmadi.'));
  const maxBytes = 512 * 1024;
  let disposed = false;
  let dashboard;
  let preview;
  let previewKind = null;
  let fileVersion = 0;
  let editingId = null, savedSelection = 0, draftEditorVisible = true;
  let activeTab = 'new', assignmentContext = '';
  const selectedTests = {drafts:'', published:''};
  const modal = mountStudentPreview(el, (box, draft, signal) => showStudentView(box, draft, renderBlocks, signal));
  let readVersion = 0;
  let writing = false, refreshing, editor, matchingPane;
  const retries = new Map();
  const invites = new Map();
  const picker = mountStudentPicker(el, readAvailableStudents,
    (groupId, rows) => bulk(groupId, rows, 'addMember', ' guruhga qo‘shildi.'),
    (groupId, rows) => bulk(groupId, rows, 'sendInvite', 'ga taklif yuborish navbatga qo‘yildi.'));
  // Only on a phone the two long lists fold (they start folded). On a computer they always stay open.
  const phone = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 860px)') : null;
  const folds = [el('members-card'), el('available-students')];
  const onPhone = () => Boolean(phone?.matches);
  for (const fold of folds) fold.open = true;
  const unfold = () => { if (!onPhone()) for (const fold of folds) fold.open = true; };
  phone?.addEventListener?.('change', unfold);
  for (const fold of folds) fold.querySelector('summary').addEventListener('click', event => { if (!onPhone()) event.preventDefault(); });
  let groupDetailOpen=false, resultDetailOpen=false, groupTab='students';
  let removing = '', deletionSent = false, deletingGroup = '', deletingTest = '', ownId = '';
  const subjectNames = {physics: 'Fizika', math: 'Matematika', mathematics: 'Matematika'};

  function node(tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    return item;
  }
  function selectRows(id, rows, selected, label) {
    const select = el(id);
    const previous = selected ?? select.value;
    select.replaceChildren(...rows.map(row => new Option(label(row), row.id)));
    if (rows.some(row => row.id === previous)) select.value = previous;
  }
  // Messages float in a corner and fade away by themselves; they never push the page.
  const toastTimers = {};
  function toast(id, text, milliseconds) {
    window.clearTimeout(toastTimers[id]);
    el(id).textContent = text;
    if (text) toastTimers[id] = window.setTimeout(() => { el(id).textContent = ''; }, milliseconds);
  }
  function notice(text = '', error = '') {
    if (disposed) return;
    toast('notice', text, 3000);
    toast('problem', error, 6000);if(el('group-create-dialog').open)el('group-create-error').textContent=error;
  }

  async function load(selection = {}) {
    const version = ++readVersion;
    const next = await readDashboard();
    if (disposed || version !== readVersion) return;
    dashboard = next;
    el('identity-name').textContent = next.name;
    if (next.subjects) {
      for (const id of ['test-subject']) {
        selectRows(id, next.subjects, undefined, subject => subject.title);
        el(id).disabled = !next.subjects.length;
        el(id + '-label').hidden = next.subjects.length <= 1;
      }
    }
    selectRows('member-group', next.groups, selection.group, group => [group.name,groupVisibilityLabel(group)].filter(Boolean).join(' - '));
    renderGroup();
    displayTab(selection.tab ?? activeTab, selection.test, selection.group);
    renderHome();
    renderProfile();
    if (currentPage === 'natijalar') renderResults();
  }
  function refresh() {
    if (writing || disposed) return;
    if (!refreshing) {
      const operation = load().then(() => {
        if (!disposed && !writing && refreshing === operation) el('problem').textContent = '';
      }, error => {
        if (refreshing === operation) notice('', error.message);
      }).finally(() => { if (refreshing === operation) refreshing = undefined; });
      refreshing = operation;
    }
    return refreshing;
  }
  async function command(action, input, success, complete, onFailure) {
    if (disposed || writing || !dashboard) return;
    writing = true;
    el('main').setAttribute('aria-busy', 'true');
    if (dashboard.subjects && action === 'importTest' && !(input?.format === matchingFormat && !unifiedEditor)) {
      const subjectId = el('test-subject').value;
      if (!subjectId) {
        el('main').removeAttribute('aria-busy'); writing = false;
        notice('', 'Ruxsat berilgan fanni tanlang.'); return;
      }
      input = { ...input, subjectId };
    }
    refreshing = undefined;
    readVersion++;
    const fingerprint = JSON.stringify([action, input]);
    const key = retries.get(fingerprint) ?? crypto.randomUUID();
    let data;
    try {
      data = await request('commands/' + action, input, key);
      if(action==='setGroupJoinOpen'&&(data?.id!==input.groupId||data?.open!==input.open||(input.description!==undefined&&data?.description!==input.description)))throw Object.assign(Error('Guruh sozlamasi tasdiqlanmadi. Qayta tekshiring.'),{uncertain:true});
      if(action==='publishMatching'&&(data?.format!==matchingFormat||data?.id!==input.testId||data?.status!=='published'||data?.revision!==input.expectedRevision+1||!Number.isInteger(data?.questionCount)||data.questionCount<1||data.questionCount>600))
        throw Object.assign(Error('Nashr tasdiqlanmadi. Shu amalni qayta tekshiring.'),{uncertain:true});
      if(action==='assignMatching'&&!confirmedMatchingAssignment(data,input)){
        throw Object.assign(Error('Tayinlash tasdiqlanmadi. Xuddi shu tanlov bilan qayta tekshiring.'),{uncertain:true});
      }
    } catch (error) {
      if (error.uncertain) retries.set(fingerprint, key);
      else retries.delete(fingerprint);
      notice('', error.message);
      writing = false;
      el('main').removeAttribute('aria-busy');
      onFailure?.(error);
      return;
    }
    if (disposed) return;
    retries.delete(fingerprint);
    try {
      const selection = complete?.(data) ?? {};
      // The confirmation appears with the refreshed lists, not over the stale ones.
      await load(selection);
      notice(typeof success === 'function' ? success(data) : success);
    } catch (error) {
      notice(typeof success === 'function' ? success(data) : success, error.message);
    } finally {
      writing = false;
      el('main').removeAttribute('aria-busy');
    }
    return data;
  }

  function setGroupTab(tab) {
    groupTab=tab; el('group-students-panel').hidden=tab!=='students'; el('group-tests-panel').hidden=tab!=='tests';
    for(const name of ['students','tests'])el('group-'+name+'-tab').setAttribute('aria-selected',String(name===tab));
  }
  function selectGroup(id, open=true) {
    el('member-group').value=id; groupDetailOpen=open; setGroupTab('students'); renderGroup();
    if(open)(root.ownerDocument??root).documentElement.scrollTop=0;
  }
  function renderGroup(focusMember = '') {
    if (currentPage !== 'guruhlar') { picker.show(null); return; }
    const group = dashboard.groups.find(row => row.id === el('member-group').value);
    const { manage, deletable: soleSupervisor, roles } = group ? teacherGroupView(group, dashboard.subjects) : {};
    el('group-list').replaceChildren(...dashboard.groups.map(item=>{const li=node('li','');const btn=node('button','');btn.type='button';btn.className='list-choice';btn.append(node('strong',item.name),node('span',(item.members??[]).length+' ta o‘quvchi '+groupVisibilityLabel(item)));btn.setAttribute('aria-pressed',String(item.id===group?.id&&groupDetailOpen));btn.onclick=()=>selectGroup(item.id);li.append(btn);return li;}));
    if(!dashboard.groups.length)el('group-list').append(node('li','Hali guruh yaratilmagan.'));
    if(!group)groupDetailOpen=false;
    el('guruhlar').classList.toggle('detail-open',groupDetailOpen);
    const directory=el('available-students');
    const target=groupDetailOpen?el('members-card').parentElement:el('available-overview');
    if(directory.parentElement!==target)target.append(directory);
    el('group-detail-title').textContent=group?.name??'';
    const groupAssignments=dashboard.assignments.filter(row=>row.groupId===group?.id);
    el('group-test-list').replaceChildren(...groupAssignments.map(item=>{const li=node('li',item.title??dashboard.tests.find(t=>t.id===item.testId)?.title??'Test');const ended=item.closedEarlyAt||item.closesAt<=Date.now();li.append(node('span',ended?'Yakunlangan':item.opensAt>Date.now()?'Rejalashtirilgan':'Faol'));return li;}));
    el('group-tests-empty').hidden=Boolean(groupAssignments.length);
    el('group-assign-link').hidden=group?.status!=='active';
    el('group-delete-confirm').hidden=true;
    picker.show(group?.status === 'active' && manage ? group.id : null);
    el('group-content').hidden = !group;
    el('group-empty').hidden = Boolean(group);
    el('members-card').hidden = !group;
    if (!group) return;
    const active = group.status === 'active';
    el('group-status').textContent = [groupStatusLabel(group.status),groupVisibilityLabel(group)].filter(Boolean).join(' - ');
    el('group-status').dataset.state = group.status;
    el('group-roles').hidden = !roles;
    el('group-roles').textContent = roles;
    let openControl=el('group-content').querySelector('[data-open-group-control]');
    if(!openControl){
      openControl=document.createElement('div'); openControl.dataset.openGroupControl='';
      openControl.className='actions'; el('group-roles').after(openControl);
    }
    openControl.replaceChildren();
    // Older server responses omit the setting. Only the current supervisor sees a control.
    openControl.hidden=!(active&&group.iAmSupervisor===true&&typeof group.selfJoinOpen==='boolean');
    if(!openControl.hidden){
      const open=group.selfJoinOpen===true;
      const text=node('p',open?'Ommaviy kirish: ochiq':'Ommaviy kirish: yopiq');
      text.className='hint';
      const toggle=node('button',open?'Ommaviy kirishni yopish':'Ommaviy kirishni ochish');
      toggle.type='button';
      const description=typeof group.selfJoinDescription==='string'?document.createElement('textarea'):null;
      const input=(value)=>({groupId:group.id,open:value,...(description?{description:description.value.trim()}: {})});
      toggle.onclick=()=>void command('setGroupJoinOpen',input(!open),open?'Ommaviy kirish yopildi.':'Ommaviy kirish ochildi.');
      openControl.append(text,toggle);
      if(description){
        description.maxLength=500;description.rows=3;description.value=group.selfJoinDescription;
        description.setAttribute('aria-label','Guruh kimlar uchun?');
        description.placeholder='Guruh kimlar uchun? (500 belgigacha)';
        const label=node('label','Guruh kimlar uchun?');label.append(description);
        const save=node('button','Tavsifni saqlash');save.type='button';
        save.onclick=()=>void command('setGroupJoinOpen',input(open),'Guruh tavsifi saqlandi.');
        openControl.append(label,save);
      }
    }
    const deletable = active && soleSupervisor;
    el('member-form').hidden = !active || !manage;
    el('invite-section').hidden = !active || !manage;
    el('group-delete').hidden = !deletable || deletingGroup === group.id;
    el('group-delete-confirm').hidden = !deletable || deletingGroup !== group.id;
    el('group-delete-text').textContent = dashboard.results.some(row => row.groupId === group.id)
      ? 'Bu guruhda test topshirilgan. Guruh ro‘yxatdan yo‘qoladi, lekin natijalar “Natijalar” bo‘limida saqlanadi. O‘quvchilar guruhdan chiqariladi. Davom etasizmi?'
      : 'Guruh butunlay o‘chiriladi, o‘quvchilar guruhdan chiqariladi. Davom etasizmi?';
    let focusTarget;
    const rows = group.members.map(member => {
      const li = node('li', member.name);
      const key = group.id + '/' + member.univeracademy_id;
      const tools = document.createElement('span');
      tools.className = 'member-tools';
      tools.append(node('span', member.univeracademy_id));
      if (!manage) { li.append(tools); return li; }
      const ask = node('button', 'Chiqarish');
      ask.type = 'button';
      ask.className = 'member-remove';
      ask.setAttribute('aria-label', member.name + ' ni guruhdan chiqarish');
      ask.onclick = () => { removing = key; renderGroup(key); };
      if (removing === key) {
        const yes = node('button', 'Ha, chiqarish'), no = node('button', 'Bekor');
        yes.type = no.type = 'button';
        yes.className = 'member-remove danger';
        yes.onclick = () => void removeStudent(group.id, member.univeracademy_id);
        no.onclick = () => { removing = ''; renderGroup(key); };
        tools.append(yes, no);
        if (focusMember === key) focusTarget = no;
      } else {
        tools.append(ask);
        if (focusMember === key) focusTarget = ask;
      }
      li.append(tools);
      return li;
    });
    el('members').replaceChildren(...rows);
    focusTarget?.focus();
    el('members-count').textContent = String(group.members.length);
    if (active && !rows.length) el('members').append(node('li', 'Guruhga hozircha o‘quvchi qo‘shilmagan.'));
    const invite = invites.get(group.id);
    el('invite-detail').hidden = !active || !invite;
    if (!active || !invite) return;
    el('invite-url').value = invite.telegramUrl;
    el('open-invite').href = invite.openUrl;
    el('open-invite').textContent = invite.label;
    el('invite-note').textContent = invite.note;
  }
  function displayTab(tab, preferredTest, preferredGroup) {
    if (activeTab !== tab) { savedSelection++; modal.dismiss(false); }
    activeTab = tab;
    for (const name of tabs) {
      const selected = name === tab;
      el('tab-' + name).setAttribute('aria-selected', String(selected));
      el('tab-' + name).tabIndex = selected ? 0 : -1;
      el('tests-' + name).hidden = !selected;
    }
    if (tab === 'new') return;
    const libraryTab = tab;
    const pane = el('tests-' + libraryTab);
    if (el('test-library').parentNode !== pane) pane.prepend(el('test-library'));
    if (!dashboard) return;
    const status = libraryTab === 'drafts' ? 'draft' : 'published';
    selectRows('saved-test', dashboard.tests.filter(test => test.status === status),
      preferredTest ?? selectedTests[libraryTab], test => test.title);
    renderTest(preferredGroup);
  }
  for (const [index, name] of tabs.entries()) {
    const tab = el('tab-' + name);
    tab.onclick = () => { displayTab(name); notice(); };
    tab.onkeydown = event => {
      const next = {Home:0, End:tabs.length - 1, ArrowRight:(index + 1) % tabs.length,
        ArrowLeft:(index + tabs.length - 1) % tabs.length}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      el('tab-' + tabs[next]).click(); el('tab-' + tabs[next]).focus();
    };
  }
  function resetSchedule() {
    el('assign-form').querySelectorAll('[name=start-mode]').forEach(control => { control.checked = false; });
    el('assignment-start').value = '';
    el('assignment-end').value = '';
    setScheduleMode(false);
  }
  function setScheduleMode(scheduled) {
    el('assignment-start-label').hidden = !scheduled;
    el('assignment-start').disabled = !scheduled;
    el('assignment-start').required = scheduled;
  }
  function trackAssignment() {
    const context = el('saved-test').value + '/' + el('assignment-group').value;
    if (context !== assignmentContext) resetSchedule();
    assignmentContext = context;
  }
  function renderTest(preferredGroup) {
    const list=el('saved-test-list');
    list.replaceChildren(...Array.from(el('saved-test').options).map(option=>{const li=node('li','');const btn=node('button',option.textContent);btn.type='button';btn.className='list-choice';btn.setAttribute('aria-pressed',String(option.value===el('saved-test').value));btn.onclick=()=>{el('saved-test').value=option.value;savedSelection++;renderTest();};li.append(btn);return li;}));
    const test = dashboard.tests.find(row => row.id === el('saved-test').value);
    const published = activeTab === 'published';
    selectedTests[published ? 'published' : 'drafts'] = test?.id ?? '';
    el('tests-empty').textContent = published ? 'Hali nashr qilingan test yo‘q.' : 'Hali qoralama yo‘q.';
    el('test-content').hidden = !test;
    el('tests-empty').hidden = Boolean(test);
    el('draft-editor-slot').hidden = !test || test.id !== editingId || !draftEditorVisible;
    matchingPane?.setTarget(!published ? test?.id : undefined);
    if (!test) { deletingTest=''; el('test-delete-confirm').hidden=true; trackAssignment(); return; }
    const typed=test.format!==undefined;
    const canAssign=!typed||(test.format===matchingFormat&&matchingAssignment()&&
      Number.isSafeInteger(test.publicationRevision)&&test.publicationRevision>0);
    el('test-meta').dataset.state = published ? 'published' : 'draft';
    el('test-meta').textContent = [published ? 'Nashr qilingan' : 'Qoralama', ...(test.format===matchingFormat?['A–F']:[]), test.questionCount + ' ta savol',
      Math.round(test.duration_seconds / 60) + ' daqiqa'].join(' · ');
    el('publish-button').hidden = published;
    const assignedAny = dashboard.assignments.some(row => row.testId === test.id);
    el('test-delete').hidden = deletingTest === test.id;
    el('test-delete-confirm').hidden = deletingTest !== test.id;
    el('test-delete-text').textContent = assignedAny
      ? 'Bu testni o‘quvchilar ishlagan. Test arxivga olinadi: natijalar saqlanadi, lekin test ro‘yxatdan yo‘qoladi. Davom etasizmi?'
      : 'Test butunlay o‘chiriladi. Davom etasizmi?';
    el('edit-saved').hidden = published;
    el('view-saved').hidden = true;
    el('view-answers').hidden = false;
    el('view-saved').textContent = published ? 'O‘quvchi ko‘rinishi' : 'Saqlangan qoralamaning o‘quvchi ko‘rinishi';
    if (!published) { el('assign-form').hidden = true; el('assignment-info').textContent = ''; return; }
    const assigned = dashboard.assignments.filter(row => row.testId === test.id);
    const groups = dashboard.groups.filter(group => group.status === 'active' && (!test.subjectId || group.subjectId === test.subjectId));
    const assignedGroups = new Set(assigned.map(row => row.groupId));
    const available = groups.filter(group => !assignedGroups.has(group.id));
    const previousGroup = el('assignment-group').value;
    const selected = [preferredGroup, previousGroup, el('member-group').value].find(id => available.some(group => group.id === id));
    selectRows('assignment-group', available, selected, group => group.name);
    trackAssignment();
    el('assign-form').hidden = !canAssign || !available.length;
    const groupNames = new Map(groups.map(group => [group.id, group.name]));
    const names = assigned.flatMap(assignment => {
      const group = groupNames.get(assignment.groupId);
      if (!group) return [];
      const window = [assignment.opensAt, assignment.closesAt].filter(Number.isFinite).map(time => tashkent.format(time));
      return [group + (Number.isSafeInteger(assignment.closedEarlyAt)&&assignment.closedEarlyAt>0?' - Muddatidan oldin yakunlangan':'') + (window.length ? ' (' + window.join(' – ') + ', Toshkent vaqti)' : '')];
    });
    let message = names.length ? 'Tayinlangan guruhlar: ' + names.join(', ') : '';
    if (!groups.length) message = 'Testni tayinlash uchun shu fandan faol guruh yarating.';
    if(!canAssign&&!names.length)message='Bu turdagi testni tayinlash hozircha yoqilmagan.';
    el('assignment-info').textContent = message;
  }
  function renderHome() {
    // Home counts only working groups; archived groups' results stay on the Results page.
    const groups = dashboard.groups ?? [], tests = dashboard.tests ?? [], active = new Set(groups.map(group => group.id));
    const results = (dashboard.results ?? []).filter(result => active.has(result.groupId));
    const students = new Set(groups.flatMap(group => (group.members ?? []).map(member => member.univeracademy_id))).size;
    const drafts = tests.filter(test => test.status === 'draft').length;
    const published = tests.filter(test => test.status === 'published').length;
    el('home-greeting').textContent = dashboard.name ? 'Salom ' + dashboard.name : 'Bosh sahifa';
    el('home-hint').textContent = !groups.length ? 'Boshlash uchun avval guruh yarating.'
      : !published ? 'Guruh tayyor. Endi test yozing yoki yuklang va nashr qiling.'
      : 'Hammasi joyida. Yangi natijalar shu yerda ko‘rinadi.';
    el('home-stats').replaceChildren(...[[groups.length, 'Guruhlar','guruhlar'], [students, 'O‘quvchilar','guruhlar'], [drafts, 'Qoralama testlar','testlar','drafts'],
      [published, 'Nashr qilingan testlar','testlar','published'], [results.length, 'Topshirilgan testlar','natijalar'],
      [results.length ? Math.round(results.reduce((sum, result) => sum + Number(result.percentage), 0) / results.length) + '%' : '—', 'O‘rtacha natija','natijalar']].map(([value, label,page,tab],index) => {
      const card = document.createElement('button'); card.type='button';
      card.className = 'stat-card'+([2,4].includes(index)?' desktop-stat':'');
      card.onclick=()=>goTo(page,tab);
      card.append(node('strong', String(value)), node('span', label));
      return card;
    }));
    const latest = results.slice(0, 5);
    el('home-results-empty').hidden = Boolean(latest.length);
    el('home-results').replaceChildren(...latest.map(result => {
      const li = node('li', result.studentName + ' · ' + result.title);
      li.append(node('span', scoreText(result) + ' (' + percentText(result) + ')'));
      return li;
    }));
  }
  function renderProfile() {
    el('profile-name').textContent = dashboard.name || '—';
    const subjects = (dashboard.subjects ?? []).map(subject => subjectNames[subject.id] ?? subject.title);
    el('profile-subjects').textContent = subjects.length ? subjects.join(', ') : '—';
    const asked = dashboard.deletionRequested === true || deletionSent;
    ownId = /^[0-9]{10}$/.test(dashboard.univeracademy_id ?? '') ? dashboard.univeracademy_id : '';
    el('delete-status').textContent = asked ? 'So‘rov yuborilgan. Jarayonda.' : '';
    el('delete-request').hidden = asked;
  }
  // The name is checked by the server (same rule as students); the form only collects it.
  const nameForm = el('name-form');
  const showNameForm = open => { nameForm.hidden = !open; el('name-edit').hidden = open; };
  el('name-edit').onclick = () => { el('name-first').value = ''; el('name-last').value = ''; showNameForm(true); el('name-first').focus(); };
  el('name-cancel').onclick = () => { showNameForm(false); el('name-edit').focus(); };
  nameForm.onsubmit = event => {
    event.preventDefault();
    void command('updateName', { first_name: el('name-first').value, last_name: el('name-last').value }, 'Ism-familiya saqlandi.', () => showNameForm(false));
  };
  el('profile-account').hidden = typeof signOut !== 'function';
  if (typeof signOut === 'function') el('profile-signout').onclick = () => signOut();
  // A separate window; the request is sent only after the teacher types their own UniverAcademy ID.
  const deleteDialog = el('delete-dialog'), deleteId = el('delete-id');
  const closeDelete = () => { if (deleteDialog.open && typeof deleteDialog.close === 'function') deleteDialog.close(); deleteDialog.removeAttribute('open'); el('delete-request').focus(); };
  el('delete-request').onclick = () => {
    deleteId.value = ''; el('delete-yes').disabled = true; el('delete-own-id').textContent = ownId || '—';
    if (typeof deleteDialog.showModal === 'function') deleteDialog.showModal(); else deleteDialog.setAttribute('open', '');
    deleteId.focus();
  };
  deleteId.oninput = () => { el('delete-yes').disabled = !ownId || deleteId.value !== ownId; };
  el('delete-no').onclick = closeDelete;
  el('delete-form').onsubmit = event => {
    event.preventDefault();
    if (!ownId || deleteId.value !== ownId) return;
    closeDelete();
    void command('requestAccountDeletion', {}, 'So‘rov yuborildi.', () => { deletionSent = true; });
  };
  function renderResults() {
    // Archived groups are gone from the working lists but their finished results stay here.
    const resultGroups = [...dashboard.groups, ...(dashboard.archivedGroups ?? [])];
    selectRows('result-group', resultGroups, undefined, group => group.name + (group.status === 'archived' ? ' (arxiv)' : ''));
    const groupId = el('result-group').value;
    const results = dashboard.results.filter(result => result.groupId === groupId);
    el('result-cards').replaceChildren(...resultGroups.map(group=>{const rows=dashboard.results.filter(r=>r.groupId===group.id);const card=node('button','');card.type='button';card.className='result-card';card.append(node('strong',group.name+(group.status==='archived'?' (arxiv)':'')),node('span',rows.length?Math.round(rows.reduce((sum,r)=>sum+Number(r.percentage),0)/rows.length)+'%':'–'));card.onclick=()=>{el('result-group').value=group.id;resultDetailOpen=true;renderResults();(root.ownerDocument??root).documentElement.scrollTop=0;};return card;}));
    if(!resultGroups.length)el('result-cards').append(node('p','Hali guruh mavjud emas.'));
    if(!groupId)resultDetailOpen=false;
    el('natijalar').classList.toggle('detail-open',resultDetailOpen);
    el('result-title').textContent=resultGroups.find(g=>g.id===groupId)?.name??'Guruh natijalari';
    el('result-summary').textContent=results.length ? results.length+' ta topshirilgan test · O‘rtacha '+Math.round(results.reduce((sum,r)=>sum+Number(r.percentage),0)/results.length)+'%' : '';
    const percentages=results.map(row=>Number(row.percentage)).filter(Number.isFinite);
    const stat=(label,value)=>{const card=node('div','');card.className='result-stat';card.append(node('span',label),node('strong',value));return card;};
    el('result-statistics').replaceChildren(stat('Topshirilgan testlar',String(results.length)),stat('O‘rtacha natija',percentages.length?Math.round(percentages.reduce((sum,v)=>sum+v,0)/percentages.length)+'%':'—'),stat('Eng yuqori natija',percentages.length?Math.round(percentages.reduce((highest,v)=>Math.max(highest,v),0))+'%':'—'));
    el('result-group').disabled = !resultGroups.length;
    el('results-empty').hidden = Boolean(results.length);
    el('results-empty').textContent = groupId ? 'Bu guruhda hali topshirilgan test yo‘q.' : 'Natijalarni ko‘rish uchun avval guruh yarating.';
    el('results-wrap').hidden = !results.length;
    el('results-body').replaceChildren(...results.map(result => {
      const row = document.createElement('tr');
      const ended = {submitted:'Vaqtida topshirdi', expired:'Vaqti tugadi'}[result.ended] ?? '—';
      for (const value of [result.studentName, result.title, scoreText(result), percentText(result), ended]) {
        row.append(node('td', value));
      }
      return row;
    }));
  }
  const createDialog=el('group-create-dialog');
  const closeCreate=()=>{if(typeof createDialog.close==='function'&&createDialog.open)createDialog.close();createDialog.removeAttribute('open');};
  el('group-add').onclick=()=>{el('group-create-error').textContent='';if(typeof createDialog.showModal==='function')createDialog.showModal();else createDialog.setAttribute('open','');el('group-name').focus();};
  el('group-create-cancel').onclick=closeCreate;
  el('group-back').onclick=()=>{groupDetailOpen=false;setGroupTab('students');renderGroup();(root.ownerDocument??root).documentElement.scrollTop=0;};
  el('group-students-tab').onclick=()=>setGroupTab('students');el('group-tests-tab').onclick=()=>setGroupTab('tests');
  el('group-assign-link').onclick=()=>{const group=el('member-group').value;goTo('testlar','published');if(dashboard)renderTest(group);};
  el('result-back').onclick=()=>{resultDetailOpen=false;renderResults();};
  el('group-form').onsubmit = event => {
    event.preventDefault();
    const name = el('group-name').value.trim();
    if (!name) return notice('', 'Guruh nomini kiriting.');
    command('createGroup', { name }, 'Guruh yaratildi.', data => {
      el('group-name').value = ''; closeCreate(); groupDetailOpen=true;setGroupTab('students');
      return { group: data.id };
    });
  };
  el('member-form').onsubmit = event => {
    event.preventDefault();
    const id = el('student-number').value;
    if (!/^[0-9]{10}$/.test(id)) return notice('', 'UniverAcademy ID uchun aynan 10 ta raqam kiriting.');
    const groupId = el('member-group').value;
    if (event.submitter?.value === 'send') {
      command('sendInvite', { groupId, univeracademy_id: id }, sentMessage);
      return;
    }
    void addStudent(groupId, id);
  };
  async function addStudent(groupId, id) {
    if (disposed || writing || groupId !== el('member-group').value) return;
    await command('addMember', { groupId, univeracademy_id: id },
      data => 'O‘quvchi guruhga qo‘shildi.' + (data?.openTestsGranted > 0 ? ' Guruhdagi ' + data.openTestsGranted + ' ta ochiq test unga ham berildi.' : ''), () => {
      if (el('member-group').value === groupId) el('student-number').value = '';
    });
    if (!disposed && el('member-group').value === groupId) picker.refresh(true);
  }
  // Several students at once: one command each, then the lists reload once. A failure names the student and its reason.
  async function bulk(groupId, rows, action, done) {
    if (disposed || writing || !dashboard || groupId !== el('member-group').value) return;
    writing = true;
    el('main').setAttribute('aria-busy', 'true');
    const failed = [];
    try {
      for (const row of rows) {
        try { await request('commands/' + action, { groupId, univeracademy_id: row.id }, crypto.randomUUID()); }
        catch (error) { failed.push(row.name + ' — ' + (error.message || 'bajarilmadi')); }
        if (disposed) return;
      }
      try { await load({}); } catch { /* The lists are re-read on the next refresh. */ }
    } finally {
      writing = false;
      el('main').removeAttribute('aria-busy');
    }
    const ok = rows.length - failed.length;
    notice(ok ? ok + ' ta o‘quvchi' + done : '', failed.length ? failed.length + ' ta bajarilmadi: ' + failed.join('; ') : '');
    if (el('member-group').value === groupId) picker.refresh(true);
  }
  async function removeStudent(groupId, id) {
    if (disposed || writing || groupId !== el('member-group').value) return;
    await command('removeMember', { groupId, univeracademy_id: id }, 'O‘quvchi guruhdan chiqarildi.', () => { removing = ''; });
    if (!disposed) { removing = ''; renderGroup(); if (el('member-group').value === groupId) picker.refresh(true); }
  }
  el('group-delete').onclick = () => { deletingGroup = el('member-group').value; renderGroup(); el('group-delete-no').focus(); };
  el('group-delete-no').onclick = () => { deletingGroup = ''; renderGroup(); el('group-delete').focus(); };
  el('group-delete-yes').onclick = () => {
    const groupId = deletingGroup;
    deletingGroup = ''; el('group-delete-confirm').hidden=true; el('group-delete').hidden=false;
    if (!groupId) return;
    void command('deleteGroup', { groupId },
      data => data.outcome === 'archived' ? 'Guruh arxivga olindi, natijalar saqlandi.' : 'Guruh o‘chirildi.');
  };
  el('test-delete').onclick = () => { deletingTest = el('saved-test').value; renderTest(); el('test-delete-no').focus(); };
  el('test-delete-no').onclick = () => { deletingTest = ''; renderTest(); el('test-delete').focus(); };
  el('test-delete-yes').onclick = () => {
    const testId = deletingTest;
    deletingTest = ''; el('test-delete-confirm').hidden=true; el('test-delete').hidden=false;
    if (!testId) return;
    void command('deleteTest', { testId },
      data => data.outcome === 'archived' ? 'Test arxivga olindi, natijalar saqlandi.' : 'Test o‘chirildi.');
  };
  el('invite-button').onclick = () => {
    const groupId = el('member-group').value;
    command('createInvite', { groupId }, 'Guruh uchun yangi taklif havolasi yaratildi.', data => {
      invites.set(groupId, inviteLink(data));
    });
  };
  el('copy-invite').onclick = async () => {
    const field = el('invite-url');
    try {
      await navigator.clipboard.writeText(field.value);
      notice('Taklif havolasi nusxalandi.');
    } catch {
      field.focus();
      field.select();
      notice('Havola belgilandi. Uni qurilmangizning nusxalash buyrug‘i bilan nusxalang.');
    }
  };

  function validInputBlocks(blocks) {
    return Array.isArray(blocks) && blocks.length > 0 && blocks.every(block =>
      block?.type === 'text' && typeof block.markdown === 'string'
      || block?.type === 'formula' && typeof block.latex === 'string' && ['inline','block'].includes(block.display)
      || block?.type === 'image' && typeof block.asset_id === 'string' && typeof block.alt === 'string'
    );
  }
  function filePreview(value) {
    if (!value || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 160) {
      throw Error('Test nomini kiriting (title, 1–160 belgi).');
    }
    value = normalizeFileDuration(value);
    if (!Array.isArray(value.questions) || !value.questions.length || value.questions.length > 200) {
      throw Error('Testga 1 tadan 200 tagacha savol kiriting.');
    }
    if (value.duration_seconds !== undefined && (!Number.isInteger(value.duration_seconds) || value.duration_seconds < 1 || value.duration_seconds > 86400)) {
      throw Error('Test davomiyligini soatda kiriting. Masalan, duration_hours maydoniga 0.5 yoki 1.5 yozing. Eng ko‘p davomiylik 24 soat.');
    }
    for (const [i, question] of value.questions.entries()) {
      if (question?.prompt_blocks) {
        if (typeof question.id !== 'string' || !Number.isInteger(question.position) || !validInputBlocks(question.prompt_blocks)
          || !Array.isArray(question.options) || question.options.length !== 4
          || !question.options.every(option => typeof option?.id === 'string' && validInputBlocks(option.blocks))
          || !question.options.some(option => option.id === question.correct_option_id) || !Array.isArray(question.explanation_blocks)) {
          throw Error((i + 1) + '-savolda savol bloklari, to‘rtta variant va to‘g‘ri variant identifikatorini tekshiring.');
        }
        continue;
      }
      if (typeof question?.text !== 'string' || !question.text.trim()
        || !Array.isArray(question.options) || question.options.length !== 4
        || !question.options.every(option => typeof option === 'string' && option.trim())
        || !Number.isInteger(question.correctIndex) || question.correctIndex < 0 || question.correctIndex > 3) {
        throw Error((i + 1) + '-savolni tekshiring. Savol matni, 4 ta variant va 0 dan 3 gacha to‘g‘ri javob indeksi (correctIndex) kerak.');
      }
    }
    return value;
  }
  function drawPreview(display) {
    const box = el('preview');
    box.replaceChildren();
    const minutes = Math.round((display.durationSeconds ?? 0) / 60);
    box.append(node('p', `${display.title} · ${minutes} daqiqa · ${display.questionCount} ta savol · ${display.scoreSlots} ball katagi`));
    for (const warning of display.warnings ?? []) box.append(node('p', warning));
    box.hidden = false;
    el('save-draft').disabled = false;
  }
  function resetPreview() {
    preview = undefined;
    previewKind = null;
    el('preview').replaceChildren();
    el('preview').hidden = true;
    el('save-draft').disabled = true;
  }
  el('test-file').onchange = async () => {
    const version = ++fileVersion;
    resetPreview();
    notice();
    const file = el('test-file').files[0];
    el('test-file-name').textContent = file?.name ?? 'Fayl tanlanmagan';
    if (!file) return;
    try {
      if (file.size > maxBytes) throw Error('Fayl juda katta. Bitta yuklama uchun hajm chegarasi 512 KiB.');
      if (!/\.(txt|json)$/i.test(file.name)) throw Error('TXT yoki JSON faylni tanlang. Namunani shu sahifadan olishingiz mumkin.');
      let source;
      try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw Error('Faylni UTF-8 kodlashda saqlang va qayta tanlang.'); }
      const subjectId = el('test-subject')?.value || undefined;
      const test = await request('import-preview', { text: source, ...(subjectId ? { subjectId } : {}) });
      if (disposed || version !== fileVersion) return;
      previewKind = test.kind === 'mixed' ? 'mixed' : 'ordinary';
      preview = previewKind === 'mixed' ? test.draft : test.file;
      drawPreview(test.preview);
      notice('Fayl o‘qildi. ' + test.preview.questionCount + ' ta savolni tekshirishingiz mumkin.');
    } catch (error) { if (version === fileVersion) notice('', error.message); }
  };
  el('test-form').onsubmit = event => {
    event.preventDefault();
    if (!preview) return;
    const version = fileVersion;
    command('importTest', previewKind === 'mixed' ? { format: matchingFormat, draft: preview } : preview, 'Test qoralamasi saqlandi.', data => {
      if (fileVersion === version) {
        el('test-file').value = '';
        el('test-file-name').textContent = 'Fayl tanlanmagan';
        resetPreview();
      }
      return { tab:'drafts', test:data.id };
    });
  };
  el('publish-button').onclick = async () => {
    const testId = el('saved-test').value;
    if (matchingPane?.hasTarget(testId)) return notice('', 'Avval moslashtirish oynasini yoping.');
    if (!editor.readyToPublish(testId)) return notice('', 'Nashr qilishdan oldin qoralamadagi o‘zgarishlarni saqlang.');
    if(unifiedEditor&&matchingAssignment()){
      const epoch=savedSelection;
      let record;
      try{record=await request('commands/readDraft',{format:matchingFormat,testId},crypto.randomUUID());}
      catch(error){return notice('',error.message);}
      if(disposed||writing||activeTab!=='drafts'||savedSelection!==epoch||el('saved-test').value!==testId||!editor.readyToPublish(testId))return;
      if(record?.id!==testId||record.format!==matchingFormat||!Number.isSafeInteger(record.revision)||record.revision<0||!Array.isArray(record.draft?.rows))
        return notice('', 'Nashr qilinadigan qoralama tasdiqlanmadi.');
      if(record.draft.rows.some(row=>['matching','written'].includes(row?.record?.type))){
        if(!window.confirm('Barcha savollarni bitta imtihon sifatida nashr qilasizmi?'))return;
        return command('publishMatching',{format:matchingFormat,testId,expectedRevision:record.revision},'Test nashr qilindi.',
          ()=>{editor.published(testId);return {tab:'published',test:testId};});
      }
    }
    // Publishing freezes the questions, so it asks first, as the A–F path above does.
    if (!window.confirm('Testni nashr qilasizmi? Nashrdan keyin savollarni o‘zgartirib bo‘lmaydi.')) return;
    let failure;
    await command('publishTest', { testId }, 'Test nashr qilindi.', () => { editor.published(testId); return {tab:'published', test:testId}; }, error => { failure = error; });
    if (!fallbackToOrdinary(failure)) return;
    let packet;
    try { packet = await request('commands/readDraft', mixedReadInput(testId), crypto.randomUUID()); }
    catch (error) { notice('', error.message); return; }
    let input;
    try { input = mixedPublishInput(packet, testId); }
    catch (error) { notice('', error.message); return; }
    await command('publishMatching', input, 'Test nashr qilindi.', () => { editor.published(testId); return {tab:'published', test:testId}; });
  };
  el('assign-form').onsubmit = event => {
    event.preventDefault();
    const mode = el('assign-form').querySelector('[name=start-mode]:checked')?.value;
    if (!mode) return notice('', 'Testning boshlanish vaqtini tanlang.');
    if(writing||el('assign-form').hidden)return;
    const data = { testId: el('saved-test').value, groupId: el('assignment-group').value };
    const test=dashboard?.tests.find(row=>row.id===data.testId&&row.status==='published');
    if(!test||!dashboard.groups.some(row=>row.id===data.groupId&&row.status==='active'&&(!test.subjectId||row.subjectId===test.subjectId))||
      dashboard.assignments.some(row=>row.testId===data.testId&&row.groupId===data.groupId))return notice('', 'Tayinlash uchun mos guruhni tanlang.');
    if(test.format!==undefined&&(test.format!==matchingFormat||!matchingAssignment()||
      !Number.isSafeInteger(test.publicationRevision)||test.publicationRevision<1))return notice('', 'Bu turdagi testni tayinlash hozircha yoqilmagan.');
    if (mode === 'scheduled') {
      const start = scheduledStart(el('assignment-start').value);
      if (start === null) { el('assignment-start').focus(); return notice('', 'Toshkent vaqti bo‘yicha kelajakdagi sana va vaqtni kiriting.'); }
      data.startsAt = start;
    }
    if (el('assignment-end').value) {
      const end = tashkentTime(el('assignment-end').value), opens = data.startsAt ?? Date.now();
      if (end === null || end < opens + 10 * 60000) {
        el('assignment-end').focus();
        return notice('', 'Tugash vaqti boshlanishdan kamida 10 daqiqa keyin bo‘lishi kerak.');
      }
      data.endsAt = end;
    }
    const mixed=test.format===matchingFormat;
    command(mixed?'assignMatching':'assignTest',mixed?{...data,format:matchingFormat,expectedRevision:test.publicationRevision}:data,
      'Test guruhga tayinlandi.', () => { resetSchedule(); });
  };
  el('assign-form').querySelectorAll('[name=start-mode]').forEach(control => {
    control.onchange = () => setScheduleMode(control.value === 'scheduled');
  });
  el('assignment-group').onchange = trackAssignment;
  el('member-group').onchange = () => selectGroup(el('member-group').value);
  el('saved-test').onchange = () => { savedSelection++; renderTest(); };
  el('result-group').onchange = () => {resultDetailOpen=true;renderResults();};
  el('refresh-groups').onclick = () => { picker.refresh(); void refresh(); };
  el('refresh-results').onclick = refresh;

  let currentPage = 'bosh';
  function goTo(page,tab) {
    if(hashNavigation&&location.hash!=='#'+page)location.hash=page;
    showPage(page);if(tab)displayTab(tab);notice();refresh();
  }
  function showPage(page) {
    const changed = page !== currentPage && ['bosh', 'guruhlar', 'testlar', 'natijalar', 'profil'].includes(page);
    if (page !== currentPage) { savedSelection++; modal.dismiss(false); }
    if (['bosh', 'guruhlar', 'testlar', 'natijalar', 'profil'].includes(page)) currentPage = page;
    // The local pilot mounts on `document` itself, whose ownerDocument is null.
    if (changed) {groupDetailOpen=false;resultDetailOpen=false;setGroupTab('students');(root.ownerDocument ?? root).documentElement.scrollTop = 0;}
    if (currentPage === 'testlar' && !editor) { editor = createEditor(); showRestoreOffer(); }
    if (dashboard) {
      renderGroup();
      if (currentPage === 'natijalar') renderResults();
    }
    for (const section of root.querySelectorAll('.page')) section.hidden = section.id !== currentPage;
    for (const link of root.querySelectorAll('nav a')) {
      if (link.hash === '#' + currentPage) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  const navigate = () => { showPage(location.hash.slice(1)); notice(); refresh(); };
  const focus = () => { if (dashboard && !disposed) refresh(); };
  if (hashNavigation) window.addEventListener('hashchange', navigate);
  else for (const link of root.querySelectorAll('nav a, a.page-link')) link.onclick = event => {
    event.preventDefault(); showPage(link.hash.slice(1)); notice(); refresh();
  };
  window.addEventListener('focus', focus);
  showPage(hashNavigation ? location.hash.slice(1) : '');
  refresh();
  el('view-answers').onclick=()=>{const testId=el('saved-test').value;if(testId)void modal.open(el('view-answers'),async()=>{const data=await request('commands/previewTest',hashNavigation?{testId}:{testId,withAnswers:true},crypto.randomUUID());return hashNavigation?{...data,studentLayout:true}:data;});};
  el('view-saved').onclick = () => {
    const testId = el('saved-test').value;
    if (!testId) return;
    void modal.open(el('view-saved'), async () => {
      try { return {...await request('commands/previewTest', {testId}, crypto.randomUUID()),studentLayout:true}; }
      catch (error) {
        if (unifiedEditor || !fallbackToOrdinary(error)) throw error;
        const packet = await request('commands/readDraft', mixedReadInput(testId), crypto.randomUUID());
        return mixedStudentPreview(packet, testId);
      }
    });
  };

  // The editor offers an unsaved browser copy of a new test inside itself; when that offer appears, show the editor.
  function showRestoreOffer() {
    const banner = root.querySelector('#restore-banner');
    if (!banner) return;
    const check = () => { if (!banner.hidden && el('new-editor-slot').contains(banner)) testMode('manual'); };
    new (root.ownerDocument ?? root).defaultView.MutationObserver(check).observe(banner, {attributes:true, attributeFilter:['hidden']});
    check();
  }
  function createEditor() {
    return mountTeacherEditor(el('question-editor'), {
      renderBlocks, mountVisualFormula, uploadImage: upload, notify: notice, previewStudent: modal.open, drafts,unified:unifiedEditor,
      onNewTest() { displayTab('new'); },
      async readDraft(testId) {
        const result = await request('commands/readDraft', {testId,...(unifiedEditor?{format:matchingFormat}:{})}, crypto.randomUUID());
        if (result?.id !== testId || !Number.isSafeInteger(result.revision) || result.revision < 0) throw Error('Qoralamani ochib bo‘lmadi.');
        if(unifiedEditor){
          if(result.format!==matchingFormat||!Array.isArray(result.draft?.rows)||!result.draft.rows.length)throw Error('Aralash qoralamani ochib bo‘lmadi.');
          return result;
        }
        return {...result, draft:filePreview(result.draft)};
      },
      saveDraft(draft, target) {
        const action = target ? 'updateDraft' : 'importTest';
        const typed=Array.isArray(draft.rows),format=typed?{format:matchingFormat}:{};
        const input=target?{...format,testId:target.id,expectedRevision:target.revision,draft}:typed?{...format,draft}:draft;
        return command(action, input, 'Test qoralamasi saqlandi.', data => ({tab:'drafts', test:data.id}));
      },
      onTargetChange(id) {
        if (editingId !== id) {
          editingId = id; draftEditorVisible = true;
          el(id ? 'draft-editor-slot' : 'new-editor-slot').append(el('editor-card'));
          el('start-new').hidden = !id;
          el('editor-heading').textContent = id ? 'Qoralamani tahrirlash' : 'Test tuzish';
          if (dashboard && activeTab !== 'new') renderTest();
        }
      },
    });
  }
  el('start-new').onclick = () => editor.newTest();
  el('edit-saved').onclick = async () => {
    const id = el('saved-test').value;
    const selection = savedSelection;
    const selectedDraft = () => !disposed && savedSelection === selection && el('saved-test').value === id && dashboard.tests.some(test => test.id === id && test.status === 'draft');
    if (matchingPane?.hasTarget(id)) return notice('', 'Avval moslashtirish oynasini yoping.');
    if (!selectedDraft()) return;
    if(editingId===id&&!draftEditorVisible){draftEditorVisible=true;renderTest();(root.ownerDocument??root).documentElement.scrollTop=0;el('editor-back').focus();return;}
    draftEditorVisible=true;
    const failure = await editor.openSaved(id, selectedDraft);
    if (unifiedEditor || !fallbackToOrdinary(failure)) return;
    let packet;
    try { packet = await request('commands/readDraft', mixedReadInput(id), crypto.randomUUID()); }
    catch (error) { notice('', error.message); return; }
    try {
      const preview = mixedStudentPreview(packet, id);
      notice('Moslashtirish savollari tahrirlanmaydi; qoralama ko‘rish uchun ochildi.');
      modal.open(el('view-saved'), () => preview);
    } catch (error) { notice('', error.message); }
  };
  // New test: the file upload and the manual editor are two choices; only the chosen one is shown.
  function testMode(mode) {
    for (const [id, panel] of [['mode-file', 'file-card'], ['mode-manual', 'new-editor-slot']]) {
      const on = id === 'mode-' + mode;
      el(id).setAttribute('aria-selected', String(on));
      el(id).tabIndex = on ? 0 : -1;
      el(panel).hidden = !on;
    }
  }
  el('editor-back').onclick=()=>{
    if(editingId&&el('draft-editor-slot').contains(el('editor-card'))){draftEditorVisible=false;renderTest();el('edit-saved').focus();}
    else {testMode('file');el('mode-manual').focus();}
  };
  el('mode-file').onclick = () => testMode('file');
  el('mode-manual').onclick = () => {testMode('manual');(root.ownerDocument??root).documentElement.scrollTop=0;};
  if(!unifiedEditor&&Object.getOwnPropertyDescriptor(options,'matchingAppendEnabled')?.value===true){
    void import('./matching-append-panel.mjs').then(({mountMatchingAppend})=>{
      if(disposed)return;
      matchingPane=mountMatchingAppend(el('edit-saved'),{
        request,upload,publishEnabled:Object.getOwnPropertyDescriptor(options,'matchingPublishEnabled')?.value===true,
        removeEnabled:options.matchingDraftAuthoringEnabled===true,
        canTarget:id=>(options.matchingDraftAuthoringEnabled===true?dashboard?.matchingDraftAuthoringEnabled===true:
          options.matchingAppendTestId===undefined||id===options.matchingAppendTestId&&dashboard?.matchingAppendTestId===id)&&!disposed&&id!==editingId&&!writing&&!drafts?.read?.(id)&&
          activeTab==='drafts'&&el('saved-test').value===id&&
          dashboard?.tests.some(test=>test.id===id&&test.status==='draft'),
        onSaved:()=>{void refresh();},
      });
      if(dashboard&&activeTab!=='new')renderTest();
    }).catch(()=>{if(!disposed)notice('', 'Moslashtirish oynasini ochib bo‘lmadi.');});
  }

  return () => {
    disposed = true;
    stopMatching();
    matchingPane?.dispose();
    for (const id of Object.keys(toastTimers)) window.clearTimeout(toastTimers[id]);
    modal.dismiss(false);
    editor?.dispose();
    picker.show(null);
    fileVersion++; readVersion++;
    window.removeEventListener('focus', focus);
    phone?.removeEventListener?.('change', unfold);
    if (hashNavigation) window.removeEventListener('hashchange', navigate);
  };
}
