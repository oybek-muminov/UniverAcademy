import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {mountTeacherEditor} from '../../apps/teacher-web/local-pilot/rich-editor.mjs';
import {createDraftStore} from '../../apps/teacher-web/local-pilot/draft-autosave.mjs';

const { JSDOM } = createRequire(new URL('./tooling/package.json', import.meta.url))('jsdom');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const text=markdown=>({type:'text',markdown});
const initial=Array.from({length:32},(_,i)=>{
  const q={id:id(i+1),position:i+1,prompt_blocks:[text('Original '+i)],explanation_blocks:[],
    options:[0,1,2,3].map((_,j)=>({id:id(100+i*4+j),blocks:[text('Option '+j)]})),correct_option_id:id(100+i*4)};
  return {id:q.id,position:q.position,record:q};
});
test('from the loaded 32nd question add A-C, 6 bands and a two-field written part in the same editor; save and reopen',async t=>{
  const {window}=new JSDOM('<main id="editor"></main>',{url:'https://app.example/',pretendToBeVisual:true});
  for(const [key,value] of Object.entries({document:window.document,window,Option:window.Option})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
  t.after(()=>window.close());
  const testId=id(790), root=document.getElementById('editor'), copies=createDraftStore({storage:window.localStorage,owner:id(791)});
  let draft={title:'Fictional exam',duration_seconds:60,instructions_blocks:[],grading_config:{individual_enabled:false},rows:structuredClone(initial)};
  let revision=5,saves=0;
  const editor=mountTeacherEditor(root,{unified:true,drafts:copies,readDraft:async id=>({id,revision,draft:structuredClone(draft)}),
    saveDraft:async (next,target)=>{
      assert.deepEqual(target,{id:testId,revision:5,unified:true});saves++;draft=structuredClone(next);
      return {format:'mixed-v1',id:testId,revision:++revision};
    },
    renderBlocks() {},uploadImage() {},onTargetChange() {},onNewTest() {},previewStudent() {},notify() {}});
  t.after(()=>editor.dispose());
  const sel=key=>document.getElementById(key);
  const tap=(root,title)=>{const m=[...root.querySelectorAll('button')].find(x=>x.textContent===title);assert.ok(m,title);m.click();};
  const input=(node,value)=>{assert.ok(node);node.value=value;node.dispatchEvent(new window.Event(node.tagName==='SELECT'?'change':'input',{bubbles:true}));};
  function pane(title){const p=[...sel('question-fields').querySelectorAll('fieldset')].find(x=>x.querySelector('legend')?.textContent===title);assert.ok(p,title);return p;}
  function field(root,title){const n=[...root.querySelectorAll('label')].find(x=>x.firstChild?.textContent===title)?.querySelector('input,select,textarea');assert.ok(n,title);return n;}
  await editor.openSaved(testId,()=>true);
  input(sel('editor-question'),initial.at(-1).id);
  sel('add-question').click();sel('add-matching').click();
  tap(sel('question-fields'),'Variant qo‘shish');
  for(let i=0;i<5;i++)tap(sel('question-fields'),'Band qo‘shish');
  input(pane('Umumiy shart').querySelector('textarea'),'Common');
  for(const name of ['A','B','C'])input(pane(name+' varianti').querySelector('textarea'),name);
  for(let n=33;n<=38;n++){
    const el=pane(n+'-savol');input(el.querySelector('textarea'),'Prompt '+n);
    const pick=field(el,'To‘g‘ri variant');
    assert.deepEqual([...pick.options].map(x=>x.textContent),['Tanlang','A','B','C']);
    input(pick,pick.options[1].value);
  }
  assert.equal(sel('editor-question').selectedOptions[0].textContent,'33–38-savol');
  sel('add-question').click();sel('add-written').click();
  let a=pane('39(a) savol');input(a.querySelector('textarea'),'Two values');
  tap(a,'Javob katagi qo‘shish');a=pane('39(a) savol');
  const fields=[...a.querySelectorAll('fieldset')];
  for(const [i,b] of fields.entries()){
    input(field(b,'Katak nomi'),['Object','Image'][i]);input(field(b,'Birlik'),'cm');
    input(field(b,'To‘g‘ri javob'),['10,5','21'][i]);
  }
  assert.equal(sel('editor-question').selectedOptions[0].textContent,'39-savol');
  copies.flushAll();
  assert.equal(copies.read(testId).questions.at(-1).parts[0].fields.length,2);
  await sel('editor-form').onsubmit(new window.Event('submit',{cancelable:true}));
  assert.equal(saves,1);assert.deepEqual(draft.rows.slice(0,32),initial);
  assert.equal(draft.rows[32].record.group.items.length,6);
  assert.equal(draft.rows[33].record.type,'written');
  await editor.openSaved(testId,()=>true);
  input(sel('editor-question'),draft.rows[33].id);
  assert.ok(pane('39(a) savol'));
});
