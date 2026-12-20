import {useState,useEffect,useRef,useLayoutEffect,lazy,Suspense} from 'react';
import type {BootstrapResponse,SiteViewPayload,ReplayFramePayload} from '../../../../src/handlers/resolverContract';
import type {SwitchAction,DeviceFaultImpact,IsolationCertificate,SimopsPlan,StagedRemediationDraft} from '../../../../src/domain/zeroenergy/types';
import {type StudioView,callResolver,makeCommandId,openRovoSafetyOfficer,setStudioReadOnly,inForgeIframe,emitBridgeAlert} from '../bridge';
import {facility,human,prose,plural} from '../utils/cryptoAndFormat';
import {Icon,Mark} from '../components/icons';
import {Dialog} from '../components/Dialog';
import {McpConnect} from '../components/McpConnect';
import {SchematicCanvas} from '../components/SchematicCanvas';
import {InspectorDrawer,FieldReview} from '../components/InspectorDrawer';
import {useGateRefresh} from '../components/decay';
import {permitTotals} from '../components/evidence';
import {SimulationVerdictCard,suggestion,verdict,useSimulation,witnessFor,alternative} from '../components/SimulationVerdictCard';
import {ResilienceOverlayPanel} from '../components/ResilienceOverlayPanel';
import {useLedger} from '../components/AuditLedgerTab';
import {ScheduleReview,conflictLabel,feasible,horizon} from '../components/SimopsTimeline';
import {TimeRail,ReplayDetail,type Time,type Expanded} from '../components/TimeRail';
import {PermitsTab} from '../components/PermitsTab';
const TopologyEditor=lazy(()=>import('../components/TopologyEditor').then(m=>({default:m.TopologyEditor})));
const Onboarding=lazy(()=>import('../components/OnboardingCard').then(m=>({default:m.OnboardingCard})));
const lenses=['Live','What-if','Barriers','Topology','Permits'] as const;
const dialogTitles={reset:'Reset demo site',preferences:'Motion and preferences',mcp:'MCP Connect',dismiss:'Dismiss Rovo draft',key:'Drawing key'};
type Lens=typeof lenses[number];
interface Props{
 initialView?:StudioView;
 bootstrap:BootstrapResponse;scopedProjectKey?:string;onSiteUpdated:(site:SiteViewPayload)=>void;onRefreshBootstrap:(id?:string|null)=>Promise<void>;
}
export function CommandStudio(props:Props) {
 const {bootstrap:b,scopedProjectKey:project,onRefreshBootstrap:refresh}=props;
 const site=b.activeSite&&(!project||b.activeSite.snapshot.projectKey===project)?b.activeSite:undefined;
 const [seed,setSeed]=useState(false);
 const [created,setCreated]=useState<{id:string;blank:boolean}>();
 useEffect(()=>{
  if(!site&&project){
   const match=b.sites.find(s=>s.projectKey===project);
   if(match)void refresh(match.siteId);
  }
 },[site,project,b.sites,refresh]);
 if(!site||seed)return <Suspense fallback="Opening blueprints…"><Onboarding compatibleProjects={b.compatibleProjects.filter(p=>!project||p.key===project)} filteredProjectNotes={b.filteredProjectNotes} defaultProjectKey={project??site?.snapshot.projectKey}
 onCancel={site?()=>setSeed(false):undefined} onSiteReady={(v,mode)=>{
  setCreated({id:v.snapshot.siteId,blank:mode===2});props.onSiteUpdated(v);setSeed(false);void refresh(v.snapshot.siteId);
 }}/></Suspense>;
 return <Instrument {...props} key={site.snapshot.siteId} site={site} seed={()=>setSeed(true)} created={created?.id===site.snapshot.siteId?created:undefined}/>;
}

