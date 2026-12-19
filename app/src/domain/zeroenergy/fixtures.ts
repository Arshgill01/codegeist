import type {
  Carrier, Hazard, Id, NodeKind, NormalPhase, PortRef, PresetId, ResidualDischargeModel, SiteSnapshot, SwitchState, Topology,
} from './types';
import { computeTopologyHash } from './topology';
import { MICROGRID_500_PERMIT_BLUEPRINTS } from './microgridFixture';

/** Descriptive engineering equipment labels (IDs, counts, edges and permit bindings are unchanged). */
const EQUIPMENT_LABELS: Record<'hall-4' | 'process-200', Record<Id, string>> = {
  'hall-4': {
    UA: 'Utility Feed A', UB: 'Utility Feed B', 'UPS-A': 'UPS A', 'UPS-B': 'UPS B',
    QA: 'Bus A Main Breaker', QB: 'Bus B Reserve Breaker', 'TB-1': 'Bus A–B Tie Breaker',
    BA: '480V Busbar A', BB: '480V Busbar B', PDA: 'PDU A', PDB: 'PDU B', R4: 'AI GPU Rack R4 (2N)',
    MA: 'Bus A Voltage Meter', MD: 'PDU A Voltage Meter', ME: 'Pump 480V Terminal Meter', MG: 'Loop Pressure Gauge',
    'P-201': 'CDU Primary Glycol Pump', CH4: 'Chiller CH4 Glycol Supply', CDU4: 'CDU4 Glycol Return Manifold',
    VS: 'Supply Header Valve', VR: 'Return Header Valve', A4: 'Glycol Accumulator A4',
    BV4: 'Accumulator Bleed Valve', DRAIN4: 'Glycol Sump Drain',
  },
  'process-200': {
    U: 'MCC Utility Feed', Q1: 'MCC Feeder Breaker', D1: 'Pump Motor Disconnect', P1: 'Jacketed Hydrocarbon Pump P1',
    ME: 'Pump Motor Voltmeter', S: 'Steam Header', VS: 'Steam Jacket Supply Valve', VSR: 'Steam Return Valve',
    H: 'Hydrocarbon Header', V0: 'Hydrocarbon Main Header Valve', VI: 'Pump Inlet Isolation Valve',
    BY: 'Hydrocarbon Bypass Valve', VO: 'Discharge Isolation Valve', CV: 'Discharge Check Valve',
    BS: 'Steam Bleed Valve', BH: 'Hydrocarbon Bleed Valve', MS: 'Steam Jacket Pressure Gauge',
    MH: 'Hydrocarbon Loop Pressure Gauge', AS: 'Steam Jacket Accumulator', AH: 'Hydrocarbon Line Accumulator',
  },
};

/**
 * Physics-checked stored-energy discharge placards / time constants per preset residual.
 * Accelerated demo placards (8 s on Hall 4 A4, 6 s on Process 200 AS/AH) are configurable per-site
 * `waitSeconds` values (0–86,400 s) scaled for live interactive demonstration without multi-minute waits.
 */
const DISCHARGE_MODELS: Record<'hall-4' | 'process-200', Record<Id, ResidualDischargeModel>> = {
  'hall-4': { A4: { kind: 'PLACARD', waitSeconds: 8 } },
  'process-200': { AS: { kind: 'PLACARD', waitSeconds: 6 }, AH: { kind: 'PLACARD', waitSeconds: 6 } },
};

export interface PresetPermitBlueprint {
  permitId: Id;
  defaultIssueKey: string;
  summary: string;
  description: string;
  targetNodeId: Id;
  zoneId: Id;
}

export interface FixtureBuildOptions {
  siteId: Id;
  projectKey: string;
  currentUser: { accountId: string; displayName: string };
  jiraIssues?: Array<{ permitId: Id; jiraIssueId: string; issueKey: string }>;
  nowIso?: string;
}

function blueprint(id: Id, summary: string, targetNodeId: Id, zoneId: Id): PresetPermitBlueprint {
  return { permitId: id, defaultIssueKey: id, summary, targetNodeId, zoneId,
    description: 'ZeroEnergy example permit for ' + targetNodeId + ' in ' + zoneId + '. ' + summary };
}

