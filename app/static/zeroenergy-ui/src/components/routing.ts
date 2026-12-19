import type { Topology, TopologyNode, PortRef, TopologyEdge } from '../../../../src/domain/zeroenergy/types';
import { presetCenter } from './layout';
import { ground } from './scadaSymbols';

export type Point=[number,number];
export type Route={edge:TopologyEdge; points:Point[]};
const presets:Record<string, Record<string,Point[]>>={
 'hall-4':{
  E3:[[294,70],[380,70]], E4:[[380,70],[510,70]], E5:[[510,70],[1120,70],[1120,309]],
  E8:[[294,590],[340,590]],E9:[[420,590],[510,590]],E10:[[510,590],[1120,590],[1120,351]],
  E11:[[160,573],[160,270],[246,270]],E12:[[294,270],[380,270]],
  E13:[[380,170],[435,170]],E14:[[510,70],[510,155]],
  E15:[[380,270],[800,270],[800,312]],E16:[[800,312],[800,165]],
  E18:[[650,354],[650,400],[800,400],[800,348]],E20:[[950,354],[950,400],[800,400],[800,348]],
  E21:[[800,461],[800,348]]
 },
 'process-200':{
  E3:[[100,344],[100,370],[170,370],[170,320],[582,320]], E4:[[582,320],[170,320],[170,480],[100,480]],
  E5:[[586,90],[510,90],[510,156]],E6:[[510,204],[510,240],[590,240],[590,305]],
  E7:[[614,90],[700,90],[700,156]], E8:[[700,204],[700,240],[610,240],[610,305]],
  E9:[[1120,332],[1120,460],[974,460]],E11:[[766,460],[600,460],[600,338]],
  E12:[[926,460],[870,460],[870,550],[814,550]],E13:[[766,550],[680,550],[680,460],[600,460],[600,338]],
  E17:[[420,109],[420,240],[590,240],[590,305]],E19:[[433,550],[600,550],[600,338]]
 },
 'microgrid-500':{
  E3:[[334,100],[350,100],[350,210],[310,210]], E4:[[310,250],[185,250]],E5:[[450,250],[310,250]],
  E8:[[942,250],[720,250],[720,340]], E9:[[720,360],[575,360]], E10:[[720,480],[644,480]],
  E11:[[596,480],[530,480],[530,529]], E12:[[63,100],[30,100],[30,550],[386,550]],
  E13:[[434,550],[515,550]], E15:[[720,390],[816,390]],
  E19:[[1120,366],[1120,338],[1030,338],[1030,390],[978,390]],E20:[[960,459],[960,406]],E21:[[960,501],[960,546]]
 }
};
export function rotation(t:Topology,n:TopologyNode) {
 if(ground(n) || (!n.device && n.kind!=='CHECK_VALVE'))return 0;
 const edge=t.edges.find(e=>e.to.nodeId===n.id && e.to.portId===n.ports[0]?.id);
 const other=t.nodes.find(a=>a.id===edge?.from.nodeId);
 if(!other)return 0;
 const dx=n.layout.x-other.layout.x,dy=n.layout.y-other.layout.y;
 if(n.id==='TB-1' && t.id==='hall-4')return 0;
 if(n.id==='CB-AUX' && t.id==='microgrid-500')return 0;
 if(n.id==='CB-PV' && t.id==='microgrid-500')return 0;
 if(t.id==='process-200' && ['VS','VSR'].includes(n.id))return 90;
 if(n.id==='V0' && t.id==='process-200')return 180;
 return Math.abs(dx)>=Math.abs(dy)?dx<0?180:0:dy<0?-90:90;
}

function terminal(t:Topology, n:TopologyNode,ref:PortRef,other:TopologyNode):Point {
 const {x,y}=n.layout;
 if (ground(n))return [x,y-24];
 if(n.device || n.kind==='CHECK_VALVE'){
  const angle=rotation(t,n)*Math.PI/180;
  const d=ref.portId===n.ports[0]?.id?-24:24;
  return [x+Math.round(Math.cos(angle)*d),y+Math.round(Math.sin(angle)*d)];
 }
 const dx=other.layout.x-x,dy=other.layout.y-y;
 const offset=(n.ports.findIndex(p=>p.id===ref.portId)-(n.ports.length-1)/2)*8;
 return Math.abs(dx)>=Math.abs(dy)?[x,y+offset]:[x+offset,y];
}

export function routeDrawing(t:Topology) {
 const nodes=new Map(t.nodes.map(n=>[n.id,n]));
 const routes:Route[]=[], missing:string[]=[];
 for(const edge of t.edges.slice().sort((a,b)=>a.id.localeCompare(b.id))){
  const a=nodes.get(edge.from.nodeId), b=nodes.get(edge.to.nodeId);
  if(!a?.ports.some(p=>p.id===edge.from.portId)||!b?.ports.some(p=>p.id===edge.to.portId)){
   missing.push(edge.id);continue;
  }
  const fixed=presets[t.id]?.[edge.id];
  if(fixed && presetCenter(t,a.id,a.layout) && presetCenter(t,b.id,b.layout)){
    routes.push({edge,points:fixed});continue;
  }
  const start=terminal(t,a,edge.from,b),end=terminal(t,b,edge.to,a);
  const [x,y]=start,[u,v]=end;
  const choices:Point[][]=[];
  if(x===u||y===v)choices.push([start,end]);
  choices.push([start,[u,y],end],[start,[x,v],end]);
  for(let i=0;i<=64;i++){
   const delta=Math.ceil(i/2)*10*(i%2?-1:1);
   const mx=Math.round((x+u)/20)*10+delta,my=Math.round((y+v)/20)*10+delta;
   choices.push([start,[mx,y],[mx,v],end],[start,[x,my],[u,my],end]);
  }
  const clear=choices.find(path=>path.slice(1).every(([x2,y2],i)=>{
    const [x1,y1]=path[i];
    return !t.nodes.some(n=>n!==a && n!==b && n.layout.x>Math.min(x1,x2)-28 && n.layout.x<Math.max(x1,x2)+28 && n.layout.y>Math.min(y1,y2)-28 && n.layout.y<Math.max(y1,y2)+28);
  }));
  if(clear)routes.push({edge,points:clear});else missing.push(edge.id);
 }
 return {routes,missing};
}

export function orderedRoute(routes:Route[], ids:string[], edges?:string[]) {
 const parts=ids.slice(1).map((id,i)=>{
  const r=routes.find(({edge:e})=>(!edges||edges[i]===e.id)&&((e.from.nodeId===ids[i]&&e.to.nodeId===id)||(e.to.nodeId===ids[i]&&e.from.nodeId===id && e.direction==='BOTH')));
  return r && (r.edge.from.nodeId===id?[...r.points].reverse():r.points);
 });
 return parts.every((part):part is Point[]=>!!part)?parts:[];
}
export const pathData=(points:Point[])=>'M'+points.map(p=>p.join(' ')).join('L');
export function longest(points:Point[]){
 const segments=points.slice(1).map(([x,y],i)=>{
  const [a,b]=points[i];
  return {x:(x+a)/2,y:(y+b)/2,angle:Math.atan2(y-b,x-a)*180/Math.PI,length:Math.hypot(y-b,x-a)};
 });
 return segments.sort((a,b)=>b.length-a.length)[0];
}
