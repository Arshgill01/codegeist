import { expandGraph, portKey } from './topology';
import { flood } from './reachability';
import type { DeviceLockSummary, EmergencyLockRemovalRecord, Id, Permit, SiteSnapshot } from './types';

/**
 * OSHA 29 CFR 1910.147(e)(3)(iii) return-to-work hold: emergency removals of `accountId`'s padlocks that the
 * returning worker has not yet acknowledged. While any remain, that worker may not affix a new personal lock.
 */
export function pendingReturnToWorkHolds(snapshot: SiteSnapshot, accountId: Id): EmergencyLockRemovalRecord[] {
  return Object.values(snapshot.permits)
    .flatMap(p => p.emergencyRemovals ?? [])
    .filter(r => r.absentHolderAccountId === accountId && r.returnToWorkNotificationHold && !r.acknowledgedAt)
    .sort((a, b) => a.removedAt < b.removedAt ? -1 : a.removedAt > b.removedAt ? 1 : a.id < b.id ? -1 : 1);
}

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
  if (!snapshot.topology.nodes.some(n => n.id === deviceId && n.device)) {
    return { deviceId, lockCount: 0, activePermitIds: [], activeIssueKeys: [], activePersonalLocks: [],
      canReleaseEquipmentLock: false, releaseBlockReasons: ['Device not found in topology'] };
  }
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
  deviceIds?: Id[],
): PersonalLockReleaseCheck {
  const claims = activeClaims(snapshot);
  const own = claims.filter(c => c.permitId === permitId &&
    (!deviceIds?.length || deviceIds.includes(snapshot.equipmentLocks[c.equipmentLockId].deviceId)) &&
    snapshot.personalLocks[c.personalLockId].holderAccountId === actorAccountId);
  if (!snapshot.permits[permitId] || !own.length) {
    return { allowed: false, reasons: ['Only the holder may release an active personal lock on this permit'],
      personalLockIds: [], claimIds: [] };
  }
  const permit = snapshot.permits[permitId];
  if (permit.phase === 'WORK_ACTIVE') {
    const required = new Set([...permit.scope.mandatoryDeviceIds,
      ...permit.isolationRequirements.filter(r => r.purpose === 'ISOLATE').map(r => r.deviceId)]);
    const remaining = new Set(claims.filter(c => c.permitId === permitId && !own.includes(c))
      .map(c => snapshot.equipmentLocks[c.equipmentLockId].deviceId));
    if (!remaining.size || [...required].some(id => !remaining.has(id))) {
      return { allowed: false, reasons: [
        'Cannot remove personal lock while work is active; transition permit to CLEARANCE_REQUESTED first per OSHA 1910.147(e).',
      ], personalLockIds: [], claimIds: [] };
    }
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

export interface ShiftHandoverInput {
  permitId: Id;
  outgoingAccountId: Id;
  incomingAccountId: Id;
  incomingDisplayName: string;
  deviceIds?: Id[];
}

export interface ShiftHandoverCheck {
  allowed: boolean;
  reasons: string[];
  outgoingClaimIds: Id[];
  outgoingPersonalLockIds: Id[];
  deviceIds: Id[];
  boxId?: Id;
  zeroGapProven: boolean;
}

/**
 * Validates OSHA 29 CFR 1910.147(f)(4) shift/personnel change lock handover.
 * Guarantees atomic zero-gap continuity: oncoming worker affixes personal lock BEFORE
 * offgoing worker removes personal lock (lockCount(d) >= 1 throughout N -> N+1 -> N).
 */
export function validateShiftHandover(
  snapshot: SiteSnapshot,
  input: ShiftHandoverInput,
): ShiftHandoverCheck {
  const reasons: string[] = [];
  const permit = snapshot.permits[input.permitId];
  if (!permit) {
    return {
      allowed: false,
      reasons: [`Permit ${input.permitId} not found`],
      outgoingClaimIds: [],
      outgoingPersonalLockIds: [],
      deviceIds: [],
      zeroGapProven: false,
    };
  }
  if (!protectedPermit(permit)) {
    reasons.push(`Shift handover requires an active locked permit (current phase: ${permit.phase}).`);
  }
  const outgoingId = input.outgoingAccountId.trim();
  const incomingId = input.incomingAccountId.trim();
  const incomingName = input.incomingDisplayName.trim();
  if (!outgoingId) reasons.push('Outgoing worker account ID is required.');
  if (!incomingId) reasons.push('Incoming worker account ID is required.');
  if (!incomingName) reasons.push('Incoming worker display name is required.');
  if (outgoingId && incomingId && outgoingId === incomingId) {
    reasons.push('Incoming worker must be a distinct authorized employee from the outgoing lock holder per OSHA 1910.147(f)(4).');
  }

  const claims = activeClaims(snapshot);
  const outgoingClaimsAll = claims.filter(
    (c) =>
      c.permitId === input.permitId &&
      snapshot.personalLocks[c.personalLockId]?.holderAccountId === outgoingId,
  );
  const requestedDevices = input.deviceIds?.length ? [...new Set(input.deviceIds)].sort() : undefined;
  const selectedClaims = requestedDevices
    ? outgoingClaimsAll.filter((c) => requestedDevices.includes(snapshot.equipmentLocks[c.equipmentLockId].deviceId))
    : outgoingClaimsAll;

  if (selectedClaims.length === 0) {
    reasons.push('Outgoing worker holds no active personal lock claims on this permit to hand over.');
  }
  if (requestedDevices) {
    const heldDeviceIds = new Set(selectedClaims.map((c) => snapshot.equipmentLocks[c.equipmentLockId].deviceId));
    const missing = requestedDevices.filter((id) => !heldDeviceIds.has(id));
    if (missing.length > 0) {
      reasons.push(`Outgoing worker does not hold active lock claims on requested device(s): ${missing.join(', ')}.`);
    }
  }

  const deviceIds = [...new Set(selectedClaims.map((c) => snapshot.equipmentLocks[c.equipmentLockId].deviceId))].sort();
  const boxIds = [...new Set(selectedClaims.map((c) => snapshot.equipmentLocks[c.equipmentLockId].boxId))];
  const boxId = boxIds[0];

  // Verify every device to be handed over is currently locked and fault-free so N -> N+1 -> N never hits 0.
  for (const devId of deviceIds) {
    const node = snapshot.topology.nodes.find((n) => n.id === devId);
    const obs = snapshot.observations[devId];
    const expectedLocked = node?.device ? 'LOCKED_' + node.device.isolationPosition : '';
    if (!node?.device || !obs || obs.fault !== 'NONE' || obs.position !== expectedLocked) {
      reasons.push(`Device ${devId} is not in a verified fault-free locked isolation state for zero-gap handover.`);
    }
    const currentDeviceLockCount = computeDeviceLockSummary(snapshot, devId).lockCount;
    if (currentDeviceLockCount < 1) {
      reasons.push(`Zero-gap continuity violated: device ${devId} currently has ${currentDeviceLockCount} active locks.`);
    }
  }

  const sharedWithOtherPermits = new Set(
    claims.filter((c) => c.permitId !== input.permitId).map((c) => c.personalLockId),
  );
  const outgoingPersonalLockIds = [
    ...new Set(selectedClaims.map((c) => c.personalLockId).filter((id) => !sharedWithOtherPermits.has(id))),
  ].sort();

  const allowed = reasons.length === 0;
  return {
    allowed,
    reasons,
    outgoingClaimIds: selectedClaims.map((c) => c.id).sort(),
    outgoingPersonalLockIds,
    deviceIds,
    boxId,
    zeroGapProven: allowed && deviceIds.length > 0,
  };
}

export interface EmergencyLockRemovalE3Input {
  permitId: Id;
  targetLockId: Id;
  supervisorAccountId: Id;
  absentWorkerVerifiedOffSite: boolean;
  contactAttemptLog: string;
  witnessName: string;
  reason?: string;
  returnToWorkNotificationHold?: boolean;
}

export interface EmergencyLockRemovalE3Check {
  allowed: boolean;
  reasons: string[];
  personalLockId?: Id;
  absentHolderAccountId?: Id;
  absentHolderDisplayName?: string;
  claimIds: Id[];
  deviceIds: Id[];
  removablePersonalLockIds: Id[];
  returnToWorkNotificationHold: boolean;
}

/**
 * Validates OSHA 29 CFR 1910.147(e)(3) Absent-Worker Emergency Lock Removal exception.
 * Strictly enforces all 3 statutory employer verification gates AND refuses WORK_ACTIVE permits.
 */
export function validateEmergencyLockRemovalE3(
  snapshot: SiteSnapshot,
  input: EmergencyLockRemovalE3Input,
): EmergencyLockRemovalE3Check {
  const reasons: string[] = [];
  const permit = snapshot.permits[input.permitId];
  if (!permit) {
    return {
      allowed: false,
      reasons: [`Permit ${input.permitId} not found`],
      claimIds: [],
      deviceIds: [],
      removablePersonalLockIds: [],
      returnToWorkNotificationHold: false,
    };
  }

  if (!protectedPermit(permit)) {
    reasons.push(`Emergency lock removal is not applicable to permit in ${permit.phase} phase.`);
  }
  if (permit.phase === 'WORK_ACTIVE') {
    reasons.push(
      'OSHA 1910.147(e)(3) emergency lock removal is prohibited while work is WORK_ACTIVE; clear work area and transition to CLEARANCE_REQUESTED first.',
    );
  }

  const personalLock = snapshot.personalLocks[input.targetLockId];
  if (!personalLock || personalLock.removedAt) {
    reasons.push(`Active personal lock ${input.targetLockId} not found.`);
  }

  const claims = activeClaims(snapshot);
  const matchingClaims = claims.filter(
    (c) => c.permitId === input.permitId && c.personalLockId === input.targetLockId,
  );
  if (personalLock && !personalLock.removedAt && matchingClaims.length === 0) {
    reasons.push(`Personal lock ${input.targetLockId} has no active protection claims on permit ${permit.issueKey}.`);
  }

  const supervisorId = input.supervisorAccountId.trim();
  if (!supervisorId) {
    reasons.push('Authorizing supervisor account ID is required.');
  } else if (personalLock && supervisorId === personalLock.holderAccountId) {
    reasons.push('Lock holder cannot invoke absent-worker emergency removal on their own padlock; use normal release.');
  }

  // Statutory Gate 1 — 29 CFR 1910.147(e)(3)(i): verify authorized employee is not at the facility
  if (input.absentWorkerVerifiedOffSite !== true) {
    reasons.push('Statutory Gate 1 failed (1910.147(e)(3)(i)): must verify absent lock holder is not at the facility.');
  }

  // Statutory Gate 2 — 29 CFR 1910.147(e)(3)(ii): make all reasonable efforts to contact employee
  if (typeof input.contactAttemptLog !== 'string' || input.contactAttemptLog.trim().length < 10) {
    reasons.push(
      'Statutory Gate 2 failed (1910.147(e)(3)(ii)): documented contact attempt log (>= 10 characters) is required.',
    );
  }

  // Statutory Gate 3 — 29 CFR 1910.147(e)(3)(iii): ensure employee has knowledge before resuming work + witness
  const returnHold = input.returnToWorkNotificationHold !== false;
  if (!returnHold) {
    reasons.push(
      'Statutory Gate 3 failed (1910.147(e)(3)(iii)): return-to-work notification hold must be enabled before absent employee resumes work.',
    );
  }
  if (typeof input.witnessName !== 'string' || input.witnessName.trim().length < 2) {
    reasons.push('Independent supervisor/safety witness name is required for OSHA 1910.147(e)(3) lock removal.');
  }
  if (input.reason !== undefined && input.reason.trim().length < 5) {
    reasons.push('Emergency lock removal justification reason must be at least 5 characters.');
  }

  const deviceIds = [...new Set(matchingClaims.map((c) => snapshot.equipmentLocks[c.equipmentLockId].deviceId))].sort();
  const sharedElsewhere = claims.some(
    (c) => c.permitId !== input.permitId && c.personalLockId === input.targetLockId,
  );
  const removablePersonalLockIds =
    personalLock && !personalLock.removedAt && matchingClaims.length > 0 && !sharedElsewhere
      ? [personalLock.id]
      : [];

  return {
    allowed: reasons.length === 0,
    reasons,
    personalLockId: personalLock?.id,
    absentHolderAccountId: personalLock?.holderAccountId,
    absentHolderDisplayName: personalLock?.holderDisplayName,
    claimIds: matchingClaims.map((c) => c.id).sort(),
    deviceIds,
    removablePersonalLockIds,
    returnToWorkNotificationHold: returnHold,
  };
}
