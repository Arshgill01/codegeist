import type { NodeKind, SwitchState, TopologyNode } from '../../../../src/domain/zeroenergy/types';

export function SymbolBody({kind, position, dc, zoom=1}: {kind:NodeKind; position?:SwitchState; dc?:boolean; zoom?:number}) {
 const open = position === 'OPEN' || position === 'LOCKED_OPEN' || position === 'FAILED_OPEN';
 const unknown = !position || position === 'UNKNOWN';
 const blade = unknown ? <g className="unknown"><path d="M-10 0H10" strokeDasharray="2 4"/><text y="4" fontSize={11/zoom}>?</text></g> : null;
 const ac = <path d="M-11 0 Q-6 -14 0 0 T11 0"/>;
 const plates = <path d="M-5 -8V8 M5 -8V8 M-15 0H-5 M5 0H15"/>;
 switch(kind) {
 case 'BUS': return <path d="M-32 0H32" strokeWidth="5"/>;
 case 'BREAKER': case 'TIE_BREAKER': case 'DISCONNECT':
  return <><path d="M-24 0H-10 M10 0H24"/><circle cx="-10" r="2"/><circle cx="10" r="2"/>
    {blade ?? <path d={open?'M-10 0L7 -8':'M-10 0H10'}/>}
    {kind!=='DISCONNECT' && <path fill="none" d="M-6 -10Q0 -18 6 -10"/>}
    {kind==='TIE_BREAKER' && <path fill="none" d="M-6 -15Q0 -23 6 -15"/>}</>;
 case 'BLEED_VALVE':
   if(dc) return <><path d="M0 -24V-10 M0 7V14 M-12 14H12 M-8 19H8 M-4 24H4"/>
     <circle cy="-10" r="2"/><circle cy="7" r="2"/>{blade ?? <path d={open?'M0 -10V7':'M0 -10L11 3'}/>}</>;
 case 'VALVE': case 'BYPASS_VALVE': case 'CHECK_VALVE':
   return <><path d="M-24 0H-12 M12 0H24"/>
    {kind==='CHECK_VALVE'? <path d="M-12 -8L8 0L-12 8Z M8 -8V8 M8 0H12"/>:<path d="M-12 -8L12 8V-8L-12 8Z"/>}
    {unknown ? blade : !open && <path strokeWidth="3" d="M0 -11V11"/>}
    {kind==='BYPASS_VALVE' && <path d="M0 0V-14H9"/>}
    {kind==='BLEED_VALVE' && <path d="M15 0V11 M10 11H20L15 17Z"/>}</>;
 case 'METER_POINT': return <><circle r="15"/>{dc?<path d="M-6 -6L0 7L6 -6"/>:<path d="M-9 1A9 9 0 0 1 9 1 M-2 5L6 -4" fill="none"/>}</>;
 case 'ACCUMULATOR': return dc?<><path d="M0 -21V-4 M-14 -4H14 M-14 4H14 M0 4V21"/><path d="M5 -17L9 -9L13 -17"/></>:<><rect x="-13" y="-19" width="26" height="38" rx="12"/><path d="M-13 0H13 M-10 -3L-3 -10 M-3 -3L5 -11 M4 -3L10 -9"/></>;
 case 'UTILITY_FEED': case 'GENERATOR': return <><circle r="17"/>{dc?plates:ac}{kind==='GENERATOR' && <path d="M-9 11H9"/>}</>;
 case 'TRANSFORMER': return <><circle cx="-7" r="13"/><circle cx="7" r="13" fill="none"/><path d="M-2 -15V15 M2 -15V15"/></>;
 case 'UPS': return <><rect x="-18" y="-16" width="36" height="32"/><path fill="none" d="M-18 16L18 -16 M-14 -7q3 -7 6 0t6 0"/><path d={dc?'M3 5H14 M3 10H14':'M3 8q3 -7 6 0t6 0'} fill="none"/></>;
 case 'PDU': return <path d="M-16 0H16 M-10 0V12 M0 0V12 M10 0V12 M-15 -6H15"/>;
 case 'RACK_LOAD': return <><rect x="-15" y="-21" width="30" height="42"/><path d="M-10 -13H10 M-10 -5H10 M-10 4H10 M-10 12H10 M-6 -13v3 M-6 -5v3 M-6 4v3 M-6 12v3"/></>;
 case 'PUMP': return <><circle r="18"/><path d="M-12 -12L16 0L-12 12Z M-17 20H17 M-12 14V20 M12 14V20"/><circle r="3"/></>;
 case 'CHILLER': return <><rect x="-18" y="-16" width="36" height="32"/><path fill="none" d="M-12 10V-8Q-8 -14 -4 -8V8Q0 14 4 8V-8Q8 -14 12 -8V10"/></>;
 case 'CDU': return <><circle r="18"/><path d="M-15 -9L-6 9L6 -9L15 9 M0 -18V-9 M0 9V18"/></>;
 case 'EQUIPMENT': return <path d="M-14 -12H14V12H-14Z M-8 -5H8 M-8 0H8 M-8 5H3"/>;
 }
}

export function ScadaSymbolPreview({kind}:{kind:NodeKind}) {
 return <svg aria-hidden="true" width="52" height="52" viewBox="-26 -26 52 52"><g className="hardware"><SymbolBody kind={kind} position="OPEN"/></g></svg>;
}

export function ground(node?:TopologyNode) { return node?.kind==='BLEED_VALVE' && node.ports.some(p=>p.carrier.startsWith('ELECTRICAL_')); }
export function groundStatus(position?:SwitchState) {
 return position==='OPEN'||position==='LOCKED_OPEN'?'Ground engaged':
  position==='CLOSED'||position==='LOCKED_CLOSED'?'Ground disengaged':position==='FAILED_OPEN'?'Failed open':'Unknown';
}
