import {useMemo,useEffect,useLayoutEffect,useRef,useState,useId} from 'react';
import type { LayoutCoord, Witness, IsolationCertificate, SafeRestorationSequence, Topology } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import {equipmentHeading,facility,human,plural,units,utc} from '../utils/cryptoAndFormat';
import { ground,groundStatus,SymbolBody } from './scadaSymbols';
import { Icon } from './icons';
import {drawingLayout} from './layout';
import {routeDrawing,orderedRoute,rotation,pathData,busPoints,offsetRoute,proofRoutes,spaceRows,type Point,type Route} from './routing';
import {drawingLabels} from './drawingLabels';
import {useDecayClock} from './decay';

export type Drawing=Pick<SiteViewPayload,'snapshot'|'observedReachability'|'deviceLocks'> & Partial<SiteViewPayload>;
interface Props {
 site:Drawing; preview?:boolean; reveal?:boolean; selected?:string; ledger?:string; replay?:number;
 onSelect?:(id:string)=>void; onMove?:(id:string,layout:LayoutCoord)=>void;
 witness?:Pick<Witness,'nodeIds'> & Partial<Pick<Witness,'physicalEdgeIds'>>; comparison?:SafeRestorationSequence; certificate?:IsolationCertificate; zones?:string[]; hud?:React.ReactNode;
 hudTone?:'hazard'|'verified'|'elec'|'focus'; frozenAt?:string;
}
type Camera={x:number;y:number;z:number};
function fit(t:Topology,w:number,h:number,top:number,bottom:number):Camera{
 const boxes=[...t.zones.map(z=>z.bounds),...t.nodes.map(({layout:{x,y}})=>({x:x-26,y:y-26,width:52,height:52}))];
 if(!boxes.length)return {x:0,y:0,z:1};
 const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
 const width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
 const left=16;
 const aw=w-left-16,ah=h-top-bottom;
 const z=Math.max(.01,Math.min((aw-16)/width,(ah-16)/height));
 return {x:left+aw/2-z*(x+width/2),y:top+ah/2-z*(y+height/2),z};
}
const centers:Record<string,Point[]>={'hall-4':[[380,70],[380,170],[380,270],[510,70],[800,270],[800,400],[340,590],[420,590]],'process-200':[[170,370],[510,240],[870,460],[680,460],[600,460]],'microgrid-500':[[310,210],[310,250],[720,250],[720,340],[720,360],[720,390],[720,480]]};
function bridgeGaps(routes:Route[]) {
 const gaps:Point[]=[];
 for(const {points} of routes) points.slice(1).forEach(([x,y],i)=>{
  const [a,b]=points[i]; if(y!==b)return;
  for(const other of routes) other.points.slice(1).forEach(([u,v],j)=>{
   const [c,d]=other.points[j];
   if(c===u && Math.min(a,x)<u && u<Math.max(a,x) && Math.min(d,v)<y && y<Math.max(d,v))gaps.push([u,y]);
  });
 });
 return gaps;
}

