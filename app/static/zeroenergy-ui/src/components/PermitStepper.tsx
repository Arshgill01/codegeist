import {useState,useEffect,useMemo,lazy,Suspense} from 'react';
import type {Permit,IsolationPlan,IsolationCertificate,NormalPhase,LiveDeadLiveCheck,Meter} from '../../../../src/domain/zeroenergy/types';
import type {CurrentUserInfo,SiteViewPayload,ResolverMethodMap,ResolverErrorPayload} from '../../../../src/handlers/resolverContract';
import {implausibleZeroResidual} from '../../../../src/domain/zeroenergy/reachability';
import {activeClaims,requiredDevices,pendingReturnToWorkHolds,validatePersonalLockRelease} from '../../../../src/domain/zeroenergy/lockbox';
import {ground,groundStatus} from './scadaSymbols';
import {checkBleedUnderPressure} from '../../../../src/domain/zeroenergy/runbook';
import {callResolver,makeCommandId} from '../bridge';
import {human,plural,prose,units,utc} from '../utils/cryptoAndFormat';
import {decayAt,useDecayClock} from './decay';
import {meterChecks,proof,scopedResiduals,restricted} from './evidence';
import {HandoverAndE3Modal} from './HandoverAndE3Modal';
const Runbook=lazy(()=>import('./RunbookAndCertificateModal').then(m=>({default:m.RunbookAndCertificateModal})));

type Props={site:SiteViewPayload;permit:Permit;user:CurrentUserInfo;update:(v:SiteViewPayload)=>void;showProof?:(c?:IsolationCertificate)=>void};
const steps=['Isolate','Lock','Release stored energy','Verify 0.0','Work','Clear','Restore'];
type Write='transitionPermitPhase'|'affixPersonalLock'|'releasePersonalLock'|'recordMeterEvidence'|'toggleBleedValve'|'acknowledgeEmergencyRemoval'|'releaseEquipmentLock';

export function useRecording(site:SiteViewPayload,update:Props['update']){
 const [busy,setBusy]=useState(false);
 const [failure,setFailure]=useState<{meterId?:string;error:ResolverErrorPayload}>();
 async function write<M extends Write>(method:M,body:Omit<ResolverMethodMap[M]['req'],'expectedStamp'|'commandId'|'siteId'>){
  if(busy)return;
  const {siteId,stamp}=site.snapshot;
  setBusy(true);setFailure(undefined);
  const result=await callResolver(method,{...body,siteId,expectedStamp:stamp,commandId:makeCommandId(method)} as ResolverMethodMap[M]['req']);
  setBusy(false);
  if(result.ok)update(result.data);
  else setFailure({meterId:'meterId'in body?String(body.meterId):undefined,error:result});
 }
 return {busy,write,failure,clearFailure:()=>setFailure(undefined)};
}
type Recording=ReturnType<typeof useRecording>;

export function ReturnHolds({site,user,record}:{site:SiteViewPayload;user:CurrentUserInfo;record:Recording}){
 return pendingReturnToWorkHolds(site.snapshot,user.accountId).map(h=><section className="return-hold" key={h.id}>
  <b className="hazard">Return-to-work hold · {h.issueKey} · {h.removedLockSerial}</b>
  <p>Supervisor: {h.supervisorDisplayName}<br/>Witness: {h.witnessName}<br/>{utc(h.removedAt)}</p>
  <button disabled={record.busy} onClick={()=>record.write('acknowledgeEmergencyRemoval',{removalId:h.id})}>Acknowledge</button>
 </section>);
}

export function EquipmentRelease({site,user,deviceId,record}:{site:SiteViewPayload;user:CurrentUserInfo;deviceId:string;record:Recording}){
 const s=site.snapshot;
 const locks=Object.values(s.equipmentLocks).filter(l=>!l.removedAt&&l.deviceId===deviceId);
 if(!locks.length||!site.deviceLocks[deviceId]?.canReleaseEquipmentLock)return null;
 const permitted=s.isExample||locks.every(l=>s.lockboxes[l.boxId]?.coordinatorId===user.accountId);
 return <>
  <button disabled={record.busy||!permitted}
   onClick={()=>record.write('releaseEquipmentLock',{deviceId})}>Release Equipment Lock · {deviceId}</button>
  {!permitted&&<small>Only the group lockbox coordinator can release this lock.</small>}
 </>;
}

