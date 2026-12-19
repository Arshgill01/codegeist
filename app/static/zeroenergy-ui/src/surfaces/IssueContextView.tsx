import type { Id, Permit } from '../../../../src/domain/zeroenergy/types';
import type {

  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';


export interface IssueContextLozengeView {
  label: string;
  tone: 'removed' | 'new' | 'success' | 'moved' | 'inprogress';
}

/**
 * Matches backend SafetyCommandService.resolveIssueContextStatus 1-to-1 (canonical 5-tier precedence):
 * 1. BACKFEED_BLOCKED || (permit.phase !== 'DRAFT' && permit.phase !== 'RESTORED' && backfeedCount > 0) -> Crimson BACKFEED HAZARD ('removed')
 * 2. zeroEnergyVerified && effectiveLockCount >= 2 -> Purple SHARED LOCK (N) ('new')
 * 3. zeroEnergyVerified -> Emerald ZERO ENERGY ✓ ('success')
 * 4. !ev || !topology.verified || UNKNOWN_UNVERIFIED || (ISOLATION_LOCKED && missingIsolationLocks.length === 0) -> Amber UNVERIFIED ('moved')
 * 5. Default (DRAFT, CLEARANCE_REQUESTED, or missing isolation locks) -> Blue ISOLATING ('inprogress')
 */
export function resolveFrontendIssueContextLozenge(
  site: SiteViewPayload,
  permit: Permit,
): IssueContextLozengeView {
  const ev = site.permitEvaluations[permit.id];
  const isProtectedPhase = permit.phase !== 'DRAFT' && permit.phase !== 'RESTORED';

  if (
    ev?.effectiveState === 'BACKFEED_BLOCKED' ||
    (isProtectedPhase && (ev?.backfeedCount ?? 0) > 0)
  ) {
    return { label: 'BACKFEED HAZARD', tone: 'removed' };
  }

  if (!ev) {
    return { label: 'UNVERIFIED', tone: 'moved' };
  }

  let maxSharedLockCount = 0;
  const reqDeviceIds = new Set<Id>([
    ...permit.scope.mandatoryDeviceIds,
    ...permit.isolationRequirements.map((r) => r.deviceId),
  ]);
  for (const devId of reqDeviceIds) {
    const dl = site.deviceLocks[devId];
    if (dl && dl.activePermitIds.length >= 2 && dl.lockCount >= 2) {
      if (dl.lockCount > maxSharedLockCount) {
        maxSharedLockCount = dl.lockCount;
      }
    }
  }
  const effectiveLockCount = Math.max(maxSharedLockCount, ev.lockCount);

  if (ev.zeroEnergyVerified && effectiveLockCount >= 2) {
    return { label: `SHARED LOCK (${effectiveLockCount})`, tone: 'new' };
  }

  if (ev.zeroEnergyVerified) {
    return { label: 'ZERO ENERGY ✓', tone: 'success' };
  }

  const missingIsolationLocks = ev.missingIsolators.filter((r) => r.purpose === 'ISOLATE');
  if (
    !site.snapshot.topology.verified ||
    ev.effectiveState === 'UNKNOWN_UNVERIFIED' ||
    (ev.effectiveState === 'ISOLATION_LOCKED' && missingIsolationLocks.length === 0)
  ) {
    return { label: 'UNVERIFIED', tone: 'moved' };
  }

  return { label: 'ISOLATING', tone: 'inprogress' };
}

import type {BootstrapResponse} from '../../../../src/handlers/resolverContract';
import {navigateToStudio} from '../bridge';
import {permitStatus,scopedResiduals,restricted} from '../components/evidence';
import {checkBleedUnderPressure} from '../../../../src/domain/zeroenergy/runbook';
export function IssueContextView({bootstrap,issueKey}:{bootstrap:BootstrapResponse;issueKey:string}){
 const site=bootstrap.activeSite,p=site&&Object.values(site.snapshot.permits).find(v=>v.issueKey===issueKey);
 if(!site||!p||restricted(p))return <button onClick={()=>navigateToStudio()}>No permit linked · Bind in Studio</button>;
 const e=site.permitEvaluations[p.id];
 const status=permitStatus(site,p);
 const lozenge=resolveFrontendIssueContextLozenge(site,p).label;
 const vents=scopedResiduals(site,p).filter(r=>e?.unresolvedResidualIds.includes(r.id)).flatMap(r=>r.bleedDeviceIds).filter(id=>site.snapshot.observations[id]?.position==='CLOSED');
 const vent=vents.length&&!vents.some(id=>checkBleedUnderPressure(site.snapshot,id).blocked)&&!e.missingIsolators.length;
 return <button className="list-row context" onClick={()=>navigateToStudio(site.snapshot.projectKey)}><b data-rank={status.rank}>{lozenge}</b>
 <span>{p.scope.targetNodeId} · {status.rank<=2?'Blocked · ':''}{status.label} {status.rank===2?e.unresolvedResidualIds.join(', '):''}</span>
 <span>Next: {vent&&status.rank===2?'vent '+vents.join(', ')+', then 0.0 at '+e.missingMeterIds.join(', '):status.next}</span></button>
}
