import {useEffect,useRef} from 'react';
import type {ReactNode,PointerEvent} from 'react';
import {hasTelegramLaunchContext,readTelegramBridge} from './telegram-bridge.ts';
import './student-result-sheet.css';

// Use Telegram’s own swipe API while the result is open; older clients safely fall back.
type ResultBridge=ReturnType<typeof readTelegramBridge>&{isExpanded?:boolean;expand?():void;isVerticalSwipesEnabled?:boolean;disableVerticalSwipes?():void;enableVerticalSwipes?():void};
export default function StudentResultSheet({title,children,onClose,contentKey}:{title:string;children:ReactNode;onClose():void;contentKey:string}){
  const dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
  const close=useRef(onClose); close.current=onClose;
  const drag=useRef<{id:number;y:number;height:number}|null>(null),closing=useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>{
    const node=dialog.current!,oldOverflow=document.body.style.overflow,prior=document.activeElement;
    document.body.style.overflow='hidden';
    const bridge=readTelegramBridge(window) as ResultBridge|undefined;
    let restoreSwipes=false;
    try{if(bridge?.isExpanded===false)bridge.expand?.();}catch{/* older client */}
    try{if(bridge?.isVerticalSwipesEnabled===true&&bridge.disableVerticalSwipes&&bridge.enableVerticalSwipes){bridge.disableVerticalSwipes();restoreSwipes=true;}}catch{/* older client */}
    // Never compete with Telegram's native vertical swipe in an unsupported client.
    if(!hasTelegramLaunchContext(window)||bridge?.isVerticalSwipesEnabled===false)node.classList.add('can-drag');
    if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');
    return ()=>{
      if(closing.current!==null)clearTimeout(closing.current);closing.current=null;drag.current=null;
      document.body.style.overflow=oldOverflow;
      try{if(restoreSwipes)bridge?.enableVerticalSwipes?.();}catch{/* client no longer available */}
      if(typeof node.close==='function'&&node.open)node.close();else node.removeAttribute('open');
      if(prior instanceof HTMLElement && prior.isConnected)prior.focus({preventScroll:true});
    };
  },[]);
  // scrollTop works even in WebViews or DOM implementations without Element.scrollTo.
  useEffect(()=>{if(body.current)body.current.scrollTop=0;},[contentKey]);
  function expand(){
    const node=dialog.current;if(!node||closing.current!==null)return;
    node.classList.add('full');node.style.removeProperty('height');
  }
  function start(event:PointerEvent<HTMLButtonElement>){
    const node=dialog.current;
    if(!node?.classList.contains('can-drag')||closing.current!==null||!event.isPrimary||event.button!==0)return;
    event.preventDefault();drag.current={id:event.pointerId,y:event.clientY,height:node.getBoundingClientRect().height};
    node.classList.add('dragging');node.style.height=drag.current.height+'px';
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function move(event:PointerEvent<HTMLButtonElement>){
    const start=drag.current,node=dialog.current;
    if(!node||!start||start.id!==event.pointerId)return;
    // Height stays anchored to the bottom; drag up AND down follows the finger.
    node.style.height=Math.max(0,Math.min(window.innerHeight,start.height+start.y-event.clientY))+'px';
  }
  function settle(event?:PointerEvent<HTMLButtonElement>,cancelled=false){
    const start=drag.current,node=dialog.current;
    if(!node||!start||(event&&start.id!==event.pointerId))return;
    drag.current=null;node.classList.remove('dragging');
    // Commit the dragged size before starting the CSS transition to the snap point.
    node.getBoundingClientRect();
    const distance=event?event.clientY-start.y:0;
    if(!cancelled&&distance>80){
      node.classList.add('closing');node.style.height='0px';
      if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){close.current();return;}
      closing.current=setTimeout(()=>{closing.current=null;close.current();},240);
    }else if(!cancelled&&distance< -45){expand();}
    else node.style.removeProperty('height');
  }
  return <dialog ref={dialog} className="student-result-sheet" aria-label={title} aria-modal="true"
    onCancel={event=>{event.preventDefault();close.current();}}>
    <div className="student-result-surface">
      <button type="button" className="student-result-handle" aria-label="Oynani yopish" aria-description="Yuqoriga tortib kengaytiring, pastga tortib yoping"
        onPointerDown={start} onPointerMove={move} onPointerUp={event=>settle(event)}
        onPointerCancel={event=>settle(event,true)} onLostPointerCapture={event=>settle(event,true)}
        onKeyDown={event=>{if(event.key==='ArrowUp'){event.preventDefault();expand();}}}
        onClick={event=>{if(event.detail===0)close.current();}}><span/></button>
      <header className="student-result-header">
        <button type="button" className="student-result-icon" aria-label="Oynani yopish" onClick={()=>close.current()}>×</button>
      </header>
      <div className="student-result-body" ref={body}>{children}</div>
    </div>
  </dialog>;
}
