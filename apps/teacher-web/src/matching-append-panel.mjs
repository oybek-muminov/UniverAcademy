const format='mixed-v1';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const letters=[...'ABCDEF'];
function fail(message){throw Error(message);}
const blocks=(text,formula='')=>[
  ...(text.trim()?[{type:'text',markdown:text.trim()}]:[]),
  ...(formula.trim()?[{type:'formula',latex:formula.trim(),display:'block'}]:[]),
];
export function createMatchingAppendFlow({request,upload,publishEnabled=false,removeEnabled=false,makeKey=()=>crypto.randomUUID()}){
  let target,pending,busy=false,disposed=false,receipt,publishRequest,publishReady,published,removeRequest;
  const check=()=>{if(disposed)fail('Oyna yopildi.');};
  const next=()=>{const value=makeKey();if(!uuid(value))fail('So‘rovni boshlashda xato.');return value;};
  const read=async id=>{
    const data=await request('commands/readDraft',{format,testId:id},next());
    check();
    if(data?.format!==format||data.id!==id||!Number.isSafeInteger(data.revision)||data.revision<0||
       !Array.isArray(data.draft?.rows)||data.draft.grading_config?.individual_enabled!==false)
      fail('Qoralamani ochib bo‘lmadi yoki uning baholash turi mos emas.');
    return data;
  };
  const lastBlock=data=>{const rows=data.draft.rows,last=rows.at(-1);return rows.length>1&&last?.record?.type==="matching"&&uuid(last.id)?last.id:undefined;};
  async function open(id){
    check();
    if(busy||pending||!uuid(id))return;
    busy=true;
    try{const data=await read(id);target={id,revision:data.revision,lastMatching:lastBlock(data)};receipt=null;
      publishReady=data.draft.rows.some(row=>row.record?.type==='matching')?data.revision:undefined;}
    finally{busy=false;}
  }
  async function save(form){
    check();
    if(!target||busy||publishRequest||removeRequest||published)return;
    busy=true;
    try{
      if(receipt){
        const data=await read(target.id);
        if(data.revision<receipt.revision||!data.draft.rows.some(row=>row.id===receipt.groupId&&row.record?.type==='matching'))
          fail('Saqlangan blokni hali o‘qib bo‘lmadi.');
        publishReady=data.revision;target.lastMatching=lastBlock(data);
        const {firstNumber,lastNumber}=receipt;
        return {firstNumber,lastNumber};
      }
      if(!pending){
        const common=blocks(form.prompt,form.formula), choices=form.choices.map((text,i)=>({id:next(),label:letters[i],blocks:blocks(text)}));
        const items=form.items.map((item,i)=>({id:next(),position:i+1,prompt_blocks:blocks(item.text),correct_choice_id:choices[letters.indexOf(item.answer)]?.id}));
        if(!common.length||choices.length!==6||items.length!==3||choices.some(c=>!c.blocks.length)||
           items.some(i=>!i.prompt_blocks.length||!i.correct_choice_id))fail('Umumiy shart, olti variant va uchta savol javobini to‘ldiring.');
        const group={type:'matching',version:1,id:next(),prompt_blocks:common,choices,items};
        const input={format,testId:target.id,expectedRevision:target.revision,group};
        const key=next();
        if(form.graph){
          if(typeof upload!=='function'||form.graph.size>2*1024*1024||
             !(form.graph.type==='image/png'||!form.graph.type&&/\.png$/i.test(form.graph.name)))
            fail('2 MB gacha PNG grafik tanlang.');
          if(typeof form.alt!=='string'||!form.alt.trim()||[...form.alt.trim()].length>1000)fail('Grafikning qisqa tavsifini yozing.');
          const asset_id=await upload(form.graph);
          check();
          if(!uuid(asset_id))fail('Grafikni yuklab bo‘lmadi.');
          common.push({type:'image',asset_id,alt:form.alt.trim()});
        }
        pending={body:JSON.stringify(input),key,groupId:group.id};
      }
      let response;
      try{response=await request('commands/appendMatching',JSON.parse(pending.body),pending.key);}
      catch(error){
        if(!pending.unknown&&error?.uncertain!==true&&Number.isInteger(error?.status)&&error.status>=400&&error.status<500){
          // Keep the uploaded asset and exact body. A stale result requires a deliberate, fresh open.
          pending.rejected=true;
          if(error.status===409) pending.stale=true;
        }else pending.unknown=true;
        throw error;
      }
      check();
      const {firstNumber,lastNumber}=response??{};
      if(response?.format!==format||response.id!==target.id||response.revision!==target.revision+1||
         !Number.isSafeInteger(firstNumber)||firstNumber<1||lastNumber!==firstNumber+2){
        pending.unknown=true;
        fail('Server javobi tasdiqlanmadi.');
      }
      receipt={revision:response.revision,groupId:pending.groupId,firstNumber,lastNumber};
      pending=undefined;
      const data=await read(target.id);
      if(data.revision<receipt.revision||!data.draft.rows.some(row=>row.id===receipt.groupId&&row.record?.type==='matching'))
        fail('Saqlangan blokni hali o‘qib bo‘lmadi.');
      publishReady=data.revision;target.lastMatching=lastBlock(data);
      return {firstNumber,lastNumber};
    }finally{busy=false;}
  }
  async function remove(){
    check();
    if(removeEnabled!==true||!target?.lastMatching||busy||pending||publishRequest||published)return;
    busy=true;
    try{
      removeRequest??={key:next(),body:Object.freeze({format,testId:target.id,expectedRevision:publishReady??target.revision,groupId:target.lastMatching}),unknown:false};
      let result;
      try{result=await request("commands/removeMatching",removeRequest.body,removeRequest.key);}
      catch(error){
        if(!removeRequest.unknown&&error?.uncertain!==true&&Number.isInteger(error?.status)&&error.status>=400&&error.status<500){
          removeRequest=undefined;target.lastMatching=undefined;
        }else removeRequest.unknown=true;
        throw error;
      }
      check();
      const sent=removeRequest.body;
      if(!result||Object.keys(result).sort().join(",")!=="format,groupId,id,revision"||result.format!==format||
        result.id!==sent.testId||result.groupId!==sent.groupId||result.revision!==sent.expectedRevision+1){
        removeRequest.unknown=true;fail("Server javobi tasdiqlanmadi.");
      }
      removeRequest.unknown=true;
      const data=await read(sent.testId);
      if(data.revision<result.revision||data.draft.rows.some(row=>row.id===sent.groupId))fail("O‘chirishni qayta tekshiring.");
      target={id:sent.testId,revision:data.revision,lastMatching:lastBlock(data)};
      publishReady=data.draft.rows.some(row=>row.record?.type==="matching")?data.revision:undefined;
      removeRequest=undefined;receipt=undefined;
      return true;
    }finally{busy=false;}
  }
  async function publish(){
    check();
    if(publishEnabled!==true||!target||busy||pending||removeRequest||published||!Number.isSafeInteger(publishReady))return;
    busy=true;
    try{
      publishRequest??={body:Object.freeze({format,testId:target.id,expectedRevision:publishReady}),key:next(),unknown:false};
      let result;
      try{result=await request('commands/publishMatching',publishRequest.body,publishRequest.key);}
      catch(error){
        if(!publishRequest.unknown&&error?.uncertain!==true&&Number.isInteger(error?.status)&&error.status>=400&&error.status<500){
          publishRequest=undefined;
          publishReady=undefined;
        }else publishRequest.unknown=true;
        throw error;
      }
      check();
      if(!result||Object.keys(result).sort().join(',')!=='format,id,questionCount,revision,status'||
         result.format!==format||result.id!==target.id||result.revision!==publishReady+1||result.status!=='published'||
         !Number.isInteger(result.questionCount)||result.questionCount<3||result.questionCount>600){
        publishRequest.unknown=true;
        fail('Nashr javobi tasdiqlanmadi.');
      }
      published=true;publishRequest=undefined;
      return {questionCount:result.questionCount};
    }finally{busy=false;}
  }
  return {open,save,publish,remove,state:()=>({target:target?.id,busy,pending:!!pending,stale:!!pending?.stale,rejected:!!pending?.rejected,receipt:!!receipt,canPublish:publishEnabled===true&&Number.isSafeInteger(publishReady)&&!pending&&!published,
      publishing:!!publishRequest,published:!!published,removing:!!removeRequest,
      canRemove:removeEnabled===true&&!!target?.lastMatching&&!pending&&!publishRequest&&!published}),
    reset(){check();if(!busy&&!publishRequest&&!removeRequest&&(!pending||pending.rejected)){target=undefined;pending=undefined;receipt=undefined;publishReady=undefined;published=false;return true;}return false;},
    dispose(){disposed=true;target=undefined;pending=undefined;receipt=undefined;}};
}

