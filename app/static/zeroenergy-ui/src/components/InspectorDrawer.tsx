import {lazy,Suspense,useEffect,useMemo,useState} from 'react';
import type {CurrentUserInfo,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import type {IsolationCertificate,Permit,SwitchAction,StagedRemediationDraft} from '../../../../src/domain/zeroenergy/types';
import {activeClaims} from '../../../../src/domain/zeroenergy/lockbox';
import {callResolver,makeCommandId,openJiraIssue} from '../bridge';
import {equipmentHeading,human,plural,prose,units,utc} from '../utils/cryptoAndFormat';
import {EquipmentRelease,PermitStepper,Protection,ReturnHolds,useRecording} from './PermitStepper';
import {permitStatus,rankedPermits,restricted} from './evidence';
import {Icon} from './icons';
import {ground,groundStatus} from './scadaSymbols';

const Runbook=lazy(()=>import('./RunbookAndCertificateModal').then(m=>({default:m.RunbookAndCertificateModal})));

export function Lamp({rank}:{rank:number}){
 return <span aria-hidden="true" className="lamp" data-rank={rank}>{['▲','⟠','◐','✓','□','—'][rank]}</span>
}

function LockboxStrip({site,filterDeviceId,onPreviewMop}:{site:SiteViewPayload;filterDeviceId?:string;onPreviewMop?:()=>void}){
 const s=site.snapshot;
 const {badges,lockedDevices}=useMemo(()=>{
  const claims=activeClaims(s);
  const byLock=new Map<string,{id:string;holder:string;serial:string;devices:Set<string>;restricted:boolean}>();
  for(const c of claims){
   const eq=s.equipmentLocks[c.equipmentLockId];
   const pl=s.personalLocks[c.personalLockId];
   if(!eq||eq.removedAt||!pl||pl.removedAt)continue;
   if(filterDeviceId&&eq.deviceId!==filterDeviceId)continue;
   let entry=byLock.get(pl.id);
   if(!entry){
    const isRes=pl.holderAccountId==='restricted';
    entry={
     id:pl.id,
     holder:isRes?'Restricted':pl.holderDisplayName.replace(/\s*\(You\)/g,'').trim(),
     serial:isRes?'Locked':pl.serial,
     devices:new Set<string>(),
     restricted:isRes,
    };
    byLock.set(pl.id,entry);
   }
   entry.devices.add(eq.deviceId);
  }
  const lockedCount=Object.values(site.deviceLocks).filter(d=>d.lockCount>0&&(!filterDeviceId||d.deviceId===filterDeviceId)).length;
  return {
   badges:[...byLock.values()].map(b=>({...b,deviceList:[...b.devices].sort().join(', ')})),
   lockedDevices:lockedCount,
  };
 },[s,site.deviceLocks,filterDeviceId]);

 if(!badges.length&&!onPreviewMop)return null;
 return <section className="lockbox-strip" aria-label="Group Lockbox">
  <div className="ze-row-wrap">
   <b>Group Lockbox · {plural(badges.length,'padlock')}</b>
   <small>{plural(lockedDevices,'isolator')} secured</small>
  </div>
  {badges.length>0&&<div className="lockbox-chips">
   {badges.map(b=><span className="padlock-chip" key={b.id}>
    <Icon name="lock"/><b>{b.holder}</b><span>{b.serial}{!filterDeviceId&&b.deviceList?` · ${b.deviceList}`:''}</span>
   </span>)}
  </div>}
  {onPreviewMop&&<button type="button" onClick={onPreviewMop}>Preview MOP Packet &amp; Field Tag</button>}
 </section>;
}

export function InspectorDrawer({site,user,update,nodeId,permitId,select,simulate,restoreLoad,showProof}:{site:SiteViewPayload;user:CurrentUserInfo;update:(v:SiteViewPayload)=>void;nodeId?:string;permitId?:string;select:(id?:string,p?:string)=>void;simulate:(id:string)=>void;restoreLoad?:(id:string)=>void;showProof:(c?:IsolationCertificate)=>void}){
 const s=site.snapshot;
 const record=useRecording(site,update);
 const [previewTarget,setPreviewTarget]=useState<{targetNodeId:string;permit?:Permit}>();
 const node=s.topology.nodes.find(n=>n.id===nodeId);
 const p=permitId?s.permits[permitId]:undefined;
 const rows=rankedPermits(site).filter(p=>!node||p.scope.targetNodeId===node.id||site.deviceLocks[node.id]?.activePermitIds.includes(p.id));
 const status=p&&permitStatus(site,p);
 const obs=node&&s.observations[node.id];
 const defaultMopPermit=rows.find(r=>!restricted(r)&&(site.permitEvaluations[r.id]?.lockCount??0)>0)??rows.find(r=>!restricted(r));
 const mopAction=defaultMopPermit
  ?()=>setPreviewTarget({targetNodeId:defaultMopPermit.scope.targetNodeId,permit:defaultMopPermit})
  :node
   ?()=>setPreviewTarget({targetNodeId:node.id})
   :undefined;

 return <>
 {node?<div className="ze-row"><button className="text" onClick={()=>select()}><Icon name="back"/> Turnaround</button>
 {p&&!restricted(p)&&<button className="text" onClick={()=>openJiraIssue(p.issueKey)}>{p.issueKey} ↗</button>}</div>:<small>Live · Recorded state</small>}
 <h2>{node?equipmentHeading(node):'Turnaround · '+plural(rows.length,'permit')}</h2>
 {p&&status?<><p className="permit-summary">{restricted(p)?'Restricted permit scope':p.summary}</p>
 <p role="status"><Lamp rank={status.rank}/> {status.rank===2?status.next:status.label+' · '+status.next}</p>
 <PermitStepper key={p.id} {...{site,user,update,showProof,permit:p}}/></>:<>
 {!node&&<ReturnHolds {...{site,user,record}}/>}
 {record.failure&&<p role="alert" className="hazard">{prose(record.failure.error.message)}</p>}
 {!node&&site.activeDriftAlerts?.map(a=><button className="list-row hazard" key={a.eventSequence} onClick={()=>select(a.equipmentId,a.permitId)}>Drift · {a.issueKey} · {prose(a.summary)}</button>)}
 {!node&&<LockboxStrip site={site} onPreviewMop={mopAction}/>}
 {node&&<><p>{ground(node)?'Grounding switch':human(node.kind)}{node.ratedLabel?' · '+units(node.ratedLabel):''}</p>
 {node.kind==='RACK_LOAD'&&(()=>{
  const liveFeeds=site.observedReachability.energizedPorts.filter(port=>port.nodeId===node.id).length;
  const totalFeeds=Math.max(1,node.ports.length);
  return <>
   <b className={liveFeeds===0?'hazard':liveFeeds<totalFeeds?'elec':'verified'}>
    {liveFeeds===0?`BLACKOUT · 0/${totalFeeds} feeds energized`:liveFeeds<totalFeeds?`Degraded · ${liveFeeds}/${totalFeeds} feeds energized`:`Full redundancy · ${liveFeeds}/${totalFeeds} feeds energized`}
   </b>
   {liveFeeds<totalFeeds&&restoreLoad&&<button type="button" className="primary" onClick={()=>restoreLoad(node.id)}>Find Safe Power Restoration Route</button>}
  </>;
 })()}
 {obs&&<b>{ground(node)?groundStatus(obs.position):human(obs.position)} {obs.fault!=='NONE'?human(obs.fault):''}</b>}
 {node.device&&<><p>{node.device.approvedIsolationDevice?'Approved isolator':node.kind==='BLEED_VALVE'?'Discharge device':'Control only'} · {node.device.procedureId}</p>
 <button className="primary" onClick={()=>simulate(node.id)}>Simulate operating</button>
 <LockboxStrip site={site} filterDeviceId={node.id} onPreviewMop={mopAction}/>
 <h3>Who remains protected</h3><Protection {...{site,id:node.id,user}}/>
 <EquipmentRelease {...{site,user,record}} deviceId={node.id}/></>}
 {!node.device&&mopAction&&<button type="button" onClick={mopAction}>Preview MOP Packet &amp; Field Tag</button>}
 <details><summary>Terminals</summary>{node.ports.map(p=><p key={p.id}>{p.id} · {human(p.carrier)}</p>)}</details></>}
 {rows.map(p=>{
  const status=permitStatus(site,p);
  const targetNode=s.topology.nodes.find(n=>n.id===p.scope.targetNodeId);
  const targetTitle=targetNode?equipmentHeading(targetNode):p.scope.targetNodeId;
  return <button key={p.id} className="list-row permit-row" disabled={restricted(p)} onClick={()=>select(p.scope.targetNodeId,p.id)}>
  <b><Lamp rank={status.rank}/><span className="permit-row-head">{p.issueKey} · {targetTitle}</span><span className="lock"><Icon name="lock"/>{site.permitEvaluations[p.id]?.lockCount??'—'}</span></b>
  <span className="permit-summary">{restricted(p)?'Restricted permit scope':p.summary}</span>
  <span>{status.rank===2?status.next:status.label+' · '+status.next}</span></button>
 })}
 {!node&&<details><summary>Equipment index · {s.topology.nodes.length}</summary>{s.topology.nodes.map(n=><button key={n.id} className="list-row" onClick={()=>select(n.id)}>{equipmentHeading(n)}</button>)}</details>}
 </>}
 {previewTarget&&<Suspense fallback="Preparing…"><Runbook site={site} targetNodeId={previewTarget.targetNodeId} permit={previewTarget.permit} onClose={()=>setPreviewTarget(undefined)}/></Suspense>}
 </>
}

export function FieldReview({site,user,actions,draft,recorded,update,cancel}:{site:SiteViewPayload;user:CurrentUserInfo;actions:SwitchAction[];draft?:StagedRemediationDraft;recorded:number;update:(s:SiteViewPayload)=>void;cancel:()=>void}){
 const s=site.snapshot, {siteId,stamp}=s;
 const [checked,setChecked]=useState<number[]>([]),[status,setStatus]=useState('Checking current revision…'),[busy,setBusy]=useState(false);
 const positions=new Map(Object.entries(s.observations).map(([id,o])=>[id,o.position]));
 const review=actions.map(({deviceId,desiredPosition},index)=>{
  const from=positions.get(deviceId);
  if(index>=recorded)positions.set(deviceId,desiredPosition);
  return {deviceId,desiredPosition,from};
 });
 useEffect(()=>{
  let active=true;
  void (async()=>{
   const head=await callResolver('getSiteHeadStatus',{siteId});
   if(!active)return;
   if(!head.ok||head.data.stamp!==stamp||head.data.headEventHash!==site.headEventHash||
    draft&&(draft.payload.stagedRevision!==s.revision||!site.stagedDrafts.some(d=>d.id===draft.id&&d.status==='PENDING'))){
    setStatus('Facility changed · review again');return
   }
   const ok=recorded<review.length&&review.slice(recorded).every(({deviceId:id,desiredPosition,from})=>{
    const n=s.topology.nodes.find(n=>n.id===id),o=s.observations[id];
    return n?.device&&n.kind!=='BLEED_VALVE'&&o?.fault==='NONE'&&from&&['OPEN','CLOSED'].includes(from)&&from!==desiredPosition&&site.deviceLocks[id]?.lockCount===0&&!Object.values(s.equipmentLocks).some(l=>l.deviceId===id&&!l.removedAt);
   });
   if(!ok){setStatus('Device unavailable or locked');return}
   const r=await callResolver('simulateSwitch',{siteId,actions:actions.slice(recorded)});
   if(active)setStatus(r.ok&&r.data.snapshotRevision===s.revision&&r.data.decision==='NO_MODELED_CONFLICT'?'':'Operation blocked · review required');
  })();
  return ()=>{active=false};
 },[actions,recorded,site,draft]);
 // A staged draft commits atomically. Direct field records require a fresh
 // snapshot and an explicit sign-off for each successive operation.
 const attested=draft?checked.length===actions.length:checked.includes(recorded);
 return <><button className="text" disabled={busy} onClick={cancel}>← Back to Live</button><h2>Recorded state</h2>
 <p>{user.displayName} · Rev {s.revision}</p>
 {draft&&<p>{prose(draft.rationale)} · {utc(draft.stagedAt)}</p>}
 <p role="status">{status||'No modeled conflict'}</p>
 {review.map(({deviceId:id,desiredPosition,from},i)=>{
  const targetNode=s.topology.nodes.find(n=>n.id===id);
  return <div className="ruled" key={i}>
   <b>{i+1}. {targetNode?equipmentHeading(targetNode):id} · {i<recorded?'Recorded ':human(from??'Unknown')+' → '}{human(desiredPosition)}</b>
   {i>=recorded&&<small>{site.deviceLocks[id]?.activeIssueKeys.join(', ')||'No dependent permits'}</small>}
   {(draft||i===recorded)&&<label className="attest"><input type="checkbox" disabled={!!status||busy} checked={checked.includes(i)}
    onChange={e=>setChecked(e.target.checked?[...checked,i]:checked.filter(k=>k!==i))}/>
    I confirm the field operation on {id} was performed and the displayed position matches my observation.</label>}
  </div>;
 })}
 <button className="primary" disabled={busy||!attested||!!status} onClick={async()=>{
  setBusy(true);
  const req={siteId,expectedStamp:stamp,commandId:makeCommandId('field')};
  const r=draft?await callResolver('dismissOrApplyDraft',{...req,draftId:draft.id,action:'APPLY',confirmedActionCount:checked.length}):await callResolver('operateUnlockedDevice',{...req,...actions[recorded]});
  if(r.ok)update(r.data);else{setStatus(prose(r.message));setBusy(false)}
 }}>{actions.length===1?'Record Field Operation':draft?`Record ${actions.length} field operations`:`Record operation ${recorded+1} of ${actions.length}`}</button></>
}
