import {useEffect,useState} from 'react';
import type {BlockingPermit,SimulationResult, SwitchAction, TopologyNode, Witness, ServiceGoal} from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import {callResolver,openJiraIssue} from '../bridge';
import {equipmentHeading,human,plural,prose,units} from '../utils/cryptoAndFormat';
import {equipmentRole} from '../utils/plainLabels';
import { Icon } from './icons';

function deviceOptionLabel(topologyId:string,n:TopologyNode){
 const full=equipmentHeading(n);
 if(full.length<=22)return full;
 const role=equipmentRole(topologyId,n).full;
 return role&&role.toLowerCase()!==n.id.toLowerCase()?`${n.id} · ${role}`:full;
}

export function serviceGoal(site:SiteViewPayload,target?:string):ServiceGoal|undefined {
 const loads=site.snapshot.topology.nodes.filter(n=>n.kind==='RACK_LOAD');
 const load=loads.find(n=>n.id===target)??(loads.length===1?loads[0]:undefined);
 if(!load?.ports.length || site.observedReachability.status!=='COMPLETE')return;
 return {targetNodeId:load.id,minEnergizedPorts:Math.min(load.ports.length,site.observedReachability.energizedPorts.filter(p=>p.nodeId===load.id).length+1)};
}
export function suggestion(site:SiteViewPayload,id?:string):SwitchAction[]{
 const {topology:t,observations:o}=site.snapshot;
 if(!id&&t.id==='process-200'&&o.VI&&o.V0)return [{deviceId:'VI',desiredPosition:'CLOSED'},{deviceId:'V0',desiredPosition:'OPEN'}];
 const defaults:Record<string,string>={'hall-4':'TB-1','process-200':'V0','microgrid-500':'CB-BESS'};
 const deviceId=t.nodes.find(n=>n.id===id&&n.device)?.id??defaults[t.id]??t.nodes.find(n=>n.device)?.id;
 if(!deviceId||!o[deviceId])return [];
 return [{deviceId,desiredPosition:o[deviceId].position.includes('OPEN')?'CLOSED':'OPEN'}];
}
export function useSimulation(site:SiteViewPayload,queue:SwitchAction[],target?:string) {
 const goal=serviceGoal(site,target);
 const {siteId,stamp,revision,topologyHash}=site.snapshot;
 const input=JSON.stringify({siteId,actions:queue,serviceGoal:goal});
 const key=[input,stamp,revision,topologyHash].join('/');
 const [state,setState]=useState<{key:string;result?:SimulationResult;error?:string}>();
 useEffect(()=>{
  if(!queue.length)return;
  let current=true;
  void callResolver('simulateSwitch',JSON.parse(input),{silent:true}).then(r=>{
   if(current)setState(!r.ok?{key,error:r.message}:r.data.snapshotRevision!==revision?{key,error:'Revision changed · refresh required'}:{key,result:r.data});
  });
  return ()=>{current=false};
 },[key,input,revision,queue.length]);
 return {goal,...(queue.length&&state?.key===key?state:{})};
}
type Trace=Pick<Witness,'nodeIds'> & Partial<Pick<Witness,'physicalEdgeIds'>>;
export function witnessFor(result?:SimulationResult,target?:string):Trace|undefined {
 const witnesses=result?.allBlockingPermits.filter(p=>!p.redacted).flatMap(p=>p.witnesses)??[];
 // Observed paths precede conservative proof-only paths in the solver's ordering.
 const primary=witnesses.find(w=>w.target.nodeId===target)??witnesses[0];
 const blowout=result?.bleedBlowoutHazards?.[0].witness;
 return primary??(blowout?.length?{nodeIds:blowout}:undefined);
}
export const verdict=(r?:SimulationResult)=>!r?'Checking…':r.decision==='BLOCKED'?'BLOCKED':r.decision==='UNKNOWN'?'Unknown · evidence incomplete':'No modeled conflict';
export function alternative(r?:SimulationResult) {
 const a=r?.safeAlternative;
 return a&&['OPTIMAL','FEASIBLE_UNPROVEN'].includes(a.status)&&a.actions.length?a:undefined;
}
export function EnergyStrip({site,ids,label}:{site:SiteViewPayload;ids:string[];label:string}) {
 return <div className="energy-strip" aria-label={label+' '+ids.join(' → ')}><small>{label}</small>{ids.map((id,i)=><span key={i}>{i?' ─ ':''}{id}{site.deviceLocks[id]?.lockCount>0&&<b className="lock"><Icon name="lock"/>{site.deviceLocks[id].lockCount}</b>}</span>)}</div>
}
function stepUpLabel(site:SiteViewPayload,witness?:Trace){
 const {nodes,edges}=site.snapshot.topology;
 if(!witness?.physicalEdgeIds||!nodes.some(n=>n.kind==='TRANSFORMER'&&witness.nodeIds.includes(n.id)))return;
 const levels:{volts:number;label:string}[]=[];
 for(const id of witness.physicalEdgeIds){
  const edge=edges.find(e=>e.id===id);
  if(!edge?.carrier.startsWith('ELECTRICAL'))return;
  const rating=[edge.from,edge.to].map(p=>nodes.find(n=>n.id===p.nodeId)?.ratedLabel??'')
   .map(text=>[...text.matchAll(/(\d+(?:\.\d+)?)\s*(k?V)\b/gi)]).find(values=>values.length===1)?.[0];
  if(!rating)continue;
  const kv=rating[2].toLowerCase()==='kv';
  const volts=Number(rating[1])*(kv?1000:1);
  const carrier=edge.carrier==='ELECTRICAL_DC'?' DC':kv?'':' AC';
  const label=units(`${rating[1]} ${kv?'kV':'V'}${carrier}`);
  if(levels.at(-1)?.label!==label)levels.push({volts,label});
 }
 if(levels.some((level,i)=>i&&level.volts>levels[i-1].volts))return levels.map(l=>l.label).join(' → ');
}

