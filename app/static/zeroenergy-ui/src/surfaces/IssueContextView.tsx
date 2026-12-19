import type { Id, Permit } from '../../../../src/domain/zeroenergy/types';
import type {BootstrapResponse,SiteViewPayload} from '../../../../src/handlers/resolverContract';
import {navigateToStudio} from '../bridge';
import {nextAction,permitStatus,restricted} from '../components/evidence';
import {equipmentHeading,human,plural} from '../utils/cryptoAndFormat';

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

export function IssueContextView({bootstrap,issueKey}:{bootstrap:BootstrapResponse;issueKey:string}){
 const site=bootstrap.activeSite,p=site&&Object.values(site.snapshot.permits).find(v=>v.issueKey===issueKey);
 if(!site||!p||restricted(p))return <button onClick={()=>navigateToStudio()}>No permit linked · Bind in Studio</button>;
 const status=permitStatus(site,p);
 const lozenge=resolveFrontendIssueContextLozenge(site,p);
 const rank={removed:0,new:1,success:2,moved:3,inprogress:4}[lozenge.tone];
 const targetNode=site.snapshot.topology.nodes.find(n=>n.id===p.scope.targetNodeId);
 const targetTitle=targetNode?equipmentHeading(targetNode):p.scope.targetNodeId;
 const lockCount=site.permitEvaluations[p.id]?.lockCount??0;
 return <button className="context" onClick={()=>navigateToStudio(site.snapshot.projectKey,site.snapshot.siteId)}>
  <b data-rank={rank}>{human(lozenge.label)}</b>
  <span className="context-scope">{targetTitle} · {status.label==='Stored energy'?status.next:status.label}
   <small>{p.summary} · {plural(lockCount,'lock')} · Next: {nextAction(site,p).replace(/\.$/,'')}.</small></span>
  <span className="focus">Open Studio ↗</span>
 </button>
}
