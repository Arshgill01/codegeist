import { canonicalJson } from './pureHash';
import { isValidId, parseCanonicalDecimal } from './validation';
export { computeLogicalTopologyHashSync as computeTopologyHash } from './mengerProof';
import type {
  Carrier, EvaluationMode, Id, PortRef, SiteSnapshot, Topology, TopologyNode,
} from './types';

export type TopologyValidationResult =
  | { ok: true; topology: Topology }
  | { ok: false; errors: string[] };

const electrical = ['BREAKER', 'TIE_BREAKER', 'DISCONNECT'];
const process = ['VALVE', 'BYPASS_VALVE'];
const kinds = [
  ...electrical, ...process, 'UTILITY_FEED', 'GENERATOR', 'UPS', 'TRANSFORMER', 'BUS',
  'PDU', 'RACK_LOAD', 'CHILLER', 'CDU', 'PUMP', 'CHECK_VALVE', 'ACCUMULATOR',
  'BLEED_VALVE', 'METER_POINT', 'EQUIPMENT',
];
const carriers = ['ELECTRICAL_480V', 'ELECTRICAL_DC', 'PRESSURIZED_GLYCOL', 'PRESSURIZED_STEAM', 'HYDROCARBON'];
const limit = 192 * 1024;
export const MAX_IMPORT_NODES = 60;
export const MAX_IMPORT_SWITCHES = 24;

export function countTopologySwitches(topology: Topology): number {
  return topology.nodes.filter(
    (n) => Boolean(n.device) && n.transfers.some((a) => a.kind === 'SWITCH'),
  ).length;
}

