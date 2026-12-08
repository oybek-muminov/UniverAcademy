// Local UI boundary. Mount only after the signed-in Owner and server capability have been verified.
export function createOwnerMathCatalogPanel(doc,{enabled=false,addSubject,isCurrent,signal,makeKey=()=>crypto.randomUUID()}={}) {
  if(enabled!==true||typeof addSubject!=='function'||typeof isCurrent!=='function'||!signal||signal.aborted||!isCurrent())return null;
  const el=(tag,text)=>{const node=doc.createElement(tag);node.textContent=text;return node;};
  const button=(name)=>{const node=el('button',name);node.type='button';return node;};
  const section=doc.createElement('section');section.className='owner-card';
  const status=el('p','');status.setAttribute('role','status');
  const start=button('Matematika fanini qo‘shish'),confirm=button('Qo‘shishni tasdiqlash'),cancel=button('Bekor qilish');
  const controls=doc.createElement('div');controls.append(confirm,cancel);controls.hidden=true;
  section.append(el('h2','Fanlar'),el('p','Bu amal Matematika fanini katalogga qo‘shadi. Ustoz yoki guruh tayinlamaydi.'),start,status,controls);
  let key=null,busy=false,finished=false,uncertain=false;
  const active=()=>!signal.aborted&&isCurrent();
  const sync=()=>{start.disabled=busy||finished||Boolean(key);confirm.disabled=busy;cancel.disabled=busy||uncertain;};
  start.onclick=()=>{if(!active()||busy||finished||key)return;key=makeKey();controls.hidden=false;status.textContent='Matematika fanini qo‘shishni tasdiqlang.';sync();confirm.focus();};
  cancel.onclick=()=>{if(!active()||busy||uncertain)return;key=null;controls.hidden=true;status.textContent='Bekor qilindi.';sync();start.focus();};
  confirm.onclick=async()=>{
    if(!active()||busy||finished||!key)return;
    busy=true;sync();status.textContent='Matematika fani qo‘shilmoqda.';
    try{
      const result=await addSubject({subjectId:'math',title:'Matematika'},key);
      if(!active())return;
      if(result?.subjectId!=='math'||result?.title!=='Matematika')throw new Error('unexpected response');
      finished=true;controls.hidden=true;status.textContent='Matematika fani qo‘shildi.';
    }catch(error){
      if(!active())return;
      if(error?.code==='SUBJECT_ALREADY_EXISTS'){
        finished=true;controls.hidden=true;status.textContent='Matematika katalogda allaqachon mavjud.';
      }else if(error?.status===401||error?.status===403||error?.status===404){
        finished=true;controls.hidden=true;status.textContent='Fan qo‘shish hozir mavjud emas.';
      }else{
        uncertain=true;
        status.textContent='Natija tasdiqlanmadi. Shu amalni qayta tekshirish uchun yana tasdiqlang.';
      }
    }finally{busy=false;if(active())sync();}
  };
  signal.addEventListener('abort',()=>section.remove(),{once:true});
  return section;
}
