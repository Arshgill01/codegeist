import {useState,useEffect,useRef,useLayoutEffect,lazy,Suspense} from 'react';
import type {BootstrapResponse,SiteViewPayload,ReplayFramePayload} from '../../../../src/handlers/resolverContract';
import type {SwitchAction,DeviceFaultImpact,IsolationCertificate,SimopsPlan,StagedRemediationDraft} from '../../../../src/domain/zeroenergy/types';
import {callResolver,makeCommandId,openRovoSafetyOfficer,setStudioReadOnly,inForgeIframe,emitBridgeAlert} from '../bridge';
import {facility} from '../utils/cryptoAndFormat';
import {Icon,Mark} from '../components/icons';
import {Dialog} from '../components/Dialog';
import {McpConnect} from '../components/McpConnect';
import {SchematicCanvas} from '../components/SchematicCanvas';
import {InspectorDrawer,FieldReview} from '../components/InspectorDrawer';
import {SimulationVerdictCard,suggestion,verdict,useSimulation,witnessFor,alternative} from '../components/SimulationVerdictCard';
import {ResilienceOverlayPanel} from '../components/ResilienceOverlayPanel';
import {useLedger} from '../components/AuditLedgerTab';
import {ScheduleReview,feasible,horizon} from '../components/SimopsTimeline';
import {TimeRail,ReplayDetail,type Time,type Expanded} from '../components/TimeRail';
import {TopologyEditor} from '../components/TopologyEditor';
import {PermitsTab} from '../components/PermitsTab';
const Onboarding=lazy(()=>import('../components/OnboardingCard').then(m=>({default:m.OnboardingCard})));
const lenses=['Live','What-if','Barriers','Topology','Permits'] as const;
type Lens=typeof lenses[number];
interface Props{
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

function Instrument({site,bootstrap:b,onSiteUpdated:update,onRefreshBootstrap:refresh,scopedProjectKey,seed,created}:Props&{site:SiteViewPayload;seed:()=>void;created?:{blank:boolean}}){
 const s=site.snapshot,{siteId,stamp}=s;
 const [lens,setLens]=useState<Lens>(created?.blank?'Topology':'Live');
 const [node,setNode]=useState<string>(),[permit,setPermit]=useState<string>();
 const [queue,setQueue]=useState<SwitchAction[]>([]),[compare,setCompare]=useState(false);
 const [impact,setImpact]=useState<DeviceFaultImpact>(),[cert,setCert]=useState<IsolationCertificate>();
 const [arrange,setArrange]=useState(false);
 const [time,setTime]=useState<Time>(),[expanded,expand]=useState<Expanded>();
 const [frame,setFrame]=useState<ReplayFramePayload>(),[frameError,setFrameError]=useState('');
 const [menu,setMenu]=useState(false),[modal,setModal]=useState<'reset'|'preferences'|'mcp'|'dismiss'>();
 const [motion,setMotion]=useState('system'),[mobile,sheet]=useState(0),[busy,setBusy]=useState(false);
 const [review,setReview]=useState<{actions:SwitchAction[];draft?:StagedRemediationDraft;stamp:string}>();
 const [repair,setRepair]=useState<{plan:SimopsPlan;stamp:string;draft?:StagedRemediationDraft}>();
 const [notice,setNotice]=useState(created?'Created · '+Object.values(s.permits).map(p=>p.issueKey).join(', '):'');
 const [reveal,showReveal]=useState(!!created&&!created.blank);
 const [draftInfo,setDraftInfo]=useState(false);
 const [rovo,watch]=useState(0);
 const ledger=useLedger(site);
 const sequence=time&&'sequence'in time?time.sequence:undefined;
 const schedule=time&&'minute'in time?time:undefined;
 const historical=!!sequence;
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
 const drawer=useRef<HTMLElement>(null),more=useRef<HTMLButtonElement>(null);
 const version=useRef(0);
 const inFlight=useRef(false),cooldown=useRef(0);
 const filtered=b.sites.filter(row=>!scopedProjectKey||row.projectKey===scopedProjectKey);
 const open=Object.values(s.permits).filter(p=>p.phase!=='RESTORED');
 const verified=open.filter(p=>site.permitEvaluations[p.id]?.zeroEnergyVerified).length;
 const holds=open.filter(p=>['BACKFEED_BLOCKED','UNKNOWN_UNVERIFIED'].includes(site.permitEvaluations[p.id]?.effectiveState)).length;
 const stats=historical?(frame?.sequence===sequence?'Replay #'+sequence+' · read-only':'Loading #'+sequence+'…'):open.length?verified+'/'+open.length+' proven · '+holds+' hold':'No active permits';
 useEffect(()=>{const timer=setTimeout(()=>showReveal(false),1150);return ()=>clearTimeout(timer)},[]);
 useLayoutEffect(()=>{drawer.current?.scrollTo(0,0)},[node,permit,lens,sequence,review,impact,repair]);
 useEffect(()=>{setCompare(false);setImpact(undefined);setCert(undefined);setReview(undefined);setRepair(undefined);setModal(undefined)},[stamp]);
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
    const r=await callResolver('getSiteState',{siteId});
    if(!active)return;
    if(!r.ok){watch(0);return}
    if(r.data.stagedDrafts.some(d=>d.status==='PENDING'&&!drafts.some(old=>old.id===d.id)))watch(0);
    update(r.data);
   }finally{inFlight.current=false}
  };
  const focus=()=>void poll();
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus);
  const loop=rovo?window.setInterval(()=>{if(Date.now()>=rovo)watch(0);else void poll(true)},2500):undefined;
  return ()=>{active=false;window.clearInterval(loop);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)};
 },[stamp,site.headEventHash,siteId,historical,rovo,update]);
 useEffect(()=>{
  if(time)return;
  const now=Date.parse(site.evaluatedAt??'')||Date.now();
  const expiry=Math.min(...Object.values(site.permitEvaluations).map(e=>e.gate?.validUntilMs??Infinity).filter(ms=>ms>now));
  if(!Number.isFinite(expiry))return;
  let current=true;
  const timer=setTimeout(async()=>{const r=await callResolver('getSiteState',{siteId});if(current&&r.ok)update(r.data)},Math.min(2147483647,expiry-now+50));
  return ()=>{current=false;clearTimeout(timer)};
 },[site,time,siteId,update]);
 function clear(){
  setImpact(undefined);setCompare(false);setReview(undefined);setRepair(undefined);setCert(undefined);setArrange(false);setMenu(false);setDraftInfo(false);
 }
 function select(id?:string,p?:string){setNode(id);setPermit(p);sheet(id?1:0);setReview(undefined);setRepair(undefined)}
 function choose(next:Lens,actions?:SwitchAction[]){
  if(time||busy)return;
  clear();setLens(next);sheet(1);
  if(next==='What-if')setQueue(actions??suggestion(site,node));
 }
 async function change(next:Time){
  const request=++version.current;
  if(next){clear();setTime(next);sheet(1);watch(0);return}
  if(time){
   setBusy(true);
   const r=await callResolver('getSiteState',{siteId});
   setBusy(false);if(!r.ok||request!==version.current)return;
   update(r.data);setTime(undefined);setLens('Live');clear();
  }
 }
 async function ask(){
  if(time)return;
  const question=lens==='Barriers'?'Explain the worst single-point breach.':lens==='What-if'?'Trace the exposure and compare a safe restoration.':'Explain the next guarded step and who remains protected.';
  const result=await openRovoSafetyOfficer([facility(s.topology),'siteId '+siteId,'revision '+s.revision,lens,node??'',question].join(' · '));
  if(result.opened)watch(Date.now()+45000);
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
 const collision=schedule?.conflict;
 const zones=collision?.kind==='SPATIAL_HAZARD'&&schedule&&schedule.minute>=collision.overlapStartMinute!&&schedule.minute<collision.overlapEndMinute!?collision.zonePair:undefined;
 const hud=sandbox?<><b>{verdict(sim.result)}</b> · {hazard?.nodeIds.join(' → ')??queue[0]?.deviceId}{alt&&<button onClick={()=>setCompare(!compare)}>{compare?'Hazard':'Compare '+alt.actions[0].deviceId}</button>}</>:bar?<>N−1 · {bar.deviceId} · {bar.breachedPermitIds.length} permits</>:undefined;
 const changeQueue=(v:SwitchAction[])=>{setCompare(false);setQueue(v)};
 const toLive=(actions:SwitchAction[],draft?:StagedRemediationDraft)=>{choose('Live');setReview({actions,draft,stamp})};
 const inspectSchedule=async(plan:SimopsPlan,draft?:StagedRemediationDraft)=>{
  if(!feasible(site,plan,stamp))return;
  const head=await callResolver('getSiteHeadStatus',{siteId});
  if(!head.ok||head.data.stamp!==stamp){setNotice('Site changed · refresh schedule');return}
  clear();setTime(undefined);setLens('Live');expand(undefined);setRepair({plan,stamp,draft});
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
 const {clock}=horizon(site);
 return <main className="ze-studio" data-expanded={expanded} data-motion={motion}>
 <header className="command">
 <Mark/><div className="facility"><select aria-label="Facility" value={siteId} disabled={!!time||busy} onChange={async e=>{setBusy(true);await refresh(e.target.value);setBusy(false)}}>
 {filtered.some(a=>a.siteId===siteId)?null:<option value={siteId}>{facility(s.topology)}</option>}
 {filtered.map(row=><option key={row.siteId} value={row.siteId}>{row.siteId===siteId?facility(s.topology):row.name+' · '+row.projectKey}</option>)}</select><small>Digital twin · No physical actuation</small></div>
 <div className="lenses" role="radiogroup" aria-label="Drawing lens">{lenses.map((name,i)=><button key={name} disabled={!!time||busy} role="radio" aria-checked={name===lens} tabIndex={name===lens?0:-1} onClick={()=>choose(name)} onKeyDown={e=>{
  if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const j=(i+(e.key==='ArrowRight'?1:4))%5;choose(lenses[j]);(e.currentTarget.parentElement?.children[j] as HTMLButtonElement)?.focus()}
 }}>{name}</button>)}</div>
 <select className="mobile-lens" aria-label="Lens" value={lens} disabled={!!time} onChange={e=>choose(e.target.value as Lens)}>{lenses.map(l=><option key={l}>{l}</option>)}</select>
 <span className="proof-count">{stats}</span>
 <button className="rovo" aria-label="Ask Rovo" disabled={!!time} onClick={ask}><Icon name="rovo"/><span>Ask Rovo</span></button>
 <button ref={more} aria-label="More" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Icon name="more"/></button>
 {menu&&<div className="menu"><button disabled={readOnly} onClick={seed}>Scenarios / Seed</button>
 {s.isExample&&<button disabled={readOnly} onClick={()=>{setMenu(false);setModal('reset')}}>Reset Demo Site</button>}
 <button onClick={()=>{setMenu(false);setModal('mcp')}}>MCP Connect</button><button onClick={()=>{setMenu(false);setModal('preferences')}}>Motion / Preferences</button></div>}
 </header>
 <section className="middle">
 {draft&&!time&&<div className="draft"><b>Rovo · {draft.remediationType.replaceAll('_',' ')} {drafts.length>1?'+'+(drafts.length-1):''}</b>
 <button onClick={()=>{if(draftActions.length)choose('What-if',draftActions);else if(draft.remediationType==='SIMOPS_REPAIR'){void change({minute:480});expand('schedule')}else{choose('Live');setDraftInfo(true)}}}>Preview on Drawing</button>
 {!readOnly&&executable&&<button onClick={()=>toLive(draftActions,draft)}>Record Field Operation</button>}
 {!readOnly&&<button onClick={()=>setModal('dismiss')}>Dismiss</button>}</div>}
 <div className="ze-studio-workspace">
 <SchematicCanvas site={historical&&frame?frame:site} reveal={reveal} selected={time?undefined:bar?.blackoutLoadIds[0]??bar?.deviceId??node}
 ledger={historical&&frame?(ledger.events[frame.sequence-1]?.eventHash===frame.event.eventHash?ledger.status:'Unavailable'):ledger.status} replay={historical?frame?.sequence:undefined}
 onSelect={id=>{
  if(time)return;
  if(sandbox){if(s.topology.nodes.find(n=>n.id===id)?.device)changeQueue([...queue,...suggestion(site,id)]);setNode(id);return}
  if(lens==='Barriers')return;
  select(id);
 }} onMove={arrange&&lens==='Topology'&&!time?async(id,coord)=>{
  const r=await callResolver('saveNodeLayout',{siteId,nodeLayouts:{[id]:coord},expectedStamp:stamp,commandId:makeCommandId('layout')});
  if(r.ok)update(r.data);
 }:undefined}
 witness={sandbox?hazard:bar?.witnesses[0]} comparison={sandbox&&compare?alt:undefined} zones={zones} certificate={lens==='Live'&&!time&&cert?.snapshotRevision===s.revision?cert:undefined} hud={hud}/>
 <aside className="ze-evidence" ref={drawer} data-mobile={mobile}>
 <div className="handle"><button onClick={()=>sheet(mobile?0:1)}>{stats} · {lens}</button><button onClick={()=>sheet(mobile===2?1:2)}>{mobile===2?'Reduce':'Expand'}</button></div>
 {notice&&<button className="notice" onClick={()=>setNotice('')}>{notice} ×</button>}
 {historical?<>{frameError?<p>{frameError}</p>:frame?.sequence!==sequence?<h2>Loading #{sequence}…</h2>:frame&&<ReplayDetail frame={frame}/>}</>:schedule?<><small>Planned · read-only</small><h2>{clock(schedule.minute)} UTC</h2>
 {collision&&<><b className="hazard">{collision.issueKeyA} / {collision.issueKeyB}</b><p>{collision.reason}</p><p>{zones?.join(' · ')}</p></>}
 {site.simopsPlan.initialConflicts.map((c,i)=><button key={i} className="list-row" onClick={()=>setTime({minute:c.overlapStartMinute??schedule.minute,conflict:c})}>{c.kind.replaceAll('_',' ')} · {c.issueKeyA} / {c.issueKeyB}</button>)}
 <ScheduleReview key={stamp} site={site} review={plan=>inspectSchedule(plan,draft?.remediationType==='SIMOPS_REPAIR'?draft:undefined)}/></>:
 sandbox?<SimulationVerdictCard {...sim} {...{site,queue,compare}} setQueue={changeQueue} witness={hazard} onCompare={()=>setCompare(!compare)} onReview={actions=>toLive(actions)}/>:
 lens==='Barriers'?<ResilienceOverlayPanel key={stamp} site={site} impact={impact} select={setImpact}/>:
 lens==='Topology'?<><button aria-pressed={arrange} onClick={()=>setArrange(!arrange)}>{arrange?'Finish arranging':'Arrange layout'}</button><TopologyEditor site={site} onSiteUpdated={update}/></>:
 lens==='Permits'?<PermitsTab key={stamp} site={site} onSiteUpdated={update}/>:
 review&&review.stamp===stamp?<FieldReview site={site} user={b.currentUser} actions={review.actions} draft={review.draft} update={update} cancel={()=>setReview(undefined)}/>:
 repair&&repair.stamp===stamp?<><h2>Review schedule</h2>{repair.plan.after.map(a=><p key={a.permitId}>{a.issueKey} · {clock(a.startMinute)}–{clock(a.endMinute)}</p>)}<button disabled={busy} onClick={commit}>Record schedule</button><button onClick={()=>setRepair(undefined)}>Cancel</button></>:
 <>{draftInfo&&draft&&<p>{draft.rationale} · {draft.remediationType==='SAFE_RESTORATION'?'Draft incomplete · request a new plan':'Advisory only'}</p>}
 <InspectorDrawer site={site} user={b.currentUser} update={update} nodeId={node} permitId={permit} select={select} showProof={setCert} simulate={id=>choose('What-if',suggestion(site,id))}/></>}
 </aside></div></section>
 <TimeRail {...{site,ledger,time,change,expanded}} expand={v=>{expand(v);if(v==='schedule'&&!schedule)void change({minute:480})}}/>
 {modal&&<Dialog title={modal} close={()=>setModal(undefined)}>
 {modal==='mcp'?<McpConnect/>:modal==='preferences'?<><h2>Motion / Preferences</h2><label>Motion<select value={motion} onChange={e=>setMotion(e.target.value)}><option value="system">System</option><option value="reduced">Reduced</option></select></label>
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
