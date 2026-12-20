import React from 'react';
import {createRoot} from 'react-dom/client';
import StagingStudentPanel from '../../src/staging-student-panel.tsx';
import {createStagingStudentPort} from '../../src/staging-student-port.ts';
import type {MixedAnswer} from '../../src/staging-matching.ts';
import '../../src/style.css';
import {analysisUnlockLabel} from '../../src/group-test-schedule.mjs';
const groupClosesAt=Date.now()+86400000;

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const person=id(1), group=id(2), exam=id(3), attempt=id(4), graph=id(5), question=id(301);
const text=(markdown:string)=>[{type:'text',markdown}];
const ordinary=Array.from({length:32},(_,n)=>({id:id(100+n),position:n+1,prompt_blocks:text('Oddiy '+(n+1)),
  options:[11,12,13,14].map(v=>({id:id(v),blocks:text('Variant '+v)}))}));
const choices=[...'ABCDEF'].map((label,i)=>({label,id:id(500+i),blocks:text('Variant '+label)}));
const items=[601,602,603].map((n,i)=>({id:id(n),position:i+1,prompt_blocks:text('Moslashtirish bandi '+(i+1))}));
const base='https://fixture.univeracademy.invalid';
const canvas=document.createElement('canvas');
canvas.width=720;canvas.height=260;
const ink=canvas.getContext('2d')!;
ink.fillStyle='#fff';ink.fillRect(0,0,720,260);ink.strokeStyle='#222';ink.lineWidth=4;ink.beginPath();
ink.moveTo(28,15);ink.lineTo(28,235);ink.lineTo(695,235);ink.moveTo(28,210);ink.lineTo(285,46);ink.lineTo(610,140);ink.stroke();
const png=new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('fixture PNG')),'image/png'));
let answers:MixedAnswer[]=[], status='available', deadline=0, ordinaryMode=false, expires=false;
const events:string[]=[];
function assert(ok:unknown,message:string):asserts ok{if(!ok)throw new Error(message);}
function panelAnswer(){
  const active=status==='in_progress', deadlineAt=new Date(deadline).toISOString();
  return {format:'mixed-v1',id:attempt,status,serverNow:Date.now(),deadlineAt,questionCount:35,
    instructions:[],questions:active?[...ordinary,{type:'matching',version:1,position:33,id:question,
      prompt_blocks:[{type:'image',alt:'Umumiy F(x) grafigi',asset:{asset_id:graph,url:'/api/v1/student/pilot/media/'+graph,
        expires_at:deadlineAt,content_type:'image/png'}}],choices,items}]:[],answers:active?answers:[],
    ...(!active?{result:{earned:'2.0',maximum:'35.0',percentage:'5.71'}}:{})};
}
const data=(value:unknown)=>Response.json({data:value});
async function fetcher(request:Request){
  const path=new URL(request.url).pathname.split('/').at(-1);
  assert(request.headers.get('authorization')==='Bearer synthetic-fixture','missing test authorization');
  if(path==='dashboard'){
    assert(request.headers.get('accept')===(ordinaryMode?'application/json':'application/json; ua-matching=v1'),'wrong feature negotiation');
    return data({role:'student',person_id:person,univeracademy_id:'0100000001',name:'Sinov',group:{id:group,name:'Fizika',status:'active'},
      assignments:[{id:exam,title:ordinaryMode?'Eski oddiy imtihon':'32 + 3 sinov imtihoni',attemptId:status==='available'?null:attempt,status,closesAt:groupClosesAt,
        ...(!ordinaryMode?{format:'mixed-v1'}:{})}],results:[]});
  }
  if(path===graph){events.push('media');return new Response(await png,{headers:{'content-type':'image/png'}});}
  assert(!!request.headers.get('idempotency-key'),'missing receipt key');
  const body=await request.json();
  if(ordinaryMode){
    assert(body.format===undefined,'legacy request changed');
    if(path==='startAttempt')status='in_progress';
    return data({id:attempt,deadlineAt:new Date(Date.now()+60000).toISOString(),serverNow:Date.now(),status:'in_progress',
      questions:[ordinary[0]],answers:[]});
  }
  assert(body.format==='mixed-v1','typed body missing');
  events.push(String(path));
  if(path==='startAttempt'){status='in_progress';deadline=Date.now()+(expires?1300:300000);return data(panelAnswer());}
  if(path==='resumeAttempt'){
    if(status==='in_progress'&&Date.now()>=deadline)status='expired';
    return data(panelAnswer());
  }
  if(path==='saveAnswer'){
    const prior=answers.find(a=>a.question_id===body.questionId&&a.item_id===body.itemId);
    assert((prior?.revision??0)===body.expectedRevision,'incorrect item revision');
    const ack={question_id:body.questionId,item_id:body.itemId,choice_id:body.optionId,revision:body.expectedRevision+1};
    answers=[...answers.filter(a=>a!==prior),ack];return data({format:'mixed-v1',...ack});
  }
  if(path==='submitAttempt'){status='submitted';return data(panelAnswer());}
  throw Error('Unexpected fixture route '+path);
}
const root=createRoot(document.querySelector('#root')!);
function mount(key:number){
  const port=createStagingStudentPort({baseUrl:base+'/api/v1',person,current:()=>person,
    access:action=>action('synthetic-fixture'),fetcher,...(!ordinaryMode?{mixedV1:true}:{})});
  root.render(<StagingStudentPanel key={key} port={port} person={person} onJoined={async()=>{}}
    onAuthLost={()=>{throw Error('unexpected scope loss');}} ordinaryExams={()=>null}/>);
}
async function until<T>(read:()=>T|false|null|undefined,label:string,limit=6500):Promise<T> {
  const end=performance.now()+limit;
  do{const x=read();if(x)return x;await new Promise(r=>setTimeout(r,30));}while(performance.now()<end);
  throw Error(label+': '+document.body.innerText.slice(-350));
}
const button=(name:string)=>Array.from(document.querySelectorAll('button')).find(x=>x.textContent===name&&!x.disabled);
async function press(label:string) {(await until(()=>button(label),label)).click();}
const find=(needle:string)=>document.body.innerText.includes(needle);
const rows=()=>Array.from(document.querySelectorAll<HTMLFieldSetElement>('.matching-exam-item'));
const picked=(row:HTMLFieldSetElement)=>choices.find(c=>c.label===row.querySelector('[aria-checked="true"]')?.textContent)?.id??'';
async function select(i:number,id:string){
  const row=await until(()=>{const x=rows()[i];return x&&!x.disabled?x:null;},'enabled answer row');
  const label=choices.find(c=>c.id===id)!.label;
  Array.from(row.querySelectorAll('button')).find(b=>b.textContent===label)!.click();
  await until(()=>answers.some(x=>x.item_id===items[i].id&&x.choice_id===id),'confirmed selection');
}
// The question map shows only on the last page, so tests walk there with "Keyingi".
async function toLast(){while(button('Keyingi')){button('Keyingi')!.click();await new Promise(r=>setTimeout(r,30));}}
async function check(){
  mount(1);await press('Testni boshlash');await press('Boshlash');
  await until(()=>find('0 / 35 javob'),'exam denominator');
  assert(document.querySelector('[role=timer]'),'timer missing');
  await toLast();
  const nav=await until(()=>Array.from(document.querySelectorAll('nav button')).find(x=>x.textContent==='33\u201335'),'33–35 navigation');
  assert(document.querySelectorAll('nav button').length===33,'wrong number of pages');
  (nav as HTMLButtonElement).click();
  await until(()=>document.querySelector('img[alt="Umumiy F(x) grafigi"]')?.getAttribute('src')?.startsWith('blob:'),'private graph');
  const large=await until(()=>{const img=document.querySelector<HTMLImageElement>('img[alt="Umumiy F(x) grafigi"]');return img?.naturalWidth===720?img:null;},'decoded wide graph');
  assert(large.getBoundingClientRect().width<=innerWidth,'wide graph overflows viewport');
  assert(document.querySelectorAll('img[alt="Umumiy F(x) grafigi"]').length===1,'duplicated graph');
  assert(document.querySelectorAll('.matching-exam-choices li').length===6,'shared A–F choices missing');
  assert(rows().length===3&&rows().every(r=>r.querySelectorAll('button').length===6),'wrong number of answer rows');
  assert(document.documentElement.scrollWidth<=innerWidth,'horizontal overflow');
  await select(0,choices[0].id);await select(1,choices[0].id);
  await until(()=>find('2 / 35 javob'),'independent repeated A');
  mount(2);await press('Testni davom ettirish');await until(()=>button('Keyingi'),'resumed exam');await toLast();
  const over=await until(()=>Array.from(document.querySelectorAll('nav button')).find(x=>x.textContent==='33\u201335'),'resume page');
  (over as HTMLButtonElement).click();
  await until(()=>rows().length===3,'resumed answers');
  assert(rows().map(picked).join(',')===[choices[0].id,choices[0].id,''].join(','),'wrong resumed choices');
  await press('Testni yakunlash');await until(()=>document.querySelector('.exam-modal .analysis-unlock-note')?.textContent===analysisUnlockLabel(groupClosesAt),'confirmation group cutoff');await press('Yakunlash');
  await until(()=>document.querySelector('dialog[open] .result-screen')?.textContent?.includes('2 / 35')&&document.querySelector('dialog[open] .result-kicker')?.textContent==='Test yakunlandi','confirmed result');
  assert(!document.querySelector('.matching-exam-block'),'terminal questions still visible');
  assert(document.querySelector('dialog[open] .analysis-unlock-note')?.textContent===analysisUnlockLabel(groupClosesAt),'result group cutoff');
  status='available';answers=[];expires=true;mount(3);await press('Testni boshlash');await press('Boshlash');
  await until(()=>document.querySelector('dialog[open] .result-kicker')?.textContent==='Test yakunlandi'&&status==='expired','automatic expiry');
  assert(!events.includes('client-calculated-score'),'unexpected local scoring');
  ordinaryMode=true;status='available';mount(4);await press('Testni boshlash');await press('Boshlash');
  await until(()=>find('0 / 1'),'ordinary screen');
  assert(document.querySelectorAll('input[type=radio]').length===4,'ordinary options changed');
  assert(!document.querySelector('.matching-exam-block'),'legacy shows matching controls');
}
check().then(()=>{document.body.dataset.fixture='pass';},error=>{document.body.dataset.fixture='fail';document.body.dataset.failure=String(error?.stack??error);});