export function SchematicCanvas({site,preview,reveal,selected,ledger,replay,onSelect,onMove,witness,comparison,certificate,zones,hud,hudTone,frozenAt}:Props){
 const {snapshot:s,observedReachability:obs,deviceLocks}=site;
 const now=useDecayClock(site,frozenAt);
 const base=useMemo(()=>drawingLayout(s.topology),[s.topology]);
 const [drag,setDrag]=useState<{id:string;coord:LayoutCoord}>();
 const layout=useMemo(()=>drag?{...base,nodes:base.nodes.map(n=>n.id===drag.id?{...n,layout:drag.coord}:n)}:base,[drag,base]);
 const {routes:paths,missing}=useMemo(()=>routeDrawing(layout),[layout]);
 const [size,setSize]=useState([900,600]);
 const [w,h]=size;
 const [camera,setCamera]=useState<Camera>();
 const smallPreview=preview&&(w<560||h<=300);
 const top=hud?(w<560?56:76):smallPreview?26:h<=450?28:56,bottom=smallPreview?10:w<560?76:64;
 const auto=fit(base,w,h,top,bottom);
 const stretch=centers[base.id]&&!onMove?Math.max(1,Math.min(.72,(h-top-bottom-16)/640)/auto.z):1;
 const {t,routes,taps:junctions}=useMemo(()=>spaceRows(layout,paths,stretch,onMove?1:auto.z,centers[layout.id]??[]),[layout,paths,stretch,onMove,auto.z]);
 const {x,y,z}=camera??auto;
 const stage=useRef<HTMLDivElement>(null);
 const svg=useRef<SVGSVGElement>(null);
 const [mono,setMono]=useState('monospace');
 const [focus,setFocus]=useState<string>();
 const prefix=useId().replace(/:/g,'');
 const pointer=useRef<{id?:string;px:number;py:number;start:Camera;moved:boolean}>(null);
 useLayoutEffect(()=>{
  const el=stage.current!;
  setMono(getComputedStyle(el).getPropertyValue('--mono')||'monospace');
  let frame=0;
  function measure(){ const {clientWidth:a,clientHeight:b}=el;if(a&&b)setSize(old=>old[0]===a&&old[1]===b?old:[a,b]); }
  measure();
  const observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure)});
  observer.observe(el);
  return ()=>{observer.disconnect();cancelAnimationFrame(frame)};
 },[]);
 useLayoutEffect(()=>{setCamera(undefined)},[s.siteId,s.topologyHash,w,h]);
 function zoom(factor:number,cx=w/2,cy=h/2) {
  setCamera(old=>{const c=old??auto;
   const next=Math.min(Math.max(3,auto.z),Math.max(Math.min(.25,auto.z),c.z*factor));
   return {x:cx-(cx-c.x)*next/c.z,y:cy-(cy-c.y)*next/c.z,z:next};
  });
 }
 useEffect(()=>{
  if(preview)return;
  const handler=(e:KeyboardEvent)=>{
   if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing||document.querySelector('dialog[open],[aria-modal="true"]')||(e.target as Element).closest('input,select,textarea,[contenteditable]'))return;
   if(e.key.toLowerCase()==='f')setCamera(auto);
   if(e.key==='+')zoom(1.15);
   if(e.key==='-')zoom(1/1.15);
  };
  window.addEventListener('keydown',handler);
  return ()=>window.removeEventListener('keydown',handler);
 });
 const witnessNodes=witness?.nodeIds;
 const witnessEdges=witness?.physicalEdgeIds;
 const witnessParts=useMemo(()=>witnessNodes?orderedRoute(routes,witnessNodes,witnessEdges):[],[routes,witnessNodes,witnessEdges]);
 const compNodes=comparison?.energizedPathNodeIds;
 const compEdges=comparison?.energizedEdgeIds;
 const compParts=useMemo(()=>compNodes?orderedRoute(routes,compNodes,compEdges).map(p=>offsetRoute(p,5/z)):[],[routes,compNodes,compEdges,z]);
 const restoredNodeId=compNodes?.at(-1);
 const selectedPath=useMemo(()=>[...(compNodes??[]),...(witnessNodes??[])],[compNodes,witnessNodes]);
 const lanes=useMemo(()=>proofRoutes(routes,certificate,z),[routes,certificate,z]);
 const [lane,selectLane]=useState<number>();
 useLayoutEffect(()=>selectLane(undefined),[certificate?.proofDigest]);
 const chosen=lane===undefined?undefined:certificate?.paths[lane];
 const cuts=chosen?.deviceIds.filter(id=>certificate?.cutDeviceIds.includes(id));
 const gaps=useMemo(()=>bridgeGaps(routes),[routes]);
 const grid=20*z*(z<.5?2:1);
 const live=new Set(obs.energizedEdgeIds);
 const taps=useMemo(()=>junctions.filter(([a,b])=>routes.some(r=>r.points.slice(1).some(([u,v],i)=>{
   const [c,d]=r.points[i];return a>=Math.min(c,u)&&a<=Math.max(c,u)&&b>=Math.min(d,v)&&b<=Math.max(d,v);
 }))),[junctions,routes]);
 const {labels,missing:unplaced,tags,hops,compHops,badges,zoneLabels}=useMemo(()=>drawingLabels({t,site,z,stretch,now,routes,taps,lanes,trace:witnessParts,compTrace:compParts,comparison:!!comparison,restoredNodeId,selected,path:selectedPath.length?selectedPath:undefined,certificate,mono}),
  [t,site,z,stretch,now,routes,taps,lanes,witnessParts,compParts,comparison,restoredNodeId,selected,selectedPath,certificate,mono]);
 useLayoutEffect(()=>{
  const root=svg.current!;
  if(root.closest('[data-motion=reduced]')||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const paths=[...root.querySelectorAll<SVGPathElement>(reveal?'.conduit[data-edge]:not(.idle,.unknown)':'.sweep')];
  const total=paths.reduce((sum,p)=>sum+p.getTotalLength(),0);
  if(!total)return;
  let delay=0;
  const animations=paths.map(path=>{
   const duration=950*path.getTotalLength()/total;
   const animation=path.animate({strokeDashoffset:reveal?[100,0]:[12,-100]},{duration,delay,fill:'both'});
   delay+=duration;
   return animation;
  });
  return ()=>animations.forEach(animation=>animation.cancel());
 },[witnessParts,compParts,comparison,reveal]);
 const world='translate('+x+' '+y+') scale('+z+')';
 const current=focus&&t.nodes.some(n=>n.id===focus)?focus:t.nodes[0]?.id;
 const compact=w<560;
 const block=`#${replay??site.eventCount}`;
 const verification=`Ledger ${block} · SHA-256 ${ledger}`;
 const revision=`${replay?'Replay #'+replay+' · ':''}Rev ${s.revision} · `;
 const digest=s.topologyHash.slice(0,replay?8:12);
 const title=!compact&&replay?facility(t).split(' — ')[0].replace('Process Unit','Unit'):facility(t);
 return <div className="ze-canvas-stage" ref={stage} data-preview={preview} data-reveal={reveal}>
 <svg ref={svg} className="ze-schematic-svg" role={preview?'img':'group'} aria-label={facility(t)+' one-line drawing'} viewBox={'0 0 '+w+' '+h}
 onWheel={e=>{if(!preview&&!e.ctrlKey){const r=e.currentTarget.getBoundingClientRect();zoom(e.deltaY>0?1/1.15:1.15,e.clientX-r.left,e.clientY-r.top)}}}
 onPointerDown={e=>{if(preview||e.button!==0)return;
   const hit=(e.target as Element).closest('[data-node]')?.getAttribute('data-node');
   const rect=e.currentTarget.getBoundingClientRect();
   const px=e.clientX-rect.left,py=e.clientY-rect.top;
   const nearby=hit&&t.nodes.map(n=>({id:n.id,d:Math.hypot(x+n.layout.x*z-px,y+n.layout.y*z-py)})).sort((a,b)=>a.d-b.d)[0];
   const id=nearby&&nearby.d<16?nearby.id:hit??undefined;
   pointer.current={id,px:e.clientX,py:e.clientY,start:{x,y,z},moved:false};e.currentTarget.setPointerCapture(e.pointerId);
 }}
 onPointerMove={e=>{const p=pointer.current;if(!p)return;
   const dx=e.clientX-p.px,dy=e.clientY-p.py;
   if(!p.moved && Math.hypot(dx,dy)<4)return;p.moved=true;
   const n=base.nodes.find(n=>n.id===p.id);
   if(n&&onMove)setDrag({id:n.id,coord:{x:Math.round((n.layout.x+dx/z)/10)*10,y:Math.round((n.layout.y+dy/z)/10)*10}});
   else setCamera({...p.start,x:p.start.x+dx,y:p.start.y+dy});
 }}
 onPointerUp={()=>{const p=pointer.current;if(!p)return;
  if(drag)onMove?.(drag.id,drag.coord);
  else if(!p.moved&&p.id){setFocus(p.id);onSelect?.(p.id)}
  pointer.current=null;setDrag(undefined);
 }}
 onLostPointerCapture={()=>{pointer.current=null;setDrag(undefined)}}>
 <defs>
 <pattern id={prefix+'grid'} patternUnits="userSpaceOnUse" width={grid*5} height={grid*5} x={x-5} y={y-5}>
 {Array.from({length:25},(_,i)=><circle key={i} cx={5+i%5*grid} cy={5+Math.floor(i/5)*grid} r=".8" fill="var(--ze-rule)" opacity=".14"/>)}
 <path d="M1 5H9M5 1V9" stroke="var(--ze-rule)" opacity=".28"/></pattern>
 <pattern id={prefix+'hatch'} patternUnits="userSpaceOnUse" width={12/z} height={12/z}><path d={'M0 '+12/z+'L'+12/z+' 0'} stroke="var(--ze-hazard)" strokeWidth={1/z}/></pattern>
 <clipPath id={prefix+'clip'}><rect x="16" y="16" width={w-32} height={Math.max(0,h-16-bottom)}/></clipPath>
 </defs>
 <rect x="16" y="16" width={w-32} height={h-32} fill={'url(#'+prefix+'grid)'} stroke="var(--ze-rule)"/>
 <g clipPath={'url(#'+prefix+'clip)'}>
 <g transform={world} className="world">
 {t.zones.map(zone=>{const {x,y,width:a,height:b}=zone.bounds;
  const active=zones?.includes(zone.id);
  const zl=zoneLabels.get(zone.id);
  return <g key={zone.id} transform={'translate('+x+' '+y+')'} data-zone={zone.id} data-collision={active||undefined}>
  <rect width={a} height={b} className="perimeter" fill={active?'url(#'+prefix+'hatch)':'none'}/>
  <path className="ticks" d={'M0 12V0H12 M'+(a-12)+' 0H'+a+'V12 M0 '+(b-12)+'V'+b+'H12 M'+(a-12)+' '+b+'H'+a+'V'+(b-12)}/>
  <text x={zl?zl.localX:7/z} y={-7/z} fontSize={11/z} className={'zone-label'+(zl?.anchor==='end'?' zone-label-end':'')}>{zl?zl.text:zone.id}</text></g>;
 })}
 {routes.map(({edge,points})=>{
  const unknown=[edge.from,edge.to].some(p=>obs.unknownDeviceIds.includes(p.nodeId)||s.observations[p.nodeId]?.position==='UNKNOWN');
  const energized=!unknown&&live.has(edge.id);
  const carrierClass=edge.carrier.startsWith('ELECTRICAL')?'elec':'fluid';
  return <g key={edge.id}>
   <path data-edge={edge.id} className={'conduit '+(unknown?'unknown':energized?carrierClass:'idle')} d={pathData(points)} pathLength={reveal&&energized?100:undefined}/>
   {energized&&!replay&&!frozenAt&&<path className={'carrier-flow '+carrierClass} d={pathData(points)}/>}
  </g>;
 })}
 {gaps.map(([a,b],i)=><g key={i}><circle cx={a} cy={b} r={4/z} fill="var(--ze-sheet)"/>
 {routes.filter(r=>r.points.slice(1).some(([u,v],j)=>r.points[j][1]===v&&v===b&&(u-a)*(r.points[j][0]-a)<0)).map(r=><path key={r.edge.id} d={'M'+(a-5/z)+' '+b+'h'+10/z} className={'conduit '+(live.has(r.edge.id)?r.edge.carrier.startsWith('ELECTRICAL')?'elec':'fluid':'idle')}/>)}</g>)}
 {taps.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={3/z} className="tap"/>)}
 {lanes.map((segments,i)=>{
  const tag=tags[i];
  const path=certificate!.paths[i];
  const cut=path.deviceIds.filter(id=>certificate!.cutDeviceIds.includes(id));
  const toggle=()=>selectLane(lane===i?undefined:i);
  return <g key={i} className="proof-lane" role="button" tabIndex={0} aria-pressed={lane===i}
    aria-label={`P${i+1} · ${path.portKeys.join(' → ')} · Cut ${cut.join(', ')}`}
    onPointerDown={e=>e.stopPropagation()} onClick={toggle}
    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggle()}}}>
  {segments.map((points,k)=><path key={k} d={pathData(points)}/>)}
  {tag&&<g transform={`translate(${tag.anchor.x} ${tag.anchor.y}) scale(${1/z})`}>
   {tag.leader&&<line className="leader" x2={tag.leader[0]} y2={tag.leader[1]}/>}
   <rect className="label-plate proof-plate" x={tag.x-tag.w} y={tag.y-7.5} width={tag.w*2} height="15" rx="2.5"/>
   <text x={tag.x} y={tag.y+4} fontSize="11">{tag.tag}</text></g>}</g>;
 })}
 {witnessParts.map((points,i)=>{const p=hops[i];if(!p)return null;
  const ghost=!!comparison;
  return <g className={ghost?(p.location?'witness witness-ghost':'witness-ghost'):'witness'} data-from={witnessNodes?.[i]} data-to={witnessNodes?.[i+1]} key={'w-'+(witnessNodes?.join('/')??'')+i}>
  <path className="trace" d={pathData(points)}/>{!ghost&&<path className="sweep" d={pathData(points)} pathLength="100"/>}
  <g transform={'translate('+p.x+' '+p.y+') scale('+1/z+')'}>
  <path transform={'rotate('+p.angle+')'} d="M-6 -5L6 0L-6 5Z" className="arrow"/>
  {p.location&&<><line className="leader" x2={p.location.leader?.[0]} y2={p.location.leader?.[1]}/>
  <g transform={`translate(${p.location.x} ${p.location.y})`}><circle r="9"/><text y="4" fontSize="11">{i+1}</text></g></>}</g></g>;})}
 {compParts.map((points,i)=>{const p=compHops[i];if(!p)return null;
  return <g className="comparison" data-from={compNodes?.[i]} data-to={compNodes?.[i+1]} key={'c-'+(compNodes?.join('/')??'')+i}>
  <path className="trace" d={pathData(points)}/><path className="sweep" d={pathData(points)} pathLength="100"/>
  <g transform={'translate('+p.x+' '+p.y+') scale('+1/z+')'}>
  <path transform={'rotate('+p.angle+')'} d="M-6 -5L6 0L-6 5Z" className="arrow"/></g></g>;})}
 {t.nodes.map(n=>{
  const {x,y}=n.layout,o=s.observations[n.id], count=deviceLocks[n.id]?.lockCount??0;
  const held=Object.values(s.equipmentLocks).some(l=>!l.removedAt&&l.deviceId===n.id);
  const angle=rotation(t,n);
  const active=selected===n.id;
  const label=labels.get(n.id);
  const badge=badges.get(n.id);
  const onCompPath=compNodes?.includes(n.id);
  const onWitnessPath=witnessNodes?.includes(n.id);
  const traceKind=onCompPath?'comparison':onWitnessPath?'witness':undefined;
  const name=equipmentHeading(n)+' · '+(ground(n)?groundStatus(o?.position):human(o?.position??n.kind))+' · '+plural(count,'personal lock');
  const side=26*z+5;
  const bar=pathData(busPoints(n,stretch).map(([a,b])=>[a-x,b-y]));
  const charged=obs.energizedNodeIds.includes(n.id);
  const meter=t.meters.find(m=>m.nodeId===n.id);
  const evidence=meter&&s.meters[meter.id]?.at(-1);
  const dc=ground(n)||n.ports.some(p=>p.carrier==='ELECTRICAL_DC')||n.kind==='METER_POINT'&&n.ports[0]?.carrier.startsWith('ELECTRICAL');
  const isRestored=!!comparison&&restoredNodeId===n.id&&n.kind==='RACK_LOAD';
  const isBlackout=!isRestored&&n.kind==='RACK_LOAD'&&obs.energizedPorts.filter(p=>p.nodeId===n.id).length===0;
  const isTrapped=t.residuals.some(r=>r.reservoir.nodeId===n.id&&obs.unresolvedResidualIds.includes(r.id));
  const crisis=isRestored?'restored':isBlackout?'blackout':isTrapped?'trapped':undefined;
  return <g key={n.id} data-node={n.id} data-kind={n.kind} data-crisis={crisis} data-proof={cuts?.includes(n.id)?'cut':chosen?.nodeIds.includes(n.id)?'path':undefined} data-trace={traceKind} transform={'translate('+x+' '+y+')'} className="equipment" role={preview?undefined:'button'} aria-label={name} tabIndex={preview?undefined:current===n.id?0:-1}
    onKeyDown={e=>{
     if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect?.(n.id);return}
     const direction:Record<string,Point>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
     const d=direction[e.key];if(!d)return;e.preventDefault();
     const next=t.nodes.map(m=>({m,dx:m.layout.x-x,dy:m.layout.y-y})).filter(a=>a.dx*d[0]+a.dy*d[1]>0).sort((a,b)=>Math.hypot(a.dx,a.dy)-Math.hypot(b.dx,b.dy))[0];
     if(next){setFocus(next.m.id);svg.current?.querySelectorAll<SVGGElement>('[data-node]')[t.nodes.indexOf(next.m)]?.focus()}
    }}>
  <title>{name}{evidence?' · '+units(evidence.reading+' '+evidence.unit)+' · '+utc(evidence.measuredAt):''}</title>
  <rect x={-Math.max(23,16/z)} y={-Math.max(23,16/z)} width={Math.max(46,32/z)} height={Math.max(46,32/z)} fill="transparent"/>
  {n.kind==='BUS'?<><path className={'bus '+(charged?'elec':'')} d={bar} strokeWidth={z<.9?4.5:5}/>{!charged&&<path className="bus-break" d={bar}/>}</>:
    <g className="hardware" transform={'rotate('+angle+')'}><SymbolBody kind={n.kind} position={o?.position} dc={dc} zoom={z}/></g>}
  <g transform={'scale('+1/z+')'}>
  <path className={'brackets'+(active?' selected':'')} d={[-1,1].flatMap(a=>[-1,1].map(b=>'M'+(a*(side-7))+' '+b*side+'h'+a*7+'v'+(-b*7))).join(' ')}/>
  {badge?.leader&&<line className="leader" x2={badge.leader[0]} y2={badge.leader[1]}/>}
  {badge&&<g className="padlock" transform={`translate(${badge.x-13} ${badge.y-8})`}><Icon name="lock"/><text x="20" y="12" fontSize="11">{count}</text></g>}
  {certificate?.cutDeviceIds.includes(n.id)&&<path className="cut-bar" transform={`rotate(${angle}) translate(${-14*z} 0)`} d="M-4 -9H4V-6H1V9H-1V-6H-4Z" fill={held?'var(--ze-lock)':'var(--ze-sheet)'}/>}
  {label?.leader&&<line className="leader" x2={label.leader[0]} y2={label.leader[1]}/>}
  {label&&<g className="nameplate" transform={'translate('+label.x+' '+label.y+')'}>
   <rect className={'label-plate'+(label.tone?' '+label.tone:'')} x={-(label.w+2.5)} y={-(label.h+1.5)} width={(label.w+2.5)*2} height={(label.h+1.5)*2} rx="2.5"/>
   {label.lines.map((line,j)=>{
    const row=label.idBelow?(j||label.lines.length)-1:j;
    const kind=label.kinds[j];
    const lineClass=kind==='id'?'tag-id':kind==='crisis'?'rating crisis-text':kind==='trapped'?'rating trapped-text':kind==='restored'?'rating restored-text':kind==='role'?'rating role-text':'rating';
    return <text className={lineClass} key={j} y={4+14*row-(label.lines.length-1)*7} fontSize={j||z<.9?11:12}>{line}</text>;
   })}
  </g>}
  </g></g>
 })}
 </g></g>
 {Array.from({length:6},(_,i)=><g className="ruler" key={i}>{[12,h-4].map(a=><text key={a} x={16+(i+.5)*(w-32)/6} y={a}>{'ABCDEF'[i]}</text>)}{[8,w-8].map(a=><text key={a} x={a} y={20+(i+.5)*(h-32)/6}>{i+1}</text>)}</g>)}
 </svg>
 {chosen&&lane!==undefined&&<div className="lane-detail" role="status" tabIndex={0}>
  <b>P{lane+1} · Cut {cuts?.join(', ')}</b> · {chosen.portKeys.join(' → ')}
 </div>}
 {hud&&<div className={'hud '+(hudTone??'')}>{hud}</div>}
 {(missing.length>0 || ((witnessNodes&&witnessNodes.length>1&&!witnessParts.length)||(compNodes&&compNodes.length>1&&!compParts.length)))?<div className="drawing-warning">Route unavailable {missing.join(', ')}</div>:
  !!unplaced.length&&<div className="drawing-warning">Zoom in to read {unplaced.join(', ')}</div>}
 {!preview&&<div className="tools">{(['fit','zoomOut','zoomIn'] as const).map((name,i)=><button key={name} aria-label={['Fit','Zoom out','Zoom in'][i]} title={['Fit (F)','Zoom out','Zoom in'][i]} onClick={()=>i?zoom(i===2?1.15:1/1.15):setCamera(auto)}><Icon name={name}/></button>)}</div>}
 {!smallPreview&&<div className="title-block">
 <b title={facility(t)}>{title}</b>
 <span>{preview?'Preview':revision+digest}</span>
 {preview?<span>Example data · Not recorded</span>:<span title={verification}>{compact?`${block} SHA-256 ${ledger==='Verified in browser'?'Verified locally':ledger}`:verification}</span>}
 <span>{compact?'Decision support · No actuation':'Decision support · No remote actuation'}</span>
 </div>}
 </div>;
}
