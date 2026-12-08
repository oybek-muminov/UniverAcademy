import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(new URL('../teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
import {createOwnerMathCatalogPanel as panel} from '../../apps/mini-app/owner-entrance/owner-subject-panel.mjs';
const pause=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,addSubject,options={}){
 const w=new JSDOM('<main></main>').window; t.after(()=>w.close());
 const c=new AbortController();const p=panel(w.document,{enabled:true,addSubject,isCurrent:()=>true,signal:c.signal,makeKey:()=> 'fixed-test-key',...options});
 if(p)w.document.querySelector('main').append(p);
 const click=name=>[...p.querySelectorAll('button')].find(b=>b.textContent===name).click();
 return {p,c,click};
}
test('default off and stale identity never mount a catalog control',t=>{
 for(const options of [{enabled:false},{isCurrent:()=>false}])assert.equal(setup(t,()=>assert.fail('must not call'),options).p,null);
});
test('request is limited to Matematika and requires explicit confirmation; cancellation does not write',async t=>{
 const requests=[];const {p,click}=setup(t,async(...args)=>{requests.push(args);return args[0];});
 click('Matematika fanini qo‘shish');click('Bekor qilish');assert.equal(requests.length,0);
 click('Matematika fanini qo‘shish');assert.equal(requests.length,0);
 click('Qo‘shishni tasdiqlash');click('Qo‘shishni tasdiqlash');await pause();
 assert.deepEqual(requests,[[{subjectId:'math',title:'Matematika'},'fixed-test-key']]);
 assert.match(p.querySelector('[role=status]').textContent,/qo‘shildi/);
});
test('uncertain result retries with the same key, duplicate is truthful, and abort removes the form',async t=>{
 const keys=[];const {p,c,click}=setup(t,async(_,key)=>{keys.push(key);throw keys.length===1?new Error('network'):Object.assign(new Error(),{code:'SUBJECT_ALREADY_EXISTS'});});
 click('Matematika fanini qo‘shish');click('Qo‘shishni tasdiqlash');await pause();
 assert.match(p.querySelector('[role=status]').textContent,/Natija tasdiqlanmadi/);
 click('Qo‘shishni tasdiqlash');await pause();assert.deepEqual(keys,['fixed-test-key','fixed-test-key']);
 assert.match(p.querySelector('[role=status]').textContent,/allaqachon mavjud/);
 c.abort();assert.equal(p.isConnected,false);
});
