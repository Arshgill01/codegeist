import type { Permit, IsolationCertificate } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { freshZero,residualBleedOpenedAt } from '../../../../src/domain/zeroenergy/reachability';
import { verifyIsolationCertificate } from '../../../../src/domain/zeroenergy/mengerProof';
import {proofGraphParams} from '../../../../src/domain/zeroenergy/certification';
import {portKey} from '../../../../src/domain/zeroenergy/topology';
import {permitIsolation,validateLiveDeadLiveCheck} from '../../../../src/domain/zeroenergy/permit';
import {prose} from '../utils/cryptoAndFormat';

export const restricted=(p:Permit)=>p.issueKey.startsWith('[')||p.coordinatorId==='restricted';
type ProofScope={permit:Permit}|{targetNodeId:string;barriers:1|2;isolators:string[]};
const sameIds=(a:string[],b:string[])=>Array.isArray(a)&&a.length===b.length&&a.every((id,i)=>id===b[i]);
export function proof(site:SiteViewPayload,c:IsolationCertificate|undefined,expected:ProofScope){
 if(!c)return;
 const s=site.snapshot;
 if(!s.topology.verified||c.snapshotRevision!==s.revision||c.topologyHash!==s.topologyHash||c.topologyId!==s.topology.id)return;
 const scope='permit'in expected?{
  subject:'permit:'+expected.permit.id,targets:expected.permit.scope.protectedPorts.map(portKey),barriers:1,
 }:{
  subject:'plan:'+expected.targetNodeId,barriers:expected.barriers,
  targets:s.topology.nodes.find(n=>n.id===expected.targetNodeId)?.ports.map(p=>`${expected.targetNodeId}.${p.id}`)??[],
 };
 if(c.subject!==scope.subject||c.minBarriers!==scope.barriers||!sameIds(c.targetPorts,scope.targets.sort()))return;
 if('permit'in expected){
  const permit=s.permits[expected.permit.id];
  if(!permit||!sameIds(c.cutDeviceIds,permitIsolation(s,permit).creditedCut))return;
 }else if(!sameIds(c.cutDeviceIds,[...expected.isolators].sort()))return;
 const graph=proofGraphParams(s);
 if(!sameIds(c.eligibleDeviceIds,graph.eligibleDeviceIds)||!sameIds(c.blockedDeviceIds,graph.blockedDeviceIds??[]))return;
 const check=verifyIsolationCertificate(s.topology,c);
 return check.valid&&check.topologyHashMatches&&check.sufficient&&check.lowerBoundVerified&&c.k!==null?c:undefined;
}
export function scopedResiduals(site:SiteViewPayload,p:Permit){
 const ids=new Set([...p.scope.residualIds,...(site.permitEvaluations[p.id]?.residualDecay??[]).map(d=>d.residualId)]);
 return site.snapshot.topology.residuals.filter(r=>ids.has(r.id));
}
export function meterChecks(site:SiteViewPayload,p:Permit,now=Date.now()){
 const s=site.snapshot,e=site.permitEvaluations[p.id];
 const residuals=scopedResiduals(site,p);
 const ids=new Set([...p.scope.requiredMeterIds,...residuals.flatMap(r=>r.meterIds)]);
 return [...ids].map(id=>{
  const m=s.topology.meters.find(m=>m.id===id);
  const readings=(s.meters[id]??[]).filter(v=>v.permitId===p.id&&v.isolationEpoch===p.isolationEpoch).sort((a,b)=>Date.parse(b.measuredAt)-Date.parse(a.measuredAt));
  const latest=readings[0];
  const tied=readings.filter(v=>Date.parse(v.measuredAt)===Date.parse(latest.measuredAt));
  const sources=residuals.filter(r=>r.meterIds.includes(id));
  const since=Math.max(-Infinity,...sources.map(r=>residualBleedOpenedAt(s,r)??Infinity));
  const sustained=e?.evidenceSustained;
  const checks:Record<string,boolean|'Not supplied'|'Not applicable'>={
   'Permit and epoch':!!latest,
   'Topology, procedure and unit':!!m&&!!latest&&tied.every(v=>v.topologyHash===s.topologyHash&&v.procedureId===m.procedureId&&v.unit===m.unit),
   'Instrument ID':!!latest&&tied.every(v=>!!v.instrumentId.trim()),
   'Live-Dead-Live':m?.unit!=='V'?'Not applicable':!latest?.liveDeadLiveCheck?'Not supplied':
    tied.every(v=>!!v.liveDeadLiveCheck&&validateLiveDeadLiveCheck(v.liveDeadLiveCheck,m.unit,m.precision).valid),
   'After discharge':!sources.length||!!latest&&Date.parse(latest.measuredAt)>=since&&sources.every(r=>s.residuals[r.id]?.dischargeEpoch===p.isolationEpoch),
   'Exact zero, current and not superseded':freshZero(s,id,p.isolationEpoch,now,since,p.id,{ignoreExpiry:sustained}),
  };
  return {id,m,latest,checks,valid:!!e&&!e.missingMeterIds.includes(id)&&Object.values(checks).every(pass=>pass!==false)};
 });
}
export function permitStatus(site:SiteViewPayload,p:Permit) {
 const e=site.permitEvaluations[p.id];
 const drift=site.activeDriftAlerts?.find(a=>a.issueKey===p.issueKey);
 if(e?.effectiveState==='BACKFEED_BLOCKED')return {rank:0,label:'Backfeed hazard',next:'Review the exposure path'};
 if(!e||!site.snapshot.topology.verified||e.effectiveState==='UNKNOWN_UNVERIFIED'||drift)return {rank:1,label:drift?'Jira drift':'Unverified',next:prose(drift?.summary??e?.blockingReasons[0]??'Review the work scope')};
 if(p.phase==='RESTORED')return {rank:5,label:'Restored',next:'Review remaining locks'};
 if(e.unresolvedResidualIds.length)return {rank:2,label:'Stored energy',next:'Stored energy at '+e.unresolvedResidualIds.join(', ')};
 if(e.missingIsolators.length||p.phase==='DRAFT')return {rank:4,label:'Isolating',next:'Review isolation positions'};
 if(e.missingMeterIds.length)return {rank:2,label:'Evidence due',next:'Test '+e.missingMeterIds.join(', ')};
 if(p.phase==='CLEARANCE_REQUESTED')return {rank:4,label:'Clearing',next:'Review remaining protection'};
 if(e.zeroEnergyVerified)return {rank:3,label:'Proven',next:p.phase==='WORK_ACTIVE'?'Work active · maintain protection':'Review the work gate'};
 return {rank:4,label:'Isolating',next:prose(e.blockingReasons[0]??'Review protection')};
}
const list=new Intl.ListFormat('en',{type:'conjunction'});
export function nextAction(site:SiteViewPayload,p:Permit,compact=false){
 const e=site.permitEvaluations[p.id],status=permitStatus(site,p);
 if(!e||status.rank!==2)return status.next;
 const sources=scopedResiduals(site,p).filter(r=>e.unresolvedResidualIds.includes(r.id));
 const routes=[...new Set(sources.flatMap(r=>r.bleedDeviceIds))].filter(id=>site.snapshot.observations[id]?.position==='CLOSED');
 const meters=list.format([...e.missingMeterIds].sort());
 if(!routes.length)return meters?'Verify '+meters:'Review discharge evidence';
 if(compact&&routes.length>1)return routes.length===2?'Review both discharge routes':'Review all discharge routes';
 if(compact&&sources.some(r=>r.unit==='V'))return `Review ${list.format(routes)} and meter evidence`;
 return `Review ${list.format(routes)}`+(meters?compact?` · ${meters} due`:`, then verify ${meters}`:'');
}
export function rankedPermits(site:SiteViewPayload) {
 return Object.values(site.snapshot.permits).sort((a,b)=>permitStatus(site,a).rank-permitStatus(site,b).rank||a.schedule.proposedStart-b.schedule.proposedStart||a.issueKey.localeCompare(b.issueKey));
}

export function permitTotals(site:SiteViewPayload){
 const open=Object.values(site.snapshot.permits).filter(p=>p.phase!=='RESTORED');
 const blocked=open.filter(p=>permitStatus(site,p).rank<=2).length;
 const proven=open.filter(p=>site.permitEvaluations[p.id]?.zeroEnergyVerified).length;
 return {total:open.length,blocked,proven};
}
