import { expandGraph, portKey } from './topology';
import { flood } from './reachability';
import type { DeviceLockSummary, Id, Permit, SiteSnapshot } from './types';

export interface PersonalLockReleaseCheck {
  allowed: boolean;
  reasons: string[];
  personalLockIds: Id[];
  claimIds: Id[];
}

export function protectedPermit(p: Permit) {
  return p.phase !== 'DRAFT' && p.phase !== 'RESTORED';
}

export function requiredDevices(p: Permit) {
  return [...new Set([...p.scope.mandatoryDeviceIds, ...p.isolationRequirements.map(r => r.deviceId)])].sort();
}

export function activeClaims(snapshot: SiteSnapshot) {
  return Object.values(snapshot.claims).filter(c => {
    const personal = snapshot.personalLocks[c.personalLockId];
    const equipment = snapshot.equipmentLocks[c.equipmentLockId];
    return !c.releasedAt && personal && !personal.removedAt && equipment && !equipment.removedAt;
  });
}

export function computeDeviceLockSummary(snapshot: SiteSnapshot, deviceId: Id): DeviceLockSummary {
  const permits = Object.values(snapshot.permits).filter(protectedPermit);
  const requirements = new Set(permits.filter(p => requiredDevices(p).includes(deviceId)).map(p => p.id));
  const byLock = new Map<Id, Set<Id>>();
  for (const c of activeClaims(snapshot)) {
    if (snapshot.equipmentLocks[c.equipmentLockId].deviceId !== deviceId) continue;
    if (!byLock.has(c.personalLockId)) byLock.set(c.personalLockId, new Set());
    byLock.get(c.personalLockId)!.add(c.permitId);
    requirements.add(c.permitId);
  }
  const keys = (ids: Id[]) => [...new Set(ids.map(id => snapshot.permits[id]?.issueKey).filter(Boolean))].sort();
  const activePersonalLocks = [...byLock.keys()].sort().map(lockId => {
    const { serial, holderAccountId, holderDisplayName } = snapshot.personalLocks[lockId];
    const permitIds = [...byLock.get(lockId)!].sort();
    return { lockId, serial, holderAccountId, holderDisplayName, permitIds, issueKeys: keys(permitIds) };
  });
  const activePermitIds = [...requirements].sort();
  const releaseBlockReasons: string[] = [];
  if (byLock.size) releaseBlockReasons.push('Personal locks remain on ' + deviceId);
  if (requirements.size) releaseBlockReasons.push('Required by permits ' + activePermitIds.join(', '));
  if (!releaseBlockReasons.length && Object.values(snapshot.equipmentLocks).some(l => !l.removedAt && l.deviceId === deviceId)) {
    const g = expandGraph({ ...snapshot, observations: { ...snapshot.observations,
      [deviceId]: { ...snapshot.observations[deviceId], position: 'UNKNOWN' } } }, 'PROOF');
    const reached = flood(g, g.primary);
    if (!snapshot.topology.verified || permits.some(p => p.scope.protectedPorts.some(ref => reached.has(portKey(ref))))) {
      releaseBlockReasons.push('Remaining scopes cannot be proven isolated');
    }
  }
  return {
    deviceId, lockCount: byLock.size, activePermitIds, activeIssueKeys: keys(activePermitIds),
    activePersonalLocks, canReleaseEquipmentLock: !releaseBlockReasons.length, releaseBlockReasons,
  };
}

export function computeAllDeviceLocks(snapshot: SiteSnapshot): Record<Id, DeviceLockSummary> {
  const ids = new Set([...snapshot.topology.nodes.filter(n => n.device).map(n => n.id),
    ...Object.values(snapshot.equipmentLocks).map(l => l.deviceId)]);
  return Object.fromEntries([...ids].sort().map(id => [id, computeDeviceLockSummary(snapshot, id)]));
}

export function validatePersonalLockRelease(
  snapshot: SiteSnapshot,
  permitId: Id,
  actorAccountId: Id,
): PersonalLockReleaseCheck {
  const claims = activeClaims(snapshot);
  const own = claims.filter(c => c.permitId === permitId &&
    snapshot.personalLocks[c.personalLockId].holderAccountId === actorAccountId);
  if (!snapshot.permits[permitId] || !own.length) {
    return { allowed: false, reasons: ['Only the holder may release an active personal lock on this permit'],
      personalLockIds: [], claimIds: [] };
  }
  // End the selected permit's claims only. The padlock stays until its last claim ends.
  const shared = new Set(claims.filter(c => c.permitId !== permitId).map(c => c.personalLockId));
  return { allowed: true, reasons: [], claimIds: own.map(c => c.id).sort(),
    personalLockIds: [...new Set(own.map(c => c.personalLockId).filter(id => !shared.has(id)))].sort() };
}

export function getDistinctActiveLockCountForPermit(snapshot: SiteSnapshot, permitId: Id): number {
  const devices = new Set(requiredDevices(snapshot.permits[permitId]));
  const claims = activeClaims(snapshot);
  for (const c of claims) if (c.permitId === permitId) devices.add(snapshot.equipmentLocks[c.equipmentLockId].deviceId);
  return new Set(claims.filter(c => devices.has(snapshot.equipmentLocks[c.equipmentLockId].deviceId))
    .map(c => c.personalLockId)).size;
}