const clockTime=(ms:number)=>utc(Math.ceil(ms/1000)*1000).slice(11);
function refusal(error:ResolverErrorPayload,m:Meter){
 const d=error.details;
 if(error.code==='EVIDENCE_IMPLAUSIBLE'&&typeof d?.earliestZeroAt==='string'){
  const modeled=typeof d.modeledResidualValue==='number'?` · modeled value ${units(d.modeledResidualValue.toFixed(m.precision)+' '+m.unit)}`:'';
  return `Refused until ${clockTime(Date.parse(d.earliestZeroAt))}${modeled} · logged as implausible`;
 }
 if(d?.eventType==='METER_LIVE_DETECTED')return `Live energy detected · ${units(`${d.reading} ${m.unit}`)} · logged, zero-energy verification refused`;
 return prose(error.message);
}

function MeterSection({site,permitId,m,now,record,decay,controls}:{site:SiteViewPayload;permitId:string;m:Meter;now:number;record:Recording;decay:ReturnType<typeof decayAt>[];controls:boolean}){
 const [instrument,setInstrument]=useState('');
 const [live,setLive]=useState('');
 const [pre,setPre]=useState('');
 const [reading,setReading]=useState('');
 const [post,setPost]=useState('');
 const [confirm,setConfirm]=useState<string>();
 const {id,precision,unit}=m;
 const zero=precision?'0.'+'0'.repeat(precision):'0';
 const coveredDecay=decay.filter(d=>d.r.meterIds.includes(id));
 const early=reading.trim()===zero&&implausibleZeroResidual(site.snapshot,m,now);
 const until=early&&early.decay.earliestZeroAt;
 const confirming=!!until&&confirm===site.snapshot.stamp;
 const error=record.failure?.meterId===id?record.failure.error:undefined;
 const nominalLive=id==='M-DC'?'800.0':id==='M-13K'?'13800.0':'480.2';

 const prefillValid=()=>{
  setConfirm(undefined);
  if(error)record.clearFailure();
  if(unit==='V'){
   setInstrument('FLUKE-87V-CAL');
   setLive(id==='M-DC'?'800V DC Proving Unit':'480V Proving Unit');
   setPre(nominalLive);
   setReading(zero);
   setPost(nominalLive);
  }else{
   setInstrument('ASHCROFT-DG25');
   setReading(zero);
  }
 };

 const triggerEarlyPhysicsGuard=()=>{
  setConfirm(undefined);
  if(error)record.clearFailure();
  if(unit==='V'){
   setInstrument('FLUKE-87V-CAL');
   setLive(id==='M-DC'?'800V DC Proving Unit':'480V Proving Unit');
   setPre(nominalLive);
   setReading(zero);
   setPost(nominalLive);
  }else{
   setInstrument('ASHCROFT-DG25');
   setReading(zero);
  }
  const unopenedBleed=coveredDecay.find(d=>d.since===undefined)?.r.bleedDeviceIds.find(bId=>{
   const pos=site.snapshot.observations[bId]?.position;
   return pos==='CLOSED'&&!checkBleedUnderPressure(site.snapshot,bId).blocked;
  });
  if(unopenedBleed&&controls){
   void record.write('toggleBleedValve',{deviceId:unopenedBleed,desiredPosition:'OPEN'});
  }
 };

 return <>
 <div className="ze-row-wrap meter-presets">
  {coveredDecay.length>0&&<button type="button" disabled={!controls||record.busy} onClick={triggerEarlyPhysicsGuard}>
   Test Early 0.0 {unit} (Physics Guard)
  </button>}
  <button type="button" disabled={!controls||record.busy} onClick={prefillValid}>
   {unit==='V'?'Prefill Valid 0.0 Live-Dead-Live':`Prefill Valid ${zero} ${unit}`}
  </button>
 </div>
 <form data-meter={id} onInput={()=>{
  setConfirm(undefined);
  if(error)record.clearFailure();
 }} onSubmit={event=>{
  event.preventDefault();
  if(until&&!confirming){setConfirm(site.snapshot.stamp);return}
  setConfirm(undefined);
  const liveDeadLiveCheck:LiveDeadLiveCheck|undefined=live.trim()?{knownLiveSourceLabel:live.trim(),preTestLiveReading:pre.trim(),targetDeadReading:reading.trim(),postTestLiveReading:post.trim(),unit}:undefined;
  void record.write('recordMeterEvidence',{permitId,meterId:id,reading:reading.trim(),instrumentId:instrument.trim(),liveDeadLiveCheck});
 }}>
 <label>Instrument ID<input required name="instrument" value={instrument} onChange={e=>setInstrument(e.target.value)}/></label>
 {unit==='V'&&<><small>NFPA 70E · Live-Dead-Live</small><label>Known live source<input name="live" required value={live} onChange={e=>setLive(e.target.value)}/></label><label>Before · V<input name="pre" required inputMode="decimal" value={pre} onChange={e=>setPre(e.target.value)}/></label></>}
 {coveredDecay.map(d=><b key={d.r.id} className="decay">{d.r.id} · {d.label}</b>)}
 <label>Field reading · {unit}<input name="reading" required inputMode="decimal" value={reading} onChange={e=>setReading(e.target.value)}/></label>
 {unit==='V'&&<label>After · V<input name="post" required inputMode="decimal" value={post} onChange={e=>setPost(e.target.value)}/></label>}
 {until&&!error&&<p className="hazard" role="status">Refused until {clockTime(Date.parse(until))} (logged as implausible)</p>}
 {error&&<p className="hazard" role="alert">{refusal(error,m)}</p>}
 <button disabled={record.busy}>{confirming?'Confirm logged refusal':'Record reading'} · {id}</button></form></>;
}

