import assert from 'node:assert/strict';
import test from 'node:test';
import { NeedsAuthenticationError } from '@forge/api';
import { GENESIS_HASH, hashCanonical, parseCanonicalDecimal } from '../src/domain/zeroenergy/canonical';
import type {
  AuditEventBody,
  DeviceLockSummary,
  Id,
  JiraPermitEntityProperty,
  NormalPhase,
  PermitEvaluation,
  ReachabilityResult,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  Topology,
} from '../src/domain/zeroenergy/types';
import {
  JiraAdapter,
  JiraHttpError,
  JiraRateLimitError,
  PERMIT_PROPERTY_KEY,
  isForgeAuthChallenge,
} from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import { projectPermitToJira } from '../src/jira/jiraProjectionService';
import {
  REDACTED_ISSUE_LABEL,
  REDACTED_WORKER_LABEL,
  redactDeviceLockSummaryForUser,
  redactSimulationForUser,
} from '../src/services/redactionService';
import {
  SafetyCommandError,
  SafetyCommandService,
} from '../src/services/safetyCommandService';
import type { SafetyEngineDeps } from '../src/services/safetyCommandService';
import {
  buildAuditEventRecord,
  computeAuditEventHash,
  verifyAuditChain,
} from '../src/storage/auditLedger';
import {
  MAX_PARTITION_BYTES,
  SafetyStore,
  SafetyStoreError,
} from '../src/storage/safetyStore';
import { InMemoryKvsDriver } from './helpers/inMemoryKvsDriver';

const FIXED_NOW = new Date('2026-12-18T10:00:00.000Z');

// --- Inline Test Fixtures & Deterministic Mock Engine (Standalone for Wave 1B) ---

function makeMiniTopology(): Topology {
  return {
    schemaVersion: 1,
    id: 'hall-4-mini',
    name: 'Hall 4 Mini Test Facility',
    revision: 1,
    verified: true,
    zones: [
      {
        id: 'Z-SWGR',
        label: '480V Switchgear',
        adjacentZoneIds: ['Z-COOL'],
        bounds: { x: 0, y: 0, width: 300, height: 200 },
      },
      {
        id: 'Z-COOL',
        label: 'Cooling Skid',
        adjacentZoneIds: ['Z-SWGR'],
        bounds: { x: 320, y: 0, width: 300, height: 200 },
      },
    ],
    nodes: [
      {
        id: 'UPS-B',
        label: 'UPS B',
        kind: 'UPS',
        zoneIds: ['Z-SWGR'],
        ports: [{ id: 'out', carrier: 'ELECTRICAL_480V' }],
        transfers: [],
        sourcePorts: ['out'],
        criticality: 10,
        layout: { x: 20, y: 50 },
      },
      {
        id: 'TB-1',
        label: 'Tie Breaker 1',
        kind: 'TIE_BREAKER',
        zoneIds: ['Z-SWGR'],
        ports: [
          { id: 'a', carrier: 'ELECTRICAL_480V' },
          { id: 'b', carrier: 'ELECTRICAL_480V' },
        ],
        transfers: [{ id: 't-tb1', from: 'a', to: 'b', direction: 'BOTH', kind: 'SWITCH' }],
        device: {
          lockable: true,
          isolationPosition: 'OPEN',
          approvedIsolationDevice: true,
          procedureId: 'PROC-TB1',
        },
        sourcePorts: [],
        criticality: 5,
        layout: { x: 120, y: 50 },
      },
      {
        id: 'QA',
        label: 'Breaker QA',
        kind: 'BREAKER',
        zoneIds: ['Z-SWGR'],
        ports: [
          { id: 'in', carrier: 'ELECTRICAL_480V' },
          { id: 'out', carrier: 'ELECTRICAL_480V' },
        ],
        transfers: [{ id: 't-qa', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }],
        device: {
          lockable: true,
          isolationPosition: 'OPEN',
          approvedIsolationDevice: true,
          procedureId: 'PROC-QA',
        },
        sourcePorts: [],
        criticality: 5,
        layout: { x: 120, y: 120 },
      },
      {
        id: 'P-201',
        label: 'CDU Pump P-201',
        kind: 'PUMP',
        zoneIds: ['Z-COOL'],
        ports: [
          { id: 'pwr', carrier: 'ELECTRICAL_480V' },
          { id: 'glycol', carrier: 'PRESSURIZED_GLYCOL' },
        ],
        transfers: [],
        sourcePorts: [],
        criticality: 8,
        layout: { x: 420, y: 80 },
      },
      {
        id: 'A4',
        label: 'Glycol Accumulator A4',
        kind: 'ACCUMULATOR',
        zoneIds: ['Z-COOL'],
        ports: [{ id: 'out', carrier: 'PRESSURIZED_GLYCOL' }],
        transfers: [],
        sourcePorts: [],
        criticality: 4,
        layout: { x: 420, y: 150 },
      },
      {
        id: 'BV4',
        label: 'Bleed Valve BV4',
        kind: 'BLEED_VALVE',
        zoneIds: ['Z-COOL'],
        ports: [{ id: 'in', carrier: 'PRESSURIZED_GLYCOL' }],
        transfers: [],
        device: {
          lockable: false,
          isolationPosition: 'OPEN',
          approvedIsolationDevice: false,
          procedureId: 'PROC-BV4',
        },
        sourcePorts: [],
        criticality: 1,
        layout: { x: 520, y: 150 },
      },
    ],
    edges: [
      {
        id: 'e1',
        from: { nodeId: 'UPS-B', portId: 'out' },
        to: { nodeId: 'TB-1', portId: 'b' },
        type: 'ELECTRICAL_480V',
        carrier: 'ELECTRICAL_480V',
        direction: 'BOTH',
      },
      {
        id: 'e2',
        from: { nodeId: 'TB-1', portId: 'a' },
        to: { nodeId: 'P-201', portId: 'pwr' },
        type: 'ELECTRICAL_480V',
        carrier: 'ELECTRICAL_480V',
        direction: 'BOTH',
      },
      {
        id: 'e3',
        from: { nodeId: 'A4', portId: 'out' },
        to: { nodeId: 'P-201', portId: 'glycol' },
        type: 'STORED_RESIDUAL',
        carrier: 'PRESSURIZED_GLYCOL',
        direction: 'FORWARD',
      },
    ],
    residuals: [
      {
        id: 'RES-A4',
        label: 'A4 Pressurized Glycol Accumulator',
        reservoir: { nodeId: 'A4', portId: 'out' },
        exposedPorts: [{ nodeId: 'P-201', portId: 'glycol' }],
        bleedDeviceIds: ['BV4'],
        meterIds: ['MG'],
        nominalReading: '185.0',
        unit: 'PSI',
        dischargeProcedureId: 'PROC-BLEED-A4',
        reaccumulationPossible: true,
      },
    ],
    meters: [
      {
        id: 'ME',
        nodeId: 'P-201',
        label: 'P-201 480V Voltmeter',
        covers: [{ nodeId: 'P-201', portId: 'pwr' }],
        unit: 'V',
        precision: 1,
        procedureId: 'PROC-MTR-E',
        maximumAgeSeconds: 3600,
      },
      {
        id: 'MG',
        nodeId: 'A4',
        label: 'A4 Glycol Pressure Gauge',
        covers: [{ nodeId: 'P-201', portId: 'glycol' }],
        unit: 'PSI',
        precision: 1,
        procedureId: 'PROC-MTR-G',
        maximumAgeSeconds: 3600,
      },
    ],
  };
}

