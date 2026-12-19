import type {IsolationCertificate,Topology,TopologyNode} from '../../../../src/domain/zeroenergy/types';
import {feedStatus,units} from '../utils/cryptoAndFormat';
import {computeZoneLabelPlacements,equipmentRole,type ZoneLabelPlacement} from '../utils/plainLabels';
import {decayAt} from './decay';
import {busPoints,longest,rotation,type Point,type Route} from './routing';
import {ground,groundStatus} from './scadaSymbols';
import type {Drawing} from './SchematicCanvas';

// Coordinates here are CSS pixels relative to the drawing origin. Text and
// badges stay the same size even as the world zoom changes.
type Box={x:number;y:number;w:number;h:number};
type Placement={x:number;y:number;leader?:Point};
export type LabelTone='crisis'|'trapped'|'restored';
export type LineKind='id'|'role'|'rating'|'crisis'|'trapped'|'restored';
export type Label=Placement&{lines:string[];kinds:LineKind[];w:number;h:number;tone?:LabelTone;idBelow?:boolean};
type Scene={
 t:Topology;site:Drawing;z:number;stretch:number;now:number;routes:Route[];taps:Point[];
 lanes:Point[][][];trace:Point[][];compTrace?:Point[][];comparison:boolean;restoredNodeId?:string;selected?:string;path?:string[];certificate?:IsolationCertificate;
 mono:string;
};

interface StatusInfo{
 text:string;
 compact?:string;
 tone?:LabelTone;
 mandatory?:boolean;
}

function textMeasure(family:string){
 const context=typeof document==='undefined'?null:document.createElement('canvas').getContext('2d');
 return (line:string,size:number,weight=650)=>{
  if(!context)return line.length*size*.64;
  context.font=`${weight} ${size}px ${family}`;
  const metrics=context.measureText(line);
  return Math.ceil(Math.max(metrics.width,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight)+line.length*size*.015);
 };
}

function obstacle(n:TopologyNode,z:number,angle:number):Box{
 const x=n.layout.x*z,y=n.layout.y*z;
 const dimensions:Partial<Record<TopologyNode['kind'],Point>>={
  PDU:[16,12],RACK_LOAD:[15,21],EQUIPMENT:[14,12],METER_POINT:[15,15],PUMP:[18,20],
  ACCUMULATOR:[14,21],TRANSFORMER:[20,15],UPS:[18,16],CHILLER:[18,16],TIE_BREAKER:[24,19],
 };
 const [a,b]=dimensions[n.kind]??(ground(n)?[12,24]:n.device?[24,16]:[18,18]);
 return {x,y,w:(angle%180?b:a)*z+1,h:(angle%180?a:b)*z+1};
}

function statusFor(n:TopologyNode,{site,z,now,comparison,restoredNodeId}:Scene):StatusInfo|undefined{
 const {snapshot:s,observedReachability:obs}=site;
 const position=s.observations[n.id]?.position;
 if(n.kind==='RACK_LOAD'){
  const liveCount=obs.energizedPorts.filter(p=>p.nodeId===n.id).length;
  const totalCount=Math.max(1,n.ports.length);
  if(comparison&&restoredNodeId===n.id){
   const restoredCount=Math.min(totalCount,Math.max(1,liveCount+1));
   return {
    text:`RESTORED · ${restoredCount}/${totalCount} FEEDS`,
    compact:`RESTORED · ${restoredCount}/${totalCount}`,
    tone:'restored',
    mandatory:true,
   };
  }
  if(liveCount===0){
   return {
    text:`BLACKOUT · 0/${totalCount} FEEDS`,
    compact:`BLACKOUT · 0/${totalCount}`,
    tone:'crisis',
    mandatory:true,
   };
  }
  return {text:feedStatus(liveCount),mandatory:true};
 }
 if(position==='FAILED_OPEN')return {text:'Failed open',mandatory:true};
 if(ground(n))return {text:groundStatus(position),mandatory:true};
 if(n.device?.approvedIsolationDevice===false&&n.kind!=='BLEED_VALVE'&&n.kind!=='CHECK_VALVE')return {text:'Control only',mandatory:true};
 const residual=s.topology.residuals.find(r=>r.reservoir.nodeId===n.id);
 if(residual&&obs.unresolvedResidualIds.includes(residual.id)){
  const d=decayAt(site,residual,now);
  if(d.since===undefined){
   return {
    text:units(`${residual.nominalReading} ${residual.unit} TRAPPED`),
    compact:units(`Trapped ${residual.nominalReading} ${residual.unit}`),
    tone:'trapped',
    mandatory:true,
   };
  }
  return {text:d.label,tone:'trapped',mandatory:true};
 }
 if(z<.9)return undefined;
 const meter=s.topology.meters.find(m=>m.nodeId===n.id);
 const reading=meter&&s.meters[meter.id]?.at(-1);
 if(reading)return {text:units(`${reading.reading} ${reading.unit}`),mandatory:true};
 const rated=units(n.ratedLabel??'');
 return rated?{text:rated,mandatory:false}:undefined;
}

