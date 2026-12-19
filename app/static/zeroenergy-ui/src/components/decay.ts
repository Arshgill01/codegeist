import {useEffect,useState} from 'react';
import {evaluateResidualDecay} from '../../../../src/domain/zeroenergy/decay';
import {residualBleedOpenedAt} from '../../../../src/domain/zeroenergy/reachability';
import type {Residual,ResidualDecayStatus} from '../../../../src/domain/zeroenergy/types';
import type {SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {callResolver} from '../bridge';
import {units} from '../utils/cryptoAndFormat';

type DecaySite=Pick<SiteViewPayload,'snapshot'|'evaluatedAt'|'residualDecay'>;

// Reopening a permit must not restart the countdown for an existing snapshot.
const anchors=new WeakMap<DecaySite,number>();
function evaluatedNow(site:DecaySite){
 const start=Date.parse(site.evaluatedAt??'');
 if(!Number.isFinite(start))return Date.now();
 const now=performance.now();
 if(!anchors.has(site))anchors.set(site,now);
 return start+(now-anchors.get(site)!);
}

// Use the server's evaluation instant and a monotonic elapsed time, never the
// operator's wall clock. A replay is a frozen observation, not a live countdown.
export function useDecayClock(site:DecaySite,frozenAt?:string,validUntilMs?:number|null){
 const at=frozenAt??site.evaluatedAt;
 const initial=()=>frozenAt?Date.parse(frozenAt):evaluatedNow(site);
 const [clock,setClock]=useState(()=>({at,now:initial()}));
 const now=clock.at===at?clock.now:initial();
 const end=frozenAt?0:Math.max(validUntilMs??0,...(site.residualDecay??[]).map(d=>Date.parse(d.earliestZeroAt??'')||0));
 useEffect(()=>{
  const start=initial();
  setClock({at,now:start});
  if(frozenAt||end<=start)return;
  const timer=setInterval(()=>{
   const now=evaluatedNow(site);
   setClock({at,now});
   if(now>=end)clearInterval(timer);
  },1000);
  return ()=>clearInterval(timer);
 },[site,at,end,frozenAt]);
 return now;
}

export function useGateRefresh(site:SiteViewPayload|undefined,update:(site:SiteViewPayload)=>void,studio=false){
 useEffect(()=>{
  if(!site)return;
  const start=evaluatedNow(site);
  const expiry=Math.min(...Object.values(site.permitEvaluations).map(e=>e.gate?.validUntilMs??Infinity).filter(ms=>ms>start));
  if(!Number.isFinite(expiry))return;
  let current=true;
  const timer=setTimeout(async()=>{
   const r=await callResolver('getSiteState',{siteId:site.snapshot.siteId,includeOutbox:studio});
   if(current&&r.ok)update(r.data);
  },Math.min(2147483647,expiry-start+50));
  return ()=>{current=false;clearTimeout(timer)};
 },[site,update,studio]);
}

export function decayAt(site:DecaySite,r:Residual,now:number,status?:ResidualDecayStatus){
 const s=site.snapshot;
 const since=residualBleedOpenedAt(s,r);
 const precision=Math.max(0,...s.topology.meters.filter(m=>r.meterIds.includes(m.id)).map(m=>m.precision));
 const model=evaluateResidualDecay(r,since,now,precision);
 const gate=status??site.residualDecay?.find(d=>d.residualId===r.id);
 const until=Math.max(Date.parse(gate?.earliestZeroAt??'')||0,Date.parse(model.earliestZeroAt??'')||0);
 const remaining=Math.ceil(Math.max(0,(until-now)/1000,model.remainingSeconds));
 const ready=since!==undefined&&(!r.discharge||!!gate?.earliestZeroAt)&&remaining===0;
 const countdown=[Math.floor(remaining/60),remaining%60].map(n=>String(n).padStart(2,'0')).join(':');
 const value=units(`${model.modeledResidualValue.toFixed(precision)} ${r.unit}`);
 const label=since===undefined?units(`Trapped ${r.nominalReading} ${r.unit}`):
  remaining?`Discharging · ${countdown} · ~${value}`:ready?'Awaiting field test':'Timing unavailable';
 return {r,since,model,remaining,ready,label,until,value};
}