export const HALL4_DC102_VENDOR_MOP_PROSE = [
  'VENDOR METHOD OF PROCEDURE (MOP-H4-201-REV2 — SUBMITTED FOR CAB SAFETY AUDIT):',
  'Step 1: Verify Bus A main breaker QA and tie breaker TB-1 are locked open, and cooling valves VS & VR are locked closed on CDU primary glycol pump P-201.',
  'Step 2: Open accumulator bleed valve BV4 (OPEN) to vent trapped 185.0 PSI glycol from accumulator A4 to DRAIN4 (wait placard decay before zero check).',
  'Step 3 [VENDOR SHORTCUT]: Close Bus A-B tie breaker TB-1 (CLOSED) to restore 480V power to AI GPU Rack R4 from UPS-B while Bus A and P-201 maintenance permits remain locked.',
  'Step 4 [VENDOR FLUSH]: Crack return header valve VR (OPEN) while bleed valve BV4 is open (or crack BV4 prior to verifying upstream supply isolation) to flush residual glycol from P-201.',
  'Step 5: Verify 0.0 V on terminal meter ME and 0.0 PSI on loop gauge MG.',
  'Step 6: Break pump flange and complete mechanical seal replacement on P-201.',
].join('\n');

export const PRESET_PERMIT_BLUEPRINTS: Record<PresetId, PresetPermitBlueprint[]> = {
  'hall-4': [
    blueprint('DC-101', 'Bus-A Cabinet Maintenance', 'BA', 'Z-SWGR'),
    {
      permitId: 'DC-102',
      defaultIssueKey: 'DC-102',
      summary: 'P-201 CDU Pump Seal Swap & Coolant Opening',
      targetNodeId: 'P-201',
      zoneId: 'Z-COOL',
      description:
        'ZeroEnergy example permit for P-201 in Z-COOL. P-201 CDU Pump Seal Swap & Coolant Opening.\n\n' +
        HALL4_DC102_VENDOR_MOP_PROSE,
    },
    blueprint('DC-103', 'PDU-A Input Feeder Maintenance', 'PDA', 'Z-SWGR'),
    blueprint('DC-104', 'Support Bracket Hot Work Adjacent to P-201', 'R4', 'Z-POD'),
  ],
  'process-200': [
    blueprint('PU-201', 'P1 Hydrocarbon Seal & Steam Jacket Opening', 'P1', 'Z-PROC'),
    blueprint('PU-202', 'MCC Feeder Inspection', 'D1', 'Z-MCC'),
    blueprint('PU-203', 'Fabrication Bay Hot Work', 'CV', 'Z-FAB'),
  ],
  'microgrid-500': MICROGRID_500_PERMIT_BLUEPRINTS,
};

const E = 'ELECTRICAL_480V';
const G = 'PRESSURIZED_GLYCOL';
const S = 'PRESSURIZED_STEAM';
const H = 'HYDROCARBON';

function ref(key: string): PortRef {
  const [nodeId, portId] = key.split('.');
  return { nodeId, portId };
}

