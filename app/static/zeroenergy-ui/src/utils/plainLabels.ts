import type { Topology, TopologyNode } from '../../../../src/domain/zeroenergy/types';
import { human, units } from './cryptoAndFormat';

type TopologyZone = Topology['zones'][number];

export type TextMeasurer = (line: string, size: number, weight?: number) => number;

const NODE_ROLES: Record<string, readonly [full: string, compact: string]> = {
  // Hall 4 — AI Data Center (24 nodes)
  'hall-4:UA': ['Utility Feed A', 'Utility A'],
  'hall-4:UB': ['Utility Feed B', 'Utility B'],
  'hall-4:UPS-A': ['UPS Module A', 'UPS A'],
  'hall-4:UPS-B': ['Reserve UPS B', 'UPS B'],
  'hall-4:QA': ['Bus A Breaker', 'Bus A CB'],
  'hall-4:QB': ['Reserve Breaker', 'Reserve CB'],
  'hall-4:TB-1': ['Tie Breaker', 'Tie CB'],
  'hall-4:BA': ['480V Bus A', 'Bus A'],
  'hall-4:BB': ['480V Bus B', 'Bus B'],
  'hall-4:PDA': ['Power Dist A', 'PDU A'],
  'hall-4:PDB': ['Power Dist B', 'PDU B'],
  'hall-4:R4': ['AI GPU Rack', 'GPU Rack'],
  'hall-4:MA': ['Bus A Meter', 'Voltmeter'],
  'hall-4:MD': ['PDU A Meter', 'Voltmeter'],
  'hall-4:ME': ['Pump Voltmeter', 'Voltmeter'],
  'hall-4:MG': ['Pressure Gauge', 'Gauge'],
  'hall-4:P-201': ['Coolant Pump', 'Pump'],
  'hall-4:CH4': ['Glycol Chiller', 'Chiller'],
  'hall-4:CDU4': ['Coolant Return', 'CDU Skid'],
  'hall-4:VS': ['Supply Valve', 'Supply Vlv'],
  'hall-4:VR': ['Return Valve', 'Return Vlv'],
  'hall-4:A4': ['Glycol Tank', 'Tank'],
  'hall-4:BV4': ['Bleed Valve', 'Bleed'],
  'hall-4:DRAIN4': ['Sump Drain', 'Drain'],

  // Process Unit 200 (20 nodes)
  'process-200:U': ['Utility Feed', 'Utility'],
  'process-200:Q1': ['Feeder Breaker', 'Feeder CB'],
  'process-200:D1': ['Motor Switch', 'Disconnect'],
  'process-200:P1': ['Process Pump', 'Pump'],
  'process-200:ME': ['Motor Meter', 'Voltmeter'],
  'process-200:S': ['Steam Header', 'Steam'],
  'process-200:VS': ['Steam Supply', 'Steam Vlv'],
  'process-200:VSR': ['Steam Return', 'Return Vlv'],
  'process-200:H': ['HC Header', 'HC Feed'],
  'process-200:V0': ['Header Valve', 'Main Vlv'],
  'process-200:VI': ['Inlet Valve', 'Inlet'],
  'process-200:BY': ['Bypass Valve', 'Bypass'],
  'process-200:VO': ['Outlet Valve', 'Outlet'],
  'process-200:CV': ['Check Valve', 'Check Vlv'],
  'process-200:BS': ['Steam Bleed', 'Bleed'],
  'process-200:BH': ['HC Bleed', 'Bleed'],
  'process-200:MS': ['Steam Gauge', 'Gauge'],
  'process-200:MH': ['HC Gauge', 'Gauge'],
  'process-200:AS': ['Steam Drum', 'Drum'],
  'process-200:AH': ['HC Accumulator', 'HC Tank'],

  // Substation 500 (22 nodes)
  'microgrid-500:GRID-13K': ['Utility Grid', 'Grid'],
  'microgrid-500:DS-13K': ['Air Disconnect', 'Air Disc'],
  'microgrid-500:CB-13K': ['Grid Breaker', 'Grid CB'],
  'microgrid-500:MV-LINE': ['13.8kV Feeder', 'Feeder'],
  'microgrid-500:M-13K': ['13.8kV Meter', 'Meter'],
  'microgrid-500:XFMR-1': ['Step-Up XFMR', 'XFMR'],
  'microgrid-500:CB-BESS': ['BESS Tie CB', 'Tie CB'],
  'microgrid-500:BUS-480': ['480V AC Bus', 'AC Bus'],
  'microgrid-500:M-480': ['480V Meter', 'Meter'],
  'microgrid-500:CB-LOAD': ['Rack Feeder A', 'Feeder A'],
  'microgrid-500:CB-AUX': ['Aux Feeder B', 'Aux CB'],
  'microgrid-500:CRIT-LOAD': ['SCADA Rack', 'SCADA'],
  'microgrid-500:BESS-DC': ['800V Battery', 'Battery'],
  'microgrid-500:INV-1': ['BESS Inverter', 'Inverter'],
  'microgrid-500:CB-PV': ['Solar AC CB', 'Solar CB'],
  'microgrid-500:PV-INV': ['Solar Inverter', 'PV Inv'],
  'microgrid-500:PLC-ESTOP': ['PLC Relay', 'PLC'],
  'microgrid-500:DC-PV': ['PV Disconnect', 'PV Disc'],
  'microgrid-500:GEN-PV': ['Solar Array', 'PV Array'],
  'microgrid-500:CAP-DC': ['DC Capacitor', 'Capacitor'],
  'microgrid-500:GND-DC': ['Ground Switch', 'Ground'],
  'microgrid-500:M-DC': ['800V DC Meter', 'DC Meter'],
};

