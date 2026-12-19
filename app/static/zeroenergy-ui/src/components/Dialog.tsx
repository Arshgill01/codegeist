import {useLayoutEffect,useRef} from 'react';
import {createPortal} from 'react-dom';
import {Icon} from './icons';
export function Dialog({title,close,children,actions}:{title:string;close:()=>void;children:React.ReactNode;actions?:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close()},[]);
 const button=<button type="button" className="dialog-close" onClick={close} aria-label="Close"><Icon name="close"/></button>;
 const dialog=<dialog aria-label={title} ref={ref} onCancel={close} onKeyDown={event=>{
  if(event.key!=='Tab'||event.defaultPrevented)return;
  // Keep Tab in the modal even at the boundary of the Forge iframe.
  const controls=[...event.currentTarget.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],summary,[tabindex]')]
   .filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&el.getClientRects().length);
  const first=controls[0],last=controls.at(-1);
  if(first&&last&&document.activeElement===(event.shiftKey?first:last)){
   event.preventDefault();
   (event.shiftKey?last:first).focus();
  }
 }}>
  {actions?<header className="record-actions">{actions}{button}</header>:button}
  {children}
 </dialog>;
 // Keep the modal outside the scrollable inspector so the print tree can exclude the whole Studio.
 const host=typeof document!=='undefined'&&document.querySelector('.ze-surface');
 return host?createPortal(dialog,host):dialog;
}