function Instrument({site,bootstrap:b,onSiteUpdated:update,onRefreshBootstrap:refresh,scopedProjectKey,seed,created,initialView}:Props&{site:SiteViewPayload;seed:()=>void;created?:{blank:boolean}}){
 const s=site.snapshot,{siteId,stamp}=s;
 const handoff=initialView?.siteId&&initialView.siteId!==siteId?undefined:initialView;
 const [previewOnArrival,setPreviewOnArrival]=useState(handoff?.preview);
 const [lens,setLens]=useState<Lens>(created?.blank?'Topology':handoff?.lens==='backfeed'?'What-if':'Live');
 const [node,setNode]=useState<string>(),[permit,setPermit]=useState<string>();
 const [queue,setQueue]=useState<SwitchAction[]>(()=>handoff?.lens==='backfeed'?handoff.actions??suggestion(site):[]),[compare,setCompare]=useState(false);
 const [impact,setImpact]=useState<DeviceFaultImpact>(),[cert,setCert]=useState<IsolationCertificate>();
 const [arrange,setArrange]=useState(false);
 const [time,setTime]=useState<Time>(handoff?.lens==='simops'?{minute:horizon(site).start}:undefined);
 const [expanded,expand]=useState<Expanded>(handoff?.lens==='simops'?'schedule':undefined);
 const [simopsPreview,setSimopsPreview]=useState<SimopsPlan>();
 const [frame,setFrame]=useState<ReplayFramePayload>(),[frameError,setFrameError]=useState('');
 const [menu,setMenu]=useState(false),[modal,setModal]=useState<keyof typeof dialogTitles>();
 const [motion,setMotion]=useState('system'),[mobile,sheet]=useState(0),[busy,setBusy]=useState(false);
 const [review,setReview]=useState<{actions:SwitchAction[];draft?:StagedRemediationDraft;stamp:string;recorded:number}>();
 const [previewDraft,setPreviewDraft]=useState<StagedRemediationDraft>();
 const [repair,setRepair]=useState<{plan:SimopsPlan;stamp:string;draft?:StagedRemediationDraft}>();
 const gateSuffix=s.workflowGateStatus?s.workflowGateStatus.attached?' · ze-proof-gate auto-wired':` · drift-alarm fallback (${s.workflowGateStatus.detail.slice(0,90)})`:'';
 const [notice,setNotice]=useState(handoff?.revision!==undefined&&handoff.revision!==s.revision?
  `Command from r${handoff.revision} · checking current r${s.revision}`:created?'Created · '+Object.values(s.permits).map(p=>p.issueKey).join(', ')+gateSuffix:'');
 const [syncNote,setSyncNote]=useState('');
 const [reveal,showReveal]=useState(!!created&&!created.blank);
 const [draftInfo,setDraftInfo]=useState(false);
 const [missionOpen,setMissionOpen]=useState(true);
 const [activeBeat,setActiveBeat]=useState<number>();
 const [beatCursor,setBeatCursor]=useState(0);
 const [mopHint,setMopHint]=useState(false);
 const [rovo,watch]=useState(0);
 const ledger=useLedger(site);
 const sequence=time&&'sequence'in time?time.sequence:undefined;
 const schedule=time&&'minute'in time?time:undefined;
 const historical=!!sequence;
 const replayFrame=historical&&frame?.sequence===sequence?frame:undefined;
 const readOnly=!!time||lens==='What-if'||lens==='Barriers';
 useLayoutEffect(()=>{setStudioReadOnly(readOnly);return ()=>setStudioReadOnly(false)},[readOnly]);
 const sandbox=lens==='What-if'&&!time;
 const sim=useSimulation(site,sandbox?queue:[],node);
 const hazard=witnessFor(sim.result,s.topology.id==='hall-4'?'P-201':node);
 const alt=alternative(sim.result);
 const drafts=site.stagedDrafts.filter(d=>d.siteId===siteId&&d.status==='PENDING').sort((a,b)=>b.stagedAt.localeCompare(a.stagedAt));
 const draft=drafts[0] as StagedRemediationDraft|undefined;
 const raw=draft?.payload.actions;
 const draftActions:SwitchAction[]=Array.isArray(raw)&&raw.every(a=>a&&typeof a.deviceId==='string'&&['OPEN','CLOSED'].includes(a.desiredPosition))?raw:[];
 const executable=draft?.remediationType==='SAFE_RESTORATION'&&draft.payload.advisoryOnly===false&&draftActions.length>0;
 const drawer=useRef<HTMLElement>(null),more=useRef<HTMLButtonElement>(null),mcpBtn=useRef<HTMLButtonElement>(null);
 const version=useRef(0);
 const inFlight=useRef(false),cooldown=useRef(0);
 const filtered=b.sites.filter(row=>!scopedProjectKey||row.projectKey===scopedProjectKey);
 const {total,proven,blocked}=permitTotals(site);
 const stats=historical?(replayFrame?'Replay #'+sequence+' · read-only':'Loading #'+sequence+'…'):total?`${proven}/${total} · ${blocked} blocked`:'No active permits';
 useEffect(()=>{const timer=setTimeout(()=>showReveal(false),1150);return ()=>clearTimeout(timer)},[]);
 useLayoutEffect(()=>{drawer.current?.scrollTo(0,0)},[node,permit,lens,sequence,review,impact,repair]);
 useEffect(()=>{
  if(previewDraft&&previewDraft.payload.stagedRevision!==s.revision){
   setQueue([]);setNotice('Facility changed · request a new draft');
  }
  setCompare(false);setImpact(undefined);setCert(undefined);setReview(old=>old?.stamp===stamp?old:undefined);
  setPreviewOnArrival(false);setRepair(undefined);setModal(undefined);setSimopsPreview(undefined);setPreviewDraft(undefined);
 },[stamp]);
 useEffect(()=>{
  setFrameError('');
  if(!sequence){setFrame(undefined);return}
  let active=true;
  const timer=setTimeout(async()=>{
   const r=await callResolver('getReplayFrame',{siteId,sequence},{silent:true});
   if(!active)return;
   if(!r.ok||r.data.sequence!==sequence||r.data.siteId!==siteId||!r.data.manifestVerified||r.data.event.sequence!==sequence){
    setFrameError(r.ok?'Frame mismatch':r.message);return;
   }
   setFrame(r.data);
  },100);
  return ()=>{active=false;clearTimeout(timer)};
 },[sequence,siteId]);
 useEffect(()=>{
  if(historical)return;
  let active=true;
  const poll=async(forced=false)=>{
   if(!active||document.hidden||inFlight.current||Date.now()<cooldown.current&&!forced)return;
   inFlight.current=true;cooldown.current=Date.now()+5000;
   try{
    const head=await callResolver('getSiteHeadStatus',{siteId},{silent:true});
    if(!active)return;
    if(!head.ok){watch(0);cooldown.current=Date.now()+1000*(head.retryAfterSeconds??5);return}
    if(head.data.stamp===stamp&&head.data.headEventHash===site.headEventHash)return;
    const r=await callResolver('getSiteState',{siteId,includeOutbox:true});
    if(!active)return;
    if(!r.ok){watch(0);return}
    if(r.data.stagedDrafts.some(d=>d.status==='PENDING'&&!drafts.some(old=>old.id===d.id)))watch(0);
    update(r.data);
   }finally{inFlight.current=false}
  };
  const focus=()=>void poll();
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
  const loop=rovo?window.setInterval(async()=>{
   await poll(true);
   if(active&&Date.now()>=rovo)watch(0);
  },2500):undefined;
  return ()=>{active=false;window.clearInterval(loop);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)};
 },[stamp,site.headEventHash,siteId,historical,rovo,update]);
 useGateRefresh(time?undefined:site,update,true);
 useEffect(()=>{
  if(historical||site.failedOutboxCount!==undefined)return;
  let current=true;
  void callResolver('getSiteState',{siteId,includeOutbox:true},{silent:true}).then(r=>{
   if(current&&r.ok&&r.data.failedOutboxCount!==undefined&&r.data.snapshot.revision>=s.revision)update(r.data);
  });
  return ()=>{current=false};
 },[site,siteId,historical,update]);
 async function resync(){
  if(readOnly||busy)return;
  setBusy(true);setSyncNote('');
  const r=await callResolver('reconcilePendingOutbox',{siteId});
  if(r.ok){
   const reasons=r.data.items.filter(item=>item.status!=='SYNCED').flatMap(item=>item.reasons.map(prose));
   setSyncNote([`${r.data.syncedCount} synced · ${r.data.stillFailingCount} outstanding`,...new Set(reasons)].join(' · '));
   const next=await callResolver('getSiteState',{siteId,includeOutbox:true});
   if(next.ok)update(next.data);
  }else setSyncNote(prose(r.message));
  setBusy(false);
 }
 function clear(){
  setImpact(undefined);setCompare(false);setReview(undefined);setRepair(undefined);setCert(undefined);setArrange(false);setMenu(false);setDraftInfo(false);setPreviewDraft(undefined);setMopHint(false);
 }
 function select(id?:string,p?:string,keepBeat?:boolean){if(!keepBeat)setActiveBeat(undefined);setNode(id);setPermit(p);sheet(p?2:id?1:0);setReview(undefined);setRepair(undefined)}
 function choose(next:Lens,actions?:SwitchAction[]){
  if(time||busy)return;
  setActiveBeat(undefined);clear();setLens(next);sheet(1);
  if(next==='What-if')setQueue(actions??suggestion(site,node));
 }
 async function change(next:Time){
  setActiveBeat(undefined);
  const request=++version.current;
  if(!next||'sequence'in next)setSimopsPreview(undefined);
  if(next){
   if(!('minute'in next&&schedule))clear();
   setTime(next);sheet(1);watch(0);return;
  }
  if(time){
   setBusy(true);
   const r=await callResolver('getSiteState',{siteId,includeOutbox:true});
   setBusy(false);if(!r.ok||request!==version.current)return;
   update(r.data);setTime(undefined);setSimopsPreview(undefined);setLens('Live');clear();
  }
 }
 async function ask(){
  if(time)return;
  const question=lens==='Barriers'?'Explain the worst single-point breach.':lens==='What-if'?'Trace the exposure and compare a safe restoration.':'Explain the next guarded step and who remains protected.';
  const result=await openRovoSafetyOfficer([facility(s.topology),'siteId '+siteId,'revision '+s.revision,lens,node??'',question].filter(Boolean).join(' · '));
  if(result.opened)watch(Date.now()+60_000);
 }
 useEffect(()=>{
  const handler=(e:KeyboardEvent)=>{
   if(e.isComposing||e.altKey||e.metaKey||e.ctrlKey||e.defaultPrevented||document.querySelector('dialog[open],[aria-modal="true"]'))return;
   if(e.key==='Escape'){
    if(menu){setMenu(false);more.current?.focus()}
    else if(time||expanded){expand(undefined);void change(undefined)}
    else if(compare)setCompare(false);
    else {select();setImpact(undefined);document.querySelector<SVGGElement>('.equipment[tabindex="0"]')?.focus()}
    return;
   }
   if((e.target as Element).closest('input,textarea,select,[contenteditable]')||time)return;
   if(/^[1-5]$/.test(e.key))choose(lenses[Number(e.key)-1]);
   if(e.key.toLowerCase()==='r')void ask();
  };
  window.addEventListener('keydown',handler);return ()=>window.removeEventListener('keydown',handler);
 });
 const bar=lens==='Barriers'&&!time?impact:undefined;
 const conflicts=simopsPreview?.repairedConflicts??site.simopsPlan.initialConflicts;
 // A schedule can refresh while the inspector is open. Never reuse a conflict
 // object (or its zone hatch) from the previous revision.
 const picked=schedule?.conflict;
 const collision=schedule&&(conflicts.find(c=>c.kind===picked?.kind&&c.permitA===picked.permitA&&c.permitB===picked.permitB)??
  conflicts.find(c=>c.kind==='SPATIAL_HAZARD'&&schedule.minute>=c.overlapStartMinute!&&schedule.minute<c.overlapEndMinute!));
 const zones=collision?.kind==='SPATIAL_HAZARD'&&schedule&&schedule.minute>=collision.overlapStartMinute!&&schedule.minute<collision.overlapEndMinute!?collision.zonePair:undefined;
 const blowout=sim.result?.bleedBlowoutHazards?.[0];
 const affected=sim.result?.allBlockingPermits.length??0;
 const hudTone=compare&&alt?'verified':bar?bar.breachedPermitIds.length?'hazard':'elec':
  sim.result?.decision==='BLOCKED'?'hazard':sim.result?.decision==='NO_MODELED_CONFLICT'?'verified':'elec';
 const hud=sandbox&&queue.length?compare&&alt?`Safe Restore · Close ${alt.actions[0].deviceId} → ${alt.energizedPathNodeIds.at(-1)} · 0 locks`:
  ['What-if',sim.error?'Unavailable':verdict(sim.result),blowout&&!affected?blowout.bleedDeviceId:queue.at(-1)?.deviceId,
   affected?plural(affected,'permit'):blowout?blowout.carrier.startsWith('ELECTRICAL')?'Bolted ground':'Open bleed':undefined].filter(Boolean).join(' · '):
  bar?`N−1 · ${bar.deviceId} · ${plural(bar.breachedPermitIds.length,'permit')}`:undefined;
 const changeQueue=(v:SwitchAction[])=>{setCompare(false);setPreviewDraft(undefined);setQueue(v)};
 const toLive=(actions:SwitchAction[],draft?:StagedRemediationDraft)=>{choose('Live');setReview({actions,draft,stamp,recorded:0})};
 function advance(next:SiteViewPayload){
  update(next);
  setReview(old=>old&&!old.draft&&old.recorded+1<old.actions.length?
   {...old,recorded:old.recorded+1,stamp:next.snapshot.stamp}:undefined);
 }
 const inspectSchedule=async(plan:SimopsPlan,draft?:StagedRemediationDraft)=>{
  if(!feasible(site,plan,stamp))return;
  const head=await callResolver('getSiteHeadStatus',{siteId});
  if(!head.ok||head.data.stamp!==stamp||draft&&draft.payload.stagedRevision!==s.revision){setNotice('Site changed · refresh schedule');return}
  clear();setTime(undefined);setSimopsPreview(undefined);setLens('Live');expand(undefined);setRepair({plan,stamp,draft});
 };
 async function commit(){
  if(!repair||!feasible(site,repair.plan,repair.stamp)||readOnly||busy)return;
  setBusy(true);
  const args={siteId,expectedStamp:stamp,commandId:makeCommandId('schedule')};
  if(repair.draft){
   const r=await callResolver('dismissOrApplyDraft',{...args,draftId:repair.draft.id,action:'APPLY'});
   if(r.ok)update(r.data);
  }else{
   const r=await callResolver('optimizeSimops',{...args,commit:true});
   if(r.ok){if(r.data.site)update(r.data.site);else await refresh(siteId);setNotice(r.data.syncWarnings?.join(' ')??'Schedule recorded')}
  }
  setBusy(false);setRepair(undefined);
 }
 const {clock,start}=horizon(site,simopsPreview);
 const presetKey=s.topology.id.startsWith('hall-4')?'hall-4':s.topology.id.startsWith('process-200')?'process-200':s.topology.id.startsWith('microgrid-500')?'microgrid-500':undefined;
 const missionMeta=presetKey==='hall-4'?{
  summary:'INCIDENT · AI GPU Rack R4 Blackout (0/2 Feeds) · 3 RFCs Locked on Bus A & P-201',
  beats:['1. Test TB-1 Shortcut (Blocked)','2. Compare & Restore via QB','3. 4-Path Menger Proof & Bleed A4','4. Repair SIMOPS & Audit MOP'],
  targetLoad:'R4',proofTarget:'P-201',
 }:presetKey==='process-200'?{
  summary:'INCIDENT · Failed-Open Bypass BY Exposes Pump P1 · Dual Steam/HC Residuals',
  beats:['1. Test Bypass Exposure (Blocked)','2. Inspect Check-Valve & DBB','3. Bleed Steam & HC (AS / AH)','4. Repair SIMOPS & Audit MOP'],
  targetLoad:'P1',proofTarget:'P1',
 }:presetKey==='microgrid-500'?{
  summary:'INCIDENT · SCADA Rack Degraded (1/2 Feeds) · 13.8 kV Crew Protected vs BESS',
  beats:['1. Test BESS Tie Shortcut (Blocked)','2. Compare & Restore via CB-AUX','3. Menger Proof & Bleed CAP-DC','4. Repair SIMOPS & Audit MOP'],
  targetLoad:'CRIT-LOAD',proofTarget:'PV-INV',
 }:undefined;

 function runBeat(index:number){
  if(!missionMeta||busy)return;
  setActiveBeat(index);setBeatCursor(index);
  if(index===3){
   clear();setMopHint(true);setPreviewOnArrival(true);setTime({minute:start});expand('schedule');sheet(1);
   return;
  }
  setTime(undefined);setSimopsPreview(undefined);expand(undefined);setPreviewOnArrival(false);clear();
  if(index===0){
   setLens('What-if');setNode(missionMeta.targetLoad);setQueue(suggestion(site));setCompare(false);sheet(1);
  }else if(index===1&&presetKey!=='process-200'){
   setLens('What-if');setNode(missionMeta.targetLoad);setQueue(suggestion(site));setCompare(true);sheet(1);
  }else{
   setLens('Live');
   const targetPermit=Object.values(s.permits).find(p=>p.scope.targetNodeId===missionMeta.proofTarget)??Object.values(s.permits)[0];
   if(targetPermit)select(targetPermit.scope.targetNodeId,targetPermit.id,true);
  }
 }

 async function auditMopWithRovo(){
  const prompt=`Audit the proposed Vendor MOP sequence on ${facility(s.topology)} (siteId ${siteId}, revision ${s.revision}) using audit-proposed-mop-sequence and stage a verified safe remediation draft.`;
  const result=await openRovoSafetyOfficer(prompt);
  if(result.opened)watch(Date.now()+60_000);
 }
 return <main className="ze-studio" data-expanded={expanded} data-motion={motion}>
 <header className="command">
 <Mark/><div className="facility"><select aria-label="Facility" value={siteId} disabled={!!time||busy} onChange={async e=>{setBusy(true);await refresh(e.target.value);setBusy(false)}}>
 {filtered.some(a=>a.siteId===siteId)?null:<option value={siteId}>{facility(s.topology)}</option>}
 {filtered.map(row=><option key={row.siteId} value={row.siteId}>{row.siteId===siteId?facility(s.topology):row.name+' · '+row.projectKey}</option>)}</select><small>Digital twin · No physical actuation</small></div>
 <div className="lenses" role="radiogroup" aria-label="Drawing lens">{lenses.map((name,i)=><button key={name} disabled={!!time||busy} role="radio" aria-checked={!time&&name===lens} tabIndex={name===lens?0:-1} onClick={()=>choose(name)} onKeyDown={e=>{
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const j=(i+(e.key==='ArrowRight'?1:4))%5;choose(lenses[j]);(e.currentTarget.parentElement?.children[j] as HTMLButtonElement)?.focus()}
 }}>{name}</button>)}</div>
 <select className="mobile-lens" aria-label="Lens" value={lens} disabled={!!time} onChange={e=>choose(e.target.value as Lens)}>{lenses.map(l=><option key={l}>{l}</option>)}</select>
 <span className="proof-count">{stats}</span>
 <button className="rovo" aria-label="Ask Rovo" disabled={!!time} onClick={ask}><Icon name="rovo"/><span>Ask Rovo</span></button>
 <button ref={mcpBtn} type="button" className="mcp-pill" onClick={()=>{setMenu(false);setModal('mcp')}}>MCP</button>
 <button ref={more} aria-label="More" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Icon name="more"/></button>
 {menu&&<div className="menu"><button disabled={readOnly} onClick={seed}>Scenarios / Seed</button>
 <button onClick={()=>{setMenu(false);setModal('key')}}>Drawing key</button>
 {s.isExample&&<button disabled={readOnly} onClick={()=>{setMenu(false);setModal('reset')}}>Reset Demo Site</button>}
 <button onClick={()=>{setMenu(false);setModal('preferences')}}>Motion / Preferences</button></div>}
 </header>
 <section className="middle">
 {missionMeta&&missionOpen&&!historical&&!expanded&&<div className="incident-strip" role="toolbar" aria-label="Guided incident beats">
  <strong className="incident-title">{missionMeta.summary}</strong>
  <div className="incident-beats">
   {missionMeta.beats.map((label,idx)=><button key={label} type="button" className="beat-pill" aria-pressed={activeBeat===idx} tabIndex={beatCursor===idx?0:-1}
    onClick={()=>runBeat(idx)}
    onKeyDown={e=>{
     if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
     e.preventDefault();
     const total=missionMeta.beats.length+1;
     const next=(idx+(e.key==='ArrowRight'?1:total-1))%total;
     setBeatCursor(next);
     const allBtns=e.currentTarget.closest('.incident-strip')?.querySelectorAll<HTMLButtonElement>('button');
     allBtns?.[next]?.focus();
    }}>{label}</button>)}
  </div>
  <button type="button" className="incident-dismiss" aria-label="Dismiss incident strip" tabIndex={beatCursor===missionMeta.beats.length?0:-1}
   onClick={()=>setMissionOpen(false)}
   onKeyDown={e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    const total=missionMeta.beats.length+1;
    const next=(missionMeta.beats.length+(e.key==='ArrowRight'?1:total-1))%total;
    setBeatCursor(next);
    const allBtns=e.currentTarget.closest('.incident-strip')?.querySelectorAll<HTMLButtonElement>('button');
    allBtns?.[next]?.focus();
   }}>×</button>
 </div>}
 {draft&&!time&&!review&&!repair&&<div className="draft"><b>Rovo · {human(draft.remediationType)} {drafts.length>1?'+'+(drafts.length-1):''}</b>
 <button onClick={()=>{
  if(executable){choose('What-if',draftActions);setPreviewDraft(draft)}
  else if(draft.remediationType==='SIMOPS_REPAIR'){void change({minute:start});setPreviewDraft(draft);expand('schedule')}
  else{choose('Live');setDraftInfo(true)}
 }}>Preview on Drawing</button>
 {!readOnly&&executable&&<button onClick={()=>toLive(draftActions,draft)}>Review draft</button>}
 {!readOnly&&<button onClick={()=>setModal('dismiss')}>Dismiss</button>}</div>}
 <div className="ze-studio-workspace">
 {historical&&!replayFrame?<div className="blank">{frameError||`Loading #${sequence}…`}</div>:<SchematicCanvas site={replayFrame??site} reveal={reveal} selected={time?undefined:bar?.blackoutLoadIds[0]??bar?.deviceId??node}
 ledger={replayFrame?(ledger.events[replayFrame.sequence-1]?.eventHash===replayFrame.event.eventHash?ledger.status:'Unavailable'):ledger.status} replay={replayFrame?.sequence}
 onSelect={id=>{
  if(time)return;
  if(sandbox){setActiveBeat(undefined);if(s.topology.nodes.find(n=>n.id===id)?.device)changeQueue(suggestion(site,id));setNode(id);return}
  if(lens==='Barriers')return;
  select(id);
 }} onMove={arrange&&lens==='Topology'&&!time?async(id,coord)=>{
  const r=await callResolver('saveNodeLayout',{siteId,nodeLayouts:{[id]:coord},expectedStamp:stamp,commandId:makeCommandId('layout')});
  if(r.ok)update(r.data);
 }:undefined}
 witness={sandbox?hazard:bar?.witnesses[0]} comparison={sandbox&&compare?alt:undefined} zones={zones} certificate={lens==='Live'&&!time&&cert?.snapshotRevision===s.revision?cert:undefined} hud={hud} hudTone={hudTone} frozenAt={replayFrame?.event.body.timestamp}/>}
 <aside className="ze-evidence" ref={drawer} data-mobile={mobile}>
 <div className="handle"><button aria-expanded={!!mobile} onClick={()=>sheet(mobile?0:1)}>{stats}{!historical&&' · '+(schedule?'Schedule':lens)}</button><button onClick={()=>sheet(mobile===2?1:2)}>{mobile===2?'Reduce':'Expand'}</button></div>
 {!readOnly&&(site.failedOutboxCount??0)>0&&<button disabled={busy} onClick={resync}>Re-sync Jira · {site.failedOutboxCount}</button>}
 {!readOnly&&syncNote&&<p role="status" className="notice">{syncNote}</p>}
 {notice&&<button className="notice" onClick={()=>setNotice('')}>{notice} ×</button>}
 {historical?<>{frameError?<p>{frameError}</p>:replayFrame?<ReplayDetail frame={replayFrame}/>:<h2>Loading #{sequence}…</h2>}</>:schedule?<><small>{simopsPreview?'Preview':'Recorded schedule'} · read-only</small><h2>{clock(schedule.minute)} UTC</h2>
 {mopHint&&<div className="mop-audit-hint"><b>Vendor MOP Red-Team Ready</b><p>Unstructured 6-step Vendor MOP on {presetKey==='hall-4'?'DC-102 / DC-104':presetKey==='process-200'?'PU-201':'MG-301'} contains sequence hazards. Verify via Rovo or MCP <code>audit-proposed-mop-sequence</code>.</p><button type="button" onClick={()=>void auditMopWithRovo()}>Audit Vendor MOP in Rovo</button></div>}
 {collision&&<><b className="hazard">{collision.issueKeyA} / {collision.issueKeyB}</b><p>{prose(collision.reason)}</p><p>{zones?.join(' · ')}</p></>}
 {conflicts.map((c,i)=><button key={i} className="list-row" onClick={()=>setTime({minute:c.overlapStartMinute??schedule.minute,conflict:c})}>{conflictLabel(c)}</button>)}
 <ScheduleReview key={stamp} previewOnArrival={previewOnArrival} site={site} preview={simopsPreview} setPreview={p=>{setSimopsPreview(p);if(p)expand('schedule')}} review={plan=>inspectSchedule(plan,previewDraft?.remediationType==='SIMOPS_REPAIR'?previewDraft:undefined)}/></>:
 sandbox?<SimulationVerdictCard {...sim} {...{site,queue,compare}} setQueue={changeQueue} witness={hazard} draft={!!previewDraft} onCompare={()=>setCompare(!compare)} onReview={actions=>toLive(actions,actions===queue?previewDraft:undefined)}/>:
 lens==='Barriers'?<ResilienceOverlayPanel key={stamp} site={site} impact={impact} select={setImpact}/>:
 lens==='Topology'?<><button aria-pressed={arrange} onClick={()=>setArrange(!arrange)}>{arrange?'Finish arranging':'Arrange layout'}</button><Suspense fallback="Loading topology…"><TopologyEditor site={site} onSiteUpdated={update}/></Suspense></>:
 lens==='Permits'?<PermitsTab key={stamp} site={site} onSiteUpdated={update}/>:
 review&&review.stamp===stamp?<FieldReview key={review.recorded} site={site} user={b.currentUser} actions={review.actions} draft={review.draft} recorded={review.recorded} update={advance} cancel={()=>setReview(undefined)}/>:
 repair&&repair.stamp===stamp?<><h2>Review schedule</h2>{repair.plan.after.map(a=><p key={a.permitId}>{a.issueKey} · {clock(a.startMinute)}–{clock(a.endMinute)}</p>)}<button disabled={busy} onClick={commit}>Record schedule</button><button onClick={()=>setRepair(undefined)}>Cancel</button></>:
 <>{draftInfo&&draft&&<p>{draft.rationale} · {draft.remediationType==='SAFE_RESTORATION'?'Draft incomplete · request a new plan':'Advisory only'}</p>}
 <InspectorDrawer site={site} user={b.currentUser} update={update} nodeId={node} permitId={permit} select={select} showProof={setCert} simulate={id=>choose('What-if',suggestion(site,id))} restoreLoad={loadId=>{choose('What-if',suggestion(site));setNode(loadId)}}/></>}
 </aside></div></section>
 <TimeRail site={replayFrame??site} preview={simopsPreview} {...{ledger,time,change,expanded}} expand={v=>{expand(v);if(v==='schedule'&&!time)void change({minute:start})}}/>
 {modal&&<Dialog title={dialogTitles[modal]} close={()=>{const prev=modal;setModal(undefined);requestAnimationFrame(()=>(prev==='mcp'?mcpBtn.current:more.current)?.focus())}}>
 {modal==='key'?<div className="line-key"><h2>Drawing key</h2><span className="elec">━ Electrical</span><span className="fluid">━ Pressurized</span><span>┄ Inactive</span><span>·· ? Unknown</span><span className="hazard">➝ Hazard witness</span><span className="verified">➝ Safe restoration</span><span className="lock">⟂ Proof cut</span></div>:
 modal==='mcp'?<McpConnect activeSiteId={siteId} defaultIssueKey={Object.values(s.permits).find(p=>p.phase==='ISOLATION_LOCKED')?.issueKey??Object.values(s.permits)[0]?.issueKey}/>:modal==='preferences'?<><h2>Motion / Preferences</h2><label>Motion<select value={motion} onChange={e=>setMotion(e.target.value)}><option value="system">System</option><option value="reduced">Reduced</option></select></label>
 {!inForgeIframe&&<label>Standalone theme<select defaultValue={document.documentElement.getAttribute('data-color-mode')??'auto'} onChange={e=>document.documentElement.setAttribute('data-color-mode',e.target.value)}><option>auto</option><option>dark</option><option>light</option></select></label>}</>:modal==='reset'?<>
 <h2>Reset {facility(s.topology)}?</h2><p>{Object.keys(s.permits).length} tickets. Delete example issues and unbind other tickets. This cannot be undone.</p>
 <button disabled={busy||readOnly} onClick={async()=>{
  setBusy(true);const r=await callResolver('cleanupExampleSite',{siteId});
  if(r.ok){await refresh(null);emitBridgeAlert({code:'INFO',message:'Deleted '+(r.data.deletedIssueKeys.join(', ')||'none')+' · unbound '+(r.data.unboundIssueKeys.join(', ')||'none')+' · skipped '+(r.data.skippedIssueKeys.join(', ')||'none')})}
  setBusy(false);setModal(undefined);
 }}>Confirm reset</button></>:draft&&<><h2>Dismiss Rovo draft?</h2><p>{draft.rationale}</p><button disabled={readOnly||busy} onClick={async()=>{
  setBusy(true);const r=await callResolver('dismissOrApplyDraft',{siteId,draftId:draft.id,action:'DISMISS',expectedStamp:stamp,commandId:makeCommandId('dismiss')});
  if(r.ok)update(r.data);setBusy(false);setModal(undefined);
 }}>Confirm dismissal</button></>}
 </Dialog>}
 </main>
}
