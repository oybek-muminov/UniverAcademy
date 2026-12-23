import {showStudentView} from '../../../teacher-web/local-pilot/rich-editor.mjs';
import {mountTeacherWorkspace} from '../../../teacher-web/src/workspace.mjs';
import markup from '../../../teacher-web/src/workspace.html?raw';
import '../../../teacher-web/local-pilot/styles.css';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const title='Synthetic matching test', groups=[
  {id:id(1),name:'Fizika 01',subjectId:'physics',status:'active',members:[]},
  {id:id(2),name:'Boshqa fan',subjectId:'math',status:'active',members:[]},
  {id:id(3),name:'Ikkinchi fizika',subjectId:'physics',status:'active',members:[]},
];
const groupId=groups[0].id,testId=id(4),normalId=id(5),now=Date.now();
const attempts=[], assignments=[];
let serverReady=false, dispose;
const $=x=>document.getElementById(x.replace(/^#/,''));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function assert(ok,message){if(!ok)throw Error(message);}
async function until(fn,label){for(let i=0;i<180;i++){const x=fn();if(x)return x;await sleep(30);}throw Error(label+': '+$('#problem')?.textContent+' | identity: '+$('identity-name')?.textContent);}
function mount(clientReady){
  dispose?.();
  const root=document.getElementById('root');root.innerHTML=markup;
  assert($('identity-name')&&$('problem'),'fixture markup not mounted: '+root.innerHTML.slice(0,120));
  dispose=mountTeacherWorkspace(root,{matchingAssignmentEnabled:clientReady,
    readDashboard:async()=>({name:'Synthetic teacher',groups,results:[],assignments:[...assignments],
      subjects:[{id:'physics',title:'Fizika'},{id:'math',title:'Matematika'}],
      ...(serverReady?{matchingAssignmentEnabled:true}:{}),
      tests:[{id:testId,title,status:'published',format:'mixed-v1',publicationRevision:9,questionCount:35,duration_seconds:300,subjectId:'physics'},
        {id:normalId,title:'Old four choices',status:'published',questionCount:1,duration_seconds:60,subjectId:'physics'}]}),
    request:async (path,body,key)=>{
      if(path==='commands/previewTest'){if(!body.withAnswers)return {title:'Sinov ko‘rinishi',questions:[]};const block=text=>[{type:'text',markdown:text}];const choice=n=>({id:id(n),blocks:block('Variant '+n)});return {title:'Sinov test',answers:{[id(50)]:[id(52)],[id(60)]:[id(62)]},rows:[{record:{id:id(50),prompt_blocks:block('Oddiy savol'),options:[choice(51),choice(52),choice(53),choice(54)]}},{record:{type:'matching',group:{prompt_blocks:block('Moslashtiring'),choices:[{...choice(61),label:'A'},{...choice(62),label:'B'}],items:[{id:id(60),prompt_blocks:block('Band')}]}}}]};}
      attempts.push({path,body,key});
      const opensAt=body.startsAt??now, result={id:id(30+attempts.length),testId:body.testId,groupId:body.groupId,
        title:body.testId===testId?title:'Old four choices',opensAt,closesAt:opensAt+60000,timezone:'Asia/Tashkent'};
      if(path==='commands/assignMatching'){
        const response={format:'mixed-v1',publicationRevision:9,...result};
        if(attempts.length===1)return {...response,groupId:groups[1].id};
        assignments.push(response);
        return response;
      }
      assert(path==='commands/assignTest','unexpected teacher route');assignments.push(result);return result;
    },
    readAvailableStudents:async()=>({students:[{name:'Synthetic ungrouped',univeracademy_id:'1234567890'}],nextCursor:null}),mountTeacherEditor:()=>({dispose(){}}),
    renderBlocks(target,blocks){for(const block of blocks)target.append(document.createTextNode(block.markdown??''));},showStudentView,inviteLink(){return '#';},sentMessage(){return '';},
  });
}
async function openPublished(){
  await until(()=>$('#identity-name')?.textContent==='Synthetic teacher','dashboard');
  document.querySelector('a[href="#testlar"]').click();$('#tab-published').click();
  await until(()=>$('#saved-test').value===testId,'published A-F');
}
async function check(){
  mount(true);await until(()=>$('#identity-name')?.textContent==='Synthetic teacher','dashboard');
  assert(getComputedStyle(document.body).backgroundColor==='rgb(244, 246, 248)'&&getComputedStyle(document.body).backgroundImage==='none','neutral page background');
  assert(getComputedStyle(document.querySelector('.card')).backgroundColor==='rgb(255, 255, 255)'&&getComputedStyle(document.querySelector('.card')).backdropFilter==='none','opaque white cards, no blur');
  assert(getComputedStyle(document.querySelector('.logo')).backgroundColor==='rgb(17, 47, 37)','brand accent');
  if(innerWidth<=860){
    const nav=document.querySelector('.bottom-nav');
    assert(getComputedStyle(document.querySelector('.sidebar')).display==='none','mobile upper heading still shown');
    assert(Math.abs(nav.getBoundingClientRect().bottom-innerHeight)<=2,'bottom navigation not flush');
    assert([...document.querySelectorAll('#home-stats > button')].filter(n=>getComputedStyle(n).display!=='none').length===4,'mobile dashboard shows four clickable cards');
    nav.querySelector('a[href="#guruhlar"]').click();assert(getComputedStyle($('#group-detail')).display==='none','mobile opens group list');
    document.querySelector('#group-list button').click();assert(getComputedStyle(nav).display==='none'&&getComputedStyle($('#group-detail')).display!=='none','group details full screen');
    $('#group-tests-tab').click();assert(!$('#group-tests-panel').hidden&&$('#group-students-panel').hidden,'group tabs');
    $('#group-back').click();assert(getComputedStyle(nav).display!=='none','group back');
    nav.querySelector('a[href="#testlar"]').click();
    assert(getComputedStyle($('#testlar')).animationName==='ua-screen-enter','page transition missing');
    assert(getComputedStyle($('#mode-file')).display==='none'&&!$('#file-card').hidden,'file mode starts open');
    $('#mode-manual').click();
    assert(getComputedStyle(nav).display==='none'&&$('#editor-card').getBoundingClientRect().height>=innerHeight-2,'editor is not full screen');
    $('#editor-back').click();
    assert(getComputedStyle(nav).display!=='none'&&$('#new-editor-slot').hidden,'editor back not restored');
  }
  const navAll=document.querySelector(innerWidth<=860?'.bottom-nav':'.sidebar');
  navAll.querySelector('a[href="#guruhlar"]').click();
  assert(getComputedStyle($('#group-detail')).display==='none','group overview has no detail');
  document.querySelector('#group-list button').click();
  assert(getComputedStyle($('#group-list-pane')).display==='none'&&getComputedStyle(navAll).display==='none','group opens dedicated page on all widths');
  $('#group-back').click();
  assert(getComputedStyle($('#group-list-pane')).display!=='none'&&getComputedStyle(navAll).display!=='none','group list restored');
  navAll.querySelector('a[href="#natijalar"]').click();
  assert(getComputedStyle($('#result-detail')).display==='none','results initially cards only');
  document.querySelector('#result-cards button').click();
  assert(getComputedStyle($('#result-cards')).display==='none'&&getComputedStyle(navAll).display==='none','results dedicated page on all widths');
  $('#result-back').click();
  assert(getComputedStyle($('#result-cards')).display!=='none'&&getComputedStyle(navAll).display!=='none','result cards restored');
  await openPublished();
  assert($('#assign-form').hidden&&$('#assignment-info').textContent.includes('yoqilmagan'),'server capability fence');
  serverReady=true;mount(false);await openPublished();
  assert($('#assign-form').hidden&&attempts.length===0,'client capability fence');
  mount(true);await openPublished();
  assert(!$('#assign-form').hidden&&$('#view-saved').hidden&&!$('#test-delete').hidden,'typed panel availability and existing delete action');
  assert([...$('#assignment-group').options].every(opt=>opt.value!==groups[1].id),'incorrect subject groups');
  $('#view-answers').click();await until(()=>$('#preview-content').querySelector('.answer-correct'),'teacher answers');
  assert($('#preview-content').textContent.includes('Oddiy savol'),'question view');
  assert(!$('#preview-content').textContent.includes('Moslashtiring'),'one question page');
  document.querySelector('.teacher-exam-nav button:last-child').click();assert($('#preview-content').textContent.includes('Moslashtiring')&&document.querySelector('.answer-correct').textContent==='B','matching answer');
  $('#close-preview').click();
  const schedule=document.querySelector('[name=start-mode][value=scheduled]');schedule.click();
  const startsAt=Math.floor((Date.now()+120*60000)/60000)*60000;
  $('#assignment-start').value=new Date(startsAt+5*3600000).toISOString().slice(0,16);
  await until(()=>!$('#assignment-start').disabled,'schedule enabled');
  $('#assign-form').requestSubmit();
  await until(()=>$('#problem').textContent.includes('tasdiqlanmadi'),'reject mismatched receipt');
  assert(!$('#notice').textContent,'false success after mismatched receipt');
  $('#assign-form').requestSubmit();
  await until(()=>$('#assignment-info').textContent.includes(groups[0].name),'assigned list updated');
  assert(attempts.length===2&&attempts[0].key===attempts[1].key,'retry must reuse key');
  assert(JSON.stringify(attempts[0].body)===JSON.stringify(attempts[1].body),'retry body changed');
  const sent=attempts[1].body;
  assert(attempts[1].path==='commands/assignMatching'&&sent.testId===testId&&sent.groupId===groupId&&
    sent.format==='mixed-v1'&&sent.expectedRevision===9&&sent.startsAt===startsAt,'typed scheduled assignment mismatch');
  assert([...$('#assignment-group').options].every(opt=>opt.value!==groupId),'already assigned group not removed');
  $('#saved-test').value=normalId;$('#saved-test').dispatchEvent(new Event('change',{bubbles:true}));
  assert($('#view-saved').hidden&&!$('#view-answers').hidden,'one visible preview action');
  $('#view-answers').click();await until(()=>$('#student-dialog').open,'preview opened');
  const preview=$('student-dialog');const rect=preview.getBoundingClientRect();
  assert(Math.abs(rect.height-innerHeight)<=2&&Math.abs(rect.width-innerWidth)<=2,'preview not full screen');
  assert(getComputedStyle(document.querySelector('.bottom-nav')).display==='none','preview navigation still present');
  $('#close-preview').click();assert(!preview.open,'preview close');
  document.querySelector('[name=start-mode][value=now]').click();
  $('#assign-form').requestSubmit();
  await until(()=>attempts.length===3,'legacy assignment');
  assert(attempts[2].path==='commands/assignTest'&&attempts[2].body.format===undefined&&
    attempts[2].body.expectedRevision===undefined,'legacy route changed');
}
check().then(()=>{document.body.dataset.fixture='pass';},error=>{document.body.dataset.fixture='fail';document.body.dataset.failure=String(error?.stack??error);});