function fixture(options: FixtureBuildOptions, preset: 'hall-4' | 'process-200', name: string) {
  const now = options.nowIso ?? new Date().toISOString();
  const labelOf = (id: Id) => EQUIPMENT_LABELS[preset][id] ?? id;
  const coordinatorId = options.currentUser.accountId;
  const topology: Topology = {
    schemaVersion: 1, id: preset, name, revision: 1, verified: true,
    nodes: [], edges: [], meters: [], residuals: [], zones: [],
  };
  const box = { id: 'BOX-1', label: name, coordinatorId, equipmentLockIds: [] as Id[], personalLockIds: [] as Id[] };
  const site: SiteSnapshot = {
    siteId: options.siteId, projectKey: options.projectKey, isExample: true, revision: 1, stamp: 'seed-1',
    topology, topologyHash: '', observations: {}, residuals: {}, meters: {}, permits: {},
    lockboxes: { [box.id]: box }, equipmentLocks: {}, personalLocks: {}, claims: {},
    turnaroundAnchorIso: new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z',
    coordinatorId,
  };
  function zone(id: Id, label: string, x: number, width: number) {
    const prior = topology.zones.at(-1);
    prior?.adjacentZoneIds.push(id);
    topology.zones.push({ id, label, adjacentZoneIds: prior ? [prior.id] : [], bounds: { x, y: 0, width, height: 620 } });
    return id;
  }
  function node(id: Id, kind: NodeKind, zoneId: Id, x: number, y: number,
    ports: Record<string, Carrier>, sourcePorts: Id[] = [], ratedLabel?: string) {
    const n: Topology['nodes'][number] = {
      id, label: labelOf(id), ...(ratedLabel ? { ratedLabel } : {}), kind, layout: { x, y }, zoneIds: [zoneId], sourcePorts,
      ports: Object.entries(ports).map(([id, carrier]) => ({ id, carrier })), transfers: [],
      criticality: kind === 'RACK_LOAD' ? 10 : kind === 'PUMP' ? 1 : 0,
    };
    topology.nodes.push(n);
    return n;
  }
  function device(id: Id, kind: NodeKind, zoneId: Id, x: number, y: number, carrier: Carrier, position: SwitchState, ratedLabel?: string) {
    const n = node(id, kind, zoneId, x, y, { i: carrier, o: carrier }, [], ratedLabel);
    const check = kind === 'CHECK_VALVE';
    const lockable = !check && kind !== 'BLEED_VALVE';
    n.device = { lockable, approvedIsolationDevice: lockable, procedureId: 'ISO-' + id,
      isolationPosition: carrier === E || kind === 'BLEED_VALVE' ? 'OPEN' : 'CLOSED' };
    n.transfers.push({ id: 'T-' + id, kind: check ? 'CHECK' : 'SWITCH', from: 'i', to: 'o',
      direction: check || kind === 'BLEED_VALVE' ? 'FORWARD' : 'BOTH' });
    site.observations[id] = { deviceId: id, position, fault: 'NONE', observedAt: now, observedBy: coordinatorId, revision: 1 };
    return n;
  }
  function edge(from: string, to: string, carrier: Carrier, both = false, residual = false) {
    topology.edges.push({ id: 'E' + (topology.edges.length + 1), from: ref(from), to: ref(to), carrier,
      type: residual ? 'STORED_RESIDUAL' : carrier, direction: both ? 'BOTH' : 'FORWARD' });
  }
  function meter(id: Id, zoneId: Id, x: number, y: number, carrier: Carrier, ratedLabel: string, ...covers: string[]) {
    node(id, 'METER_POINT', zoneId, x, y, { m: carrier }, [], ratedLabel);
    topology.meters.push({ id, nodeId: id, label: labelOf(id), covers: covers.map(ref), unit: carrier === E ? 'V' : 'PSI',
      procedureId: 'TEST-' + id, precision: 1, maximumAgeSeconds: 3600 });
    site.meters[id] = [];
  }
  function accumulator(id: Id, zoneId: Id, x: number, y: number, carrier: Carrier, target: string,
    bleed: Id, meterId: Id, nominalReading: string) {
    node(id, 'ACCUMULATOR', zoneId, x, y, { p: carrier }).ratedLabel = nominalReading + ' PSI';
    const discharge = DISCHARGE_MODELS[preset][id];
    topology.residuals.push({
      id, label: labelOf(id), reservoir: ref(id + '.p'), exposedPorts: [ref(target)], bleedDeviceIds: [bleed],
      meterIds: [meterId], nominalReading, unit: 'PSI', dischargeProcedureId: 'VENT-' + id, reaccumulationPossible: true,
      ...(discharge ? { discharge } : {}),
    });
    site.residuals[id] = { residualId: id, energizedLatch: true, dischargeEpoch: 1 };
    edge(id + '.p', target, carrier, true, true);
    edge(id + '.p', bleed + '.i', carrier);
  }
  function permit(index: number, phase: NormalPhase, start: number, duration: number, hazards: Hazard[],
    devices: Id[], worker = options.currentUser, prerequisites: Id[] = []) {
    const { permitId: id, summary, defaultIssueKey, targetNodeId, zoneId } = PRESET_PERMIT_BLUEPRINTS[preset][index];
    const issue = options.jiraIssues?.find(j => j.permitId === id);
    const protectedPorts = topology.nodes.find(n => n.id === targetNodeId)!.ports.map(p => ({ nodeId: targetNodeId, portId: p.id }));
    const residualIds = topology.residuals.filter(r => r.exposedPorts.some(p => p.nodeId === targetNodeId)).map(r => r.id);
    const requiredMeterIds = topology.meters.filter(m => m.covers.some(p => p.nodeId === targetNodeId)).map(m => m.id);
    const isolationRequirements = devices.map(deviceId => ({
      deviceId, requiredPosition: topology.nodes.find(n => n.id === deviceId)!.device!.isolationPosition, purpose: 'ISOLATE' as const,
    }));
    site.permits[id] = {
      id, jiraIssueId: issue?.jiraIssueId ?? id, issueKey: issue?.issueKey ?? defaultIssueKey, summary,
      isExample: true, phase, holds: [], scope: { targetNodeId, protectedPorts, mandatoryDeviceIds: [...devices],
        requiredMeterIds, residualIds, zoneIds: [zoneId], hazards, procedureId: 'WORK-' + id },
      schedule: { durationMinutes: duration, releaseMinute: 480, deadlineMinute: 720, proposedStart: start,
        ...(phase === 'DRAFT' ? {} : { fixedStart: start }), prerequisites },
      coordinatorId, authorizedWorkerIds: [worker.accountId], isolationRequirements,
      topologyHash: site.topologyHash, isolationEpoch: 1, revision: 1,
      ...(preset === 'hall-4' && id === 'DC-102' ? { vendorMopProse: HALL4_DC102_VENDOR_MOP_PROSE } : {}),
    };
    if (phase === 'DRAFT' || !devices.length) return;
    const personalLockId = 'PL-' + id;
    box.personalLockIds.push(personalLockId);
    site.personalLocks[personalLockId] = { id: personalLockId, serial: 'SN-' + id, holderAccountId: worker.accountId,
      holderDisplayName: worker.displayName, boxId: box.id, appliedAt: now };
    for (const { deviceId, requiredPosition } of isolationRequirements) {
      const equipmentLockId = 'EL-' + deviceId;
      if (!site.equipmentLocks[equipmentLockId]) {
        box.equipmentLockIds.push(equipmentLockId);
        site.equipmentLocks[equipmentLockId] = { id: equipmentLockId, deviceId, securedPosition: requiredPosition,
          boxId: box.id, appliedAt: now, appliedBy: coordinatorId };
      }
      const claim = 'C-' + id + '-' + deviceId;
      site.claims[claim] = { id: claim, permitId: id, equipmentLockId, personalLockId, workerAccountId: worker.accountId };
    }
    if (phase === 'WORK_ACTIVE') {
      for (const meterId of requiredMeterIds) {
        const m = topology.meters.find(m => m.id === meterId)!;
        const evidence = { id: 'EV-' + meterId, permitId: id, meterId, reading: '0.0', unit: m.unit, measuredAt: now,
          verifiedBy: worker.accountId, verifiedByName: worker.displayName, instrumentId: 'TESTER-1', procedureId: m.procedureId,
          isolationEpoch: 1, topologyHash: site.topologyHash, validUntil: new Date(Date.parse(now) + m.maximumAgeSeconds * 1000).toISOString() };
        site.meters[meterId].push(evidence);
      }
    }
  }
  return { site, zone, node, device, edge, meter, accumulator, permit };
}

