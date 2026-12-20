import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {mountFeedbackCard} from '../src/feedback-form.ts';
const {JSDOM}=createRequire(new URL('../../../tests/teacher-local-pilot/tooling/package.json',import.meta.url))('jsdom');
test('feedback form sends only on explicit submit, retries same key and displays confirmation',async t=>{
  const dom=new JSDOM('<div id="host"></div>'),host=dom.window.document.querySelector('#host'),calls=[];
  t.after(()=>dom.window.close());
  const cleanup=mountFeedbackCard(host,async(body,key)=>{calls.push([body,key]);if(calls.length===1)throw Error('uncertain');return {id:crypto.randomUUID()};});
  const button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent===text);
  assert.equal(calls.length,0);button('Fikr bildirish').click();assert.equal(calls.length,0);
  const dialog=host.querySelector('dialog');assert(dialog.open);assert.equal(dom.window.document.body.style.overflow,'hidden');assert.equal(button('Fikr bildirish').getAttribute('aria-haspopup'),'dialog');
  const input=host.querySelector('textarea');input.value='  <img src=x> Xato  ';
  const submit=()=>host.querySelector('form').dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
  submit();await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,1);
  assert.equal(calls[0][0].message,'<img src=x> Xato');assert(!host.querySelector('img'));assert.match(host.textContent,/tasdiqlanmadi/);
  submit();await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.match(host.textContent,/Fikringiz yuborildi/);assert.equal(input.value,'');assert(host.querySelector('form').hidden);assert(!dialog.open);assert.equal(dom.window.document.body.style.overflow,'');assert.equal(dom.window.document.activeElement,button('Fikr bildirish'));
  cleanup();assert.equal(host.children.length,0);
});

test('feedback dialog dismisses without requests, and abort restores profile without late response',async t=>{
  const dom=new JSDOM('<div id="host"><p>Profil</p></div>'),host=dom.window.document.querySelector('#host');
  t.after(()=>dom.window.close());const abort=new AbortController();let calls=0,resolve;
  const cleanup=mountFeedbackCard(host,()=>{calls++;return new Promise(r=>resolve=r);},abort.signal);
  const button=text=>[...host.querySelectorAll('button')].find(b=>b.textContent===text);
  const dialog=host.querySelector('dialog');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
  button('Fikr bildirish').click();host.querySelector('textarea').value='Xato';host.querySelector('[aria-label="Oynani yopish"]').click();
  assert(!dialog.open);assert.equal(calls,0);assert.equal(host.querySelector('textarea').value,'');assert(host.textContent.includes('Profil'));
  button('Fikr bildirish').click();dialog.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));assert(!dialog.open);
  button('Fikr bildirish').click();host.querySelector('textarea').value='Xato';
  host.querySelector('form').dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
  assert.equal(calls,1);assert(host.querySelector('[aria-label="Oynani yopish"]').disabled);
  dialog.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));assert(dialog.open);
  abort.abort();assert.equal(host.children.length,1);assert.equal(dom.window.document.body.style.overflow,'');
  resolve({id:'ok'});await new Promise(r=>setTimeout(r,0));assert.equal(host.textContent,'Profil');cleanup();
});