function slots(n:TopologyNode,b:Box,w:number,h:number,z:number,stretch:number,angle:number):Point[]{
 const dx=b.w+w+4,dy=b.h+h+4;
 const above:Point=[0,-dy],below:Point=[0,dy],left:Point=[-dx,0],right:Point=[dx,0];
 const candidates:Point[]=[];
 if(n.id==='CB-LOAD')candidates.push([0,-Math.max(30,dy)],above,[0,-20],[-6,-20],[-10,-18]);
 if(n.id==='CB-PV'&&z*stretch<.47)candidates.push([2,b.h+h+.5]);
 if(n.id==='DS-13K'&&z*stretch<.47)candidates.push([0,b.h+h+1]);
 if(n.id==='CRIT-LOAD')candidates.push([0,Math.max(38,dy)]);
 if(n.id==='PV-INV')candidates.push(above,[-4,-dy],[-8,-dy]);
 if(n.id==='BESS-DC'&&z*stretch<.62)candidates.push(above);
 if(n.id==='UPS-B')candidates.push([w+8,-dy],[-w-8,-dy],[w+8,-dy-24],[-w-8,-dy-24]);
 if(n.id==='P1')candidates.push([-w-8,b.h+h+2],[w+8,b.h+h+2],[-b.w-w-2,h+8],[-w-8,-b.h-h-2]);
 if(n.device?.approvedIsolationDevice===false&&n.kind==='DISCONNECT'){
  const offset=-(28*z*stretch+h+2);
  const clearOffset=-(28*z*stretch+h+5);
  const clampX=Math.min(0,(1200-n.layout.x)*z-w-1);
  candidates.push([0,offset],[-8,offset],[-16,offset],[clampX,clearOffset],[0,clearOffset],[-8,clearOffset]);
 }
 if(n.id==='R4')candidates.push([Math.min(0,66*z-w-5),32*z*stretch+h+5]);
 if(n.id==='VS'&&angle%180)candidates.push(left);
 if(n.id==='P-201'&&z<.45)candidates.push([b.w+w+1,-2],[-b.w-w-1,-2],[w+1.75,dy],[-w-1.75,dy]);
 if(n.kind==='BUS'&&n.id!=='BB'){
  const [,end]=busPoints(n,stretch);
  const clear=(end[1]-n.layout.y)*z+h+8;
  if(n.id==='MV-LINE')candidates.push([0,clear]);
  if(n.id==='BA')candidates.push([-w-8,0],[-w-8,6],[w+8,0]);
  if(n.id==='BUS-480'&&z*stretch<.47)candidates.push([-w-7,-30*z*stretch-h-2],[-w-7,-26*z*stretch-h-2]);
  candidates.push([-w-8,n.id==='BUS-480'?16:-16],[w+8,-16],[0,clear]);
 }
 if(n.kind==='PDU'||n.kind==='CDU'||n.kind==='CHILLER'||n.id==='AS'||
    n.kind==='UPS'&&(z*stretch<.5||n.transfers.some(t=>t.kind==='CONVERT')))candidates.push(above);
 if(n.id==='DC-PV'||n.id==='GEN-PV')candidates.push(below,above);
 if(angle%180)candidates.push(right,[dx,2],[b.w+w,0],[b.w+w,2],left);
 if(n.id==='CAP-DC'&&z*stretch<.47)candidates.push([b.w+w+1,4],[b.w+w+1,0]);
 if(n.kind==='METER_POINT'||n.id==='CAP-DC'||n.kind==='PUMP'||ground(n)){
  candidates.push(right,left);
 }
 if(n.kind==='ACCUMULATOR'||n.kind==='BLEED_VALVE')candidates.push(below);
 candidates.push(below,above,right,left);
 for(const sign of [1,-1])for(const side of [1,-1]){
  candidates.push([side*(w+5),sign*dy],[side*dx,sign*(h+4)],[side*(w+8),sign*(h+8)]);
 }
 return candidates;
}