export function Protection({site,id,user,permit}:{site:SiteViewPayload;id:string;user:CurrentUserInfo;permit?:Permit}) {
 const d=site.deviceLocks[id];if(!d)return null;
 const leaving=d.activePersonalLocks.filter(l=>l.holderAccountId===user.accountId&&l.permitIds.length===1&&l.permitIds[0]===permit?.id);
 return <div className="ruled"><b>{id} · {plural(d.lockCount,'lock')}</b>{leaving.length>0&&<span> → {d.lockCount-leaving.length} after my release</span>}
 <p>{d.activeIssueKeys.join(' · ')||'No dependent permits'}</p>
 {d.activePersonalLocks.map((l,i)=><div key={i}>{l.holderAccountId==='restricted'?'Restricted holder':l.serial+' · '+l.holderDisplayName} · {l.issueKeys.join(', ')}</div>)}
 {d.releaseBlockReasons.map((reason,i)=><small key={i}>{prose(reason)}</small>)}</div>
}
export function PermitStepper({site,permit:p,user,update,showProof}:Props) {
 const s=site.snapshot,e=site.permitEvaluations[p.id];
 const record=useRecording(site,update);
 const {busy,write,failure}=record;
 const [modal,setModal]=useState<'handover'|'e3'|'print'>();
 const [barriers,setBarriers]=useState<1|2>(1);
 const [proofVisible,setProofVisible]=useState(true);
 const [result,setPlan]=useState<IsolationPlan>();
 const [planError,setPlanError]=useState('');
 const plan=result&&result.snapshotRevision===s.revision&&result.topologyHash===s.topologyHash&&result.targetNodeId===p.scope.targetNodeId&&result.minBarriers===barriers?result:undefined;
 const [open,setOpen]=useState<number>();
 const now=useDecayClock(site,undefined,e?.gate?.validUntilMs);
 const residuals=scopedResiduals(site,p);
 const decay=residuals.map(r=>{
  const d=decayAt(site,r,now,e?.residualDecay?.find(status=>status.residualId===r.id));
  return e&&!e.unresolvedResidualIds.includes(r.id)?{...d,label:'Discharged · evidence accepted'}:d;
 });
 const claims=activeClaims(s).filter(c=>c.permitId===p.id);
 const devices=requiredDevices(p);
 const isolators=devices.filter(id=>p.isolationRequirements.find(r=>r.deviceId===id)?.purpose!=='DISSIPATE');
 const missing=e?.missingIsolators.filter(i=>i.purpose==='ISOLATE')??[];
 const active=p.phase==='RESTORED'?6:p.phase==='CLEARANCE_REQUESTED'?claims.length?5:6:p.phase==='WORK_ACTIVE'?4:
  !s.topology.verified||missing.some(r=>!s.observations[r.deviceId]?.position.endsWith(r.requiredPosition))?0:
  !claims.length||missing.length||p.phase==='DRAFT'?1:decay.some(d=>!d.ready)?2:!e?.zeroEnergyVerified||p.phase==='ISOLATION_LOCKED'?3:4;
 const isGround=(id:string)=>ground(s.topology.nodes.find(n=>n.id===id));
 const step=open??(failure?.meterId?3:active);
 const singleFallback=barriers===2&&plan?.doubleBlockProven===false&&plan.status==='OPTIMAL'&&plan.certificate?.minBarriers===1;
 // A failed DBB search can return a valid one-barrier cut. Verify and label only that weaker claim.
 const cert=useMemo(()=>plan?proof(site,plan.certificate,{
  targetNodeId:p.scope.targetNodeId,barriers:singleFallback?1:barriers,isolators:plan.isolators.map(a=>a.deviceId),
 }):barriers===1?proof(site,e?.certificate,{permit:p}):undefined,[site,p,plan,barriers,e,singleFallback]);
 useEffect(()=>{
  if(step!==0||restricted(p))return;
  let current=true;
  setPlanError('');
  void callResolver('computeMinCut',{siteId:s.siteId,equipmentId:p.scope.targetNodeId,minBarriers:barriers}).then(r=>{
   if(!current)return;
   if(r.ok&&r.data.topologyHash===s.topologyHash&&r.data.snapshotRevision===s.revision&&r.data.targetNodeId===p.scope.targetNodeId&&r.data.minBarriers===barriers)setPlan(r.data);
   else setPlanError(r.ok?'Scope or revision changed. Refresh required.':prose(r.message));
  });
  return ()=>{current=false};
 },[step,barriers,s.siteId,s.stamp,p.id]);
 useEffect(()=>{showProof?.(proofVisible?cert:undefined);return ()=>showProof?.(undefined)},[proofVisible,cert,showProof]);
 if(!e||restricted(p))return <p>Evidence unavailable</p>;
 const notCleared=p.phase!=='RESTORED';
 const holds=pendingReturnToWorkHolds(s,user.accountId);
 const unacknowledged=p.emergencyRemovals?.filter(h=>h.returnToWorkNotificationHold&&!h.acknowledgedAt&&h.absentHolderAccountId!==user.accountId);
 const controls=notCleared&&!busy;
 const own=claims.some(c=>c.workerAccountId===user.accountId);
 const release=validatePersonalLockRelease(s,p.id,user.accountId);
 const coordinator=p.coordinatorId===user.accountId;
 const expired=e.gate?.validUntilMs!=null&&e.gate.validUntilMs<=now;
 const allowed=e.gate?.workActiveAllowed&&!expired;
 const transition=(phase:NormalPhase,label:string)=>{
  const gate=e.canTransitionTo[phase];
  return <><button disabled={!controls||!gate.allowed||phase==='WORK_ACTIVE'&&(!allowed||holds.length>0)} onClick={()=>write('transitionPermitPhase',{permitId:p.id,targetPhase:phase})}>{label}</button>
   {!gate.allowed&&<small>{prose(gate.reasons.join(' '))}</small>}</>
 };
 const divergence=plan?.observedVsProofDivergence;
 const live=e.observedVsProofDivergence;
 const evidence=meterChecks(site,p,now);
 const summary=[isolators.join(', ')||'Review scope',plural(e.lockCount,'personal lock'),decay.map(d=>`${d.r.id} · ${d.label}`).join('\n')||'None in scope',e.missingMeterIds.length?e.missingMeterIds.join(', ')+' due':e.zeroEnergyVerified?'Evidence accepted':'Review coverage',p.phase==='WORK_ACTIVE'?'Active':'Jira gate',plural(claims.length,'claim'),p.phase==='RESTORED'?'Recorded':'After clearance'];
 return <section className="stepper">
 <div className="ze-row stepper-top">
  <small>OSHA 1910.147(d)–(e) · {p.scope.procedureId}</small>
  {showProof&&cert&&cert.k!==null&&<button type="button" className="proof-toggle" aria-pressed={proofVisible} onClick={()=>setProofVisible(v=>!v)}>Show Menger Proof Lanes ({cert.k>1?`P1..P${cert.k}`:'P1'})</button>}
 </div>
 {unacknowledged?.map(h=><p className="hazard" key={h.id}>E3 return-to-work hold · {h.absentHolderDisplayName} · acknowledgement pending</p>)}
 <ReturnHolds {...{site,user,record}}/>
 {failure&&!failure.meterId&&<p className="hazard" role="alert">{prose(failure.error.message)}</p>}
 {steps.map((name,i)=><section className="step" key={i} data-current={i===active}>
 <button className="step-head" aria-current={i===active?'step':undefined} aria-expanded={step===i} onClick={()=>setOpen(step===i?-1:i)}><span>{i+1}</span><b>{name}</b><small>{summary[i]}</small></button>
 {step===i&&<div className="step-body">
 {i===0&&<>
 <p>Notify workers. Verify shutdown and positions.</p>
 <div className="barrier-choice" role="group" aria-label="Required barriers">{([1,2] as const).map(k=><button key={k} aria-pressed={barriers===k} onClick={()=>setBarriers(k)}>{k===1?'1 barrier':'2 barriers · DBB'}</button>)}</div>
 {planError&&<p className="hazard">{planError}</p>}
 {barriers===2&&plan&&(!plan.doubleBlockProven||cert?.minBarriers!==2?<div className="dbb">
  <strong className="hazard">Double isolation not proven</strong>
  {singleFallback&&cert&&<div>A single-barrier minimum is available</div>}
  {!!plan.unavoidableSingleBarriers?.length&&<small>Unavoidable single barriers: {plan.unavoidableSingleBarriers.map(prose).join(', ')}</small>}
 </div>:<strong className="verified">Double isolation proven</strong>)}
 <table className="isolation"><thead><tr><th>Device</th><th>Required</th><th>Recorded</th></tr></thead>
 <tbody>{(plan?.isolators??p.isolationRequirements).map(a=><tr key={a.deviceId}><td>{a.deviceId}</td><td>{human(a.requiredPosition)}</td><td>{human(s.observations[a.deviceId]?.position??'Unknown')}</td></tr>)}</tbody></table>
 {cert&&cert.k!==null?<details className="proof-result"><summary className="verified">
  {plural(cert.k,'independent path')} · ≥{plural(cert.minBarriers*cert.k,'equipment lock')}
  <span>{cert.optimalityCertified?'Optimal':'Sufficient'} · verified in browser</span></summary>
 {cert.paths.map((path,j)=><p key={j}>P{j+1} · {path.portKeys.join(' → ')} · ⟂ {path.deviceIds.filter(id=>cert.cutDeviceIds.includes(id)).join(', ')}</p>)}</details>:
 <p>{plan?.certificate?'Certificate unconfirmed':plan?human(plan.status):planError?'Solver unavailable':'Checking proof…'}</p>}
 {divergence?.diverges&&<details><summary>Check valve · observed vs proven</summary><p>{divergence.explanation}</p></details>}
 {live?.diverges&&<div className="hazard"><b>Recorded state · proof differs</b><p>{live.differingDevices.join(', ')} · No isolation credit</p><p>{live.witnessPath.join(' → ')}</p></div>}
 </>}
 {i===1&&<>
 <h3>Who remains protected</h3>{devices.map(id=><Protection key={id} {...{site,id,user,permit:p}}/>)}
 {controls&&!own&&(coordinator||s.isExample||!p.authorizedWorkerIds.length||p.authorizedWorkerIds.includes(user.accountId))&&<button disabled={!!holds.length||!isolators.length} onClick={()=>write('affixPersonalLock',{permitId:p.id,deviceIds:isolators})}>Confirm isolation and affix my lock</button>}
 {p.phase==='DRAFT'&&transition('ISOLATION_LOCKED','Record locked isolation')}
 {own&&<button onClick={()=>setModal('handover')}>Shift handover</button>}
 {coordinator&&p.phase!=='WORK_ACTIVE'&&<button onClick={()=>setModal('e3')}>Emergency removal · E3</button>}
 </>}
 {i===2&&<>{!decay.length&&<p>No stored energy in scope</p>}
 {decay.map(({r,since,remaining,label,until})=><div key={r.id} className="ruled" data-discharging={since!==undefined&&remaining>0}>
 <b className="decay">{r.id} · {label}</b>
 <small>Epoch {s.residuals[r.id]?.dischargeEpoch} · {r.dischargeProcedureId}{r.reaccumulationPossible?' · monitor for reaccumulation':''}</small>
 {until>0&&<small>Earliest test · {utc(Math.ceil(until/1000)*1000)}</small>}
 {r.bleedDeviceIds.map(deviceId=>{
  const guard=checkBleedUnderPressure(s,deviceId);
  const position=s.observations[deviceId]?.position;
  return <div key={deviceId} className="ze-row-wrap discharge">{deviceId} · {isGround(deviceId)?groundStatus(position):human(position??'Unknown')}
   {since===undefined&&<button disabled={!controls||guard.blocked||!s.topology.verified||!!missing.length||site.proofReachability.status!=='COMPLETE'} onClick={()=>write('toggleBleedValve',{deviceId,desiredPosition:'OPEN'})}>{isGround(deviceId)?'Record ground engagement':'Record vent opening'} · {deviceId}</button>}
   {guard.blocked&&<p className="hazard">{prose(guard.reason??'Discharge route blocked')}</p>}</div>
 })}</div>)}</>}
 {i===3&&<>
 {evidence.map(({id,m,checks,valid,latest})=><div className="ruled" key={id}><b>{id} · {latest?units(latest.reading+' '+latest.unit):'No reading'} {valid?'✓':''}</b>
 <details><summary>Freshness · {m?.procedureId}</summary>{latest&&<p>{latest.instrumentId} · {utc(latest.measuredAt)} · {latest.verifiedByName}</p>}
 {Object.entries(checks).map(([label,pass])=><div key={label}>{label} · {typeof pass==='string'?pass:pass?'Verified':'Not verified'}</div>)}
 {e.evidenceSustained&&<p>Proof sustained during active work</p>}</details>
 {m&&notCleared&&<MeterSection {...{site,m,now,record,decay,controls}} permitId={p.id}/>}
 </div>)}
 {p.phase==='ISOLATION_LOCKED'&&transition('ZERO_ENERGY_VERIFIED','Confirm zero energy')}
 </>}
 {i===4&&<><b className={allowed?'verified':'hazard'}>Jira workflow validator · {allowed?'ALLOW':'BLOCK'}</b>
 <p>{expired?'Evidence expired. Refresh and verify the readings.':prose(e.gate?.reason??'Gate unavailable')}</p>
 <small>Proof digest</small><code>{e.gate?.proofDigest??'Unavailable'}</code>
 <p>Expires · {e.gate?.validUntilMs!=null?utc(e.gate.validUntilMs):e.evidenceSustained?'Evidence sustained':'Not supplied'}</p>
 {!!holds.length&&<p className="hazard">Return-to-work hold · Acknowledge the emergency removal for {holds.map(h=>h.issueKey).join(', ')} before recording the start of work.</p>}
 {p.phase==='ZERO_ENERGY_VERIFIED'&&transition('WORK_ACTIVE','Record start of work')}
 {p.phase==='WORK_ACTIVE'&&transition('CLEARANCE_REQUESTED','Request clearance')}</>}
 {i===5&&<><p>Inspect equipment and clear personnel under the site procedure.</p>
 {devices.map(id=><Protection key={id} {...{site,id,user,permit:p}}/>)}
 {own&&<button disabled={busy||!release.allowed||p.phase!=='CLEARANCE_REQUESTED'} onClick={()=>write('releasePersonalLock',{permitId:p.id})}>Release my lock</button>}</>}
 {i===6&&<><p>Confirm clearance and notify affected employees. Remove grounds and close discharge routes before re-energizing.</p>
 {devices.filter(id=>Object.values(s.equipmentLocks).some(l=>l.deviceId===id&&!l.removedAt)).map(deviceId=><div key={deviceId}>
 <Protection {...{site,id:deviceId,user,permit:p}}/>
 <EquipmentRelease {...{site,user,deviceId,record}}/></div>)}
 {residuals.flatMap(r=>r.bleedDeviceIds).filter(id=>s.observations[id]?.position==='OPEN').map(deviceId=><button key={deviceId} disabled={busy||!['CLEARANCE_REQUESTED','RESTORED'].includes(p.phase)} onClick={()=>write('toggleBleedValve',{deviceId,desiredPosition:'CLOSED'})}>{isGround(deviceId)?'Record ground disengagement':'Record discharge route closed'} · {deviceId}</button>)}
 {p.phase==='CLEARANCE_REQUESTED'&&transition('RESTORED','Record restoration')}</>}
 </div>}</section>)}
 <button onClick={()=>setModal('print')}>Runbook &amp; danger tag</button>
 {modal==='print'?<Suspense fallback="Preparing…"><Runbook site={site} targetNodeId={p.scope.targetNodeId} permit={p} onClose={()=>setModal(undefined)}/></Suspense>:modal&&<HandoverAndE3Modal site={site} currentUser={user} permit={p} initialTab={modal} onSiteUpdated={update} onClose={()=>setModal(undefined)}/>}
 </section>
}