export function portKey(ref: PortRef): string {
  return ref.nodeId + '.' + ref.portId;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fields(value: unknown, required: string, optional = '') {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object');
  const keys = required.split(' ');
  const allowed = new Set([...keys, ...optional.split(' ').filter(Boolean)]);
  for (const key of keys) check(Object.hasOwn(value, key), 'Missing field ' + key);
  for (const key of Object.keys(value)) check(allowed.has(key), 'Unknown field ' + key);
}

function ids(values: Id[], nonempty = false) {
  check(Array.isArray(values) && (!nonempty || values.length) && values.every(isValidId), 'Invalid ID list');
  check(values.length === new Set(values).size, 'Duplicate ID');
}

function records(values: { id: Id }[], nonempty = false) {
  check(Array.isArray(values), 'Expected an array');
  ids(values.map(v => v.id), nonempty);
}

function label(value: unknown) {
  check(typeof value === 'string' && value.trim(), 'Missing or invalid label');
}

function validate(t: Topology) {
  fields(t, 'schemaVersion id name revision verified nodes edges zones residuals meters');
  check(t.schemaVersion === 1 && isValidId(t.id) && typeof t.verified === 'boolean' &&
    Number.isSafeInteger(t.revision) && t.revision >= 0, 'Invalid topology metadata');
  label(t.name);
  records(t.nodes, true);
  records(t.edges);
  records(t.zones, true);
  records(t.residuals);
  records(t.meters);
  const zones = new Map(t.zones.map(z => [z.id, z]));
  for (const z of t.zones) {
    fields(z, 'id label adjacentZoneIds bounds');
    label(z.label);
    fields(z.bounds, 'x y width height');
    check(Object.values(z.bounds).every(Number.isFinite) && z.bounds.width > 0 && z.bounds.height > 0, 'Invalid bounds');
    ids(z.adjacentZoneIds);
    for (const id of z.adjacentZoneIds) {
      check(id !== z.id && zones.get(id)?.adjacentZoneIds.includes(z.id), 'Invalid zone adjacency ' + id);
    }
  }
  const nodes = new Map(t.nodes.map(n => [n.id, n]));
  const ports = new Map<string, Carrier>();
  function resolve(p: PortRef) {
    fields(p, 'nodeId portId');
    const carrier = ports.get(portKey(p));
    check(isValidId(p.nodeId) && isValidId(p.portId) && carrier, 'Invalid port ' + portKey(p));
    return carrier;
  }
  for (const n of t.nodes) {
    fields(n, 'id label kind zoneIds ports transfers sourcePorts criticality layout', 'ratedLabel device');
    label(n.label);
    if ('ratedLabel' in n) label(n.ratedLabel);
    fields(n.layout, 'x y');
    check(kinds.includes(n.kind) && Number.isFinite(n.criticality) && n.criticality >= 0 &&
      Number.isFinite(n.layout.x) && Number.isFinite(n.layout.y), 'Invalid node ' + n.id);
    ids(n.zoneIds, true);
    check(n.zoneIds.every(id => zones.has(id)), 'Unknown zone');
    records(n.ports, true);
    for (const p of n.ports) {
      fields(p, 'id carrier');
      check(carriers.includes(p.carrier), 'Invalid carrier');
      ports.set(n.id + '.' + p.id, p.carrier);
    }
    ids(n.sourcePorts);
    for (const portId of n.sourcePorts) resolve({ nodeId: n.id, portId });
    if ('device' in n) {
      const d = n.device;
      fields(d, 'lockable approvedIsolationDevice isolationPosition procedureId');
      check(d && typeof d.lockable === 'boolean' && typeof d.approvedIsolationDevice === 'boolean' &&
        isValidId(d.procedureId) && ['OPEN', 'CLOSED'].includes(d.isolationPosition), 'Invalid device');
      if (d.lockable || d.approvedIsolationDevice) {
        check(!n.sourcePorts.length && (electrical.includes(n.kind) || process.includes(n.kind) ||
          n.kind === 'BLEED_VALVE'), 'Ineligible isolator ' + n.id);
      }
      if (process.includes(n.kind) || electrical.includes(n.kind) || n.kind === 'BLEED_VALVE') {
        check(d.isolationPosition === (process.includes(n.kind) ? 'CLOSED' : 'OPEN'), 'Invalid isolation position');
      }
    }
    records(n.transfers);
    for (const a of n.transfers) {
      fields(a, 'id from to direction kind');
      const from = resolve({ nodeId: n.id, portId: a.from });
      const to = resolve({ nodeId: n.id, portId: a.to });
      check(['FORWARD', 'BOTH'].includes(a.direction) && ['PASS', 'SWITCH', 'CHECK', 'CONVERT'].includes(a.kind) &&
        (from === to || a.kind === 'CONVERT'), 'Invalid transfer ' + a.id);
      if (a.kind === 'SWITCH') {
        check(n.device && (n.kind === 'BLEED_VALVE' ||
          (electrical.includes(n.kind) ? from.startsWith('ELECTRICAL') :
            process.includes(n.kind) && !from.startsWith('ELECTRICAL'))), 'Invalid switch');
      }
    }
  }
  for (const e of t.edges) {
    fields(e, 'id from to type carrier direction');
    check(resolve(e.from) === e.carrier && resolve(e.to) === e.carrier &&
      (e.type === e.carrier || e.type === 'STORED_RESIDUAL') &&
      ['FORWARD', 'BOTH'].includes(e.direction), 'Invalid edge ' + e.id);
  }
  function refs(values: PortRef[], unit: string) {
    check(Array.isArray(values) && values.length && ['V', 'PSI'].includes(unit), 'Invalid coverage');
    check(new Set(values.map(portKey)).size === values.length, 'Duplicate port reference');
    for (const ref of values) check(resolve(ref).startsWith('ELECTRICAL') === (unit === 'V'), 'Wrong meter unit');
  }
  for (const m of t.meters) {
    fields(m, 'id nodeId label covers unit precision procedureId maximumAgeSeconds');
    label(m.label);
    refs(m.covers, m.unit);
    check(nodes.get(m.nodeId)?.kind === 'METER_POINT' && isValidId(m.procedureId) &&
      Number.isSafeInteger(m.precision) && m.precision >= 0 && Number.isSafeInteger(m.maximumAgeSeconds) &&
      m.maximumAgeSeconds > 0, 'Invalid meter ' + m.id);
  }
  for (const r of t.residuals) {
    fields(r, 'id label reservoir exposedPorts bleedDeviceIds meterIds nominalReading unit dischargeProcedureId reaccumulationPossible', 'discharge');
    label(r.label);
    if ('discharge' in r) {
      const d = r.discharge;
      check(d && typeof d === 'object', 'Invalid discharge model on ' + r.id);
      check(d.kind === 'EXPONENTIAL' || d.kind === 'PLACARD', 'Unknown discharge model kind on ' + r.id);
      if (d.kind === 'EXPONENTIAL') {
        fields(d, 'kind tauMinSeconds initialValue');
        check(Number.isFinite(d.tauMinSeconds) && d.tauMinSeconds > 0 && d.tauMinSeconds <= 86400 &&
          Number.isFinite(d.initialValue) && d.initialValue > 0, 'Invalid exponential discharge on ' + r.id);
      } else {
        fields(d, 'kind waitSeconds');
        check(d.kind === 'PLACARD' && Number.isFinite(d.waitSeconds) && d.waitSeconds >= 0 && d.waitSeconds <= 86400,
          'Invalid placard discharge on ' + r.id);
      }
    }
    refs(r.exposedPorts, r.unit);
    const carrier = resolve(r.reservoir);
    ids(r.bleedDeviceIds, true);
    ids(r.meterIds, true);
    check(r.exposedPorts.every(p => resolve(p) === carrier) && isValidId(r.dischargeProcedureId) &&
      typeof r.reaccumulationPossible === 'boolean' && parseCanonicalDecimal(r.nominalReading) &&
      r.bleedDeviceIds.every(id => {
        const bleed = nodes.get(id);
        return bleed?.kind === 'BLEED_VALVE' && bleed.ports.some(p => p.carrier === carrier);
      }) && r.meterIds.every(id => t.meters.some(m => m.id === id && m.unit === r.unit &&
        m.covers.some(p => [r.reservoir, ...r.exposedPorts].some(q => portKey(p) === portKey(q))))), 'Invalid residual ' + r.id);
  }
  check(new TextEncoder().encode(canonicalJson(t)).byteLength <= limit, 'Topology exceeds 192 KiB');
}

function invalid(error: unknown): TopologyValidationResult {
  return { ok: false, errors: [String(error)] };
}

export function validateTopology(input: unknown): TopologyValidationResult {
  try {
    const topology = input as Topology;
    validate(topology);
    return { ok: true, topology: structuredClone(topology) };
  } catch (error) {
    return invalid(error);
  }
}

function imported(input: unknown): TopologyValidationResult {
  const result = validateTopology(input);
  if (!result.ok) return result;
  if (result.topology.nodes.length > MAX_IMPORT_NODES) {
    return invalid(
      `Topology exceeds maximum ${MAX_IMPORT_NODES} nodes (${result.topology.nodes.length} supplied)`,
    );
  }
  const switchCount = countTopologySwitches(result.topology);
  if (switchCount > MAX_IMPORT_SWITCHES) {
    return invalid(
      `Topology exceeds maximum ${MAX_IMPORT_SWITCHES} switch/valve devices (${switchCount} supplied)`,
    );
  }
  result.topology.verified = false;
  return result;
}

export function parseTopologyJson(text: string): TopologyValidationResult {
  try {
    check(new TextEncoder().encode(text).byteLength <= limit, 'JSON exceeds 192 KiB');
    return imported(JSON.parse(text));
  } catch (error) {
    return invalid(error);
  }
}

export function serializeTopologyJson(topology: Topology): string {
  validate(topology);
  return canonicalJson(topology);
}

const collections = { ZONE: 'zones', NODE: 'nodes', EDGE: 'edges', RESIDUAL: 'residuals', METER: 'meters' } as const;

export function serializeTopologyCsv(topology: Topology): string {
  validate(topology);
  const { zones, nodes, edges, residuals, meters, ...meta } = topology;
  const rows = ['record,id,payload'];
  function row(kind: string, value: { id: Id }) {
    rows.push(kind + ',' + value.id + ',"' + canonicalJson(value).replaceAll('"', '""') + '"');
  }
  row('META', meta);
  for (const [kind, key] of Object.entries(collections)) {
    for (const value of topology[key]) row(kind, value);
  }
  return rows.join('\r\n') + '\r\n';
}

function csvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  while (i < text.length) {
    let field = '';
    if (text[i] === '"') {
      i++;
      while (true) {
        check(i < text.length, 'Unterminated CSV field');
        const ch = text[i++];
        if (ch !== '"') field += ch;
        else if (text[i] === '"') { field += '"'; i++; }
        else break;
      }
    } else {
      const start = i;
      while (i < text.length && !',\r\n"'.includes(text[i])) i++;
      field = text.slice(start, i);
    }
    row.push(field);
    if (text[i] === ',') {
      i++;
      check(i < text.length, 'Trailing CSV comma');
      continue;
    }
    if (text[i] === '\r') {
      i++;
      check(text[i] === '\n', 'Invalid CSV line break');
    }
    check((i === text.length || text[i] === '\n') && row.length === 3, 'Malformed CSV row');
    rows.push(row);
    row = [];
    i++;
  }
  return rows;
}

