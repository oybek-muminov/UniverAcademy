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
  const input=host.querySelector('textarea');input.value='  <img src=x> Xato  ';
  const submit=()=>host.querySelector('form').dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
  submit();await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,1);
  assert.equal(calls[0][0].message,'<img src=x> Xato');assert(!host.querySelector('img'));assert.match(host.textContent,/tasdiqlanmadi/);
  submit();await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.match(host.textContent,/Fikringiz yuborildi/);assert.equal(input.value,'');assert(host.querySelector('form').hidden);
  cleanup();assert.equal(host.children.length,0);
});