const ZONE_SHORT_TITLES: Record<string, readonly [medium: string, compact: string]> = {
  'Z-SWGR': ['Z-SWGR · Switchgear', 'Z-SWGR · Swgr'],
  'Z-COOL': ['Z-COOL · Cooling', 'Z-COOL · Cool'],
  'Z-POD': ['Z-POD · GPU Pod', 'Z-POD · Pod'],
  'Z-MCC': ['Z-MCC · Electrical', 'Z-MCC · MCC'],
  'Z-PROC': ['Z-PROC · Pump Bay', 'Z-PROC · Bay'],
  'Z-FAB': ['Z-FAB · Fab Bay', 'Z-FAB · Fab'],
  'Z-GRID': ['Z-GRID · 13.8kV Grid', 'Z-GRID · Grid'],
  'Z-XFMR': ['Z-XFMR · Switchyard', 'Z-XFMR · Yard'],
  'Z-BESS': ['Z-BESS · BESS & Solar', 'Z-BESS · BESS'],
};

function presetFamily(topologyId: string): string {
  if (topologyId.startsWith('hall-4')) return 'hall-4';
  if (topologyId.startsWith('process-200')) return 'process-200';
  if (topologyId.startsWith('microgrid-500')) return 'microgrid-500';
  return topologyId;
}

export function equipmentRole(
  topologyId: string,
  n: TopologyNode,
): { full: string; compact: string } {
  const family = presetFamily(topologyId);
  const exact = NODE_ROLES[`${family}:${n.id}`];
  if (exact) {
    return { full: units(exact[0]), compact: units(exact[1]) };
  }
  let raw = n.label.trim().replace(/\([^)]*\)/g, '').trim();
  if (raw.toLowerCase().startsWith(n.id.toLowerCase())) {
    raw = raw.slice(n.id.length).replace(/^[\s:·–—-]+/, '');
  }
  if (raw.toLowerCase().endsWith(' ' + n.id.toLowerCase())) {
    raw = raw.slice(0, -n.id.length).trim();
  }
  if (!raw || raw.toLowerCase() === n.id.toLowerCase()) {
    const fallback = human(n.kind);
    return { full: fallback, compact: fallback.slice(0, 12) };
  }
  const words = raw.split(/\s+/);
  const full = words.slice(0, 3).join(' ').slice(0, 18);
  const compact = words.slice(-2).join(' ').slice(0, 12);
  return { full: units(full), compact: units(compact) };
}

