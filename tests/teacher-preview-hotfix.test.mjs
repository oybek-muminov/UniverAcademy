import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {savedMixedTeacherPreview} from '../apps/teacher-web/src/workspace.mjs';
import {showStudentView} from '../apps/teacher-web/local-pilot/rich-editor.mjs';
const {JSDOM}=createRequire(new URL('./teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
test('saved 32+3 preview shows one shared graph, six choices, numbered rows, no answer key or write',t=>{
  const id='fictional',text=markdown=>({type:'text',markdown});
  const rows=Array.from({length:32},(_,i)=>({record:{prompt_blocks:[text('Ordinary '+(i+1))],
    options:Array.from({length:4},(_,j)=>({blocks:[text('Choice '+j)]})),correct_option_id:'PRIVATE_KEY'}}));
  rows.push({record:{type:'matching',group:{prompt_blocks:[{type:'image',asset_id:'fixture-image',alt:'Shared figure'}],
    choices:[...'ABCDEF'].map(label=>({id:label,label,blocks:[text('Common '+label)]})),
    items:[1,2,3].map(n=>({prompt_blocks:[text('Match '+n)],correct_choice_id:'PRIVATE_KEY'}))}}});
  const input={format:'mixed-v1',id,draft:{title:'Fictional existing draft',instructions_blocks:[],rows}};
  const before=structuredClone(input),shown=savedMixedTeacherPreview(input,id);
  assert.equal(JSON.stringify(shown).includes('PRIVATE_KEY'),false);
  assert.throws(()=>savedMixedTeacherPreview(input,'some other test'));
  assert.deepEqual(input,before);
  const {window}=new JSDOM('<main id="box"></main>');
  for(const [key,value] of Object.entries({document:window.document,Option:window.Option})){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(saved)Object.defineProperty(globalThis,key,saved);else delete globalThis[key];});
  }
  const box=window.document.getElementById('box');
  let images=0;
  showStudentView(box,shown,(target,blocks)=>{for(const b of blocks){if(b.type==='image')images++;target.append(b.markdown??b.alt);}});
  assert.equal(images,1);assert.equal(box.querySelectorAll('input[type="radio"]').length,128);
  const answers=[...box.querySelectorAll('select')];
  assert.equal(answers.length,3);
  assert.deepEqual([...answers[0].options].map(x=>x.textContent),['Javobsiz',...'ABCDEF']);
  for(const a of answers)a.value='A';
  assert.ok(answers.every(x=>x.value==='A'));
  assert.match(box.textContent,/33–35-savol/);
});
