import type {
  AuditEventBody,
  AuditEventRecord,
  AuditEventType,
  DeviceFaultImpact,
  DeviceLockSummary,
  EmergencyLockRemovalRecord,
  FaultResilienceClassification,
  Id,
  IsolationPlan,
  LedgerVerificationResult,
  LoadRedundancyTier,
  LoadSlaStatus,
  NormalPhase,
  Permit,
  PermitEvaluation,
  PortRef,
  ReachabilityResult,
  ReplayFrameDelta,
  ResilienceReport,
  RunbookStep,
  ShiftHandoverRecord,
  SimopsAllocation,
  SimopsConflict,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  StagedRemediationDraft,
  SwitchingRunbook,
  Topology,
  TopologyEdge,
  TopologyNode,
  Witness,
} from '../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  CleanupSiteResponse,
  ExportTopologyResponse,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
  ReplayFramePayload,
  ResolverMethodMap,
  ResolverMethodName,
  ResolverResponse,
  SeedPresetResponse,
  SiteHeadStatusResponse,
  SiteSummary,
  SiteViewPayload,
} from '../../../src/handlers/resolverContract';

export const GENESIS_HASH = '0'.repeat(64);
const CANONICAL_DECIMAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const SAFE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

export function canonicalJsonBrowser(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite number in canonical JSON');
    }
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonBrowser(item))).join(',')}]`;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonBrowser(obj[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported canonical JSON value: ${t}`);
}

