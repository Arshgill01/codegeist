import type { ReplayFramePayload,SiteViewPayload } from '../../../../src/handlers/resolverContract';
import type {SimopsConflict} from '../../../../src/domain/zeroenergy/types';
import {AuditLedgerTab,type useLedger} from './AuditLedgerTab';
import {horizon,ScheduleRows} from './SimopsTimeline';
export type Time={sequence:number}|{minute:number;conflict?:SimopsConflict}|undefined;
export type Expanded='ledger'|'schedule'|undefined;
export function TimeRail({site,ledger,time,change,expanded,expand}:{site:SiteViewPayload;ledger:ReturnType<typeof useLedger>;time:Time;change:(v:Time)=>void;expanded:Expanded;expand:(v:Expanded)=>void}){
 const {eventCount:n,simopsPlan:plan}=site;
 const {start,end,pos,clock}=horizon(site);
 const seq=time&&'sequence'in time?time.sequence:n;
 const minute=time&&'minute'in time?time.minute:start;
 const count=Math.min(36,n);
 const select=(m:number)=>change({minute:m,conflict:plan.initialConflicts.find(c=>c.kind==='SPATIAL_HAZARD'&&m>=c.overlapStartMinute!&&m<c.overlapEndMinute!)});
 return <footer className="time">
 <div className="axis">
 <div><button aria-expanded={expanded==='ledger'} onClick={()=>expand(expanded==='ledger'?undefined:'ledger')}>Ledger · {n}<span>SHA-256</span></button>
 <div className="track"><small>{n?'#1':'No events'} <span>#{seq}</span></small><svg viewBox="0 0 360 18" preserveAspectRatio="none"><path d="M5 9H355" stroke="var(--ze-rule)"/>{Array.from({length:count},(_,i)=><circle key={i} cx={count===1?180:5+i*350/(count-1)} cy="9" r="4" fill="var(--ze-ink)"/>)}</svg>
 <input type="range" aria-label="Ledger block" min="1" max={Math.max(n,1)} value={seq||1} disabled={!n} onChange={e=>change({sequence:+e.target.value})} onClick={e=>change({sequence:+e.currentTarget.value})}/></div></div>
 <button className="now" aria-pressed={!time} onClick={()=>{expand(undefined);change(undefined)}}>NOW</button>
 <div><button aria-expanded={expanded==='schedule'} onClick={()=>expand(expanded==='schedule'?undefined:'schedule')}>SIMOPS · {plan.initialConflicts.length}<span>conflicts</span></button>
 <div className="track"><small>{clock(start)}–{clock(end)}<span>{plan.before.length?'Finish '+clock(Math.max(...plan.before.map(a=>a.endMinute))):'No windows'}</span></small>
 <svg viewBox="0 0 600 20" preserveAspectRatio="none"><path d="M0 10H600" stroke="var(--ze-rule)"/>{plan.before.map(a=><rect key={a.permitId} x={pos(a.startMinute)} width={pos(a.endMinute)-pos(a.startMinute)} y="6" height="8" fill="var(--ze-idle)"/>)}
 {plan.initialConflicts.filter(c=>c.kind==='SPATIAL_HAZARD').map((c,i)=><path key={i} d={'M'+pos(c.overlapStartMinute!)+' 0v20'} stroke="var(--ze-hazard)" strokeWidth="6"/>)}</svg>
 <input type="range" aria-label="Planned minute" min={start} max={end} value={minute} onChange={e=>select(+e.target.value)} onClick={e=>select(+e.currentTarget.value)}/></div></div>
 </div>
 {expanded&&<div className="time-detail">{expanded==='ledger'?<AuditLedgerTab ledger={ledger} replay={sequence=>change({sequence})}/>:<ScheduleRows site={site} inspect={conflict=>change({minute:conflict.overlapStartMinute??start,conflict})}/>}</div>}
 </footer>
}
export function ReplayDetail({frame}:{frame:ReplayFramePayload}) {
 const {event,snapshot,sequence}=frame;
 return <><small>Replay · read-only</small><h2>#{sequence} · {event.redacted?'Restricted':sequence===1&&event.body.eventType==='SITE_SEEDED'?'Facility seeded':event.body.eventType.replaceAll('_',' ')}</h2>
 {sequence===1?<p>{Object.keys(snapshot.permits).length} permits · {snapshot.topology.zones.length} zones</p>:!event.redacted&&<p>{event.body.actorDisplayName} · {event.body.timestamp}</p>}
 {!event.redacted&&sequence>1&&frame.delta.highlights.slice(0,3).map((s,i)=><p key={i}>{s}</p>)}
 <details><summary>All changes</summary>{!event.redacted&&frame.delta.highlights.map((s,i)=><p key={i}>{s}</p>)}<code>{event.eventHash}</code></details></>
}
