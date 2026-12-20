import {useEffect,useRef,useState} from 'react';
import type {ReactNode,PointerEvent} from 'react';
import './student-result-sheet.css';

// Only the handle owns vertical gestures; scrolling questions never dismisses the sheet.
export default function StudentResultSheet({title,children,onClose,contentKey}:{title:string;children:ReactNode;onClose():void;contentKey:string}){
  const dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
  const drag=useRef<{id:number;y:number}|null>(null);
  const [full,setFull]=useState(false);
  const close=useRef(onClose); close.current=onClose;
  useEffect(()=>{
    const node=dialog.current!,oldOverflow=document.body.style.overflow,prior=document.activeElement;
    document.body.style.overflow='hidden';
    if(typeof node.showModal==='function')node.showModal();else node.setAttribute('open','');
    return ()=>{
      document.body.style.overflow=oldOverflow;
      if(typeof node.close==='function'&&node.open)node.close();else node.removeAttribute('open');
      if(prior instanceof HTMLElement && prior.isConnected)prior.focus({preventScroll:true});
    };
  },[]);
  // scrollTop works even in WebViews or DOM implementations without Element.scrollTo.
  useEffect(()=>{if(body.current)body.current.scrollTop=0;},[contentKey]);
  function reset(){drag.current=null;dialog.current?.style.removeProperty('--sheet-drag');}
  function start(event:PointerEvent<HTMLDivElement>){
    if(!event.isPrimary||event.button!==0)return;
    drag.current={id:event.pointerId,y:event.clientY};event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event:PointerEvent<HTMLDivElement>){
    if(drag.current?.id!==event.pointerId)return;
    const dy=event.clientY-drag.current.y;
    dialog.current?.style.setProperty('--sheet-drag',Math.max(0,Math.min(dy,window.innerHeight))+'px');
  }
  function end(event:PointerEvent<HTMLDivElement>){
    const start=drag.current;if(!start||start.id!==event.pointerId)return;
    const dy=event.clientY-start.y;reset();
    if(dy>80)close.current();else if(dy< -55)setFull(true);
  }
  return <dialog ref={dialog} className={'student-result-sheet'+(full?' full':'')} aria-label={title} aria-modal="true"
    onCancel={event=>{event.preventDefault();close.current();}} onClick={event=>{if(event.target===event.currentTarget)close.current();}}>
    <div className="student-result-surface">
      <div className="student-result-handle" aria-hidden="true" onPointerDown={start} onPointerMove={move} onPointerUp={end}
        onPointerCancel={reset} onLostPointerCapture={reset}><span/></div>
      <header className="student-result-header">
        <strong>{title}</strong>
        <button type="button" className="student-result-icon" aria-label={full?'Oynani kichraytirish':'Butun ekranga kengaytirish'} onClick={()=>setFull(x=>!x)}>{full?'↙':'↗'}</button>
        <button type="button" className="student-result-icon" aria-label="Oynani yopish" onClick={()=>close.current()}>×</button>
      </header>
      <div className="student-result-body" ref={body}>{children}</div>
    </div>
  </dialog>;
}