export function buildHall4Fixture(options: FixtureBuildOptions): SiteSnapshot {
  const { site, zone, node, device, edge, meter, accumulator, permit } =
    fixture(options, 'hall-4', 'Hall 4 — AI Data Center Dual-Bus 480V & Liquid Cooling');
  const sw = zone('Z-SWGR', '480V Switchgear Hall', 0, 580);
  const cool = zone('Z-COOL', 'Liquid Cooling Skid', 590, 430);
  const pod = zone('Z-POD', 'AI GPU Rack Pod 4', 1030, 150);
  for (const side of ['A', 'B']) {
    const y = side === 'A' ? 120 : 500;
    node('U' + side, 'UTILITY_FEED', sw, 55, y, { e: E }, ['e'], '480V UTIL');
    node('UPS-' + side, 'UPS', sw, 170, y, { e: E }, ['e'], '480V UPS');
    device('Q' + side, 'BREAKER', sw, 285, y, E, side === 'A' ? 'LOCKED_OPEN' : 'OPEN', '480V CB');
    node('B' + side, 'BUS', sw, 400, y, { e: E }, [], '480V BUS');
    node('PD' + side, 'PDU', sw, 515, y, { e: E }, [], '480V PDU');
    edge('U' + side + '.e', 'UPS-' + side + '.e', E);
    edge('UPS-' + side + '.e', 'Q' + side + '.i', E);
    edge('Q' + side + '.o', 'B' + side + '.e', E);
    edge('B' + side + '.e', 'PD' + side + '.e', E);
    edge('PD' + side + '.e', 'R4.' + side.toLowerCase(), E);
  }
  node('R4', 'RACK_LOAD', pod, 1105, 315, { a: E, b: E }, [], '480V 2N RACK');
  device('TB-1', 'TIE_BREAKER', sw, 285, 315, E, 'LOCKED_OPEN', '480V TIE');
  edge('UPS-B.e', 'TB-1.i', E, true);
  edge('TB-1.o', 'BA.e', E, true);
  meter('MA', sw, 400, 270, E, '480V MTR', 'BA.e');
  meter('MD', sw, 515, 270, E, '480V MTR', 'PDA.e');
  edge('BA.e', 'MA.m', E);
  edge('PDA.e', 'MD.m', E);
  node('P-201', 'PUMP', cool, 800, 300, { e: E, g: G }, [], '480V · 185 PSI');
  node('CH4', 'CHILLER', cool, 650, 100, { s: G }, ['s'], '185 PSI CHLR');
  node('CDU4', 'CDU', cool, 950, 100, { r: G }, ['r'], '185 PSI CDU');
  device('VS', 'VALVE', cool, 650, 300, G, 'LOCKED_CLOSED', '185 PSI VLV');
  device('VR', 'VALVE', cool, 950, 300, G, 'LOCKED_CLOSED', '185 PSI VLV');
  device('BV4', 'BLEED_VALVE', cool, 800, 545, G, 'CLOSED', '185 PSI BLD');
  node('DRAIN4', 'EQUIPMENT', cool, 950, 545, { g: G }, [], 'GLYCOL DRN');
  meter('ME', cool, 800, 100, E, '480V MTR', 'P-201.e');
  meter('MG', cool, 650, 430, G, '185 PSI GGE', 'P-201.g', 'A4.p');
  edge('BA.e', 'P-201.e', E);
  edge('P-201.e', 'ME.m', E);
  edge('CH4.s', 'VS.i', G);
  edge('VS.o', 'P-201.g', G, true);
  edge('CDU4.r', 'VR.i', G);
  edge('VR.o', 'P-201.g', G, true);
  accumulator('A4', cool, 800, 430, G, 'P-201.g', 'BV4', 'MG', '185.0');
  edge('BV4.o', 'DRAIN4.g', G);
  site.topologyHash = computeTopologyHash(site.topology);
  permit(0, 'WORK_ACTIVE', 480, 120, [], ['QA', 'TB-1'], { accountId: 'alice', displayName: 'Alice Chen' });
  permit(1, 'ISOLATION_LOCKED', 540, 120, ['PRESSURIZED_OPENING'], ['QA', 'TB-1', 'VS', 'VR']);
  permit(2, 'WORK_ACTIVE', 480, 120, [], ['QA', 'TB-1'], { accountId: 'maya', displayName: 'Maya Patel' });
  permit(3, 'DRAFT', 570, 60, ['HOT_WORK'], [], options.currentUser, ['DC-103']);
  return site;
}

