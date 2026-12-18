import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Carrier,
  Id,
  IsolationPlan,
  SimulationResult,
  TopologyEdge,
  TopologyNode,
  Witness,
} from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { isExactZeroReading } from '../mockData';
import {
  ScadaNodeGlyph,
  ZoneBoundaryFrame,
  type ScadaNodeEnergyVisual,
} from './scadaSymbols';

const CIRCLED_NUMERALS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

function isElectricalCarrier(carrier: Carrier): boolean {
  return carrier === 'ELECTRICAL_480V' || carrier === 'ELECTRICAL_DC';
}

export function selectPrimarySimulationWitness(
  simulation: SimulationResult | null | undefined,
  selectedNodeId?: Id,
): Witness | undefined {
  if (!simulation || simulation.decision !== 'BLOCKED') return undefined;

  const allWitnesses: Witness[] = [];
  for (const bp of simulation.allBlockingPermits) {
    for (const w of bp.witnesses) {
      allWitnesses.push(w);
    }
  }
  if (allWitnesses.length === 0) {
    for (const bp of simulation.newlyExposedPermits) {
      for (const w of bp.witnesses) {
        allWitnesses.push(w);
      }
    }
  }
  if (allWitnesses.length === 0) return undefined;

  if (selectedNodeId) {
    const matchingTarget = allWitnesses.filter(
      (w) =>
        w.target.nodeId === selectedNodeId ||
        w.nodeIds[w.nodeIds.length - 1] === selectedNodeId,
    );
    if (matchingTarget.length > 0) {
      return matchingTarget.reduce((best, cur) =>
        cur.physicalHops > best.physicalHops ? cur : best,
      );
    }
  }

  return allWitnesses.reduce((best, cur) => {
    if (cur.physicalHops !== best.physicalHops) {
      return cur.physicalHops > best.physicalHops ? cur : best;
    }
    if (cur.target.nodeId === 'P-201' && best.target.nodeId !== 'P-201') {
      return cur;
    }
    return best;
  });
}

export function computeSchematicFitTransform(
  nodes: TopologyNode[],
  zones: SiteViewPayload['snapshot']['topology']['zones'],
  opts: { viewW: number; viewH: number; isMini: boolean },
): {
  zoom: number;
  pan: { x: number; y: number };
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
} {
  if (nodes.length === 0) {
    return {
      zoom: opts.isMini ? 0.5 : 0.88,
      pan: { x: 18, y: 12 },
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    };
  }

  // Include full 64x64 glyph half-size + nameplate/badge padding (>= ±48px on every side)
  const glyphPadX = 52;
  const glyphPadTop = 48;
  const glyphPadBottom = 56;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.layout.x - glyphPadX);
    minY = Math.min(minY, n.layout.y - glyphPadTop);
    maxX = Math.max(maxX, n.layout.x + glyphPadX);
    maxY = Math.max(maxY, n.layout.y + glyphPadBottom);
  }
  for (const z of zones) {
    minX = Math.min(minX, z.bounds.x - 16);
    minY = Math.min(minY, z.bounds.y - 16);
    maxX = Math.max(maxX, z.bounds.x + z.bounds.width + 16);
    maxY = Math.max(maxY, z.bounds.y + z.bounds.height + 16);
  }

  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const padTop = opts.isMini ? 8 : 48;
  const padBottom = opts.isMini ? 8 : 42;
  const padX = opts.isMini ? 12 : 16;
  const availH = Math.max(40, opts.viewH - padTop - padBottom);
  const availW = Math.max(80, opts.viewW - padX * 2);

  const minZoom = opts.isMini ? 0.15 : 0.4;
  const maxZoom = opts.isMini ? 1.15 : 1.35;
  const rawScale = Math.min(availW / contentW, availH / contentH);
  const roundedZoom = Math.max(minZoom, Math.min(maxZoom, Number(rawScale.toFixed(3))));
  const safeZoom =
    contentW * roundedZoom > availW || contentH * roundedZoom > availH
      ? Math.max(minZoom, Math.min(maxZoom, Math.floor(rawScale * 1000) / 1000))
      : roundedZoom;

  const nextX = Math.round(padX + (availW - contentW * safeZoom) / 2 - minX * safeZoom);
  const nextY = Math.round(padTop + (availH - contentH * safeZoom) / 2 - minY * safeZoom);

  return {
    zoom: safeZoom,
    pan: { x: nextX, y: nextY },
    bounds: { minX, minY, maxX, maxY },
  };
}