export function parseTopologyCsv(csvText: string): TopologyValidationResult {
  try {
    check(new TextEncoder().encode(csvText).byteLength <= limit, 'CSV exceeds 192 KiB');
    const rows = csvRows(csvText.replace(/^\uFEFF/, ''));
    check(rows.shift()?.join(',') === 'record,id,payload', 'Invalid CSV header');
    let meta;
    const lists: Record<string, unknown[]> = { nodes: [], zones: [], edges: [], residuals: [], meters: [] };
    for (const [kind, id, payload] of rows) {
      const value = JSON.parse(payload);
      check(isValidId(id) && value.id === id, 'Invalid CSV ID');
      if (kind === 'META') {
        check(!meta, 'Duplicate metadata');
        fields(value, 'schemaVersion id name revision verified');
        meta = value;
      } else {
        check(Object.hasOwn(collections, kind), 'Unknown CSV record');
        lists[collections[kind as keyof typeof collections]].push(value);
      }
    }
    check(meta, 'Missing metadata');
    return imported({ ...meta, ...lists });
  } catch (error) {
    return invalid(error);
  }
}

export interface Arc {
  from: string;
  to: string;
  id: Id;
  physical: boolean;
  switchId?: Id;
}

export interface PortGraph {
  refs: Map<string, PortRef>;
  carriers: Map<string, Carrier>;
  out: Map<string, Arc[]>;
  primary: string[];
  unknown: Set<Id>;
}