function BlockingPermits({site,rows}:{site:SiteViewPayload;rows:BlockingPermit[]}){
 const groups=new Map<string,BlockingPermit[]>();
 for(const row of [...rows].sort((a,b)=>a.issueKey.localeCompare(b.issueKey))){
  const hidden=row.redacted||row.issueKey.startsWith('[');
  const reasons=hidden?'Restricted work scope':row.reasons.map(prose).join('; ');
  if(!groups.has(reasons))groups.set(reasons,[]);
  groups.get(reasons)!.push(row);
 }
 return <>{[...groups].map(([reason,permits])=><div className="blockers" key={reason}>
  {reason&&<p>{reason.replace(/[.; ]+$/,'')}.</p>}
  {permits.map((p,i)=><div className="blocker" key={i}>{p.redacted||p.issueKey.startsWith('[')?'[Restricted Permit]':<>
   <button className="text" onClick={()=>openJiraIssue(p.issueKey)}>{[p.issueKey,site.snapshot.permits[p.permitId]?.scope.targetNodeId].filter(Boolean).join(' · ')}</button>
   <span>{plural(p.lockIds.length,'personal lock')}</span></>}</div>)}
 </div>)}</>;
}

export function SimulationVerdictCard({site,result,error,queue,setQueue,goal,witness,compare,onCompare,onReview,embedded,draft}:{
 site:SiteViewPayload;result?:SimulationResult;error?:string;queue:SwitchAction[];setQueue:(a:SwitchAction[])=>void;goal?:ServiceGoal;witness?:Trace;compare?:boolean;onCompare?:()=>void;onReview?:(actions:SwitchAction[])=>void;embedded?:boolean;draft?:boolean;
}){
 const alt=alternative(result),other=result?.safeAlternative;
 const actions=alt?.actions??(result?.decision==='NO_MODELED_CONFLICT'&&other?.actions.length!==0?queue:[]);
 const stepUp=stepUpLabel(site,witness);
 const nodes=site.snapshot.topology.nodes.filter(n=>n.device);
 const recorded=site.observedReachability.energizedPorts.filter(p=>p.nodeId===goal?.targetNodeId).length;
 const route=compare?alt?.energizedPathNodeIds:witness?.nodeIds;
 const proposed=new Map(queue.map(action=>[action.deviceId,action.desiredPosition]));
 const proofOnly=result?.allBlockingPermits.filter(p=>!p.redacted).flatMap(p=>p.witnesses).find(w=>
  !w.residualId&&w.nodeIds.join('/')!==witness?.nodeIds.join('/')&&w.nodeIds.some(id=>
   proposed.has(id)&&nodes.find(n=>n.id===id)?.device?.isolationPosition===proposed.get(id)));
 const altActionTitle=alt?.actions.map(a=>`${a.desiredPosition==='CLOSED'?'CLOSE':'OPEN'} ${a.deviceId}`).join(' + ');
 const targetNode=site.snapshot.topology.nodes.find(n=>n.id===goal?.targetNodeId);
 const targetPortTotal=Math.max(1,targetNode?.ports.length??2);
 const restoredFeeds=Math.min(targetPortTotal,Math.max(recorded+1,goal?.minEnergizedPorts??1));
 const dualSafe=!!(compare&&alt&&altActionTitle);
 const headingText=error??(!queue.length?'Select a device':dualSafe?`SAFE RESTORATION PROVEN · ${altActionTitle}`:verdict(result));
 const headingClass=dualSafe?'verified':result?.decision==='BLOCKED'?'hazard':result?.decision==='UNKNOWN'?'elec':'';
 const topologyId=site.snapshot.topology.id;
 return <section className="simulation">
 <small>{dualSafe?'What-if · dual comparison (blocked vs safe restore)':'What-if · exploration only'}</small>
 <h2 aria-live="polite" className={headingClass}>{headingText}</h2>
 {dualSafe&&<p className="verified">{goal?`${goal.targetNodeId} Restored (${recorded} → ${restoredFeeds}/${targetPortTotal} Feeds) · `:''}0 Padlocks Violated</p>}
 {embedded&&route?.length?<EnergyStrip site={site} ids={route} label={compare?'Comparison':'What-if'}/>:null}
 <div className={dualSafe?'rejected-shortcut':undefined}>
 {dualSafe&&<b className="hazard shortcut-kicker">Rejected Shortcut Tested (Ghosted Red)</b>}
 {queue.map(({deviceId,desiredPosition},i)=><div className="ze-row operation" key={i}>
 <select aria-label={'Device '+(i+1)} value={deviceId} onChange={e=>setQueue(queue.map((a,k)=>i===k?suggestion(site,e.target.value)[0]??a:a))}>{nodes.map(n=><option key={n.id} value={n.id}>{deviceOptionLabel(topologyId,n)}</option>)}</select>
 <select aria-label={'Proposed position '+(i+1)} value={desiredPosition} onChange={e=>setQueue(queue.map((a,k)=>i===k?{deviceId,desiredPosition:e.target.value as SwitchAction['desiredPosition']}:a))}><option value="OPEN">Open</option><option value="CLOSED">Closed</option></select></div>)}
 {goal&&!dualSafe&&<p>Service goal · {goal.targetNodeId} ≥ {plural(goal.minEnergizedPorts??1,'feed')}</p>}
 {result&&<>
 {result.bleedBlowoutHazards?.map(h=>{
  const via=h.witness.join(' → ');
  const message=h.witness.join('/')===witness?.nodeIds.join('/')?h.summary.replace(' via '+via,''):h.summary;
  return <p className="hazard" key={h.bleedDeviceId}>{units(prose(message))}</p>;
 })}
 {stepUp&&<strong className="hazard">Step-up · {stepUp}</strong>}
 {!embedded&&witness&&<p className="path-text">{witness.nodeIds.join(' → ')}</p>}
 {proofOnly&&<details><summary>Conservative proof only</summary><p>{proofOnly.nodeIds.join(' → ')}</p><p>An unlocked device is not an isolation barrier.</p></details>}
 {result.allBlockingPermits.length>0&&<p>{plural(result.allBlockingPermits.length,'blocking permit')} · {result.newlyExposedPermits.length} newly exposed</p>}
 {!witness&&result.conflictingLockIds.length>0&&<p>Held by {plural(result.conflictingLockIds.length,'lock')}</p>}
 {result.residualsRecharged.length>0&&<p className="hazard">Recharge · {result.residualsRecharged.join(', ')}</p>}
 </>}
 </div>
 {result&&<>
 {alt?<div className={'comparison-review'+(dualSafe?' comparison-proven':'')}>
 <b>{dualSafe?'Proven Safe Alternative':'Alternative'} · {alt.actions.map(a=>a.deviceId+' '+human(a.desiredPosition)).join(' → ')}</b>
 {!embedded&&<p>{alt.energizedPathNodeIds.join(' → ')}</p>}
 {alt.status==='FEASIBLE_UNPROVEN'&&<p>Feasible · optimality unproven</p>}
 {onCompare&&<button className="primary" onClick={onCompare}>{compare?'Show hazard':'Compare '+alt.actions[0].deviceId+' route'}</button>}
 {compare&&queue.filter(a=>site.snapshot.observations[a.deviceId]?.position.startsWith('LOCKED_')).map((a,i)=><p key={i}>{a.deviceId} remains {site.snapshot.observations[a.deviceId].position.replace('_',' ').toLowerCase()}</p>)}
 {compare&&goal&&<p>{goal.targetNodeId} · Recorded {plural(recorded,'feed')} · Preview ≥ {plural(goal.minEnergizedPorts??1,'feed')}</p>}
 </div>:other&&<p>{other.status==='INFEASIBLE'?'No feasible restoration found':other.status==='SEARCH_INCOMPLETE'?'Search incomplete':'Service already available · No change required'}</p>}
 {actions.length>0&&onReview&&(!alt||compare)&&<button onClick={()=>onReview(actions)}>{draft&&!alt?'Review draft':'Review in Recorded State'}</button>}
 <BlockingPermits site={site} rows={result.allBlockingPermits}/>
 </>}
 <div className="ze-row-wrap"><button disabled={!queue.length} onClick={()=>setQueue(queue.slice(0,-1))}>Undo</button><button disabled={!queue.length} onClick={()=>setQueue([])}>Clear</button>
 <select aria-label="Add operation" value="" onChange={e=>setQueue([...queue,...suggestion(site,e.target.value)])}><option value="" disabled>Add operation</option>{nodes.map(n=><option key={n.id} value={n.id}>{deviceOptionLabel(topologyId,n)}</option>)}</select></div>
 </section>
}
export function EmbeddedSimulation({site,target,review}:{site:SiteViewPayload;target?:string;review?:(actions:SwitchAction[])=>void}){
 const [queue,change]=useState(()=>suggestion(site));
 const sim=useSimulation(site,queue);
 const witness=witnessFor(sim.result,target??'P-201');
 const [compare,toggle]=useState(false);
 return <><SimulationVerdictCard embedded {...sim} {...{site,queue,witness,compare}} setQueue={q=>{toggle(false);change(q)}} onCompare={()=>toggle(!compare)}/>
 {review&&<button className="primary" onClick={()=>review(compare?alternative(sim.result)?.actions??queue:queue)}>Review in Studio</button>}</>
}
