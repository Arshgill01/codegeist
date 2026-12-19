import {useState,useEffect,lazy,Suspense} from 'react';
import type {Permit,IsolationPlan,IsolationCertificate,NormalPhase,LiveDeadLiveCheck} from '../../../../src/domain/zeroenergy/types';
import type {CurrentUserInfo,SiteViewPayload,ResolverMethodMap} from '../../../../src/handlers/resolverContract';
import {evaluateResidualDecay} from '../../../../src/domain/zeroenergy/decay';
import {residualBleedOpenedAt} from '../../../../src/domain/zeroenergy/reachability';
import {activeClaims,requiredDevices,pendingReturnToWorkHolds,validatePersonalLockRelease} from '../../../../src/domain/zeroenergy/lockbox';
import {checkBleedUnderPressure} from '../../../../src/domain/zeroenergy/runbook';
import {callResolver,makeCommandId} from '../bridge';
import {meterChecks,proof,scopedResiduals,restricted} from './evidence';
import {HandoverAndE3Modal} from './HandoverAndE3Modal';
const Runbook=lazy(()=>import('./RunbookAndCertificateModal').then(m=>({default:m.RunbookAndCertificateModal})));

type Props={site:SiteViewPayload;permit:Permit;user:CurrentUserInfo;update:(v:SiteViewPayload)=>void;showProof?:(c?:IsolationCertificate)=>void};
const steps=['Isolate','Lock','Release stored energy','Verify 0.0','Work','Clear','Restore'];
type Write='transitionPermitPhase'|'affixPersonalLock'|'releasePersonalLock'|'recordMeterEvidence'|'toggleBleedValve'|'acknowledgeEmergencyRemoval'|'releaseEquipmentLock';
export function Protection({site,id,user,permit}:{site:SiteViewPayload;id:string;user:CurrentUserInfo;permit?:Permit}) {
 const d=site.deviceLocks[id];if(!d)return null;
 const leaving=d.activePersonalLocks.filter(l=>l.holderAccountId===user.accountId&&l.permitIds.length===1&&l.permitIds[0]===permit?.id);
 return <div className="ruled"><b>{id} · {d.lockCount} locks</b>{leaving.length>0&&<span> → {d.lockCount-leaving.length} after my release</span>}
 <p>{d.activeIssueKeys.join(' · ')||'No dependent permits'}</p>
 {d.activePersonalLocks.map((l,i)=><div key={i}>{l.holderAccountId==='restricted'?'Restricted holder':l.serial+' · '+l.holderDisplayName} · {l.issueKeys.join(', ')}</div>)}
 {d.releaseBlockReasons.map((reason,i)=><small key={i}>{reason}</small>)}</div>
}
export function PermitStepper({site,permit:p,user,update,showProof}:Props) {
 const s=site.snapshot,e=site.permitEvaluations[p.id];
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [modal,setModal]=useState<'handover'|'e3'|'print'>();
 const [barriers,setBarriers]=useState<1|2>(1);
 const [plan,setPlan]=useState<IsolationPlan>();
 const [open,setOpen]=useState<number>();
 const [elapsed,setElapsed]=useState(0);
 const [start]=useState(()=>Date.parse(site.evaluatedAt??'')||Date.now());
 const now=start+elapsed;
 const residuals=scopedResiduals(site,p);
 const decay=residuals.map(r=>{
  const since=residualBleedOpenedAt(s,r);
  const precision=Math.max(0,...s.topology.meters.filter(m=>r.meterIds.includes(m.id)).map(m=>m.precision));
  const status=e?.residualDecay?.find(d=>d.residualId===r.id);
  const model=evaluateResidualDecay(r,since,now,precision);
  const gate=status?.earliestZeroAt?Math.max(0,(Date.parse(status.earliestZeroAt)-now)/1000):0;
  const remaining=Math.ceil(Math.max(gate,model.remainingSeconds));
  return {r,since,model,remaining,ready:since!==undefined&&(!r.discharge||!!status?.earliestZeroAt)&&remaining===0};
 });
 const timed=decay.some(d=>d.since!==undefined&&d.remaining>0);
 useEffect(()=>{
  if(!timed)return;
  const anchor=performance.now()-elapsed;
  const timer=setInterval(()=>setElapsed(performance.now()-anchor),1000);
  return ()=>clearInterval(timer);
 },[timed]);
 const claims=activeClaims(s).filter(c=>c.permitId===p.id);
 const devices=requiredDevices(p);
 const isolators=devices.filter(id=>p.isolationRequirements.find(r=>r.deviceId===id)?.purpose!=='DISSIPATE');
 const missing=e?.missingIsolators.filter(i=>i.purpose==='ISOLATE')??[];
 const active=p.phase==='RESTORED'?6:p.phase==='CLEARANCE_REQUESTED'?claims.length?5:6:p.phase==='WORK_ACTIVE'?4:
  !s.topology.verified||missing.some(r=>!s.observations[r.deviceId]?.position.endsWith(r.requiredPosition))?0:
  !claims.length||missing.length||p.phase==='DRAFT'?1:decay.some(d=>!d.ready)?2:!e?.zeroEnergyVerified||p.phase==='ISOLATION_LOCKED'?3:4;
 const step=open??active;
 const cert=proof(site,plan?plan.certificate:barriers===1?e?.certificate:undefined);
 useEffect(()=>{
  if(step!==0||restricted(p))return;
  let current=true;
  void callResolver('computeMinCut',{siteId:s.siteId,equipmentId:p.scope.targetNodeId,minBarriers:barriers}).then(r=>{
   if(current&&r.ok&&r.data.topologyHash===s.topologyHash&&r.data.snapshotRevision===s.revision)setPlan(r.data);
  });
  return ()=>{current=false};
 },[step,barriers,s.siteId,s.stamp,p.id]);
 useEffect(()=>{showProof?.(step===0?cert:undefined);return ()=>showProof?.(undefined)},[step,cert,showProof]);
 if(!e||restricted(p))return <p>Evidence unavailable</p>;
 const notCleared=p.phase!=='RESTORED';
 const holds=pendingReturnToWorkHolds(s,user.accountId);
 const unacknowledged=p.emergencyRemovals?.filter(h=>h.returnToWorkNotificationHold&&!h.acknowledgedAt&&h.absentHolderAccountId!==user.accountId);
 const controls=notCleared&&!busy;
 const own=claims.some(c=>c.workerAccountId===user.accountId);
 const release=validatePersonalLockRelease(s,p.id,user.accountId);
 const coordinator=p.coordinatorId===user.accountId;
 async function write<M extends Write>(method:M,body:Omit<ResolverMethodMap[M]['req'],'expectedStamp'|'commandId'|'siteId'>){
  if(busy)return;
  setBusy(true);setError('');
  const result=await callResolver(method,{...body,siteId:s.siteId,expectedStamp:s.stamp,commandId:makeCommandId(method)} as ResolverMethodMap[M]['req']);
  setBusy(false);
  if(result.ok)update(result.data);
  else setError(result.code+' · '+result.message+(result.details?.earliestZeroAt?' · '+result.details.earliestZeroAt:''));
 }
 const transition=(phase:NormalPhase,label:string)=>{
  const gate=e.canTransitionTo[phase];
  return <><button disabled={!controls||!gate.allowed||phase==='WORK_ACTIVE'&&(!e.gate?.workActiveAllowed||holds.length>0)} onClick={()=>write('transitionPermitPhase',{permitId:p.id,targetPhase:phase})}>{label}</button>
   {!gate.allowed&&<small>{gate.reasons.join(' ')}</small>}</>
 };
 const divergence=plan?.observedVsProofDivergence??e.observedVsProofDivergence;
 const evidence=meterChecks(site,p,now);
 const summary=[devices.join(', ')||'Review scope',e.lockCount+' personal locks',decay.map(d=>d.r.id).join(', ')||'None in scope',e.missingMeterIds.length?e.missingMeterIds.join(', ')+' due':e.zeroEnergyVerified?'Evidence accepted':'Review coverage',p.phase==='WORK_ACTIVE'?'Active':'Jira gate',claims.length+' claims',p.phase==='RESTORED'?'Recorded':'After clearance'];
 return <section className="stepper">
 <small>OSHA 1910.147(d)–(e) · {p.scope.procedureId}</small>
 {unacknowledged?.map(h=><p className="hazard" key={h.id}>E3 return-to-work hold · {h.absentHolderDisplayName} · acknowledgement pending</p>)}
 {holds.map(h=><div className="hazard" key={h.id}>Return-to-work hold · {h.issueKey} · {h.removedLockSerial}
 <button disabled={busy} onClick={()=>write('acknowledgeEmergencyRemoval',{removalId:h.id})}>Acknowledge emergency removal</button></div>)}
 {error&&<p className="hazard" role="alert">{error}</p>}
 {steps.map((name,i)=><section className="step" key={i} data-current={i===active}>
 <button className="step-head" aria-expanded={step===i} onClick={()=>setOpen(step===i?-1:i)}><span>{i+1}</span><b>{name}</b><small>{summary[i]}</small></button>
 {step===i&&<div className="step-body">
 {i===0&&<>
 <p>Prepare, notify affected employees and shut down under the site procedure. Review field positions before locking.</p>
 <div className="ze-row">{([1,2] as const).map(k=><button key={k} aria-pressed={barriers===k} onClick={()=>{setPlan(undefined);setBarriers(k)}}>{k}-Barrier{k===2?' DBB':''}</button>)}</div>
 {plan&&<b>{plan.status.replaceAll('_',' ')}{plan.doubleBlockProven?' · Double block proven':''}</b>}
 {barriers===2&&plan?.unavoidableSingleBarriers?.length?<p>Single barriers · {plan.unavoidableSingleBarriers.join(', ')}</p>:null}
 {(plan?.isolators??p.isolationRequirements).map(a=><p key={a.deviceId}>{a.deviceId} · require {a.requiredPosition} · recorded {s.observations[a.deviceId]?.position??'Unknown'}</p>)}
 {cert?<details><summary className="verified">{cert.k} independent paths → ≥{cert.k} locks · verified in browser</summary>
 {cert.paths.map((path,j)=><p key={j}>P{j+1} · {path.portKeys.join(' → ')} · ⟂ {path.deviceIds.filter(id=>cert.cutDeviceIds.includes(id)).join(', ')}</p>)}</details>:<p>{plan?.certificate?'Certificate unconfirmed':'Solver result only'}</p>}
 {divergence?.diverges&&<><b>Observed vs proven</b><p>Observed · {divergence.differingDevices.join(', ')} admits forward flow only</p><p>Proven · reverse leakage cannot be excluded</p><p>{divergence.witnessPath.join(' → ')}</p><details><summary>Why the cut changes</summary>{divergence.explanation}</details></>}
 </>}
 {i===1&&<>
 <h3>Who remains protected</h3>{devices.map(id=><Protection key={id} {...{site,id,user,permit:p}}/>)}
 {controls&&!own&&(coordinator||s.isExample||!p.authorizedWorkerIds.length||p.authorizedWorkerIds.includes(user.accountId))&&<button disabled={!!holds.length||!isolators.length} onClick={()=>write('affixPersonalLock',{permitId:p.id,deviceIds:isolators})}>Confirm isolation and affix my lock</button>}
 {p.phase==='DRAFT'&&transition('ISOLATION_LOCKED','Record locked isolation')}
 {own&&<button onClick={()=>setModal('handover')}>Shift handover</button>}
 {coordinator&&p.phase!=='WORK_ACTIVE'&&<button onClick={()=>setModal('e3')}>Emergency removal · E3</button>}
 </>}
 {i===2&&<>{!decay.length&&<p>No stored energy in scope</p>}
 {decay.map(({r,since,remaining,model,ready})=><div key={r.id} className="ruled" data-discharging={since!==undefined&&remaining>0}>
 <b>{r.id} · {r.nominalReading} {r.unit} nominal</b>
 <p>{since===undefined?'Trapped':!e.unresolvedResidualIds.includes(r.id)?'Discharged · evidence accepted':ready?'Awaiting field test':remaining?'Test eligible in '+String(Math.floor(remaining/60)).padStart(2,'0')+':'+String(remaining%60).padStart(2,'0'):'Timing evidence unavailable'}</p>
 <small>Epoch {s.residuals[r.id]?.dischargeEpoch} · {r.dischargeProcedureId}{r.reaccumulationPossible?' · monitor for reaccumulation':''}</small>
 {model.earliestZeroAt&&<small>Earliest test · {model.earliestZeroAt}</small>}
 {r.bleedDeviceIds.map(deviceId=>{
  const guard=checkBleedUnderPressure(s,deviceId);
  return <div key={deviceId}>{deviceId} · {s.observations[deviceId]?.position}
   {since===undefined&&<button disabled={!controls||guard.blocked||!s.topology.verified||!!missing.length||site.proofReachability.status!=='COMPLETE'} onClick={()=>write('toggleBleedValve',{deviceId,desiredPosition:'OPEN'})}>{r.unit==='V'?'Record ground engaged':'Record vent opening'} · {deviceId}</button>}
   {guard.blocked&&<p className="hazard">{guard.reason}</p>}</div>
 })}</div>)}</>}
 {i===3&&<>
 {evidence.map(({id,m,checks,valid,latest})=><div className="ruled" key={id}><b>{id} · {latest?latest.reading+' '+latest.unit:'No reading'} {valid?'✓':''}</b>
 <details><summary>Freshness · {m?.procedureId}</summary>{latest&&<p>{latest.instrumentId} · {latest.measuredAt} · {latest.verifiedByName}</p>}
 {Object.entries(checks).map(([label,pass])=><div key={label}>{pass?'✓':'×'} {label}</div>)}
 {e.evidenceSustained&&<p>Proof sustained during active work</p>}</details>
 {m&&notCleared&&<form onSubmit={event=>{
  event.preventDefault();
  const data=new FormData(event.currentTarget);
  const field=(k:string)=>String(data.get(k)??'').trim();
  const reading=field('reading');
  const liveDeadLiveCheck:LiveDeadLiveCheck|undefined=field('live')?{knownLiveSourceLabel:field('live'),preTestLiveReading:field('pre'),targetDeadReading:reading,postTestLiveReading:field('post'),unit:m.unit}:undefined;
  void write('recordMeterEvidence',{permitId:p.id,meterId:id,reading,instrumentId:field('instrument'),liveDeadLiveCheck});
 }}>
 <label>Instrument ID<input required name="instrument"/></label>
 {m.unit==='V'&&<><small>NFPA 70E · Live-Dead-Live</small><label>Known live source<input name="live" required/></label><label>Before · V<input name="pre" required inputMode="decimal"/></label></>}
 <label>Field reading · {m.unit}<input name="reading" required inputMode="decimal"/></label>
 {m.unit==='V'&&<label>After · V<input name="post" required inputMode="decimal"/></label>}
 <button disabled={busy}>Record reading · {id}</button></form>}
 </div>)}
 {p.phase==='ISOLATION_LOCKED'&&transition('ZERO_ENERGY_VERIFIED','Confirm zero energy')}
 </>}
 {i===4&&<><b>Jira workflow validator</b><p>{e.gate?.reason??'Gate unavailable'}</p>
 {p.phase==='ZERO_ENERGY_VERIFIED'&&transition('WORK_ACTIVE','Record start of work')}
 {p.phase==='WORK_ACTIVE'&&transition('CLEARANCE_REQUESTED','Request clearance')}</>}
 {i===5&&<><p>Inspect equipment and clear personnel under the site procedure.</p>
 {devices.map(id=><Protection key={id} {...{site,id,user,permit:p}}/>)}
 {own&&<button disabled={busy||!release.allowed||p.phase!=='CLEARANCE_REQUESTED'} onClick={()=>write('releasePersonalLock',{permitId:p.id})}>Release my lock</button>}</>}
 {i===6&&<><p>Confirm clearance and notify affected employees. Remove grounds and close discharge routes before re-energizing.</p>
 {devices.filter(id=>Object.values(s.equipmentLocks).some(l=>l.deviceId===id&&!l.removedAt)).map(deviceId=><div key={deviceId}>
 <Protection {...{site,id:deviceId,user,permit:p}}/>
 {site.deviceLocks[deviceId]?.canReleaseEquipmentLock&&<button disabled={busy||!!holds.length||!!unacknowledged?.length||!s.isExample&&Object.values(s.equipmentLocks).some(l=>!l.removedAt&&l.deviceId===deviceId&&s.lockboxes[l.boxId]?.coordinatorId!==user.accountId)} onClick={()=>write('releaseEquipmentLock',{deviceId})}>Release Equipment Lock · {deviceId}</button>}</div>)}
 {residuals.flatMap(r=>r.bleedDeviceIds).filter(id=>s.observations[id]?.position==='OPEN').map(deviceId=><button key={deviceId} disabled={busy||!['CLEARANCE_REQUESTED','RESTORED'].includes(p.phase)} onClick={()=>write('toggleBleedValve',{deviceId,desiredPosition:'CLOSED'})}>Record discharge route closed · {deviceId}</button>)}
 {p.phase==='CLEARANCE_REQUESTED'&&transition('RESTORED','Record restoration')}</>}
 </div>}</section>)}
 <button onClick={()=>setModal('print')}>Runbook &amp; danger tag</button>
 {modal==='print'?<Suspense fallback="Preparing…"><Runbook site={site} targetNodeId={p.scope.targetNodeId} permit={p} onClose={()=>setModal(undefined)}/></Suspense>:modal&&<HandoverAndE3Modal site={site} currentUser={user} permit={p} initialTab={modal} onSiteUpdated={update} onClose={()=>setModal(undefined)}/>}
 </section>
}