export function eligible(n: TopologyNode, snapshot: SiteSnapshot): boolean {
  const o = snapshot.observations[n.id];
  return !!n.device?.approvedIsolationDevice && n.device.lockable && !n.sourcePorts.length &&
    (electrical.includes(n.kind) || process.includes(n.kind)) && o?.deviceId === n.id &&
    n.device.isolationPosition === (electrical.includes(n.kind) ? 'OPEN' : 'CLOSED') &&
    o.fault === 'NONE' && ['OPEN', 'CLOSED', 'LOCKED_OPEN', 'LOCKED_CLOSED'].includes(o.position);
}

export function secured(snapshot: SiteSnapshot, node: TopologyNode, permitId?: Id): boolean {
  const position = node.device?.isolationPosition;
  if (!eligible(node, snapshot) || snapshot.observations[node.id].position !== 'LOCKED_' + position) return false;
  return Object.values(snapshot.claims).some(c => {
    const equipment = snapshot.equipmentLocks[c.equipmentLockId];
    const personal = snapshot.personalLocks[c.personalLockId];
    const permit = snapshot.permits[c.permitId];
    return !c.releasedAt && (!permitId || c.permitId === permitId) && permit && permit.phase !== 'RESTORED' &&
      permit.topologyHash === snapshot.topologyHash &&
      equipment?.deviceId === node.id && !equipment.removedAt && equipment.securedPosition === position &&
      personal && !personal.removedAt && personal.holderAccountId === c.workerAccountId &&
      personal.boxId === equipment.boxId;
  });
}

export function observedConducts(n: TopologyNode, snapshot: SiteSnapshot) {
  const o = snapshot.observations[n.id];
  if (!o || o.position === 'UNKNOWN' || o.fault === 'UNVERIFIED') return true;
  const breaker = electrical.includes(n.kind);
  // Welded breaker contacts conduct; a valve or bleed seized shut blocks flow in observed telemetry.
  if (o.fault === 'STUCK_CLOSED') return breaker;
  if (o.fault === 'STUCK_OPEN') return !breaker;
  if (o.fault !== 'NONE') return true;
  return breaker ? o.position === 'CLOSED' || o.position === 'LOCKED_CLOSED'
    : o.position !== 'CLOSED' && o.position !== 'LOCKED_CLOSED';
}

// A supplied cut replaces all existing isolation credit for optimization.
export function expandGraph(snapshot: SiteSnapshot, mode: EvaluationMode, cut?: Set<Id>): PortGraph {
  const g: PortGraph = { refs: new Map(), carriers: new Map(), out: new Map(), primary: [], unknown: new Set() };
  function add(a: Arc, both: boolean) {
    g.out.get(a.from)!.push(a);
    if (both) g.out.get(a.to)!.push({ ...a, from: a.to, to: a.from });
  }
  for (const n of snapshot.topology.nodes) {
    const key = (id: string) => n.id + '.' + id;
    for (const p of n.ports) {
      g.refs.set(key(p.id), { nodeId: n.id, portId: p.id });
      g.carriers.set(key(p.id), p.carrier);
      g.out.set(key(p.id), []);
    }
    g.primary.push(...n.sourcePorts.map(key));
    const o = snapshot.observations[n.id];
    if ((n.device && !o) || o?.position === 'UNKNOWN' || o?.fault === 'UNVERIFIED') g.unknown.add(n.id);
    for (const t of n.transfers) {
      const checkValve = t.kind === 'CHECK' || n.kind === 'CHECK_VALVE';
      const switched = t.kind === 'SWITCH' && !checkValve;
      if (switched) {
        const blocked = mode === 'OBSERVED' || n.kind === 'BLEED_VALVE'
          ? !observedConducts(n, snapshot) : cut ? cut.has(n.id) : secured(snapshot, n);
        if (blocked) continue;
      }
      const both = checkValve ? mode === 'PROOF' || g.unknown.has(n.id) || o?.fault === 'REVERSE_LEAK' ||
        o?.fault === 'LEAKING' : t.direction === 'BOTH' || n.kind === 'TIE_BREAKER';
      add({ from: key(t.from), to: key(t.to), id: t.id, physical: false, switchId: switched ? n.id : undefined }, both);
    }
  }
  for (const e of snapshot.topology.edges) {
    add({ from: portKey(e.from), to: portKey(e.to), id: e.id, physical: true }, e.direction === 'BOTH');
  }
  for (const arcs of g.out.values()) {
    arcs.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0);
  }
  g.primary.sort();
  return g;
}
