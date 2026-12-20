export type FeedbackCategory = 'problem'|'suggestion'|'other';
export type FeedbackPayload = {category:FeedbackCategory;message:string};
export type FeedbackSender = (value:FeedbackPayload,key:string)=>Promise<{id:string}>;
export function mountFeedbackCard(host:HTMLElement,send:FeedbackSender,signal?:AbortSignal,options:{errorReport?:boolean}={}):()=>void {
  const doc=host.ownerDocument;
  const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string)=>{const node=doc.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const card=el('section');card.className='card feedback-card';card.setAttribute('aria-label','Fikr bildirish');
  const open=el('button',options.errorReport?'Muammo haqida xabar berish':'Fikr bildirish');open.type='button';open.className='secondary';open.setAttribute('aria-expanded','false');open.setAttribute('aria-haspopup','dialog');
  const dialog=el('dialog');dialog.className='feedback-dialog';dialog.setAttribute('aria-label','Fikr bildirish');dialog.setAttribute('aria-modal','true');
  // Shared by the React Mini App and the plain JavaScript teacher cabinet.
  Object.assign(dialog.style,{position:'fixed',inset:'0',margin:'auto',width:'min(calc(100% - 24px), 440px)',maxWidth:'none',maxHeight:'calc(100% - 24px)',padding:'20px',border:'1px solid #d2ddcc',borderRadius:'20px',color:'#192e28',background:'#fff',boxSizing:'border-box',overflowY:'auto',overscrollBehavior:'contain',zIndex:'1000'});
  const heading=el('header');Object.assign(heading.style,{display:'flex',alignItems:'center',justifyContent:'space-between',gap:'12px',marginBottom:'12px'});
  const title=el('strong',options.errorReport?'Muammo haqida xabar berish':'Fikr bildirish');
  const close=el('button','×');close.type='button';close.className='secondary';close.setAttribute('aria-label','Oynani yopish');Object.assign(close.style,{width:'42px',height:'42px',flex:'none',padding:'0',fontSize:'24px',lineHeight:'1',borderRadius:'50%'});
  heading.append(title,close);
  const form=el('form');form.hidden=true;
  const hint=el('p','Muammo yoki taklifingizni yozing. Parol, tasdiqlash kodi yoki boshqa maxfiy ma’lumotlarni kiritmang.');
  const label=el('label','Murojaat turi');const kind=el('select');kind.name='category';
  for(const [value,text] of [['problem','Muammo'],['suggestion','Taklif'],['other','Boshqa fikr']]){const option=el('option',text);option.value=value;kind.append(option);}
  label.append(kind);
  const messageLabel=el('label','Fikringiz');const message=el('textarea');message.required=true;message.maxLength=options.errorReport?900:1000;message.rows=4;message.name='message';message.style.width='100%';messageLabel.append(message);
  const sendBtn=el('button','Yuborish');sendBtn.type='submit';sendBtn.className='primary';
  const cancel=el('button','Bekor qilish');cancel.type='button';cancel.className='secondary';
  const buttons=el('div');buttons.className='actions';buttons.append(sendBtn,cancel);
  const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const receipt=el('p');receipt.setAttribute('role','status');receipt.setAttribute('aria-live','polite');
  form.append(hint,...(options.errorReport?[]:[label]),messageLabel,buttons,status);dialog.append(heading,form);card.append(open,dialog,receipt);host.append(card);
  let busy=false,removed=false,payloadKey='',key='';
  const alive=()=>!removed&&!signal?.aborted&&card.isConnected;
  let priorOverflow:string|undefined;
  const toggle=(visible:boolean)=>{
    if(visible){
      if(dialog.open)return;
      priorOverflow=doc.body.style.overflow;doc.body.style.overflow='hidden';
      form.hidden=false;open.setAttribute('aria-expanded','true');
      if(typeof dialog.showModal==='function')dialog.showModal();
      else{dialog.setAttribute('open','');dialog.style.boxShadow='0 0 0 100vmax rgb(18 39 26 / 70%)';}
      message.focus();
    }else{
      if(dialog.open){if(typeof dialog.close==='function')dialog.close();else dialog.removeAttribute('open');}
      form.hidden=true;open.setAttribute('aria-expanded','false');
      if(priorOverflow!==undefined){doc.body.style.overflow=priorOverflow;priorOverflow=undefined;}
      if(alive())open.focus();
    }
  };
  open.onclick=()=>{if(!alive())return;receipt.textContent='';status.textContent='';toggle(true);};
  const dismiss=()=>{if(busy)return;message.value='';key='';payloadKey='';status.textContent='';toggle(false);};
  close.onclick=cancel.onclick=dismiss;
  dialog.oncancel=event=>{event.preventDefault();dismiss();};
  form.onsubmit=async event=>{
    event.preventDefault();if(busy||!alive()||!dialog.open)return;
    const value={category:kind.value as FeedbackCategory,message:message.value.trim()};
    if(!value.message){status.textContent='Fikringizni yozing.';return;}
    const signature=JSON.stringify(value);if(signature!==payloadKey){key=crypto.randomUUID();payloadKey=signature;}
    busy=true;sendBtn.disabled=cancel.disabled=close.disabled=kind.disabled=message.disabled=true;status.textContent='Yuborilmoqda.';
    try{
      const result=await send(value,key);
      if(!alive())return;
      if(!result||typeof result.id!=='string'||!result.id)throw Error('Unconfirmed feedback');
      receipt.textContent='Fikringiz yuborildi. Rahmat!';status.textContent='';message.value='';key='';payloadKey='';toggle(false);
    }catch(error){
      if(!alive())return;
      const code=(error as {code?:unknown;status?:unknown})?.code,statusCode=(error as {status?:unknown})?.status;
      status.textContent=code==='INIT_DATA_EXPIRED'||code==='INIT_DATA_INVALID'||code==='FEEDBACK_LINK_REQUIRED'?'Telegram botida /start orqali kabinetni yangidan ochib urinib ko‘ring.':code==='FEEDBACK_LIMIT'||statusCode===429?'Murojaatlar chegarasi tugadi. Keyinroq qayta urinib ko‘ring.':'Fikr yuborilgani tasdiqlanmadi. Qayta urining.';
    }finally{busy=false;sendBtn.disabled=cancel.disabled=close.disabled=kind.disabled=message.disabled=false;}
  };
  const cleanup=()=>{removed=true;toggle(false);message.value='';payloadKey='';key='';card.remove();};
  signal?.addEventListener('abort',cleanup,{once:true});
  return ()=>{signal?.removeEventListener('abort',cleanup);cleanup();};
}
