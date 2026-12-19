import {useEffect,useState} from 'react';
import type {DeviceFaultImpact,ResilienceReport} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver} from '../bridge';
import {feedStatus,human,plural,prose} from '../utils/cryptoAndFormat';

const labels={
 SINGLE_POINT_SAFETY_BREACH:'Safety breach',SPOF_LOAD_BLACKOUT:'Load blackout',
 DEGRADED_REDUNDANCY:'Degraded redundancy',DEFENSE_IN_DEPTH_OK:'Defense in depth',
};
export function ResilienceOverlayPanel({site,impact,select}:{site:SiteViewPayload;impact?:DeviceFaultImpact;select:(v?:DeviceFaultImpact)=>void}){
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
 const order=Object.keys(labels);
 const active=(d:DeviceFaultImpact)=>Number(d.breachedPermitIds.some(id=>permits[id]?.phase==='WORK_ACTIVE'));
 const rows=report?.deviceImpacts.slice().sort((a,b)=>order.indexOf(a.classification)-order.indexOf(b.classification)||active(b)-active(a)||b.breachedPermitIds.length-a.breachedPermitIds.length||a.deviceId.localeCompare(b.deviceId)||a.faultMode.localeCompare(b.faultMode))??[];
 const row=(d:DeviceFaultImpact)=><div className="barrier-row" key={d.deviceId+d.faultMode}>
 <button className="list-row" aria-expanded={impact===d} onClick={()=>select(impact===d?undefined:d)}>
 <b>{d.deviceId} · {human(d.faultMode)}</b><span>{labels[d.classification]} · {plural(d.breachedPermitIds.length,'permit')}</span></button>
 {impact===d&&<div>{d.worstWitnessPath&&<p className="hazard">{d.worstWitnessPath}</p>}
 {!!d.breachedIssueKeys.length&&<p>{d.breachedIssueKeys.join(', ')}</p>}<p>{prose(d.mitigationRecommendation)}</p></div>}</div>;
 return <><small>Barriers · N−1 analysis</small><h2>{error||(!report?'Checking…':report.status==='INCOMPLETE'?'Incomplete':plural(report.criticalSpofDeviceIds.length,'critical device'))}</h2>
 {report?.loadSlaStatuses.map(l=><p key={l.loadNodeId}>Recorded {l.loadNodeId} · {feedStatus(l.energizedFeedPorts)}</p>)}
 {rows.filter(d=>d.classification!==order[3]).map(row)}
 <details><summary>Defense in depth</summary>{rows.filter(d=>d.classification===order[3]).map(row)}</details></>
}