function buildCadPath(from: TopologyNode, to: TopologyNode): {
  d: string;
  midX: number;
  midY: number;
} {
  const x1 = from.layout.x;
  const y1 = from.layout.y;
  const x2 = to.layout.x;
  const y2 = to.layout.y;
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);

  // Straight horizontal or vertical line when aligned
  if (dx < 16 || dy < 16) {
    return {
      d: `M ${x1} ${y1} L ${x2} ${y2}`,
      midX: (x1 + x2) / 2,
      midY: (y1 + y2) / 2,
    };
  }

  // Crisp CAD dogleg with midpoint corner
  const bendX = Math.round((x1 + x2) / 2);
  return {
    d: `M ${x1} ${y1} L ${bendX} ${y1} L ${bendX} ${y2} L ${x2} ${y2}`,
    midX: bendX,
    midY: (y1 + y2) / 2,
  };
}

export interface SchematicCanvasProps {
  site: SiteViewPayload;
  selectedNodeId?: Id;
  onSelectNode?: (nodeId: Id) => void;
  isolationPlan?: IsolationPlan | null;
  simulation?: SimulationResult | null;
  onClearSimulation?: () => void;
  onQuickSimulateTb1?: () => void;
  miniFocusNodeId?: Id;
  miniIncludeNodeIds?: Id[];
}

