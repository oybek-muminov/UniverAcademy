import { hoursFromSeconds, secondsFromHours } from '../../../packages/test-content/duration.mjs';
import { meaningful } from './draft-autosave.mjs';
import {newTypedEditorQuestion,editorLayout,buildTypedEditorQuestion,typedEditorFields} from './typed-editor-fields.mjs';

function node(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}
function newQuestion() {
  const emptyText = () => [{ type: 'text', markdown: '' }];
  return {
    id: crypto.randomUUID(), position: 1, expected_revision: 0, prompt_blocks: emptyText(),
    options: Array.from({ length: 4 }, () => ({ id: crypto.randomUUID(), blocks: emptyText() })),
    correct_option_id: '', explanation_blocks: [],
  };
}
function button(text, handler) {
  const element = node('button', text);
  element.type = 'button';
  element.onclick = handler;
  return element;
}
function labelled(text, control) {
  const label = node('label', text);
  label.append(control);
  return label;
}
export function showStudentView(box, draft, renderBlocks, signal) {
  const pending = new Map();
  const Observer = box.ownerDocument.defaultView.IntersectionObserver;
  const observer = Observer && signal ? new Observer(entries => {
    if (signal.aborted) return;
    for (const {target, isIntersecting} of entries) {
      const block = pending.get(target);
      if (!isIntersecting || !block) continue;
      observer.unobserve(target);
      pending.delete(target);
      target.replaceChildren();
      renderBlocks(target, [block], signal);
    }
  }, {root:box.closest('dialog'), rootMargin:'320px 0px'}) : null;
  if (observer) signal.addEventListener('abort', () => { observer.disconnect(); pending.clear(); }, {once:true});
  function renderPreview(container, blocks) {
    if (!observer || !blocks.some(block => block.type === 'image')) {
      renderBlocks(container, blocks, signal);
      return;
    }
    for (const block of blocks) {
      if (block.type !== 'image') { renderBlocks(container, [block], signal); continue; }
      const slot = node('span', block.alt || 'Savol tasviri');
      container.append(slot);
      pending.set(slot, block);
      observer.observe(slot);
    }
  }
  box.replaceChildren();
  if(draft.studentLayout||draft.answers&&typeof draft.answers==='object'){
    const pages=Array.isArray(draft.rows)?draft.rows.map(r=>r.record):draft.questions??[];
    const answers=draft.answers??{};const correct=(id,value)=>Array.isArray(answers[id])&&answers[id].includes(value);
    const content=blocks=>{const div=document.createElement('div');div.className='preview-blocks';renderPreview(div,blocks??[]);return div;};
    const indices=[];let n=1;for(const q of pages){indices.push(n);n+=q.type==='matching'?q.group.items.length:1;}
    let index=0;const panel=document.createElement('section');panel.className='teacher-exam-page';
    const nav=document.createElement('div');nav.className='teacher-exam-nav';
    const progress=document.createElement('div');progress.className='teacher-preview-progress';
    const progressText=node('span','');const track=document.createElement('div');track.className='teacher-preview-track';const fill=document.createElement('span');track.append(fill);progress.append(progressText,track);
    const instructions=draft.instructions_blocks?.length?content(draft.instructions_blocks):null;
    const title=node('p',draft.title??'Test');title.className='teacher-preview-title';
    const draw=()=>{
      const q=pages[index];for(const slot of pending.keys())if(panel.contains(slot)){observer?.unobserve(slot);pending.delete(slot);}panel.replaceChildren();if(!q){panel.append(node('p','Savollar mavjud emas.'));return;}
      const first=indices[index];const last=q.type==='matching'?first+q.group.items.length-1:first;progressText.textContent='Savol '+(last===first?first:first+'–'+last)+' / '+(n-1);fill.style.width=(last/(n-1)*100)+'%';if(instructions)instructions.hidden=index!==0;
      if(q.type==='matching'){const g=q.group;panel.append(node('h3',first+'–'+(first+g.items.length-1)+'. Moslashtiring'),content(g.prompt_blocks));
        const choices=document.createElement('div');choices.className='matching-choices';for(const choice of g.choices){const row=document.createElement('div');row.className='matching-choice';row.append(node('strong',choice.label+'. '),content(choice.blocks));choices.append(row);}panel.append(choices);
        for(const [i,item] of g.items.entries()){panel.append(node('h3',(first+i)+'.'),content(item.prompt_blocks));const picks=document.createElement('div');picks.className='matching-picks';for(const ch of g.choices){const btn=node('span',ch.label);btn.className='answer-pick'+(correct(item.id,ch.id)?' answer-correct':'');picks.append(btn);}panel.append(picks);}
      }else if(q.type==='written'){panel.append(node('h3',first+'. Yozma javob'),content(q.prompt_blocks));for(const part of q.parts){panel.append(node('h3',first+'('+part.label+')'),content(part.prompt_blocks));for(const f of part.fields){const input=document.createElement('input');input.type='text';input.readOnly=Boolean(draft.answers);input.value=(answers[f.id]??[]).join(' / ');if(answers[f.id])input.className='answer-correct';panel.append(labelled((f.label||'Javob')+(f.unit?' ('+f.unit+')':''),input));}}
      }else{const number=node('p',first+'-savol');number.className='teacher-preview-qnum';panel.append(number,content(q.prompt_blocks??q.blocks));for(const [i,option] of q.options.entries()){const row=document.createElement('div');row.className='answer-option'+(correct(q.id,option.id)?' answer-correct':'');const letter=node('strong',String.fromCharCode(65+i));letter.className='answer-letter';row.append(letter,content(option.blocks));panel.append(row);}}
      nav.replaceChildren();const prev=button('← Oldingi',()=>{index--;draw();});prev.disabled=index===0;const next=button('Keyingi →',()=>{index++;draw();});next.disabled=index>=pages.length-1;next.classList.add('primary');nav.append(prev,next);
    };
    box.append(progress,title);if(instructions)box.append(instructions);
    const meta=node('p',[draft.questionCount?draft.questionCount+' ta savol':'',draft.duration_seconds?Math.round(draft.duration_seconds/60)+' daqiqa':'',draft.status==='published'?'Nashr qilingan':draft.status==='draft'?'Qoralama':''].filter(Boolean).join(' · '));meta.className='hint';box.append(meta);if(draft.answers)box.append(node('p','To‘g‘ri javoblar yashil rangda.'));box.append(panel,nav);draw();return;
  }
  if (draft.instructions_blocks?.length) {
    const instructions = document.createElement('div');
    instructions.className = 'preview-blocks';
    renderPreview(instructions, draft.instructions_blocks);
    box.append(instructions);
  }
  if(Array.isArray(draft.rows)){
    const rows=draft.rows.map(row=>row.record),layout=editorLayout(rows);
    for(const [i,q] of rows.entries()){
      const line=layout.items[i],group=document.createElement('fieldset');
      group.append(node('legend',String(line.firstNumber)+(line.lastNumber>line.firstNumber?'–'+line.lastNumber:'')+'-savol'));
      const content=blocks=>{const el=document.createElement('div');el.className='preview-blocks';renderPreview(el,blocks);return el;};
      if(q.type==='matching'){
        group.append(content(q.group.prompt_blocks));
        for(const option of q.group.choices){
          const row=document.createElement('div');row.append(node('strong',option.label+') '),content(option.blocks));group.append(row);
        }
        for(const [idx,item] of q.group.items.entries()){
          const input=document.createElement('select');
          for(const label of ['Tanlang',...q.group.choices.map(x=>x.label)])input.append(new Option(label,label));
          group.append(node('p',(line.firstNumber+idx)+'-savol'),content(item.prompt_blocks),labelled('Javob',input));
        }
      }else if(q.type==='written'){
        group.append(content(q.prompt_blocks));
        for(const part of q.parts){
          group.append(node('p',line.firstNumber+'('+part.label+')'),content(part.prompt_blocks));
          for(const field of part.fields){
            const input=document.createElement('input');input.type='text';input.inputMode=field.mode==='number'?'decimal':'text';
            group.append(labelled((field.label||'Javob')+(field.unit?' ('+field.unit+')':''),input));
          }
        }
      }else{
        group.append(content(q.prompt_blocks));
        for(const choice of q.options){const input=document.createElement('input');input.type='radio';input.name=box.id+'-'+i;
          const label=labelled('',input);label.append(content(choice.blocks));group.append(label);}
      }
      box.append(group);
    }
    return;
  }
  let number=1;
  for (const [index, question] of draft.questions.entries()) {
    if(question.type==='matching'){
      const group = document.createElement('fieldset');
      const first=number, last=number+question.items.length-1;
      group.append(node('legend',(first===last?first:first+'–'+last)+'-savol. Moslashtiring'));
      const blocks=values=>{const slot=document.createElement('div');slot.className='preview-blocks';renderPreview(slot,values);return slot;};
      group.append(blocks(question.prompt_blocks));
      for(const choice of question.choices){
        const row=document.createElement('div');row.append(node('strong',choice.label+'. '),blocks(choice.blocks));group.append(row);
      }
      for(const item of question.items){
        const pick=document.createElement('select');pick.append(new Option('Javobsiz',''));
        for(const choice of question.choices)pick.append(new Option(choice.label,choice.id));
        group.append(node('p',number+'-savol'),blocks(item.prompt_blocks),labelled(number+'-savol javobi',pick));number++;
      }
      box.append(group);continue;
    }

    const field = document.createElement('fieldset');
    field.append(node('legend', number++ + '-savol'));
    const content = document.createElement('div');
    content.className = 'preview-blocks';
    renderPreview(content, question.prompt_blocks ?? [{type:'text',markdown:question.text}]);
    field.append(content);
    for (const option of question.options) {
      const label = document.createElement('label');
      label.className = 'preview-option';
      const radio = document.createElement('input');
      radio.type = 'radio'; radio.name = box.id + '-' + index;
      const blocks = document.createElement('span');
      blocks.className = 'preview-blocks';
      renderPreview(blocks, typeof option === 'string' ? [{type:'text',markdown:option}] : option.blocks);
      label.append(radio, blocks);
      field.append(label);
    }
    box.append(field);
  }
}
function makeLayout(root) {
  function item(tag, id, text = '') {
    const element = node(tag, text);
    element.id = id;
    return element;
  }
  function action(id, label, type = 'button') {
    const control = item('button', id, label);
    control.type = type;
    return control;
  }
  const form = item('form', 'editor-form');
  form.noValidate = true;
  const meta = document.createElement('div');
  meta.className = 'editor-meta';
  const title = item('input', 'editor-title');
  title.maxLength = 160;
  title.required = true;
  const duration = item('input', 'editor-duration');
  Object.assign(duration, { type: 'text', inputMode: 'decimal', value: '0.5', required: true });
  meta.append(labelled('Test nomi', title), labelled('Davomiylik (soat)', duration));
  const nav = document.createElement('div');
  nav.className = 'line-form editor-nav';
  nav.append(labelled('Savol', item('select', 'editor-question')),
    action('add-question', 'Savol qo‘shish'), action('remove-question', 'Savolni o‘chirish'));
  const addMenu=item('div','editor-question-types');addMenu.hidden=true;
  addMenu.append(action('add-ordinary','4 variantli'),action('add-matching','Moslashtirish'),action('add-written','Yopiq (yozma javob)'));
  const buttons = document.createElement('div');
  buttons.className = 'editor-actions actions';
  const save = action('save-editor', 'Test qoralamasini saqlash', 'submit');
  save.className = 'primary';
  buttons.append(action('student-preview', 'O‘quvchi ko‘rinishi'), save, action('new-editor', 'Yangidan boshlash'));
  const hint = node('p', 'PNG uchun 2 MiB, SVG uchun 256 KiB gacha rasm yuklashingiz mumkin.');
  hint.className = 'hint';
  const fields = item('fieldset', 'editor-controls');
  fields.setAttribute('aria-label', 'Test mazmuni');
  fields.append(meta, nav, addMenu, hint, item('div', 'question-fields'));
  const restore = item('div', 'restore-banner');
  restore.hidden = true;
  restore.setAttribute('role', 'alert');
  const status = item('p', 'autosave-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  form.append(restore, fields, status, buttons);
  root.replaceChildren(form);
}

// The host supplies the official block renderer, scoped media upload and a QuestionWrite draft saver.
export function mountTeacherEditor(root, {renderBlocks, mountVisualFormula, uploadImage, readDraft, saveDraft, onTargetChange, onNewTest, previewStudent, notify: notice, drafts = null, autosaveMs = 1000, unified = false}) {
  makeLayout(root);
  const el = id => root.querySelector('#' + id);
  let questions = [newQuestion()];
  let current = 0;
  const uploads = new Set();
  let dirty = false, busy = false, disposed = false;
  let target = null;
  let metadata = {}, originalSeconds = 1800;

  // Browser safety copy. One slot per saved draft id, plus 'new' for a test not yet on the server.
  const doc = root.ownerDocument, win = doc.defaultView;
  const store = drafts?.available ? drafts : null;
  let slot = 'new', timer = null, waitingForChoice = false;
  const clock = () => { const now = new Date(); return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'); };
  function say(text) { if (!disposed) el('autosave-status').textContent = text; }
  const snapshot = () => ({
    title: el('editor-title').value, durationText: el('editor-duration').value, originalSeconds,
    metadata: structuredClone(metadata), targetRevision: target?.revision ?? null, questions: structuredClone(questions),
  });
  function flush() {
    if (timer !== null) { win.clearTimeout(timer); timer = null; }
    if (!store || !dirty || waitingForChoice) return;
    say(store.write(slot, snapshot()) ? 'Brauzerda saqlandi, soat ' + clock() + '.' :
      'Brauzer xotirasiga saqlab bo‘lmadi. Qoralamani serverga saqlang.');
  }
  function schedule() {
    if (!store) return;
    if (waitingForChoice) { say('Avval topilgan saqlangan nusxa haqida qaror qiling.'); return; }
    if (timer === null) { say('Saqlanmoqda…'); timer = win.setTimeout(flush, autosaveMs); }
  }
  function discardCopy() {
    if (timer !== null) { win.clearTimeout(timer); timer = null; }
    store?.remove(slot);
  }
  if (!store) say('Brauzer xotirasi yopiq: yozganlaringiz o‘zi saqlanmaydi. Qoralamani tez-tez serverga saqlang.');
  const unregister = store?.onFlush(flush);
  const hiddenFlush = () => { if (doc.visibilityState === 'hidden') flush(); };
  const otherWindow = event => {
    if (store && event.key === store.key(slot) && event.newValue !== null) {
      say('Bu test boshqa oynada ham tahrirlanmoqda. Faqat bitta oynada ishlang, aks holda o‘zgarishlar bir-birini ezadi.');
    }
  };
  if (store) {
    doc.addEventListener('visibilitychange', hiddenFlush);
    win.addEventListener('pagehide', flush);
    win.addEventListener('storage', otherWindow);
  }

  function changed() {
    dirty = true;
    el('save-editor').disabled = busy;
    schedule();
  }
  function blockGroup(question, blocks, legend, option) {
    const group = document.createElement('fieldset');
    group.append(node('legend', legend));
    if (option) {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'answer-key';
      radio.value = option.id;
      radio.checked = question.correct_option_id === option.id;
      radio.onchange = () => { if (radio.checked) { question.correct_option_id = option.id; changed(); } };
      const label = labelled('To‘g‘ri javob', radio);
      label.className = 'correct-choice';
      group.append(label);
    }
    for (const [i, block] of blocks.entries()) {
      const row = document.createElement('div');
      row.className = 'block-row';
      let control;
      if (block.type === 'image') {
        const parts = document.createElement('div');
        const alt = document.createElement('input');
        alt.maxLength = 1000;
        alt.value = block.alt;
        alt.oninput = () => { block.alt = alt.value; changed(); };
        parts.append(labelled('Rasm tavsifi', alt));
        const box = document.createElement('div');
        box.className = 'preview-blocks';
        renderBlocks(box, [block]);
        parts.append(box);
        control = parts;
      } else if (block.type === 'formula') {
        control = document.createElement('div');
        control.className = 'formula-editor';
        mountVisualFormula(control, {
          value: block.latex, display: block.display, renderBlocks,
          onDisplayChange(value) { block.display = value; changed(); },
          onChange(value) { block.latex = value; changed(); },
        });
      } else {
        const input = document.createElement('textarea');
        input.maxLength = 20000;
        input.value = block.markdown;
        input.oninput = () => { block.markdown = input.value; changed(); };
        control = labelled('Matn', input);
      }
      row.append(control, button('Blokni olib tashlash', () => {
        blocks.splice(i, 1); changed(); drawEditor();
      }));
      group.append(row);
    }
    const tools = document.createElement('div');
    tools.className = 'block-tools';
    for (const [text, factory] of [
      ['Matn qo‘shish', () => ({ type: 'text', markdown: '' })],
      ['Formula qo‘shish', () => ({ type: 'formula', latex: '', display: 'block' })],
    ]) {
      tools.append(button(text, () => {
        blocks.push(factory()); changed(); drawEditor();
        const fields = [...el('question-fields').querySelectorAll('fieldset')].find(item => item.querySelector('legend')?.textContent === legend);
        [...(fields?.querySelectorAll('.block-row') ?? [])].at(-1)?.querySelector('textarea, input, select, button')?.focus();
      }));
    }
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/png,image/svg+xml,.png,.svg';
    file.onchange = async () => {
      const image = file.files[0];
      if (!image) return;
      const upload = {question};
      uploads.add(upload);
      changed();
      try {
        notice('Rasm yuklanmoqda…');
        const id = await uploadImage(image);
        if (disposed || !questions.includes(question)) return;
        blocks.push({ type: 'image', asset_id: id, alt: '' });
        changed();
        if (questions[current] === question) {
          drawEditor(); notice('Rasm yuklandi. Uning tavsifini yozing.');
        }
      } catch (error) { if (!disposed && questions[current] === question) notice('', error.message); }
      finally { uploads.delete(upload); }
    };
    const imageLabel = labelled('Rasm qo‘shish (PNG yoki SVG)', file);
    // Brauzerning inglizcha "Choose File" yozuvi o‘rniga o‘zbekcha tugma.
    const pick = node('span'), pickButton = node('span', 'Fayl tanlash');
    pick.className = 'file-pick'; pick.setAttribute('aria-hidden', 'true'); pickButton.className = 'file-button';
    pick.append(pickButton); imageLabel.className = 'file-field'; imageLabel.append(pick);
    tools.append(imageLabel);
    group.append(tools);
    return group;
  }
  function drawEditor() {
    const question = questions[current];
    const layout=editorLayout(questions);
    const options=questions.map((q,i)=>{const row=layout.items[i];return new Option((row.firstNumber===row.lastNumber?row.firstNumber:row.firstNumber+'–'+row.lastNumber)+'-savol',q.id);});
    el('editor-question').replaceChildren(...options);
    el('editor-question').value = question.id;
    el('remove-question').disabled = questions.length === 1;
    el('add-question').disabled = questions.length >= 200;
    const fields = [];
    if(unified&&question.type){
      el('question-fields').replaceChildren(...typedEditorFields(question,layout.items[current].firstNumber,{node,button,labelled,blockGroup,changed,draw:drawEditor}));
      return;
    }
    if (metadata.grading_config?.individual_enabled) {
      const points = document.createElement('input');
      points.id = 'question-points'; points.inputMode = 'decimal'; points.required = true;
      points.value = question.individual_points ?? '';
      points.oninput = () => { question.individual_points = points.value; changed(); };
      fields.push(labelled('Savol bali', points));
    }
    fields.push(blockGroup(question, question.prompt_blocks, 'Savol mazmuni'));
    for (const [i, option] of question.options.entries()) {
      fields.push(blockGroup(question, option.blocks, (i + 1) + '-javob', option));
    }
    fields.push(blockGroup(question, question.explanation_blocks, 'Yechim (ixtiyoriy)'));
    el('question-fields').replaceChildren(...fields);
  }
  function populated(blocks) {
    return blocks.filter(block => block.type === 'image' || (block.type === 'formula' ? block.latex : block.markdown).trim());
  }
  function buildDraft(requireKey) {
    const title = el('editor-title').value.trim();
    if (!title) { el('editor-title').focus(); throw Error('Test nomini kiriting.'); }
    const hours = el('editor-duration').value;
    const duration = hours === hoursFromSeconds(originalSeconds) ? originalSeconds : secondsFromHours(hours);
    if (duration === null) {
      el('editor-duration').focus(); throw Error('Davomiylikni soatda kiriting. Masalan, 0.5 yoki 1.5. Eng ko‘p davomiylik 24 soat.');
    }
    if ([...uploads].some(upload => questions.includes(upload.question))) throw Error('Rasm yuklanishini kuting.');
    const result = questions.map((question, i) => {
      if(unified&&question.type){try{return buildTypedEditorQuestion(question,question.position,populated);}catch(error){current=i;drawEditor();throw error;}}
      const prompt = populated(question.prompt_blocks);
      const options = question.options.map(option => ({ ...option, blocks: populated(option.blocks) }));
      const explanation = populated(question.explanation_blocks);
      let issue = '';
      if (metadata.grading_config?.individual_enabled && (typeof question.individual_points !== 'string' ||
        !/^(?:0|[1-9][0-9]?)(?:\.[0-9]{1,3})?(?![\s\S])/.test(question.individual_points) ||
        Number(question.individual_points) <= 0 || Number(question.individual_points) > 30)) {
        issue = 'Savol balini 0 dan katta, 30 gacha, nuqtadan keyin ko‘pi bilan uchta raqam bilan kiriting.';
      } else if (!prompt.length) issue = 'Savol mazmunini kiriting.';
      else if (options.some(option => !option.blocks.length)) issue = 'To‘rtta variantning har biriga javob kiriting.';
      else if (requireKey && !options.some(option => option.id === question.correct_option_id)) issue = 'To‘g‘ri javobni belgilang.';
      else if ([...prompt, ...options.flatMap(option => option.blocks), ...explanation].some(block => block.type === 'image' && !block.alt.trim())) {
        issue = 'Har bir rasmning qisqa tavsifini kiriting.';
      }
      if (issue) { current = i; drawEditor(); throw Error((i + 1) + '-savol. ' + issue); }
      return { ...question, position: unified?question.position:i+1, prompt_blocks: prompt, options, explanation_blocks: explanation };
    });
    if(unified&&(target?.unified||result.some(q=>q.type))){const rows=result.map(q=>{const {expected_revision:_,...record}=q;return {id:q.id,position:q.position,record};});
      return {title,duration_seconds:duration,instructions_blocks:metadata.instructions_blocks??[],grading_config:metadata.grading_config??{individual_enabled:false},rows};}
    return { ...metadata, title, duration_seconds: duration, questions: result };
  }
  el('editor-question').onchange = event => {
    current = questions.findIndex(question => question.id === event.target.value);
    drawEditor(); notice();
  };
  const addQuestion=type=>{
    if(questions.length>=200)return;
    const next=type==='ordinary'?newQuestion():newTypedEditorQuestion(type);
    if(unified&&type!=='ordinary'&&!target&&questions.length===1&&!questions[0].type&&
      !populated(questions[0].prompt_blocks).length&&!questions[0].options.some(x=>populated(x.blocks).length))questions=[next];
    else{next.position=unified?(questions.at(-1)?.position??0)+1:questions.length+1;questions.push(next);}
    el('editor-question-types').hidden=true;
    current = questions.length - 1;
    changed(); drawEditor(); notice();
  };
  el('add-question').onclick=()=>{
    if(!unified||metadata.grading_config?.individual_enabled){addQuestion('ordinary');return;}
    el('editor-question-types').hidden=!el('editor-question-types').hidden;
    if(!el('editor-question-types').hidden)el('add-ordinary').focus();
  };
  for(const type of ['ordinary','matching','written'])el('add-'+type).onclick=()=>addQuestion(type);
  el('remove-question').onclick = () => {
    if (questions.length < 2) return;
    questions.splice(current, 1);
    current = Math.min(current, questions.length - 1);
    changed(); drawEditor();
  };
  el('editor-title').oninput = changed;
  el('editor-duration').oninput = changed;
  el('student-preview').onclick = () => {
    try {
      const draft = buildDraft(false);
      void previewStudent(el('student-preview'), () => draft);
    } catch (error) { notice('', error.message); }
  };

  function syncControls() {
    const reload = target && target.revision === null;
    el('editor-controls').disabled = busy || Boolean(reload);
    el('editor-form').setAttribute('aria-busy', String(busy));
    el('save-editor').disabled = busy || Boolean(target && !reload && !dirty);
    el('new-editor').disabled = busy;
    el('student-preview').disabled = busy || Boolean(reload);
    el('save-editor').textContent = reload ? 'Saqlangan qoralamani qayta ochish' :
      target ? 'O‘zgarishlarni saqlash' : 'Test qoralamasini saqlash';
    onTargetChange(target?.id ?? null);
  }
  function replaceContent(preview, reference, index = 0) {
    metadata = {};
    el('restore-banner').hidden = true; el('restore-banner').replaceChildren(); waitingForChoice = false;
    if (preview.instructions_blocks) metadata.instructions_blocks = structuredClone(preview.instructions_blocks);
    if (preview.grading_config) metadata.grading_config = structuredClone(preview.grading_config);
    el('editor-title').value = preview.title;
    originalSeconds = preview.duration_seconds ?? 1800;
    el('editor-duration').value = hoursFromSeconds(originalSeconds);
    const sourceList = unified&&Array.isArray(preview.rows)?preview.rows.map(row=>row.record):preview.questions;
    if(!Array.isArray(sourceList)) throw Error('Qoralamani ochib bo‘lmadi.');
    questions = sourceList.map((source,index) => {
      // Typed records (matching/written) carry no top-level prompt_blocks/options:
      // keep them exactly as the server stored them.
      if (source?.prompt_blocks || source?.type==='matching' || source?.type==='written') return structuredClone(source);
      if (typeof source?.text!=='string' || !Array.isArray(source.options) || source.options.length!==4 ||
          !Number.isInteger(source.correctIndex) || source.correctIndex<0 || source.correctIndex>3)
        throw Error('Qoralamani ochib bo‘lmadi.');
      const q = newQuestion();q.position=index+1;
      q.prompt_blocks[0].markdown = source.text;
      source.options.forEach((text, i) => { q.options[i].blocks[0].markdown = text; });
      q.correct_option_id = q.options[source.correctIndex].id;
      return q;
    });
    current = Math.min(index, questions.length - 1);
    target = reference&&{...reference,unified:Array.isArray(preview.rows)};
    dirty = false;
    slot = reference?.id ?? 'new';
    drawEditor(); syncControls();
  }
  function canReplace() {
    if (busy) return false;
    if (!dirty) return true;
    if (!window.confirm('Muharrirdagi saqlanmagan o‘zgarishlarni bekor qilasizmi?')) return false;
    discardCopy();
    return true;
  }
  // A copy left by an earlier visit (closed tab, switched window, power cut) is offered back, never applied silently.
  function offerCopy() {
    const banner = el('restore-banner');
    banner.hidden = true; banner.replaceChildren(); waitingForChoice = false;
    const saved = store?.read(slot);
    if (!saved || !meaningful(saved) || dirty) return;
    waitingForChoice = true;
    const stale = target && saved.targetRevision !== target.revision;
    const when = new Date(saved.savedAt);
    const text = node('p', 'Brauzerda saqlangan, serverga yuborilmagan nusxa topildi (' +
      String(when.getDate()).padStart(2, '0') + '.' + String(when.getMonth() + 1).padStart(2, '0') + ' ' +
      String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') + '). Davom ettirasizmi?' +
      (stale ? ' Diqqat: bu qoralama serverda keyin o‘zgargan, saqlashda to‘qnashuv chiqishi mumkin.' : ''));
    const done = () => { waitingForChoice = false; banner.hidden = true; banner.replaceChildren(); };
    banner.append(text,
      button('Davom ettirish', () => {
        if(unified&&stale){notice('', 'Serverda yangiroq qoralama bor. Eski nusxa saqlandi, uni ustiga yozmayman.');return;}
        done(); applyCopy(saved);
      }),
      button('O‘chirib tashlash', () => { store.remove(slot); done(); say(''); }));
    banner.hidden = false;
  }
  function applyCopy(saved) {
    metadata = saved.metadata;
    originalSeconds = saved.originalSeconds;
    el('editor-title').value = saved.title;
    el('editor-duration').value = saved.durationText;
    questions = saved.questions;
    if(unified&&questions.every(q=>!q.type)&&new Set(questions.map(q=>q.position)).size!==questions.length)
      questions=questions.map((q,i)=>({...q,position:i+1}));
    current = 0;
    dirty = true;
    drawEditor(); syncControls();
    changed(); notice('Saqlangan nusxa tiklandi.');
  }
  async function loadCanonical(id, stillSelected, index) {
    const result = await readDraft(id);
    if (disposed || !stillSelected()) return false;
    replaceContent(result.draft, {id, revision: result.revision}, index);
    return true;
  }
  async function openSaved(id, stillSelected) {
    if (!canReplace()) return;
    busy = true; syncControls(); notice('Qoralama ochilmoqda…');
    let opened = false, failure;
    try {
      opened = await loadCanonical(id, stillSelected, 0);
      if (opened) { notice('Qoralama tahrirlash uchun ochildi.'); offerCopy(); }
    } catch (error) { failure = error; if (!disposed && stillSelected()) notice('', error.message); }
    finally { if (!disposed) { busy = false; syncControls(); } }
    if (opened && !disposed) el('editor-title').focus();
    return failure;
  }
  el('editor-form').onsubmit = async event => {
    event.preventDefault();
    if (busy || disposed || (target && target.revision !== null && !dirty)) return;
    busy = true; syncControls();
    try {
      const creating = !target;
      if (creating || target.revision !== null) {
        const receipt = await saveDraft(buildDraft(true), target);
        if (!receipt || disposed) return;
        if (typeof receipt.id !== 'string' || !receipt.id || (!creating && (receipt.id !== target.id ||
          !Number.isSafeInteger(receipt.revision) || receipt.revision <= target.revision))) throw Error('Qoralama versiyasini tekshirib bo‘lmadi.');
        // Import generates canonical question and option IDs. Bind the acknowledged
        // test immediately so even a failed follow-up read cannot create a duplicate.
        target = {id:receipt.id, revision:creating?null:receipt.revision,unified:receipt.format==='mixed-v1'||target?.unified===true};
        dirty = false;
        // The server now holds this version, so the browser copy of it is no longer needed.
        discardCopy(); slot = receipt.id; say('Serverga saqlandi.');
      }
      if (target.revision === null && await loadCanonical(target.id, () => true, current)) notice('Test qoralamasi saqlandi.');
    } catch (error) {
      if (!disposed) notice('', target?.revision === null ? 'Qoralama saqlangan. Davom etish uchun uni qayta oching.' : error.message);
    } finally { if (!disposed) { busy = false; syncControls(); } }
  };
  function reset() {
    replaceContent({title:'', duration_seconds:1800, questions:[newQuestion()]}, null);
  }
  function newTest() {
    if (!canReplace()) return false;
    discardCopy();
    reset(); onNewTest(); el('editor-title').focus(); notice();
    return true;
  }
  el('new-editor').onclick = newTest;
  function openFile(preview) {
    if (!canReplace()) return;
    try { replaceContent(preview, null); }
    catch { notice('', 'Qoralamani ochib bo‘lmadi.'); return; }
    changed(); el('editor-title').focus(); notice('Fayldagi savollar muharrirga olindi.');
  }
  drawEditor();
  offerCopy();
  return {
    openFile, openSaved, newTest,
    readyToPublish(id) { return !busy && (target?.id !== id || !dirty); },
    published(id) { if (target?.id === id) { discardCopy(); reset(); } },
    dispose() {
      flush();
      disposed = true;
      unregister?.();
      doc.removeEventListener('visibilitychange', hiddenFlush);
      win.removeEventListener('pagehide', flush);
      win.removeEventListener('storage', otherWindow);
    },
  };
}