export function drawingLabels(scene:Scene){
 const {t,site,z,stretch,routes,taps,lanes,trace,certificate}=scene;
 const measure=textMeasure(scene.mono);
 const busy:(Box&{gap?:number})[]=[];
 const conductorGap=4,labelGap=6;
 const centers=new Map<string,Box>();
 const locked=new Set(Object.values(site.snapshot.equipmentLocks).filter(l=>!l.removedAt).map(l=>l.deviceId));
 const bounds=[...t.zones.map(zone=>zone.bounds),...t.nodes.map(n=>({x:n.layout.x-30,y:n.layout.y-30,width:60,height:60}))];
 const left=Math.min(...bounds.map(b=>b.x))*z,right=Math.max(...bounds.map(b=>b.x+b.width))*z;
 const top=Math.min(...bounds.map(b=>b.y))*z,bottom=Math.max(...bounds.map(b=>b.y+b.height))*z;
 function segment(points:Point[],radius:number){
  points.slice(1).forEach(([x,y],i)=>{
   const [a,b]=points[i];
   busy.push({gap:conductorGap,x:(x+a)*z/2,y:(y+b)*z/2,w:Math.abs(x-a)*z/2+radius,h:Math.abs(y-b)*z/2+radius});
  });
 }
 const live=new Set(site.observedReachability.energizedEdgeIds);
 for(const {edge,points} of routes)segment(points,live.has(edge.id)?1.25:.75);
 for(const points of trace)segment(points,2);
 for(const points of scene.compTrace??[])segment(points,2);
 for(const lane of lanes)for(const points of lane)segment(points,1.5);
 for(const [a,b] of taps)busy.push({x:a*z,y:b*z,w:3,h:3});
 const zoneLabels:Map<string,ZoneLabelPlacement>=computeZoneLabelPlacements(t.zones,z,measure);
 for(const placement of zoneLabels.values()){
  busy.push({...placement.box,gap:labelGap});
 }
 for(const n of t.nodes){
  const angle=rotation(t,n);
  const b=obstacle(n,z,angle),{x,y}=b;
  centers.set(n.id,b);
  if(n.kind==='BUS')segment(busPoints(n,stretch),2.5);
  else busy.push(b);
  if(site.deviceLocks[n.id]?.lockCount)locked.add(n.id);
  if(certificate?.cutDeviceIds.includes(n.id)){
   const r=angle*Math.PI/180;
   busy.push({x:x-14*z*Math.cos(r),y:y-14*z*Math.sin(r),w:angle%180?10:5,h:angle%180?5:10});
  }
 }
 const clear=(x:number,y:number,w:number,h:number)=>
  x-w>=left&&x+w<=right&&y-h>=top&&y+h<=bottom&&
  !busy.some(b=>Math.abs(x-b.x)<w+b.w+(b.gap??0)&&Math.abs(y-b.y)<h+b.h+(b.gap??0));
 function nearest(origin:Box,dx:number,dy:number){
  for(const other of centers.values()){
   if(other===origin)continue;
   const x=origin.x+dx-other.x,y=origin.y+dy-other.y;
   if(x*x+y*y<=dx*dx+dy*dy+2*Math.abs(other.y-origin.y))return false;
  }
  return true;
 }
 function place(origin:Box,w:number,h:number,candidates:Point[],lines=0,radius=120):Placement|undefined{
  const rise=7*(lines-1);
  const accept=([dx,dy]:Point)=>{
   const x=origin.x+dx,y=origin.y+dy;
   if(!clear(x,y,w,h))return false;
   // Keep both the block and its ID in the device's own cell. A tight
   // overhead lane may require putting the reading above the ID.
   return !lines||nearest(origin,dx,dy)&&(lines===1||nearest(origin,dx,dy-rise)||nearest(origin,dx,dy+rise));
  };
  let pair=candidates.find(accept);
  let leader:Point|undefined;
  if(!pair&&radius){
   // Check successively wider clear lanes. Never mask an occupied conductor.
   const step=z<.5?1:2;
   for(let r=step;!pair&&r<=radius;r+=step){
    const ring:Point[]=[];
    for(let d=0;d<=r;d+=step)for(const sign of [1,-1]){
     ring.push([d,sign*r],[-d,sign*r],[sign*r,d],[sign*r,-d]);
    }
    pair=ring.find(accept);
   }
   if(pair){
    const [dx,dy]=pair;
    const k=1-1/Math.max(Math.abs(dx)/w,Math.abs(dy)/h);
    leader=[dx*k,dy*k];
   }
  }
  if(!pair)return;
  const [dx,dy]=pair;
  if(!leader&&(Math.abs(dx)>origin.w+w+10||Math.abs(dy)>origin.h+h+10)){
   const k=1-1/Math.max(Math.abs(dx)/w,Math.abs(dy)/h);
   if(k>0)leader=[dx*k,dy*k];
  }
  const [x,y]=pair;
  busy.push({x:origin.x+x,y:origin.y+y,w,h,gap:labelGap});
  return {x,y,leader};
 }
 // A fixed north-east offset can land a lock directly on the next feeder
 // when fitting a short sheet. Reserve a clear slot before placing type.
 const badges=new Map<string,Placement>();
 for(const n of t.nodes){
  if(!locked.has(n.id))continue;
  const b=centers.get(n.id)!;
  const side=rotation(t,n)%180!==0;
  const dx=side?b.w+15:15,dy=-Math.max(14,18*z)-7;
  const tight=!side&&[...centers.values()].some(o=>o.x>b.x&&o.x-b.x<45&&Math.abs(o.y-b.y)<10);
  const candidates:Point[]=[
   [dx,dy],[-dx,dy],[0,dy],[b.w+16,0],[-b.w-16,0],[0,-b.h-10],[0,b.h+10],
  ];
  if(tight)candidates.unshift([stretch>1.3?-dx:0,dy]);
  if(n.id==='DS-13K'&&z<.45)candidates.unshift(stretch>1.2?[0,b.h+13]:[0,40],[0,b.h+10],[0,dy]);
  if(n.id==='CB-13K'&&z*stretch<.47)candidates.unshift([0,dy]);
  if(n.id==='CB-PV'&&z*stretch<.47)candidates.unshift([0,-39]);
  const position=place(b,13,8,candidates);
  if(position){
   const occupied=busy.at(-1)!;
   occupied.gap=0;
   busy.push({...occupied,x:occupied.x+7,w:4,gap:labelGap});
  }
  if(position&&!position.leader&&Math.abs(position.y)>30)position.leader=[position.x,position.y+(position.y<0?8:-8)];
  if(position)badges.set(n.id,position);
 }
 const compHops=(scene.compTrace??[]).map(points=>{
  const p=longest(points);
  busy.push({x:p.x*z,y:p.y*z,w:6,h:6});
  return p;
 });
 const hops=trace.map(points=>{
  const p=longest(points),vertical=Math.abs(p.angle)===90;
  const origin={x:p.x*z,y:p.y*z,w:6,h:6};
  busy.push(origin);
  const location=place(origin,10,10,vertical?[[16,0],[-16,0]]:[[0,-16],[0,16]],0,scene.comparison?0:120);
  return {...p,location};
 });
 const labels=new Map<string,Label>(),missing:string[]=[];
 // Converters & crisis loads get priority before optional multi-line roles on adjacent meters.
 const discharging=new Set(t.residuals.filter(r=>site.observedReachability.unresolvedResidualIds.includes(r.id)&&decayAt(site,r,scene.now).since!==undefined).map(r=>r.reservoir.nodeId));
 const priority=(n:TopologyNode)=>n.id===scene.selected?0:scene.path?.includes(n.id)?1:discharging.has(n.id)?1.5:n.id==='GRID-13K'?1.8:locked.has(n.id)?2:
  n.id==='CB-LOAD'||n.kind==='UPS'&&n.transfers.some(t=>t.kind==='CONVERT')?3:
  n.device?.approvedIsolationDevice===false&&n.kind==='DISCONNECT'?3.5:
  n.kind==='ACCUMULATOR'||n.kind==='RACK_LOAD'?4:
  z>=.45&&n.kind==='METER_POINT'?6:5;
 const order=t.nodes.slice().sort((a,b)=>priority(a)-priority(b));
 for(const n of order){
  const origin=centers.get(n.id)!;
  const angle=rotation(t,n);
  const status=statusFor(n,scene);
  const role=equipmentRole(t.id,n);
  const statusKind:LineKind=status?.tone==='crisis'?'crisis':status?.tone==='trapped'?'trapped':status?.tone==='restored'?'restored':'rating';
  const rawOptions:Array<{lines:string[];kinds:LineKind[];radius:number}>=[];

  if(n.id===scene.selected&&z>=1.25){
   const terminals=[n.ports.map(p=>p.id).join(' / '),n.device?.procedureId].filter(Boolean).join(' ');
   if(terminals){
    if(status)rawOptions.push({lines:[n.id,role.full,status.text,terminals],kinds:['id','role',statusKind,'rating'],radius:24});
    else rawOptions.push({lines:[n.id,role.full,terminals],kinds:['id','role','rating'],radius:24});
   }
  }

  // Tier 1 & 2: Plain-English equipment role + status (bounded local placement so neighbor bays stay clear on tight viewports)
  const localRadius=z>=.64?22:0;
  const minRoleZoom=t.id.startsWith('microgrid-500')?(z*stretch<.47?.47:.36):.33;
  if(z>=minRoleZoom){
   if(status){
    if(z>=.52)rawOptions.push({lines:[n.id,role.full,status.text],kinds:['id','role',statusKind],radius:localRadius});
    if(status.compact)rawOptions.push({lines:[n.id,role.compact,status.compact],kinds:['id','role',statusKind],radius:localRadius});
    rawOptions.push({lines:[n.id,role.compact,status.text],kinds:['id','role',statusKind],radius:localRadius});
    if(!status.mandatory){
     rawOptions.push({lines:[n.id,role.full],kinds:['id','role'],radius:localRadius});
     rawOptions.push({lines:[n.id,role.compact],kinds:['id','role'],radius:localRadius});
    }
   }else{
    if(z>=.48)rawOptions.push({lines:[n.id,role.full],kinds:['id','role'],radius:localRadius});
    rawOptions.push({lines:[n.id,role.compact],kinds:['id','role'],radius:localRadius});
   }
  }

  // Tier 3: Mandatory status / rating fallbacks (full 62px search radius)
  if(status){
   rawOptions.push({lines:[n.id,status.text],kinds:['id',statusKind],radius:62});
   if(status.compact)rawOptions.push({lines:[n.id,status.compact],kinds:['id',statusKind],radius:62});
   if(status.text.includes(' · ')){
    const parts=status.text.split(' · ');
    rawOptions.push({lines:[n.id,...parts],kinds:['id',...parts.map(()=>statusKind)],radius:62});
   }else if(status.text.includes(' ')){
    const parts=status.text.split(' ');
    rawOptions.push({lines:[n.id,...parts.map((p,k)=>k<parts.length-1?p+' ':p)],kinds:['id',...parts.map(()=>statusKind)],radius:62});
   }
   if(status.compact?.includes(' · ')){
    const parts=status.compact.split(' · ');
    rawOptions.push({lines:[n.id,...parts],kinds:['id',...parts.map(()=>statusKind)],radius:62});
   }else if(status.compact?.includes(' ')){
    const parts=status.compact.split(' ');
    rawOptions.push({lines:[n.id,...parts],kinds:['id',...parts.map(()=>statusKind)],radius:62});
   }
  }

  // Tier 4: Guaranteed compact ID fallback
  rawOptions.push({lines:[n.id],kinds:['id'],radius:120});

  const idSize=z<.9?11:12;
  for(const opt of rawOptions){
   const {lines,kinds,radius}=opt;
   const w=Math.max(...lines.map((l,i)=>measure(l.trim(),i?11:idSize,kinds[i]==='id'?650:kinds[i]==='crisis'||kinds[i]==='trapped'||kinds[i]==='restored'?600:500)))/2+.5;
   const h=lines.length*7+.5;
   const candidates=slots(n,origin,w,h,z,stretch,angle);
   const position=place(origin,w,h,candidates,lines.length,radius);
   if(position){
    const idBelow=lines.length>1&&!nearest(origin,position.x,position.y-7*(lines.length-1));
    const hasStatusLine=kinds.includes('crisis')||kinds.includes('trapped')||kinds.includes('restored');
    labels.set(n.id,{...position,lines,kinds,w,h,tone:hasStatusLine?status?.tone:undefined,idBelow});
    break;
   }
  }
  if(!labels.has(n.id))missing.push(n.id);
 }
 const tags=lanes.map((lane,i)=>{
  const anchor=lane[0]&&longest(lane[0]);
  if(!anchor)return;
  const origin={x:anchor.x*z,y:anchor.y*z,w:1,h:1};
  const tag=`P${i+1}`;
  const halfW=measure(tag,11)/2+2;
  const found=place(origin,halfW,9,[[0,-14],[0,14],[16,0],[-16,0]]);
  return found&&{...found,anchor,tag,w:halfW+1.5};
 });
 return {labels,missing,tags,hops,compHops,badges,zoneLabels};
}
