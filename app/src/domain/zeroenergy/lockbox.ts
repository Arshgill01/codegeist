import type { DeviceLockSummary, Id, SiteSnapshot } from './types';

export interface PersonalLockReleaseCheck {
  allowed: boolean;
  reasons: string[];
  personalLockIds: Id[];
  claimIds: Id[];
}

export function computeDeviceLockSummary(_snapshot: SiteSnapshot, _deviceId: Id): DeviceLockSummary {
  throw new Error('Not implemented: Wave 1A');
}

export function computeAllDeviceLocks(_snapshot: SiteSnapshot): Record<Id, DeviceLockSummary> {
  throw new Error('Not implemented: Wave 1A');
}

export function validatePersonalLockRelease(
  _snapshot: SiteSnapshot,
  _permitId: Id,
  _actorAccountId: Id,
): PersonalLockReleaseCheck {
  throw new Error('Not implemented: Wave 1A');
}

export function getDistinctActiveLockCountForPermit(_snapshot: SiteSnapshot, _permitId: Id): number {
  throw new Error('Not implemented: Wave 1A');
}