export async function sha256HexBrowser(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isExactZeroReading(raw: string): boolean {
  if (!CANONICAL_DECIMAL_RE.test(raw)) return false;
  const unsigned = raw.startsWith('-') ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');
  return /^0+$/.test(intPart) && (fracPart === '' || /^0+$/.test(fracPart));
}

export function isValidCanonicalReading(raw: string): boolean {
  return CANONICAL_DECIMAL_RE.test(raw);
}

const CURRENT_USER = {
  accountId: 'user-lead-operator',
  displayName: 'Jordan Vance (You)',
};

function makeHall4Topology(): Topology {
  const nodes: TopologyNode[] = [
    {
      id: 'UA',
      label: 'Utility Feed A',
      ratedLabel: '480V 3~',
      kind: 'UTILITY_FEED',
      zoneIds: ['Z-SWGR'],
      ports: [{ id: 'out', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: ['out'],
      criticality: 0,
      layout: { x: 105, y: 92 },
    },
    {
      id: 'UPS-A',
      label: 'Online UPS-A',
      ratedLabel: '480V / BATT',
      kind: 'UPS',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 't-upsa', from: 'in', to: 'out', direction: 'FORWARD', kind: 'CONVERT' }],
      sourcePorts: ['out'],
      criticality: 0,
      layout: { x: 105, y: 185 },
    },
    {
      id: 'QA',
      label: 'Main Breaker QA',
      ratedLabel: '480V 1600A',
      kind: 'BREAKER',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 't-qa', from: 'in', to: 'out', direction: 'FORWARD', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'OPEN',
        approvedIsolationDevice: true,
        procedureId: 'PROC-ELEC-QA',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 105, y: 280 },
    },
    {
      id: 'BA',
      label: 'Main Bus A',
      ratedLabel: '480V BUS',
      kind: 'BUS',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'tie', carrier: 'ELECTRICAL_480V' },
        { id: 'pdu', carrier: 'ELECTRICAL_480V' },
        { id: 'pump', carrier: 'ELECTRICAL_480V' },
        { id: 'm', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [
        { id: 'ba-1', from: 'in', to: 'pdu', direction: 'BOTH', kind: 'PASS' },
        { id: 'ba-2', from: 'in', to: 'pump', direction: 'BOTH', kind: 'PASS' },
        { id: 'ba-3', from: 'tie', to: 'pdu', direction: 'BOTH', kind: 'PASS' },
        { id: 'ba-4', from: 'tie', to: 'pump', direction: 'BOTH', kind: 'PASS' },
        { id: 'ba-5', from: 'in', to: 'm', direction: 'BOTH', kind: 'PASS' },
        { id: 'ba-6', from: 'tie', to: 'm', direction: 'BOTH', kind: 'PASS' },
      ],
      sourcePorts: [],
      criticality: 2,
      layout: { x: 255, y: 280 },
    },
    {
      id: 'MA',
      label: 'Bus-A Voltmeter',
      ratedLabel: '0.0 V',
      kind: 'METER_POINT',
      zoneIds: ['Z-SWGR'],
      ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 255, y: 175 },
    },
    {
      id: 'PDA',
      label: 'Power Dist PDA',
      ratedLabel: '480V PDU-A',
      kind: 'PDU',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
        { id: 'm', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [
        { id: 'pda-1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'PASS' },
        { id: 'pda-2', from: 'in', to: 'm', direction: 'FORWARD', kind: 'PASS' },
      ],
      sourcePorts: [],
      criticality: 2,
      layout: { x: 255, y: 358 },
    },
    {
      id: 'MD',
      label: 'PDU-A Meter MD',
      ratedLabel: '0.0 V',
      kind: 'METER_POINT',
      zoneIds: ['Z-SWGR'],
      ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 115, y: 358 },
    },
    {
      id: 'TB-1',
      label: 'Bus Tie TB-1',
      ratedLabel: '480V TIE',
      kind: 'TIE_BREAKER',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'a', carrier: 'ELECTRICAL_480V' },
        { id: 'b', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 't-tb1', from: 'b', to: 'a', direction: 'BOTH', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'OPEN',
        approvedIsolationDevice: true,
        procedureId: 'PROC-ELEC-TB1',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 395, y: 225 },
    },
    {
      id: 'UB',
      label: 'Utility Feed B',
      ratedLabel: '480V 3~',
      kind: 'UTILITY_FEED',
      zoneIds: ['Z-SWGR'],
      ports: [{ id: 'out', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: ['out'],
      criticality: 0,
      layout: { x: 540, y: 92 },
    },
    {
      id: 'UPS-B',
      label: 'Online UPS-B',
      ratedLabel: '480V LIVE',
      kind: 'UPS',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
        { id: 'tie', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [
        { id: 'upsb-1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'CONVERT' },
        { id: 'upsb-2', from: 'in', to: 'tie', direction: 'FORWARD', kind: 'CONVERT' },
      ],
      sourcePorts: ['out', 'tie'],
      criticality: 0,
      layout: { x: 540, y: 185 },
    },
    {
      id: 'QB',
      label: 'Reserve Breaker QB',
      ratedLabel: '480V 1600A',
      kind: 'BREAKER',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 't-qb', from: 'in', to: 'out', direction: 'FORWARD', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'OPEN',
        approvedIsolationDevice: true,
        procedureId: 'PROC-ELEC-QB',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 540, y: 280 },
    },
    {
      id: 'BB',
      label: 'Main Bus B',
      ratedLabel: '480V BUS',
      kind: 'BUS',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'pdu', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 'bb-1', from: 'in', to: 'pdu', direction: 'BOTH', kind: 'PASS' }],
      sourcePorts: [],
      criticality: 2,
      layout: { x: 645, y: 280 },
    },
    {
      id: 'PDB',
      label: 'Power Dist PDB',
      ratedLabel: '480V PDU-B',
      kind: 'PDU',
      zoneIds: ['Z-SWGR'],
      ports: [
        { id: 'in', carrier: 'ELECTRICAL_480V' },
        { id: 'out', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: 'pdb-1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'PASS' }],
      sourcePorts: [],
      criticality: 2,
      layout: { x: 645, y: 358 },
    },
    {
      id: 'R4',
      label: 'AI GPU Rack Pod R4',
      ratedLabel: 'DUAL A|B 80kW',
      kind: 'RACK_LOAD',
      zoneIds: ['Z-POD'],
      ports: [
        { id: 'a', carrier: 'ELECTRICAL_480V' },
        { id: 'b', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [],
      sourcePorts: [],
      criticality: 10,
      layout: { x: 925, y: 265 },
    },
    {
      id: 'CH4',
      label: 'Facility Chiller CH4',
      ratedLabel: '185 PSI GLYCOL',
      kind: 'CHILLER',
      zoneIds: ['Z-COOL'],
      ports: [{ id: 'out', carrier: 'PRESSURIZED_GLYCOL' }],
      transfers: [],
      sourcePorts: ['out'],
      criticality: 0,
      layout: { x: 105, y: 520 },
    },
    {
      id: 'VS',
      label: 'Supply Valve VS',
      ratedLabel: 'DN150 GLYCOL',
      kind: 'VALVE',
      zoneIds: ['Z-COOL'],
      ports: [
        { id: 'in', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'out', carrier: 'PRESSURIZED_GLYCOL' },
      ],
      transfers: [{ id: 't-vs', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'CLOSED',
        approvedIsolationDevice: true,
        procedureId: 'PROC-FLUID-VS',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 245, y: 520 },
    },
    {
      id: 'P-201',
      label: 'CDU Glycol Pump P-201',
      ratedLabel: '480V + 185 PSI',
      kind: 'PUMP',
      zoneIds: ['Z-COOL'],
      ports: [
        { id: 'elec', carrier: 'ELECTRICAL_480V' },
        { id: 'em', carrier: 'ELECTRICAL_480V' },
        { id: 'suction', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'discharge', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'surge', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'gm', carrier: 'PRESSURIZED_GLYCOL' },
      ],
      transfers: [
        { id: 'p201-e', from: 'elec', to: 'em', direction: 'BOTH', kind: 'PASS' },
        { id: 'p201-g1', from: 'suction', to: 'discharge', direction: 'BOTH', kind: 'PASS' },
        { id: 'p201-g2', from: 'surge', to: 'suction', direction: 'BOTH', kind: 'PASS' },
        { id: 'p201-g3', from: 'surge', to: 'gm', direction: 'BOTH', kind: 'PASS' },
      ],
      sourcePorts: [],
      criticality: 5,
      layout: { x: 395, y: 520 },
    },
    {
      id: 'ME',
      label: 'Motor Terminal Meter ME',
      ratedLabel: '480V PROBE',
      kind: 'METER_POINT',
      zoneIds: ['Z-COOL'],
      ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 310, y: 618 },
    },
    {
      id: 'MG',
      label: 'Casing Pressure Gauge MG',
      ratedLabel: 'PSI GAUGE',
      kind: 'METER_POINT',
      zoneIds: ['Z-COOL'],
      ports: [{ id: 'in', carrier: 'PRESSURIZED_GLYCOL' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 485, y: 618 },
    },
    {
      id: 'VR',
      label: 'Return Valve VR',
      ratedLabel: 'DN150 GLYCOL',
      kind: 'VALVE',
      zoneIds: ['Z-COOL'],
      ports: [
        { id: 'in', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'out', carrier: 'PRESSURIZED_GLYCOL' },
      ],
      transfers: [{ id: 't-vr', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'CLOSED',
        approvedIsolationDevice: true,
        procedureId: 'PROC-FLUID-VR',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 555, y: 520 },
    },
    {
      id: 'CDU4',
      label: 'Coolant Dist CDU-4',
      ratedLabel: '185 PSI MANIFOLD',
      kind: 'CDU',
      zoneIds: ['Z-COOL'],
      ports: [{ id: 'out', carrier: 'PRESSURIZED_GLYCOL' }],
      transfers: [],
      sourcePorts: ['out'],
      criticality: 0,
      layout: { x: 700, y: 520 },
    },
    {
      id: 'A4',
      label: 'Surge Accumulator A4',
      ratedLabel: '185.0 PSI BLADDER',
      kind: 'ACCUMULATOR',
      zoneIds: ['Z-COOL'],
      ports: [
        { id: 'line', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'bleed', carrier: 'PRESSURIZED_GLYCOL' },
      ],
      transfers: [{ id: 'a4-1', from: 'line', to: 'bleed', direction: 'BOTH', kind: 'PASS' }],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 845, y: 495 },
    },
    {
      id: 'BV4',
      label: 'Bleed Valve BV4',
      ratedLabel: 'DRAIN VENT',
      kind: 'BLEED_VALVE',
      zoneIds: ['Z-COOL'],
      ports: [
        { id: 'in', carrier: 'PRESSURIZED_GLYCOL' },
        { id: 'drain', carrier: 'PRESSURIZED_GLYCOL' },
      ],
      transfers: [{ id: 'bv4-1', from: 'in', to: 'drain', direction: 'FORWARD', kind: 'SWITCH' }],
      device: {
        lockable: true,
        isolationPosition: 'OPEN',
        approvedIsolationDevice: true,
        procedureId: 'PROC-BLEED-BV4',
      },
      sourcePorts: [],
      criticality: 0,
      layout: { x: 970, y: 520 },
    },
    {
      id: 'DRAIN4',
      label: 'Glycol Sump DRAIN4',
      ratedLabel: '0 PSI ATM',
      kind: 'EQUIPMENT',
      zoneIds: ['Z-COOL'],
      ports: [{ id: 'in', carrier: 'PRESSURIZED_GLYCOL' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 1075, y: 595 },
    },
  ];

  const edges: TopologyEdge[] = [
    { id: 'e-ua-upsa', from: { nodeId: 'UA', portId: 'out' }, to: { nodeId: 'UPS-A', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-upsa-qa', from: { nodeId: 'UPS-A', portId: 'out' }, to: { nodeId: 'QA', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-qa-ba', from: { nodeId: 'QA', portId: 'out' }, to: { nodeId: 'BA', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-ba-ma', from: { nodeId: 'BA', portId: 'm' }, to: { nodeId: 'MA', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-ba-pda', from: { nodeId: 'BA', portId: 'pdu' }, to: { nodeId: 'PDA', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-pda-md', from: { nodeId: 'PDA', portId: 'm' }, to: { nodeId: 'MD', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-pda-r4', from: { nodeId: 'PDA', portId: 'out' }, to: { nodeId: 'R4', portId: 'a' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-ub-upsb', from: { nodeId: 'UB', portId: 'out' }, to: { nodeId: 'UPS-B', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-upsb-tb1', from: { nodeId: 'UPS-B', portId: 'tie' }, to: { nodeId: 'TB-1', portId: 'b' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'BOTH' },
    { id: 'e-tb1-ba', from: { nodeId: 'TB-1', portId: 'a' }, to: { nodeId: 'BA', portId: 'tie' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'BOTH' },
    { id: 'e-upsb-qb', from: { nodeId: 'UPS-B', portId: 'out' }, to: { nodeId: 'QB', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-qb-bb', from: { nodeId: 'QB', portId: 'out' }, to: { nodeId: 'BB', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-bb-pdb', from: { nodeId: 'BB', portId: 'pdu' }, to: { nodeId: 'PDB', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-pdb-r4', from: { nodeId: 'PDB', portId: 'out' }, to: { nodeId: 'R4', portId: 'b' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-ba-p201', from: { nodeId: 'BA', portId: 'pump' }, to: { nodeId: 'P-201', portId: 'elec' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-p201-me', from: { nodeId: 'P-201', portId: 'em' }, to: { nodeId: 'ME', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'e-ch4-vs', from: { nodeId: 'CH4', portId: 'out' }, to: { nodeId: 'VS', portId: 'in' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'BOTH' },
    { id: 'e-vs-p201', from: { nodeId: 'VS', portId: 'out' }, to: { nodeId: 'P-201', portId: 'suction' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'BOTH' },
    { id: 'e-p201-vr', from: { nodeId: 'P-201', portId: 'discharge' }, to: { nodeId: 'VR', portId: 'in' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'BOTH' },
    { id: 'e-cdu4-vr', from: { nodeId: 'CDU4', portId: 'out' }, to: { nodeId: 'VR', portId: 'out' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'BOTH' },
    { id: 'e-a4-p201', from: { nodeId: 'A4', portId: 'line' }, to: { nodeId: 'P-201', portId: 'surge' }, type: 'STORED_RESIDUAL', carrier: 'PRESSURIZED_GLYCOL', direction: 'BOTH' },
    { id: 'e-p201-mg', from: { nodeId: 'P-201', portId: 'gm' }, to: { nodeId: 'MG', portId: 'in' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'FORWARD' },
    { id: 'e-a4-bv4', from: { nodeId: 'A4', portId: 'bleed' }, to: { nodeId: 'BV4', portId: 'in' }, type: 'STORED_RESIDUAL', carrier: 'PRESSURIZED_GLYCOL', direction: 'FORWARD' },
    { id: 'e-bv4-drain', from: { nodeId: 'BV4', portId: 'drain' }, to: { nodeId: 'DRAIN4', portId: 'in' }, type: 'PRESSURIZED_GLYCOL', carrier: 'PRESSURIZED_GLYCOL', direction: 'FORWARD' },
  ];

  return {
    schemaVersion: 1,
    id: 'hall-4',
    name: 'Hall 4 — AI Data Center Dual-Bus 480V & Liquid Cooling',
    revision: 1,
    verified: true,
    nodes,
    edges,
    zones: [
      {
        id: 'Z-SWGR',
        label: 'Z-SWGR · 480V Switchgear Hall',
        adjacentZoneIds: ['Z-COOL'],
        bounds: { x: 28, y: 26, width: 695, height: 382 },
      },
      {
        id: 'Z-POD',
        label: 'Z-POD · AI GPU Rack Pod 4',
        adjacentZoneIds: ['Z-COOL'],
        bounds: { x: 745, y: 26, width: 390, height: 382 },
      },
      {
        id: 'Z-COOL',
        label: 'Z-COOL · Liquid Cooling Skid',
        adjacentZoneIds: ['Z-SWGR', 'Z-POD'],
        bounds: { x: 28, y: 428, width: 1107, height: 245 },
      },
    ],
    residuals: [
      {
        id: 'RES-A4',
        label: 'Surge Accumulator A4 Trapped Glycol Pressure',
        reservoir: { nodeId: 'A4', portId: 'line' },
        exposedPorts: [
          { nodeId: 'P-201', portId: 'suction' },
          { nodeId: 'P-201', portId: 'surge' },
        ],
        bleedDeviceIds: ['BV4'],
        meterIds: ['MG'],
        nominalReading: '185.0',
        unit: 'PSI',
        dischargeProcedureId: 'PROC-BLEED-BV4',
        reaccumulationPossible: false,
      },
    ],
    meters: [
      {
        id: 'MA',
        nodeId: 'MA',
        label: 'Bus-A Zero-Volt Probe MA',
        covers: [{ nodeId: 'BA', portId: 'in' }],
        unit: 'V',
        precision: 1,
        procedureId: 'PROC-MTR-MA',
        maximumAgeSeconds: 7200,
      },
      {
        id: 'MD',
        nodeId: 'MD',
        label: 'PDU-A Zero-Volt Probe MD',
        covers: [{ nodeId: 'PDA', portId: 'in' }],
        unit: 'V',
        precision: 1,
        procedureId: 'PROC-MTR-MD',
        maximumAgeSeconds: 7200,
      },
      {
        id: 'ME',
        nodeId: 'ME',
        label: 'P-201 Motor 480V Terminal Probe ME',
        covers: [{ nodeId: 'P-201', portId: 'elec' }],
        unit: 'V',
        precision: 1,
        procedureId: 'PROC-MTR-ME',
        maximumAgeSeconds: 7200,
      },
      {
        id: 'MG',
        nodeId: 'MG',
        label: 'P-201 Glycol Pressure Gauge MG',
        covers: [
          { nodeId: 'P-201', portId: 'suction' },
          { nodeId: 'P-201', portId: 'surge' },
        ],
        unit: 'PSI',
        precision: 1,
        procedureId: 'PROC-MTR-MG',
        maximumAgeSeconds: 7200,
      },
    ],
  };
}

function makeProcess200Topology(): Topology {
  const nodes: TopologyNode[] = [
    { id: 'U', label: 'MCC Generator Feed U', ratedLabel: '480V GEN', kind: 'GENERATOR', zoneIds: ['Z-MCC'], ports: [{ id: 'out', carrier: 'ELECTRICAL_480V' }], transfers: [], sourcePorts: ['out'], criticality: 0, layout: { x: 100, y: 120 } },
    { id: 'TX1', label: 'Step-Down TX-1', ratedLabel: '480V XFMR', kind: 'TRANSFORMER', zoneIds: ['Z-MCC'], ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }, { id: 'out', carrier: 'ELECTRICAL_480V' }], transfers: [{ id: 'tx1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'CONVERT' }], sourcePorts: [], criticality: 0, layout: { x: 225, y: 120 } },
    { id: 'Q1', label: 'Feeder Breaker Q1', ratedLabel: '480V BKR', kind: 'BREAKER', zoneIds: ['Z-MCC'], ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }, { id: 'out', carrier: 'ELECTRICAL_480V' }], transfers: [{ id: 'q1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'P-Q1' }, sourcePorts: [], criticality: 0, layout: { x: 350, y: 120 } },
    { id: 'D1', label: 'Local Disconnect D1', ratedLabel: '480V DISC', kind: 'DISCONNECT', zoneIds: ['Z-MCC'], ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }, { id: 'out', carrier: 'ELECTRICAL_480V' }], transfers: [{ id: 'd1', from: 'in', to: 'out', direction: 'FORWARD', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'P-D1' }, sourcePorts: [], criticality: 0, layout: { x: 480, y: 120 } },
    { id: 'P1', label: 'Hydrocarbon Pump P1', ratedLabel: '480V + HC + STM', kind: 'PUMP', zoneIds: ['Z-PROC'], ports: [{ id: 'e', carrier: 'ELECTRICAL_480V' }, { id: 'hi', carrier: 'HYDROCARBON' }, { id: 'ho', carrier: 'HYDROCARBON' }, { id: 'st', carrier: 'PRESSURIZED_STEAM' }], transfers: [], sourcePorts: [], criticality: 8, layout: { x: 480, y: 310 } },
    { id: 'H', label: 'Hydrocarbon Header H', ratedLabel: '240 PSI HC', kind: 'EQUIPMENT', zoneIds: ['Z-PROC'], ports: [{ id: 's', carrier: 'HYDROCARBON' }, { id: 'r', carrier: 'HYDROCARBON' }], transfers: [], sourcePorts: ['s', 'r'], criticality: 0, layout: { x: 110, y: 310 } },
    { id: 'V0', label: 'Header Root Valve V0', ratedLabel: 'HC ROOT', kind: 'VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'out', carrier: 'HYDROCARBON' }], transfers: [{ id: 'v0', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-V0' }, sourcePorts: [], criticality: 0, layout: { x: 230, y: 265 } },
    { id: 'VI', label: 'Inlet Block Valve VI', ratedLabel: 'HC INLET', kind: 'VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'out', carrier: 'HYDROCARBON' }], transfers: [{ id: 'vi', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-VI' }, sourcePorts: [], criticality: 0, layout: { x: 355, y: 265 } },
    { id: 'BY', label: 'Bypass Valve BY', ratedLabel: 'FAILED OPEN!', kind: 'BYPASS_VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'out', carrier: 'HYDROCARBON' }], transfers: [{ id: 'by', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-BY' }, sourcePorts: [], criticality: 0, layout: { x: 355, y: 195 } },
    { id: 'CV', label: 'Discharge Check CV', ratedLabel: 'CHECK VALVE', kind: 'CHECK_VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'out', carrier: 'HYDROCARBON' }], transfers: [{ id: 'cv', from: 'in', to: 'out', direction: 'FORWARD', kind: 'CHECK' }], sourcePorts: [], criticality: 0, layout: { x: 355, y: 365 } },
    { id: 'VO', label: 'Outlet Block Valve VO', ratedLabel: 'HC OUTLET', kind: 'VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'out', carrier: 'HYDROCARBON' }], transfers: [{ id: 'vo', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-VO' }, sourcePorts: [], criticality: 0, layout: { x: 230, y: 365 } },
    { id: 'S', label: 'Steam Header S', ratedLabel: '150 PSI STM', kind: 'EQUIPMENT', zoneIds: ['Z-PROC'], ports: [{ id: 'out', carrier: 'PRESSURIZED_STEAM' }], transfers: [], sourcePorts: ['out'], criticality: 0, layout: { x: 830, y: 255 } },
    { id: 'VS', label: 'Steam Supply VS', ratedLabel: '150 PSI STM', kind: 'VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'PRESSURIZED_STEAM' }, { id: 'out', carrier: 'PRESSURIZED_STEAM' }], transfers: [{ id: 'vs', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-VS' }, sourcePorts: [], criticality: 0, layout: { x: 680, y: 255 } },
    { id: 'VSR', label: 'Steam Condensate VSR', ratedLabel: 'STM RET', kind: 'VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'PRESSURIZED_STEAM' }, { id: 'out', carrier: 'PRESSURIZED_STEAM' }], transfers: [{ id: 'vsr', from: 'in', to: 'out', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'CLOSED', approvedIsolationDevice: true, procedureId: 'P-VSR' }, sourcePorts: [], criticality: 0, layout: { x: 680, y: 355 } },
    { id: 'AH', label: 'HC Surge Pot AH', ratedLabel: '210.0 PSI', kind: 'ACCUMULATOR', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }, { id: 'b', carrier: 'HYDROCARBON' }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 480, y: 455 } },
    { id: 'BH', label: 'HC Flare Bleed BH', ratedLabel: 'FLARE VENT', kind: 'BLEED_VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }], transfers: [], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'P-BH' }, sourcePorts: [], criticality: 0, layout: { x: 610, y: 455 } },
    { id: 'AS', label: 'Steam Trap Drum AS', ratedLabel: '140.0 PSI', kind: 'ACCUMULATOR', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'PRESSURIZED_STEAM' }, { id: 'b', carrier: 'PRESSURIZED_STEAM' }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 760, y: 455 } },
    { id: 'BS', label: 'Steam Blowdown BS', ratedLabel: 'ATM VENT', kind: 'BLEED_VALVE', zoneIds: ['Z-PROC'], ports: [{ id: 'in', carrier: 'PRESSURIZED_STEAM' }], transfers: [], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'P-BS' }, sourcePorts: [], criticality: 0, layout: { x: 890, y: 455 } },
    { id: 'ME', label: 'Motor Probe ME', ratedLabel: '0.0 V', kind: 'METER_POINT', zoneIds: ['Z-MCC'], ports: [{ id: 'in', carrier: 'ELECTRICAL_480V' }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 610, y: 120 } },
    { id: 'MH', label: 'HC Casing Gauge MH', ratedLabel: 'PSI GAUGE', kind: 'METER_POINT', zoneIds: ['Z-FAB'], ports: [{ id: 'in', carrier: 'HYDROCARBON' }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 1015, y: 310 } },
  ];

  const edges: TopologyEdge[] = [
    { id: 'p-1', from: { nodeId: 'U', portId: 'out' }, to: { nodeId: 'TX1', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'p-2', from: { nodeId: 'TX1', portId: 'out' }, to: { nodeId: 'Q1', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'p-3', from: { nodeId: 'Q1', portId: 'out' }, to: { nodeId: 'D1', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'p-4', from: { nodeId: 'D1', portId: 'out' }, to: { nodeId: 'P1', portId: 'e' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'p-5', from: { nodeId: 'D1', portId: 'out' }, to: { nodeId: 'ME', portId: 'in' }, type: 'ELECTRICAL_480V', carrier: 'ELECTRICAL_480V', direction: 'FORWARD' },
    { id: 'p-6', from: { nodeId: 'H', portId: 's' }, to: { nodeId: 'V0', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-7', from: { nodeId: 'V0', portId: 'out' }, to: { nodeId: 'VI', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-8', from: { nodeId: 'VI', portId: 'out' }, to: { nodeId: 'P1', portId: 'hi' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-9', from: { nodeId: 'V0', portId: 'out' }, to: { nodeId: 'BY', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-10', from: { nodeId: 'BY', portId: 'out' }, to: { nodeId: 'P1', portId: 'hi' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-11', from: { nodeId: 'P1', portId: 'ho' }, to: { nodeId: 'CV', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-12', from: { nodeId: 'CV', portId: 'out' }, to: { nodeId: 'VO', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-13', from: { nodeId: 'VO', portId: 'out' }, to: { nodeId: 'H', portId: 'r' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-14', from: { nodeId: 'S', portId: 'out' }, to: { nodeId: 'VS', portId: 'in' }, type: 'PRESSURIZED_STEAM', carrier: 'PRESSURIZED_STEAM', direction: 'BOTH' },
    { id: 'p-15', from: { nodeId: 'VS', portId: 'out' }, to: { nodeId: 'P1', portId: 'st' }, type: 'PRESSURIZED_STEAM', carrier: 'PRESSURIZED_STEAM', direction: 'BOTH' },
    { id: 'p-16', from: { nodeId: 'P1', portId: 'st' }, to: { nodeId: 'VSR', portId: 'in' }, type: 'PRESSURIZED_STEAM', carrier: 'PRESSURIZED_STEAM', direction: 'BOTH' },
    { id: 'p-17', from: { nodeId: 'AH', portId: 'in' }, to: { nodeId: 'P1', portId: 'hi' }, type: 'STORED_RESIDUAL', carrier: 'HYDROCARBON', direction: 'BOTH' },
    { id: 'p-18', from: { nodeId: 'AH', portId: 'b' }, to: { nodeId: 'BH', portId: 'in' }, type: 'STORED_RESIDUAL', carrier: 'HYDROCARBON', direction: 'FORWARD' },
    { id: 'p-19', from: { nodeId: 'AS', portId: 'in' }, to: { nodeId: 'P1', portId: 'st' }, type: 'STORED_RESIDUAL', carrier: 'PRESSURIZED_STEAM', direction: 'BOTH' },
    { id: 'p-20', from: { nodeId: 'AS', portId: 'b' }, to: { nodeId: 'BS', portId: 'in' }, type: 'STORED_RESIDUAL', carrier: 'PRESSURIZED_STEAM', direction: 'FORWARD' },
    { id: 'p-21', from: { nodeId: 'P1', portId: 'ho' }, to: { nodeId: 'MH', portId: 'in' }, type: 'HYDROCARBON', carrier: 'HYDROCARBON', direction: 'FORWARD' },
  ];

  return {
    schemaVersion: 1,
    id: 'process-200',
    name: 'Process Unit 200 — Steam-Jacketed Hydrocarbon Pump Loop',
    revision: 1,
    verified: true,
    nodes,
    edges,
    zones: [
      { id: 'Z-MCC', label: 'Z-MCC · Motor Control Center', adjacentZoneIds: ['Z-PROC'], bounds: { x: 35, y: 40, width: 650, height: 135 } },
      { id: 'Z-PROC', label: 'Z-PROC · Hydrocarbon Pump Bay', adjacentZoneIds: ['Z-MCC', 'Z-FAB'], bounds: { x: 35, y: 185, width: 910, height: 345 } },
      { id: 'Z-FAB', label: 'Z-FAB · Adjacent Fabrication Bay', adjacentZoneIds: ['Z-PROC'], bounds: { x: 960, y: 185, width: 140, height: 345 } },
    ],
    residuals: [
      { id: 'RES-AH', label: 'Hydrocarbon Surge Pot AH', reservoir: { nodeId: 'AH', portId: 'in' }, exposedPorts: [{ nodeId: 'P1', portId: 'hi' }], bleedDeviceIds: ['BH'], meterIds: ['MH'], nominalReading: '210.0', unit: 'PSI', dischargeProcedureId: 'P-BH', reaccumulationPossible: true },
    ],
    meters: [
      { id: 'ME', nodeId: 'ME', label: 'Motor Zero-Volt ME', covers: [{ nodeId: 'P1', portId: 'e' }], unit: 'V', precision: 1, procedureId: 'P-ME', maximumAgeSeconds: 7200 },
      { id: 'MH', nodeId: 'MH', label: 'Hydrocarbon Pressure MH', covers: [{ nodeId: 'P1', portId: 'hi' }], unit: 'PSI', precision: 1, procedureId: 'P-MH', maximumAgeSeconds: 7200 },
    ],
  };
}

interface MockSiteRecord {
  snapshot: SiteSnapshot;
  stagedDrafts: StagedRemediationDraft[];
  events: AuditEventRecord[];
  simopsCommitted: boolean;
  snapshotsBySequence?: Record<number, SiteSnapshot>;
}

const mockStore: {
  initialized: boolean;
  activeSiteId: Id;
  sites: Record<Id, MockSiteRecord>;
} = {
  initialized: false,
  activeSiteId: 'hall-4',
  sites: {},
};

async function appendAuditEvent(
  rec: MockSiteRecord,
  params: {
    actor: string;
    actorDisplayName?: string;
    commandId: string;
    eventType: AuditEventType;
    issueKey?: string;
    equipmentId?: string;
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<AuditEventRecord> {
  const prev = rec.events[rec.events.length - 1];
  const sequence = prev ? prev.sequence + 1 : 1;
  const previousHash = prev ? prev.eventHash : GENESIS_HASH;
  const beforeManifestHash = await sha256HexBrowser(`manifest:${rec.snapshot.siteId}:${sequence - 1}`);
  const afterManifestHash = await sha256HexBrowser(`manifest:${rec.snapshot.siteId}:${sequence}:${rec.snapshot.stamp}`);
  const body: AuditEventBody = {
    siteId: rec.snapshot.siteId,
    sequence,
    previousHash,
    actor: params.actor,
    ...(params.actorDisplayName ? { actorDisplayName: params.actorDisplayName } : {}),
    commandId: params.commandId,
    eventType: params.eventType,
    ...(params.issueKey ? { issueKey: params.issueKey } : {}),
    ...(params.equipmentId ? { equipmentId: params.equipmentId } : {}),
    beforeManifestHash,
    afterManifestHash,
    topologyHash: rec.snapshot.topologyHash,
    evidenceHashes: [],
    summary: params.summary,
    ...(params.details ? { details: params.details } : {}),
    timestamp: new Date(Date.UTC(2026, 11, 18, 8, sequence * 4, 0)).toISOString(),
  };
  const eventHash = await sha256HexBrowser(canonicalJsonBrowser(body));
  const record: AuditEventRecord = {
    stamp: rec.snapshot.stamp,
    sequence,
    previousHash,
    eventHash,
    body,
  };
  rec.events.push(record);
  if (!rec.snapshotsBySequence) {
    rec.snapshotsBySequence = {};
  }
  rec.snapshotsBySequence[sequence] = structuredClone(rec.snapshot);
  return record;
}

async function createHall4Record(): Promise<MockSiteRecord> {
  const topology = makeHall4Topology();
  const topologyHash = await sha256HexBrowser(canonicalJsonBrowser(topology));
  const nowIso = '2026-12-18T08:15:00.000Z';

  const snapshot: SiteSnapshot = {
    siteId: 'hall-4',
    projectKey: 'DC',
    isExample: true,
    revision: 6,
    stamp: 'stamp-hall4-r6',
    topologyHash,
    topology,
    turnaroundAnchorIso: '2026-12-18T00:00:00.000Z',
    observations: {
      QA: { deviceId: 'QA', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'TB-1': { deviceId: 'TB-1', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      QB: { deviceId: 'QB', position: 'OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      VS: { deviceId: 'VS', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 2 },
      VR: { deviceId: 'VR', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 2 },
      BV4: { deviceId: 'BV4', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 2 },
    },
    residuals: {
      'RES-A4': {
        residualId: 'RES-A4',
        energizedLatch: true,
        dischargeEpoch: 1,
      },
    },
    meters: {
      MA: [
        {
          id: 'ev-ma-1',
          meterId: 'MA',
          reading: '0.0',
          unit: 'V',
          measuredAt: nowIso,
          verifiedBy: 'user-alice',
          verifiedByName: 'Alice Chen',
          instrumentId: 'FLUKE-87V-01',
          procedureId: 'PROC-MTR-MA',
          isolationEpoch: 1,
          topologyHash,
          validUntil: '2026-12-19T08:15:00.000Z',
        },
      ],
      MD: [
        {
          id: 'ev-md-1',
          meterId: 'MD',
          reading: '0.0',
          unit: 'V',
          measuredAt: nowIso,
          verifiedBy: 'user-maya',
          verifiedByName: 'Maya Patel',
          instrumentId: 'FLUKE-87V-02',
          procedureId: 'PROC-MTR-MD',
          isolationEpoch: 1,
          topologyHash,
          validUntil: '2026-12-19T08:15:00.000Z',
        },
      ],
      ME: [],
      MG: [],
    },
    permits: {
      'PRM-101': {
        id: 'PRM-101',
        jiraIssueId: '10101',
        issueKey: 'DC-101',
        summary: '[ZeroEnergy Example] Bus-A Cabinet Busbar Torque & Inspection',
        isExample: true,
        phase: 'WORK_ACTIVE',
        holds: [],
        scope: {
          targetNodeId: 'BA',
          protectedPorts: [{ nodeId: 'BA', portId: 'in' }, { nodeId: 'BA', portId: 'tie' }],
          mandatoryDeviceIds: ['QA', 'TB-1'],
          requiredMeterIds: ['MA'],
          residualIds: [],
          zoneIds: ['Z-SWGR'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'LOTO-DC-101',
        },
        schedule: {
          durationMinutes: 120,
          releaseMinute: 480,
          deadlineMinute: 720,
          proposedStart: 480,
          fixedStart: 480,
          prerequisites: [],
        },
        coordinatorId: 'user-alice',
        authorizedWorkerIds: ['user-alice'],
        isolationRequirements: [
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 2,
      },
      'PRM-102': {
        id: 'PRM-102',
        jiraIssueId: '10102',
        issueKey: 'DC-102',
        summary: '[ZeroEnergy Example] P-201 CDU Pump Seal Swap & Coolant Opening',
        isExample: true,
        phase: 'ISOLATION_LOCKED',
        holds: [],
        scope: {
          targetNodeId: 'P-201',
          protectedPorts: [
            { nodeId: 'P-201', portId: 'elec' },
            { nodeId: 'P-201', portId: 'suction' },
            { nodeId: 'P-201', portId: 'discharge' },
          ],
          mandatoryDeviceIds: ['QA', 'TB-1', 'VS', 'VR'],
          requiredMeterIds: ['ME', 'MG'],
          residualIds: ['RES-A4'],
          zoneIds: ['Z-COOL'],
          hazards: ['PRESSURIZED_OPENING', 'LIVE_ELECTRICAL'],
          procedureId: 'LOTO-DC-102',
        },
        schedule: {
          durationMinutes: 120,
          releaseMinute: 480,
          deadlineMinute: 780,
          proposedStart: 540,
          fixedStart: 540,
          prerequisites: [],
        },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'VS', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          { deviceId: 'VR', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          { deviceId: 'BV4', requiredPosition: 'OPEN', purpose: 'DISSIPATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 2,
      },
      'PRM-103': {
        id: 'PRM-103',
        jiraIssueId: '10103',
        issueKey: 'DC-103',
        summary: '[ZeroEnergy Example] PDU-A Input Feeder Breaker Calibration',
        isExample: true,
        phase: 'WORK_ACTIVE',
        holds: [],
        scope: {
          targetNodeId: 'PDA',
          protectedPorts: [{ nodeId: 'PDA', portId: 'in' }],
          mandatoryDeviceIds: ['QA', 'TB-1'],
          requiredMeterIds: ['MD'],
          residualIds: [],
          zoneIds: ['Z-SWGR'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'LOTO-DC-103',
        },
        schedule: {
          durationMinutes: 120,
          releaseMinute: 480,
          deadlineMinute: 720,
          proposedStart: 480,
          fixedStart: 480,
          prerequisites: [],
        },
        coordinatorId: 'user-maya',
        authorizedWorkerIds: ['user-maya'],
        isolationRequirements: [
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 2,
      },
      'PRM-104': {
        id: 'PRM-104',
        jiraIssueId: '10104',
        issueKey: 'DC-104',
        summary: '[ZeroEnergy Example] Support Bracket Hot Work Adjacent to P-201',
        isExample: true,
        phase: 'DRAFT',
        holds: [],
        scope: {
          targetNodeId: 'R4',
          protectedPorts: [],
          mandatoryDeviceIds: [],
          requiredMeterIds: [],
          residualIds: [],
          zoneIds: ['Z-POD'],
          hazards: ['HOT_WORK'],
          procedureId: 'HOTWORK-DC-104',
        },
        schedule: {
          durationMinutes: 60,
          releaseMinute: 480,
          deadlineMinute: 720,
          proposedStart: 570,
          prerequisites: ['PRM-103'],
        },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
    },
    lockboxes: {
      'LB-ELEC-A': {
        id: 'LB-ELEC-A',
        label: 'Group Lockbox A (480V Switchgear)',
        coordinatorId: 'user-alice',
        equipmentLockIds: ['EL-QA', 'EL-TB1'],
        personalLockIds: ['PL-ALICE', 'PL-YOU', 'PL-MAYA'],
      },
      'LB-COOL-4': {
        id: 'LB-COOL-4',
        label: 'Group Lockbox C4 (Glycol Skid)',
        coordinatorId: CURRENT_USER.accountId,
        equipmentLockIds: ['EL-VS', 'EL-VR'],
        personalLockIds: ['PL-YOU'],
      },
    },
    equipmentLocks: {
      'EL-QA': { id: 'EL-QA', deviceId: 'QA', securedPosition: 'OPEN', boxId: 'LB-ELEC-A', appliedBy: 'user-alice', appliedAt: nowIso },
      'EL-TB1': { id: 'EL-TB1', deviceId: 'TB-1', securedPosition: 'OPEN', boxId: 'LB-ELEC-A', appliedBy: 'user-alice', appliedAt: nowIso },
      'EL-VS': { id: 'EL-VS', deviceId: 'VS', securedPosition: 'CLOSED', boxId: 'LB-COOL-4', appliedBy: CURRENT_USER.accountId, appliedAt: nowIso },
      'EL-VR': { id: 'EL-VR', deviceId: 'VR', securedPosition: 'CLOSED', boxId: 'LB-COOL-4', appliedBy: CURRENT_USER.accountId, appliedAt: nowIso },
    },
    personalLocks: {
      'PL-ALICE': { id: 'PL-ALICE', serial: 'PAD-A101', holderAccountId: 'user-alice', holderDisplayName: 'Alice Chen', boxId: 'LB-ELEC-A', appliedAt: nowIso },
      'PL-YOU': { id: 'PL-YOU', serial: 'PAD-J202', holderAccountId: CURRENT_USER.accountId, holderDisplayName: CURRENT_USER.displayName, boxId: 'LB-ELEC-A', appliedAt: nowIso },
      'PL-MAYA': { id: 'PL-MAYA', serial: 'PAD-M303', holderAccountId: 'user-maya', holderDisplayName: 'Maya Patel', boxId: 'LB-ELEC-A', appliedAt: nowIso },
    },
    claims: {
      'CL-101-QA': { id: 'CL-101-QA', permitId: 'PRM-101', equipmentLockId: 'EL-QA', personalLockId: 'PL-ALICE', workerAccountId: 'user-alice' },
      'CL-101-TB1': { id: 'CL-101-TB1', permitId: 'PRM-101', equipmentLockId: 'EL-TB1', personalLockId: 'PL-ALICE', workerAccountId: 'user-alice' },
      'CL-102-QA': { id: 'CL-102-QA', permitId: 'PRM-102', equipmentLockId: 'EL-QA', personalLockId: 'PL-YOU', workerAccountId: CURRENT_USER.accountId },
      'CL-102-TB1': { id: 'CL-102-TB1', permitId: 'PRM-102', equipmentLockId: 'EL-TB1', personalLockId: 'PL-YOU', workerAccountId: CURRENT_USER.accountId },
      'CL-102-VS': { id: 'CL-102-VS', permitId: 'PRM-102', equipmentLockId: 'EL-VS', personalLockId: 'PL-YOU', workerAccountId: CURRENT_USER.accountId },
      'CL-102-VR': { id: 'CL-102-VR', permitId: 'PRM-102', equipmentLockId: 'EL-VR', personalLockId: 'PL-YOU', workerAccountId: CURRENT_USER.accountId },
      'CL-103-QA': { id: 'CL-103-QA', permitId: 'PRM-103', equipmentLockId: 'EL-QA', personalLockId: 'PL-MAYA', workerAccountId: 'user-maya' },
      'CL-103-TB1': { id: 'CL-103-TB1', permitId: 'PRM-103', equipmentLockId: 'EL-TB1', personalLockId: 'PL-MAYA', workerAccountId: 'user-maya' },
    },
  };

  const stagedDrafts: StagedRemediationDraft[] = [
    {
      id: 'DRF-ROVO-1',
      siteId: 'hall-4',
      issueKey: 'DC-102',
      remediationType: 'ISOLATION_CHECKLIST',
      rationale: 'Rovo Safety Officer: P-201 primary isolators (QA, TB-1, VS, VR) are locked, but accumulator A4 retains 185.0 PSI. Open bleed valve BV4 and record exact 0.0 V / 0.0 PSI on ME & MG before transitioning DC-102.',
      stagedBy: 'rovo:zeroenergy-safety-officer',
      stagedAt: nowIso,
      status: 'PENDING',
      payload: { equipmentId: 'P-201', bleedDeviceId: 'BV4', meterIds: ['ME', 'MG'] },
    },
  ];

  const rec: MockSiteRecord = {
    snapshot,
    stagedDrafts,
    events: [],
    simopsCommitted: false,
  };

  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'cmd-seed-hall4',
    eventType: 'SITE_SEEDED',
    summary: 'Seeded Hall 4 (24 nodes, 24 conduits, 4 Jira permits DC-101..DC-104) with initial Group Lockbox state.',
  });
  await appendAuditEvent(rec, {
    actor: 'user-alice',
    actorDisplayName: 'Alice Chen',
    commandId: 'cmd-lock-101',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'DC-101',
    equipmentId: 'TB-1',
    summary: 'Affixed personal lock PAD-A101 on Group Lockbox LB-ELEC-A (QA, TB-1) for DC-101.',
  });
  await appendAuditEvent(rec, {
    actor: 'user-maya',
    actorDisplayName: 'Maya Patel',
    commandId: 'cmd-lock-103',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'DC-103',
    equipmentId: 'TB-1',
    summary: 'Affixed personal lock PAD-M303 on Group Lockbox LB-ELEC-A (QA, TB-1) for DC-103.',
  });
  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'cmd-lock-102',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'DC-102',
    equipmentId: 'P-201',
    summary: 'Affixed personal lock PAD-J202 across QA, TB-1, VS, VR for P-201 coolant opening permit DC-102.',
  });
  await appendAuditEvent(rec, {
    actor: 'user-alice',
    actorDisplayName: 'Alice Chen',
    commandId: 'cmd-meter-ma',
    eventType: 'METER_VERIFIED',
    issueKey: 'DC-101',
    equipmentId: 'BA',
    summary: 'Recorded verified canonical 0.0 V reading on MA (instrument FLUKE-87V-01).',
  });
  await appendAuditEvent(rec, {
    actor: 'rovo:zeroenergy-safety-officer',
    actorDisplayName: 'ZeroEnergy Safety Officer',
    commandId: 'cmd-stage-rovo-1',
    eventType: 'REMEDIATION_STAGED',
    issueKey: 'DC-102',
    equipmentId: 'P-201',
    summary: 'Staged BV4 residual bleed & ME/MG 0.0 verification checklist for human operator review.',
  });

  return rec;
}

async function createProcess200Record(): Promise<MockSiteRecord> {
  const topology = makeProcess200Topology();
  const topologyHash = await sha256HexBrowser(canonicalJsonBrowser(topology));
  const nowIso = '2026-12-18T08:20:00.000Z';

  const snapshot: SiteSnapshot = {
    siteId: 'process-200',
    projectKey: 'PU',
    isExample: true,
    revision: 2,
    stamp: 'stamp-proc200-r2',
    topologyHash,
    topology,
    turnaroundAnchorIso: '2026-12-18T00:00:00.000Z',
    observations: {
      Q1: { deviceId: 'Q1', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      D1: { deviceId: 'D1', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      V0: { deviceId: 'V0', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      VI: { deviceId: 'VI', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      BY: { deviceId: 'BY', position: 'FAILED_OPEN', fault: 'STUCK_OPEN', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      VO: { deviceId: 'VO', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      VS: { deviceId: 'VS', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      VSR: { deviceId: 'VSR', position: 'LOCKED_CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      BH: { deviceId: 'BH', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      BS: { deviceId: 'BS', position: 'OPEN', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
    },
    residuals: {
      'RES-AH': { residualId: 'RES-AH', energizedLatch: true, dischargeEpoch: 1 },
    },
    meters: { ME: [], MH: [] },
    permits: {
      'PRM-201': {
        id: 'PRM-201',
        jiraIssueId: '20201',
        issueKey: 'PU-201',
        summary: '[ZeroEnergy Example] Hydrocarbon Pump P1 Impeller Overhaul (Bypass BY Failed Open)',
        isExample: true,
        phase: 'ISOLATION_LOCKED',
        holds: [],
        scope: {
          targetNodeId: 'P1',
          protectedPorts: [{ nodeId: 'P1', portId: 'e' }, { nodeId: 'P1', portId: 'hi' }, { nodeId: 'P1', portId: 'ho' }],
          mandatoryDeviceIds: ['D1', 'V0', 'VO', 'VS', 'VSR'],
          requiredMeterIds: ['ME', 'MH'],
          residualIds: ['RES-AH'],
          zoneIds: ['Z-PROC'],
          hazards: ['PRESSURIZED_OPENING'],
          procedureId: 'LOTO-PU-201',
        },
        schedule: { durationMinutes: 120, releaseMinute: 480, deadlineMinute: 780, proposedStart: 540, fixedStart: 540, prerequisites: [] },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [
          { deviceId: 'D1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'V0', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          { deviceId: 'VO', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          { deviceId: 'VS', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          { deviceId: 'VSR', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
    },
    lockboxes: {
      'LB-PU200': { id: 'LB-PU200', label: 'Unit 200 Lockbox', coordinatorId: CURRENT_USER.accountId, equipmentLockIds: ['EL-D1'], personalLockIds: ['PL-PU-YOU'] },
    },
    equipmentLocks: {
      'EL-D1': { id: 'EL-D1', deviceId: 'D1', securedPosition: 'OPEN', boxId: 'LB-PU200', appliedBy: CURRENT_USER.accountId, appliedAt: nowIso },
    },
    personalLocks: {
      'PL-PU-YOU': { id: 'PL-PU-YOU', serial: 'PAD-J202', holderAccountId: CURRENT_USER.accountId, holderDisplayName: CURRENT_USER.displayName, boxId: 'LB-PU200', appliedAt: nowIso },
    },
    claims: {
      'CL-PU-1': { id: 'CL-PU-1', permitId: 'PRM-201', equipmentLockId: 'EL-D1', personalLockId: 'PL-PU-YOU', workerAccountId: CURRENT_USER.accountId },
    },
  };

  const rec: MockSiteRecord = {
    snapshot,
    stagedDrafts: [],
    events: [],
    simopsCommitted: false,
  };

  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'cmd-seed-pu200',
    eventType: 'SITE_SEEDED',
    issueKey: 'PU-201',
    equipmentId: 'P1',
    summary: 'Seeded Process Unit 200 (20 nodes, BY=FAILED_OPEN bypass fault, CV reverse-leak guard).',
  });
  return rec;
}

function makeMicrogrid500Topology(): Topology {
  const AC = 'ELECTRICAL_480V' as const;
  const DC = 'ELECTRICAL_DC' as const;
  const nodes: TopologyNode[] = [
    // Zone 1: Z-GRID (5 nodes)
    { id: 'GRID-13K', label: '13.8kV Utility Grid Feeder', ratedLabel: '13.8kV 3~', kind: 'UTILITY_FEED', zoneIds: ['Z-GRID'], ports: [{ id: 'e', carrier: AC }], transfers: [], sourcePorts: ['e'], criticality: 0, layout: { x: 85, y: 110 } },
    { id: 'DS-13K', label: '13.8kV Visible Air-Gap Disconnect', ratedLabel: '13.8kV DISC', kind: 'DISCONNECT', zoneIds: ['Z-GRID'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-ds13k', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-DS-13K' }, sourcePorts: [], criticality: 0, layout: { x: 230, y: 110 } },
    { id: 'CB-13K', label: '13.8kV Main Vacuum Breaker', ratedLabel: '13.8kV 1200A', kind: 'BREAKER', zoneIds: ['Z-GRID'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-cb13k', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-CB-13K' }, sourcePorts: [], criticality: 0, layout: { x: 230, y: 245 } },
    { id: 'MV-LINE', label: '13.8kV Distribution Line Bus', ratedLabel: '13.8kV BUS', kind: 'BUS', zoneIds: ['Z-GRID'], ports: [{ id: 'e', carrier: AC }], transfers: [], sourcePorts: [], criticality: 1, layout: { x: 230, y: 390 } },
    { id: 'M-13K', label: '13.8kV HV Phasing Voltmeter', ratedLabel: '13.8kV MTR', kind: 'METER_POINT', zoneIds: ['Z-GRID'], ports: [{ id: 'm', carrier: AC }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 95, y: 390 } },
    // Zone 2: Z-XFMR (7 nodes)
    { id: 'XFMR-1', label: '2.5MVA Step-Up Transformer', ratedLabel: '480V↔13.8kV', kind: 'TRANSFORMER', zoneIds: ['Z-XFMR'], ports: [{ id: 'mv', carrier: AC }, { id: 'lv', carrier: AC }], transfers: [{ id: 't-xfmr1', from: 'mv', to: 'lv', direction: 'BOTH', kind: 'CONVERT' }], sourcePorts: [], criticality: 1, layout: { x: 470, y: 155 } },
    { id: 'CB-BESS', label: '480V BESS Tie Breaker', ratedLabel: '480V TIE', kind: 'TIE_BREAKER', zoneIds: ['Z-XFMR'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-cbbess', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-CB-BESS' }, sourcePorts: [], criticality: 0, layout: { x: 685, y: 155 } },
    { id: 'BUS-480', label: '480V Microgrid Main Bus', ratedLabel: '480V BUS', kind: 'BUS', zoneIds: ['Z-XFMR'], ports: [{ id: 'e', carrier: AC }], transfers: [], sourcePorts: [], criticality: 1, layout: { x: 685, y: 295 } },
    { id: 'M-480', label: '480V Bus Voltmeter', ratedLabel: '480V MTR', kind: 'METER_POINT', zoneIds: ['Z-XFMR'], ports: [{ id: 'm', carrier: AC }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 520, y: 315 } },
    { id: 'CB-LOAD', label: '480V Protection Rack Feeder A', ratedLabel: '480V CB', kind: 'BREAKER', zoneIds: ['Z-XFMR'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-cbload', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-CB-LOAD' }, sourcePorts: [], criticality: 0, layout: { x: 705, y: 430 } },
    { id: 'CB-AUX', label: '480V Station Aux Feeder B', ratedLabel: '480V AUX CB', kind: 'BREAKER', zoneIds: ['Z-XFMR'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-cbaux', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-CB-AUX' }, sourcePorts: [], criticality: 0, layout: { x: 465, y: 515 } },
    { id: 'CRIT-LOAD', label: 'Substation SCADA & Protection Rack', ratedLabel: '480V 2N RACK', kind: 'RACK_LOAD', zoneIds: ['Z-XFMR'], ports: [{ id: 'a', carrier: AC }, { id: 'b', carrier: AC }], transfers: [], sourcePorts: [], criticality: 10, layout: { x: 595, y: 515 } },
    // Zone 3: Z-BESS (10 nodes)
    { id: 'BESS-DC', label: '800V DC Lithium BESS Bank', ratedLabel: '800V DC BESS', kind: 'GENERATOR', zoneIds: ['Z-BESS'], ports: [{ id: 'dc', carrier: DC }], transfers: [], sourcePorts: ['dc'], criticality: 0, layout: { x: 1110, y: 110 } },
    { id: 'INV-1', label: 'BESS Bidirectional Inverter', ratedLabel: '800V DC→480V', kind: 'UPS', zoneIds: ['Z-BESS'], ports: [{ id: 'dc', carrier: DC }, { id: 'ac', carrier: AC }], transfers: [{ id: 't-inv1', from: 'dc', to: 'ac', direction: 'BOTH', kind: 'CONVERT' }], sourcePorts: [], criticality: 0, layout: { x: 935, y: 110 } },
    { id: 'CB-PV', label: '480V Solar PV AC Breaker', ratedLabel: '480V PV CB', kind: 'BREAKER', zoneIds: ['Z-BESS'], ports: [{ id: 'i', carrier: AC }, { id: 'o', carrier: AC }], transfers: [{ id: 't-cbpv', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-CB-PV' }, sourcePorts: [], criticality: 0, layout: { x: 845, y: 290 } },
    { id: 'PV-INV', label: 'Solar PV Inverter & DC-Link', ratedLabel: '800V DC→480V', kind: 'UPS', zoneIds: ['Z-BESS'], ports: [{ id: 'dc', carrier: DC }, { id: 'ac', carrier: AC }], transfers: [{ id: 't-pvinv', from: 'dc', to: 'ac', direction: 'BOTH', kind: 'CONVERT' }], sourcePorts: [], criticality: 1, layout: { x: 965, y: 290 } },
    { id: 'PLC-ESTOP', label: 'PLC Emergency Stop Control Relay', ratedLabel: 'PLC E-STOP', kind: 'DISCONNECT', zoneIds: ['Z-BESS'], ports: [{ id: 'i', carrier: DC }, { id: 'o', carrier: DC }], transfers: [{ id: 't-plc', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: false, isolationPosition: 'OPEN', approvedIsolationDevice: false, procedureId: 'CTRL-ESTOP' }, sourcePorts: [], criticality: 0, layout: { x: 1110, y: 240 } },
    { id: 'DC-PV', label: '800V DC PV Array Disconnect', ratedLabel: '800V DC DISC', kind: 'DISCONNECT', zoneIds: ['Z-BESS'], ports: [{ id: 'i', carrier: DC }, { id: 'o', carrier: DC }], transfers: [{ id: 't-dcpv', from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }], device: { lockable: true, isolationPosition: 'OPEN', approvedIsolationDevice: true, procedureId: 'LOTO-DC-PV' }, sourcePorts: [], criticality: 0, layout: { x: 1110, y: 375 } },
    { id: 'GEN-PV', label: '800V DC Solar PV Array', ratedLabel: '800V DC PV', kind: 'GENERATOR', zoneIds: ['Z-BESS'], ports: [{ id: 'dc', carrier: DC }], transfers: [], sourcePorts: ['dc'], criticality: 0, layout: { x: 1110, y: 515 } },
    { id: 'CAP-DC', label: '800V DC-Link Capacitor Bank', ratedLabel: '800.0 V', kind: 'ACCUMULATOR', zoneIds: ['Z-BESS'], ports: [{ id: 'dc', carrier: DC }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 965, y: 440 } },
    { id: 'GND-DC', label: '800V DC Capacitor Discharge Switch', ratedLabel: '800V DC GND', kind: 'BLEED_VALVE', zoneIds: ['Z-BESS'], ports: [{ id: 'i', carrier: DC }, { id: 'o', carrier: DC }], transfers: [{ id: 't-gnddc', from: 'i', to: 'o', direction: 'FORWARD', kind: 'SWITCH' }], device: { lockable: false, isolationPosition: 'OPEN', approvedIsolationDevice: false, procedureId: 'VENT-CAP-DC' }, sourcePorts: [], criticality: 0, layout: { x: 845, y: 540 } },
    { id: 'M-DC', label: '800V DC Bus Voltmeter', ratedLabel: '800V DC MTR', kind: 'METER_POINT', zoneIds: ['Z-BESS'], ports: [{ id: 'm', carrier: DC }], transfers: [], sourcePorts: [], criticality: 0, layout: { x: 845, y: 415 } },
  ];

  const edges: TopologyEdge[] = [
    { id: 'E1', from: { nodeId: 'GRID-13K', portId: 'e' }, to: { nodeId: 'DS-13K', portId: 'i' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E2', from: { nodeId: 'DS-13K', portId: 'o' }, to: { nodeId: 'CB-13K', portId: 'i' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E3', from: { nodeId: 'CB-13K', portId: 'o' }, to: { nodeId: 'MV-LINE', portId: 'e' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E4', from: { nodeId: 'MV-LINE', portId: 'e' }, to: { nodeId: 'M-13K', portId: 'm' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E5', from: { nodeId: 'XFMR-1', portId: 'mv' }, to: { nodeId: 'MV-LINE', portId: 'e' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E6', from: { nodeId: 'CB-BESS', portId: 'o' }, to: { nodeId: 'XFMR-1', portId: 'lv' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E7', from: { nodeId: 'INV-1', portId: 'ac' }, to: { nodeId: 'CB-BESS', portId: 'i' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E8', from: { nodeId: 'INV-1', portId: 'ac' }, to: { nodeId: 'BUS-480', portId: 'e' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E9', from: { nodeId: 'BUS-480', portId: 'e' }, to: { nodeId: 'M-480', portId: 'm' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E10', from: { nodeId: 'BUS-480', portId: 'e' }, to: { nodeId: 'CB-LOAD', portId: 'i' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E11', from: { nodeId: 'CB-LOAD', portId: 'o' }, to: { nodeId: 'CRIT-LOAD', portId: 'a' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E12', from: { nodeId: 'GRID-13K', portId: 'e' }, to: { nodeId: 'CB-AUX', portId: 'i' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E13', from: { nodeId: 'CB-AUX', portId: 'o' }, to: { nodeId: 'CRIT-LOAD', portId: 'b' }, carrier: AC, direction: 'FORWARD', type: AC },
    { id: 'E14', from: { nodeId: 'BESS-DC', portId: 'dc' }, to: { nodeId: 'INV-1', portId: 'dc' }, carrier: DC, direction: 'BOTH', type: DC },
    { id: 'E15', from: { nodeId: 'BUS-480', portId: 'e' }, to: { nodeId: 'CB-PV', portId: 'i' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E16', from: { nodeId: 'CB-PV', portId: 'o' }, to: { nodeId: 'PV-INV', portId: 'ac' }, carrier: AC, direction: 'BOTH', type: AC },
    { id: 'E17', from: { nodeId: 'GEN-PV', portId: 'dc' }, to: { nodeId: 'DC-PV', portId: 'i' }, carrier: DC, direction: 'FORWARD', type: DC },
    { id: 'E18', from: { nodeId: 'DC-PV', portId: 'o' }, to: { nodeId: 'PLC-ESTOP', portId: 'i' }, carrier: DC, direction: 'BOTH', type: DC },
    { id: 'E19', from: { nodeId: 'PLC-ESTOP', portId: 'o' }, to: { nodeId: 'PV-INV', portId: 'dc' }, carrier: DC, direction: 'BOTH', type: DC },
    { id: 'E20', from: { nodeId: 'CAP-DC', portId: 'dc' }, to: { nodeId: 'PV-INV', portId: 'dc' }, carrier: DC, direction: 'BOTH', type: 'STORED_RESIDUAL' },
    { id: 'E21', from: { nodeId: 'CAP-DC', portId: 'dc' }, to: { nodeId: 'GND-DC', portId: 'i' }, carrier: DC, direction: 'FORWARD', type: DC },
  ];

  return {
    schemaVersion: 1,
    id: 'microgrid-500',
    name: 'Substation 500 — Microgrid BESS & Solar PV Tie',
    revision: 1,
    verified: true,
    nodes,
    edges,
    zones: [
      { id: 'Z-GRID', label: '13.8kV Utility Grid Yard', adjacentZoneIds: ['Z-XFMR'], bounds: { x: 20, y: 30, width: 325, height: 550 } },
      { id: 'Z-XFMR', label: 'Transformer & 480V Switchyard', adjacentZoneIds: ['Z-GRID', 'Z-BESS'], bounds: { x: 375, y: 30, width: 380, height: 550 } },
      { id: 'Z-BESS', label: '800V DC BESS & Solar PV Yard', adjacentZoneIds: ['Z-XFMR'], bounds: { x: 785, y: 30, width: 375, height: 550 } },
    ],
    residuals: [
      {
        id: 'CAP-DC',
        label: '800V DC-Link Capacitor Bank',
        reservoir: { nodeId: 'CAP-DC', portId: 'dc' },
        exposedPorts: [{ nodeId: 'PV-INV', portId: 'dc' }],
        bleedDeviceIds: ['GND-DC'],
        meterIds: ['M-DC'],
        nominalReading: '800.0',
        unit: 'V',
        dischargeProcedureId: 'VENT-CAP-DC',
        reaccumulationPossible: true,
      },
    ],
    meters: [
      { id: 'M-13K', nodeId: 'M-13K', label: '13.8kV HV Phasing Voltmeter', unit: 'V', precision: 1, covers: [{ nodeId: 'MV-LINE', portId: 'e' }], maximumAgeSeconds: 3600, procedureId: 'MTR-M-13K' },
      { id: 'M-480', nodeId: 'M-480', label: '480V Bus Voltmeter', unit: 'V', precision: 1, covers: [{ nodeId: 'BUS-480', portId: 'e' }, { nodeId: 'PV-INV', portId: 'ac' }], maximumAgeSeconds: 3600, procedureId: 'MTR-M-480' },
      { id: 'M-DC', nodeId: 'M-DC', label: '800V DC Bus Voltmeter', unit: 'V', precision: 1, covers: [{ nodeId: 'PV-INV', portId: 'dc' }, { nodeId: 'CAP-DC', portId: 'dc' }, { nodeId: 'INV-1', portId: 'dc' }], maximumAgeSeconds: 3600, procedureId: 'MTR-M-DC' },
    ],
  };
}

async function createMicrogrid500Record(): Promise<MockSiteRecord> {
  const topology = makeMicrogrid500Topology();
  const topologyHash = await sha256HexBrowser(canonicalJsonBrowser(topology));
  const nowIso = '2026-12-18T08:15:00.000Z';

  const snapshot: SiteSnapshot = {
    siteId: 'microgrid-500',
    projectKey: 'MG',
    isExample: true,
    revision: 3,
    stamp: 'stamp-microgrid500-r3',
    topologyHash,
    topology,
    turnaroundAnchorIso: '2026-12-18T00:00:00.000Z',
    observations: {
      'DS-13K': { deviceId: 'DS-13K', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'CB-13K': { deviceId: 'CB-13K', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'CB-BESS': { deviceId: 'CB-BESS', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'CB-LOAD': { deviceId: 'CB-LOAD', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'CB-AUX': { deviceId: 'CB-AUX', position: 'OPEN', fault: 'NONE', observedAt: nowIso, observedBy: 'user-alice', revision: 1 },
      'CB-PV': { deviceId: 'CB-PV', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      'PLC-ESTOP': { deviceId: 'PLC-ESTOP', position: 'OPEN', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      'DC-PV': { deviceId: 'DC-PV', position: 'LOCKED_OPEN', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
      'GND-DC': { deviceId: 'GND-DC', position: 'CLOSED', fault: 'NONE', observedAt: nowIso, observedBy: CURRENT_USER.accountId, revision: 1 },
    },
    residuals: {
      'CAP-DC': { residualId: 'CAP-DC', energizedLatch: true, dischargeEpoch: 1 },
    },
    meters: {
      'M-13K': [
        {
          id: 'ev-m13k-1',
          permitId: 'MG-301',
          meterId: 'M-13K',
          reading: '0.0',
          unit: 'V',
          measuredAt: nowIso,
          verifiedBy: 'user-alice',
          verifiedByName: 'Alice Chen',
          instrumentId: 'HV-PHASER-1',
          procedureId: 'MTR-M-13K',
          isolationEpoch: 1,
          topologyHash,
          validUntil: '2026-12-19T08:15:00.000Z',
          liveDeadLiveCheck: {
            knownLiveSourceLabel: '13.8kV Substation Reference Bus',
            preTestLiveReading: '13800.0',
            targetDeadReading: '0.0',
            postTestLiveReading: '13800.0',
            unit: 'V',
            verifiedAt: nowIso,
          },
        },
      ],
      'M-480': [],
      'M-DC': [],
    },
    permits: {
      'MG-301': {
        id: 'MG-301',
        jiraIssueId: '30301',
        issueKey: 'MG-301',
        summary: '[ZeroEnergy Example] 13.8kV Distribution Line Insulator Replacement',
        isExample: true,
        phase: 'WORK_ACTIVE',
        holds: [],
        scope: {
          targetNodeId: 'MV-LINE',
          protectedPorts: [{ nodeId: 'MV-LINE', portId: 'e' }],
          mandatoryDeviceIds: ['CB-13K', 'CB-BESS'],
          requiredMeterIds: ['M-13K'],
          residualIds: [],
          zoneIds: ['Z-GRID'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'WORK-MG-301',
        },
        schedule: { durationMinutes: 120, releaseMinute: 480, deadlineMinute: 720, proposedStart: 480, fixedStart: 480, prerequisites: [] },
        coordinatorId: 'user-alice',
        authorizedWorkerIds: ['user-alice'],
        isolationRequirements: [
          { deviceId: 'CB-13K', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'CB-BESS', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
      'MG-302': {
        id: 'MG-302',
        jiraIssueId: '30302',
        issueKey: 'MG-302',
        summary: '[ZeroEnergy Example] Solar PV Inverter 800V DC-Link Capacitor PM',
        isExample: true,
        phase: 'ISOLATION_LOCKED',
        holds: [],
        scope: {
          targetNodeId: 'PV-INV',
          protectedPorts: [{ nodeId: 'PV-INV', portId: 'dc' }, { nodeId: 'PV-INV', portId: 'ac' }],
          mandatoryDeviceIds: ['CB-PV', 'DC-PV'],
          requiredMeterIds: ['M-480', 'M-DC'],
          residualIds: ['CAP-DC'],
          zoneIds: ['Z-BESS'],
          hazards: ['LIVE_ELECTRICAL'],
          procedureId: 'WORK-MG-302',
        },
        schedule: { durationMinutes: 120, releaseMinute: 480, deadlineMinute: 720, proposedStart: 540, fixedStart: 540, prerequisites: [] },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [
          { deviceId: 'CB-PV', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'DC-PV', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
      'MG-303': {
        id: 'MG-303',
        jiraIssueId: '30303',
        issueKey: 'MG-303',
        summary: '[ZeroEnergy Example] Switchyard Busway Welding Adjacent to XFMR-1',
        isExample: true,
        phase: 'DRAFT',
        holds: [],
        scope: {
          targetNodeId: 'XFMR-1',
          protectedPorts: [],
          mandatoryDeviceIds: [],
          requiredMeterIds: [],
          residualIds: [],
          zoneIds: ['Z-XFMR'],
          hazards: ['HOT_WORK'],
          procedureId: 'WORK-MG-303',
        },
        schedule: { durationMinutes: 60, releaseMinute: 480, deadlineMinute: 720, proposedStart: 570, prerequisites: ['MG-301'] },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [],
        topologyHash,
        isolationEpoch: 1,
        revision: 1,
      },
    },
    lockboxes: {
      'LB-MG-1': {
        id: 'LB-MG-1',
        label: 'Substation 500 Group Lockbox',
        coordinatorId: 'user-alice',
        equipmentLockIds: ['EL-CB-13K', 'EL-CB-BESS', 'EL-CB-PV', 'EL-DC-PV'],
        personalLockIds: ['PL-MG-301', 'PL-MG-302'],
      },
    },
    equipmentLocks: {
      'EL-CB-13K': { id: 'EL-CB-13K', deviceId: 'CB-13K', securedPosition: 'OPEN', boxId: 'LB-MG-1', appliedBy: 'user-alice', appliedAt: nowIso },
      'EL-CB-BESS': { id: 'EL-CB-BESS', deviceId: 'CB-BESS', securedPosition: 'OPEN', boxId: 'LB-MG-1', appliedBy: 'user-alice', appliedAt: nowIso },
      'EL-CB-PV': { id: 'EL-CB-PV', deviceId: 'CB-PV', securedPosition: 'OPEN', boxId: 'LB-MG-1', appliedBy: CURRENT_USER.accountId, appliedAt: nowIso },
      'EL-DC-PV': { id: 'EL-DC-PV', deviceId: 'DC-PV', securedPosition: 'OPEN', boxId: 'LB-MG-1', appliedBy: CURRENT_USER.accountId, appliedAt: nowIso },
    },
    personalLocks: {
      'PL-MG-301': { id: 'PL-MG-301', serial: 'SN-MG-301', holderAccountId: 'user-alice', holderDisplayName: 'Alice Chen', boxId: 'LB-MG-1', appliedAt: nowIso },
      'PL-MG-302': { id: 'PL-MG-302', serial: 'SN-MG-302', holderAccountId: CURRENT_USER.accountId, holderDisplayName: CURRENT_USER.displayName, boxId: 'LB-MG-1', appliedAt: nowIso },
    },
    claims: {
      'C-MG301-CB13K': { id: 'C-MG301-CB13K', permitId: 'MG-301', equipmentLockId: 'EL-CB-13K', personalLockId: 'PL-MG-301', workerAccountId: 'user-alice' },
      'C-MG301-CBBESS': { id: 'C-MG301-CBBESS', permitId: 'MG-301', equipmentLockId: 'EL-CB-BESS', personalLockId: 'PL-MG-301', workerAccountId: 'user-alice' },
      'C-MG302-CBPV': { id: 'C-MG302-CBPV', permitId: 'MG-302', equipmentLockId: 'EL-CB-PV', personalLockId: 'PL-MG-302', workerAccountId: CURRENT_USER.accountId },
      'C-MG302-DCPV': { id: 'C-MG302-DCPV', permitId: 'MG-302', equipmentLockId: 'EL-DC-PV', personalLockId: 'PL-MG-302', workerAccountId: CURRENT_USER.accountId },
    },
  };

  const rec: MockSiteRecord = {
    snapshot,
    stagedDrafts: [],
    events: [],
    simopsCommitted: false,
    snapshotsBySequence: {},
  };

  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'cmd-seed-mg500',
    eventType: 'SITE_SEEDED',
    issueKey: 'MG-301',
    equipmentId: 'MV-LINE',
    summary: 'Seeded Substation 500 (22 nodes, 21 edges, 800V DC→480V→13.8kV step-up transformer XFMR-1, CAP-DC 800.0 V, PLC-ESTOP trap).',
  });
  await appendAuditEvent(rec, {
    actor: 'user-alice',
    actorDisplayName: 'Alice Chen',
    commandId: 'cmd-mg-lock-301',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'MG-301',
    equipmentId: 'CB-BESS',
    summary: 'Locked CB-13K & CB-BESS OPEN and verified 0.0 V Live-Dead-Live on M-13K for MG-301.',
  });
  return rec;
}

async function ensureInitialized(): Promise<void> {
  if (mockStore.initialized) return;
  mockStore.sites['hall-4'] = await createHall4Record();
  mockStore.sites['process-200'] = await createProcess200Record();
  mockStore.sites['microgrid-500'] = await createMicrogrid500Record();
  mockStore.initialized = true;
}

function deviceBlocksInSnapshot(snapshot: SiteSnapshot, node: TopologyNode, mode: 'OBSERVED' | 'PROOF'): boolean {
  const obs = snapshot.observations[node.id];
  if (node.kind === 'CHECK_VALVE') {
    return false;
  }
  if (!node.device || !obs) return false;
  if (obs.fault === 'STUCK_CLOSED' && node.device.isolationPosition === 'OPEN') return false;
  if (obs.fault === 'STUCK_OPEN' || obs.position === 'FAILED_OPEN') {
    if (node.device.isolationPosition === 'CLOSED') return false;
    return mode === 'OBSERVED';
  }
  if (obs.position === 'UNKNOWN') return false;
  if (node.device.isolationPosition === 'OPEN') {
    const isOpen = obs.position === 'OPEN' || obs.position === 'LOCKED_OPEN';
    return mode === 'PROOF' ? isOpen && (obs.position === 'LOCKED_OPEN' || obs.fault === 'NONE') : isOpen;
  }
  const isClosed = obs.position === 'CLOSED' || obs.position === 'LOCKED_CLOSED';
  return mode === 'PROOF' ? isClosed && (obs.position === 'LOCKED_CLOSED' || obs.fault === 'NONE') : isClosed;
}

function computeMockReachability(snapshot: SiteSnapshot, mode: 'OBSERVED' | 'PROOF'): ReachabilityResult {
  const energizedNodeSet = new Set<Id>();
  const energizedEdgeSet = new Set<Id>();
  const energizedPorts: PortRef[] = [];
  const portKeySet = new Set<string>();

  const markPort = (nodeId: Id, portId: Id) => {
    const key = `${nodeId}:${portId}`;
    if (!portKeySet.has(key)) {
      portKeySet.add(key);
      energizedPorts.push({ nodeId, portId });
    }
    energizedNodeSet.add(nodeId);
  };

  for (const node of snapshot.topology.nodes) {
    for (const sp of node.sourcePorts) {
      markPort(node.id, sp);
    }
  }

  const unresolvedResidualIds: Id[] = [];
  for (const res of snapshot.topology.residuals) {
    const st = snapshot.residuals[res.id];
    const bleedsOpen = res.bleedDeviceIds.every((bid) => {
      const obs = snapshot.observations[bid];
      return obs && (obs.position === 'OPEN' || obs.position === 'LOCKED_OPEN') && obs.fault === 'NONE';
    });
    const metersZero = res.meterIds.every((mid) => {
      const evs = snapshot.meters[mid] ?? [];
      const latest = evs[evs.length - 1];
      return Boolean(latest && isExactZeroReading(latest.reading));
    });
    if (!st || st.energizedLatch || !bleedsOpen || !metersZero) {
      unresolvedResidualIds.push(res.id);
      markPort(res.reservoir.nodeId, res.reservoir.portId);
      for (const ep of res.exposedPorts) {
        markPort(ep.nodeId, ep.portId);
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const node of snapshot.topology.nodes) {
      if (deviceBlocksInSnapshot(snapshot, node, mode)) continue;
      const nodeHasEnergy = node.ports.some((p) => portKeySet.has(`${node.id}:${p.id}`));
      if (!nodeHasEnergy) continue;
      if (node.transfers.length > 0) {
        for (const tr of node.transfers) {
          if (portKeySet.has(`${node.id}:${tr.from}`) && !portKeySet.has(`${node.id}:${tr.to}`)) {
            markPort(node.id, tr.to);
            changed = true;
          }
          if ((tr.direction === 'BOTH' || (mode === 'PROOF' && tr.kind === 'CHECK')) && portKeySet.has(`${node.id}:${tr.to}`) && !portKeySet.has(`${node.id}:${tr.from}`)) {
            markPort(node.id, tr.from);
            changed = true;
          }
        }
      }
    }

    for (const edge of snapshot.topology.edges) {
      const fromNode = snapshot.topology.nodes.find((n) => n.id === edge.from.nodeId);
      const toNode = snapshot.topology.nodes.find((n) => n.id === edge.to.nodeId);
      const fromBlocked = fromNode ? deviceBlocksInSnapshot(snapshot, fromNode, mode) : false;
      const toBlocked = toNode ? deviceBlocksInSnapshot(snapshot, toNode, mode) : false;

      if (portKeySet.has(`${edge.from.nodeId}:${edge.from.portId}`) && !fromBlocked) {
        energizedEdgeSet.add(edge.id);
        if (!toBlocked && !portKeySet.has(`${edge.to.nodeId}:${edge.to.portId}`)) {
          markPort(edge.to.nodeId, edge.to.portId);
          changed = true;
        }
      }
      if (edge.direction === 'BOTH' && portKeySet.has(`${edge.to.nodeId}:${edge.to.portId}`) && !toBlocked) {
        energizedEdgeSet.add(edge.id);
        if (!fromBlocked && !portKeySet.has(`${edge.from.nodeId}:${edge.from.portId}`)) {
          markPort(edge.from.nodeId, edge.from.portId);
          changed = true;
        }
      }
    }
  }

  return {
    mode,
    status: 'COMPLETE',
    energizedPorts,
    energizedNodeIds: Array.from(energizedNodeSet),
    energizedEdgeIds: Array.from(energizedEdgeSet),
    witnesses: [],
    unresolvedResidualIds,
    unknownDeviceIds: Object.values(snapshot.observations)
      .filter((o) => o.position === 'UNKNOWN')
      .map((o) => o.deviceId),
    witnessEnumerationComplete: true,
  };
}

function buildDeviceLocks(snapshot: SiteSnapshot): Record<Id, DeviceLockSummary> {
  const result: Record<Id, DeviceLockSummary> = {};
  for (const node of snapshot.topology.nodes) {
    if (!node.device?.lockable) continue;
    const eqLocks = Object.values(snapshot.equipmentLocks).filter((el) => el.deviceId === node.id && !el.removedAt);
    const eqIds = new Set(eqLocks.map((e) => e.id));
    const activeClaims = Object.values(snapshot.claims).filter((c) => eqIds.has(c.equipmentLockId) && !c.releasedAt);
    const permitIds = Array.from(new Set(activeClaims.map((c) => c.permitId)));
    const issueKeys = permitIds.map((pid) => snapshot.permits[pid]?.issueKey ?? pid);

    const byPersonalLock = new Map<
      Id,
      { lockId: Id; serial: string; holderAccountId: Id; holderDisplayName: string; permitIds: Set<Id>; issueKeys: Set<string> }
    >();

    for (const claim of activeClaims) {
      const pl = snapshot.personalLocks[claim.personalLockId];
      if (!pl || pl.removedAt) continue;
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
      entry.permitIds.add(claim.permitId);
      const ik = snapshot.permits[claim.permitId]?.issueKey;
      if (ik) entry.issueKeys.add(ik);
    }

    const activePersonalLocks = Array.from(byPersonalLock.values()).map((item) => ({
      lockId: item.lockId,
      serial: item.serial,
      holderAccountId: item.holderAccountId,
      holderDisplayName: item.holderDisplayName,
      permitIds: Array.from(item.permitIds),
      issueKeys: Array.from(item.issueKeys),
    }));

    result[node.id] = {
      deviceId: node.id,
      lockCount: activePersonalLocks.length,
      activePermitIds: permitIds,
      activeIssueKeys: issueKeys,
      activePersonalLocks,
      canReleaseEquipmentLock: activePersonalLocks.length === 0 && permitIds.length === 0,
      releaseBlockReasons:
        activePersonalLocks.length > 0
          ? [`OSHA 1910.147(f)(3): ${activePersonalLocks.length} personal padlock(s) remain affixed (${activePersonalLocks.map((l) => l.holderDisplayName).join(', ')}).`]
          : [],
    };
  }
  return result;
}

function buildSimopsPlan(rec: MockSiteRecord, forceRepairedPreview = false): SimopsPlan {
  const permits = Object.values(rec.snapshot.permits);
  const before: SimopsAllocation[] = permits.map((p) => {
    const start = p.schedule.fixedStart ?? p.schedule.proposedStart;
    return {
      permitId: p.id,
      issueKey: p.issueKey,
      startMinute: start,
      endMinute: start + p.schedule.durationMinutes,
      proposedStartMinute: p.schedule.proposedStart,
      fixed: p.schedule.fixedStart !== undefined || p.phase === 'WORK_ACTIVE',
    };
  });

  const initialConflicts: SimopsConflict[] = [];
  if (!rec.simopsCommitted && rec.snapshot.siteId === 'hall-4' && rec.snapshot.permits['PRM-104']) {
    const p104 = rec.snapshot.permits['PRM-104'];
    if (p104.schedule.proposedStart < 660) {
      initialConflicts.push(
        {
          permitA: 'PRM-102',
          permitB: 'PRM-104',
          issueKeyA: 'DC-102',
          issueKeyB: 'DC-104',
          kind: 'SPATIAL_HAZARD',
          overlapStartMinute: Math.max(540, p104.schedule.proposedStart),
          overlapEndMinute: Math.min(660, p104.schedule.proposedStart + p104.schedule.durationMinutes),
          zonePair: ['Z-COOL', 'Z-POD'],
          hazardPair: ['PRESSURIZED_OPENING', 'HOT_WORK'],
          reason: 'Adjacent-zone HOT_WORK (DC-104 in Z-POD) overlaps PRESSURIZED_OPENING (DC-102 in Z-COOL) during 09:30–10:30.',
        },
        {
          permitA: 'PRM-103',
          permitB: 'PRM-104',
          issueKeyA: 'DC-103',
          issueKeyB: 'DC-104',
          kind: 'PREREQUISITE',
          overlapStartMinute: 570,
          overlapEndMinute: 600,
          reason: 'DC-104 starts at 09:30 before prerequisite DC-103 completes at 10:00.',
        },
      );
    }
  }

  if (!rec.simopsCommitted && rec.snapshot.siteId === 'microgrid-500' && rec.snapshot.permits['MG-303']) {
    const p303 = rec.snapshot.permits['MG-303'];
    if (p303.schedule.proposedStart < 660) {
      initialConflicts.push(
        {
          permitA: 'MG-302',
          permitB: 'MG-303',
          issueKeyA: 'MG-302',
          issueKeyB: 'MG-303',
          kind: 'SPATIAL_HAZARD',
          overlapStartMinute: Math.max(540, p303.schedule.proposedStart),
          overlapEndMinute: Math.min(660, p303.schedule.proposedStart + p303.schedule.durationMinutes),
          zonePair: ['Z-BESS', 'Z-XFMR'],
          hazardPair: ['LIVE_ELECTRICAL', 'HOT_WORK'],
          reason: 'Adjacent-zone HOT_WORK (MG-303 in Z-XFMR) overlaps 800V DC PM (MG-302 in Z-BESS) during 09:30–10:30.',
        },
        {
          permitA: 'MG-301',
          permitB: 'MG-303',
          issueKeyA: 'MG-301',
          issueKeyB: 'MG-303',
          kind: 'PREREQUISITE',
          overlapStartMinute: 570,
          overlapEndMinute: 600,
          reason: 'MG-303 starts at 09:30 before prerequisite MG-301 completes at 10:00.',
        },
      );
    }
  }

  const after: SimopsAllocation[] = before.map((alloc) => {
    if (
      (forceRepairedPreview || rec.simopsCommitted) &&
      (alloc.permitId === 'PRM-104' || alloc.permitId === 'MG-303')
    ) {
      return {
        ...alloc,
        startMinute: 660,
        endMinute: 720,
      };
    }
    return alloc;
  });

  return {
    status: 'OPTIMAL',
    initialConflicts,
    repairedConflicts: forceRepairedPreview || rec.simopsCommitted ? [] : initialConflicts,
    before,
    after,
    initialMakespanMinutes: 240,
    optimalMakespanMinutes: 240,
    totalDisplacementMinutes: initialConflicts.length > 0 ? 90 : 0,
    examinedBranches: 6,
  };
}

function buildPermitEvaluations(
  snapshot: SiteSnapshot,
  proofReach: ReachabilityResult,
  deviceLocks: Record<Id, DeviceLockSummary>,
): Record<Id, PermitEvaluation> {
  const out: Record<Id, PermitEvaluation> = {};
  for (const permit of Object.values(snapshot.permits)) {
    const unresolvedResidualIds = permit.scope.residualIds.filter((rid) => proofReach.unresolvedResidualIds.includes(rid));
    const missingMeterIds = permit.scope.requiredMeterIds.filter((mid) => {
      const evs = snapshot.meters[mid] ?? [];
      const latest = evs[evs.length - 1];
      return !latest || !isExactZeroReading(latest.reading);
    });
    const missingIsolators = permit.isolationRequirements.filter((req) => {
      if (req.purpose === 'DISSIPATE') return false;
      const obs = snapshot.observations[req.deviceId];
      if (!obs || obs.fault === 'STUCK_CLOSED' || obs.position === 'FAILED_OPEN') return true;
      return req.requiredPosition === 'OPEN'
        ? obs.position !== 'OPEN' && obs.position !== 'LOCKED_OPEN'
        : obs.position !== 'CLOSED' && obs.position !== 'LOCKED_CLOSED';
    });

    const lockIdsForPermit = new Set(
      Object.values(snapshot.claims)
        .filter((c) => c.permitId === permit.id && !c.releasedAt)
        .map((c) => c.personalLockId),
    );
    const sharedLockCounts = permit.scope.mandatoryDeviceIds.map((did) => deviceLocks[did]?.lockCount ?? 0);
    const lockCount = Math.max(lockIdsForPermit.size, ...sharedLockCounts, 0);

    const hasFaultBackfeed = permit.scope.mandatoryDeviceIds.some((did) => {
      const obs = snapshot.observations[did];
      return obs?.fault === 'STUCK_CLOSED' || obs?.position === 'FAILED_OPEN';
    });

    const zeroEnergyVerified =
      !hasFaultBackfeed &&
      (permit.scope.mandatoryDeviceIds.length > 0 || permit.phase === 'ZERO_ENERGY_VERIFIED' || permit.phase === 'WORK_ACTIVE') &&
      missingIsolators.length === 0 &&
      unresolvedResidualIds.length === 0 &&
      missingMeterIds.length === 0 &&
      lockIdsForPermit.size > 0;

    const lostVerification =
      (permit.phase === 'WORK_ACTIVE' || permit.phase === 'ZERO_ENERGY_VERIFIED') &&
      !zeroEnergyVerified;

    const effectiveState = !snapshot.topology.verified || lostVerification
      ? 'UNKNOWN_UNVERIFIED'
      : hasFaultBackfeed
        ? 'BACKFEED_BLOCKED'
        : zeroEnergyVerified && permit.phase === 'ISOLATION_LOCKED'
          ? 'ZERO_ENERGY_VERIFIED'
          : permit.phase;

    const blockingReasons: string[] = [];
    if (!snapshot.topology.verified) {
      blockingReasons.push('Topology has unverified edits pending safety review.');
    }
    if (hasFaultBackfeed) {
      blockingReasons.push('Mandatory isolator has an injected fault (STUCK_CLOSED / FAILED_OPEN).');
    }
    if (unresolvedResidualIds.length > 0) {
      const residualDesc = unresolvedResidualIds
        .map((rid) => {
          const spec = snapshot.topology.residuals.find((r) => r.id === rid);
          return spec
            ? `${rid}: ${spec.nominalReading} ${spec.unit} — vent ${spec.bleedDeviceIds.join('/') || 'bleed'} first`
            : rid;
        })
        .join('; ');
      blockingReasons.push(`Stored residual energy trapped (${residualDesc}).`);
    }
    if (missingMeterIds.length > 0) {
      blockingReasons.push(`Awaiting canonical "0.0" zero-energy meter verification on ${missingMeterIds.join(', ')}.`);
    }
    if (lockIdsForPermit.size === 0 && permit.scope.mandatoryDeviceIds.length > 0) {
      blockingReasons.push('Personal padlock not yet affixed to Group Lockbox.');
    }

    const phases: NormalPhase[] = [
      'DRAFT',
      'ISOLATION_LOCKED',
      'ZERO_ENERGY_VERIFIED',
      'WORK_ACTIVE',
      'CLEARANCE_REQUESTED',
      'RESTORED',
    ];
    const canTransitionTo = Object.fromEntries(
      phases.map((ph) => {
        if (ph === 'ZERO_ENERGY_VERIFIED' || ph === 'WORK_ACTIVE') {
          return [ph, { allowed: zeroEnergyVerified, reasons: blockingReasons }];
        }
        return [ph, { allowed: true, reasons: [] }];
      }),
    ) as PermitEvaluation['canTransitionTo'];

    out[permit.id] = {
      permitId: permit.id,
      jiraIssueId: permit.jiraIssueId,
      issueKey: permit.issueKey,
      effectiveState,
      zeroEnergyVerified,
      lockCount,
      backfeedCount: hasFaultBackfeed ? 1 : 0,
      hasActiveHazard: hasFaultBackfeed || unresolvedResidualIds.length > 0,
      missingIsolators,
      unresolvedResidualIds,
      missingMeterIds,
      backfeedWitnesses: [],
      blockingReasons,
      canTransitionTo,
    };
  }
  return out;
}

function buildSiteViewPayload(rec: MockSiteRecord): SiteViewPayload {
  const observedReachability = computeMockReachability(rec.snapshot, 'OBSERVED');
  const proofReachability = computeMockReachability(rec.snapshot, 'PROOF');
  const deviceLocks = buildDeviceLocks(rec.snapshot);
  const permitEvaluations = buildPermitEvaluations(rec.snapshot, proofReachability, deviceLocks);
  const simopsPlan = buildSimopsPlan(rec, false);
  const liveJiraIssues: Record<string, JiraIssueLiveStatus> = {};
  for (const p of Object.values(rec.snapshot.permits)) {
    liveJiraIssues[p.jiraIssueId] = {
      issueId: p.jiraIssueId,
      issueKey: p.issueKey,
      summary: p.summary,
      statusName: p.phase === 'WORK_ACTIVE' ? 'In Progress' : p.phase === 'DRAFT' ? 'To Do' : 'Isolation Hold',
      statusCategoryKey: p.phase === 'WORK_ACTIVE' ? 'indeterminate' : 'new',
      dueDate: '2026-12-18',
      accessible: true,
    };
  }
  const headEventHash = rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH;
  return {
    snapshot: structuredClone(rec.snapshot),
    observedReachability,
    proofReachability,
    permitEvaluations,
    deviceLocks,
    simopsPlan,
    liveJiraIssues,
    stagedDrafts: structuredClone(rec.stagedDrafts),
    headEventHash,
    eventCount: rec.events.length,
  };
}

function buildSiteSummary(rec: MockSiteRecord): SiteSummary {
  const view = buildSiteViewPayload(rec);
  const evals = Object.values(view.permitEvaluations);
  const uniquePersonalLocks = Object.values(rec.snapshot.personalLocks).filter((l) => !l.removedAt).length;
  return {
    siteId: rec.snapshot.siteId,
    name: rec.snapshot.topology.name,
    projectKey: rec.snapshot.projectKey,
    isExample: rec.snapshot.isExample,
    revision: rec.snapshot.revision,
    permitCount: evals.length,
    verifiedCount: evals.filter((e) => e.zeroEnergyVerified).length,
    activeLockCount: uniquePersonalLocks,
    hazardCount: evals.filter((e) => e.hasActiveHazard).length,
    simopsConflictCount: view.simopsPlan.initialConflicts.length,
    headEventHash: view.headEventHash,
  };
}

export async function mockInvoke<M extends ResolverMethodName>(
  method: M,
  req: ResolverMethodMap[M]['req'],
): Promise<ResolverResponse<ResolverMethodMap[M]['res']>> {
  await ensureInitialized();

  switch (method) {
    case 'getBootstrap': {
      const r = req as ResolverMethodMap['getBootstrap']['req'];
      const siteIds = Object.keys(mockStore.sites);
      const chosenId =
        r.siteId && mockStore.sites[r.siteId]
          ? r.siteId
          : r.projectKey === 'PU' && mockStore.sites['process-200']
            ? 'process-200'
            : r.projectKey === 'MG' && mockStore.sites['microgrid-500']
              ? 'microgrid-500'
              : siteIds.includes(mockStore.activeSiteId)
                ? mockStore.activeSiteId
                : siteIds[0];

      const activeRec = chosenId ? mockStore.sites[chosenId] : undefined;
      const activeSite = activeRec ? buildSiteViewPayload(activeRec) : undefined;

      let boundPermitForIssue: BootstrapResponse['boundPermitForIssue'];
      if (r.issueKey && activeSite) {
        const found = Object.values(activeSite.snapshot.permits).find((p) => p.issueKey === r.issueKey);
        if (found) {
          boundPermitForIssue = {
            siteId: activeSite.snapshot.siteId,
            permitId: found.id,
            evaluation: activeSite.permitEvaluations[found.id],
          };
        }
      }

      const res: BootstrapResponse = {
        currentUser: CURRENT_USER,
        sites: Object.values(mockStore.sites).map(buildSiteSummary),
        compatibleProjects: [
          { id: '10001', key: 'DC', name: 'Hall 4 Data Center Ops', style: 'company-managed', issueTypeId: '10010', issueTypeName: 'Task', supportsDueDate: true },
          { id: '10002', key: 'PU', name: 'Process Unit 200 Turnaround', style: 'team-managed', issueTypeId: '10011', issueTypeName: 'Task', supportsDueDate: true },
          { id: '10003', key: 'MG', name: 'Substation 500 Grid Ops', style: 'company-managed', issueTypeId: '10012', issueTypeName: 'Task', supportsDueDate: true },
        ],
        filteredProjectNotes: [],
        activeSite,
        boundPermitForIssue,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'getSiteState': {
      const r = req as ResolverMethodMap['getSiteState']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      mockStore.activeSiteId = r.siteId;
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'seedPresetSite': {
      const r = req as ResolverMethodMap['seedPresetSite']['req'];
      const rec =
        r.presetId === 'process-200'
          ? await createProcess200Record()
          : r.presetId === 'microgrid-500'
            ? await createMicrogrid500Record()
            : await createHall4Record();
      rec.snapshot.projectKey = r.projectKey || rec.snapshot.projectKey;
      mockStore.sites[rec.snapshot.siteId] = rec;
      mockStore.activeSiteId = rec.snapshot.siteId;
      const res: SeedPresetResponse = {
        site: buildSiteViewPayload(rec),
        createdIssueKeys: Object.values(rec.snapshot.permits).map((p) => p.issueKey),
        durationMs: 1420,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'cleanupExampleSite': {
      const r = req as ResolverMethodMap['cleanupExampleSite']['req'];
      const rec = mockStore.sites[r.siteId];
      const deletedIssueKeys = rec ? Object.values(rec.snapshot.permits).filter((p) => p.isExample).map((p) => p.issueKey) : [];
      const unboundIssueKeys = rec ? Object.values(rec.snapshot.permits).filter((p) => !p.isExample).map((p) => p.issueKey) : [];
      delete mockStore.sites[r.siteId];
      const remaining = Object.keys(mockStore.sites);
      mockStore.activeSiteId = remaining[0] ?? '';
      const res: CleanupSiteResponse = {
        deletedIssueKeys,
        unboundIssueKeys,
        skippedIssueKeys: [],
        durationMs: 840,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'computeMinCut': {
      const r = req as ResolverMethodMap['computeMinCut']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };

      if (!rec.snapshot.topology.verified) {
        const plan: IsolationPlan = {
          status: 'UNKNOWN_UNVERIFIED',
          targetNodeId: r.equipmentId,
          isolators: [],
          dischargeRequirements: [],
          meterIds: [],
          existingSharedDeviceIds: [],
          affectedLoadIds: [],
          lostRedundancyIds: [],
          blockingWitnesses: [],
          examinedCandidates: 0,
          optimalityProven: false,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: plan as ResolverMethodMap[M]['res'] };
      }

      const tb1Obs = rec.snapshot.observations['TB-1'];
      if (r.siteId === 'hall-4' && tb1Obs?.fault === 'STUCK_CLOSED') {
        const w: Witness = {
          source: { nodeId: 'UPS-B', portId: 'tie' },
          target: { nodeId: r.equipmentId, portId: 'elec' },
          carrier: 'ELECTRICAL_480V',
          physicalEdgeIds: ['e-upsb-tb1', 'e-tb1-ba', 'e-ba-p201'],
          transferIds: ['t-tb1'],
          nodeIds: ['UPS-B', 'TB-1', 'BA', r.equipmentId],
          uncertainDeviceIds: ['TB-1'],
          physicalHops: 3,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        const plan: IsolationPlan = {
          status: 'CANNOT_ISOLATE',
          targetNodeId: r.equipmentId,
          isolators: [],
          dischargeRequirements: [],
          meterIds: [],
          existingSharedDeviceIds: [],
          affectedLoadIds: [],
          lostRedundancyIds: [],
          blockingWitnesses: [w],
          examinedCandidates: 16,
          optimalityProven: true,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: plan as ResolverMethodMap[M]['res'] };
      }

      if (r.siteId === 'microgrid-500') {
        const isPvInv = r.equipmentId === 'PV-INV';
        const plan: IsolationPlan = {
          status: 'OPTIMAL',
          targetNodeId: r.equipmentId,
          isolators: isPvInv
            ? [
                { deviceId: 'CB-PV', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
                { deviceId: 'DC-PV', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
              ]
            : [
                { deviceId: 'CB-13K', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
                { deviceId: 'CB-BESS', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
              ],
          dischargeRequirements: isPvInv
            ? [{ deviceId: 'GND-DC', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }]
            : [],
          meterIds: isPvInv ? ['M-480', 'M-DC'] : ['M-13K'],
          existingSharedDeviceIds: isPvInv ? ['CB-PV', 'DC-PV'] : ['CB-13K', 'CB-BESS'],
          affectedLoadIds: isPvInv ? ['PV-INV'] : ['MV-LINE'],
          lostRedundancyIds: ['CRIT-LOAD'],
          blockingWitnesses: [],
          examinedCandidates: 24,
          optimalityProven: true,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: plan as ResolverMethodMap[M]['res'] };
      }

      if (r.siteId === 'process-200') {
        const plan: IsolationPlan = {
          status: 'OPTIMAL',
          targetNodeId: r.equipmentId,
          isolators: [
            { deviceId: 'D1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
            { deviceId: 'V0', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
            { deviceId: 'VO', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
            { deviceId: 'VS', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
            { deviceId: 'VSR', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
          ],
          dischargeRequirements: [{ deviceId: 'BH', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }],
          meterIds: ['ME', 'MH'],
          existingSharedDeviceIds: ['D1'],
          affectedLoadIds: ['P1'],
          lostRedundancyIds: [],
          blockingWitnesses: [],
          examinedCandidates: 28,
          optimalityProven: true,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: plan as ResolverMethodMap[M]['res'] };
      }

      const isP201 = r.equipmentId === 'P-201';
      const plan: IsolationPlan = {
        status: 'OPTIMAL',
        targetNodeId: r.equipmentId,
        isolators: isP201
          ? [
              { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
              { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
              { deviceId: 'VS', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
              { deviceId: 'VR', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
            ]
          : [
              { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
              { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
            ],
        dischargeRequirements: isP201 ? [{ deviceId: 'BV4', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }] : [],
        meterIds: isP201 ? ['ME', 'MG'] : ['MA'],
        existingSharedDeviceIds: ['QA', 'TB-1'],
        affectedLoadIds: ['PDA', 'P-201'],
        lostRedundancyIds: ['R4'],
        blockingWitnesses: [],
        examinedCandidates: 32,
        optimalityProven: true,
        topologyHash: rec.snapshot.topologyHash,
        snapshotRevision: rec.snapshot.revision,
      };
      return { ok: true, data: plan as ResolverMethodMap[M]['res'] };
    }

    case 'simulateSwitch': {
      const r = req as ResolverMethodMap['simulateSwitch']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };

      const first = r.actions[0];
      const firstObs = first ? rec.snapshot.observations[first.deviceId] : undefined;
      if (
        !rec.snapshot.topology.verified ||
        !first ||
        !firstObs ||
        firstObs.position === 'UNKNOWN' ||
        firstObs.fault !== 'NONE' ||
        firstObs.position === 'FAILED_OPEN'
      ) {
        const unknownSim: SimulationResult = {
          decision: 'UNKNOWN',
          requestedActions: r.actions,
          newlyEnergized: [],
          newlyDeenergized: [],
          newlyAddedSourcePorts: [],
          newlyExposedPermits: [],
          allBlockingPermits: [],
          residualsRecharged: [],
          conflictingLockIds: [],
          safeAlternative: r.serviceGoal
            ? {
                status: 'INFEASIBLE',
                actions: [],
                energizedPathNodeIds: [],
                energizedEdgeIds: [],
                summary: 'No verified safe sequence while topology or device state is unverified/faulted.',
              }
            : undefined,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: unknownSim as ResolverMethodMap[M]['res'] };
      }

      const deviceLocks = buildDeviceLocks(rec.snapshot);
      // Substation 500 4-hop step-up backfeed: BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE
      const closingCbBess =
        r.siteId === 'microgrid-500' &&
        r.actions.some((a) => a.deviceId === 'CB-BESS' && a.desiredPosition === 'CLOSED');
      if (closingCbBess) {
        const lockSummary = deviceLocks['CB-BESS'];
        const permit = rec.snapshot.permits['MG-301'];
        const stepUpWitness: Witness = {
          source: { nodeId: 'BESS-DC', portId: 'dc' },
          target: { nodeId: 'MV-LINE', portId: 'e' },
          carrier: 'ELECTRICAL_480V',
          physicalEdgeIds: ['E14', 'E7', 'E6', 'E5'],
          transferIds: ['t-inv1', 't-cbbess', 't-xfmr1'],
          nodeIds: ['BESS-DC', 'INV-1', 'CB-BESS', 'XFMR-1', 'MV-LINE'],
          uncertainDeviceIds: [],
          physicalHops: 4,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        const blockingPermits = permit
          ? [
              {
                permitId: permit.id,
                jiraIssueId: permit.jiraIssueId,
                issueKey: permit.issueKey,
                lockIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.lockId),
                holderAccountIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.holderAccountId),
                holderDisplayNames: (lockSummary?.activePersonalLocks ?? []).map((l) => l.holderDisplayName),
                witnesses: [stepUpWitness],
                reasons: [
                  '4-hop cross-carrier step-up backfeed (800V DC -> 480V AC -> 13.8kV MV) energizes MV-LINE via BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE.',
                ],
              },
            ]
          : [];
        const sim: SimulationResult = {
          decision: 'BLOCKED',
          requestedActions: r.actions,
          newlyEnergized: [
            { nodeId: 'XFMR-1', portId: 'mv' },
            { nodeId: 'MV-LINE', portId: 'e' },
          ],
          newlyDeenergized: [],
          newlyAddedSourcePorts: [],
          newlyExposedPermits: blockingPermits,
          allBlockingPermits: blockingPermits,
          residualsRecharged: [],
          conflictingLockIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.lockId),
          safeAlternative:
            r.serviceGoal?.targetNodeId === 'CRIT-LOAD'
              ? {
                  status: 'OPTIMAL',
                  actions: [{ deviceId: 'CB-AUX', desiredPosition: 'CLOSED' }],
                  energizedPathNodeIds: ['GRID-13K', 'CB-AUX', 'CRIT-LOAD'],
                  energizedEdgeIds: ['E12', 'E13'],
                  summary: 'Keep CB-BESS LOCKED_OPEN -> Close CB-AUX to energize CRIT-LOAD.b (2N FULL) with 0 MG-301 backfeed exposure.',
                }
              : undefined,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: sim as ResolverMethodMap[M]['res'] };
      }

      // Process Unit 200 multi-step bypass backfeed: Close VI, Open V0 -> H -> V0 -> BY (FAILED_OPEN) -> P1
      const openingProcessV0 =
        r.siteId === 'process-200' &&
        r.actions.some((a) => a.deviceId === 'V0' && a.desiredPosition === 'OPEN');
      if (openingProcessV0) {
        const viClosed =
          r.actions.some((a) => a.deviceId === 'VI' && a.desiredPosition === 'CLOSED') ||
          rec.snapshot.observations['VI']?.position === 'CLOSED';
        const permit = rec.snapshot.permits['PRM-201'];
        const lockSummary = deviceLocks['V0'];
        const witnessNodes = viClosed ? ['H', 'V0', 'BY', 'P1'] : ['H', 'V0', 'VI', 'P1'];
        const witnessEdges = viClosed ? ['p-6', 'p-9', 'p-10'] : ['p-6', 'p-7', 'p-8'];
        const bypassWitness: Witness = {
          source: { nodeId: 'H', portId: 's' },
          target: { nodeId: 'P1', portId: 'hi' },
          carrier: 'HYDROCARBON',
          physicalEdgeIds: witnessEdges,
          transferIds: viClosed ? ['v0', 'by'] : ['v0', 'vi'],
          nodeIds: witnessNodes,
          uncertainDeviceIds: [],
          physicalHops: 3,
          topologyHash: rec.snapshot.topologyHash,
          snapshotRevision: rec.snapshot.revision,
        };
        const blockingPermits = permit
          ? [
              {
                permitId: permit.id,
                jiraIssueId: permit.jiraIssueId,
                issueKey: permit.issueKey,
                lockIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.lockId),
                holderAccountIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.holderAccountId),
                holderDisplayNames: (lockSummary?.activePersonalLocks ?? []).map((l) => l.holderDisplayName),
                witnesses: [bypassWitness],
                reasons: [
                  viClosed
                    ? '3-hop hydrocarbon bypass backfeed through FAILED_OPEN BY energizes P1 via H -> V0 -> BY -> P1 even with VI closed.'
                    : '3-hop hydrocarbon backfeed energizes P1 via H -> V0 -> VI -> P1.',
                ],
              },
            ]
          : [];
        const sim: SimulationResult = {
          decision: 'BLOCKED',
          requestedActions: r.actions,
          newlyEnergized: [{ nodeId: 'P1', portId: 'hi' }],
          newlyDeenergized: [],
          newlyAddedSourcePorts: [],
          newlyExposedPermits: blockingPermits,
          allBlockingPermits: blockingPermits,
          residualsRecharged: ['RES-AH'],
          conflictingLockIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.lockId),
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: sim as ResolverMethodMap[M]['res'] };
      }

      const closingTb1 = first && first.deviceId === 'TB-1' && first.desiredPosition === 'CLOSED';
      const closingQa = first && first.deviceId === 'QA' && first.desiredPosition === 'CLOSED';
      const openingFluid = first && (first.deviceId === 'VS' || first.deviceId === 'VR') && first.desiredPosition === 'OPEN';

      if (closingTb1 || closingQa || openingFluid) {
        const witnessBa: Witness = closingTb1
          ? {
              source: { nodeId: 'UPS-B', portId: 'tie' },
              target: { nodeId: 'BA', portId: 'tie' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e-upsb-tb1', 'e-tb1-ba'],
              transferIds: ['t-tb1'],
              nodeIds: ['UPS-B', 'TB-1', 'BA'],
              uncertainDeviceIds: [],
              physicalHops: 2,
              topologyHash: rec.snapshot.topologyHash,
              snapshotRevision: rec.snapshot.revision,
            }
          : {
              source: { nodeId: 'UPS-A', portId: 'out' },
              target: { nodeId: 'BA', portId: 'in' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e-upsa-qa', 'e-qa-ba'],
              transferIds: ['t-qa'],
              nodeIds: ['UPS-A', 'QA', 'BA'],
              uncertainDeviceIds: [],
              physicalHops: 2,
              topologyHash: rec.snapshot.topologyHash,
              snapshotRevision: rec.snapshot.revision,
            };

        const witnessPda: Witness = closingTb1
          ? {
              source: { nodeId: 'UPS-B', portId: 'tie' },
              target: { nodeId: 'PDA', portId: 'in' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e-upsb-tb1', 'e-tb1-ba', 'e-ba-pda'],
              transferIds: ['t-tb1'],
              nodeIds: ['UPS-B', 'TB-1', 'BA', 'PDA'],
              uncertainDeviceIds: [],
              physicalHops: 3,
              topologyHash: rec.snapshot.topologyHash,
              snapshotRevision: rec.snapshot.revision,
            }
          : {
              source: { nodeId: 'UPS-A', portId: 'out' },
              target: { nodeId: 'PDA', portId: 'in' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e-upsa-qa', 'e-qa-ba', 'e-ba-pda'],
              transferIds: ['t-qa'],
              nodeIds: ['UPS-A', 'QA', 'BA', 'PDA'],
              uncertainDeviceIds: [],
              physicalHops: 3,
              topologyHash: rec.snapshot.topologyHash,
              snapshotRevision: rec.snapshot.revision,
            };

        const witnessP201: Witness = closingTb1
          ? {
              source: { nodeId: 'UPS-B', portId: 'tie' },
              target: { nodeId: 'P-201', portId: 'elec' },
              carrier: 'ELECTRICAL_480V',
              physicalEdgeIds: ['e-upsb-tb1', 'e-tb1-ba', 'e-ba-p201'],
              transferIds: ['t-tb1'],
              nodeIds: ['UPS-B', 'TB-1', 'BA', 'P-201'],
              uncertainDeviceIds: [],
              physicalHops: 3,
              topologyHash: rec.snapshot.topologyHash,
              snapshotRevision: rec.snapshot.revision,
            }
          : closingQa
            ? {
                source: { nodeId: 'UPS-A', portId: 'out' },
                target: { nodeId: 'P-201', portId: 'elec' },
                carrier: 'ELECTRICAL_480V',
                physicalEdgeIds: ['e-upsa-qa', 'e-qa-ba', 'e-ba-p201'],
                transferIds: ['t-qa'],
                nodeIds: ['UPS-A', 'QA', 'BA', 'P-201'],
                uncertainDeviceIds: [],
                physicalHops: 3,
                topologyHash: rec.snapshot.topologyHash,
                snapshotRevision: rec.snapshot.revision,
              }
            : {
                source: { nodeId: first.deviceId === 'VS' ? 'CH4' : 'CDU4', portId: 'out' },
                target: { nodeId: 'P-201', portId: 'suction' },
                carrier: 'PRESSURIZED_GLYCOL',
                physicalEdgeIds: first.deviceId === 'VS' ? ['e-ch4-vs', 'e-vs-p201'] : ['e-cdu4-vr', 'e-p201-vr'],
                transferIds: [],
                nodeIds: first.deviceId === 'VS' ? ['CH4', 'VS', 'P-201'] : ['CDU4', 'VR', 'P-201'],
                uncertainDeviceIds: [],
                physicalHops: 2,
                topologyHash: rec.snapshot.topologyHash,
                snapshotRevision: rec.snapshot.revision,
              };

        const lockSummary = deviceLocks[first.deviceId];
        const blockingPermitIds = (
          lockSummary && lockSummary.activePermitIds.length > 0
            ? lockSummary.activePermitIds
            : Object.keys(rec.snapshot.permits).filter((pid) =>
                rec.snapshot.permits[pid].scope.mandatoryDeviceIds.includes(first.deviceId),
              )
        ).sort();

        const blockingPermits = blockingPermitIds.map((pid) => {
          const permit = rec.snapshot.permits[pid];
          const pLocks = (lockSummary?.activePersonalLocks ?? []).filter((pl) => pl.permitIds.includes(pid));
          const permitWitness =
            !openingFluid && permit.scope.targetNodeId === 'BA'
              ? witnessBa
              : !openingFluid && permit.scope.targetNodeId === 'PDA'
                ? witnessPda
                : witnessP201;
          return {
            permitId: pid,
            jiraIssueId: permit.jiraIssueId,
            issueKey: permit.issueKey,
            lockIds: pLocks.map((l) => l.lockId),
            holderAccountIds: pLocks.map((l) => l.holderAccountId),
            holderDisplayNames: pLocks.map((l) => l.holderDisplayName),
            witnesses: [permitWitness],
            reasons: [
              `${permitWitness.physicalHops}-hop backfeed energizes protected scope via ${permitWitness.nodeIds.join(' -> ')}.`,
              pLocks.length > 0
                ? `Group Lockbox lock held by ${pLocks.map((l) => l.holderDisplayName).join(', ')}.`
                : 'Active permit isolation requirement blocks actuation.',
            ],
          };
        });

        const sim: SimulationResult = {
          decision: 'BLOCKED',
          requestedActions: r.actions,
          newlyEnergized: [
            { nodeId: 'BA', portId: 'tie' },
            { nodeId: 'PDA', portId: 'in' },
            { nodeId: 'P-201', portId: 'elec' },
          ],
          newlyDeenergized: [],
          newlyAddedSourcePorts: [],
          newlyExposedPermits: blockingPermits,
          allBlockingPermits: blockingPermits,
          residualsRecharged: openingFluid ? ['RES-A4'] : [],
          conflictingLockIds: (lockSummary?.activePersonalLocks ?? []).map((l) => l.lockId),
          safeAlternative:
            closingTb1 || r.serviceGoal?.targetNodeId === 'R4'
              ? {
                  status: 'OPTIMAL',
                  actions: [{ deviceId: 'QB', desiredPosition: 'CLOSED' }],
                  energizedPathNodeIds: ['UPS-B', 'QB', 'BB', 'PDB', 'R4'],
                  energizedEdgeIds: ['e-upsb-qb', 'e-qb-bb', 'e-bb-pdb', 'e-pdb-r4'],
                  summary: 'Keep TB-1 LOCKED_OPEN -> Close QB to energize R4.b via Bus B (UPS-B -> QB -> BB -> PDB -> R4.b) with 0 A-side permit exposure.',
                }
              : undefined,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: sim as ResolverMethodMap[M]['res'] };
      }

      // Process 200 or other device locks check when not Hall 4 TB-1/QA/VS/VR
      const targetLockSummary = deviceLocks[first.deviceId];
      if (targetLockSummary && targetLockSummary.activePermitIds.length > 0) {
        const blockingPermits = targetLockSummary.activePermitIds.map((pid) => {
          const permit = rec.snapshot.permits[pid];
          const pLocks = targetLockSummary.activePersonalLocks.filter((pl) => pl.permitIds.includes(pid));
          const w: Witness = {
            source: { nodeId: first.deviceId, portId: 'in' },
            target: { nodeId: permit.scope.targetNodeId, portId: permit.scope.protectedPorts[0]?.portId ?? 'e' },
            carrier: 'ELECTRICAL_480V',
            physicalEdgeIds: [],
            transferIds: [],
            nodeIds: [first.deviceId, permit.scope.targetNodeId],
            uncertainDeviceIds: [],
            physicalHops: 1,
            topologyHash: rec.snapshot.topologyHash,
            snapshotRevision: rec.snapshot.revision,
          };
          return {
            permitId: pid,
            jiraIssueId: permit.jiraIssueId,
            issueKey: permit.issueKey,
            lockIds: pLocks.map((l) => l.lockId),
            holderAccountIds: pLocks.map((l) => l.holderAccountId),
            holderDisplayNames: pLocks.map((l) => l.holderDisplayName),
            witnesses: [w],
            reasons: [`Group Lockbox lock held on ${first.deviceId}.`],
          };
        });
        const sim: SimulationResult = {
          decision: 'BLOCKED',
          requestedActions: r.actions,
          newlyEnergized: [],
          newlyDeenergized: [],
          newlyAddedSourcePorts: [],
          newlyExposedPermits: blockingPermits,
          allBlockingPermits: blockingPermits,
          residualsRecharged: [],
          conflictingLockIds: targetLockSummary.activePersonalLocks.map((l) => l.lockId),
          safeAlternative: r.serviceGoal
            ? {
                status: 'INFEASIBLE',
                actions: [],
                energizedPathNodeIds: [],
                energizedEdgeIds: [],
                summary: `No verified conflict-free alternative restoration path found while ${first.deviceId} remains locked.`,
              }
            : undefined,
          snapshotRevision: rec.snapshot.revision,
        };
        return { ok: true, data: sim as ResolverMethodMap[M]['res'] };
      }

      // Safe switch e.g. Close QB
      const sim: SimulationResult = {
        decision: 'NO_MODELED_CONFLICT',
        requestedActions: r.actions,
        newlyEnergized: [
          { nodeId: 'BB', portId: 'in' },
          { nodeId: 'PDB', portId: 'out' },
          { nodeId: 'R4', portId: 'b' },
        ],
        newlyDeenergized: [],
        newlyAddedSourcePorts: [],
        newlyExposedPermits: [],
        allBlockingPermits: [],
        residualsRecharged: [],
        conflictingLockIds: [],
        safeAlternative: {
          status: 'OPTIMAL',
          actions: r.actions,
          energizedPathNodeIds: ['UPS-B', 'QB', 'BB', 'PDB', 'R4'],
          energizedEdgeIds: ['e-upsb-qb', 'e-qb-bb', 'e-bb-pdb', 'e-pdb-r4'],
          summary: 'Verified conflict-free restoration path UPS-B -> QB -> BB -> PDB -> R4.b.',
        },
        snapshotRevision: rec.snapshot.revision,
      };
      return { ok: true, data: sim as ResolverMethodMap[M]['res'] };
    }

    case 'affixPersonalLock': {
      const r = req as ResolverMethodMap['affixPersonalLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      const plId = 'PL-YOU';
      rec.snapshot.personalLocks[plId] = {
        id: plId,
        serial: 'PAD-J202',
        holderAccountId: CURRENT_USER.accountId,
        holderDisplayName: CURRENT_USER.displayName,
        boxId: 'LB-ELEC-A',
        appliedAt: new Date().toISOString(),
      };

      const targetDevices = r.deviceIds && r.deviceIds.length > 0 ? r.deviceIds : permit.scope.mandatoryDeviceIds;
      for (const did of targetDevices) {
        let eqLock = Object.values(rec.snapshot.equipmentLocks).find((el) => el.deviceId === did && !el.removedAt);
        if (!eqLock) {
          const elId = `EL-${did}`;
          eqLock = {
            id: elId,
            deviceId: did,
            securedPosition: rec.snapshot.topology.nodes.find((n) => n.id === did)?.device?.isolationPosition ?? 'OPEN',
            boxId: 'LB-ELEC-A',
            appliedBy: CURRENT_USER.accountId,
            appliedAt: new Date().toISOString(),
          };
          rec.snapshot.equipmentLocks[elId] = eqLock;
        }
        const claimId = `CL-${permit.id}-${did}-${CURRENT_USER.accountId}`;
        rec.snapshot.claims[claimId] = {
          id: claimId,
          permitId: permit.id,
          equipmentLockId: eqLock.id,
          personalLockId: plId,
          workerAccountId: CURRENT_USER.accountId,
        };
      }

      if (permit.phase === 'DRAFT') {
        permit.phase = 'ISOLATION_LOCKED';
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PADLOCK_AFFIXED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Affixed personal padlock PAD-J202 (${CURRENT_USER.displayName}) for permit ${permit.issueKey}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'releasePersonalLock': {
      const r = req as ResolverMethodMap['releasePersonalLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      let releasedAny = false;
      for (const claim of Object.values(rec.snapshot.claims)) {
        if (claim.permitId === r.permitId && claim.workerAccountId === CURRENT_USER.accountId && !claim.releasedAt) {
          if (!r.deviceIds || r.deviceIds.includes(rec.snapshot.equipmentLocks[claim.equipmentLockId]?.deviceId)) {
            claim.releasedAt = new Date().toISOString();
            releasedAny = true;
          }
        }
      }

      if (!releasedAny) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: 'OSHA 1910.147(e)(3): You may only release your own personal padlock; other workers’ locks remain protected.',
        };
      }

      const stillClaimedByYou = Object.values(rec.snapshot.claims).some(
        (c) => c.workerAccountId === CURRENT_USER.accountId && !c.releasedAt,
      );
      if (!stillClaimedByYou && rec.snapshot.personalLocks['PL-YOU']) {
        rec.snapshot.personalLocks['PL-YOU'].removedAt = new Date().toISOString();
      }

      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PADLOCK_RELEASED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Released personal padlock PAD-J202 (${CURRENT_USER.displayName}) on ${permit.issueKey}. Shared locks held by other permits remain active.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'toggleBleedValve': {
      const r = req as ResolverMethodMap['toggleBleedValve']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };

      rec.snapshot.observations[r.deviceId] = {
        deviceId: r.deviceId,
        position: r.desiredPosition,
        fault: 'NONE',
        observedAt: new Date().toISOString(),
        observedBy: CURRENT_USER.accountId,
        revision: rec.snapshot.revision + 1,
      };

      for (const res of rec.snapshot.topology.residuals) {
        if (res.bleedDeviceIds.includes(r.deviceId)) {
          rec.snapshot.residuals[res.id] = {
            residualId: res.id,
            energizedLatch: r.desiredPosition !== 'OPEN',
            dischargeEpoch: rec.snapshot.revision + 1,
            lastBledAt: r.desiredPosition === 'OPEN' ? new Date().toISOString() : undefined,
            lastBledBy: r.desiredPosition === 'OPEN' ? CURRENT_USER.accountId : undefined,
          };
        }
      }

      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: r.desiredPosition === 'OPEN' ? 'BLEED_VENTED' : 'BLEED_CLOSED',
        equipmentId: r.deviceId,
        summary:
          r.desiredPosition === 'OPEN'
            ? `Opened bleed valve ${r.deviceId} to atmospheric sump; accumulator pressure venting to 0.0 PSI (awaiting meter verification).`
            : `Closed bleed valve ${r.deviceId}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'recordMeterEvidence': {
      const r = req as ResolverMethodMap['recordMeterEvidence']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      const meter = rec.snapshot.topology.meters.find((m) => m.id === r.meterId);
      if (!permit || !meter) return { ok: false, code: 'NOT_FOUND', message: 'Permit or meter not found.' };

      if (!isValidCanonicalReading(r.reading)) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: `Invalid canonical decimal reading "${r.reading}". Enter an exact decimal such as "0.0".`,
        };
      }

      if (!isExactZeroReading(r.reading)) {
        rec.snapshot.meters[meter.id] = [
          ...(rec.snapshot.meters[meter.id] ?? []),
          {
            id: `ev-${meter.id}-live-${Date.now()}`,
            meterId: meter.id,
            reading: r.reading,
            unit: meter.unit,
            measuredAt: new Date().toISOString(),
            verifiedBy: CURRENT_USER.accountId,
            verifiedByName: CURRENT_USER.displayName,
            instrumentId: r.instrumentId || 'FLUKE-87V-CAL',
            procedureId: meter.procedureId,
            isolationEpoch: permit.isolationEpoch,
            topologyHash: rec.snapshot.topologyHash,
            validUntil: '2026-12-19T12:00:00.000Z',
          },
        ];
        for (const res of rec.snapshot.topology.residuals) {
          if (res.meterIds.includes(meter.id)) {
            rec.snapshot.residuals[res.id] = {
              ...(rec.snapshot.residuals[res.id] ?? {
                residualId: res.id,
                energizedLatch: true,
                dischargeEpoch: permit.isolationEpoch,
              }),
              energizedLatch: true,
            };
          }
        }
        rec.snapshot.revision += 1;
        rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
        await appendAuditEvent(rec, {
          actor: CURRENT_USER.accountId,
          actorDisplayName: CURRENT_USER.displayName,
          commandId: r.commandId,
          eventType: 'METER_LIVE_DETECTED',
          issueKey: permit.issueKey,
          equipmentId: meter.id,
          summary: `METER_LIVE_DETECTED: Non-zero reading ${r.reading} ${meter.unit} recorded on ${meter.id} — Zero-Energy verification REJECTED.`,
        });
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `METER_LIVE_DETECTED: ${r.reading} ${meter.unit} on ${meter.id} is non-zero! Zero-energy verification refused and logged to SHA-256 ledger.`,
          details: {
            eventType: 'METER_LIVE_DETECTED',
            meterId: meter.id,
            reading: r.reading,
            unit: meter.unit,
          },
        };
      }

      // Guard: if meter covers a residual whose bleed valve is still closed!
      for (const res of rec.snapshot.topology.residuals) {
        if (res.meterIds.includes(meter.id)) {
          const bleedOpen = res.bleedDeviceIds.every((bid) => {
            const obs = rec.snapshot.observations[bid];
            return obs && (obs.position === 'OPEN' || obs.position === 'LOCKED_OPEN');
          });
          if (!bleedOpen) {
            return {
              ok: false,
              code: 'GUARD_BLOCKED',
              message: `OSHA 1910.147(d)(5): Cannot verify 0.0 ${meter.unit} on ${meter.id} while accumulator ${res.id.replace('RES-', '')} (${res.nominalReading} ${res.unit}) is still trapped! Vent bleed valve ${res.bleedDeviceIds.join(', ')} first.`,
            };
          }
          rec.snapshot.residuals[res.id] = {
            ...rec.snapshot.residuals[res.id],
            energizedLatch: false,
          };
        }
      }

      rec.snapshot.meters[meter.id] = [
        ...(rec.snapshot.meters[meter.id] ?? []),
        {
          id: `ev-${meter.id}-${Date.now()}`,
          meterId: meter.id,
          reading: r.reading,
          unit: meter.unit,
          measuredAt: new Date().toISOString(),
          verifiedBy: CURRENT_USER.accountId,
          verifiedByName: CURRENT_USER.displayName,
          instrumentId: r.instrumentId || 'FLUKE-87V-CAL',
          procedureId: meter.procedureId,
          isolationEpoch: permit.isolationEpoch,
          topologyHash: rec.snapshot.topologyHash,
          validUntil: '2026-12-19T12:00:00.000Z',
          ...(r.liveDeadLiveCheck ? { liveDeadLiveCheck: r.liveDeadLiveCheck } : {}),
        },
      ];

      // Auto-advance permit phase if all required meters + bleeds are satisfied
      const allMetersZero = permit.scope.requiredMeterIds.every((mid) => {
        const evs = rec.snapshot.meters[mid] ?? [];
        const latest = evs[evs.length - 1];
        return Boolean(latest && isExactZeroReading(latest.reading));
      });
      if (allMetersZero && permit.phase === 'ISOLATION_LOCKED') {
        permit.phase = 'ZERO_ENERGY_VERIFIED';
      }

      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'METER_VERIFIED',
        issueKey: permit.issueKey,
        equipmentId: meter.id,
        summary: `Verified exact ${r.reading} ${meter.unit} zero-energy reading on ${meter.id} (${r.instrumentId || 'FLUKE-87V-CAL'}) for ${permit.issueKey}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'transitionPermitPhase': {
      const r = req as ResolverMethodMap['transitionPermitPhase']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      const view = buildSiteViewPayload(rec);
      const ev = view.permitEvaluations[permit.id];
      const check = ev?.canTransitionTo[r.targetPhase];
      if (check && !check.allowed) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: check.reasons.join(' ') || `Transition to ${r.targetPhase} blocked by OSHA 1910.147 guard.`,
        };
      }

      permit.phase = r.targetPhase;
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PERMIT_PHASE_TRANSITIONED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Transitioned permit ${permit.issueKey} to ${r.targetPhase}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'optimizeSimops': {
      const r = req as ResolverMethodMap['optimizeSimops']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const plan = buildSimopsPlan(rec, true);
      if (r.commit) {
        rec.simopsCommitted = true;
        if (rec.snapshot.permits['PRM-104']) {
          rec.snapshot.permits['PRM-104'].schedule.proposedStart = 660;
        }
        if (rec.snapshot.permits['MG-303']) {
          rec.snapshot.permits['MG-303'].schedule.proposedStart = 660;
        }
        const shiftedKey = rec.snapshot.permits['MG-303'] ? 'MG-303' : 'DC-104';
        rec.snapshot.revision += 1;
        rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
        await appendAuditEvent(rec, {
          actor: CURRENT_USER.accountId,
          actorDisplayName: CURRENT_USER.displayName,
          commandId: r.commandId ?? `cmd-simops-${Date.now()}`,
          eventType: 'SIMOPS_OPTIMIZED',
          issueKey: shiftedKey,
          summary: `Committed conflict-free SIMOPS turnaround window: shifted ${shiftedKey} Hot Work from 09:30–10:30 to 11:00–12:00 (Collisions: 2 -> 0).`,
        });
        return {
          ok: true,
          data: { plan: buildSimopsPlan(rec, false), site: buildSiteViewPayload(rec) } as ResolverMethodMap[M]['res'],
        };
      }
      return { ok: true, data: { plan } as ResolverMethodMap[M]['res'] };
    }

    case 'updateTopology': {
      const r = req as ResolverMethodMap['updateTopology']['req'];
      const siteId = r.siteId || mockStore.activeSiteId || 'hall-4';
      let rec = mockStore.sites[siteId];
      const isNewCustomSite = !rec;
      if (!rec) {
        const baseTopology: Topology = r.topology ?? {
          schemaVersion: 1,
          id: siteId,
          name: `${r.projectKey || 'CUSTOM'} — Custom Facility Netlist`,
          revision: 1,
          verified: Boolean(r.markVerified),
          nodes: [],
          edges: [],
          zones: [],
          residuals: [],
          meters: [],
        };
        const initialObs: SiteSnapshot['observations'] = {};
        for (const node of baseTopology.nodes) {
          if (node.device) {
            initialObs[node.id] = {
              deviceId: node.id,
              position: node.device.isolationPosition === 'OPEN' ? 'CLOSED' : 'OPEN',
              fault: 'NONE',
              observedAt: new Date().toISOString(),
              observedBy: CURRENT_USER.accountId,
              revision: 1,
            };
          }
        }
        const initialRes: SiteSnapshot['residuals'] = {};
        for (const res of baseTopology.residuals) {
          initialRes[res.id] = {
            residualId: res.id,
            energizedLatch: true,
            dischargeEpoch: 1,
          };
        }
        const topologyHash = await sha256HexBrowser(canonicalJsonBrowser(baseTopology));
        rec = {
          snapshot: {
            siteId,
            projectKey: r.projectKey?.trim() || 'CUSTOM',
            isExample: false,
            revision: 0,
            stamp: `stamp-${siteId}-r0`,
            topologyHash,
            topology: baseTopology,
            observations: initialObs,
            residuals: initialRes,
            meters: {},
            permits: {},
            lockboxes: {},
            equipmentLocks: {},
            personalLocks: {},
            claims: {},
            turnaroundAnchorIso: '2026-12-18T00:00:00.000Z',
          },
          stagedDrafts: [],
          events: [],
          simopsCommitted: false,
        };
        mockStore.sites[siteId] = rec;
        mockStore.activeSiteId = siteId;
      }

      if (r.faultInjection) {
        const { deviceId, fault } = r.faultInjection;
        const prevObs = rec.snapshot.observations[deviceId];
        rec.snapshot.observations[deviceId] = {
          deviceId,
          position: fault === 'FAILED_OPEN' ? 'FAILED_OPEN' : prevObs?.position ?? 'LOCKED_OPEN',
          fault: fault === 'FAILED_OPEN' ? 'STUCK_OPEN' : fault,
          observedAt: new Date().toISOString(),
          observedBy: CURRENT_USER.accountId,
          revision: rec.snapshot.revision + 1,
        };
      }

      if (r.topology) {
        rec.snapshot.topology = {
          ...r.topology,
          revision: isNewCustomSite ? r.topology.revision : rec.snapshot.topology.revision + 1,
          verified: r.markVerified ?? r.topology.verified,
        };
      } else if (r.jsonText) {
        let parsed: Topology;
        try {
          parsed = JSON.parse(r.jsonText) as Topology;
        } catch {
          return { ok: false, code: 'VALIDATION_ERROR', message: 'Malformed JSON netlist.' };
        }
        if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          return { ok: false, code: 'VALIDATION_ERROR', message: 'JSON netlist must conform to Topology schemaVersion: 1.' };
        }
        for (const n of parsed.nodes) {
          if (!SAFE_ID_RE.test(n.id)) {
            return { ok: false, code: 'VALIDATION_ERROR', message: `Invalid node ID "${n.id}".` };
          }
        }
        rec.snapshot.topology = {
          ...parsed,
          verified: Boolean(r.markVerified),
        };
      } else if (r.csvText) {
        const lines = r.csvText.trim().split(/\r?\n/).filter(Boolean);
        if (lines.length < 2 || !lines[0].startsWith('record,id,payload')) {
          return { ok: false, code: 'VALIDATION_ERROR', message: 'CSV netlist must start with header "record,id,payload".' };
        }
        rec.snapshot.topology = {
          ...rec.snapshot.topology,
          revision: rec.snapshot.topology.revision + 1,
          verified: Boolean(r.markVerified),
        };
      } else if (r.markVerified !== undefined) {
        rec.snapshot.topology.verified = r.markVerified;
      }

      rec.snapshot.topologyHash = await sha256HexBrowser(canonicalJsonBrowser(rec.snapshot.topology));
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'TOPOLOGY_UPDATED',
        equipmentId: r.faultInjection?.deviceId,
        summary: r.faultInjection
          ? `Injected device fault state on ${r.faultInjection.deviceId}: ${r.faultInjection.fault}.`
          : `Updated topology "${rec.snapshot.topology.name}" (verified=${String(rec.snapshot.topology.verified)}).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'exportTopology': {
      const r = req as ResolverMethodMap['exportTopology']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      if (r.format === 'json') {
        const res: ExportTopologyResponse = {
          filename: `${r.siteId}-topology.v1.json`,
          mimeType: 'application/json',
          content: JSON.stringify(rec.snapshot.topology, null, 2),
        };
        return { ok: true, data: res as ResolverMethodMap[M]['res'] };
      }
      const rows: string[] = ['record,id,payload'];
      const esc = (obj: unknown) => `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
      rows.push(`META,${rec.snapshot.topology.id},${esc({ name: rec.snapshot.topology.name, revision: rec.snapshot.topology.revision })}`);
      for (const z of rec.snapshot.topology.zones) rows.push(`ZONE,${z.id},${esc(z)}`);
      for (const n of rec.snapshot.topology.nodes) rows.push(`NODE,${n.id},${esc(n)}`);
      for (const e of rec.snapshot.topology.edges) rows.push(`EDGE,${e.id},${esc(e)}`);
      for (const rs of rec.snapshot.topology.residuals) rows.push(`RESIDUAL,${rs.id},${esc(rs)}`);
      for (const m of rec.snapshot.topology.meters) rows.push(`METER,${m.id},${esc(m)}`);
      const res: ExportTopologyResponse = {
        filename: `${r.siteId}-netlist.v1.csv`,
        mimeType: 'text/csv',
        content: rows.join('\n'),
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'searchJiraIssues': {
      const r = req as ResolverMethodMap['searchJiraIssues']['req'];
      const candidates: JiraSearchCandidate[] = [
        { issueId: '10188', issueKey: 'DC-188', summary: 'Replace UPS-B Harmonic Filter Capacitor Bank', projectKey: 'DC', statusName: 'To Do' },
        { issueId: '10192', issueKey: 'DC-192', summary: 'CDU-4 Secondary Plate Heat Exchanger Flush', projectKey: 'DC', statusName: 'Ready for LOTO' },
        { issueId: '10199', issueKey: 'DC-199', summary: 'Rack Pod R4 Overhead Busway Tap Inspection', projectKey: 'DC', statusName: 'To Do' },
        { issueId: '20215', issueKey: 'PU-215', summary: 'Steam Header Trap Strainer Replacement', projectKey: 'PU', statusName: 'To Do' },
      ];
      const q = (r.query || '').trim().toLowerCase();
      const filtered = candidates.filter(
        (c) =>
          (!r.projectKey || c.projectKey === r.projectKey) &&
          (!q || c.issueKey.toLowerCase().includes(q) || c.summary.toLowerCase().includes(q)),
      );
      return { ok: true, data: filtered as ResolverMethodMap[M]['res'] };
    }

    case 'bindJiraIssue': {
      const r = req as ResolverMethodMap['bindJiraIssue']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const targetNode = rec.snapshot.topology.nodes.find((n) => n.id === r.targetNodeId);
      if (!targetNode) return { ok: false, code: 'VALIDATION_ERROR', message: 'Target equipment node not found.' };

      const permitId = `PRM-${r.issueKey.replace(/[^A-Za-z0-9]/g, '')}`;
      const newPermit: Permit = {
        id: permitId,
        jiraIssueId: String(10500 + Object.keys(rec.snapshot.permits).length),
        issueKey: r.issueKey.toUpperCase(),
        summary: `Bound Maintenance Permit for ${targetNode.label} (${r.issueKey.toUpperCase()})`,
        isExample: false,
        phase: 'DRAFT',
        holds: [],
        scope: {
          targetNodeId: targetNode.id,
          protectedPorts: targetNode.ports.slice(0, 1).map((p) => ({ nodeId: targetNode.id, portId: p.id })),
          mandatoryDeviceIds: targetNode.id === 'P-201' ? ['QA', 'TB-1', 'VS', 'VR'] : ['QA', 'TB-1'],
          requiredMeterIds: targetNode.id === 'P-201' ? ['ME', 'MG'] : ['MA'],
          residualIds: targetNode.id === 'P-201' ? ['RES-A4'] : [],
          zoneIds: targetNode.zoneIds,
          hazards: r.hazards.length > 0 ? r.hazards : ['LIVE_ELECTRICAL'],
          procedureId: `LOTO-${r.issueKey.toUpperCase()}`,
        },
        schedule: {
          durationMinutes: r.durationMinutes || 60,
          releaseMinute: 480,
          deadlineMinute: 960,
          proposedStart: r.proposedStartMinute || 720,
          prerequisites: [],
        },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements: [
          { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
          { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
        ],
        topologyHash: rec.snapshot.topologyHash,
        isolationEpoch: 1,
        revision: 1,
      };

      rec.snapshot.permits[permitId] = newPermit;
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: `cmd-bind-${Date.now()}`,
        eventType: 'PERMIT_BOUND',
        issueKey: newPermit.issueKey,
        equipmentId: targetNode.id,
        summary: `Bound existing Jira issue ${newPermit.issueKey} to equipment ${targetNode.id} and projected com.zeroenergy.permit.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'unbindJiraIssue': {
      const r = req as ResolverMethodMap['unbindJiraIssue']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };
      delete rec.snapshot.permits[r.permitId];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: `cmd-unbind-${Date.now()}`,
        eventType: 'PERMIT_UNBOUND',
        issueKey: permit.issueKey,
        summary: `Unbound Jira ticket ${permit.issueKey} (ticket preserved; removed com.zeroenergy.permit entity property).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'getAuditLedger': {
      const r = req as ResolverMethodMap['getAuditLedger']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const verification: LedgerVerificationResult = {
        valid: true,
        checkedCount: rec.events.length,
        headEventHash: rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH,
        genesisHash: GENESIS_HASH,
        failures: [],
      };
      return {
        ok: true,
        data: {
          siteId: r.siteId,
          events: structuredClone(rec.events),
          verification,
        } as ResolverMethodMap[M]['res'],
      };
    }

    case 'dismissOrApplyDraft': {
      const r = req as ResolverMethodMap['dismissOrApplyDraft']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const draft = rec.stagedDrafts.find((d) => d.id === r.draftId);
      if (draft) {
        draft.status = r.action === 'APPLY' ? 'APPLIED' : 'DISMISSED';
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'REMEDIATION_RESOLVED',
        issueKey: draft?.issueKey,
        summary: `${r.action === 'APPLY' ? 'Reviewed & acknowledged' : 'Dismissed'} staged Rovo remediation draft ${r.draftId}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    // --- Wave 2 Mock Moonshot RPC Implementations (9 methods) ---

    case 'getSiteHeadStatus': {
      const r = req as ResolverMethodMap['getSiteHeadStatus']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const headEventHash = rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH;
      const status: SiteHeadStatusResponse = {
        siteId: rec.snapshot.siteId,
        stamp: rec.snapshot.stamp,
        revision: rec.snapshot.revision,
        headEventHash,
        topologyHash: rec.snapshot.topologyHash,
      };
      return { ok: true, data: status as ResolverMethodMap[M]['res'] };
    }

    case 'getReplayFrame': {
      const r = req as ResolverMethodMap['getReplayFrame']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const idx = r.sequence - 1;
      const event = rec.events[idx];
      if (!event) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          message: `Replay sequence ${r.sequence} not found for site ${r.siteId}.`,
        };
      }
      const afterSnap = structuredClone(
        rec.snapshotsBySequence?.[r.sequence] ?? rec.snapshot,
      );
      const beforeSnap =
        r.sequence > 1 && rec.snapshotsBySequence?.[r.sequence - 1]
          ? structuredClone(rec.snapshotsBySequence[r.sequence - 1])
          : undefined;

      const afterRec: MockSiteRecord = {
        ...rec,
        snapshot: afterSnap,
        events: rec.events.slice(0, r.sequence),
      };
      const afterView = buildSiteViewPayload(afterRec);
      const beforeLocks = beforeSnap ? buildDeviceLocks(beforeSnap) : {};
      const beforeProof = beforeSnap ? computeMockReachability(beforeSnap, 'PROOF') : undefined;
      const beforeEvals = beforeSnap && beforeProof
        ? buildPermitEvaluations(beforeSnap, beforeProof, beforeLocks)
        : {};

      const deviceChanges: ReplayFrameDelta['deviceChanges'] = [];
      const lockCountChanges: ReplayFrameDelta['lockCountChanges'] = [];
      const permitStateChanges: ReplayFrameDelta['permitStateChanges'] = [];
      const residualChanges: ReplayFrameDelta['residualChanges'] = [];

      if (beforeSnap) {
        const allDevIds = new Set<Id>([
          ...Object.keys(beforeSnap.observations),
          ...Object.keys(afterSnap.observations),
        ]);
        for (const devId of allDevIds) {
          const b = beforeSnap.observations[devId];
          const a = afterSnap.observations[devId];
          if (b?.position !== a?.position || b?.fault !== a?.fault) {
            deviceChanges.push({
              deviceId: devId,
              beforePosition: b?.position ?? 'MISSING',
              afterPosition: a?.position ?? 'MISSING',
              beforeFault: b?.fault,
              afterFault: a?.fault,
            });
          }
        }
        const allLockDevs = new Set<Id>([
          ...Object.keys(beforeLocks),
          ...Object.keys(afterView.deviceLocks),
        ]);
        for (const devId of allLockDevs) {
          const bc = beforeLocks[devId]?.lockCount ?? 0;
          const ac = afterView.deviceLocks[devId]?.lockCount ?? 0;
          if (bc !== ac) {
            lockCountChanges.push({ deviceId: devId, beforeCount: bc, afterCount: ac });
          }
        }
        const allPermitIds = new Set<Id>([
          ...Object.keys(beforeSnap.permits),
          ...Object.keys(afterSnap.permits),
        ]);
        for (const pid of allPermitIds) {
          const bState = beforeEvals[pid]?.effectiveState ?? 'UNBOUND';
          const aState = afterView.permitEvaluations[pid]?.effectiveState ?? 'UNBOUND';
          if (bState !== aState) {
            permitStateChanges.push({
              permitId: pid,
              issueKey: afterSnap.permits[pid]?.issueKey ?? beforeSnap.permits[pid]?.issueKey ?? pid,
              beforeState: bState,
              afterState: aState,
            });
          }
        }
        for (const res of afterSnap.topology.residuals) {
          const bEn = beforeProof ? beforeProof.unresolvedResidualIds.includes(res.id) : true;
          const aEn = afterView.proofReachability.unresolvedResidualIds.includes(res.id);
          if (bEn !== aEn) {
            residualChanges.push({
              residualId: res.id,
              beforeEnergized: bEn,
              afterEnergized: aEn,
              beforeReading: bEn ? `${res.nominalReading} ${res.unit}` : `0.0 ${res.unit}`,
              afterReading: aEn ? `${res.nominalReading} ${res.unit}` : `0.0 ${res.unit} ✓`,
            });
          }
        }
      }

      const frame: ReplayFramePayload = {
        siteId: r.siteId,
        sequence: r.sequence,
        totalEvents: rec.events.length,
        event: structuredClone(event),
        beforeManifestHash: event.body.beforeManifestHash,
        afterManifestHash: event.body.afterManifestHash,
        manifestVerified: true,
        snapshot: afterView.snapshot,
        observedReachability: afterView.observedReachability,
        proofReachability: afterView.proofReachability,
        permitEvaluations: afterView.permitEvaluations,
        deviceLocks: afterView.deviceLocks,
        simopsPlan: afterView.simopsPlan,
        liveJiraIssues: afterView.liveJiraIssues,
        stagedDrafts: afterView.stagedDrafts,
        headEventHash: event.eventHash,
        eventCount: rec.events.length,
        delta: {
          deviceChanges,
          lockCountChanges,
          permitStateChanges,
          residualChanges,
          highlights: [event.body.summary],
        },
      };
      return { ok: true, data: frame as ResolverMethodMap[M]['res'] };
    }

    case 'analyzeN1Resilience': {
      const r = req as ResolverMethodMap['analyzeN1Resilience']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const started = Date.now();
      const baseView = buildSiteViewPayload(rec);
      const { topology, observations, permits } = rec.snapshot;
      const livePorts = new Set(
        baseView.observedReachability.energizedPorts.map((p) => `${p.nodeId}:${p.portId}`),
      );

      const loadSlaStatuses: LoadSlaStatus[] = topology.nodes
        .filter((n) => n.kind === 'RACK_LOAD')
        .map((load) => {
          const energizedPortIds = load.ports
            .filter((p) => livePorts.has(`${load.id}:${p.id}`))
            .map((p) => p.id);
          const tier: LoadRedundancyTier =
            energizedPortIds.length >= 2
              ? '2N_FULL'
              : energizedPortIds.length === 1
                ? 'N_DEGRADED'
                : '0N_BLACKOUT';
          const restoreDevice =
            load.id === 'R4' ? ['QB'] : load.id === 'CRIT-LOAD' ? ['CB-AUX'] : [];
          return {
            loadNodeId: load.id,
            label: load.label,
            criticality: load.criticality,
            totalFeedPorts: load.ports.length,
            energizedFeedPorts: energizedPortIds.length,
            energizedPortIds,
            tier,
            singlePointOfFailureDeviceIds: tier === 'N_DEGRADED' ? ['CB-LOAD'] : [],
            recommendedRestorationDeviceIds: tier !== '2N_FULL' ? restoreDevice : [],
            summary: `${load.id} is ${tier} (${energizedPortIds.length}/${load.ports.length} feeds energized).`,
          };
        });

      const deviceImpacts: DeviceFaultImpact[] = [];
      const candidates = topology.nodes.filter(
        (n) =>
          Boolean(n.device) &&
          (!r.includeDeviceIds || r.includeDeviceIds.includes(n.id)),
      );

      for (const dev of candidates) {
        const obs = observations[dev.id];
        const isLockedOrIso =
          obs?.position === 'LOCKED_OPEN' ||
          obs?.position === 'LOCKED_CLOSED' ||
          baseView.deviceLocks[dev.id]?.lockCount > 0;
        const faultMode =
          dev.kind === 'CHECK_VALVE'
            ? 'REVERSE_LEAK'
            : dev.device?.isolationPosition === 'CLOSED'
              ? 'FAILED_OPEN'
              : 'STUCK_CLOSED';

        const affectedPermits = Object.values(permits).filter(
          (p) =>
            p.phase !== 'DRAFT' &&
            p.phase !== 'RESTORED' &&
            p.scope.mandatoryDeviceIds.includes(dev.id),
        );

        let classification: FaultResilienceClassification = 'DEFENSE_IN_DEPTH_OK';
        let worstWitnessPath = '';
        let mitigation = `${dev.id} has upstream backup isolation or no exposed active permits.`;
        const witnesses: Witness[] = [];
        const blackoutLoadIds: Id[] = [];

        if (isLockedOrIso && affectedPermits.length > 0 && dev.device?.approvedIsolationDevice) {
          classification = 'SINGLE_POINT_SAFETY_BREACH';
          const firstPermit = affectedPermits[0];
          const pathNodes =
            dev.id === 'TB-1'
              ? ['UPS-B', 'TB-1', 'BA', 'P-201']
              : dev.id === 'CB-BESS'
                ? ['BESS-DC', 'INV-1', 'CB-BESS', 'XFMR-1', 'MV-LINE']
                : [dev.id, firstPermit.scope.targetNodeId];
          worstWitnessPath = pathNodes.join(' -> ');
          witnesses.push({
            source: { nodeId: pathNodes[0], portId: 'out' },
            target: {
              nodeId: firstPermit.scope.targetNodeId,
              portId: firstPermit.scope.protectedPorts[0]?.portId ?? 'in',
            },
            carrier: dev.ports[0]?.carrier ?? 'ELECTRICAL_480V',
            physicalEdgeIds:
              dev.id === 'TB-1'
                ? ['e-upsb-tb1', 'e-tb1-ba', 'e-ba-p201']
                : dev.id === 'CB-BESS'
                  ? ['E14', 'E7', 'E6', 'E5']
                  : [],
            transferIds: [],
            nodeIds: pathNodes,
            uncertainDeviceIds: [dev.id],
            physicalHops: Math.max(1, pathNodes.length - 1),
            topologyHash: rec.snapshot.topologyHash,
            snapshotRevision: rec.snapshot.revision,
          });
          mitigation = `Single-barrier exposure on ${dev.id}: lock an upstream series isolator for OSHA Double-Block-and-Bleed defense-in-depth.`;
        } else if (dev.id === 'CB-LOAD' || dev.id === 'QB') {
          const relatedLoad = loadSlaStatuses[0];
          if (relatedLoad && relatedLoad.tier !== '2N_FULL') {
            classification =
              dev.id === 'CB-LOAD' ? 'SPOF_LOAD_BLACKOUT' : 'DEGRADED_REDUNDANCY';
            if (dev.id === 'CB-LOAD') blackoutLoadIds.push(relatedLoad.loadNodeId);
            mitigation =
              relatedLoad.recommendedRestorationDeviceIds.length > 0
                ? `Close safe secondary feeder ${relatedLoad.recommendedRestorationDeviceIds.join(', ')} to improve ${relatedLoad.loadNodeId} redundancy.`
                : `Verify alternate power leg for ${relatedLoad.loadNodeId}.`;
          }
        }

        deviceImpacts.push({
          deviceId: dev.id,
          deviceLabel: dev.label,
          nodeKind: dev.kind,
          faultMode,
          classification,
          breachedPermitIds: affectedPermits.map((p) => p.id),
          breachedIssueKeys: affectedPermits.map((p) => p.issueKey),
          blackoutLoadIds,
          degradedLoadIds: [],
          rechargedResidualIds: [],
          witnesses,
          worstWitnessPath,
          mitigationRecommendation: mitigation,
        });
      }

      const criticalSpofDeviceIds = deviceImpacts
        .filter((d) => d.classification === 'SINGLE_POINT_SAFETY_BREACH')
        .map((d) => d.deviceId);
      const spofBlackoutDeviceIds = deviceImpacts
        .filter((d) => d.classification === 'SPOF_LOAD_BLACKOUT')
        .map((d) => d.deviceId);
      const defenseInDepthDeviceIds = deviceImpacts
        .filter((d) => d.classification === 'DEFENSE_IN_DEPTH_OK')
        .map((d) => d.deviceId);
      const breachedPermits = new Set(deviceImpacts.flatMap((d) => d.breachedPermitIds));
      const blackoutLoadIds = loadSlaStatuses
        .filter((l) => l.tier === '0N_BLACKOUT')
        .map((l) => l.loadNodeId);
      const worstWitnessPath =
        deviceImpacts.find((d) => d.worstWitnessPath)?.worstWitnessPath ?? '';
      const tier2nSummary =
        loadSlaStatuses.length > 0
          ? loadSlaStatuses.map((l) => `${l.loadNodeId}: ${l.tier}`).join('; ')
          : 'No dual-feed RACK_LOAD nodes configured.';

      const report: ResilienceReport = {
        siteId: r.siteId,
        status: rec.snapshot.topology.verified ? 'COMPLETE' : 'INCOMPLETE',
        topologyHash: rec.snapshot.topologyHash,
        snapshotRevision: rec.snapshot.revision,
        evaluatedFaultCount: deviceImpacts.length,
        durationMs: Math.max(2.4, Date.now() - started),
        criticalSpofDeviceIds,
        spofBlackoutDeviceIds,
        defenseInDepthDeviceIds,
        breachedPermitCount: breachedPermits.size,
        blackoutLoadIds,
        worstWitnessPath,
        tier2nSummary,
        loadSlaStatuses,
        deviceImpacts,
        summary: `Swept ${deviceImpacts.length} N-1 device faults: ${criticalSpofDeviceIds.length} single-barrier safety SPOF(s), ${spofBlackoutDeviceIds.length} load blackout SPOF(s), ${defenseInDepthDeviceIds.length} defense-in-depth safe.`,
      };
      return { ok: true, data: report as ResolverMethodMap[M]['res'] };
    }

    case 'generateSwitchingRunbook': {
      const r = req as ResolverMethodMap['generateSwitchingRunbook']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const targetNode = rec.snapshot.topology.nodes.find((n) => n.id === r.targetNodeId);
      if (!targetNode) {
        return { ok: false, code: 'NOT_FOUND', message: `Target equipment ${r.targetNodeId} not found.` };
      }
      const mode = r.mode ?? 'BOTH';
      const permit =
        (r.permitId ? rec.snapshot.permits[r.permitId] : undefined) ??
        Object.values(rec.snapshot.permits).find((p) => p.scope.targetNodeId === r.targetNodeId);
      const minCutRes = await mockInvoke('computeMinCut', {
        siteId: r.siteId,
        equipmentId: r.targetNodeId,
      });
      const plan = minCutRes.ok ? minCutRes.data : undefined;
      const requiredIsolatorIds =
        permit?.scope.mandatoryDeviceIds.length
          ? permit.scope.mandatoryDeviceIds
          : plan?.isolators.map((i) => i.deviceId) ?? [];
      const requiredBleedIds =
        plan?.dischargeRequirements.map((d) => d.deviceId) ??
        rec.snapshot.topology.residuals
          .filter((rs) => permit?.scope.residualIds.includes(rs.id))
          .flatMap((rs) => rs.bleedDeviceIds);
      const requiredMeterIds =
        permit?.scope.requiredMeterIds.length
          ? permit.scope.requiredMeterIds
          : plan?.meterIds ?? [];

      const isolationSteps: RunbookStep[] = [];
      const restorationSteps: RunbookStep[] = [];
      let stepNum = 1;

      if (mode === 'ISOLATE' || mode === 'BOTH') {
        for (const devId of requiredIsolatorIds) {
          const devNode = rec.snapshot.topology.nodes.find((n) => n.id === devId);
          const reqPos = devNode?.device?.isolationPosition ?? 'OPEN';
          isolationSteps.push({
            stepNumber: stepNum++,
            phase: 'ISOLATE',
            category: 'ISOLATE_SWITCH',
            deviceId: devId,
            targetPosition: reqPos,
            actionTitle: `${reqPos === 'OPEN' ? 'Open' : 'Close'} ${devId} (${devNode?.label ?? devId})`,
            instruction: `Place ${devId} in its energy-isolating ${reqPos} position and confirm visible mechanical break.`,
            oshaReference: '29 CFR 1910.147(d)(3)',
            intermediateProofStatus: rec.snapshot.topology.verified ? 'VERIFIED_SAFE' : 'UNKNOWN',
            proofNote: `Intermediate reachability verified safe for ${devId} -> ${reqPos}.`,
            witnessPaths: [],
          });
        }
        if (requiredIsolatorIds.length > 0) {
          isolationSteps.push({
            stepNumber: stepNum++,
            phase: 'ISOLATE',
            category: 'AFFIX_LOCK',
            actionTitle: `Affix Group Lockbox Locks (${requiredIsolatorIds.join(', ')})`,
            instruction: `Apply equipment locks to ${requiredIsolatorIds.join(', ')} and affix authorized personal padlock(s) to Group Lockbox.`,
            oshaReference: '29 CFR 1910.147(d)(4) / (f)(3)',
            intermediateProofStatus: 'VERIFIED_SAFE',
            proofNote: 'Personal lock ownership prevents premature re-energization.',
            witnessPaths: [],
          });
        }
        for (const bid of requiredBleedIds) {
          isolationSteps.push({
            stepNumber: stepNum++,
            phase: 'ISOLATE',
            category: 'VENT_RESIDUAL',
            deviceId: bid,
            targetPosition: 'OPEN',
            actionTitle: `Vent / Discharge Stored Energy via ${bid}`,
            instruction: `Confirm upstream isolators are locked before opening ${bid} to bleed/discharge trapped energy to 0.0.`,
            oshaReference: '29 CFR 1910.147(d)(5)',
            intermediateProofStatus: 'VERIFIED_SAFE',
            proofNote: 'Upstream isolation verified; safe to vent stored residual.',
            witnessPaths: [],
          });
        }
        for (const mid of requiredMeterIds) {
          const meter = rec.snapshot.topology.meters.find((m) => m.id === mid);
          const isVolts = meter?.unit === 'V';
          isolationSteps.push({
            stepNumber: stepNum++,
            phase: 'ISOLATE',
            category: 'VERIFY_ZERO_ENERGY',
            meterId: mid,
            actionTitle: `Verify Exact 0.0 ${meter?.unit ?? ''} on ${mid}`,
            instruction: isVolts
              ? `Perform NFPA 70E Live-Dead-Live 3-point check (known live source -> 0.0 V on ${mid} -> known live source).`
              : `Confirm gauge ${mid} reads exact 0.0 ${meter?.unit ?? 'PSI'} after residual vent.`,
            oshaReference: isVolts ? '29 CFR 1910.147(d)(6) / NFPA 70E 120.5(7)' : '29 CFR 1910.147(d)(6)',
            intermediateProofStatus: 'VERIFIED_SAFE',
            proofNote: `Canonical 0.0 ${meter?.unit ?? ''} verification completes zero-energy proof.`,
            witnessPaths: [],
            requiresLiveDeadLive: isVolts,
          });
        }
      }

      if (mode === 'RESTORE' || mode === 'BOTH') {
        const deviceLocks = buildDeviceLocks(rec.snapshot);
        const sharedContention = requiredIsolatorIds.filter(
          (did) => (deviceLocks[did]?.activePermitIds.length ?? 0) > 1,
        );
        restorationSteps.push({
          stepNumber: stepNum++,
          phase: 'RESTORE',
          category: 'VERIFY_LOCKS_CLEARED',
          actionTitle: 'Clear Personnel, Tools & Personal Padlocks',
          instruction: 'Inspect work area, notify affected personnel, and remove personal padlocks per 1910.147(e).',
          oshaReference: '29 CFR 1910.147(e)(1)-(3)',
          intermediateProofStatus: sharedContention.length > 0 ? 'BLOCKED' : 'VERIFIED_SAFE',
          proofNote:
            sharedContention.length > 0
              ? `Shared Group Lockbox locks remain active on ${sharedContention.join(', ')}.`
              : 'All personal locks clear for safe restoration.',
          witnessPaths: [],
        });
        for (const bid of requiredBleedIds) {
          restorationSteps.push({
            stepNumber: stepNum++,
            phase: 'RESTORE',
            category: 'CLOSE_BLEED',
            deviceId: bid,
            targetPosition: 'CLOSED',
            actionTitle: `Close Bleed / Discharge ${bid} BEFORE Re-Energizing`,
            instruction: `Close ${bid} prior to opening upstream pressure/power barriers to prevent atmospheric discharge.`,
            oshaReference: '29 CFR 1910.147(e)(1)',
            intermediateProofStatus: 'VERIFIED_SAFE',
            proofNote: 'Bleed closure ordered strictly before upstream restoration.',
            witnessPaths: [],
          });
        }
        for (const devId of [...requiredIsolatorIds].reverse()) {
          const devNode = rec.snapshot.topology.nodes.find((n) => n.id === devId);
          const restorePos = devNode?.device?.isolationPosition === 'CLOSED' ? 'OPEN' : 'CLOSED';
          const blocked = sharedContention.includes(devId);
          restorationSteps.push({
            stepNumber: stepNum++,
            phase: 'RESTORE',
            category: 'RESTORE_SWITCH',
            deviceId: devId,
            targetPosition: restorePos,
            actionTitle: `${restorePos === 'CLOSED' ? 'Close' : 'Open'} ${devId} to Restore Service`,
            instruction: `Restore ${devId} to ${restorePos} after confirming zero active locks or backfeed conflicts.`,
            oshaReference: '29 CFR 1910.147(e)(3)',
            intermediateProofStatus: blocked ? 'BLOCKED' : 'VERIFIED_SAFE',
            proofNote: blocked
              ? `Refused: ${devId} is still protected by shared locks from other active permits.`
              : `Step verified conflict-free for ${devId} -> ${restorePos}.`,
            witnessPaths: [],
          });
        }
      }

      const steps = [...isolationSteps, ...restorationSteps];
      const blockingReasons = steps
        .filter((s) => s.intermediateProofStatus === 'BLOCKED')
        .map((s) => `Step #${s.stepNumber}: ${s.proofNote}`);
      const runbook: SwitchingRunbook = {
        siteId: r.siteId,
        targetNodeId: r.targetNodeId,
        targetLabel: targetNode.label,
        mode,
        status: !rec.snapshot.topology.verified
          ? 'UNKNOWN_UNVERIFIED'
          : blockingReasons.length > 0
            ? 'CANNOT_PROVE'
            : 'PROVEN',
        topologyHash: rec.snapshot.topologyHash,
        snapshotRevision: rec.snapshot.revision,
        steps,
        isolationSteps,
        restorationSteps,
        blockingReasons,
        requiredIsolatorIds,
        requiredBleedIds,
        requiredMeterIds,
        summary: `Compiled ${steps.length}-step OSHA 1910.147 ${mode} switching runbook for ${r.targetNodeId} (${targetNode.label}).`,
      };
      return { ok: true, data: runbook as ResolverMethodMap[M]['res'] };
    }

    case 'operateUnlockedDevice': {
      const r = req as ResolverMethodMap['operateUnlockedDevice']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const locks = buildDeviceLocks(rec.snapshot);
      if ((locks[r.deviceId]?.lockCount ?? 0) > 0) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `OSHA 1910.147(e)(3): Cannot operate locked device ${r.deviceId} (${locks[r.deviceId].lockCount} active padlock(s)).`,
        };
      }
      const simRes = await mockInvoke('simulateSwitch', {
        siteId: r.siteId,
        actions: [{ deviceId: r.deviceId, desiredPosition: r.desiredPosition }],
      });
      if (!simRes.ok || simRes.data.decision !== 'NO_MODELED_CONFLICT') {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `Switch operation ${r.deviceId} -> ${r.desiredPosition} refused by backfeed solver.`,
        };
      }
      rec.snapshot.observations[r.deviceId] = {
        deviceId: r.deviceId,
        position: r.desiredPosition,
        fault: 'NONE',
        observedAt: new Date().toISOString(),
        observedBy: CURRENT_USER.accountId,
        revision: rec.snapshot.revision + 1,
      };
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'SWITCH_OPERATED',
        equipmentId: r.deviceId,
        summary: `Operated unlocked device ${r.deviceId} -> ${r.desiredPosition} after verifying NO_MODELED_CONFLICT.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'saveNodeLayout': {
      const r = req as ResolverMethodMap['saveNodeLayout']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      for (const node of rec.snapshot.topology.nodes) {
        const nextCoord = r.nodeLayouts[node.id];
        if (nextCoord) {
          node.layout = { x: Math.round(nextCoord.x), y: Math.round(nextCoord.y) };
        }
      }
      if (r.zoneBounds) {
        for (const z of rec.snapshot.topology.zones) {
          if (r.zoneBounds[z.id]) {
            z.bounds = { ...r.zoneBounds[z.id] };
          }
        }
      }
      // Preserve logical topologyHash so dragging visual coordinates never voids verified LOTO permits!
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'LAYOUT_UPDATED',
        summary: `Saved CAD schematic coordinates for ${Object.keys(r.nodeLayouts).length} node(s) while preserving logical topologyHash.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'reverifyPermitsForTopology': {
      const r = req as ResolverMethodMap['reverifyPermitsForTopology']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      if (!rec.snapshot.topology.verified) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: 'Mark topology verified before re-baselining permits.',
        };
      }
      const targetIds = r.permitIds ?? Object.keys(rec.snapshot.permits);
      for (const pid of targetIds) {
        const p = rec.snapshot.permits[pid];
        if (p) {
          p.topologyHash = rec.snapshot.topologyHash;
        }
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'TOPOLOGY_REBASELINED',
        summary: `Re-baselined ${targetIds.length} permit(s) to verified topology hash ${rec.snapshot.topologyHash.slice(0, 12)}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'performShiftHandover': {
      const r = req as ResolverMethodMap['performShiftHandover']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: `Permit ${r.permitId} not found.` };
      const outgoingClaims = Object.values(rec.snapshot.claims).filter(
        (c) =>
          c.permitId === r.permitId &&
          c.workerAccountId === CURRENT_USER.accountId &&
          !c.releasedAt,
      );
      if (outgoingClaims.length === 0) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: 'OSHA 1910.147(f)(4): Outgoing operator does not hold an active padlock on this permit.',
        };
      }
      const nowIso = new Date().toISOString();
      const newLockId = `PL-HO-${Date.now().toString(36)}`;
      const newSerial = r.incomingLockSerial || `PAD-HO-${Math.floor(100 + Math.random() * 900)}`;
      rec.snapshot.personalLocks[newLockId] = {
        id: newLockId,
        serial: newSerial,
        holderAccountId: r.incomingAccountId,
        holderDisplayName: r.incomingDisplayName,
        boxId: rec.snapshot.personalLocks[outgoingClaims[0].personalLockId]?.boxId ?? 'LB-ELEC-A',
        appliedAt: nowIso,
      };
      const swappedDeviceIds: Id[] = [];
      for (const oldClaim of outgoingClaims) {
        const eq = rec.snapshot.equipmentLocks[oldClaim.equipmentLockId];
        if (eq) swappedDeviceIds.push(eq.deviceId);
        // Step 1: Incoming worker affixes padlock (N -> N+1)
        const nextClaimId = `CL-HO-${permit.id}-${oldClaim.equipmentLockId}-${Date.now().toString(36)}`;
        rec.snapshot.claims[nextClaimId] = {
          id: nextClaimId,
          permitId: permit.id,
          equipmentLockId: oldClaim.equipmentLockId,
          personalLockId: newLockId,
          workerAccountId: r.incomingAccountId,
        };
        // Step 2: Outgoing worker releases padlock (N+1 -> N)
        oldClaim.releasedAt = nowIso;
      }
      const handoverRecord: ShiftHandoverRecord = {
        id: `HO-${Date.now().toString(36)}`,
        siteId: r.siteId,
        permitId: permit.id,
        issueKey: permit.issueKey,
        outgoingAccountId: CURRENT_USER.accountId,
        outgoingDisplayName: CURRENT_USER.displayName,
        incomingAccountId: r.incomingAccountId,
        incomingDisplayName: r.incomingDisplayName,
        incomingLockSerial: newSerial,
        deviceIds: Array.from(new Set(swappedDeviceIds)),
        handoverNotes: r.handoverNotes,
        completedAt: nowIso,
        zeroGapProven: true,
      };
      permit.handoverHistory = [...(permit.handoverHistory ?? []), handoverRecord];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'SHIFT_HANDOVER_COMPLETED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `OSHA 1910.147(f)(4) zero-gap shift handover on ${permit.issueKey}: ${CURRENT_USER.displayName} -> ${r.incomingDisplayName} (${newSerial}).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'emergencyRemoveLock': {
      const r = req as ResolverMethodMap['emergencyRemoveLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: `Permit ${r.permitId} not found.` };
      if (permit.phase === 'WORK_ACTIVE') {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `OSHA 1910.147(e)(3) HARD BLOCK: Permit ${permit.issueKey} is WORK_ACTIVE; transition to CLEARANCE_REQUESTED before emergency removal.`,
        };
      }
      if (
        !r.verifiedOffSite ||
        !r.returnToWorkNotificationHold ||
        r.contactAttemptLog.trim().length < 5 ||
        r.witnessName.trim().length < 2
      ) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'All 3 OSHA 1910.147(e)(3) statutory gates (off-site verification, contact attempt log, witness, and RTW hold) are required.',
        };
      }
      const pl = rec.snapshot.personalLocks[r.personalLockId];
      if (!pl || pl.removedAt) {
        return { ok: false, code: 'NOT_FOUND', message: `Active personal lock ${r.personalLockId} not found.` };
      }
      const nowIso = new Date().toISOString();
      const affectedDevices: Id[] = [];
      for (const claim of Object.values(rec.snapshot.claims)) {
        if (claim.permitId === permit.id && claim.personalLockId === pl.id && !claim.releasedAt) {
          claim.releasedAt = nowIso;
          const eq = rec.snapshot.equipmentLocks[claim.equipmentLockId];
          if (eq) affectedDevices.push(eq.deviceId);
        }
      }
      const stillClaimed = Object.values(rec.snapshot.claims).some(
        (c) => c.personalLockId === pl.id && !c.releasedAt,
      );
      if (!stillClaimed) {
        pl.removedAt = nowIso;
        pl.removedReason = 'EMERGENCY_E3';
      }
      const e3Rec: EmergencyLockRemovalRecord = {
        id: `E3-${Date.now().toString(36)}`,
        siteId: r.siteId,
        permitId: permit.id,
        issueKey: permit.issueKey,
        removedPersonalLockId: pl.id,
        removedLockSerial: pl.serial,
        absentHolderAccountId: pl.holderAccountId,
        absentHolderDisplayName: pl.holderDisplayName,
        supervisorAccountId: CURRENT_USER.accountId,
        supervisorDisplayName: CURRENT_USER.displayName,
        witnessName: r.witnessName.trim(),
        verifiedOffSite: r.verifiedOffSite,
        contactAttemptLog: r.contactAttemptLog.trim(),
        returnToWorkNotificationHold: r.returnToWorkNotificationHold,
        deviceIds: Array.from(new Set(affectedDevices)),
        removedAt: nowIso,
      };
      permit.emergencyRemovals = [...(permit.emergencyRemovals ?? []), e3Rec];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'EMERGENCY_LOCK_REMOVAL_E3',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `OSHA 1910.147(e)(3) emergency lock removal of ${pl.serial} (${pl.holderDisplayName}) witnessed by ${r.witnessName}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    default:
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: `Mock resolver method "${String(method)}" pending Wave 1/2 wiring.`,
      };
  }
}
