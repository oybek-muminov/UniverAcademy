import {fail} from './fault.ts';
export const BOT_CONFIRM_PREFIX='uac1_';
export const BOT_CONFIRM_LIFETIME_MS=180000;
type Binding={issuer:string;telegramId:number;userId:string;personId:string;botToken:string};
const encoder=new TextEncoder();
const shape=/^uac1_(\d{13})_([a-f0-9]{32})_([a-f0-9]{64})$/;
const hex=(value:ArrayBuffer|Uint8Array)=>Array.from(value instanceof Uint8Array?value:new Uint8Array(value),v=>v.toString(16).padStart(2,'0')).join('');
const fromHex=(s:string)=>Uint8Array.from(s.match(/../g)!,x=>parseInt(x,16));
const payload=(b:Binding,until:number,nonce:string)=>JSON.stringify(['ua-bot-confirm-v1',b.issuer,b.telegramId,b.userId,b.personId,until,nonce]);
const key=(botToken:string)=>crypto.subtle.importKey('raw',encoder.encode(botToken),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
export function botConfirmationParam(raw:string):string|null{
  const p=new URLSearchParams(raw).get('start_param');return p?.startsWith(BOT_CONFIRM_PREFIX)?p:null;
}
export function botConfirmationExpiry(token:string,at:number):{until:number;nonce:string;mac:string}{
  const m=shape.exec(token);if(!m)fail('BOT_CONFIRM_INVALID',401);
  const until=Number(m[1]);if(!Number.isSafeInteger(at)||!Number.isSafeInteger(until)||at>=until||until>at+BOT_CONFIRM_LIFETIME_MS)fail('BOT_CONFIRM_EXPIRED',401);
  return {until,nonce:m[2],mac:m[3]};
}
export async function createBotConfirmationToken(b:Binding,at:number):Promise<string>{
  const until=at+BOT_CONFIRM_LIFETIME_MS;if(!Number.isSafeInteger(until))fail('SERVICE_UNAVAILABLE',503);
  const nonce=hex(crypto.getRandomValues(new Uint8Array(16)));
  const mac=hex(await crypto.subtle.sign('HMAC',await key(b.botToken),encoder.encode(payload(b,until,nonce))));
  return BOT_CONFIRM_PREFIX+until+'_'+nonce+'_'+mac;
}
export async function verifyBotConfirmationToken(token:string,b:Binding,at:number):Promise<void>{
  const {until,nonce,mac}=botConfirmationExpiry(token,at);
  if(!await crypto.subtle.verify('HMAC',await key(b.botToken),fromHex(mac),encoder.encode(payload(b,until,nonce))))fail('BOT_CONFIRM_INVALID',401);
}
