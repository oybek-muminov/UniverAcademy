// Separate instance of the existing Durable Object class, named bot-confirm:<id>.
// No polling, DB lookups, user messages or login-menu state are touched.
// Only confirmed receipts are deleted; an ambiguous send is never repeated.
const key='botConfirm:state',TTL=180000,RETRY=60000,DEADLINE=47*3600000;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const pattern=/^uac1_(\d{13})_[a-f0-9]{32}_[a-f0-9]{64}$/;
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,'0')).join('');

export function confirmationInput(input,now,{finish=false}={}){
  if(!input||typeof input!=='object'||Object.keys(input).sort().join(',')!=='start_param,telegram_user_id'||!positive(input.telegram_user_id)||typeof input.start_param!=='string')throw Error('INVALID_BOT_CONFIRMATION');
  const match=pattern.exec(input.start_param),expires=match?Number(match[1]):0;
  if(!match||!positive(expires)||(!finish&&(expires<=now||expires>now+TTL)))throw Error('INVALID_BOT_CONFIRMATION');
  return {chatId:input.telegram_user_id,token:input.start_param,expires};
}

export class BotConfirmationCleanup {
  constructor(storage,deliver,now=Date.now){Object.assign(this,{storage,deliver,now});}
  async load(){return await this.storage.get(key)||{seen:[],receipts:[]};}
  async save(s){
    const next=s.receipts.map(r=>r.next);
    await this.storage.transaction(async tx=>{
      await tx.put(key,s);
      if(next.length)await tx.setAlarm(Math.max(this.now()+1000,Math.min(...next)));
      else await tx.deleteAlarm();
    });
  }
  async send(input){
    const at=this.now(),{chatId,token,expires}=confirmationInput(input,at),id=await hash(token),s=await this.load();
    if(s.chatId&&s.chatId!==chatId)throw Error('CHAT_MISMATCH');
    s.chatId=chatId;s.seen=s.seen.filter(x=>x.expires>at);
    const prior=s.seen.find(x=>x.id===id);if(prior)return {status:prior.sent?'sent':'unconfirmed'};
    if(s.seen.length>=64||s.receipts.length>=64)throw Error('BOT_BUSY');
    // Reserve before external I/O, so uncertain results are not blindly resent.
    const record={id,expires,sent:false};s.seen.push(record);await this.save(s);
    const result=await this.deliver('sendMessage',{chat_id:chatId,text:'Kabinetingizga qayta kirishni so‘radingiz. Agar bu siz bo‘lsangiz, 3 daqiqa ichida Tasdiqlash tugmasini bosing. Aks holda xabarni e’tiborsiz qoldiring.',protect_content:true,
      reply_markup:{inline_keyboard:[[{text:'Tasdiqlash',url:'https://t.me/univeracademybot?startapp='+token}]]}});
    if(result?.kind!=='ok'||result.result?.chat?.type!=='private'||String(result.result.chat.id)!==String(chatId)||!positive(result.result?.message_id))return {status:'unconfirmed'};
    const message=result.result.message_id;
    record.sent=true;s.receipts.push({id,message,next:expires,deadline:at+DEADLINE,mode:'delete'});
    try{await this.save(s);}catch(error){
      // Do not report success without durable cleanup. Best effort remove an
      // accepted message if receipt persistence itself failed.
      await this.deliver('deleteMessage',{chat_id:chatId,message_id:message}).catch(()=>{});throw error;
    }
    return {status:'sent'};
  }
  async finish(input){
    const {chatId,token}=confirmationInput(input,this.now(),{finish:true}),id=await hash(token),s=await this.load();
    if(s.chatId!==chatId)return {status:'no_receipt'};
    const r=s.receipts.find(r=>r.id===id);if(!r)return {status:'no_receipt'};
    r.next=Math.max(this.now(),r.notBefore||0);await this.save(s);await this.drain();return {status:'reconciled'};
  }
  async drain(){
    const s=await this.load(),now=this.now(),remaining=[];
    if(!s.chatId)return;
    for(const r of s.receipts){
      if(r.next>now){remaining.push(r);continue;}
      if(now>=r.deadline)continue;
      const method=r.mode==='delete'?'deleteMessage':'editMessageReplyMarkup';
      let result;try{result=await this.deliver(method,{chat_id:s.chatId,message_id:r.message,...(r.mode==='markup'?{reply_markup:{inline_keyboard:[]}}:{})});}catch{result={kind:'unknown'};}
      if(['ok','missing','unchanged','blocked','rejected'].includes(result?.kind))continue;
      if(result?.kind==='not_deletable')r.mode='markup';
      r.notBefore=result?.kind==='retry'?now+Math.max(1000,result.delay||RETRY):0;
      r.next=r.notBefore||now+RETRY;if(r.next<r.deadline)remaining.push(r);
    }
    s.receipts=remaining;s.seen=s.seen.filter(x=>x.expires>now);await this.save(s);
  }
}
