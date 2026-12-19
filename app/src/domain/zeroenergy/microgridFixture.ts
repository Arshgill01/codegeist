import { computeTopologyHash } from './topology';
import type { FixtureBuildOptions, PresetPermitBlueprint } from './fixtures';
import type { SiteSnapshot, Topology } from './types';

/**
 * Wave 0 typed stub for Preset 3 (`microgrid-500` — Substation 500 Microgrid BESS + Solar PV
 * 480V->13.8kV Step-Up Backfeed). Full 22-node fixture is implemented in Wave 1A.
 */
export const MICROGRID_500_PERMIT_BLUEPRINTS: PresetPermitBlueprint[] = [];

export function buildMicrogrid500Fixture(options: FixtureBuildOptions): SiteSnapshot {
  const now = options.nowIso ?? new Date().toISOString();
  const coordinatorId = options.currentUser.accountId;
  const topology: Topology = {
    schemaVersion: 1,
    id: 'microgrid-500',
    name: 'Substation 500 — Utility Microgrid & BESS',
    revision: 1,
    verified: false,
    nodes: [
      {
        id: 'GRID-13K',
        label: '13.8kV Utility Grid Feed',
        kind: 'UTILITY_FEED',
        zoneIds: ['Z-SUB'],
        ports: [{ id: 'e', carrier: 'ELECTRICAL_480V' }],
        transfers: [],
        sourcePorts: ['e'],
        criticality: 0,
        layout: { x: 100, y: 120 },
      },
    ],
    edges: [],
    zones: [
      {
        id: 'Z-SUB',
        label: 'Substation 500 Yard',
        adjacentZoneIds: [],
        bounds: { x: 0, y: 0, width: 400, height: 620 },
      },
    ],
    residuals: [],
    meters: [],
  };

  return {
    siteId: options.siteId,
    projectKey: options.projectKey,
    isExample: true,
    revision: 1,
    stamp: 'seed-1',
    topology,
    topologyHash: computeTopologyHash(topology),
    observations: {},
    residuals: {},
    meters: {},
    permits: {},
    lockboxes: {
      'BOX-1': {
        id: 'BOX-1',
        label: topology.name,
        coordinatorId,
        equipmentLockIds: [],
        personalLockIds: [],
      },
    },
    equipmentLocks: {},
    personalLocks: {},
    claims: {},
    turnaroundAnchorIso: new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z',
  };
}
