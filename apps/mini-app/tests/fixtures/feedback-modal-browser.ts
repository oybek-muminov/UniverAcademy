import {mountFeedbackCard} from '../../src/feedback-form.ts';
import '../../src/style.css';
const host=document.querySelector<HTMLElement>('#root')!;
host.innerHTML='<main class="shell"><h1>Profil</h1><div id="feedback"></div></main>';
const target=host.querySelector<HTMLElement>('#feedback')!;
let calls=0;
const assert=(ok:unknown,label:string)=>{if(!ok)throw Error(label);};
async function check(){
  const cleanup=mountFeedbackCard(target,async()=>{calls++;return {id:'ok'};});
  const dialog=target.querySelector('dialog')!;
  const open=target.querySelector<HTMLButtonElement>('button')!;
  open.click();
  assert(dialog.matches(':modal'),'not a top layer dialog');
  const box=dialog.getBoundingClientRect();
  assert(box.width<=innerWidth&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight,'dialog outside viewport');
  assert(host.querySelector('h1')?.textContent==='Profil','profile removed');
  dialog.querySelector<HTMLButtonElement>('[aria-label="Oynani yopish"]')!.click();
  assert(!dialog.open&&calls===0,'dismiss should not submit');
  open.click();dialog.querySelector('textarea')!.value='Sinov';
  dialog.querySelector('form')!.requestSubmit();
  await new Promise(r=>setTimeout(r,50));
  assert(calls===1&&!dialog.open&&target.textContent?.includes('Fikringiz yuborildi'),'confirmation');
  assert(document.activeElement===open,'focus restoration');cleanup();
  document.body.dataset.fixture='pass';
}
check().catch(e=>{document.body.dataset.fixture='fail';document.body.dataset.failure=e.message;});
