import {useState,useRef,useEffect} from 'react';
import {useDecayClock} from './decay';
import type {Permit,SwitchingRunbook} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {activeClaims} from '../../../../src/domain/zeroenergy/lockbox';
import {callResolver} from '../bridge';
import {useLedger} from './AuditLedgerTab';
import {Dialog} from './Dialog';
import {meterChecks,proof,restricted} from './evidence';
import {facility,human,prose,units,utc} from '../utils/cryptoAndFormat';
import recordCss from './record.css?inline';
import './record.css';

function download(filename:string,type:string,body:string) {
 const url=URL.createObjectURL(new Blob([body],{type}));
 const link=document.createElement('a');
 link.href=url;link.download=filename;link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function exportRecord(record:HTMLElement){
 // The standalone file uses the exact same rules as the preview, with no network or script dependency.
 const sheet='data:text/css;charset=utf-8,'+encodeURIComponent(recordCss);
 const theme=document.documentElement.dataset.zeTheme==='dark'?'dark':'light';
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>ZeroEnergy record</title>
<link rel="stylesheet" href="${sheet}"></head><body class="record-file" data-theme="${theme}">${record.outerHTML}</body></html>`;
 download('zeroenergy-record.html','text/html;charset=utf-8',html);
}

const printedName=(name?:string)=>name?.replace(/\s*\(You\)/g,'').trim()||'Not supplied';
const printedText=(text:string)=>units(prose(printedName(text)));

export function RunbookAndCertificateModal({site,targetNodeId,permit:p,onClose}:{site:SiteViewPayload;targetNodeId:string;permit?:Permit;initialTab?:'runbook'|'certificate';onClose:()=>void}){
 const s=site.snapshot;
 const [response,setBook]=useState<SwitchingRunbook>();
 const book=response?.snapshotRevision===s.revision&&response.topologyHash===s.topologyHash&&response.targetNodeId===targetNodeId?response:undefined;
 const [index,choose]=useState(0);

 const [error,setError]=useState('');
 const tag=useRef<SVGSVGElement>(null),record=useRef<HTMLDivElement>(null);
 const ledger=useLedger(site);
 useEffect(()=>{
  let active=true;
  setError('');
  void callResolver('generateSwitchingRunbook',{siteId:s.siteId,targetNodeId,permitId:p?.id,mode:'BOTH'}).then(r=>{
   if(!active)return;
   if(!r.ok)setError(r.message);
   else if(r.data.siteId!==s.siteId||r.data.targetNodeId!==targetNodeId||r.data.snapshotRevision!==s.revision||r.data.topologyHash!==s.topologyHash)setError('Runbook scope or revision mismatch');
   else setBook(r.data);
  });
  return ()=>{active=false};
 },[s.siteId,s.revision,s.topologyHash,p?.id,targetNodeId]);
 const roster=activeClaims(s).filter(c=>c.permitId===p?.id).map(c=>({person:s.personalLocks[c.personalLockId],device:s.equipmentLocks[c.equipmentLockId]}));
 const item=roster[index]??roster[0];
 const equipment=s.topology.nodes.find(n=>n.id===item?.device.deviceId);
 const ev=p&&site.permitEvaluations[p.id];
 const now=useDecayClock(site,undefined,ev?.gate?.validUntilMs);
 const captured=new Date(now).toISOString();
 const checks=p?meterChecks(site,p,now):[];
 const valid=!!ev?.zeroEnergyVerified&&!!p&&!!proof(site,ev.certificate,{permit:p})&&checks.length>0&&checks.every(m=>m.valid)&&ledger.status==='Verified in browser';
 const entries=[
 ['Equipment',units([equipment?.id,equipment?.ratedLabel].filter(Boolean).join(' '))],
 ['Facility',facility(s.topology)+' · r'+s.revision],['Permit',p?.issueKey],
 ['Applied by',item?.person.holderDisplayName&&item.person.holderAccountId!=='restricted'?printedName(item.person.holderDisplayName):undefined],
 ['Lock',item?.person.holderAccountId==='restricted'?'Restricted':item?.person.serial],['Applied UTC',utc(item?.person.appliedAt)],
 ['Residuals',ev?.unresolvedResidualIds.join(', ')||(ev?'None unresolved':'Unavailable')],
 ['Evidence',valid?'Zero energy verified':'Incomplete · hold']];
 const complete=!!p&&!restricted(p)&&!!item&&!!equipment&&item.person.holderAccountId!=='restricted'&&
  Number.isFinite(Date.parse(item.person.appliedAt))&&entries.every(([,v])=>v&&v.length<=29)&&ledger.status==='Verified in browser';
 const ready=!!book&&ledger.status!=='Checking';
 const tooLong=entries.filter(([,value])=>value&&value.length>29).map(([label])=>label);
 const heldBySharedLocks=book?.status==='CANNOT_PROVE'&&(valid||(!!ev?.zeroEnergyVerified&&(p?.phase==='ZERO_ENERGY_VERIFIED'||p?.phase==='WORK_ACTIVE')))&&(book.blockingReasons.length===0||book.blockingReasons.every(r=>/shared|lock/i.test(r)));
 const runbookStatus=book?book.status==='PROVEN'?'Modeled sequence verified':heldBySharedLocks?'Isolation verified (restoration held by shared locks)':book.status==='CANNOT_PROVE'?'Proof incomplete':'Unverified':error||'Checking…';
 return <Dialog title="Switching runbook and danger tag" close={onClose} actions={<>
  <h2>Runbook &amp; danger tag</h2>
  <button disabled={!complete} onClick={()=>download('danger-tag.svg','image/svg+xml',new XMLSerializer().serializeToString(tag.current!))}>Download tag SVG</button>
  <button disabled={!ready} onClick={()=>exportRecord(record.current!)}>Download HTML</button>
  <button className="primary" disabled={!ready} onClick={()=>window.print()}>Print record</button>
 </>}>
 <div className="record-controls">
  <label>Device and lock<select disabled={!roster.length} value={roster[index]?index:0} onChange={e=>choose(+e.target.value)}>
   {!roster.length&&<option value="0">No active lock</option>}
   {roster.map(({person,device},i)=><option key={i} value={i}>{device.deviceId} · {person.holderAccountId==='restricted'?'Restricted':person.serial}</option>)}
  </select></label>
  <small>Tag fields are limited to 29 characters. {tooLong.length?`Too long: ${tooLong.join(', ')}. See the full record.`:'Longer values appear only in the full record.'}</small>
 </div>
 <div className="record-scroll" tabIndex={0} role="region" aria-label="Record preview">
 <div className="print-layout" ref={record}>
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
 <g fontSize="12" fontFamily="monospace"><text x="30" y="450">{`SHA-256 · Ledger head · #${site.eventCount}`}</text><text x="30" y="469">{site.headEventHash.slice(0,32)}</text><text x="30" y="485">{site.headEventHash.slice(32)}</text><text x="30" y="508">{ledger.status}</text><text x="30" y="526">{`Compare with Ledger #${site.eventCount}`}</text></g>
 <g fontSize="11" textAnchor="middle"><text x="180" y="555" fontWeight="bold">{!complete?'Preview only · incomplete':s.isExample?'EXAMPLE · TRAINING ONLY':'Decision support · 1910.147(c)(5)'}</text>
 <text x="180" y="572">Follow site removal procedures. No remote actuation.</text></g></svg>
 <article className="certificate">
 <h2>{(s.isExample?'Example · ':'')+(valid?'Pre-Window MOP Isolation & Verification Packet':'Incomplete evidence')}</h2>
 <p>{[facility(s.topology),`Rev ${s.revision}`,p?.issueKey,targetNodeId].filter(Boolean).join(' · ')}</p><p>{`Captured ${captured}`}</p>
 <strong>{`Ledger #${site.eventCount} · SHA-256 · ${ledger.status}`}</strong><p><code>{site.headEventHash}</code></p>
 <p>Topology · <code>{s.topologyHash}</code></p>
 {entries.filter(([,value])=>value&&value.length>29).map(([label,value])=><p key={label}>{label} · {value}</p>)}
 <table><thead><tr><th>Device</th><th>Lock / holder</th><th>Applied UTC</th></tr></thead><tbody>{roster.map(({device,person},i)=><tr key={i}><td>{`${device.deviceId} · ${human(device.securedPosition)}`}</td><td>{person.holderAccountId==='restricted'?'Restricted':person.serial+' · '+printedName(person.holderDisplayName)}</td><td>{utc(person.appliedAt)}</td></tr>)}</tbody></table>
 <table><thead><tr><th>Meter</th><th>Reading / instrument</th><th>Evidence</th></tr></thead><tbody>
 {checks.map(({id,valid,latest:v,checks})=><tr key={id}><td>{id}</td><td>{v?units(`${v.reading} ${v.unit}`)+' · '+(v.instrumentId||'Not supplied'):'Not supplied'}
  {v&&<p>{'Live-Dead-Live · '+(v.liveDeadLiveCheck?`${v.liveDeadLiveCheck.preTestLiveReading} / ${v.reading} / ${v.liveDeadLiveCheck.postTestLiveReading}`:checks['Live-Dead-Live'])}</p>}</td>
  <td>{v?`${valid?'Accepted':'Hold'} · ${utc(v.measuredAt)} · ${printedName(v.verifiedByName)}`:'Pending · No reading recorded'}</td></tr>)}</tbody></table>
 <h3>{`Runbook · ${runbookStatus}`}</h3>
 {book?.blockingReasons.map((r,i)=><p key={i}>{printedText(r)}</p>)}
 <ol>{book?.steps.map(step=><li key={step.stepNumber}><b>{printedText(step.actionTitle)}</b>{' · '+(step.intermediateProofStatus==='VERIFIED_SAFE'?'Modeled step verified':human(step.intermediateProofStatus))}
  <p>{printedText(step.instruction)}</p><p>{[printedText(step.proofNote),...step.witnessPaths,step.oshaReference].join(' · ')}</p></li>)}</ol>
 <p>Decision support only. Qualified personnel must verify field conditions, follow site procedures and notify affected personnel. This record cannot establish tag durability, attachment strength or compliance. No physical actuation.</p>
 </article></div></div></Dialog>
}
