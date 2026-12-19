import {useEffect,useState} from 'react';
import type {SimulationResult, SwitchAction, Witness, ServiceGoal} from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import {callResolver,openJiraIssue} from '../bridge';
import { Icon } from './icons';

export function serviceGoal(site:SiteViewPayload,target?:string):ServiceGoal|undefined {
 const loads=site.snapshot.topology.nodes.filter(n=>n.kind==='RACK_LOAD');
 const load=loads.find(n=>n.id===target)??(loads.length===1?loads[0]:undefined);
 if(!load?.ports.length || site.observedReachability.status!=='COMPLETE')return;
 return {targetNodeId:load.id,minEnergizedPorts:Math.min(load.ports.length,site.observedReachability.energizedPorts.filter(p=>p.nodeId===load.id).length+1)};
}
export function suggestion(site:SiteViewPayload,id?:string):SwitchAction[]{
 const {topology:t,observations:o}=site.snapshot;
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
export function witnessFor(result?:SimulationResult,target?:string) {
 return result?.allBlockingPermits.flatMap(p=>p.witnesses).sort((a,b)=>
  Number(b.target.nodeId===target)-Number(a.target.nodeId===target)||b.physicalHops-a.physicalHops||a.physicalEdgeIds.join().localeCompare(b.physicalEdgeIds.join()))[0];
}
export const verdict=(r?:SimulationResult)=>!r?'Checking…':r.decision==='BLOCKED'?'BLOCKED':r.decision==='UNKNOWN'?'Unknown · evidence incomplete':'SAFE · No modeled conflict';
export function alternative(r?:SimulationResult) {
 const a=r?.safeAlternative;
 return a&&['OPTIMAL','FEASIBLE_UNPROVEN'].includes(a.status)&&a.actions.length?a:undefined;
}
export function EnergyStrip({site,ids,label}:{site:SiteViewPayload;ids:string[];label:string}) {
 return <div className="energy-strip" aria-label={label+' '+ids.join(' → ')}><small>{label}</small>{ids.map((id,i)=><span key={i}>{i?' ─ ':''}{id}{site.deviceLocks[id]?.lockCount>0&&<b className="lock"><Icon name="lock"/>{site.deviceLocks[id].lockCount}</b>}</span>)}</div>
}
export function SimulationVerdictCard({site,result,error,queue,setQueue,goal,witness,compare,onCompare,onReview}:{
 site:SiteViewPayload;result?:SimulationResult;error?:string;queue:SwitchAction[];setQueue:(a:SwitchAction[])=>void;goal?:ServiceGoal;witness?:Witness;compare?:boolean;onCompare?:()=>void;onReview?:(actions:SwitchAction[])=>void;
}){
 const alt=alternative(result),other=result?.safeAlternative;
 const actions=alt?.actions??(result?.decision==='NO_MODELED_CONFLICT'&&other?.actions.length!==0?queue:[]);
 const stepUp=witness?.nodeIds.includes('XFMR-1')&&witness.nodeIds.indexOf('MV-LINE')>witness.nodeIds.indexOf('XFMR-1');
 const nodes=site.snapshot.topology.nodes.filter(n=>n.device);
 const recorded=site.observedReachability.energizedPorts.filter(p=>p.nodeId===goal?.targetNodeId).length;
 return <section className="simulation">
 <small>What-if · exploration only</small>
 <h2 aria-live="polite" className={result?.decision==='BLOCKED'?'hazard':''}>{error??(!queue.length?'Select a device':verdict(result))}</h2>
 {queue.map(({deviceId,desiredPosition},i)=><div className="ze-row" key={i}>
 <select aria-label={'Device '+(i+1)} value={deviceId} onChange={e=>setQueue(queue.map((a,k)=>i===k?suggestion(site,e.target.value)[0]??a:a))}>{nodes.map(n=><option key={n.id}>{n.id}</option>)}</select>
 <select aria-label={'Proposed position '+(i+1)} value={desiredPosition} onChange={e=>setQueue(queue.map((a,k)=>i===k?{deviceId,desiredPosition:e.target.value as SwitchAction['desiredPosition']}:a))}><option>OPEN</option><option>CLOSED</option></select></div>)}
 {goal&&<p>Service goal · {goal.targetNodeId} ≥ {goal.minEnergizedPorts} {goal.minEnergizedPorts===1?'feed':'feeds'}</p>}
 {result&&<>
 {result.bleedBlowoutHazards?.map(h=><p className="hazard" key={h.bleedDeviceId}>{h.carrier.startsWith('ELECTRICAL')?'Bolted ground':'Open bleed'} · {h.summary}<br/>{h.witness.join(' → ')}</p>)}
 {stepUp&&<strong className="hazard">STEP-UP · 800 V DC → 480 V AC → 13.8 kV</strong>}
 {witness&&<p className="path-text">{witness.nodeIds.join(' → ')}</p>}
 {result.allBlockingPermits.length>0&&<p>{result.allBlockingPermits.length} blocking {result.allBlockingPermits.length===1?'permit':'permits'} · {result.newlyExposedPermits.length} newly exposed</p>}
 {!witness&&result.conflictingLockIds.length>0&&<p>Held by {result.conflictingLockIds.length} locks</p>}
 {result.residualsRecharged.length>0&&<p className="hazard">Recharge · {result.residualsRecharged.join(', ')}</p>}
 {alt?<div className="comparison-review">
 <b>Alternative · {alt.actions.map(a=>a.deviceId+' '+a.desiredPosition).join(' → ')}</b>
 <p>{alt.energizedPathNodeIds.join(' → ')}</p>
 {alt.status==='FEASIBLE_UNPROVEN'&&<p>Feasible · optimality unproven</p>}
 {onCompare&&<button className="primary" onClick={onCompare}>{compare?'Show hazard':'Compare '+alt.actions[0].deviceId+' route'}</button>}
 {compare&&queue.filter(a=>site.snapshot.observations[a.deviceId]?.position.startsWith('LOCKED_')).map((a,i)=><p key={i}>{a.deviceId} remains {site.snapshot.observations[a.deviceId].position.replace('_',' ').toLowerCase()}</p>)}
 {compare&&goal&&<p>{goal.targetNodeId} · Recorded {recorded}N · Preview {goal.minEnergizedPorts===1?'N':goal.minEnergizedPorts+'N'}</p>}
 </div>:other&&<p>{other.status==='INFEASIBLE'?'No feasible restoration found':other.status==='SEARCH_INCOMPLETE'?'Search incomplete':'Service already available · No change required'}</p>}
 {actions.length>0&&onReview&&(!alt||compare)&&<button onClick={()=>onReview(actions)}>Switch to Recorded State to Record Field Operation</button>}
 {result.allBlockingPermits.map((p,i)=><div className="ruled" key={i}>{p.redacted||p.issueKey.startsWith('[')?'[Restricted Permit]':<button className="text" onClick={()=>openJiraIssue(p.issueKey)}>{p.issueKey}</button>} · {p.lockIds.length} {p.lockIds.length===1?'lock':'locks'}
 <p>{p.redacted?'Restricted work scope':p.reasons.join(' · ')}</p></div>)}
 </>}
 <div className="ze-row-wrap"><button disabled={!queue.length} onClick={()=>setQueue(queue.slice(0,-1))}>Undo</button><button disabled={!queue.length} onClick={()=>setQueue([])}>Clear</button>
 <select aria-label="Add operation" value="" onChange={e=>setQueue([...queue,...suggestion(site,e.target.value)])}><option value="" disabled>Add operation</option>{nodes.map(n=><option key={n.id}>{n.id}</option>)}</select></div>
 </section>
}
export function EmbeddedSimulation({site,target}:{site:SiteViewPayload;target?:string}){
 const [queue,change]=useState(()=>suggestion(site));
 const sim=useSimulation(site,queue);
 const witness=witnessFor(sim.result,target??'P-201');
 const [compare,toggle]=useState(false);
 const ids=(compare?alternative(sim.result)?.energizedPathNodeIds:witness?.nodeIds)??[];
 return <><SimulationVerdictCard {...sim} {...{site,queue,witness,compare}} setQueue={q=>{toggle(false);change(q)}} onCompare={()=>toggle(!compare)}/>
 {!!ids.length&&<EnergyStrip site={site} ids={ids} label={compare?'Comparison':'What-if'}/>}</>
}
