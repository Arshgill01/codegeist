import type { ReplayFramePayload,SiteViewPayload } from '../../../../src/handlers/resolverContract';
import type {SimopsConflict,SimopsPlan} from '../../../../src/domain/zeroenergy/types';
import {human,plural,prose,utc} from '../utils/cryptoAndFormat';
import {AuditLedgerTab,type useLedger} from './AuditLedgerTab';
import {finish,horizon,plotScale,ScheduleRows,usePlotWidth} from './SimopsTimeline';
export type Time={sequence:number}|{minute:number;conflict?:SimopsConflict}|undefined;
export type Expanded='ledger'|'schedule'|undefined;
export function TimeRail({site,ledger,time,change,expanded,expand,preview}:{site:SiteViewPayload;ledger:ReturnType<typeof useLedger>;time:Time;change:(v:Time)=>void;expanded:Expanded;expand:(v:Expanded)=>void;preview?:SimopsPlan}){
 const {eventCount:n,simopsPlan:plan}=site;
 const {start,end,clock}=horizon(site,preview);
 const {ref,width}=usePlotWidth(360);
 const {ref:plot,width:W}=usePlotWidth(600);
 const x=plotScale(W,start,end);
 const replay=!!time&&'sequence'in time;
 const conflicts=preview?.repairedConflicts??plan.initialConflicts;
 const seq=time&&'sequence'in time?time.sequence:n;
 const minute=time&&'minute'in time?time.minute:start;
 const count=Math.max(0,Math.min(Math.floor(width/10),36,n));
 const bead=(fraction:number)=>n===1?width/2:8+fraction*(width-16);
 const select=(m:number)=>change({minute:m,conflict:conflicts.find(c=>c.kind==='SPATIAL_HAZARD'&&m>=c.overlapStartMinute!&&m<c.overlapEndMinute!)});
 const recorded=finish(plan.before,clock);
 const finishLabel=preview?`Recorded ${recorded} → Preview ${finish(preview.after,clock)}`:plan.before.length?'Finish '+recorded:recorded;
 return <footer className="time">
 <div className="axis">
 <div><button className="drawer-pill" aria-expanded={expanded==='ledger'} onClick={()=>expand(expanded==='ledger'?undefined:'ledger')}><b>Ledger · {n} <i className="chevron" aria-hidden="true">{expanded==='ledger'?'▼':'▲'}</i></b><span>SHA-256</span></button>
 <div className="track"><small>{n===1?'#1 · genesis':n?<>{'#1'}<span>#{seq}</span></>:'No events'}</small>
 <svg ref={ref} viewBox={`0 0 ${width} 20`}><path d={`M8 10H${width-8}`} stroke="var(--ze-rule)"/>
 {Array.from({length:count},(_,i)=><circle key={i} cx={bead(i/Math.max(count-1,1))} cy="10" r="3" fill="var(--ze-ink)"/>)}
 {n>0&&<path transform={`translate(${bead((seq-1)/Math.max(n-1,1))} 10)`} d="M0 -5L5 0 0 5 -5 0Z" fill="var(--ze-focus)"/>}</svg>
 <input type="range" aria-label="Ledger block" min="1" max={Math.max(n,1)} value={seq||1} disabled={!n} onChange={e=>change({sequence:+e.target.value})} onClick={e=>change({sequence:+e.currentTarget.value})}/></div></div>
 <button className="now" aria-pressed={!time} onClick={()=>{expand(undefined);change(undefined)}}>NOW</button>
 <div><button className="drawer-pill" data-alert={conflicts.length>0||undefined} aria-expanded={expanded==='schedule'} onClick={()=>expand(expanded==='schedule'?undefined:'schedule')}><b>SIMOPS · {conflicts.length} <i className="chevron" aria-hidden="true">{expanded==='schedule'?'▼':'▲'}</i></b><span>{conflicts.length===1?'conflict':'conflicts'}</span></button>
 <div className="track schedule-track"><small>{!preview&&<span>{clock(start)}–{clock(end)}</span>}{finishLabel}</small>
 <svg ref={plot} viewBox={`0 0 ${W} 20`}><path d={`M${x(start)} 10H${x(end)}`} stroke="var(--ze-rule)"/>{plan.before.map(a=><rect key={a.permitId} x={x(a.startMinute)} width={x(a.endMinute)-x(a.startMinute)} y={preview?2:6} height={preview?6:8} fill="var(--ze-idle)"/>)}
 {preview?.after.map(a=><rect key={a.permitId} x={x(a.startMinute)} width={x(a.endMinute)-x(a.startMinute)} y="12" height="6" fill="none" stroke="var(--ze-focus)"/>)}
 {conflicts.filter(c=>c.kind==='SPATIAL_HAZARD').map((c,i)=><path key={i} d={`M${x(c.overlapStartMinute!)} 0v20`} stroke="var(--ze-hazard)" strokeWidth="6"/>)}</svg>
 <input type="range" aria-label="Planned minute" aria-valuetext={clock(minute)+' UTC'} disabled={replay} min={start} max={end} value={minute} onChange={e=>select(+e.target.value)} onClick={e=>select(+e.currentTarget.value)}/></div></div>
 </div>
 {expanded&&<div className="time-detail">{expanded==='ledger'?<AuditLedgerTab ledger={ledger} replay={sequence=>change({sequence})}/>:<>
 {preview&&<small className="compact-finish">{finishLabel}</small>}
 <ScheduleRows site={site} preview={preview} inspect={replay?undefined:conflict=>change({minute:conflict.overlapStartMinute??start,conflict})}/></>}</div>}
 </footer>
}
export function ReplayDetail({frame}:{frame:ReplayFramePayload}) {
 const {event,snapshot,sequence}=frame;
 return <><small>Replay · read-only</small><h2>#{sequence} · {event.redacted?'Restricted':sequence===1&&event.body.eventType==='SITE_SEEDED'?'Facility seeded':human(event.body.eventType)}</h2>
 {sequence===1?<p>{plural(Object.keys(snapshot.permits).length,'permit')} · {plural(snapshot.topology.zones.length,'zone')}</p>:!event.redacted&&<p>{event.body.actorDisplayName} · {utc(event.body.timestamp)}</p>}
 {!event.redacted&&sequence>1&&frame.delta.highlights.slice(0,3).map((s,i)=><p key={i}>{prose(s)}</p>)}
 <details><summary>All changes</summary>{!event.redacted&&frame.delta.highlights.map((s,i)=><p key={i}>{prose(s)}</p>)}<code>{event.eventHash}</code></details></>
}
