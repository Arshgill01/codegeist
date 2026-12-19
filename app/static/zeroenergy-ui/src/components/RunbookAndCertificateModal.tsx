import {useState,useRef,useEffect} from 'react';
import type {Permit,SwitchingRunbook} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {activeClaims} from '../../../../src/domain/zeroenergy/lockbox';
import {callResolver} from '../bridge';
import {useLedger} from './AuditLedgerTab';
import {Dialog} from './Dialog';
import {meterChecks,restricted} from './evidence';
import {facility} from '../utils/cryptoAndFormat';

function download(filename:string,type:string,body:string) {
 const url=URL.createObjectURL(new Blob([body],{type}));
 const link=document.createElement('a');
 link.href=url;link.download=filename;link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function RunbookAndCertificateModal({site,targetNodeId,permit:p,onClose}:{site:SiteViewPayload;targetNodeId:string;permit?:Permit;initialTab?:'runbook'|'certificate';onClose:()=>void}){
 const s=site.snapshot;
 const [book,setBook]=useState<SwitchingRunbook>();
 const [index,choose]=useState(0);
 const [captured]=useState(()=>new Date().toISOString());
 const [error,setError]=useState('');
 const tag=useRef<SVGSVGElement>(null),paper=useRef<HTMLElement>(null);
 const ledger=useLedger(site);
 useEffect(()=>{
  let active=true;
  void callResolver('generateSwitchingRunbook',{siteId:s.siteId,targetNodeId,permitId:p?.id,mode:'BOTH'}).then(r=>{
   if(!active)return;
   if(!r.ok)setError(r.message);
   else if(r.data.snapshotRevision!==s.revision||r.data.topologyHash!==s.topologyHash)setError('Runbook revision mismatch');
   else setBook(r.data);
  });
  return ()=>{active=false};
 },[s.siteId,s.revision,s.topologyHash,p?.id,targetNodeId]);
 const roster=activeClaims(s).filter(c=>c.permitId===p?.id).map(c=>({person:s.personalLocks[c.personalLockId],device:s.equipmentLocks[c.equipmentLockId]}));
 const item=roster[index];
 const equipment=s.topology.nodes.find(n=>n.id===item?.device.deviceId);
 const ev=p&&site.permitEvaluations[p.id];
 const checks=p?meterChecks(site,p):[];
 const valid=!!ev?.zeroEnergyVerified&&checks.length>0&&checks.every(m=>m.valid)&&ledger.status==='Verified in browser';
 const entries=[
 ['Equipment',[equipment?.id,equipment?.ratedLabel].filter(Boolean).join(' ')],
 ['Facility',facility(s.topology)+' · r'+s.revision],['Permit',p?.issueKey],
 ['Applied by',item?.person.holderDisplayName],['Lock',item?.person.serial],['Applied UTC',item?.person.appliedAt],
 ['Residuals',ev?.unresolvedResidualIds.join(', ')||(ev?'None unresolved':'Unavailable')],
 ['Evidence',valid?'Zero energy verified':'Incomplete · hold']];
 const complete=!!p&&!restricted(p)&&!!item&&item.person.holderAccountId!=='restricted'&&entries.every(([,v])=>v&&v.length<=29)&&ledger.status==='Verified in browser';
 return <Dialog title="Switching runbook and danger tag" close={onClose}>
 <h2>Runbook &amp; danger tag</h2>
 <div className="print-layout"><section>
 <label>Device and lock<select value={index} onChange={e=>choose(+e.target.value)}>{roster.map(({person,device},i)=><option key={i} value={i}>{device.deviceId} · {person.holderAccountId==='restricted'?'Restricted':person.serial}</option>)}</select></label>
 <svg className="danger-tag" ref={tag} xmlns="http://www.w3.org/2000/svg" width="360" height="600" viewBox="0 0 360 600" fontFamily="Arial,sans-serif" fill="#10171A">
 <rect x="6" y="6" width="348" height="588" rx="12" fill="#FFFFFF" stroke="#000000" strokeWidth="5"/>
 <circle cx="180" cy="30" r="14" fill="#ACBBC4" stroke="#000000"/><circle cx="180" cy="30" r="8" fill="#FFFFFF" stroke="#000000"/>
 <rect x="20" y="52" width="320" height="96" fill="#000000"/>
 <ellipse cx="180" cy="100" rx="144" ry="40" fill="#A41835" stroke="#FFFFFF" strokeWidth="4"/>
 <text x="180" y="113" textAnchor="middle" fill="#FFFFFF" fontWeight="bold" fontSize="38">DANGER</text>
 <rect x="20" y="156" width="320" height="36" fill="#A41835"/>
 <text x="180" y="180" textAnchor="middle" fill="#FFFFFF" fontSize="18" fontWeight="bold">DO NOT OPERATE</text>
 {entries.map(([label,value],i)=><g key={i} transform={'translate(20 '+(215+i*26)+')'}><text fontSize="11">{label}</text><text x="83" fontFamily="monospace" fontSize="12" fontWeight="bold">{value&&value.length<=29?value:'See full record'}</text><path d="M0 6H320" stroke="#485A64"/></g>)}
 <rect x="20" y="432" width="320" height="108" fill="none" stroke="#000000"/>
 <g fontSize="12" fontFamily="monospace"><text x="30" y="450">SHA-256 · Ledger head · #{site.eventCount}</text><text x="30" y="469">{site.headEventHash.slice(0,32)}</text><text x="30" y="485">{site.headEventHash.slice(32)}</text><text x="30" y="508">{ledger.status}</text><text x="30" y="526">Compare with Ledger #{site.eventCount}</text></g>
 <g fontSize="11" textAnchor="middle"><text x="180" y="555" fontWeight="bold">{!complete?'Preview only · incomplete':s.isExample?'EXAMPLE · TRAINING ONLY':'Decision support · 1910.147(c)(5)'}</text>
 <text x="180" y="572">Follow site removal procedures. No remote actuation.</text></g></svg>
 <button disabled={!complete} onClick={()=>download('danger-tag.svg','image/svg+xml',new XMLSerializer().serializeToString(tag.current!))}>Download SVG tag</button>
 </section>
 <section><article className="certificate" ref={paper}>
 <h2>{s.isExample?'Example · ':''}{valid?'Zero-energy certificate':'Incomplete evidence'}</h2>
 <p>{facility(s.topology)} · Rev {s.revision} · {p?.issueKey} · {targetNodeId}</p><p>Captured {captured}</p>
 <strong>Ledger #{site.eventCount} · SHA-256 · {ledger.status}</strong><p><code>{site.headEventHash}</code></p>
 <p>Topology · <code>{s.topologyHash}</code></p>
 <table><thead><tr><th>Device</th><th>Lock / holder</th><th>Applied UTC</th></tr></thead><tbody>{roster.map(({device,person},i)=><tr key={i}><td>{device.deviceId} · {device.securedPosition}</td><td>{person.holderAccountId==='restricted'?'Restricted':person.serial+' · '+person.holderDisplayName}</td><td>{person.appliedAt}</td></tr>)}</tbody></table>
 <table><thead><tr><th>Meter</th><th>Reading / instrument</th><th>Evidence</th></tr></thead><tbody>
 {checks.map(({id,valid,latest:v})=><tr key={id}><td>{id}</td><td>{v?v.reading+' '+v.unit+' · '+v.instrumentId:'Pending'}{v?.liveDeadLiveCheck&&<p>Live-Dead-Live · {v.liveDeadLiveCheck.preTestLiveReading} / {v.reading} / {v.liveDeadLiveCheck.postTestLiveReading}</p>}</td><td>{valid?'Accepted':'Hold'} · {v?.measuredAt} {v?.verifiedByName}</td></tr>)}</tbody></table>
 <h3>Switching runbook · {book?.status??(error||'Checking…')}</h3>
 {book?.blockingReasons.map((r,i)=><p key={i}>{r}</p>)}
 <ol>{book?.steps.map(step=><li key={step.stepNumber}><b>{step.actionTitle}</b> · {step.intermediateProofStatus}<p>{step.instruction}</p><p>{step.proofNote} {step.witnessPaths.join(' · ')} · {step.oshaReference}</p></li>)}</ol>
 <p>Decision support only. Qualified personnel must verify field conditions, follow site procedures and notify affected personnel. This record cannot establish tag durability, attachment strength or compliance. No physical actuation.</p>
 </article>
 <button disabled={!book} onClick={()=>download('zeroenergy-record.html','text/html','<!doctype html><meta charset="utf-8"><title>ZeroEnergy record</title>'+paper.current!.outerHTML)}>Download printable record</button></section></div></Dialog>
}
