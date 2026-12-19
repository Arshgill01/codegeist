import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {SimopsPlan,SimopsConflict,SimopsAllocation} from '../../../../src/domain/zeroenergy/types';
import {computeLockHoldoverEnvelopes} from '../../../../src/domain/zeroenergy/simops';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver} from '../bridge';
import {formatMinutesAsClock,human,plural} from '../utils/cryptoAndFormat';

export function feasible(site:SiteViewPayload,plan:SimopsPlan,stamp:string) {
 const inputs=site.simopsPlan.before;
 return site.snapshot.stamp===stamp&&['OPTIMAL','FEASIBLE_UNPROVEN'].includes(plan.status)&&!plan.repairedConflicts.length&&
  inputs.length===plan.before.length&&inputs.every(row=>plan.before.some(b=>b.permitId===row.permitId&&b.startMinute===row.startMinute&&b.endMinute===row.endMinute))&&
  inputs.length>0&&inputs.length===plan.after.length&&inputs.every(row=>{
   const a=plan.after.filter(x=>x.permitId===row.permitId);
   const p=site.snapshot.permits[row.permitId];
   return p&&a.length===1&&a[0].endMinute-a[0].startMinute===p.schedule.durationMinutes&&a[0].startMinute>=p.schedule.releaseMinute&&a[0].endMinute<=p.schedule.deadlineMinute&&
    (p.schedule.fixedStart===undefined||a[0].startMinute===p.schedule.fixedStart)&&(!(row.fixed||p.phase==='WORK_ACTIVE')||row.startMinute===a[0].startMinute);
  });
}
export function usePlotWidth(initial=644) {
 const ref=useRef<SVGSVGElement>(null);
 const [width,setWidth]=useState(initial);
 useLayoutEffect(()=>{
  const plot=ref.current!;
  const measure=()=>{
   const measured=plot.getBoundingClientRect().width;
   if(measured>0)setWidth(measured);
  };
  measure();
  const observer=new ResizeObserver(measure);
  observer.observe(plot);
  return ()=>observer.disconnect();
 },[]);
 return {ref,width};
}

export function plotScale(width:number,start:number,end:number) {
 return (minute:number)=>22+(width-44)*(minute-start)/(end-start);
}

