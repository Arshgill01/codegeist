import { computeTopologyHash } from './topology';
import type { FixtureBuildOptions, PresetPermitBlueprint } from './fixtures';
import type {
  Carrier,
  Hazard,
  Id,
  IsolationRequirement,
  NodeKind,
  NormalPhase,
  PortRef,
  SiteSnapshot,
  SwitchState,
  Topology,
} from './types';

function blueprint(id: Id, summary: string, targetNodeId: Id, zoneId: Id): PresetPermitBlueprint {
  return {
    permitId: id,
    defaultIssueKey: id,
    summary,
    targetNodeId,
    zoneId,
    description: 'ZeroEnergy example permit for ' + targetNodeId + ' in ' + zoneId + '. ' + summary,
  };
}

/**
 * Preset 3 permit blueprints — Substation 500 Utility Microgrid BESS + Solar PV
 * (OSHA 29 CFR 1910.269 overhead utility feeder clearance, 480V -> 13.8kV Step-Up Backfeed,
 * 800V DC-Link Capacitor Discharge, and PLC-ESTOP Guard).
 */
export const MICROGRID_500_PERMIT_BLUEPRINTS: PresetPermitBlueprint[] = [
  {
    permitId: 'MG-301',
    defaultIssueKey: 'MG-301',
    summary: '13.8kV Overhead Feeder Line Work (MV-LINE — OSHA 29 CFR 1910.269)',
    targetNodeId: 'MV-LINE',
    zoneId: 'Z-GRID',
    description:
      'ZeroEnergy example permit for MV-LINE in Z-GRID governed by OSHA 29 CFR 1910.269 (Electric Power Generation, Transmission, and Distribution). Visible air-gap disconnect DS-13K LOCKED_OPEN + main breaker CB-13K + BESS tie CB-BESS locked open; verify temporary protective grounds and phasing meter M-13K 0.0 V before work.',
  },
  blueprint('MG-302', 'Solar PV Inverter (PV-INV) 800V DC-Link Capacitor PM', 'PV-INV', 'Z-BESS'),
  blueprint('MG-303', 'Step-Up Transformer Switchyard Hot Work (XFMR-1)', 'XFMR-1', 'Z-XFMR'),
];

const AC: Carrier = 'ELECTRICAL_480V';
const DC: Carrier = 'ELECTRICAL_DC';

function ref(key: string): PortRef {
  const [nodeId, portId] = key.split('.');
  return { nodeId, portId };
}

/**
 * Builds Preset 3 (`microgrid-500` — Substation 500 Utility Microgrid & BESS):
 * - 22 nodes / 21 edges / 3 zones (`Z-GRID`, `Z-XFMR`, `Z-BESS`) on an 1180x620 SVG canvas.
 * - Activates dormant engine primitives: UTILITY_FEED, TRANSFORMER (`XFMR-1` bidirectional 480V<->13.8kV),
 *   GENERATOR (`BESS-DC` & `GEN-PV` 800V DC), UPS (`INV-1` & `PV-INV` with explicit `CONVERT` transfers),
 *   ACCUMULATOR (`CAP-DC` 800.0 V with `unit: 'V'`), BLEED_VALVE (`GND-DC` on ELECTRICAL_DC),
 *   RACK_LOAD (`CRIT-LOAD` dual-feed 2N SCADA rack), and non-isolating control-circuit trap `PLC-ESTOP`
 *   (`approvedIsolationDevice: false`, `lockable: false`).
 */
