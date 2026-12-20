import {useEffect,useRef} from 'react';
import type {ReactNode} from 'react';
import {readTelegramBridge} from './telegram-bridge.ts';
import './student-result-sheet.css';

// Use Telegram’s own swipe API while the result is open; older clients safely fall back.
type ResultBridge=ReturnType<typeof readTelegramBridge>&{isExpanded?:boolean;expand?():void;isVerticalSwipesEnabled?:boolean;disableVerticalSwipes?():void;enableVerticalSwipes?():void};
export default function StudentResultSheet({title,children,onClose,contentKey}:{title:string;children:ReactNode;onClose():void;contentKey:string}){
  const dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
  const close=useRef(onClose); close.current=onClose;
  useEffect(()=>{
    const node=dialog.current!,oldOverflow=document.body.style.overflow,prior=document.activeElement;
    document.body.style.overflow='hidden';
    const bridge=readTelegramBridge(window) as ResultBridge|undefined;
    let restoreSwipes=false;
    try{if(bridge?.isExpanded===false)bridge.expand?.();}catch{/* older client */}
    try{if(bridge?.isVerticalSwipesEnabled===true&&bridge.disableVerticalSwipes&&bridge.enableVerticalSwipes){bridge.disableVerticalSwipes();restoreSwipes=true;}}catch{/* older client */}
    if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');
    return ()=>{
      document.body.style.overflow=oldOverflow;
      try{if(restoreSwipes)bridge?.enableVerticalSwipes?.();}catch{/* client no longer available */}
      if(typeof node.close==='function'&&node.open)node.close();else node.removeAttribute('open');
      if(prior instanceof HTMLElement && prior.isConnected)prior.focus({preventScroll:true});
    };
  },[]);
  // scrollTop works even in WebViews or DOM implementations without Element.scrollTo.
  useEffect(()=>{if(body.current)body.current.scrollTop=0;},[contentKey]);
  return <dialog ref={dialog} className="student-result-sheet" aria-label={title} aria-modal="true"
    onCancel={event=>{event.preventDefault();close.current();}}>
    <div className="student-result-surface">
      <header className="student-result-header">
        <strong>{title}</strong>
        <button type="button" className="student-result-icon" aria-label="Oynani yopish" onClick={()=>close.current()}>×</button>
      </header>
      <div className="student-result-body" ref={body}>{children}</div>
    </div>
  </dialog>;
}