function makeMiniSnapshot(siteId = 'site-hall4'): SiteSnapshot {
  const topology = makeMiniTopology();
  const topologyHash = hashCanonical(topology);
  return {
    siteId,
    projectKey: 'DC',
    isExample: true,
    revision: 1,
    stamp: 'r1-initial',
    topologyHash,
    topology,
    observations: {
      'TB-1': {
        deviceId: 'TB-1',
        position: 'LOCKED_OPEN',
        fault: 'NONE',
        observedAt: FIXED_NOW.toISOString(),
        observedBy: 'user-current',
        revision: 1,
      },
      QA: {
        deviceId: 'QA',
        position: 'LOCKED_OPEN',
        fault: 'NONE',
        observedAt: FIXED_NOW.toISOString(),
        observedBy: 'user-current',
        revision: 1,
      },
      BV4: {
        deviceId: 'BV4',
        position: 'CLOSED',
        fault: 'NONE',
        observedAt: FIXED_NOW.toISOString(),
        observedBy: 'user-current',
        revision: 1,
      },
    },
    residuals: {
      'RES-A4': {
        residualId: 'RES-A4',
        energizedLatch: true,
        dischargeEpoch: 1,
      },
    },
    meters: {},
    permits: {
      'PRM-101': {
        id: 'PRM-101',
        jiraIssueId: '10001',
        issueKey: 'DC-101',
        summary: 'Bus-A Maintenance',
        isExample: true,
        phase: 'WORK_ACTIVE',
        holds: [],
        scope: {
          targetNodeId: 'P-201',
          protectedPorts: [{ nodeId: 'P-201', portId: 'pwr' }],
          mandatoryDeviceIds: ['TB-1', 'QA'],
          requiredMeterIds: ['ME'],
          residualIds: [],
          zoneIds: ['Z-SWGR'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'PROC-101',
        },
        schedule: {
          durationMinutes: 120,
          releaseMinute: 0,
          deadlineMinute: 480,
          proposedStart: 0,
          fixedStart: 0,
          prerequisites: [],
        },
        coordinatorId: 'user-alice',
        authorizedWorkerIds: ['user-alice'],
        isolationRequirements: [
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
      'PRM-102': {
        id: 'PRM-102',
        jiraIssueId: '10002',
        issueKey: 'DC-102',
        summary: 'P-201 Seal Swap & Coolant Opening',
        isExample: true,
        phase: 'ISOLATION_LOCKED',
        holds: [],
        scope: {
          targetNodeId: 'P-201',
          protectedPorts: [
            { nodeId: 'P-201', portId: 'pwr' },
            { nodeId: 'P-201', portId: 'glycol' },
          ],
          mandatoryDeviceIds: ['TB-1', 'QA'],
          requiredMeterIds: ['ME', 'MG'],
          residualIds: ['RES-A4'],
          zoneIds: ['Z-COOL'],
          hazards: ['PRESSURIZED_OPENING'],
          procedureId: 'PROC-102',
        },
        schedule: {
          durationMinutes: 120,
          releaseMinute: 0,
          deadlineMinute: 480,
          proposedStart: 60,
          fixedStart: 60,
          prerequisites: [],
        },
        coordinatorId: 'user-current',
        authorizedWorkerIds: ['user-current'],
        isolationRequirements: [
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
      'PRM-103': {
        id: 'PRM-103',
        jiraIssueId: '10003',
        issueKey: 'DC-103',
        summary: 'PDU-A Feeder Work',
        isExample: true,
        phase: 'WORK_ACTIVE',
        holds: [],
        scope: {
          targetNodeId: 'P-201',
          protectedPorts: [{ nodeId: 'P-201', portId: 'pwr' }],
          mandatoryDeviceIds: ['TB-1'],
          requiredMeterIds: ['ME'],
          residualIds: [],
          zoneIds: ['Z-SWGR'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'PROC-103',
        },
        schedule: {
          durationMinutes: 60,
          releaseMinute: 0,
          deadlineMinute: 480,
          proposedStart: 90,
          prerequisites: ['PRM-101'],
        },
        coordinatorId: 'user-maya',
        authorizedWorkerIds: ['user-maya'],
        isolationRequirements: [{ deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' }],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
    },
    lockboxes: {
      'LB-1': {
        id: 'LB-1',
        label: 'Hall 4 Group Lockbox',
        coordinatorId: 'user-current',
        equipmentLockIds: ['EQ-TB1', 'EQ-QA'],
        personalLockIds: ['PL-ALICE', 'PL-CURRENT', 'PL-MAYA'],
      },
    },
    equipmentLocks: {
      'EQ-TB1': {
        id: 'EQ-TB1',
        deviceId: 'TB-1',
        securedPosition: 'OPEN',
        boxId: 'LB-1',
        appliedBy: 'user-alice',
        appliedAt: FIXED_NOW.toISOString(),
      },
      'EQ-QA': {
        id: 'EQ-QA',
        deviceId: 'QA',
        securedPosition: 'OPEN',
        boxId: 'LB-1',
        appliedBy: 'user-alice',
        appliedAt: FIXED_NOW.toISOString(),
      },
    },
    personalLocks: {
      'PL-ALICE': {
        id: 'PL-ALICE',
        serial: 'ZE-ALICE1',
        holderAccountId: 'user-alice',
        holderDisplayName: 'Alice Chen',
        boxId: 'LB-1',
        appliedAt: FIXED_NOW.toISOString(),
      },
      'PL-CURRENT': {
        id: 'PL-CURRENT',
        serial: 'ZE-CURR01',
        holderAccountId: 'user-current',
        holderDisplayName: 'Current Operator',
        boxId: 'LB-1',
        appliedAt: FIXED_NOW.toISOString(),
      },
      'PL-MAYA': {
        id: 'PL-MAYA',
        serial: 'ZE-MAYA01',
        holderAccountId: 'user-maya',
        holderDisplayName: 'Maya Patel',
        boxId: 'LB-1',
        appliedAt: FIXED_NOW.toISOString(),
      },
    },
    claims: {
      'CLM-101-TB1': {
        id: 'CLM-101-TB1',
        permitId: 'PRM-101',
        equipmentLockId: 'EQ-TB1',
        personalLockId: 'PL-ALICE',
        workerAccountId: 'user-alice',
      },
      'CLM-102-TB1': {
        id: 'CLM-102-TB1',
        permitId: 'PRM-102',
        equipmentLockId: 'EQ-TB1',
        personalLockId: 'PL-CURRENT',
        workerAccountId: 'user-current',
      },
      'CLM-103-TB1': {
        id: 'CLM-103-TB1',
        permitId: 'PRM-103',
        equipmentLockId: 'EQ-TB1',
        personalLockId: 'PL-MAYA',
        workerAccountId: 'user-maya',
      },
    },
    turnaroundAnchorIso: '2026-12-18T08:00:00.000Z',
  };
}

function makeMockEngine(overrides: Partial<SafetyEngineDeps> = {}): SafetyEngineDeps {
  const computeDeviceLockSummaryFn = (snapshot: SiteSnapshot, deviceId: Id): DeviceLockSummary => {
    const activeClaims = Object.values(snapshot.claims).filter((c) => {
      if (c.releasedAt) return false;
      const el = snapshot.equipmentLocks[c.equipmentLockId];
      const pl = snapshot.personalLocks[c.personalLockId];
      return Boolean(el && !el.removedAt && el.deviceId === deviceId && pl && !pl.removedAt);
    });

    const permitIds = [...new Set(activeClaims.map((c) => c.permitId))].sort();
    const issueKeys = permitIds.map((pid) => snapshot.permits[pid]?.issueKey ?? pid);
    const byPersonalLock = new Map<
      Id,
      {
        lockId: Id;
        serial: string;
        holderAccountId: Id;
        holderDisplayName: string;
        permitIds: Set<Id>;
        issueKeys: Set<string>;
      }
    >();

    for (const c of activeClaims) {
      const pl = snapshot.personalLocks[c.personalLockId];
      if (!pl) continue;
      let entry = byPersonalLock.get(pl.id);
      if (!entry) {
        entry = {
          lockId: pl.id,
          serial: pl.serial,
          holderAccountId: pl.holderAccountId,
          holderDisplayName: pl.holderDisplayName,
          permitIds: new Set(),
          issueKeys: new Set(),
        };
        byPersonalLock.set(pl.id, entry);
      }
      entry.permitIds.add(c.permitId);
      entry.issueKeys.add(snapshot.permits[c.permitId]?.issueKey ?? c.permitId);
    }

    const activePersonalLocks = [...byPersonalLock.values()].map((e) => ({
      lockId: e.lockId,
      serial: e.serial,
      holderAccountId: e.holderAccountId,
      holderDisplayName: e.holderDisplayName,
      permitIds: [...e.permitIds].sort(),
      issueKeys: [...e.issueKeys].sort(),
    }));

    return {
      deviceId,
      lockCount: activePersonalLocks.length,
      activePermitIds: permitIds,
      activeIssueKeys: issueKeys,
      activePersonalLocks,
      canReleaseEquipmentLock: activePersonalLocks.length === 0 && permitIds.length === 0,
      releaseBlockReasons:
        activePersonalLocks.length > 0
          ? [
              `Device ${deviceId} protected by ${activePersonalLocks.length} lock(s) on ${issueKeys.join(', ')}`,
            ]
          : [],
    };
  };

  const computeAllDeviceLocksFn = (snapshot: SiteSnapshot): Record<Id, DeviceLockSummary> => {
    const out: Record<Id, DeviceLockSummary> = {};
    for (const node of snapshot.topology.nodes) {
      if (node.device) {
        out[node.id] = computeDeviceLockSummaryFn(snapshot, node.id);
      }
    }
    return out;
  };

  const evaluatePermitFn = (snapshot: SiteSnapshot, permitId: Id): PermitEvaluation => {
    const permit = snapshot.permits[permitId];
    if (!permit) {
      throw new Error(`Unknown permit ${permitId}`);
    }
    const activeClaims = Object.values(snapshot.claims).filter(
      (c) => c.permitId === permitId && !c.releasedAt && !snapshot.personalLocks[c.personalLockId]?.removedAt,
    );
    const lockCount = new Set(activeClaims.map((c) => c.personalLockId)).size;

    const unresolvedResidualIds = permit.scope.residualIds.filter(
      (rid) => snapshot.residuals[rid]?.energizedLatch !== false,
    );
    const missingMeterIds = permit.scope.requiredMeterIds.filter((mid) => {
      const entries = snapshot.meters[mid] ?? [];
      return !entries.some(
        (e) =>
          e.isolationEpoch === permit.isolationEpoch &&
          e.topologyHash === snapshot.topologyHash &&
          parseCanonicalDecimal(e.reading)?.isExactZero === true,
      );
    });

    const hasBackfeed = permit.holds.includes('BACKFEED_BLOCKED');
    const hasUnknown = permit.holds.includes('UNKNOWN_UNVERIFIED');
    const effectiveState = hasBackfeed
      ? 'BACKFEED_BLOCKED'
      : hasUnknown
        ? 'UNKNOWN_UNVERIFIED'
        : permit.phase;

    const zeroEnergyVerified =
      !hasBackfeed &&
      !hasUnknown &&
      unresolvedResidualIds.length === 0 &&
      missingMeterIds.length === 0 &&
      (permit.phase === 'ZERO_ENERGY_VERIFIED' || permit.phase === 'WORK_ACTIVE');

    const canVerify =
      !hasBackfeed && !hasUnknown && unresolvedResidualIds.length === 0 && missingMeterIds.length === 0;

    const canTransitionTo: Record<NormalPhase, { allowed: boolean; reasons: string[] }> = {
      DRAFT: { allowed: false, reasons: ['Cannot revert to DRAFT'] },
      ISOLATION_LOCKED: { allowed: permit.phase === 'DRAFT', reasons: [] },
      ZERO_ENERGY_VERIFIED: {
        allowed: canVerify && permit.phase === 'ISOLATION_LOCKED',
        reasons: canVerify ? [] : ['Residual or meter evidence incomplete'],
      },
      WORK_ACTIVE: {
        allowed: permit.phase === 'ZERO_ENERGY_VERIFIED' && zeroEnergyVerified,
        reasons:
          permit.phase === 'ZERO_ENERGY_VERIFIED'
            ? []
            : ['OSHA 1910.147 forbids skipping ZERO_ENERGY_VERIFIED'],
      },
      CLEARANCE_REQUESTED: {
        allowed: permit.phase === 'WORK_ACTIVE',
        reasons: [],
      },
      RESTORED: {
        allowed: permit.phase === 'CLEARANCE_REQUESTED' && lockCount === 0,
        reasons: lockCount > 0 ? [`${lockCount} personal lock(s) still affixed`] : [],
      },
    };

    const blockingReasons: string[] = [];
    if (hasBackfeed) blockingReasons.push('Active multi-hop backfeed hazard');
    if (unresolvedResidualIds.length > 0) {
      blockingReasons.push(`Unresolved residual(s): ${unresolvedResidualIds.join(', ')}`);
    }
    if (missingMeterIds.length > 0) {
      blockingReasons.push(`Missing zero-energy meter reading(s): ${missingMeterIds.join(', ')}`);
    }

    return {
      permitId,
      jiraIssueId: permit.jiraIssueId,
      issueKey: permit.issueKey,
      effectiveState,
      zeroEnergyVerified,
      lockCount,
      backfeedCount: hasBackfeed ? 1 : 0,
      hasActiveHazard: hasBackfeed || unresolvedResidualIds.length > 0,
      missingIsolators: [],
      unresolvedResidualIds,
      missingMeterIds,
      backfeedWitnesses: hasBackfeed
        ? [
            {
              source: { nodeId: 'UPS-B', portId: 'out' },
              target: { nodeId: 'P-201', portId: 'pwr' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e1', 'e2'],
              transferIds: ['t-tb1'],
              nodeIds: ['UPS-B', 'TB-1', 'P-201'],
              uncertainDeviceIds: [],
              physicalHops: 2,
              topologyHash: snapshot.topologyHash,
              snapshotRevision: snapshot.revision,
            },
          ]
        : [],
      blockingReasons,
      canTransitionTo,
    };
  };

  const emptyReachability = (mode: 'OBSERVED' | 'PROOF'): ReachabilityResult => ({
    mode,
    status: 'COMPLETE',
    energizedPorts: [],
    energizedNodeIds: [],
    energizedEdgeIds: [],
    witnesses: [],
    unresolvedResidualIds: [],
    unknownDeviceIds: [],
    witnessEnumerationComplete: true,
  });

  const base: SafetyEngineDeps = {
    computeTopologyHash: (t) => hashCanonical(t),
    validateTopology: (input) => ({ ok: true, topology: input as Topology }),
    parseTopologyJson: (text) => ({ ok: true, topology: JSON.parse(text) as Topology }),
    serializeTopologyJson: (t) => JSON.stringify(t, null, 2),
    parseTopologyCsv: () => ({ ok: true, topology: makeMiniTopology() }),
    serializeTopologyCsv: (t) => `record,id,payload\nMETA,${t.id},"{}"`,
    evaluateReachability: (_s, mode) => emptyReachability(mode),
    formatWitnessPath: (w) => w.nodeIds.join(' → '),
    computeMinimumIsolation: (snapshot, targetNodeId) => ({
      status: 'OPTIMAL',
      targetNodeId,
      isolators: [
        { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
      ],
      dischargeRequirements: [{ deviceId: 'BV4', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }],
      meterIds: ['ME', 'MG'],
      existingSharedDeviceIds: ['TB-1'],
      affectedLoadIds: [],
      lostRedundancyIds: [],
      blockingWitnesses: [],
      examinedCandidates: 4,
      optimalityProven: true,
      topologyHash: snapshot.topologyHash,
      snapshotRevision: snapshot.revision,
    }),
    simulateSwitchAction: (snapshot, actions) => ({
      decision: 'BLOCKED',
      requestedActions: actions,
      newlyEnergized: [{ nodeId: 'P-201', portId: 'pwr' }],
      newlyDeenergized: [],
      newlyAddedSourcePorts: [],
      newlyExposedPermits: Object.values(snapshot.permits).map((p) => ({
        permitId: p.id,
        jiraIssueId: p.jiraIssueId,
        issueKey: p.issueKey,
        lockIds: ['EQ-TB1'],
        holderAccountIds: [...p.authorizedWorkerIds],
        holderDisplayNames: p.authorizedWorkerIds.map((uid) =>
          uid === 'user-alice' ? 'Alice Chen' : uid === 'user-maya' ? 'Maya Patel' : 'Current Operator',
        ),
        witnesses: [
          {
            source: { nodeId: 'UPS-B', portId: 'out' },
            target: { nodeId: 'P-201', portId: 'pwr' },
            carrier: 'ELECTRICAL_480V',
            physicalEdgeIds: ['e1', 'e2'],
            transferIds: ['t-tb1'],
            nodeIds: ['UPS-B', 'TB-1', 'P-201'],
            uncertainDeviceIds: [],
            physicalHops: 2,
            topologyHash: snapshot.topologyHash,
            snapshotRevision: snapshot.revision,
          },
        ],
        reasons: [`Backfeed exposes ${p.issueKey}`],
      })),
      allBlockingPermits: Object.values(snapshot.permits).map((p) => ({
        permitId: p.id,
        jiraIssueId: p.jiraIssueId,
        issueKey: p.issueKey,
        lockIds: ['EQ-TB1'],
        holderAccountIds: [...p.authorizedWorkerIds],
        holderDisplayNames: p.authorizedWorkerIds.map((uid) =>
          uid === 'user-alice' ? 'Alice Chen' : uid === 'user-maya' ? 'Maya Patel' : 'Current Operator',
        ),
        witnesses: [
          {
            source: { nodeId: 'UPS-B', portId: 'out' },
            target: { nodeId: 'P-201', portId: 'pwr' },
            carrier: 'ELECTRICAL_480V',
            physicalEdgeIds: ['e1', 'e2'],
            transferIds: ['t-tb1'],
            nodeIds: ['UPS-B', 'TB-1', 'P-201'],
            uncertainDeviceIds: [],
            physicalHops: 2,
            topologyHash: snapshot.topologyHash,
            snapshotRevision: snapshot.revision,
          },
        ],
        reasons: [`Backfeed exposes ${p.issueKey}`],
      })),
      residualsRecharged: [],
      conflictingLockIds: ['EQ-TB1'],
      snapshotRevision: snapshot.revision,
    }),
    evaluateAndRepairSimops: (snapshot): SimopsPlan => {
      const p103 = snapshot.permits['PRM-103'];
      const hasConflict = Boolean(p103 && p103.schedule.proposedStart < 120);
      return {
        status: 'OPTIMAL',
        initialConflicts: hasConflict
          ? [
              {
                permitA: 'PRM-101',
                permitB: 'PRM-103',
                issueKeyA: 'DC-101',
                issueKeyB: 'DC-103',
                kind: 'PREREQUISITE',
                reason: 'DC-103 starts before prerequisite DC-101 ends',
              },
            ]
          : [],
        repairedConflicts: [],
        before: Object.values(snapshot.permits).map((p) => ({
          permitId: p.id,
          issueKey: p.issueKey,
          startMinute: p.schedule.proposedStart,
          endMinute: p.schedule.proposedStart + p.schedule.durationMinutes,
          proposedStartMinute: p.schedule.proposedStart,
          fixed: p.schedule.fixedStart !== undefined,
        })),
        after: Object.values(snapshot.permits).map((p) => {
          const start = p.id === 'PRM-103' ? 180 : p.schedule.proposedStart;
          return {
            permitId: p.id,
            issueKey: p.issueKey,
            startMinute: start,
            endMinute: start + p.schedule.durationMinutes,
            proposedStartMinute: p.schedule.proposedStart,
            fixed: p.schedule.fixedStart !== undefined,
          };
        }),
        initialMakespanMinutes: 180,
        optimalMakespanMinutes: 240,
        totalDisplacementMinutes: hasConflict ? 90 : 0,
        examinedBranches: 2,
      };
    },
    evaluatePermit: evaluatePermitFn,
    evaluateAllPermits: (snapshot) => {
      const out: Record<Id, PermitEvaluation> = {};
      for (const pid of Object.keys(snapshot.permits)) {
        out[pid] = evaluatePermitFn(snapshot, pid);
      }
      return out;
    },
    buildPermitEntityProperty: (snapshot, evaluation, auditHash, nowIso): JiraPermitEntityProperty => ({
      schemaVersion: 1,
      siteId: snapshot.siteId,
      permitId: evaluation.permitId,
      equipmentId: snapshot.permits[evaluation.permitId]?.scope.targetNodeId ?? 'P-201',
      zoneId: snapshot.permits[evaluation.permitId]?.scope.zoneIds[0] ?? 'Z-COOL',
      permitState: evaluation.effectiveState,
      zeroEnergyVerified: evaluation.zeroEnergyVerified ? 'true' : 'false',
      lockCount: evaluation.lockCount,
      backfeedCount: evaluation.backfeedCount,
      hasActiveHazard: evaluation.hasActiveHazard ? 'true' : 'false',
      snapshotRevision: snapshot.revision,
      auditHash,
      updatedAt: nowIso,
    }),
    computeDeviceLockSummary: computeDeviceLockSummaryFn,
    computeAllDeviceLocks: computeAllDeviceLocksFn,
    validatePersonalLockRelease: (snapshot, permitId, actorAccountId) => {
      const ownedClaims = Object.values(snapshot.claims).filter(
        (c) => !c.releasedAt && c.permitId === permitId && c.workerAccountId === actorAccountId,
      );
      if (ownedClaims.length === 0) {
        return {
          allowed: false,
          reasons: [
            `OSHA 1910.147(e)(3): ${actorAccountId} holds no active personal padlock on permit ${permitId}`,
          ],
          personalLockIds: [],
          claimIds: [],
        };
      }
      return {
        allowed: true,
        reasons: [],
        personalLockIds: [...new Set(ownedClaims.map((c) => c.personalLockId))],
        claimIds: ownedClaims.map((c) => c.id),
      };
    },
    getDistinctActiveLockCountForPermit: (snapshot, permitId) =>
      new Set(
        Object.values(snapshot.claims)
          .filter((c) => c.permitId === permitId && !c.releasedAt)
          .map((c) => c.personalLockId),
      ).size,
    buildHall4Fixture: (opts) => {
      const snap = makeMiniSnapshot(opts.siteId);
      snap.projectKey = opts.projectKey;
      if (opts.jiraIssues) {
        for (const ji of opts.jiraIssues) {
          if (snap.permits[ji.permitId]) {
            snap.permits[ji.permitId].jiraIssueId = ji.jiraIssueId;
            snap.permits[ji.permitId].issueKey = ji.issueKey;
          }
        }
      }
      return snap;
    },
    buildProcess200Fixture: (opts) => {
      const snap = makeMiniSnapshot(opts.siteId);
      snap.projectKey = opts.projectKey;
      return snap;
    },
    presetPermitBlueprints: {
      'hall-4': [
        {
          permitId: 'PRM-101',
          defaultIssueKey: 'DC-101',
          summary: '[ZeroEnergy Example] Bus-A Maintenance',
          description: 'Maintenance permit on Bus-A',
          targetNodeId: 'P-201',
          zoneId: 'Z-SWGR',
        },
        {
          permitId: 'PRM-102',
          defaultIssueKey: 'DC-102',
          summary: '[ZeroEnergy Example] P-201 Seal Swap',
          description: 'Maintenance permit on P-201',
          targetNodeId: 'P-201',
          zoneId: 'Z-COOL',
        },
        {
          permitId: 'PRM-103',
          defaultIssueKey: 'DC-103',
          summary: '[ZeroEnergy Example] PDU-A Feeder Work',
          description: 'Maintenance permit on PDU-A',
          targetNodeId: 'P-201',
          zoneId: 'Z-SWGR',
        },
      ],
      'process-200': [],
    },
  };

  return { ...base, ...overrides };
}

function makeJsonResponse(
  status: number,
  body: unknown,
  headersMap: Record<string, string> = {},
): JiraHttpResponse {
  const lowerHeaders = new Map<string, string>(
    Object.entries(headersMap).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : status === 204 ? 'No Content' : 'Error',
    headers: {
      get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null,
    },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body ?? '')),
  };
}

interface MockJiraState {
  currentUser: { accountId: string; displayName: string };
  issues: Map<
    string,
    {
      id: string;
      key: string;
      summary: string;
      statusName: string;
      statusCategoryKey: string;
      accessible: boolean;
      errorCode?: 403 | 404;
      subtasks?: unknown[];
      issuelinks?: unknown[];
      duedate?: string | null;
      property?: JiraPermitEntityProperty;
    }
  >;
  deletedIssueIds: string[];
  deletedProperties: string[];
  updatedDueDates: Array<{ id: string; dueDate: string }>;
  putPropertyCalls: Array<{ id: string; value: JiraPermitEntityProperty }>;
  totalRequests: number;
  failPropertyPutStatus?: number;
  throwAuthChallenge?: boolean;
  rateLimitRetryAfter?: string;
}

function makeMockJira(initial?: Partial<MockJiraState>): {
  adapter: JiraAdapter;
  state: MockJiraState;
} {
  const state: MockJiraState = {
    currentUser: { accountId: 'user-current', displayName: 'Current Operator' },
    issues: new Map([
      [
        '10001',
        {
          id: '10001',
          key: 'DC-101',
          summary: 'Bus-A Maintenance',
          statusName: 'In Progress',
          statusCategoryKey: 'indeterminate',
          accessible: true,
        },
      ],
      [
        '10002',
        {
          id: '10002',
          key: 'DC-102',
          summary: 'P-201 Seal Swap',
          statusName: 'To Do',
          statusCategoryKey: 'new',
          accessible: true,
        },
      ],
      [
        '10003',
        {
          id: '10003',
          key: 'DC-103',
          summary: 'PDU-A Feeder Work',
          statusName: 'In Progress',
          statusCategoryKey: 'indeterminate',
          accessible: true,
        },
      ],
    ]),
    deletedIssueIds: [],
    deletedProperties: [],
    updatedDueDates: [],
    putPropertyCalls: [],
    totalRequests: 0,
    ...initial,
  };

  let nextCreatedId = 20001;

  const findIssue = (idOrKey: string) => {
    if (state.issues.has(idOrKey)) return state.issues.get(idOrKey);
    for (const issue of state.issues.values()) {
      if (issue.key === idOrKey) return issue;
    }
    return undefined;
  };

  const driver = async (req: JiraHttpRequest): Promise<JiraHttpResponse> => {
    state.totalRequests += 1;

    if (state.throwAuthChallenge) {
      throw new NeedsAuthenticationError('NEEDS_AUTHENTICATION_ERR: OAuth consent required', 'jira');
    }

    if (state.rateLimitRetryAfter !== undefined) {
      return makeJsonResponse(429, { message: 'Rate limited' }, { 'Retry-After': state.rateLimitRetryAfter });
    }

    const method = (req.method ?? 'GET').toUpperCase();
    const pathOnly = req.path.split('?')[0];

    if (pathOnly === '/rest/api/3/myself' && method === 'GET') {
      return makeJsonResponse(200, state.currentUser);
    }

    if (pathOnly === '/rest/api/3/issue/bulkfetch' && method === 'POST') {
      const parsed = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const issues: unknown[] = [];
      const issueErrors: unknown[] = [];
      for (const reqId of parsed.issueIdsOrKeys ?? []) {
        const found = findIssue(reqId);
        if (found && found.accessible) {
          issues.push({
            id: found.id,
            key: found.key,
            fields: {
              summary: found.summary,
              status: {
                name: found.statusName,
                statusCategory: { key: found.statusCategoryKey },
              },
              duedate: found.duedate ?? null,
              subtasks: found.subtasks ?? [],
              issuelinks: found.issuelinks ?? [],
            },
          });
        } else {
          issueErrors.push({
            issueIdOrKey: reqId,
            status: found?.errorCode ?? 404,
          });
        }
      }
      return makeJsonResponse(200, { issues, issueErrors });
    }

    if (pathOnly === '/rest/api/3/issue' && method === 'POST') {
      const parsed = JSON.parse(req.body ?? '{}') as {
        fields: { project: { key: string }; summary: string };
        properties?: Array<{ key: string; value: JiraPermitEntityProperty }>;
      };
      const id = String(nextCreatedId++);
      const key = `${parsed.fields.project.key}-${id.slice(-3)}`;
      const prop = parsed.properties?.find((p) => p.key === PERMIT_PROPERTY_KEY)?.value;
      state.issues.set(id, {
        id,
        key,
        summary: parsed.fields.summary,
        statusName: 'To Do',
        statusCategoryKey: 'new',
        accessible: true,
        property: prop,
      });
      return makeJsonResponse(201, { id, key });
    }

    const propMatch = pathOnly.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/(.+)$/);
    if (propMatch) {
      const [, issueIdOrKey, propKey] = propMatch;
      const found = findIssue(issueIdOrKey);
      if (!found) return makeJsonResponse(404, { errorMessages: ['Issue not found'] });
      if (!found.accessible) return makeJsonResponse(found.errorCode ?? 403, { errorMessages: ['Forbidden'] });

      if (propKey === PERMIT_PROPERTY_KEY) {
        if (method === 'GET') {
          if (!found.property) return makeJsonResponse(404, { errorMessages: ['Property not found'] });
          return makeJsonResponse(200, { key: propKey, value: found.property });
        }
        if (method === 'PUT') {
          if (state.failPropertyPutStatus) {
            return makeJsonResponse(state.failPropertyPutStatus, { errorMessages: ['Simulated Jira write error'] });
          }
          const value = JSON.parse(req.body ?? '{}') as JiraPermitEntityProperty;
          found.property = value;
          state.putPropertyCalls.push({ id: found.id, value });
          return makeJsonResponse(200, {});
        }
        if (method === 'DELETE') {
          found.property = undefined;
          state.deletedProperties.push(found.id);
          return makeJsonResponse(204, null);
        }
      }
    }

    const issueMatch = pathOnly.match(/^\/rest\/api\/3\/issue\/([^/]+)$/);
    if (issueMatch) {
      const [, issueIdOrKey] = issueMatch;
      const found = findIssue(issueIdOrKey);
      if (!found) return makeJsonResponse(404, { errorMessages: ['Not found'] });
      if (!found.accessible) return makeJsonResponse(found.errorCode ?? 403, { errorMessages: ['Forbidden'] });

      if (method === 'GET') {
        return makeJsonResponse(200, {
          id: found.id,
          key: found.key,
          fields: {
            summary: found.summary,
            status: {
              name: found.statusName,
              statusCategory: { key: found.statusCategoryKey },
            },
            duedate: found.duedate ?? null,
          },
        });
      }
      if (method === 'PUT') {
        const parsed = JSON.parse(req.body ?? '{}') as { fields?: { duedate?: string } };
        if (parsed.fields?.duedate) {
          found.duedate = parsed.fields.duedate;
          state.updatedDueDates.push({ id: found.id, dueDate: parsed.fields.duedate });
        }
        return makeJsonResponse(204, null);
      }
      if (method === 'DELETE') {
        state.issues.delete(found.id);
        state.deletedIssueIds.push(found.id);
        return makeJsonResponse(204, null);
      }
    }

    return makeJsonResponse(404, { errorMessages: [`Unhandled mock path: ${method} ${req.path}`] });
  };

  return { adapter: new JiraAdapter(driver), state };
}

// =============================================================================
// 1. TAMPER-EVIDENT AUDIT LEDGER TESTS
// =============================================================================

test('Ledger: SHA-256 chain builds from GENESIS_HASH and detects tamper, delete, insert, reorder, broken link, and head mismatch', () => {
  const makeBody = (seq: number, prevHash: string, summary: string): AuditEventBody => ({
    siteId: 'site-1',
    sequence: seq,
    previousHash: prevHash,
    actor: 'user-1',
    commandId: `cmd-${seq}`,
    eventType: seq === 1 ? 'SITE_SEEDED' : 'PADLOCK_AFFIXED',
    beforeManifestHash: seq === 1 ? GENESIS_HASH : `m-${seq - 1}`,
    afterManifestHash: `m-${seq}`,
    topologyHash: 'top-hash-1',
    evidenceHashes: [],
    summary,
    timestamp: `2026-12-18T10:0${seq}:00.000Z`,
  });

  const r1 = buildAuditEventRecord('r1', makeBody(1, GENESIS_HASH, 'Seeded site'));
  const r2 = buildAuditEventRecord('r2', makeBody(2, r1.eventHash, 'Affixed lock 1'));
  const r3 = buildAuditEventRecord('r3', makeBody(3, r2.eventHash, 'Affixed lock 2'));
  const chain = [r1, r2, r3];

  // Valid chain
  const validRes = verifyAuditChain(chain, r3.eventHash);
  assert.equal(validRes.valid, true);
  assert.equal(validRes.checkedCount, 3);
  assert.equal(validRes.headEventHash, r3.eventHash);
  assert.equal(validRes.genesisHash, GENESIS_HASH);
  assert.equal(validRes.failures.length, 0);

  // Empty chain checks
  assert.equal(verifyAuditChain([], GENESIS_HASH).valid, true);
  assert.equal(verifyAuditChain([], r3.eventHash).valid, false);

  // Altered field in payload
  const tampered = structuredClone(chain);
  tampered[1].body.summary = 'Forged lock release';
  const tamperedRes = verifyAuditChain(tampered, r3.eventHash);
  assert.equal(tamperedRes.valid, false);
  assert.ok(tamperedRes.failures.some((f) => f.sequence === 2 && f.reason.includes('Tampered')));

  // Deleted middle block
  const deleted = [r1, r3];
  const deletedRes = verifyAuditChain(deleted, r3.eventHash);
  assert.equal(deletedRes.valid, false);
  assert.ok(deletedRes.failures.some((f) => f.reason.includes('Sequence') || f.reason.includes('predecessor')));

  // Inserted extra block
  const forgedInsert = buildAuditEventRecord('r2b', makeBody(2, r1.eventHash, 'Injected block'));
  const insertedRes = verifyAuditChain([r1, forgedInsert, r2, r3], r3.eventHash);
  assert.equal(insertedRes.valid, false);

  // Reordered blocks
  const reorderedRes = verifyAuditChain([r1, r3, r2], r3.eventHash);
  assert.equal(reorderedRes.valid, false);

  // Broken predecessor link (rehashed block 2 with wrong previousHash)
  const brokenBody = makeBody(2, 'f'.repeat(64), 'Broken link');
  const brokenR2 = buildAuditEventRecord('r2', brokenBody);
  const brokenRes = verifyAuditChain([r1, brokenR2, r3], r3.eventHash);
  assert.equal(brokenRes.valid, false);
  assert.ok(brokenRes.failures.some((f) => f.reason.includes('predecessor')));

  // Head hash mismatch
  const headMismatchRes = verifyAuditChain(chain, 'a'.repeat(64));
  assert.equal(headMismatchRes.valid, false);
  assert.ok(headMismatchRes.failures.some((f) => f.reason.includes('Head hash mismatch')));
  assert.equal(computeAuditEventHash(r1.body), r1.eventHash);
});

// =============================================================================
// 2. TRANSACTIONAL CUSTOM ENTITY STORAGE, CAS RACES, IDEMPOTENCY & CORRUPTION
// =============================================================================

test('Storage CAS: concurrent race on same expectedStamp allows exactly 1 commit and rejects loser with STALE_SNAPSHOT', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const initial = makeMiniSnapshot('site-cas');

  const initRes = await store.commitSiteCommand({
    siteId: 'site-cas',
    commandId: 'cmd-init',
    requestHash: hashCanonical({ op: 'init' }),
    createInitial: true,
    nextSnapshot: initial,
    eventDraft: {
      siteId: 'site-cas',
      actor: 'user-1',
      commandId: 'cmd-init',
      eventType: 'SITE_SEEDED',
      topologyHash: initial.topologyHash,
      evidenceHashes: [],
      summary: 'Init site',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  const stamp1 = initRes.head.stamp;
  const snapA = structuredClone(initial);
  snapA.observations['BV4'].position = 'OPEN';
  const snapB = structuredClone(initial);
  snapB.observations['QA'].position = 'OPEN';

  const settled = await Promise.allSettled([
    store.commitSiteCommand({
      siteId: 'site-cas',
      commandId: 'cmd-race-a',
      requestHash: hashCanonical({ op: 'a' }),
      expectedStamp: stamp1,
      nextSnapshot: snapA,
      eventDraft: {
        siteId: 'site-cas',
        actor: 'user-a',
        commandId: 'cmd-race-a',
        eventType: 'BLEED_VENTED',
        topologyHash: snapA.topologyHash,
        evidenceHashes: [],
        summary: 'Race winner A',
        timestamp: FIXED_NOW.toISOString(),
      },
    }),
    store.commitSiteCommand({
      siteId: 'site-cas',
      commandId: 'cmd-race-b',
      requestHash: hashCanonical({ op: 'b' }),
      expectedStamp: stamp1,
      nextSnapshot: snapB,
      eventDraft: {
        siteId: 'site-cas',
        actor: 'user-b',
        commandId: 'cmd-race-b',
        eventType: 'TOPOLOGY_UPDATED',
        topologyHash: snapB.topologyHash,
        evidenceHashes: [],
        summary: 'Race loser B',
        timestamp: FIXED_NOW.toISOString(),
      },
    }),
  ]);

  const fulfilled = settled.filter((s) => s.status === 'fulfilled');
  const rejected = settled.filter((s) => s.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const err = (rejected[0] as PromiseRejectedResult).reason;
  assert.ok(err instanceof SafetyStoreError);
  assert.equal(err.code, 'STALE_SNAPSHOT');

  const head = await store.getSiteHead('site-cas');
  assert.equal(head?.revision, 2);
  const events = await store.getEvents('site-cas');
  assert.equal(events.length, 2);
  assert.equal(verifyAuditChain(events, head!.eventHash).valid, true);
});

test('Storage Idempotency: identical retry replays cached receipt; different payload throws IDEMPOTENCY_CONFLICT', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const initial = makeMiniSnapshot('site-idem');

  const init = await store.commitSiteCommand({
    siteId: 'site-idem',
    commandId: 'cmd-init',
    requestHash: hashCanonical({ op: 'init' }),
    createInitial: true,
    nextSnapshot: initial,
    eventDraft: {
      siteId: 'site-idem',
      actor: 'user-1',
      commandId: 'cmd-init',
      eventType: 'SITE_SEEDED',
      topologyHash: initial.topologyHash,
      evidenceHashes: [],
      summary: 'Init',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  const next = structuredClone(initial);
  next.observations['BV4'].position = 'OPEN';
  const reqHash = hashCanonical({ op: 'vent-bv4' });

  const first = await store.commitSiteCommand({
    siteId: 'site-idem',
    commandId: 'cmd-vent-1',
    requestHash: reqHash,
    expectedStamp: init.head.stamp,
    nextSnapshot: next,
    eventDraft: {
      siteId: 'site-idem',
      actor: 'user-1',
      commandId: 'cmd-vent-1',
      eventType: 'BLEED_VENTED',
      topologyHash: next.topologyHash,
      evidenceHashes: [],
      summary: 'Vent BV4',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  assert.equal(first.replayed, false);
  assert.equal(first.head.revision, 2);

  // Sequential idempotent retry with old expectedStamp still replays cleanly!
  const replay = await store.commitSiteCommand({
    siteId: 'site-idem',
    commandId: 'cmd-vent-1',
    requestHash: reqHash,
    expectedStamp: init.head.stamp,
    nextSnapshot: next,
    eventDraft: {
      siteId: 'site-idem',
      actor: 'user-1',
      commandId: 'cmd-vent-1',
      eventType: 'BLEED_VENTED',
      topologyHash: next.topologyHash,
      evidenceHashes: [],
      summary: 'Vent BV4',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.head, first.head);
  assert.deepEqual(replay.event, first.event);

  // Different requestHash with same commandId MUST throw IDEMPOTENCY_CONFLICT!
  await assert.rejects(
    () =>
      store.commitSiteCommand({
        siteId: 'site-idem',
        commandId: 'cmd-vent-1',
        requestHash: hashCanonical({ op: 'different-payload' }),
        expectedStamp: first.head.stamp,
        nextSnapshot: next,
        eventDraft: {
          siteId: 'site-idem',
          actor: 'user-1',
          commandId: 'cmd-vent-1',
          eventType: 'BLEED_CLOSED',
          topologyHash: next.topologyHash,
          evidenceHashes: [],
          summary: 'Different payload',
          timestamp: FIXED_NOW.toISOString(),
        },
      }),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('Storage Resilience: crash-after-staging isolation, corrupt/missing partition fail-closed, 192 KiB guard & multi-wave batchGet (>25 events)', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const initial = makeMiniSnapshot('site-resil');

  const init = await store.commitSiteCommand({
    siteId: 'site-resil',
    commandId: 'cmd-1',
    requestHash: hashCanonical({ seq: 1 }),
    createInitial: true,
    nextSnapshot: initial,
    eventDraft: {
      siteId: 'site-resil',
      actor: 'user-1',
      commandId: 'cmd-1',
      eventType: 'SITE_SEEDED',
      topologyHash: initial.topologyHash,
      evidenceHashes: [],
      summary: 'Initial seed',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  // 1. Crash after staging partitions before transact() commits
  const stagedSnap = structuredClone(initial);
  stagedSnap.observations['BV4'].position = 'OPEN';
  driver.failNextTransaction(new Error('Process crashed after partition staging'));

  await assert.rejects(
    () =>
      store.commitSiteCommand({
        siteId: 'site-resil',
        commandId: 'cmd-crash',
        requestHash: hashCanonical({ op: 'crash-test' }),
        expectedStamp: init.head.stamp,
        nextSnapshot: stagedSnap,
        eventDraft: {
          siteId: 'site-resil',
          actor: 'user-1',
          commandId: 'cmd-crash',
          eventType: 'BLEED_VENTED',
          topologyHash: stagedSnap.topologyHash,
          evidenceHashes: [],
          summary: 'Will crash',
          timestamp: FIXED_NOW.toISOString(),
        },
      }),
    /Process crashed/,
  );

  // Authoritative state must remain cleanly at revision 1 (BV4 still CLOSED)!
  const afterCrash = await store.loadSiteSnapshot('site-resil');
  assert.equal(afterCrash?.head.revision, 1);
  assert.equal(afterCrash?.snapshot.observations['BV4'].position, 'CLOSED');

  // 2. 192 KiB partition limit guard on oversized topology
  const hugeSnap = structuredClone(initial);
  hugeSnap.topology.name = 'X'.repeat(MAX_PARTITION_BYTES + 1024);
  await assert.rejects(
    () =>
      store.commitSiteCommand({
        siteId: 'site-resil',
        commandId: 'cmd-huge',
        requestHash: hashCanonical({ op: 'huge' }),
        expectedStamp: init.head.stamp,
        nextSnapshot: hugeSnap,
        eventDraft: {
          siteId: 'site-resil',
          actor: 'user-1',
          commandId: 'cmd-huge',
          eventType: 'TOPOLOGY_UPDATED',
          topologyHash: hugeSnap.topologyHash,
          evidenceHashes: [],
          summary: 'Oversized topology',
          timestamp: FIXED_NOW.toISOString(),
        },
      }),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'SIZE_LIMIT',
  );

  // 3. Multi-wave batchGet (>25 events) — commit 29 more revisions (total 30)
  let currentHead = init.head;
  let currentSnap = afterCrash!.snapshot;
  for (let i = 2; i <= 30; i += 1) {
    const next = structuredClone(currentSnap);
    next.observations['BV4'].position = i % 2 === 0 ? 'OPEN' : 'CLOSED';
    const res = await store.commitSiteCommand({
      siteId: 'site-resil',
      commandId: `cmd-${i}`,
      requestHash: hashCanonical({ seq: i }),
      expectedStamp: currentHead.stamp,
      nextSnapshot: next,
      eventDraft: {
        siteId: 'site-resil',
        actor: 'user-1',
        commandId: `cmd-${i}`,
        eventType: i % 2 === 0 ? 'BLEED_VENTED' : 'BLEED_CLOSED',
        topologyHash: next.topologyHash,
        evidenceHashes: [],
        summary: `Step ${i}`,
        timestamp: FIXED_NOW.toISOString(),
      },
    });
    currentHead = res.head;
    currentSnap = next;
  }

  const allEvents = await store.getEvents('site-resil');
  assert.equal(allEvents.length, 30);
  assert.equal(allEvents[0].sequence, 1);
  assert.equal(allEvents[29].sequence, 30);
  assert.equal(verifyAuditChain(allEvents, currentHead.eventHash).valid, true);

  // 4. Corrupt state chunk fails closed with CORRUPT_STORE
  const manifestRaw = driver.inspectRawKey(`ze:site:site-resil:manifest:${currentHead.manifestHash}`) as {
    chunkHashes: string[];
    topologyDocHash: string;
  };
  assert.ok(manifestRaw.chunkHashes.length >= 1);
  const chunkKeyToCorrupt = `ze:site:site-resil:chunk:${manifestRaw.chunkHashes[0]}`;
  const originalChunk = driver.inspectRawKey(chunkKeyToCorrupt);
  driver.overwriteRawKey(chunkKeyToCorrupt, { schemaVersion: 1, kind: 'STATE_CHUNK', entries: [{ tampered: true }] });

  await assert.rejects(
    () => store.loadSiteSnapshot('site-resil'),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'CORRUPT_STORE',
  );

  // Restore chunk, then delete topology partition -> also fails closed with CORRUPT_STORE!
  driver.overwriteRawKey(chunkKeyToCorrupt, originalChunk);
  const topKey = `ze:site:site-resil:top:${manifestRaw.topologyDocHash}`;
  driver.deleteRawKey(topKey);
  await assert.rejects(
    () => store.loadSiteSnapshot('site-resil'),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'CORRUPT_STORE',
  );
});

// =============================================================================
// 3. JIRA ADAPTER: AUTH RETHROW, 429, DISCOVERY, SEED & SAFE CLEANUP
// =============================================================================

test('JiraAdapter: detects auth challenges, parses 429 Retry-After, discovers compatible projects, and NEVER deletes user/modified tickets', async () => {
  // Auth challenge detection
  assert.equal(
    isForgeAuthChallenge(new NeedsAuthenticationError('NEEDS_AUTHENTICATION_ERR', 'jira')),
    true,
  );
  assert.equal(isForgeAuthChallenge({ code: 'NEEDS_AUTHENTICATION_ERR' }), true);
  assert.equal(isForgeAuthChallenge(new JiraHttpError(403, 'Forbidden')), false);

  // HTTP 429 Retry-After parsing
  const rateLimited = makeMockJira({ rateLimitRetryAfter: '37' });
  await assert.rejects(
    () => rateLimited.adapter.getCurrentUser(),
    (err: unknown) => err instanceof JiraRateLimitError && err.retryAfterSeconds === 37,
  );

  // Auth challenge rethrow
  const authFailed = makeMockJira({ throwAuthChallenge: true });
  await assert.rejects(() => authFailed.adapter.getCurrentUser(), (err) => isForgeAuthChallenge(err));

  // Project discovery in waves of 4 (Task selection, required custom field filtering, duedate detection)
  const discoveryAdapter = new JiraAdapter(async (req) => {
    const pathOnly = req.path.split('?')[0];
    if (pathOnly === '/rest/api/3/project/search') {
      return makeJsonResponse(200, {
        values: [
          { id: '1', key: 'OPS', name: 'Operations', style: 'classic' },
          { id: '2', key: 'RO', name: 'ReadOnly Project', style: 'next-gen' },
          { id: '3', key: 'STRICT', name: 'Required Custom Field Project', style: 'classic' },
        ],
      });
    }
    if (pathOnly === '/rest/api/3/mypermissions') {
      const qs = new URLSearchParams(req.path.split('?')[1] ?? '');
      const pk = qs.get('projectKey');
      if (pk === 'RO') {
        return makeJsonResponse(200, {
          permissions: {
            BROWSE_PROJECTS: { havePermission: true },
            CREATE_ISSUES: { havePermission: false },
            EDIT_ISSUES: { havePermission: false },
            SCHEDULE_ISSUES: { havePermission: false },
            TRANSITION_ISSUES: { havePermission: false },
          },
        });
      }
      return makeJsonResponse(200, {
        permissions: {
          BROWSE_PROJECTS: { havePermission: true },
          CREATE_ISSUES: { havePermission: true },
          EDIT_ISSUES: { havePermission: true },
          SCHEDULE_ISSUES: { havePermission: true },
          TRANSITION_ISSUES: { havePermission: true },
        },
      });
    }
    if (pathOnly === '/rest/api/3/issue/createmeta/OPS/issuetypes') {
      return makeJsonResponse(200, {
        issueTypes: [
          { id: '100', name: 'Bug', subtask: false },
          { id: '101', name: 'Task', subtask: false },
          { id: '102', name: 'Sub-task', subtask: true },
        ],
      });
    }
    if (pathOnly === '/rest/api/3/issue/createmeta/OPS/issuetypes/101') {
      return makeJsonResponse(200, {
        fields: [
          { fieldId: 'summary', required: true },
          { fieldId: 'duedate', required: false },
        ],
      });
    }
    if (pathOnly === '/rest/api/3/issue/createmeta/STRICT/issuetypes') {
      return makeJsonResponse(200, {
        issueTypes: [{ id: '201', name: 'Task', subtask: false }],
      });
    }
    if (pathOnly === '/rest/api/3/issue/createmeta/STRICT/issuetypes/201') {
      return makeJsonResponse(200, {
        fields: [
          { fieldId: 'summary', required: true },
          { fieldId: 'customfield_99999', required: true, hasDefaultValue: false },
        ],
      });
    }
    return makeJsonResponse(404, {});
  });

  const discovery = await discoveryAdapter.discoverCompatibleProjects();
  assert.equal(discovery.projects.length, 1);
  assert.equal(discovery.projects[0].key, 'OPS');
  assert.equal(discovery.projects[0].issueTypeName, 'Task');
  assert.equal(discovery.projects[0].supportsDueDate, true);
  assert.equal(discovery.filteredNotes.length, 2);

  // deleteOrUnbindIssues safety: delete ONLY unmodified example issues; unbind user-owned or modified!
  const mockJira = makeMockJira();
  mockJira.state.issues.get('10001')!.summary = '[ZeroEnergy Example] Bus-A Maintenance';
  mockJira.state.issues.get('10002')!.summary = '[ZeroEnergy Example] P-201 Seal Swap';
  // Issue 10001: unmodified example -> DELETE
  // Issue 10002: example BUT user added a subtask -> UNBIND ONLY (NEVER DELETE)
  mockJira.state.issues.get('10002')!.subtasks = [{ id: 'sub-1' }];
  // Issue 10003: user-bound (isExample: false) -> UNBIND ONLY (NEVER DELETE)
  const cleanup = await mockJira.adapter.deleteOrUnbindIssues([
    { jiraIssueId: '10001', issueKey: 'DC-101', isExample: true },
    { jiraIssueId: '10002', issueKey: 'DC-102', isExample: true },
    { jiraIssueId: '10003', issueKey: 'DC-103', isExample: false },
  ]);

  assert.deepEqual(cleanup.deletedIssueKeys, ['DC-101']);
  assert.deepEqual(cleanup.unboundIssueKeys.sort(), ['DC-102', 'DC-103']);
  assert.deepEqual(mockJira.state.deletedIssueIds, ['10001']);
  assert.deepEqual(mockJira.state.deletedProperties.sort(), ['10002', '10003']);
  assert.equal(mockJira.state.issues.has('10002'), true);
  assert.equal(mockJira.state.issues.has('10003'), true);
});

// =============================================================================
// 4. GUARDED JIRA PROJECTION & STALE-WRITE REFUSAL
// =============================================================================

test('JiraProjectionService: refuses stale revision downgrades and preserves physical locks on Jira write failure', async () => {
  const engine = makeMockEngine();
  const snapshot = makeMiniSnapshot('site-proj');
  snapshot.revision = 3;

  const mockJira = makeMockJira();
  const issue10002 = mockJira.state.issues.get('10002')!;

  // Seed a newer baseline revision (revision 5 > snapshot revision 3)
  issue10002.property = {
    schemaVersion: 1,
    siteId: 'site-proj',
    permitId: 'PRM-102',
    equipmentId: 'P-201',
    zoneId: 'Z-COOL',
    permitState: 'ZERO_ENERGY_VERIFIED',
    zeroEnergyVerified: 'true',
    lockCount: 1,
    backfeedCount: 0,
    hasActiveHazard: 'false',
    snapshotRevision: 5,
    auditHash: 'newer-hash',
    updatedAt: FIXED_NOW.toISOString(),
  };

  const staleRes = await projectPermitToJira(
    mockJira.adapter,
    snapshot,
    'PRM-102',
    'older-hash',
    FIXED_NOW.toISOString(),
    {
      evaluatePermitFn: engine.evaluatePermit,
      buildPropertyFn: engine.buildPermitEntityProperty,
    },
  );
  assert.equal(staleRes.status, 'SYNC_CONFLICT');
  assert.equal(mockJira.state.putPropertyCalls.length, 0);
  assert.equal(issue10002.property.snapshotRevision, 5);

  // Now advance snapshot to revision 6 -> succeeds and re-reads to confirm SYNCED
  snapshot.revision = 6;
  const okRes = await projectPermitToJira(
    mockJira.adapter,
    snapshot,
    'PRM-102',
    'hash-rev-6',
    FIXED_NOW.toISOString(),
    {
      evaluatePermitFn: engine.evaluatePermit,
      buildPropertyFn: engine.buildPermitEntityProperty,
    },
  );
  assert.equal(okRes.status, 'SYNCED');
  assert.equal(mockJira.state.putPropertyCalls.length, 1);
  assert.equal(issue10002.property?.snapshotRevision, 6);

  // Failed Jira write (HTTP 500) returns SYNC_FAILED cleanly without throwing
  mockJira.state.failPropertyPutStatus = 500;
  snapshot.revision = 7;
  const failRes = await projectPermitToJira(
    mockJira.adapter,
    snapshot,
    'PRM-102',
    'hash-rev-7',
    FIXED_NOW.toISOString(),
    {
      evaluatePermitFn: engine.evaluatePermit,
      buildPropertyFn: engine.buildPermitEntityProperty,
    },
  );
  assert.equal(failRes.status, 'SYNC_FAILED');

  // Auth challenge is NEVER swallowed
  mockJira.state.throwAuthChallenge = true;
  await assert.rejects(
    () =>
      projectPermitToJira(mockJira.adapter, snapshot, 'PRM-102', 'hash-rev-7', FIXED_NOW.toISOString(), {
        evaluatePermitFn: engine.evaluatePermit,
        buildPropertyFn: engine.buildPermitEntityProperty,
      }),
    (err) => isForgeAuthChallenge(err),
  );
});

// =============================================================================
// 5. FAIL-CLOSED 403/404 REDACTION SERVICE
// =============================================================================

test('RedactionService: 403/404 redaction preserves BLOCKED verdict, counts, and witnesses while masking restricted keys & worker names', () => {
  const snapshot = makeMiniSnapshot('site-redact');
  const engine = makeMockEngine();
  const rawSim: SimulationResult = engine.simulateSwitchAction(snapshot, [
    { deviceId: 'TB-1', desiredPosition: 'CLOSED' },
  ]);

  const liveIssues = {
    '10001': {
      issueId: '10001',
      issueKey: 'DC-101',
      summary: '',
      statusName: 'Restricted',
      statusCategoryKey: 'undefined',
      accessible: false,
      errorCode: 'FORBIDDEN' as const,
    },
    '10002': {
      issueId: '10002',
      issueKey: 'DC-102',
      summary: 'P-201 Seal Swap',
      statusName: 'To Do',
      statusCategoryKey: 'new',
      accessible: true,
    },
    // 10003 intentionally omitted -> fail-closed!
  };

  const redactedSim = redactSimulationForUser(rawSim, liveIssues);
  assert.equal(redactedSim.decision, 'BLOCKED');
  assert.equal(redactedSim.allBlockingPermits.length, 3);

  const p101 = redactedSim.allBlockingPermits.find((p) => p.permitId === 'PRM-101')!;
  const p102 = redactedSim.allBlockingPermits.find((p) => p.permitId === 'PRM-102')!;
  const p103 = redactedSim.allBlockingPermits.find((p) => p.permitId === 'PRM-103')!;

  assert.equal(p101.issueKey, REDACTED_ISSUE_LABEL);
  assert.equal(p101.redacted, true);
  assert.deepEqual(p101.holderDisplayNames, [REDACTED_WORKER_LABEL]);
  assert.equal(p101.witnesses.length, 1);
  assert.equal(p101.reasons[0].includes('DC-101'), false);

  assert.equal(p102.issueKey, 'DC-102');
  assert.equal(p102.redacted, false);
  assert.deepEqual(p102.holderDisplayNames, ['Current Operator']);

  assert.equal(p103.issueKey, REDACTED_ISSUE_LABEL);
  assert.equal(p103.redacted, true);
  assert.deepEqual(p103.holderDisplayNames, [REDACTED_WORKER_LABEL]);

  // DeviceLockSummary redaction preserves lockCount = 3 and canReleaseEquipmentLock = false
  const rawLock = engine.computeDeviceLockSummary(snapshot, 'TB-1');
  const redactedLock = redactDeviceLockSummaryForUser(rawLock, liveIssues);
  assert.equal(redactedLock.lockCount, 3);
  assert.equal(redactedLock.canReleaseEquipmentLock, false);
  assert.equal(redactedLock.activeIssueKeys.filter((k) => k === REDACTED_ISSUE_LABEL).length, 2);
  assert.ok(redactedLock.activeIssueKeys.includes('DC-102'));
  assert.equal(
    redactedLock.activePersonalLocks.filter((l) => l.holderDisplayName === REDACTED_WORKER_LABEL).length,
    2,
  );
  assert.equal(redactedLock.releaseBlockReasons[0].includes('DC-101'), false);
});

// =============================================================================
// 6. AUTHORITATIVE COMMAND SERVICE: LOCKBOX, BLEED/METER, SIMOPS, TRIGGER & LOZENGE
// =============================================================================

test('SafetyCommandService: physical lock preservation on Jira failure, bleed/meter live-energy audit, OSHA lock release, and staged drafts', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const mockJira = makeMockJira();
  const engine = makeMockEngine();

  let nowMs = FIXED_NOW.getTime();
  const service = new SafetyCommandService({
    store,
    jira: mockJira.adapter,
    engine,
    now: () => new Date(nowMs++),
  });

  // Seed site via SafetyCommandService
  const seeded = await service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'DC',
    issueTypeId: '10001',
  });
  const siteId = seeded.site.snapshot.siteId;
  assert.equal(seeded.createdIssueKeys.length, 3);

  // Verify JQL index populated synchronously after seed
  const jqlIdx = await store.getJqlIndex();
  assert.equal(jqlIdx.sharingLock['TB-1']?.length, 3);

  // Attempt 0.0 meter verification BEFORE venting BV4 -> blocked!
  await assert.rejects(
    () =>
      service.recordMeterEvidence({
        siteId,
        permitId: 'PRM-102',
        meterId: 'MG',
        reading: '0.0',
        instrumentId: 'FLUKE-99',
        expectedStamp: seeded.site.snapshot.stamp,
        commandId: 'cmd-early-zero',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // Record non-zero meter reading "12.4" -> commits METER_LIVE_DETECTED to ledger AND refuses verification!
  await assert.rejects(
    () =>
      service.recordMeterEvidence({
        siteId,
        permitId: 'PRM-102',
        meterId: 'MG',
        reading: '12.4',
        instrumentId: 'FLUKE-99',
        expectedStamp: seeded.site.snapshot.stamp,
        commandId: 'cmd-live-energy',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  const ledgerAfterLive = await service.getAuditLedger({ siteId });
  assert.equal(ledgerAfterLive.verification.valid, true);
  assert.equal(ledgerAfterLive.events[ledgerAfterLive.events.length - 1].body.eventType, 'METER_LIVE_DETECTED');

  // Vent bleed valve BV4 -> then record 0.0 V (ME) and 0.0 PSI (MG) -> advances PRM-102 to ZERO_ENERGY_VERIFIED!
  const afterBleed = await service.toggleBleedValve({
    siteId,
    deviceId: 'BV4',
    desiredPosition: 'OPEN',
    expectedStamp: (await store.getSiteHead(siteId))!.stamp,
    commandId: 'cmd-bleed-bv4',
  });
  assert.equal(afterBleed.snapshot.observations['BV4'].position, 'OPEN');

  const afterME = await service.recordMeterEvidence({
    siteId,
    permitId: 'PRM-102',
    meterId: 'ME',
    reading: '0.0',
    instrumentId: 'FLUKE-87V',
    expectedStamp: afterBleed.snapshot.stamp,
    commandId: 'cmd-mtr-me',
  });
  const afterMG = await service.recordMeterEvidence({
    siteId,
    permitId: 'PRM-102',
    meterId: 'MG',
    reading: '0.0',
    instrumentId: 'ASHCROFT-01',
    expectedStamp: afterME.snapshot.stamp,
    commandId: 'cmd-mtr-mg',
  });
  assert.equal(afterMG.snapshot.residuals['RES-A4'].energizedLatch, false);
  assert.equal(afterMG.snapshot.permits['PRM-102'].phase, 'ZERO_ENERGY_VERIFIED');

  // OSHA 1910.147(e)(3): currentUser cannot release Alice's lock on PRM-101!
  await assert.rejects(
    () =>
      service.releasePersonalLock({
        siteId,
        permitId: 'PRM-101',
        expectedStamp: afterMG.snapshot.stamp,
        commandId: 'cmd-steal-alice-lock',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // Even if Jira property PUT returns HTTP 500, physical lock mutations persist intact in SafetyStore!
  mockJira.state.failPropertyPutStatus = 500;
  const afterOwnRelease = await service.releasePersonalLock({
    siteId,
    permitId: 'PRM-102',
    expectedStamp: afterMG.snapshot.stamp,
    commandId: 'cmd-rel-own',
  });
  assert.equal(afterOwnRelease.deviceLocks['TB-1'].lockCount, 2); // Alice & Maya still locked!
  assert.equal(afterOwnRelease.deviceLocks['TB-1'].canReleaseEquipmentLock, false);
  const outbox = await store.getOutboxRecord(siteId, 'cmd-rel-own');
  assert.equal(outbox?.status, 'SYNC_FAILED');

  // Idempotent retry of releasePersonalLock replays cleanly (does NOT throw GUARD_BLOCKED)!
  const replayedRelease = await service.releasePersonalLock({
    siteId,
    permitId: 'PRM-102',
    expectedStamp: afterMG.snapshot.stamp,
    commandId: 'cmd-rel-own',
  });
  assert.equal(replayedRelease.deviceLocks['TB-1'].lockCount, 2);
  mockJira.state.failPropertyPutStatus = undefined;

  // stageRemediationDraft requires confirmStage === true and never mutates Jira or locks
  const rejectedDraft = await service.stageRemediationDraft({
    siteId,
    remediationType: 'SAFE_RESTORATION',
    rationale: 'Close QB instead of TB-1',
    confirmStage: false,
  });
  assert.equal(rejectedDraft.staged, false);

  const reqCountBeforeStage = mockJira.state.totalRequests;
  const staged = await service.stageRemediationDraft({
    siteId,
    remediationType: 'SAFE_RESTORATION',
    rationale: 'Keep TB-1 locked open; close QB to feed R4.b',
    confirmStage: true,
  });
  assert.equal(staged.staged, true);
  assert.equal(staged.draft?.status, 'PENDING');
  // Only getCurrentUser() called (1 read) — zero Jira PUT/POST/DELETE calls!
  assert.equal(mockJira.state.totalRequests - reqCountBeforeStage, 1);
  assert.equal(mockJira.state.deletedIssueIds.length, 0);

  // Full audit ledger remains 100% cryptographically valid across all operations!
  const finalLedger = await service.getAuditLedger({ siteId });
  assert.equal(finalLedger.verification.valid, true);
  assert.ok(finalLedger.events.length >= 6);
});

test('SafetyCommandService: <10ms fast-exit unbound issue trigger, bound drift detection, 403 simulation redaction, and all 5 issueContext lozenge states', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const mockJira = makeMockJira();
  const engine = makeMockEngine();

  const service = new SafetyCommandService({
    store,
    jira: mockJira.adapter,
    engine,
    now: () => FIXED_NOW,
  });

  const initial = makeMiniSnapshot('site-ctx');
  await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-init',
    requestHash: hashCanonical({ op: 'init' }),
    createInitial: true,
    nextSnapshot: initial,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'user-current',
      commandId: 'cmd-init',
      eventType: 'SITE_SEEDED',
      topologyHash: initial.topologyHash,
      evidenceHashes: [],
      summary: 'Seed ctx site',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  // 1. Unbound Jira issue trigger exits in <10ms with ZERO Jira API calls!
  const beforeRequests = mockJira.state.totalRequests;
  const t0 = performance.now();
  const fastResult = await service.handleIssueUpdatedTrigger({
    issue: {
      id: '999999',
      key: 'UNRELATED-99',
      fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    },
  });
  const elapsedMs = performance.now() - t0;
  assert.equal(fastResult.fastExited, true);
  assert.equal(mockJira.state.totalRequests, beforeRequests);
  assert.ok(elapsedMs < 10, `Expected <10ms fast-exit, took ${elapsedMs.toFixed(2)}ms`);

  // 2. Bound Jira issue (10002, unverified ISOLATION_LOCKED) moved to In Progress -> DRIFT_DETECTED!
  const driftResult = await service.handleIssueUpdatedTrigger({
    issue: {
      id: '10002',
      key: 'DC-102',
      fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    },
  });
  assert.equal(driftResult.fastExited, false);
  assert.equal(driftResult.driftDetected, true);
  const ledger = await service.getAuditLedger({ siteId: 'site-ctx' });
  assert.equal(ledger.events[ledger.events.length - 1].body.eventType, 'DRIFT_DETECTED');
  assert.equal(ledger.verification.valid, true);

  // 3. 403 redaction through SafetyCommandService.simulateSwitch & evaluatePermitGateByIssueKey
  mockJira.state.issues.get('10001')!.accessible = false;
  mockJira.state.issues.get('10001')!.errorCode = 403;

  const simRes = await service.simulateSwitch({
    siteId: 'site-ctx',
    actions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }],
  });
  assert.equal(simRes.decision, 'BLOCKED');
  assert.equal(simRes.allBlockingPermits.length, 3);
  const restricted = simRes.allBlockingPermits.find((p) => p.permitId === 'PRM-101')!;
  assert.equal(restricted.issueKey, REDACTED_ISSUE_LABEL);
  assert.deepEqual(restricted.holderDisplayNames, [REDACTED_WORKER_LABEL]);

  const restrictedGate = await service.evaluatePermitGateByIssueKey('DC-101');
  assert.equal(restrictedGate.gateDecision, 'UNKNOWN');
  assert.equal(restrictedGate.lockCount, 0);

  // 4. All 5 canonical issueContext lozenge states (aligned 1:1 with IssueContextView.tsx):
  // (a) UNVERIFIED — DC-102 is ISOLATION_LOCKED with trapped residual / unverified meters (never masked by SHARED LOCK!)
  const unverifiedIsoLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(unverifiedIsoLozenge.status.value, { label: 'UNVERIFIED', type: 'moved' });

  // (b) BACKFEED HAZARD — add BACKFEED_BLOCKED hold to PRM-102
  const loaded1 = (await store.loadSiteSnapshot('site-ctx'))!;
  const backfeedSnap = structuredClone(loaded1.snapshot);
  backfeedSnap.permits['PRM-102'].holds = ['BACKFEED_BLOCKED'];
  const c2 = await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-bf',
    requestHash: hashCanonical({ op: 'bf' }),
    expectedStamp: loaded1.head.stamp,
    nextSnapshot: backfeedSnap,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'sys',
      commandId: 'cmd-bf',
      eventType: 'TOPOLOGY_UPDATED',
      topologyHash: backfeedSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Backfeed test',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  const backfeedLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(backfeedLozenge.status.value, { label: 'BACKFEED HAZARD', type: 'removed' });

  // (c) UNVERIFIED — UNKNOWN_UNVERIFIED hold
  const unknownSnap = structuredClone(backfeedSnap);
  unknownSnap.permits['PRM-102'].holds = ['UNKNOWN_UNVERIFIED'];
  const c3 = await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-unk',
    requestHash: hashCanonical({ op: 'unk' }),
    expectedStamp: c2.head.stamp,
    nextSnapshot: unknownSnap,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'sys',
      commandId: 'cmd-unk',
      eventType: 'TOPOLOGY_UPDATED',
      topologyHash: unknownSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Unknown test',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  const unknownLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(unknownLozenge.status.value, { label: 'UNVERIFIED', type: 'moved' });

  // (d) ISOLATING — DRAFT permit awaiting isolation locks
  const isoSnap = structuredClone(unknownSnap);
  isoSnap.permits['PRM-102'].holds = [];
  isoSnap.permits['PRM-102'].phase = 'DRAFT';
  const c4 = await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-iso',
    requestHash: hashCanonical({ op: 'iso' }),
    expectedStamp: c3.head.stamp,
    nextSnapshot: isoSnap,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'sys',
      commandId: 'cmd-iso',
      eventType: 'PERMIT_PHASE_TRANSITIONED',
      topologyHash: isoSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Isolating test',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  const isoLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(isoLozenge.status.value, { label: 'ISOLATING', type: 'inprogress' });

  // (e) SHARED LOCK (3) — discharge residual + zero meters + ZERO_ENERGY_VERIFIED while 3 permits share TB-1
  const verifiedSharedSnap = structuredClone(isoSnap);
  verifiedSharedSnap.residuals['RES-A4'].energizedLatch = false;
  verifiedSharedSnap.meters['ME'] = [
    {
      id: 'm1',
      meterId: 'ME',
      reading: '0.0',
      unit: 'V',
      measuredAt: FIXED_NOW.toISOString(),
      verifiedBy: 'user-current',
      instrumentId: 'FLUKE',
      procedureId: 'PROC-MTR-E',
      isolationEpoch: 1,
      topologyHash: verifiedSharedSnap.topologyHash,
      validUntil: '2026-12-18T12:00:00.000Z',
    },
  ];
  verifiedSharedSnap.meters['MG'] = [
    {
      id: 'm2',
      meterId: 'MG',
      reading: '0.0',
      unit: 'PSI',
      measuredAt: FIXED_NOW.toISOString(),
      verifiedBy: 'user-current',
      instrumentId: 'GAUGE',
      procedureId: 'PROC-MTR-G',
      isolationEpoch: 1,
      topologyHash: verifiedSharedSnap.topologyHash,
      validUntil: '2026-12-18T12:00:00.000Z',
    },
  ];
  verifiedSharedSnap.permits['PRM-102'].phase = 'ZERO_ENERGY_VERIFIED';
  const c5 = await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-zero-shared',
    requestHash: hashCanonical({ op: 'zero-shared' }),
    expectedStamp: c4.head.stamp,
    nextSnapshot: verifiedSharedSnap,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'sys',
      commandId: 'cmd-zero-shared',
      eventType: 'METER_VERIFIED',
      topologyHash: verifiedSharedSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Zero energy verified with shared locks',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  const sharedLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(sharedLozenge.status.value, { label: 'SHARED LOCK (3)', type: 'new' });

  // (f) ZERO ENERGY ✓ — release other permits' shared claims so PRM-102 is verified with 1 personal lock
  const zeroSnap = structuredClone(verifiedSharedSnap);
  zeroSnap.claims['CLM-101-TB1'].releasedAt = FIXED_NOW.toISOString();
  zeroSnap.claims['CLM-103-TB1'].releasedAt = FIXED_NOW.toISOString();
  await store.commitSiteCommand({
    siteId: 'site-ctx',
    commandId: 'cmd-zero',
    requestHash: hashCanonical({ op: 'zero' }),
    expectedStamp: c5.head.stamp,
    nextSnapshot: zeroSnap,
    eventDraft: {
      siteId: 'site-ctx',
      actor: 'sys',
      commandId: 'cmd-zero',
      eventType: 'PADLOCK_RELEASED',
      topologyHash: zeroSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Zero energy verified single lock',
      timestamp: FIXED_NOW.toISOString(),
    },
  });
  const zeroLozenge = await service.resolveIssueContextStatus('10002');
  assert.deepEqual(zeroLozenge.status.value, { label: 'ZERO ENERGY ✓', type: 'success' });
});

test('Storage Partitioning & Multi-Site Isolation: multi-chunk snapshot round-trip, concurrent idempotent retry, and clean deleteSiteData', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);

  // Build snapshot whose dynamic state exceeds 192 KiB across multiple entries -> auto-splits into >=2 chunks!
  const bigSnap = makeMiniSnapshot('site-big');
  const pad = 'M'.repeat(40_000);
  for (let i = 0; i < 6; i += 1) {
    bigSnap.meters[`M-${i}`] = [
      {
        id: `ev-${i}`,
        meterId: `M-${i}`,
        reading: '0.0',
        unit: 'V',
        measuredAt: FIXED_NOW.toISOString(),
        verifiedBy: 'user-1',
        verifiedByName: pad,
        instrumentId: 'FLUKE-1',
        procedureId: 'PROC-1',
        isolationEpoch: 1,
        topologyHash: bigSnap.topologyHash,
        validUntil: '2026-12-18T12:00:00.000Z',
      },
    ];
  }

  const resA = await store.commitSiteCommand({
    siteId: 'site-big',
    commandId: 'cmd-big-init',
    requestHash: hashCanonical({ op: 'big-init' }),
    createInitial: true,
    nextSnapshot: bigSnap,
    eventDraft: {
      siteId: 'site-big',
      actor: 'user-1',
      commandId: 'cmd-big-init',
      eventType: 'SITE_SEEDED',
      topologyHash: bigSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Multi-chunk site',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  const manifest = driver.inspectRawKey(
    `ze:site:site-big:manifest:${resA.head.manifestHash}`,
  ) as { chunkHashes: string[] };
  assert.ok(manifest.chunkHashes.length >= 2, `Expected >=2 chunks, got ${manifest.chunkHashes.length}`);

  const reloaded = await store.loadSiteSnapshot('site-big');
  assert.equal(Object.keys(reloaded!.snapshot.meters).length, 6);
  assert.equal(reloaded!.snapshot.meters['M-5'][0].verifiedByName, pad);

  // Concurrent identical retry on same commandId + same requestHash -> 1 fresh commit + 1 clean replay!
  const nextSnap = structuredClone(reloaded!.snapshot);
  nextSnap.observations['BV4'].position = 'OPEN';
  const sameReqHash = hashCanonical({ op: 'concurrent-retry' });
  const [r1, r2] = await Promise.all([
    store.commitSiteCommand({
      siteId: 'site-big',
      commandId: 'cmd-same-retry',
      requestHash: sameReqHash,
      expectedStamp: resA.head.stamp,
      nextSnapshot: nextSnap,
      eventDraft: {
        siteId: 'site-big',
        actor: 'user-1',
        commandId: 'cmd-same-retry',
        eventType: 'BLEED_VENTED',
        topologyHash: nextSnap.topologyHash,
        evidenceHashes: [],
        summary: 'Concurrent identical retry',
        timestamp: FIXED_NOW.toISOString(),
      },
    }),
    store.commitSiteCommand({
      siteId: 'site-big',
      commandId: 'cmd-same-retry',
      requestHash: sameReqHash,
      expectedStamp: resA.head.stamp,
      nextSnapshot: nextSnap,
      eventDraft: {
        siteId: 'site-big',
        actor: 'user-1',
        commandId: 'cmd-same-retry',
        eventType: 'BLEED_VENTED',
        topologyHash: nextSnap.topologyHash,
        evidenceHashes: [],
        summary: 'Concurrent identical retry',
        timestamp: FIXED_NOW.toISOString(),
      },
    }),
  ]);
  assert.notEqual(r1.replayed, r2.replayed);
  assert.deepEqual(r1.head, r2.head);

  // Seed a second site B, delete site A, and confirm site B + JQL index remain intact!
  const siteBSnap = makeMiniSnapshot('site-keep');
  siteBSnap.permits = {
    'PRM-B1': {
      ...siteBSnap.permits['PRM-101'],
      id: 'PRM-B1',
      jiraIssueId: '30001',
      issueKey: 'KEEP-1',
    },
  };
  siteBSnap.claims = {
    'CLM-B1': {
      id: 'CLM-B1',
      permitId: 'PRM-B1',
      equipmentLockId: 'EQ-TB1',
      personalLockId: 'PL-ALICE',
      workerAccountId: 'user-alice',
    },
  };
  await store.commitSiteCommand({
    siteId: 'site-keep',
    commandId: 'cmd-keep-init',
    requestHash: hashCanonical({ op: 'keep-init' }),
    createInitial: true,
    nextSnapshot: siteBSnap,
    eventDraft: {
      siteId: 'site-keep',
      actor: 'user-1',
      commandId: 'cmd-keep-init',
      eventType: 'SITE_SEEDED',
      topologyHash: siteBSnap.topologyHash,
      evidenceHashes: [],
      summary: 'Site B',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  await store.deleteSiteData('site-big');
  assert.deepEqual(await store.listSiteIds(), ['site-keep']);
  assert.equal(await store.getSiteHead('site-big'), undefined);
  assert.equal(await store.getIssueBinding('10001'), undefined);
  assert.equal((await store.getIssueBinding('30001'))?.siteId, 'site-keep');
  const jql = await store.getJqlIndex();
  assert.deepEqual(jql.sharingLock['TB-1'], ['30001']);
});

test('SafetyCommandService: multi-ticket personal lock deduplication, bind/unbind guards, SIMOPS commit, topology fault injection & auth rethrow', async () => {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const mockJira = makeMockJira();
  mockJira.state.issues.set('50077', {
    id: '50077',
    key: 'OPS-77',
    summary: 'User-Owned Pump Inspection Ticket',
    statusName: 'To Do',
    statusCategoryKey: 'new',
    accessible: true,
  });
  const engine = makeMockEngine();

  const service = new SafetyCommandService({
    store,
    jira: mockJira.adapter,
    engine,
    now: () => FIXED_NOW,
  });

  const initial = makeMiniSnapshot('site-ops');
  await store.commitSiteCommand({
    siteId: 'site-ops',
    commandId: 'cmd-init',
    requestHash: hashCanonical({ op: 'init' }),
    createInitial: true,
    nextSnapshot: initial,
    eventDraft: {
      siteId: 'site-ops',
      actor: 'user-current',
      commandId: 'cmd-init',
      eventType: 'SITE_SEEDED',
      topologyHash: initial.topologyHash,
      evidenceHashes: [],
      summary: 'Init ops site',
      timestamp: FIXED_NOW.toISOString(),
    },
  });

  // Bind existing user Jira ticket OPS-77 to P-201
  const afterBind = await service.bindJiraIssue({
    siteId: 'site-ops',
    issueKey: 'OPS-77',
    targetNodeId: 'P-201',
    hazards: ['HOT_WORK'],
    proposedStartMinute: 120,
    durationMinutes: 60,
  });
  const boundPermit = Object.values(afterBind.snapshot.permits).find((p) => p.issueKey === 'OPS-77')!;
  assert.ok(boundPermit);
  assert.equal(boundPermit.isExample, false);

  // Affix current user's personal padlock onto bound permit OPS-77 -> reuses SAME PL-CURRENT padlock!
  const afterAffix = await service.affixPersonalLock({
    siteId: 'site-ops',
    permitId: boundPermit.id,
    deviceIds: ['TB-1'], // Partial isolation leaves this permit in DRAFT.
    expectedStamp: afterBind.snapshot.stamp,
    commandId: 'cmd-affix-77',
  });
  const activeCurrentLocks = Object.values(afterAffix.snapshot.personalLocks).filter(
    (pl) => !pl.removedAt && pl.holderAccountId === 'user-current',
  );
  assert.equal(activeCurrentLocks.length, 1, 'Physical personal padlock must be deduplicated across permits');
  assert.equal(afterAffix.deviceLocks['TB-1'].lockCount, 3, 'Distinct lock holders on TB-1 stays 3');

  // Releasing current user's lock on PRM-102 MUST keep PL-CURRENT active because OPS-77 still claims it!
  const afterRelease102 = await service.releasePersonalLock({
    siteId: 'site-ops',
    permitId: 'PRM-102',
    expectedStamp: afterAffix.snapshot.stamp,
    commandId: 'cmd-rel-102',
  });
  assert.equal(afterRelease102.snapshot.personalLocks['PL-CURRENT'].removedAt, undefined);

  // Cannot unbind OPS-77 while active personal lock claim remains!
  await assert.rejects(
    () => service.unbindJiraIssue({ siteId: 'site-ops', permitId: boundPermit.id }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // Release current user's lock on OPS-77 -> NOW PL-CURRENT is removed, and unbind succeeds without deleting ticket!
  const afterRelease77 = await service.releasePersonalLock({
    siteId: 'site-ops',
    permitId: boundPermit.id,
    expectedStamp: afterRelease102.snapshot.stamp,
    commandId: 'cmd-rel-77',
  });
  assert.ok(afterRelease77.snapshot.personalLocks['PL-CURRENT'].removedAt);

  const afterUnbind = await service.unbindJiraIssue({
    siteId: 'site-ops',
    permitId: boundPermit.id,
  });
  assert.equal(afterUnbind.snapshot.permits[boundPermit.id], undefined);
  assert.equal(mockJira.state.issues.has('50077'), true, 'Unbind MUST NOT delete Jira ticket');
  assert.ok(mockJira.state.deletedProperties.includes('50077'));

  // SIMOPS preview (commit: false) does not bump revision; commit: true updates schedule + Jira duedate
  const preview = await service.optimizeSimops({ siteId: 'site-ops', commit: false });
  assert.equal(preview.plan.initialConflicts.length, 1);
  assert.equal(preview.plan.repairedConflicts.length, 0);
  assert.equal(preview.site, undefined);

  const committedSimops = await service.optimizeSimops({
    siteId: 'site-ops',
    commit: true,
    expectedStamp: afterUnbind.snapshot.stamp,
    commandId: 'cmd-simops-1',
  });
  assert.equal(committedSimops.site?.snapshot.permits['PRM-103'].schedule.proposedStart, 180);
  assert.ok(mockJira.state.updatedDueDates.some((u) => u.id === '10003'));

  // Fault injection + CSV/JSON topology export
  const afterFault = await service.updateTopology({
    siteId: 'site-ops',
    faultInjection: { deviceId: 'TB-1', fault: 'STUCK_CLOSED' },
    expectedStamp: committedSimops.site!.snapshot.stamp,
    commandId: 'cmd-fault-tb1',
  });
  assert.equal(afterFault.snapshot.observations['TB-1'].fault, 'STUCK_CLOSED');
  assert.equal(afterFault.snapshot.observations['TB-1'].position, 'CLOSED');

  const csvExport = await service.exportTopology({ siteId: 'site-ops', format: 'csv' });
  assert.equal(csvExport.mimeType, 'text/csv;charset=utf-8');
  assert.ok(csvExport.content.startsWith('record,id,payload'));

  // inspectGroupLockbox applies 403 redaction cleanly
  mockJira.state.issues.get('10001')!.accessible = false;
  const inspection = await service.inspectGroupLockbox({ siteId: 'site-ops', deviceId: 'TB-1' });
  assert.equal(inspection.devices.length, 1);
  assert.equal(inspection.devices[0].lockCount, 2); // Alice & Maya
  assert.ok(inspection.devices[0].activeIssueKeys.includes(REDACTED_ISSUE_LABEL));
  assert.equal(inspection.summary.includes('DC-101'), false);

  // Auth challenges (NEEDS_AUTHENTICATION_ERR) are ALWAYS rethrown from command service!
  mockJira.state.throwAuthChallenge = true;
  await assert.rejects(
    () => service.simulateSwitch({ siteId: 'site-ops', actions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }] }),
    (err) => isForgeAuthChallenge(err),
  );
  await assert.rejects(
    () => service.evaluatePermitGateByIssueKey('DC-102'),
    (err) => isForgeAuthChallenge(err),
  );
});

