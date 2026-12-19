import {useEffect,useState} from 'react';
import type {DeviceFaultImpact,ResilienceReport} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver} from '../bridge';

export function ResilienceOverlayPanel({site,impact,select}:{site:SiteViewPayload;impact?:DeviceFaultImpact;select:(v:DeviceFaultImpact)=>void}){
 const [report,setReport]=useState<ResilienceReport>();
 const [error,setError]=useState('');
 const {siteId,revision,topologyHash,permits}=site.snapshot;
 useEffect(()=>{
  let current=true;
  void callResolver('analyzeN1Resilience',{siteId}).then(r=>{
   if(!current)return;
   if(!r.ok)setError(r.message);
   else if(r.data.snapshotRevision===revision&&r.data.topologyHash===topologyHash)setReport(r.data);
   else setError('Revision changed. Refresh required.');
  });
  return ()=>{current=false};
 },[siteId,revision,topologyHash]);
 const order=['SINGLE_POINT_SAFETY_BREACH','SPOF_LOAD_BLACKOUT','DEGRADED_REDUNDANCY','DEFENSE_IN_DEPTH_OK'];
 const active=(d:DeviceFaultImpact)=>Number(d.breachedPermitIds.some(id=>permits[id]?.phase==='WORK_ACTIVE'));
 const rows=report?.deviceImpacts.slice().sort((a,b)=>order.indexOf(a.classification)-order.indexOf(b.classification)||active(b)-active(a)||b.breachedPermitIds.length-a.breachedPermitIds.length||a.deviceId.localeCompare(b.deviceId)||a.faultMode.localeCompare(b.faultMode))??[];
 const row=(d:DeviceFaultImpact)=><button className="list-row" key={d.deviceId+d.faultMode} aria-pressed={impact===d} onClick={()=>select(d)}>
 <b>{d.deviceId} · {d.faultMode.replaceAll('_',' ')}</b><span>{d.classification.replaceAll('_',' ')} · {d.breachedPermitIds.length} permits</span></button>;
 return <><small>Barriers · N−1 analysis</small><h2>{error||(!report?'Checking…':report.status==='INCOMPLETE'?'Incomplete':report.criticalSpofDeviceIds.length+' critical devices')}</h2>
 {impact&&<div className="ruled"><b>{impact.deviceId} · {impact.faultMode}</b><p className="hazard">{impact.worstWitnessPath}</p><p>{impact.breachedIssueKeys.join(', ')}</p><p>{impact.mitigationRecommendation}</p></div>}
 {rows.filter(d=>d.classification!==order[3]).map(row)}
 <details><summary>Defense in depth</summary>{rows.filter(d=>d.classification===order[3]).map(row)}</details>
 {report?.loadSlaStatuses.map(l=><p key={l.loadNodeId}>{l.loadNodeId} · {l.tier.replaceAll('_',' ')}</p>)}</>
}
