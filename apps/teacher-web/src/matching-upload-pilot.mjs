const format='mixed-v1', cap=256*1024;
const id=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const refuse=()=>{throw Error('Moslashtirish fayli bu sinov formatiga mos emas.');};
function checkTree(value){
  const todo=[[value,0]];
  while(todo.length){
    const [at,depth]=todo.pop();
    if(depth>32)refuse();
    if(at&&typeof at==='object'){
      if(at.type==='image')refuse();
      for(const [key,entry] of Object.entries(at)){
        if(['__proto__','constructor','prototype'].includes(key))refuse();
        todo.push([entry,depth+1]);
      }
    }
  }
}
export function parseMatchingUpload(bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>cap)refuse();
  let data;
  try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{refuse();}
  checkTree(data);
  if(!exact(data,['format','draft'])||data.format!==format||!data.draft||
     !Array.isArray(data.draft.rows)||data.draft.rows.length>200||
     !data.draft.rows.some(row=>row?.record?.type==='matching'))refuse();
  return JSON.stringify(data);
}
function visibleBlocks(v){
  if(!Array.isArray(v))refuse();
  return v.map(b=>{
    if(exact(b,['type','markdown'])&&b.type==='text'&&typeof b.markdown==='string')return b.markdown;
    if(exact(b,['type','latex','display'])&&b.type==='formula'&&typeof b.latex==='string')return b.latex;
    return refuse();
  });
}
function toView(out,target){
  if(!exact(out,['format','id','revision','draft'])||out.format!==format||out.id!==target||
    !Number.isSafeInteger(out.revision)||out.revision<0||!out.draft||typeof out.draft.title!=='string'||
    !Array.isArray(out.draft.rows)||out.draft.rows.length>200)refuse();
  const groups=out.draft.rows.filter(row=>row?.record?.type==='matching').map(({record:{group}})=>{
    if(!group||!Array.isArray(group.choices)||group.choices.length!==6||!Array.isArray(group.items)||group.items.length!==3)refuse();
    return {prompt:visibleBlocks(group.prompt_blocks),choices:group.choices.map((choice,i)=>{
      if(choice?.label!=='ABCDEF'[i])refuse();
      return {label:choice.label,text:visibleBlocks(choice.blocks)};
    }),items:group.items.map(item=>visibleBlocks(item.prompt_blocks))};
  });
  if(!groups.length)refuse();
  return {title:out.draft.title,groups};
}
export function createMatchingUpload({request,makeKey=()=>crypto.randomUUID()}){
  let raw=null,key=null,target=null,busy=false,attempted=false,disposed=false;
  function select(bytes){
    if(disposed||busy||(attempted&&!target))throw Error('Avval yuborilgan qoralamaning natijasini qayta tekshiring.');
    const body=parseMatchingUpload(bytes), next=makeKey();
    if(!id(next))refuse();
    raw=body;key=next;target=null;attempted=false;
  }
  async function run(){
    if(disposed||busy||(!raw&&!target))return;
    busy=true;
    try{
      if(!target){
        const priorUnknown=attempted;
        attempted=true;
        let out;
        try{out=await request('commands/importTest',JSON.parse(raw),key);}
        catch(error){
          if(!priorUnknown&&error?.uncertain!==true&&Number.isInteger(error?.status)&&error.status>=400&&error.status<500)attempted=false;
          throw error;
        }
        if(disposed)return;
        if(!exact(out,['format','id','revision'])||out.format!==format||!id(out.id)||out.revision!==0)refuse();
        target=out.id;raw=null;key=null;
      }
      const out=await request('commands/readDraft',{format,testId:target},makeKey());
      return disposed?undefined:toView(out,target);
    }finally{busy=false;}
  }
  return {select,run,dispose(){disposed=true;raw=null;key=null;target=null;},
    clear(){if(!busy&&(!attempted||target)){raw=null;key=null;target=null;attempted=false;}},
    state:()=>({ready:!!raw||!!target,created:!!target,busy,unconfirmed:attempted&&!target,dirty:!!raw})};
}
export function mountMatchingUploadPilot(form,{request}){
  const doc=form.ownerDocument,win=doc.defaultView,flow=createMatchingUpload({request});
  const node=(tag,value)=>{const el=doc.createElement(tag);if(value!==undefined)el.textContent=value;return el;};
  const panel=node('section'), heading=node('h3','Moslashtirish (sinov)');
  const help=node('p','JSON fayl: matn va formulalar. Rasm, tahrirlash, avtomatik saqlash va nashr qilish bu sinovda mavjud emas.');
  const file=node('input'),label=node('label','Moslashtirish JSON fayli'),submit=node('button','Yangi qoralama saqlash');
  const status=node('p'),view=node('div');
  file.type='file';file.accept='.json,application/json';label.append(file);
  submit.type='button';status.setAttribute('role','status');
  panel.append(heading,help,label,submit,status,view);form.after(panel);
  let count=0,closed=false,reading=false;
  const sync=()=>{
    const s=flow.state();
    file.disabled=reading||s.busy||s.unconfirmed;
    submit.disabled=reading||!s.ready||s.busy;
    submit.textContent=s.created?'Yana ochish':s.unconfirmed?'Xuddi shu yuborishni tekshirish':'Yangi qoralama saqlash';
  };
  file.onchange=async()=>{
    const one=++count, chosen=file.files?.[0];
    if(!chosen||flow.state().unconfirmed)return;
    reading=true;sync();
    try{
      if(!/\.json$/i.test(chosen.name)||chosen.size>cap)refuse();
      const bytes=new Uint8Array(await chosen.arrayBuffer());
      if(closed||count!==one)return;
      flow.select(bytes);view.replaceChildren();status.textContent='Yangi qoralama sifatida saqlashga tayyor.';
    }catch{
      if(!closed&&count===one){flow.clear();view.replaceChildren();status.textContent='JSON faylni tekshiring. Rasm qo‘shmang.';}
    }finally{if(!closed&&count===one){reading=false;sync();}}
  };
  submit.onclick=async()=>{
    const pending=flow.run();sync();
    try{
      const data=await pending;
      if(closed||!data)return;
      view.replaceChildren(node('h4',data.title));
      for(const group of data.groups){
        const box=node('div'),options=node('ul'),items=node('ol');
        for(const p of group.prompt)box.append(node('p',p));
        for(const option of group.choices)options.append(node('li',option.label+': '+option.text.join(' ')));
        for(const item of group.items)items.append(node('li',item.join(' ')));
        box.append(options,items);view.append(box);
      }
      status.textContent='Qoralama saqlandi va qayta ochildi. Formulalar manba matnida ko‘rsatiladi.';
    }catch{
      if(!closed)status.textContent=flow.state().created?'Qoralama yaratildi, lekin ochilmadi. Yana ochishni bosing.':
        flow.state().unconfirmed?'Natija tasdiqlanmadi. Shu yuborishni qayta tekshiring.':
        'Fayl qabul qilinmadi. Mazmunini tekshiring yoki boshqa fayl tanlang.';
    }finally{if(!closed)sync();}
  };
  const unload=event=>{if(reading||flow.state().dirty){event.preventDefault();event.returnValue='';}};
  win.addEventListener('beforeunload',unload);sync();
  return ()=>{closed=true;count++;flow.dispose();win.removeEventListener('beforeunload',unload);panel.remove();};
}
