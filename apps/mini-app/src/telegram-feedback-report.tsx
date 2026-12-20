import {useEffect,useRef} from 'react';
import {mountFeedbackCard} from './feedback-form.ts';
import {readTelegramBridge} from './telegram-bridge.ts';
import type {CommonEntryConfig} from './common-production-runtime.ts';
export function TelegramFeedbackReport({config,scope,code='OTHER'}:{config:CommonEntryConfig;scope:unknown;code?:string}){
  const host=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!config.telegramFeedbackErrorEnabled||!host.current||!readTelegramBridge(scope)?.initData)return;
    const controller=new AbortController();
    const base=new URL(config.apiBaseUrl);
    if(base.protocol!=='https:'||base.pathname!=='/api/v1'||base.username||base.password||base.search||base.hash)return;
    const cleanup=mountFeedbackCard(host.current,async(value,key)=>{
      const raw=readTelegramBridge(scope)?.initData;
      if(!raw)throw Object.assign(new Error('Fresh launch required'),{code:'INIT_DATA_INVALID'});
      const endpoint=base.origin+'/api/v1/feedback/telegram-error';
      const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({init_data:raw,key,code,message:value.message}),
        credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
      const data=await response.json().catch(()=>null);
      if(!response.ok||response.redirected||response.url!==endpoint||typeof data?.data?.id!=='string'||!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(data.data.id))throw Object.assign(new Error('Feedback unconfirmed'),{status:response.status,code:data?.error?.code});
      return {id:data.data.id};
    },controller.signal,{errorReport:true});
    return()=>{controller.abort();cleanup();};
  },[config,scope,code]);
  return config.telegramFeedbackErrorEnabled?<div ref={host}/>:null;
}