export function SchematicCanvas({
  site,
  selectedNodeId,
  onSelectNode,
  isolationPlan,
  simulation,
  onClearSimulation,
  onQuickSimulateTb1,
  miniFocusNodeId,
  miniIncludeNodeIds,
}: SchematicCanvasProps): React.ReactElement {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const { snapshot, observedReachability, permitEvaluations, deviceLocks, simopsPlan } = site;
  const { topology } = snapshot;

  // Filter nodes & edges when in mini 2-hop focused mode (IssuePanel / CommandModal)
  const { visibleNodes, visibleEdges, visibleZones } = useMemo(() => {
    if (!miniFocusNodeId) {
      return {
        visibleNodes: topology.nodes,
        visibleEdges: topology.edges,
        visibleZones: topology.zones,
      };
    }

    const keep = new Set<Id>([miniFocusNodeId, ...(miniIncludeNodeIds ?? [])]);
    // 2-hop BFS around focus node
    let frontier = new Set<Id>([miniFocusNodeId]);
    for (let hop = 0; hop < 2; hop += 1) {
      const next = new Set<Id>();
      for (const edge of topology.edges) {
        if (frontier.has(edge.from.nodeId) && !keep.has(edge.to.nodeId)) {
          keep.add(edge.to.nodeId);
          next.add(edge.to.nodeId);
        }
        if (frontier.has(edge.to.nodeId) && !keep.has(edge.from.nodeId)) {
          keep.add(edge.from.nodeId);
          next.add(edge.from.nodeId);
        }
      }
      frontier = next;
    }

    const nodes = topology.nodes.filter((n) => keep.has(n.id));
    const edges = topology.edges.filter((e) => keep.has(e.from.nodeId) && keep.has(e.to.nodeId));
    return {
      visibleNodes: nodes,
      visibleEdges: edges,
      visibleZones: [],
    };
  }, [topology, miniFocusNodeId, miniIncludeNodeIds]);

  const initialFit = useMemo(
    () =>
      computeSchematicFitTransform(visibleNodes, visibleZones, {
        viewW: miniFocusNodeId ? 540 : 880,
        viewH: miniFocusNodeId ? 185 : 560,
        isMini: Boolean(miniFocusNodeId),
      }),
    [visibleNodes, visibleZones, miniFocusNodeId],
  );

  const [zoom, setZoom] = useState<number>(initialFit.zoom);
  const [pan, setPan] = useState<{ x: number; y: number }>(initialFit.pan);

  const nodeById = useMemo(() => {
    const map = new Map<Id, TopologyNode>();
    for (const n of topology.nodes) map.set(n.id, n);
    return map;
  }, [topology.nodes]);

  const fitToBounds = useCallback(() => {
    if (visibleNodes.length === 0) return;
    const svgEl = svgRef.current;
    const viewW = svgEl?.clientWidth || (miniFocusNodeId ? 540 : 880);
    const viewH = svgEl?.clientHeight || (miniFocusNodeId ? 185 : 560);
    const fit = computeSchematicFitTransform(visibleNodes, visibleZones, {
      viewW,
      viewH,
      isMini: Boolean(miniFocusNodeId),
    });
    setZoom(fit.zoom);
    setPan(fit.pan);
  }, [visibleNodes, visibleZones, miniFocusNodeId]);

  useEffect(() => {
    fitToBounds();
    const timer = setTimeout(() => {
      fitToBounds();
    }, 20);
    const svgEl = svgRef.current;
    let observer: ResizeObserver | undefined;
    if (miniFocusNodeId && svgEl && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        fitToBounds();
      });
      observer.observe(svgEl);
    }
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
    };
  }, [topology.id, miniFocusNodeId, fitToBounds]);

  // Keyboard shortcuts (F = Fit, +/- = Zoom, Esc = clear simulation) in full Studio canvas
  useEffect(() => {
    if (miniFocusNodeId) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        fitToBounds();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))));
      } else if (e.key === 'Escape') {
        onClearSimulation?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [miniFocusNodeId, fitToBounds, onClearSimulation]);

  // Active witness extraction (from What-If Simulation or Min-Cut CANNOT_ISOLATE)
  const primaryWitness: Witness | undefined = useMemo(() => {
    const simWitness = selectPrimarySimulationWitness(simulation, selectedNodeId);
    if (simWitness) return simWitness;
    if (isolationPlan && isolationPlan.blockingWitnesses.length > 0) {
      if (selectedNodeId) {
        const targetMatch = isolationPlan.blockingWitnesses.find(
          (w) => w.target.nodeId === selectedNodeId,
        );
        if (targetMatch) return targetMatch;
      }
      return isolationPlan.blockingWitnesses.reduce((best, cur) =>
        cur.physicalHops > best.physicalHops ? cur : best,
      );
    }
    return undefined;
  }, [simulation, isolationPlan, selectedNodeId]);

  // Map witness edges & numbered hop medallions
  const { witnessEdgeIds, witnessNodeIds, hopMedallions } = useMemo(() => {
    const edgeSet = new Set<Id>();
    const nodeSet = new Set<Id>();
    const medallions: Array<{ hop: number; label: string; x: number; y: number }> = [];

    if (!primaryWitness) {
      return { witnessEdgeIds: edgeSet, witnessNodeIds: nodeSet, hopMedallions: medallions };
    }

    for (const eid of primaryWitness.physicalEdgeIds) edgeSet.add(eid);
    for (const nid of primaryWitness.nodeIds) nodeSet.add(nid);

    const pathNodes = primaryWitness.nodeIds;
    for (let i = 0; i < pathNodes.length - 1; i += 1) {
      const a = nodeById.get(pathNodes[i]);
      const b = nodeById.get(pathNodes[i + 1]);
      if (!a || !b) continue;
      // Ensure matching physical edge is highlighted even if physicalEdgeIds wasn't populated
      const matchingEdge = topology.edges.find(
        (e) =>
          (e.from.nodeId === a.id && e.to.nodeId === b.id) ||
          (e.to.nodeId === a.id && e.from.nodeId === b.id),
      );
      if (matchingEdge) edgeSet.add(matchingEdge.id);
      const geom = buildCadPath(a, b);
      medallions.push({
        hop: i + 1,
        label: CIRCLED_NUMERALS[i] ?? String(i + 1),
        x: geom.midX,
        y: geom.midY,
      });
    }

    return { witnessEdgeIds: edgeSet, witnessNodeIds: nodeSet, hopMedallions: medallions };
  }, [primaryWitness, nodeById, topology.edges]);

  // Safe Alternative Emerald Preview Path (ONLY for verified/feasible alternatives with actions)
  const { altEdgeIds, altNodeIds } = useMemo(() => {
    const eSet = new Set<Id>();
    const nSet = new Set<Id>();
    const alt = simulation?.safeAlternative;
    if (
      !alt ||
      (alt.status !== 'OPTIMAL' && alt.status !== 'FEASIBLE_UNPROVEN') ||
      alt.actions.length === 0
    ) {
      return { altEdgeIds: eSet, altNodeIds: nSet };
    }

    for (const eid of alt.energizedEdgeIds) eSet.add(eid);
    for (const nid of alt.energizedPathNodeIds) nSet.add(nid);
    for (let i = 0; i < alt.energizedPathNodeIds.length - 1; i += 1) {
      const a = alt.energizedPathNodeIds[i];
      const b = alt.energizedPathNodeIds[i + 1];
      const match = topology.edges.find(
        (e) =>
          (e.from.nodeId === a && e.to.nodeId === b) ||
          (e.to.nodeId === a && e.from.nodeId === b),
      );
      if (match) eSet.add(match.id);
    }
    return { altEdgeIds: eSet, altNodeIds: nSet };
  }, [simulation, topology.edges]);

  // Min-Cut Callouts & Isolation Hull
  const { calloutMap, minCutHullRect } = useMemo(() => {
    const map = new Map<Id, { label: string; kind: 'isolator' | 'bleed' | 'meter' }>();
    if (!isolationPlan || isolationPlan.status !== 'OPTIMAL') {
      return { calloutMap: map, minCutHullRect: null };
    }
    isolationPlan.isolators.forEach((iso, idx) => {
      map.set(iso.deviceId, { label: `L${idx + 1}`, kind: 'isolator' });
    });
    isolationPlan.dischargeRequirements.forEach((dis, idx) => {
      map.set(dis.deviceId, { label: `B${idx + 1}`, kind: 'bleed' });
    });
    isolationPlan.meterIds.forEach((mid, idx) => {
      const meter = topology.meters.find((m) => m.id === mid);
      map.set(meter?.nodeId ?? mid, { label: `M${idx + 1}`, kind: 'meter' });
    });

    const hullIds = [
      isolationPlan.targetNodeId,
      ...isolationPlan.meterIds.map((mid) => topology.meters.find((m) => m.id === mid)?.nodeId ?? mid),
    ];
    const hullNodes = hullIds.map((id) => nodeById.get(id)).filter((n): n is TopologyNode => Boolean(n));
    if (hullNodes.length === 0) return { calloutMap: map, minCutHullRect: null };

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const hn of hullNodes) {
      minX = Math.min(minX, hn.layout.x - 52);
      minY = Math.min(minY, hn.layout.y - 46);
      maxX = Math.max(maxX, hn.layout.x + 52);
      maxY = Math.max(maxY, hn.layout.y + 58);
    }
    return {
      calloutMap: map,
      minCutHullRect: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    };
  }, [isolationPlan, topology.meters, nodeById]);

  // SIMOPS colliding zone IDs
  const collidingZoneIds = useMemo(() => {
    const set = new Set<Id>();
    for (const conflict of simopsPlan.initialConflicts) {
      if (conflict.zonePair) {
        set.add(conflict.zonePair[0]);
        set.add(conflict.zonePair[1]);
      } else {
        const pa = snapshot.permits[conflict.permitA];
        const pb = snapshot.permits[conflict.permitB];
        pa?.scope.zoneIds.forEach((z) => set.add(z));
        pb?.scope.zoneIds.forEach((z) => set.add(z));
      }
    }
    return set;
  }, [simopsPlan.initialConflicts, snapshot.permits]);

  // Verified target nodes from permit evaluations
  const verifiedTargetNodeIds = useMemo(() => {
    const set = new Set<Id>();
    for (const ev of Object.values(permitEvaluations)) {
      if (ev.zeroEnergyVerified) {
        const permit = snapshot.permits[ev.permitId];
        if (permit) set.add(permit.scope.targetNodeId);
      }
    }
    return set;
  }, [permitEvaluations, snapshot.permits]);

  const energizedPortKeys = useMemo(() => {
    const set = new Set<string>();
    for (const pr of observedReachability.energizedPorts) {
      set.add(`${pr.nodeId}:${pr.portId}`);
    }
    return set;
  }, [observedReachability.energizedPorts]);

  const energizedEdgeSet = useMemo(
    () => new Set<Id>(observedReachability.energizedEdgeIds),
    [observedReachability.energizedEdgeIds],
  );

  const unresolvedResidualSet = useMemo(
    () => new Set<Id>(observedReachability.unresolvedResidualIds),
    [observedReachability.unresolvedResidualIds],
  );

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (miniFocusNodeId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;
    const delta = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((prevZoom) => {
      const nextZoom = Math.max(0.4, Math.min(2.5, Number((prevZoom * delta).toFixed(3))));
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: Math.round(cursorX - (cursorX - prevPan.x) * ratio),
        y: Math.round(cursorY - (cursorY - prevPan.y) * ratio),
      }));
      return nextZoom;
    });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest('.ze-node-group')) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPan({
      x: dragRef.current.origX + dx,
      y: dragRef.current.origY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const getEdgeEnergyKind = (edge: TopologyEdge): 'electrical' | 'fluid' | 'residual' | 'dead' => {
    const touchesLatchedResidual = topology.residuals.some(
      (r) =>
        unresolvedResidualSet.has(r.id) &&
        (edge.from.nodeId === r.reservoir.nodeId ||
          edge.to.nodeId === r.reservoir.nodeId ||
          edge.type === 'STORED_RESIDUAL'),
    );
    if (touchesLatchedResidual) return 'residual';
    if (!energizedEdgeSet.has(edge.id)) return 'dead';
    return isElectricalCarrier(edge.carrier) ? 'electrical' : 'fluid';
  };

  const getNodeVisualProps = (node: TopologyNode) => {
    const obs = snapshot.observations[node.id];
    const lockSummary = deviceLocks[node.id];
    const verifiedZeroEnergy = verifiedTargetNodeIds.has(node.id);

    // Check residual accumulator state
    const attachedResidual = topology.residuals.find(
      (r) => r.reservoir.nodeId === node.id || r.bleedDeviceIds.includes(node.id),
    );
    const residualLatched = Boolean(attachedResidual && unresolvedResidualSet.has(attachedResidual.id));
    const residualPressureText =
      node.kind === 'ACCUMULATOR' && attachedResidual
        ? residualLatched
          ? `${attachedResidual.nominalReading} ${attachedResidual.unit}`
          : `0.0 ${attachedResidual.unit} ✓`
        : undefined;
    const residualFillRatio =
      node.kind === 'ACCUMULATOR' ? (residualLatched ? 0.78 : 0.0) : 0;

    // Check meter state
    const meterSpec = topology.meters.find((m) => m.nodeId === node.id || m.id === node.id);
    const meterEvs = meterSpec ? snapshot.meters[meterSpec.id] ?? [] : [];
    const latestMeter = meterEvs[meterEvs.length - 1];
    const meterVerifiedZero = Boolean(latestMeter && isExactZeroReading(latestMeter.reading));
    let meterReadingText = 'PENDING';
    if (meterSpec) {
      if (latestMeter) {
        meterReadingText = `${latestMeter.reading} ${meterSpec.unit}${meterVerifiedZero ? ' ✓' : ' !'}`;
      } else {
        const coveredResidual = topology.residuals.find(
          (r) => r.meterIds.includes(meterSpec.id) && unresolvedResidualSet.has(r.id),
        );
        meterReadingText = coveredResidual
          ? `${coveredResidual.nominalReading} ${coveredResidual.unit}`
          : `WAIT 0.0 ${meterSpec.unit}`;
      }
    }

    // Rack dual Feed A / Feed B
    const feedAEnergized = energizedPortKeys.has(`${node.id}:a`);
    const feedBEnergized =
      energizedPortKeys.has(`${node.id}:b`) ||
      (node.kind === 'RACK_LOAD' && altNodeIds.has(node.id));

    let energyVisual: ScadaNodeEnergyVisual = 'dead';
    if (witnessNodeIds.has(node.id)) {
      energyVisual = 'backfeed';
    } else if (verifiedZeroEnergy || meterVerifiedZero || altNodeIds.has(node.id)) {
      energyVisual = 'verified';
    } else if (residualLatched) {
      energyVisual = 'residual';
    } else {
      const hasElec = node.ports.some(
        (p) => isElectricalCarrier(p.carrier) && energizedPortKeys.has(`${node.id}:${p.id}`),
      );
      const hasFluid = node.ports.some(
        (p) => !isElectricalCarrier(p.carrier) && energizedPortKeys.has(`${node.id}:${p.id}`),
      );
      if (hasElec && hasFluid) energyVisual = 'dual';
      else if (hasElec) energyVisual = 'electrical';
      else if (hasFluid) energyVisual = 'fluid';
    }

    return {
      observation: obs,
      lockSummary,
      energyVisual,
      verifiedZeroEnergy,
      residualLatched,
      residualPressureText,
      residualFillRatio,
      meterReadingText,
      meterVerifiedZero,
      feedAEnergized,
      feedBEnergized,
      calloutBadge: calloutMap.get(node.id),
    };
  };

  const svgContent = (
    <svg
      ref={svgRef}
      className={miniFocusNodeId ? 'ze-mini-schematic-svg' : 'ze-schematic-svg'}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      role="img"
      aria-label={`ZeroEnergy SCADA Schematic for ${topology.name}`}
    >
      <defs>
        {/* 45-degree Crimson SIMOPS Hazard Hatch Pattern */}
        <pattern
          id="ze-hazard-hatch"
          width="14"
          height="14"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <line x1="0" y1="0" x2="0" y2="14" stroke="var(--ze-hazard)" strokeWidth="2.5" />
        </pattern>
      </defs>

      <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
        {/* 1. CAD Zone Enclosures */}
        {visibleZones.map((zone) => (
          <ZoneBoundaryFrame
            key={zone.id}
            zone={zone}
            hasSimopsCollision={collidingZoneIds.has(zone.id)}
          />
        ))}

        {/* 2. Min-Cut Isolation Hull */}
        {minCutHullRect && (
          <g data-testid="mincut-hull">
            <rect
              x={minCutHullRect.x}
              y={minCutHullRect.y}
              width={minCutHullRect.width}
              height={minCutHullRect.height}
              rx="14"
              className="ze-mincut-hull"
            />
            <text
              x={minCutHullRect.x + 12}
              y={minCutHullRect.y - 7}
              fill="var(--ze-verified)"
              fontFamily="var(--ze-font-mono)"
              fontSize="10"
              fontWeight="800"
            >
              MIN-CUT ZERO-ENERGY ENVELOPE ({isolationPlan?.isolators.length} ISOLATORS PROVEN OPTIMAL)
            </text>
          </g>
        )}

        {/* 3. Dual-Stroke Physical Conduits */}
        {visibleEdges.map((edge) => {
          const fromNode = nodeById.get(edge.from.nodeId);
          const toNode = nodeById.get(edge.to.nodeId);
          if (!fromNode || !toNode) return null;

          const geom = buildCadPath(fromNode, toNode);
          const energyKind = getEdgeEnergyKind(edge);
          const isWitness = witnessEdgeIds.has(edge.id);
          const isAlt = altEdgeIds.has(edge.id);

          return (
            <g key={edge.id} data-edge-id={edge.id} data-energy={energyKind}>
              <path d={geom.d} className="ze-conduit-casing" data-energy={energyKind} />
              <path d={geom.d} className="ze-conduit-carrier" data-energy={energyKind} />

              {/* Safe Alternative Emerald Preview */}
              {isAlt && !isWitness && (
                <g data-testid={`alt-edge-${edge.id}`}>
                  <path d={geom.d} className="ze-conduit-alt-halo" />
                  <path d={geom.d} className="ze-conduit-alt" />
                </g>
              )}

              {/* Simulated Backfeed 10px Crimson Halo + 3.5px Directional Wave */}
              {isWitness && (
                <g data-testid={`backfeed-edge-${edge.id}`}>
                  <path d={geom.d} className="ze-conduit-halo" />
                  <path d={geom.d} className="ze-conduit-backfeed" />
                </g>
              )}

              {/* Reduced-motion static chevron indicator */}
              {(energyKind === 'electrical' || energyKind === 'fluid' || isWitness || isAlt) && (
                <text x={geom.midX} y={geom.midY - 5} textAnchor="middle" className="ze-reduced-chevron">
                  ▸▸
                </text>
              )}
            </g>
          );
        })}

        {/* 4. IEEE 315 / ISA-5.1 Equipment Symbols */}
        {visibleNodes.map((node) => {
          const props = getNodeVisualProps(node);
          return (
            <ScadaNodeGlyph
              key={node.id}
              node={node}
              selected={selectedNodeId === node.id}
              onSelect={onSelectNode}
              {...props}
            />
          );
        })}

        {/* 5. Numbered Crimson Backfeed Hop Medallions (①, ②, ③) */}
        {hopMedallions.map((m) => (
          <g
            key={`hop-${m.hop}`}
            transform={`translate(${m.x} ${m.y})`}
            data-testid={`hop-medallion-${m.hop}`}
          >
            <circle cx="0" cy="0" r="12" className="ze-hop-medallion-bg" />
            <text x="0" y="0" className="ze-hop-medallion-text">
              {m.label}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );

  if (miniFocusNodeId) {
    return svgContent;
  }

  return (
    <div className="ze-canvas-stage">
      <div className="ze-canvas-toolbar">
        <div className="ze-canvas-toolbar-group">
          <span className="ze-pill" data-tone={topology.verified ? 'verified' : 'warning'}>
            {topology.verified ? 'TOPOLOGY VERIFIED' : 'UNVERIFIED TOPOLOGY'}
          </span>
          <span className="ze-mono">{topology.nodes.length} Nodes · {topology.edges.length} Conduits</span>
          {onQuickSimulateTb1 && topology.nodes.some((n) => n.id === 'TB-1') && (
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant="danger"
              onClick={onQuickSimulateTb1}
            >
              Simulate Closing TB-1
            </button>
          )}
          {simulation && onClearSimulation && (
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={onClearSimulation}
            >
              Clear Sim (Esc)
            </button>
          )}
        </div>

        <div className="ze-canvas-toolbar-group">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
          >
            −
          </button>
          <span className="ze-mono">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
          >
            +
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={fitToBounds}
          >
            Fit (F)
          </button>
        </div>
      </div>

      {svgContent}

      <div className="ze-canvas-legend" aria-label="SCADA Semantic Palette Legend">
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="elec">480V LIVE</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="fluid">FLUID PSI</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill">DEAD / OPEN</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="warning">TRAPPED RESIDUAL</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="danger">①②③ BACKFEED</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="verified">0.0 VERIFIED ✓</span>
        </span>
        <span className="ze-legend-item">
          <span className="ze-pill" data-tone="rovo">GROUP LOCKBOX</span>
        </span>
      </div>
    </div>
  );
}