export interface ZoneLabelPlacement {
  id: string;
  text: string;
  /** X offset in world units relative to zone.bounds.x */
  localX: number;
  anchor: 'start' | 'end';
  /** Bounding box in scaled CSS px (same coordinate system as drawingLabels busy boxes) */
  box: { x: number; y: number; w: number; h: number };
}

export function computeZoneLabelPlacements(
  zones: TopologyZone[],
  z: number,
  measure: TextMeasurer,
): Map<string, ZoneLabelPlacement> {
  const out = new Map<string, ZoneLabelPlacement>();
  const ordered = zones.slice().sort((a, b) => a.bounds.x - b.bounds.x);
  let prevRightPx = -Infinity;

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const zone = ordered[idx];
    const isLast = idx === ordered.length - 1;
    const zoneLeftPx = zone.bounds.x * z;
    const zoneWidthPx = zone.bounds.width * z;
    const zoneRightPx = zoneLeftPx + zoneWidthPx;

    let cleanLabel = zone.label.trim();
    if (cleanLabel.toLowerCase().startsWith(zone.id.toLowerCase())) {
      cleanLabel = cleanLabel.slice(zone.id.length).replace(/^[\s:·/–—-]+/, '');
    }
    const full = cleanLabel ? `${zone.id} · ${units(cleanLabel)}` : zone.id;
    const known = ZONE_SHORT_TITLES[zone.id];
    const fallbackWords = cleanLabel.split(/\s+/).filter(Boolean);
    const medium = known?.[0] ?? (fallbackWords.length ? `${zone.id} · ${units(fallbackWords.slice(0, 2).join(' '))}` : zone.id);
    const compact = known?.[1] ?? (fallbackWords.length ? `${zone.id} · ${units(fallbackWords[fallbackWords.length - 1])}` : zone.id);

    const candidates = [full, medium, compact, zone.id];
    const widthOf = (txt: string) => measure(txt, 11, 500) + txt.length * 0.45 + 2;

    let chosen = zone.id;
    let anchor: 'start' | 'end' = 'start';

    for (const cand of candidates) {
      const wPx = widthOf(cand);
      const startLeft = zoneLeftPx + 7;
      const startRight = startLeft + wPx;
      if (startLeft >= prevRightPx + 10 && startRight <= zoneRightPx - 4) {
        chosen = cand;
        anchor = 'start';
        break;
      }
      // For a narrow trailing zone (such as Z-POD at 450–560px canvas width), right-aligning
      // to the zone's right edge preserves "Z-POD · GPU Pod" / "Z-POD · Pod" without clipping.
      if (isLast && cand !== zone.id) {
        const endRight = zoneRightPx - 2;
        const endLeft = endRight - wPx;
        if (endLeft >= prevRightPx + 10 && endLeft >= ordered[0].bounds.x * z + 4) {
          chosen = cand;
          anchor = 'end';
          break;
        }
      }
    }

    const finalWidth = widthOf(chosen);
    const halfW = finalWidth / 2;
    const leftEdgePx = anchor === 'start' ? zoneLeftPx + 7 : zoneRightPx - 2 - finalWidth;
    const centerX = leftEdgePx + halfW;
    prevRightPx = leftEdgePx + finalWidth;

    out.set(zone.id, {
      id: zone.id,
      text: chosen,
      localX: anchor === 'start' ? 7 / z : zone.bounds.width - 2 / z,
      anchor,
      box: {
        x: centerX,
        y: zone.bounds.y * z - 11.5,
        w: halfW,
        h: 7,
      },
    });
  }

  return out;
}
