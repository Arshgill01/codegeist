import {useState} from 'react';
import type {SimopsPlan,SimopsConflict} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver} from '../bridge';
import {formatMinutesAsClock} from '../utils/cryptoAndFormat';

export function feasible(site:SiteViewPayload,plan:SimopsPlan,stamp:string) {
 const inputs=site.simopsPlan.before;
 return site.snapshot.stamp===stamp&&['OPTIMAL','FEASIBLE_UNPROVEN'].includes(plan.status)&&!plan.repairedConflicts.length&&
  inputs.length>0&&inputs.length===plan.after.length&&inputs.every(row=>{
   const a=plan.after.filter(x=>x.permitId===row.permitId);
   const p=site.snapshot.permits[row.permitId];
   return p&&a.length===1&&a[0].endMinute-a[0].startMinute===p.schedule.durationMinutes&&a[0].startMinute>=p.schedule.releaseMinute&&a[0].endMinute<=p.schedule.deadlineMinute&&
    (p.schedule.fixedStart===undefined||a[0].startMinute===p.schedule.fixedStart)&&(!(row.fixed||p.phase==='WORK_ACTIVE')||row.startMinute===a[0].startMinute);
  });
}
export function horizon(site:SiteViewPayload) {
 const plan=site.simopsPlan;
 const rows=[...plan.before,...plan.after];
 const start=Math.floor(Math.min(480,...rows.map(r=>r.startMinute))/60)*60;
 const end=Math.ceil(Math.max(960,...rows.map(r=>r.endMinute))/60)*60;
 const anchor=new Date(site.snapshot.turnaroundAnchorIso);
 const clock=(m:number)=>{
  const mins=m+anchor.getUTCHours()*60+anchor.getUTCMinutes();
  const day=Math.floor(mins/1440);
  return formatMinutesAsClock(mins)+(day?' '+(day>0?'+':'')+day+'d':'');
 };
 return {start,end,clock,pos:(m:number)=>600*(m-start)/(end-start)};
}
export function ScheduleRows({site,preview,inspect}:{site:SiteViewPayload;preview?:SimopsPlan;inspect?:(c:SimopsConflict)=>void}){
 const plan=site.simopsPlan;
 const {start,end,clock,pos}=horizon(site);
 const ticks=Array.from({length:Math.min(50,(end-start)/60+1)},(_,i)=>start+i*60);
 const conflicts=preview?.repairedConflicts??plan.initialConflicts;
 return <div className="gantt">
 <div><strong>SIMOPS · UTC</strong><svg viewBox="-22 0 644 25">{ticks.map(t=><text key={t} x={pos(t)} y="16">{clock(t)}</text>)}</svg><b>{conflicts.length} conflicts</b></div>
 {plan.before.map(row=>{
  const next=preview?.after.find(a=>a.permitId===row.permitId);
  return <div key={row.permitId}><span>{row.issueKey} {row.fixed?'· fixed':''}</span><svg viewBox="-22 0 644 32">
   {ticks.map(t=><path key={t} d={'M'+pos(t)+' 0v32'} stroke="var(--ze-rule)"/>)}
   <rect x={pos(row.startMinute)} width={pos(row.endMinute)-pos(row.startMinute)} y="6" height="12" fill="var(--ze-idle)"/>
   {next&&<rect x={pos(next.startMinute)} width={pos(next.endMinute)-pos(next.startMinute)} y="19" height="10" fill="none" stroke="var(--ze-focus)"/>}
   {conflicts.filter(c=>[c.permitA,c.permitB].includes(row.permitId)).map((c,i)=>
    <path key={i} d={'M'+pos(c.overlapStartMinute??row.endMinute)+' 12h'+Math.max(3,pos(c.overlapEndMinute??row.endMinute)-pos(c.overlapStartMinute??row.endMinute))} stroke="var(--ze-hazard)" strokeWidth="10" strokeDasharray="2 3"/>)}
  </svg><span>{clock(row.startMinute)}–{clock(row.endMinute)} {next&&next.startMinute!==row.startMinute?' → '+clock(next.startMinute)+'–'+clock(next.endMinute):''}</span></div>;
 })}
 {(preview??plan).lockHoldoverEnvelopes?.filter(l=>l.permitIds.length>1).map(l=><div key={l.deviceId} className="lock"><span>{l.deviceId} · Lock Holdover</span><svg viewBox="-22 0 644 20"><path d={'M'+pos(l.minStartMinute)+' 10H'+pos(l.maxEndMinute)} stroke="currentColor" strokeWidth="4"/></svg><span>Planned coverage through {clock(l.maxEndMinute)}</span></div>)}
 {conflicts.map((c,i)=><button key={i} disabled={!inspect} onClick={()=>inspect?.(c)}>{c.kind.replaceAll('_',' ')} · {c.issueKeyA} / {c.issueKeyB}</button>)}
 </div>
}
export function ScheduleReview({site,review}:{site:SiteViewPayload;review?:(p:SimopsPlan)=>void}){
 const [preview,set]=useState<SimopsPlan>();
 const [note,setNote]=useState('');
 const good=preview&&feasible(site,preview,site.snapshot.stamp);
 const {clock}=horizon(site);
 const changed=good?preview.after.filter(row=>site.simopsPlan.before.some(b=>b.permitId===row.permitId&&b.startMinute!==row.startMinute)):[];
 return <section>
 <button onClick={async()=>{
  set(undefined);setNote('Checking…');
  const r=await callResolver('optimizeSimops',{siteId:site.snapshot.siteId,commit:false});
  if(r.ok){set(r.data.plan);setNote('')}else setNote(r.message);
 }}>Preview repair</button>{note}
 {preview&&(good?<><p>{preview.initialConflicts.length} conflicts → 0 · {preview.status==='OPTIMAL'?'Optimal':'Feasible · optimality unproven'} · Finish {clock(Math.max(...preview.after.map(a=>a.endMinute)))}</p>
 {changed.map(a=><p key={a.permitId}>{a.issueKey} · {clock(a.proposedStartMinute)} → {clock(a.startMinute)}–{clock(a.endMinute)}</p>)}
 {review&&changed.length>0&&<button onClick={()=>review(preview)}>Review in Live</button>}</>:<p>Repair unavailable · {preview.status}</p>)}
 </section>
}