export function horizon(site:SiteViewPayload,preview?:SimopsPlan) {
 const plan=site.simopsPlan;
 const rows=[...plan.before,...(preview??plan).after];
 const start=Math.floor(Math.min(480,...rows.map(r=>r.startMinute))/60)*60;
 const end=Math.ceil(Math.max(960,...rows.map(r=>r.endMinute))/60)*60;
 const anchor=new Date(site.snapshot.turnaroundAnchorIso);
 const clock=(m:number)=>{
  const mins=m+anchor.getUTCHours()*60+anchor.getUTCMinutes();
  const day=Math.floor(mins/1440);
  return formatMinutesAsClock(mins)+(day?' '+(day>0?'+':'')+day+'d':'');
 };
 return {start,end,clock};
}
export function finish(rows:SimopsAllocation[],clock:(minute:number)=>string){
 return rows.length?clock(Math.max(...rows.map(a=>a.endMinute))):'No windows';
}
export function conflictLabel(c:SimopsConflict){
 return c.kind==='PREREQUISITE'?`Prerequisite · ${c.issueKeyB} → ${c.issueKeyA}`:
  `${human(c.kind)} · ${c.issueKeyA}${c.permitA===c.permitB?'':' / '+c.issueKeyB}`;
}
export function ScheduleRows({site,preview,inspect}:{site:SiteViewPayload;preview?:SimopsPlan;inspect?:(c:SimopsConflict)=>void}){
 const plan=site.simopsPlan;
 const {ref,width:W}=usePlotWidth();
 const {start,end,clock}=horizon(site,preview);
 const x=plotScale(W,start,end);
 const viewBox=`0 0 ${W} 32`;
 const step=60*Math.max(1,Math.ceil((end-start)/60*55/(W-44)));
 const ticks=Array.from({length:Math.floor((end-start)/step)+1},(_,i)=>start+i*step);
 const grid=ticks.map(t=><path key={t} d={`M${x(t)} 0v32`} stroke="var(--divider)"/>);
 const conflicts=preview?.repairedConflicts??plan.initialConflicts;
 // The solver returns envelopes for its *proposed* windows. Never apply these to the recorded view.
 const locks=preview?.lockHoldoverEnvelopes??computeLockHoldoverEnvelopes(site.snapshot,preview?.after??plan.before);
 const range=(row:SimopsAllocation)=>clock(row.startMinute)+'–'+clock(row.endMinute);
 const interval=(start:number,end:number)=>({x:x(start),width:x(end)-x(start)});
 return <div className="gantt">
 <div><strong>SIMOPS · UTC</strong><svg ref={ref} viewBox={viewBox}>{ticks.map(t=><text key={t} data-minute={t} x={x(t)} y="20">{clock(t)}</text>)}</svg><b>{preview?'Preview · ':''}{plural(conflicts.length,'conflict')}</b></div>
 {plan.before.map((row,i)=>{
  const next=preview?.after.find(a=>a.permitId===row.permitId);
  const related=conflicts.filter(c=>c.permitA===row.permitId||c.permitB===row.permitId);
  return <div key={row.permitId} data-window={row.issueKey}><span>{row.issueKey} {row.fixed?'· fixed':''}</span><svg viewBox={viewBox}>
   {grid}
   <rect className="recorded" data-start={row.startMinute} data-end={row.endMinute} {...interval(row.startMinute,row.endMinute)} y="5" height="11" fill="var(--ze-idle)"/>
   {next&&<rect className="proposed" data-start={next.startMinute} data-end={next.endMinute} {...interval(next.startMinute,next.endMinute)} y="19" height="10" fill="none" stroke="var(--ze-focus)" strokeWidth="1.5"/>}
   {related.map((c,j)=>{
    const label=conflictLabel(c);
    const control=inspect?{
     role:'button',tabIndex:0,'aria-label':label,onClick:()=>inspect(c),
     onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(c)}},
    }:{};
    if(c.kind==='PREREQUISITE'){
     if(c.permitA!==row.permitId)return null;
     const from=plan.before.findIndex(b=>b.permitId===c.permitB);
     if(from===-1)return null;
     const a=x(plan.before[from].endMinute),b=x(row.startMinute),dy=(from-i)*32;
     return <path key={j} {...control} className="dependency" fill="none" stroke="var(--ze-hazard)" strokeWidth="1.5"
      d={`M${a} ${dy+11}h8V${dy<0?-6:26}H${b-9}V11H${b}m-5 -4l5 4 -5 4`}><title>{label}</title></path>;
    }
    if(c.kind==='WINDOW_BOUND')return <path key={j} {...control} d={`M${x(row.endMinute)} 2v18`} stroke="var(--ze-hazard)" strokeWidth="3"><title>{label}</title></path>;
    return <rect key={j} {...control} {...interval(c.overlapStartMinute!,c.overlapEndMinute!)} y="5" height="11" fill="var(--ze-hazard)"><title>{label}</title></rect>;
   })}
  </svg><span>{range(row)}{next&&next.startMinute!==row.startMinute&&<strong className="focus"> → {range(next)}</strong>}</span></div>;
 })}
 {locks.map(lock=>{
  const holds=lock.restorationConflicts;
  const first=Math.min(lock.maxEndMinute,...holds.map(h=>h.restoreAtMinute));
  const reasons=[...new Set(holds.map(h=>`${h.heldByIssueKeys.join(', ')} +${h.waitMinutes} min`))];
  const detail=holds.length?`${clock(first)}–${clock(lock.maxEndMinute)} ${reasons.join('; ')}`:`Through ${clock(lock.maxEndMinute)}`;
  return <div key={lock.deviceId} className="lock" data-holdover={lock.deviceId}><span>{lock.deviceId} · Lock Holdover</span>
   <svg viewBox={viewBox}>{grid}<path d={`M${x(lock.minStartMinute)} 16H${x(lock.maxEndMinute)}`} stroke="currentColor" strokeWidth="2"/>
    {holds.map(h=><rect key={h.permitId} className="extension" data-start={h.restoreAtMinute} data-end={h.heldUntilMinute} {...interval(h.restoreAtMinute,h.heldUntilMinute)} y="11" height="10" fill="currentColor">
     <title>{h.issueKey} · {clock(h.restoreAtMinute)}–{clock(h.heldUntilMinute)} · Held by {h.heldByIssueKeys.join(', ')} · {h.waitMinutes} min</title>
    </rect>)}</svg>
   <span title={detail}>{detail}</span></div>;
 })}
 </div>
}
export function ScheduleReview({site,preview,setPreview,review,previewOnArrival}:{site:SiteViewPayload;previewOnArrival?:boolean;preview?:SimopsPlan;setPreview:(p?:SimopsPlan)=>void;review?:(p:SimopsPlan)=>void}){
 const [note,setNote]=useState('');
 const current=useRef(0);
 useEffect(()=>()=>{current.current++},[site.snapshot.stamp]);
 const {clock}=horizon(site);
 const changed=preview?.after.filter(row=>site.simopsPlan.before.some(b=>b.permitId===row.permitId&&b.startMinute!==row.startMinute))??[];
 async function computePreview(){
  const request=++current.current;
  setNote('Checking…');
  const r=await callResolver('optimizeSimops',{siteId:site.snapshot.siteId,commit:false});
  if(request!==current.current)return;
  if(!r.ok){setNote(r.message);return}
  if(!feasible(site,r.data.plan,site.snapshot.stamp)){setNote('Repair unavailable · '+human(r.data.plan.status));return}
  setPreview(r.data.plan);setNote('');
 }
 useEffect(()=>{if(previewOnArrival)void computePreview()},[]);
 return <section className="schedule-review">
 <button disabled={note==='Checking…'} onClick={()=>preview?setPreview(undefined):computePreview()}>{preview?'Show recorded':'Preview repair'}</button><span role="status">{note}</span>
 {preview&&<><p>{plural(preview.initialConflicts.length,'conflict')} → 0 · {preview.status==='OPTIMAL'?'Optimal':'Feasible · optimality unproven'} · Finish {finish(preview.after,clock)}</p>
 {changed.map(a=><p key={a.permitId}>{a.issueKey} · {clock(a.proposedStartMinute)} → {clock(a.startMinute)}–{clock(a.endMinute)}</p>)}
 {review&&changed.length>0&&<button onClick={()=>review(preview)}>Review in Live</button>}</>}
 </section>
}