export function mountMatchingAppend(anchor,{request,upload,canTarget,onSaved,publishEnabled=false,removeEnabled=false}){
  const doc=anchor.ownerDocument,win=doc.defaultView,flow=createMatchingAppendFlow({request,upload,publishEnabled,removeEnabled});
  const node=(tag,text)=>{const e=doc.createElement(tag);if(text)e.textContent=text;return e;};
  const trigger=node('button','Moslashtirish bloki qo‘shish');trigger.type='button';trigger.hidden=true;
  const form=node('form');form.hidden=true;form.append(node('h3','Moslashtirish bloki'));
  const fields=node('fieldset');
  const field=(title,tag='input')=>{const l=node('label',title),e=node(tag);l.append(e);fields.append(l);return e;};
  const prompt=field('Umumiy shart','textarea'),formula=field('Umumiy formula (LaTeX, ixtiyoriy)');
  const graph=field('Umumiy grafik (PNG, ixtiyoriy)');graph.type='file';graph.accept='image/png,.png';
  const alt=field('Grafikning qisqa tavsifi');
  const choices=letters.map(label=>field('Variant '+label));
  const items=[1,2,3].map(i=>{
    const text=field(i+'-band','textarea'),answer=field(i+'-bandning to‘g‘ri javobi','select');
    for(const label of [' ',...letters]){const option=node('option',label===' '?'Tanlang':label);option.value=label.trim();answer.append(option);}
    return {text,answer};
  });
  const submit=node('button','Blokni qoralamaga qo‘shish'),close=node('button','Yopish'),status=node('p');
  submit.type='submit';close.type='button';status.setAttribute('role','status');
  const publish=node('button','Butun imtihonni nashr qilish');publish.type='button';publish.hidden=true;
  const remove=node('button','Oxirgi A–F blokini olib tashlash');remove.type='button';remove.hidden=true;
  const note=removeEnabled&&!publishEnabled?node('p','A–F blokini qoralamaga saqlash mumkin. A–F imtihonini nashr qilish bu yerda hali yoqilmagan.'):null;
  if(note)form.append(note);
  form.append(fields,submit,publish,remove,close,status);anchor.after(trigger,form);
  let id,opening,disposed=false;
  function sync(){
    const s=flow.state(),same=!!id&&canTarget(id)&&s.target===id;
    trigger.hidden=!id||!canTarget(id)||same;
    trigger.disabled=s.busy||!!s.pending||!!s.receipt||!!opening;
    form.hidden=!(same||(!!opening&&opening===id));
    fields.disabled=s.busy||s.pending||s.receipt;
    submit.disabled=!same||s.busy||s.rejected;
    close.disabled=s.busy||(s.pending&&!s.rejected)||s.publishing||s.removing;
    fields.disabled||=s.publishing||s.published||s.removing;
    submit.disabled||=s.publishing||s.published||s.removing;
    publish.hidden=!s.canPublish;publish.disabled=!same||s.busy||s.removing;
    remove.hidden=!s.canRemove;remove.disabled=!same||s.busy;
    remove.textContent=s.removing?"Olib tashlashni qayta tekshirish":"Oxirgi A–F blokini olib tashlash";
    publish.textContent=s.publishing?'Shu nashrni qayta tekshirish':'Butun imtihonni nashr qilish';
    submit.textContent=s.receipt?'Saqlangan blokni qayta tekshirish':s.pending?'Shu yuborishni qayta tekshirish':'Blokni qoralamaga qo‘shish';
  }
  trigger.onclick=async()=>{
    if(disposed||opening||!id||!canTarget(id)||!flow.reset())return;
    const selected=id;opening=id;form.reset();status.textContent='Qoralama ochilmoqda…';sync();
    try{await flow.open(selected);if(!disposed)status.textContent='Umumiy shartni va uch bandni kiriting.';}
    catch(error){if(!disposed){status.textContent=error.message;trigger.title=error.message;}}
    finally{opening=undefined;if(!disposed)sync();}
  };
  close.onclick=()=>{if(flow.reset()){form.reset();status.textContent='';sync();}};
  form.onsubmit=async event=>{
    event.preventDefault();
    if(disposed||!id||!canTarget(id)||flow.state().target!==id)return;
    const selected=id;
    const work=flow.save({prompt:prompt.value,formula:formula.value,graph:graph.files?.[0],alt:alt.value,
      choices:choices.map(x=>x.value),items:items.map(i=>({text:i.text.value,answer:i.answer.value}))});
    status.textContent='Tekshirilmoqda…';sync();
    try{
      const result=await work;if(disposed||!result)return;
      status.textContent=result.firstNumber+'–'+result.lastNumber+'-savollar shu qoralamaga qo‘shildi.';
      onSaved?.(selected);
    }catch(error){if(!disposed)status.textContent=flow.state().stale?
      'Qoralama o‘zgargan. Oynani yoping va qayta oching. Yuklangan grafik testga biriktirilmadi.':
      (error.message||'Blokni saqlab bo‘lmadi.');}
    finally{if(!disposed)sync();}
  };
  remove.onclick=async()=>{
    if(disposed||!id||!canTarget(id)||flow.state().target!==id||!flow.state().canRemove)return;
    if(!flow.state().removing&&!win.confirm("Faqat oxirgi A–F bloki olib tashlansinmi? Oddiy savollar o‘zgarmaydi."))return;
    const selected=id,work=flow.remove();sync();
    try{if(await work&&!disposed){form.reset();status.textContent="Oxirgi A–F bloki olib tashlandi.";onSaved?.(selected);}}
    catch(error){if(!disposed)status.textContent=error.message||"Blokni olib tashlab bo‘lmadi.";}
    finally{if(!disposed)sync();}
  };
  publish.onclick=async()=>{
    if(disposed||!id||!canTarget(id)||flow.state().target!==id||!flow.state().canPublish)return;
    if(!flow.state().publishing&&!win.confirm('Saqlangan imtihonning barcha savollarini bitta nusxa qilib nashr qilasizmi?'))return;
    const selected=id,work=flow.publish();sync();
    try{
      const result=await work;if(disposed||!result)return;
      status.textContent=result.questionCount+' ta savol bitta imtihon sifatida nashr qilindi.';
      onSaved?.(selected);
    }catch(error){if(!disposed)status.textContent=error.message||'Imtihonni nashr qilib bo‘lmadi.';}
    finally{if(!disposed)sync();}
  };
  const unload=event=>{const s=flow.state();if(s.busy||s.pending||s.publishing||s.removing){event.preventDefault();event.returnValue='';}};
  win.addEventListener('beforeunload',unload);
  return {setTarget(value){id=value;sync();},hasTarget(value){return !!value&&(opening===value||flow.state().target===value);},
    dispose(){disposed=true;flow.dispose();win.removeEventListener('beforeunload',unload);trigger.remove();form.remove();}};
}