export interface SeedTimelineFrame {
  commandSuffix: string;
  eventType: 'SITE_SEEDED' | 'PADLOCK_AFFIXED' | 'METER_VERIFIED';
  timestamp: string;
  summary: string;
  details: Record<string, unknown>;
  snapshot: SiteSnapshot;
}

/**
 * Produces 4 realistic progressive SHA-256 hash-chained seed frames for Hall 4 so Time-Travel
 * Replay animates real historical isolation, padlocking, and zero-energy verification immediately
 * on first load, ending at the exact operational state of `buildHall4Fixture(options)`.
 */
export function buildHall4SeedTimeline(options: FixtureBuildOptions): SeedTimelineFrame[] {
  const nowMs = Date.parse(options.nowIso ?? new Date().toISOString());
  const t1 = new Date(nowMs - 18 * 60 * 1000).toISOString();
  const t2 = new Date(nowMs - 12 * 60 * 1000).toISOString();
  const t3 = new Date(nowMs - 6 * 60 * 1000).toISOString();
  const t4 = new Date(nowMs).toISOString();

  const frame4 = buildHall4Fixture({ ...options, nowIso: t4 });
  const issueKeys = Object.values(frame4.permits).map((p) => p.issueKey);

  // Frame #1: Facility baseline seeded (all 4 RFC permits DRAFT, Bus A & Cooling live, 0 locks)
  const frame1 = structuredClone(frame4);
  const baselinePositions: Record<Id, SwitchState> = {
    QA: 'CLOSED',
    QB: 'OPEN',
    'TB-1': 'OPEN',
    VS: 'OPEN',
    VR: 'OPEN',
    BV4: 'CLOSED',
  };
  for (const [devId, pos] of Object.entries(baselinePositions)) {
    if (frame1.observations[devId]) {
      frame1.observations[devId] = { ...frame1.observations[devId], position: pos, observedAt: t1 };
    }
  }
  frame1.equipmentLocks = {};
  frame1.personalLocks = {};
  frame1.claims = {};
  if (frame1.lockboxes['BOX-1']) {
    frame1.lockboxes['BOX-1'].equipmentLockIds = [];
    frame1.lockboxes['BOX-1'].personalLockIds = [];
  }
  for (const meterId of Object.keys(frame1.meters)) {
    frame1.meters[meterId] = [];
  }
  for (const permit of Object.values(frame1.permits)) {
    permit.phase = 'DRAFT';
    delete permit.schedule.fixedStart;
  }

  // Frame #2: Bus A & Cooling isolations locked (QA, TB-1, VS, VR) in Group Lockbox BOX-1
  const frame2 = structuredClone(frame1);
  for (const devId of ['QA', 'TB-1', 'VS', 'VR'] as const) {
    if (frame4.observations[devId]) {
      frame2.observations[devId] = { ...frame4.observations[devId], observedAt: t2 };
    }
  }
  for (const [eqId, eqLock] of Object.entries(frame4.equipmentLocks)) {
    frame2.equipmentLocks[eqId] = { ...eqLock, appliedAt: t2 };
  }
  if (frame2.lockboxes['BOX-1'] && frame4.lockboxes['BOX-1']) {
    frame2.lockboxes['BOX-1'].equipmentLockIds = [...frame4.lockboxes['BOX-1'].equipmentLockIds];
  }

  // Frame #3: Crew A/B/C personal padlocks affixed to Group Lockbox BOX-1 (DC-101/102/103 ISOLATION_LOCKED)
  const frame3 = structuredClone(frame4);
  for (const eqLock of Object.values(frame3.equipmentLocks)) {
    eqLock.appliedAt = t2;
  }
  for (const pLock of Object.values(frame3.personalLocks)) {
    pLock.appliedAt = t3;
  }
  for (const meterId of Object.keys(frame3.meters)) {
    frame3.meters[meterId] = [];
  }
  for (const pid of ['DC-101', 'DC-102', 'DC-103'] as const) {
    if (frame3.permits[pid]) frame3.permits[pid].phase = 'ISOLATION_LOCKED';
  }

  return [
    {
      commandSuffix: 'f1-baseline',
      eventType: 'SITE_SEEDED',
      timestamp: t1,
      summary: `Facility baseline seeded: Hall 4 (480V Bus A & Liquid Cooling) with ${issueKeys.length} Jira permit(s) in ${options.projectKey}`,
      details: {
        presetId: 'hall-4',
        projectKey: options.projectKey,
        createdIssueKeys: issueKeys,
        replayFrame: 1,
      },
      snapshot: frame1,
    },
    {
      commandSuffix: 'f2-isolations',
      eventType: 'PADLOCK_AFFIXED',
      timestamp: t2,
      summary: 'Bus A & Cooling isolations locked (QA, TB-1, VS, VR) and secured in Group Lockbox BOX-1',
      details: { deviceIds: ['QA', 'TB-1', 'VS', 'VR'], lockboxId: 'BOX-1', replayFrame: 2 },
      snapshot: frame2,
    },
    {
      commandSuffix: 'f3-padlocks',
      eventType: 'PADLOCK_AFFIXED',
      timestamp: t3,
      summary: 'Crew A/B/C personal padlocks affixed to Group Lockbox BOX-1 — DC-101, DC-102, DC-103 ISOLATION_LOCKED',
      details: { permitIds: ['DC-101', 'DC-102', 'DC-103'], lockboxId: 'BOX-1', replayFrame: 3 },
      snapshot: frame3,
    },
    {
      commandSuffix: 'f4-verified',
      eventType: 'METER_VERIFIED',
      timestamp: t4,
      summary: 'Bus A meter MA & PDU A meter MD verified 0.0 V — DC-101/DC-103 WORK_ACTIVE; A4 185.0 PSI trapped on DC-102',
      details: { verifiedMeters: ['MA', 'MD'], activePermits: ['DC-101', 'DC-103'], trappedResidual: 'A4', replayFrame: 4 },
      snapshot: frame4,
    },
  ];
}

