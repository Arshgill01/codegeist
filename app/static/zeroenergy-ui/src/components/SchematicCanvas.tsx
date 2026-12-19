import {useMemo,useEffect,useLayoutEffect,useRef,useState,useId} from 'react';
import type { LayoutCoord, Witness, IsolationCertificate, SafeRestorationSequence, TopologyNode, Topology } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { equipmentHeading,facility } from '../utils/cryptoAndFormat';
import { SymbolBody,ground } from './scadaSymbols';
import { Icon } from './icons';
import {drawingLayout} from './layout';
import {routeDrawing, orderedRoute, rotation, longest, pathData, type Point, type Route} from './routing';

export type Drawing=Pick<SiteViewPayload,'snapshot'|'observedReachability'|'deviceLocks'> & Partial<SiteViewPayload>;
interface Props {
 site:Drawing; preview?:boolean; reveal?:boolean; selected?:string; ledger?:string; replay?:number;
 onSelect?:(id:string)=>void; onMove?:(id:string,layout:LayoutCoord)=>void;
 witness?:Witness; comparison?:SafeRestorationSequence; certificate?:IsolationCertificate; zones?:string[]; hud?:React.ReactNode;
}
type Camera={x:number;y:number;z:number};
function fit(t:Topology,w:number,h:number):Camera{
 const boxes=[...t.zones.map(z=>z.bounds),...t.nodes.map(({layout:{x,y}})=>({x:x-26,y:y-26,width:52,height:52}))];
 if(!boxes.length)return {x:0,y:0,z:1};
 const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
 const width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
 const left=w<380?52:16,bottom=w<560?76:64;
 const aw=w-left-16,ah=h-60-bottom;
 const z=Math.max(.01,Math.min((aw-16)/width,(ah-16)/height));
 return {x:left+aw/2-z*(x+width/2),y:60+ah/2-z*(y+height/2),z};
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
function bus(n:TopologyNode){
 if(n.id==='BA')return 'M0 -100V100';
 if(n.id==='BUS-480')return 'M0 -50V90';
 if(n.id==='MV-LINE')return 'M0 -40V40';
 return 'M-40 0H40';
}
function labels(t:Topology,site:Drawing,z:number){
 const busy=t.nodes.map(n=>({x:n.layout.x*z,y:n.layout.y*z,w:Math.max(26*z,9),h:Math.max(22*z,8)}));
 for(const n of t.nodes){
  if(site.deviceLocks[n.id]?.lockCount||Object.values(site.snapshot.equipmentLocks).some(l=>l.deviceId===n.id&&!l.removedAt)){
   busy.push({x:n.layout.x*z+14,y:n.layout.y*z-Math.max(14,18*z)-7,w:13,h:8});
  }
 }
 const result=new Map<string,{x:number;y:number;lines:string[]}>();
 for(const n of t.nodes){
  const x=n.layout.x*z,y=n.layout.y*z;
  const obs=site.snapshot.observations[n.id];
  const count=site.observedReachability.energizedPorts.filter(p=>p.nodeId===n.id).length;
  const reading=site.snapshot.meters[n.id]?.at(-1);
  const residual=site.snapshot.topology.residuals.find(r=>r.reservoir.nodeId===n.id);
  const status=n.kind==='RACK_LOAD'?(count===0?'0N · Blackout':count===1?'N · Degraded':count+'N'):
   obs?.position==='FAILED_OPEN'?'Failed open':ground(n)?obs?.position.includes('OPEN')?'Ground engaged':obs?.position.includes('CLOSED')?'Ground disengaged':'Unknown':
   n.id==='PLC-ESTOP'?'Control only':residual&&site.observedReachability.unresolvedResidualIds.includes(residual.id)?residual.nominalReading+' '+residual.unit+' nominal':
   z>=.9?reading?reading.reading+' '+reading.unit:n.ratedLabel:undefined;
  const lines=status && (z>.52 || n.kind==='RACK_LOAD' || n.id==='BY')?[n.id,status]:[n.id];
  const w=Math.max(...lines.map(l=>l.length))*3.55+2,h=lines.length*7;
  const gap=23*z+h+4;
  const candidates:Point[]=[[0,gap],[0,-gap],[23*z+w+5,0],[-23*z-w-5,0]];
  if(n.kind==='BUS' && n.id!=='BB')candidates.unshift([-w-8,-16]);
  if(n.kind==='RACK_LOAD' || Math.abs(rotation(t,n))===90)candidates.unshift([w+24*z+4,0],[-w-24*z-4,0]);
  if(['P-201','A4','P1','ME','CAP-DC','H','S','U','AS','AH'].includes(n.id)&&z>.55)candidates.unshift([-w-25*z-3,0],[w+25*z+3,0]);
  if(n.id==='R4'&&z>.56)candidates.unshift([0,gap+3]);
  if(n.id==='GND-DC')candidates.unshift([w+22*z+6,0]);
  for(let i=1;i<8;i++)for(const dx of [0,18,-18,35,-35]) for(const sign of [1,-1])candidates.push([dx,sign*(gap+i*14)]);
  const [dx,dy]=candidates.find(([dx,dy])=>x+dx-w>=-6 && x+dx+w<=Math.max(...t.zones.map(a=>a.bounds.x+a.bounds.width),...t.nodes.map(a=>a.layout.x+30))*z+6 &&
    !busy.some(b=>Math.abs(x+dx-b.x)<w+b.w && Math.abs(y+dy-b.y)<h+b.h))??candidates[0];
  busy.push({x:x+dx,y:y+dy,w,h});
  result.set(n.id,{x:dx,y:dy,lines});
 }
 return result;
}

export function SchematicCanvas({site,preview,reveal,selected,ledger,replay,onSelect,onMove,witness,comparison,certificate,zones,hud}:Props){
 const {snapshot:s,observedReachability:obs,deviceLocks}=site;
 const base=useMemo(()=>drawingLayout(s.topology),[s.topology]);
 const [drag,setDrag]=useState<{id:string;coord:LayoutCoord}>();
 const t=useMemo(()=>drag?{...base,nodes:base.nodes.map(n=>n.id===drag.id?{...n,layout:drag.coord}:n)}:base,[drag,base]);
 const {routes,missing}=useMemo(()=>routeDrawing(t),[t]);
 const [size,setSize]=useState([900,600]);
 const [w,h]=size;
 const [camera,setCamera]=useState<Camera>();
 const auto=fit(t,w,h);
 const {x,y,z}=camera??auto;
 const stage=useRef<HTMLDivElement>(null);
 const svg=useRef<SVGSVGElement>(null);
 const [key,setKey]=useState(false);
 const [focus,setFocus]=useState<string>();
 const prefix=useId().replace(/:/g,'');
 const pointer=useRef<{id?:string;px:number;py:number;start:Camera;moved:boolean}>(null);
 useLayoutEffect(()=>{
  const el=stage.current!;
  let frame=0;
  function measure(){ const {clientWidth:a,clientHeight:b}=el;if(a&&b)setSize(old=>old[0]===a&&old[1]===b?old:[a,b]); }
  measure();
  const observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(measure)});
  observer.observe(el);
  return ()=>{observer.disconnect();cancelAnimationFrame(frame)};
 },[]);
 useLayoutEffect(()=>{setCamera(auto)},[s.siteId,s.topologyHash,w,h]);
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
 const idLabels=useMemo(()=>labels(t,site,z),[t,site,z]);
 const selectedPath=comparison?.energizedPathNodeIds??witness?.nodeIds;
 const parts=selectedPath?orderedRoute(routes,selectedPath,comparison?.energizedEdgeIds??witness?.physicalEdgeIds):[];
 const gaps=useMemo(()=>bridgeGaps(routes),[routes]);
 const grid=20*z*(z<.5?2:1);
 const bottom=w<560?76:64;
 const live=new Set(obs.energizedEdgeIds);
 const taps=(centers[t.id]??[]).filter(([a,b])=>routes.filter(r=>r.points.slice(1).some(([u,v],i)=>{
   const [c,d]=r.points[i];return a>=Math.min(c,u)&&a<=Math.max(c,u)&&b>=Math.min(d,v)&&b<=Math.max(d,v);
 })).length>0);
 const world='translate('+x+' '+y+') scale('+z+')';
 const current=focus&&t.nodes.some(n=>n.id===focus)?focus:t.nodes[0]?.id;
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
 {Array.from({length:25},(_,i)=><circle key={i} cx={5+i%5*grid} cy={5+Math.floor(i/5)*grid} r=".8" fill="var(--ze-rule)" opacity=".22"/>)}
 <path d="M1 5H9M5 1V9" stroke="var(--ze-rule)" opacity=".38"/></pattern>
 <pattern id={prefix+'hatch'} patternUnits="userSpaceOnUse" width={12/z} height={12/z}><path d={'M0 '+12/z+'L'+12/z+' 0'} stroke="var(--ze-hazard)" strokeWidth={1/z}/></pattern>
 <clipPath id={prefix+'clip'}><rect x="16" y="16" width={w-32} height={Math.max(0,h-16-bottom)}/></clipPath>
 </defs>
 <rect x="16" y="16" width={w-32} height={h-32} fill={'url(#'+prefix+'grid)'} stroke="var(--ze-rule)"/>
 <g clipPath={'url(#'+prefix+'clip)'}>
 <g transform={world} className="world">
 {t.zones.map(zone=>{const {x,y,width:a,height:b}=zone.bounds;
  const active=zones?.includes(zone.id);
  return <g key={zone.id} transform={'translate('+x+' '+y+')'} data-zone={zone.id} data-collision={active||undefined}>
  <rect width={a} height={b} className="perimeter" fill={active?'url(#'+prefix+'hatch)':'none'}/>
  <path className="ticks" d={'M0 12V0H12 M'+(a-12)+' 0H'+a+'V12 M0 '+(b-12)+'V'+b+'H12 M'+(a-12)+' '+b+'H'+a+'V'+(b-12)}/>
  <text x={7/z} y={-7/z} fontSize={11/z} className="zone-label">{a*z>(zone.id.length+zone.label.length+5)*7?zone.id+'  /  '+zone.label:zone.id}</text></g>;
 })}
 {routes.map(({edge,points})=><path key={edge.id} data-edge={edge.id} className={'conduit '+(live.has(edge.id)?edge.carrier.startsWith('ELECTRICAL')?'elec':'fluid':'idle')} d={pathData(points)} pathLength={live.has(edge.id)?100:undefined}/>)}
 {gaps.map(([a,b],i)=><g key={i}><circle cx={a} cy={b} r={4/z} fill="var(--ze-sheet)"/>
 {routes.filter(r=>r.points.slice(1).some(([u,v],j)=>r.points[j][1]===v&&v===b&&(u-a)*(r.points[j][0]-a)<0)).map(r=><path key={r.edge.id} d={'M'+(a-5/z)+' '+b+'h'+10/z} className={'conduit '+(live.has(r.edge.id)?r.edge.carrier.startsWith('ELECTRICAL')?'elec':'fluid':'idle')}/>)}</g>)}
 {taps.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={3/z} className="tap"/>)}
 {certificate?.paths.map((lane,i)=>{
  const pairs=lane.portKeys.slice(1).flatMap((v,j)=>{const a=lane.portKeys[j];if(a.split('.')[0]===v.split('.')[0])return [];
   const e=t.edges.find(e=>[e.from,e.to].map(p=>p.nodeId+'.'+p.portId).sort().join('|')===[a,v].sort().join('|'));return e?[e.id]:[]});
  const segments=orderedRoute(routes,lane.nodeIds,pairs);
  const offset=(i-(certificate.paths.length-1)/2)*6/z;
  return <g key={i} className="proof-lane" transform={'translate('+offset+' '+offset+')'}>
  {segments.map((points,k)=><path key={k} d={pathData(points)}/>)}{segments[0]&&<text x={longest(segments[0]).x} y={longest(segments[0]).y-5/z} fontSize={11/z}>P{i+1}</text>}</g>;
 })}
 {parts.map((points,i)=>{const p=longest(points);return <g className={comparison?'comparison':'witness'} key={(selectedPath?.join('/')??'')+i}>
 <path className="trace" d={pathData(points)}/>{!comparison&&<path className="sweep" d={pathData(points)} pathLength="100"/>}
 <g transform={'translate('+p.x+' '+p.y+') scale('+1/z+')'}>
 <path transform={'rotate('+p.angle+')'} d={comparison?'M-3 -5V5M3 -5V5':'M-6 -5L6 0L-6 5Z'} className="arrow"/>
 {!comparison && <g transform={Math.abs(p.angle)===90?'translate(14 0)':'translate(0 -14)'}><circle r="8"/><text y="4" fontSize="11">{i+1}</text></g>}</g></g>})}
 {t.nodes.map(n=>{
  const {x,y}=n.layout,o=s.observations[n.id], count=deviceLocks[n.id]?.lockCount??0;
  const held=Object.values(s.equipmentLocks).some(l=>!l.removedAt&&l.deviceId===n.id);
  const angle=rotation(t,n);
  const active=selected===n.id;
  const label=idLabels.get(n.id)!;
  const name=equipmentHeading(n)+' · '+(o?.position??n.kind)+' · '+count+' personal locks';
  const side=26*z+5;
  const bar=bus(n);
  const charged=obs.energizedNodeIds.includes(n.id);
  const meter=s.topology.meters.find(m=>m.nodeId===n.id);
  const evidence=meter&&s.meters[meter.id]?.at(-1);
  const dc=n.ports.some(p=>p.carrier==='ELECTRICAL_DC')||n.kind==='METER_POINT'&&n.ports[0]?.carrier.startsWith('ELECTRICAL');
  return <g key={n.id} data-node={n.id} data-kind={n.kind} transform={'translate('+x+' '+y+')'} className="equipment" role={preview?undefined:'button'} aria-label={name} tabIndex={preview?undefined:current===n.id?0:-1}
    onKeyDown={e=>{
     if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect?.(n.id);return}
     const direction:Record<string,Point>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
     const d=direction[e.key];if(!d)return;e.preventDefault();
     const next=t.nodes.map(m=>({m,dx:m.layout.x-x,dy:m.layout.y-y})).filter(a=>a.dx*d[0]+a.dy*d[1]>0).sort((a,b)=>Math.hypot(a.dx,a.dy)-Math.hypot(b.dx,b.dy))[0];
     if(next){setFocus(next.m.id);svg.current?.querySelectorAll<SVGGElement>('[data-node]')[t.nodes.indexOf(next.m)]?.focus()}
    }}>
  <title>{name}{evidence?' · '+evidence.reading+' '+evidence.unit+' · '+evidence.measuredAt:''}</title>
  <rect x={-Math.max(23,16/z)} y={-Math.max(23,16/z)} width={Math.max(46,32/z)} height={Math.max(46,32/z)} fill="transparent"/>
  {n.kind==='BUS'?<><path className={'bus '+(charged?'elec':'')} d={bar} strokeWidth={z<.9?4.5:5}/>{!charged&&<path className="bus-break" d={bar}/>}</>:
    <g className="hardware" transform={'rotate('+angle+')'}><SymbolBody kind={n.kind} position={o?.position} dc={dc} zoom={z}/></g>}
  <g transform={'scale('+1/z+')'}>
  <path className={'brackets'+(active?' selected':'')} d={[-1,1].flatMap(a=>[-1,1].map(b=>'M'+(a*(side-7))+' '+b*side+'h'+a*7+'v'+(-b*7))).join(' ')}/>
  {(count>0||held)&&<g className="padlock" transform={'translate('+(angle===90||angle===-90?5:2)+' '+(-Math.max(14,18*z)-15)+')'}><rect width="25" height="16" fill="var(--ze-sheet)"/><Icon name="lock"/><text x="20" y="12" fontSize="11">{count}</text></g>}
  {certificate?.cutDeviceIds.includes(n.id)&&<path className="cut-bar" transform={'rotate('+angle+')'} d="M-4 -9H4V-6H1V9H-1V-6H-4Z" fill={held?'var(--ze-lock)':'var(--ze-sheet)'}/>}
  {active&&z>=1.25&&<text className="procedure" fontSize="11" y={-side-13}>{n.ports.map(p=>p.id).join(' / ')} {n.device?.procedureId}</text>}
  <g className="nameplate"  transform={'translate('+label.x+' '+label.y+')'}>
   {label.lines.map((line,j)=><text className={j?'rating':'tag-id'} key={j} y={4+14*j-(label.lines.length-1)*7} fontSize={j||z<.9?11:12}>{line}</text>)}
  </g>
  </g></g>
 })}
 </g></g>
 {Array.from({length:6},(_,i)=><g className="ruler" key={i}>{[12,h-4].map(a=><text key={a} x={16+(i+.5)*(w-32)/6} y={a}>{'ABCDEF'[i]}</text>)}{[8,w-8].map(a=><text key={a} x={a} y={20+(i+.5)*(h-32)/6}>{i+1}</text>)}</g>)}
 </svg>
 {hud&&<div className="hud">{hud}</div>}
 {(missing.length>0 || (selectedPath&&selectedPath.length>1&&!parts.length))&&<div className="drawing-warning">Route unavailable {missing.join(', ')}</div>}
 {!preview&&<div className="tools">{(['fit','zoomOut','zoomIn'] as const).map((name,i)=><button key={name} aria-label={['Fit','Zoom out','Zoom in'][i]} title={['Fit (F)','Zoom out','Zoom in'][i]} onClick={()=>i?zoom(i===2?1.15:1/1.15):setCamera(auto)}><Icon name={name}/></button>)}<button aria-expanded={key} aria-label="Line key" onClick={()=>setKey(!key)}>?</button></div>}
 {key&&<div className="line-key"><b>Drawing key</b><span className="elec">━ Electrical</span><span className="fluid">━ Pressurized</span><span>┄ Inactive</span><span className="hazard">➝ Hazard witness</span><span className="focus">┄┆ Comparison</span><span className="lock">⟂ Proof cut</span></div>}
 <div className="title-block">
 <b>{facility(t)}</b><span>{preview?'Preview · example data':(replay?'Replay #'+replay:'Rev '+s.revision)+' · Topology '+s.topologyHash.slice(0,12)}</span>
 {!preview&&<span>Ledger #{site.eventCount} · SHA-256 {ledger}</span>}
 <span>Decision support · No remote actuation</span>
 </div>
 </div>;
}