export function buildMicrogrid500Fixture(options: FixtureBuildOptions): SiteSnapshot {
  const now = options.nowIso ?? new Date().toISOString();
  const coordinatorId = options.currentUser.accountId;

  const topology: Topology = {
    schemaVersion: 1,
    id: 'microgrid-500',
    name: 'Substation 500 — Utility Microgrid BESS & Solar PV (OSHA 29 CFR 1910.269)',
    revision: 1,
    verified: true,
    nodes: [],
    edges: [],
    zones: [],
    residuals: [],
    meters: [],
  };

  const box = {
    id: 'BOX-1',
    label: topology.name,
    coordinatorId,
    equipmentLockIds: [] as Id[],
    personalLockIds: [] as Id[],
  };

  const site: SiteSnapshot = {
    siteId: options.siteId,
    projectKey: options.projectKey,
    isExample: true,
    revision: 1,
    stamp: 'seed-1',
    topology,
    topologyHash: '',
    observations: {},
    residuals: {},
    meters: {},
    permits: {},
    lockboxes: { [box.id]: box },
    equipmentLocks: {},
    personalLocks: {},
    claims: {},
    turnaroundAnchorIso: new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z',
    coordinatorId,
  };

  function zone(id: Id, label: string, x: number, width: number) {
    const prior = topology.zones.at(-1);
    prior?.adjacentZoneIds.push(id);
    topology.zones.push({
      id,
      label,
      adjacentZoneIds: prior ? [prior.id] : [],
      bounds: { x, y: 0, width, height: 620 },
    });
    return id;
  }

  function node(
    id: Id,
    label: string,
    ratedLabel: string,
    kind: NodeKind,
    zoneId: Id,
    x: number,
    y: number,
    ports: Record<string, Carrier>,
    sourcePorts: Id[] = [],
    criticality?: number,
  ) {
    const n: Topology['nodes'][number] = {
      id,
      label,
      ratedLabel,
      kind,
      layout: { x, y },
      zoneIds: [zoneId],
      sourcePorts,
      ports: Object.entries(ports).map(([portId, carrier]) => ({ id: portId, carrier })),
      transfers: [],
      criticality: criticality ?? (kind === 'RACK_LOAD' ? 10 : 0),
    };
    topology.nodes.push(n);
    return n;
  }

  function switchDevice(
    id: Id,
    label: string,
    ratedLabel: string,
    kind: NodeKind,
    zoneId: Id,
    x: number,
    y: number,
    carrier: Carrier,
    position: SwitchState,
    approved = true,
  ) {
    const n = node(id, label, ratedLabel, kind, zoneId, x, y, { i: carrier, o: carrier });
    const lockable = approved && kind !== 'BLEED_VALVE';
    n.device = {
      lockable,
      approvedIsolationDevice: lockable,
      isolationPosition: 'OPEN',
      procedureId: (approved ? 'ISO-' : 'CTRL-') + id,
    };
    n.transfers.push({
      id: 'T-' + id,
      from: 'i',
      to: 'o',
      direction: kind === 'BLEED_VALVE' ? 'FORWARD' : 'BOTH',
      kind: 'SWITCH',
    });
    site.observations[id] = {
      deviceId: id,
      position,
      fault: 'NONE',
      observedAt: now,
      observedBy: coordinatorId,
      revision: 1,
    };
    return n;
  }

  function edge(from: string, to: string, carrier: Carrier, both = false, residual = false) {
    topology.edges.push({
      id: 'E' + (topology.edges.length + 1),
      from: ref(from),
      to: ref(to),
      carrier,
      type: residual ? 'STORED_RESIDUAL' : carrier,
      direction: both ? 'BOTH' : 'FORWARD',
    });
  }

  function meter(id: Id, label: string, ratedLabel: string, zoneId: Id, x: number, y: number, carrier: Carrier, ...covers: string[]) {
    node(id, label, ratedLabel, 'METER_POINT', zoneId, x, y, { m: carrier });
    topology.meters.push({
      id,
      nodeId: id,
      label,
      covers: covers.map(ref),
      unit: 'V',
      procedureId: 'TEST-' + id,
      precision: 1,
      maximumAgeSeconds: 3600,
    });
    site.meters[id] = [];
  }

  // --- 3 Substation Zones (1180 x 620 canvas) ---
  const zGrid = zone('Z-GRID', '13.8kV Substation Bus', 0, 380);
  const zXfmr = zone('Z-XFMR', 'Step-Up Transformer & 480V Switchyard', 390, 370);
  const zBess = zone('Z-BESS', '800V DC BESS & Solar PV Yard', 770, 410);

  // --- Zone 1: Z-GRID (5 nodes) ---
  // OSHA 29 CFR 1910.269(m)(3)(ii): visible open air-gap disconnect DS-13K MUST be LOCKED_OPEN alongside CB-13K.
  node('GRID-13K', '13.8kV Utility Grid Feed', '13.8kV GRID', 'UTILITY_FEED', zGrid, 75, 130, { e: AC }, ['e']);
  switchDevice('DS-13K', '13.8kV Line Air Disconnect', '13.8kV DISC', 'DISCONNECT', zGrid, 195, 130, AC, 'LOCKED_OPEN');
  switchDevice('CB-13K', '13.8kV Main Grid Breaker', '13.8kV CB', 'BREAKER', zGrid, 315, 130, AC, 'LOCKED_OPEN');
  node('MV-LINE', '13.8kV Overhead Feeder Line', '13.8kV LINE', 'BUS', zGrid, 315, 290, { e: AC });
  meter('M-13K', '13.8kV Phasing Voltmeter', '13.8kV MTR', zGrid, 135, 290, AC, 'MV-LINE.e', 'XFMR-1.mv');

  // --- Zone 2: Z-XFMR (7 nodes) ---
  const xfmr = node(
    'XFMR-1',
    '480V↔13.8kV Step-Up Transformer',
    '480V↔13.8kV',
    'TRANSFORMER',
    zXfmr,
    465,
    290,
    { lv: AC, mv: AC },
  );
  xfmr.transfers.push({ id: 'T-XFMR-1', from: 'lv', to: 'mv', direction: 'BOTH', kind: 'CONVERT' });

  switchDevice('CB-BESS', '480V BESS Tie Breaker', '480V TIE', 'TIE_BREAKER', zXfmr, 585, 290, AC, 'LOCKED_OPEN');
  node('BUS-480', '480V Microgrid AC Bus', '480V BUS', 'BUS', zXfmr, 705, 290, { e: AC });
  meter('M-480', '480V AC Switchyard Meter', '480V MTR', zXfmr, 585, 130, AC, 'BUS-480.e', 'PV-INV.ac', 'INV-1.ac', 'XFMR-1.lv');
  switchDevice('CB-LOAD', '480V Protection Rack Feeder A', '480V CB', 'BREAKER', zXfmr, 705, 430, AC, 'CLOSED');
  switchDevice('CB-AUX', '480V Station Aux Feeder B', '480V AUX CB', 'BREAKER', zXfmr, 465, 515, AC, 'OPEN');
  node('CRIT-LOAD', 'Substation SCADA & Protection Rack', '480V 2N RACK', 'RACK_LOAD', zXfmr, 595, 515, { a: AC, b: AC }, [], 10);

  // --- Zone 3: Z-BESS (10 nodes) ---
  node('BESS-DC', '800V DC Lithium BESS Bank', '800V DC BESS', 'GENERATOR', zBess, 1110, 110, { dc: DC }, ['dc']);

  const inv1 = node(
    'INV-1',
    'BESS Bidirectional Inverter',
    '800V DC→480V',
    'UPS',
    zBess,
    935,
    110,
    { dc: DC, ac: AC },
  );
  inv1.transfers.push({ id: 'T-INV-1', from: 'dc', to: 'ac', direction: 'BOTH', kind: 'CONVERT' });

  switchDevice('CB-PV', '480V Solar PV AC Breaker', '480V PV CB', 'BREAKER', zBess, 845, 290, AC, 'LOCKED_OPEN');

  const pvInv = node(
    'PV-INV',
    'Solar PV Inverter & DC-Link',
    '800V DC→480V',
    'UPS',
    zBess,
    965,
    290,
    { dc: DC, ac: AC },
    [],
    1,
  );
  pvInv.transfers.push({ id: 'T-PV-INV', from: 'dc', to: 'ac', direction: 'BOTH', kind: 'CONVERT' });

  // Non-isolating OSHA 1910.147(b) control-circuit trap: Min-Cut MUST deterministically reject PLC-ESTOP!
  switchDevice(
    'PLC-ESTOP',
    'PLC Emergency Stop Control Relay',
    'PLC E-STOP',
    'DISCONNECT',
    zBess,
    1110,
    240,
    DC,
    'OPEN',
    false,
  );

  switchDevice('DC-PV', '800V DC PV Array Disconnect', '800V DC DISC', 'DISCONNECT', zBess, 1110, 375, DC, 'LOCKED_OPEN');
  node('GEN-PV', '800V DC Solar PV Array', '800V DC PV', 'GENERATOR', zBess, 1110, 515, { dc: DC }, ['dc']);

  node('CAP-DC', '800V DC-Link Capacitor Bank', '800.0 V', 'ACCUMULATOR', zBess, 965, 440, { dc: DC });
  switchDevice('GND-DC', '800V DC Capacitor Discharge Switch', '800V DC GND', 'BLEED_VALVE', zBess, 845, 540, DC, 'CLOSED', false);
  meter('M-DC', '800V DC Bus Voltmeter', '800V DC MTR', zBess, 845, 415, DC, 'PV-INV.dc', 'CAP-DC.dc', 'INV-1.dc');

  topology.residuals.push({
    id: 'CAP-DC',
    label: '800V DC-Link Capacitor Bank',
    reservoir: ref('CAP-DC.dc'),
    exposedPorts: [ref('PV-INV.dc')],
    bleedDeviceIds: ['GND-DC'],
    meterIds: ['M-DC'],
    nominalReading: '800.0',
    unit: 'V',
    dischargeProcedureId: 'VENT-CAP-DC',
    reaccumulationPossible: true,
    // RC bleed-down through GND-DC: V(t) = 800·e^(−t/1.5 s) reaches < 0.05 V (displays "0.0") at t0 + ~14.5 s.
    discharge: { kind: 'EXPONENTIAL', tauMinSeconds: 1.5, initialValue: 800 },
  });
  site.residuals['CAP-DC'] = {
    residualId: 'CAP-DC',
    energizedLatch: true,
    dischargeEpoch: 1,
  };

  // --- 21 Physical Edges ---
  // 13.8kV Utility Grid -> DS-13K -> CB-13K -> MV-LINE -> M-13K
  edge('GRID-13K.e', 'DS-13K.i', AC);                               // E1
  edge('DS-13K.o', 'CB-13K.i', AC);                                 // E2
  edge('CB-13K.o', 'MV-LINE.e', AC);                                // E3
  edge('MV-LINE.e', 'M-13K.m', AC);                                 // E4
  // Bidirectional Step-Up Backfeed Spine (4 physical hops: BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE)
  edge('XFMR-1.mv', 'MV-LINE.e', AC, true);                         // E5
  edge('CB-BESS.o', 'XFMR-1.lv', AC, true);                         // E6
  edge('INV-1.ac', 'CB-BESS.i', AC, true);                          // E7
  // Islanded 480V Microgrid Bus + Dual-Feed 2N SCADA Load
  edge('INV-1.ac', 'BUS-480.e', AC, true);                          // E8
  edge('BUS-480.e', 'M-480.m', AC);                                 // E9
  edge('BUS-480.e', 'CB-LOAD.i', AC);                               // E10
  edge('CB-LOAD.o', 'CRIT-LOAD.a', AC);                             // E11
  edge('GRID-13K.e', 'CB-AUX.i', AC);                               // E12
  edge('CB-AUX.o', 'CRIT-LOAD.b', AC);                              // E13
  // 800V DC BESS -> INV-1
  edge('BESS-DC.dc', 'INV-1.dc', DC, true);                         // E14
  // 480V AC -> CB-PV -> PV-INV <- PLC-ESTOP <- DC-PV <- GEN-PV (800V DC)
  edge('BUS-480.e', 'CB-PV.i', AC, true);                           // E15
  edge('CB-PV.o', 'PV-INV.ac', AC, true);                           // E16
  edge('GEN-PV.dc', 'DC-PV.i', DC);                                 // E17
  edge('DC-PV.o', 'PLC-ESTOP.i', DC, true);                         // E18
  edge('PLC-ESTOP.o', 'PV-INV.dc', DC, true);                       // E19
  // 800V DC-Link Capacitor Bank Stored Residual & Discharge Path
  edge('CAP-DC.dc', 'PV-INV.dc', DC, true, true);                   // E20
  edge('CAP-DC.dc', 'GND-DC.i', DC);                                // E21

  site.topologyHash = computeTopologyHash(site.topology);

  function addPermit(
    index: number,
    phase: NormalPhase,
    start: number,
    duration: number,
    hazards: Hazard[],
    devices: Id[],
    worker = options.currentUser,
    prerequisites: Id[] = [],
  ) {
    const bp = MICROGRID_500_PERMIT_BLUEPRINTS[index];
    const issue = options.jiraIssues?.find((j) => j.permitId === bp.permitId);
    const targetNode = topology.nodes.find((n) => n.id === bp.targetNodeId)!;
    const protectedPorts = targetNode.ports.map((p) => ({ nodeId: bp.targetNodeId, portId: p.id }));
    const residualIds = topology.residuals
      .filter((r) => r.exposedPorts.some((p) => p.nodeId === bp.targetNodeId))
      .map((r) => r.id);
    const requiredMeterIds = topology.meters
      .filter((m) => m.covers.some((p) => p.nodeId === bp.targetNodeId))
      .map((m) => m.id)
      .sort();

    const isolationRequirements: IsolationRequirement[] = devices.map((deviceId) => ({
      deviceId,
      requiredPosition: topology.nodes.find((n) => n.id === deviceId)!.device!.isolationPosition,
      purpose: 'ISOLATE',
    }));

    site.permits[bp.permitId] = {
      id: bp.permitId,
      jiraIssueId: issue?.jiraIssueId ?? bp.permitId,
      issueKey: issue?.issueKey ?? bp.defaultIssueKey,
      summary: bp.summary,
      isExample: true,
      phase,
      holds: [],
      scope: {
        targetNodeId: bp.targetNodeId,
        protectedPorts,
        mandatoryDeviceIds: [...devices],
        requiredMeterIds,
        residualIds,
        zoneIds: [bp.zoneId],
        hazards,
        procedureId: 'WORK-' + bp.permitId,
      },
      schedule: {
        durationMinutes: duration,
        releaseMinute: 480,
        deadlineMinute: 720,
        proposedStart: start,
        ...(phase === 'DRAFT' ? {} : { fixedStart: start }),
        prerequisites,
      },
      coordinatorId,
      authorizedWorkerIds: [worker.accountId],
      isolationRequirements,
      topologyHash: site.topologyHash,
      isolationEpoch: 1,
      revision: 1,
    };

    if (phase === 'DRAFT' || devices.length === 0) return;

    const personalLockId = 'PL-' + bp.permitId;
    box.personalLockIds.push(personalLockId);
    site.personalLocks[personalLockId] = {
      id: personalLockId,
      serial: 'SN-' + bp.permitId,
      holderAccountId: worker.accountId,
      holderDisplayName: worker.displayName,
      boxId: box.id,
      appliedAt: now,
    };

    for (const req of isolationRequirements) {
      if (req.purpose !== 'ISOLATE') continue;
      const equipmentLockId = 'EL-' + req.deviceId;
      if (!site.equipmentLocks[equipmentLockId]) {
        box.equipmentLockIds.push(equipmentLockId);
        site.equipmentLocks[equipmentLockId] = {
          id: equipmentLockId,
          deviceId: req.deviceId,
          securedPosition: req.requiredPosition,
          boxId: box.id,
          appliedAt: now,
          appliedBy: coordinatorId,
        };
      }
      const claimId = 'C-' + bp.permitId + '-' + req.deviceId;
      site.claims[claimId] = {
        id: claimId,
        permitId: bp.permitId,
        equipmentLockId,
        personalLockId,
        workerAccountId: worker.accountId,
      };
    }

    if (phase === 'WORK_ACTIVE') {
      for (const meterId of requiredMeterIds) {
        const m = topology.meters.find((item) => item.id === meterId)!;
        site.meters[meterId].push({
          id: 'EV-' + bp.permitId + '-' + meterId,
          permitId: bp.permitId,
          meterId,
          reading: '0.0',
          unit: m.unit,
          measuredAt: now,
          verifiedBy: worker.accountId,
          verifiedByName: worker.displayName,
          instrumentId: 'HV-PHASER-1',
          procedureId: m.procedureId,
          isolationEpoch: 1,
          topologyHash: site.topologyHash,
          validUntil: new Date(Date.parse(now) + m.maximumAgeSeconds * 1000).toISOString(),
          liveDeadLiveCheck: {
            knownLiveSourceLabel: '13.8kV Substation Reference Bus',
            preTestLiveReading: '13800.0',
            targetDeadReading: '0.0',
            postTestLiveReading: '13800.0',
            unit: 'V',
            verifiedAt: now,
          },
        });
      }
    }
  }

  // MG-301: 13.8kV Overhead Feeder Line Work (WORK_ACTIVE, OSHA 29 CFR 1910.269):
  // Visible air-gap disconnect DS-13K + CB-13K + CB-BESS locked open; closing CB-BESS backfeeds 4 hops BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE.
  addPermit(0, 'WORK_ACTIVE', 480, 120, ['LIVE_ELECTRICAL'], ['DS-13K', 'CB-13K', 'CB-BESS'], {
    accountId: 'alice',
    displayName: 'Alice Chen',
  });
  // MG-302: Solar PV Inverter 800V DC-Link Capacitor PM (ISOLATION_LOCKED, owned by currentUser) awaiting GND-DC + 0.0 V on M-DC & M-480
  addPermit(1, 'ISOLATION_LOCKED', 540, 120, ['LIVE_ELECTRICAL'], ['CB-PV', 'DC-PV'], options.currentUser);
  // MG-303: Adjacent Switchyard Hot Work (DRAFT) colliding with MG-301 & MG-302; Algorithm D repairs to 660-720
  addPermit(2, 'DRAFT', 570, 60, ['HOT_WORK'], [], options.currentUser, ['MG-301']);

  return site;
}
