import {useEffect,useRef} from 'react';
import {Icon} from './icons';
export function Dialog({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close()},[]);
 return <dialog aria-label={title} ref={ref} onCancel={close}><button className="dialog-close" onClick={close} aria-label="Close"><Icon name="close"/></button>{children}</dialog>;
}