export function buildProcess200Fixture(options: FixtureBuildOptions): SiteSnapshot {
  const { site, zone, node, device, edge, meter, accumulator, permit } =
    fixture(options, 'process-200', 'Process Unit 200 — Steam-Jacketed Hydrocarbon Pump Loop');
  const mcc = zone('Z-MCC', 'MCC Electrical Room', 0, 230);
  const proc = zone('Z-PROC', 'Hydrocarbon Pump Bay', 240, 780);
  const fab = zone('Z-FAB', 'Adjacent Fabrication Bay', 1030, 150);
  node('U', 'UTILITY_FEED', mcc, 110, 100, { e: E }, ['e'], '480V UTIL');
  device('Q1', 'BREAKER', mcc, 110, 220, E, 'CLOSED', '480V CB');
  device('D1', 'DISCONNECT', mcc, 110, 340, E, 'LOCKED_OPEN', '480V DISC');
  node('P1', 'PUMP', proc, 630, 320, { e: E, si: S, so: S, hi: H, ho: H }, [], '480V · 120/80 PSI');
  meter('ME', mcc, 110, 490, E, '480V MTR', 'P1.e', 'D1.i', 'D1.o');
  edge('U.e', 'Q1.i', E);
  edge('Q1.o', 'D1.i', E);
  edge('D1.o', 'P1.e', E);
  edge('P1.e', 'ME.m', E);
  node('S', 'EQUIPMENT', proc, 630, 90, { s: S, r: S }, ['s', 'r'], '120 PSI STM');
  device('VS', 'VALVE', proc, 475, 190, S, 'LOCKED_CLOSED', '120 PSI VLV');
  device('VSR', 'VALVE', proc, 785, 190, S, 'LOCKED_CLOSED', '120 PSI VLV');
  edge('S.s', 'VS.i', S);
  edge('VS.o', 'P1.si', S);
  edge('S.r', 'VSR.i', S);
  edge('VSR.o', 'P1.so', S);
  node('H', 'EQUIPMENT', fab, 1105, 325, { s: H, r: H }, ['s', 'r'], '80 PSI HC');
  device('V0', 'VALVE', proc, 945, 445, H, 'LOCKED_CLOSED', '80 PSI VLV');
  device('VI', 'VALVE', proc, 785, 445, H, 'OPEN', '80 PSI VLV');
  device('BY', 'BYPASS_VALVE', proc, 785, 550, H, 'FAILED_OPEN', '80 PSI BYP');
  device('VO', 'VALVE', proc, 945, 285, H, 'LOCKED_CLOSED', '80 PSI VLV');
  device('CV', 'CHECK_VALVE', proc, 785, 285, H, 'OPEN', '80 PSI CHK');
  edge('H.s', 'V0.i', H);
  for (const valve of ['VI', 'BY']) {
    edge('V0.o', valve + '.i', H);
    edge(valve + '.o', 'P1.hi', H);
  }
  edge('P1.ho', 'CV.i', H, true);
  edge('CV.o', 'VO.i', H, true);
  edge('VO.o', 'H.r', H, true);
  device('BS', 'BLEED_VALVE', proc, 310, 90, S, 'CLOSED', '120 PSI BLD');
  device('BH', 'BLEED_VALVE', proc, 310, 550, H, 'CLOSED', '80 PSI BLD');
  meter('MS', proc, 310, 220, S, '120 PSI GGE', 'P1.si', 'P1.so', 'AS.p');
  meter('MH', proc, 310, 425, H, '80 PSI GGE', 'P1.hi', 'P1.ho', 'AH.p', 'CV.i', 'CV.o');
  accumulator('AS', proc, 475, 90, S, 'P1.si', 'BS', 'MS', '120.0');
  accumulator('AH', proc, 475, 550, H, 'P1.hi', 'BH', 'MH', '80.0');
  edge('AH.p', 'MH.m', H);
  site.topologyHash = computeTopologyHash(site.topology);
  permit(0, 'ISOLATION_LOCKED', 540, 120, ['PRESSURIZED_OPENING'], ['D1', 'VS', 'VSR', 'V0', 'VO']);
  permit(1, 'DRAFT', 480, 60, ['LIVE_ELECTRICAL'], ['Q1']);
  permit(2, 'DRAFT', 570, 60, ['HOT_WORK'], ['V0', 'VO'], options.currentUser, ['PU-202']);
  return site;
}
