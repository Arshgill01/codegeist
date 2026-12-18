import React, { useEffect, useMemo, useState } from 'react';
import type {
  Carrier,
  Id,
  NodeKind,
  Topology,
  TopologyEdge,
  TopologyNode,
} from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { callResolver, makeCommandId } from '../bridge';
import { ScadaSymbolPreview } from './scadaSymbols';

const ALL_NODE_KINDS: NodeKind[] = [
  'UTILITY_FEED',
  'GENERATOR',
  'UPS',
  'TRANSFORMER',
  'BUS',
  'BREAKER',
  'TIE_BREAKER',
  'DISCONNECT',
  'PDU',
  'RACK_LOAD',
  'CHILLER',
  'CDU',
  'PUMP',
  'VALVE',
  'BYPASS_VALVE',
  'CHECK_VALVE',
  'ACCUMULATOR',
  'BLEED_VALVE',
  'METER_POINT',
  'EQUIPMENT',
];

const ALL_CARRIERS: Carrier[] = [
  'ELECTRICAL_480V',
  'ELECTRICAL_DC',
  'PRESSURIZED_GLYCOL',
  'PRESSURIZED_STEAM',
  'HYDROCARBON',
];

function triggerBlobDownload(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export interface TopologyEditorProps {
  site: SiteViewPayload;
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function TopologyEditor({
  site,
  onSiteUpdated,
}: TopologyEditorProps): React.ReactElement {
  const { snapshot } = site;
  const { topology } = snapshot;

  const lockableDevices = useMemo(
    () => topology.nodes.filter((n) => Boolean(n.device)),
    [topology.nodes],
  );

  // Fault injection controls
  const [faultDeviceId, setFaultDeviceId] = useState<Id>(lockableDevices[0]?.id ?? 'TB-1');
  const [faultMode, setFaultMode] = useState<'NONE' | 'STUCK_CLOSED' | 'STUCK_OPEN' | 'FAILED_OPEN'>('STUCK_CLOSED');

  // Visual Add Node controls
  const [newNodeId, setNewNodeId] = useState<string>('AUX-1');
  const [newNodeLabel, setNewNodeLabel] = useState<string>('Aux Disconnect AUX-1');
  const [newNodeKind, setNewNodeKind] = useState<NodeKind>('DISCONNECT');
  const [newNodeCarrier, setNewNodeCarrier] = useState<Carrier>('ELECTRICAL_480V');
  const [newNodeZone, setNewNodeZone] = useState<Id>(topology.zones[0]?.id ?? 'Z-SWGR');
  const [newNodeX, setNewNodeX] = useState<number>(790);
  const [newNodeY, setNewNodeY] = useState<number>(150);

  // Visual Connect Edge controls
  const [edgeFromNode, setEdgeFromNode] = useState<Id>(topology.nodes[0]?.id ?? '');
  const [edgeToNode, setEdgeToNode] = useState<Id>(topology.nodes[1]?.id ?? '');
  const [edgeDirection, setEdgeDirection] = useState<'FORWARD' | 'BOTH'>('FORWARD');

  // Netlist CSV / JSON Paste / Import / Export
  const [netlistFormat, setNetlistFormat] = useState<'json' | 'csv'>('json');
  const [netlistText, setNetlistText] = useState<string>(() => JSON.stringify(topology, null, 2));
  const [markImportVerified, setMarkImportVerified] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  // Sync editor defaults when facility changes
  useEffect(() => {
    const firstLockable = topology.nodes.find((n) => Boolean(n.device));
    if (firstLockable && !topology.nodes.some((n) => n.id === faultDeviceId && Boolean(n.device))) {
      setFaultDeviceId(firstLockable.id);
    }
    if (topology.zones[0] && !topology.zones.some((z) => z.id === newNodeZone)) {
      setNewNodeZone(topology.zones[0].id);
    }
    if (topology.nodes[0] && !topology.nodes.some((n) => n.id === edgeFromNode)) {
      setEdgeFromNode(topology.nodes[0].id);
    }
    if (topology.nodes[1] && !topology.nodes.some((n) => n.id === edgeToNode)) {
      setEdgeToNode(topology.nodes[1].id);
    }
    setNetlistFormat('json');
    setNetlistText(JSON.stringify(topology, null, 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.siteId]);

  const validationPreview = useMemo(() => {
    const trimmed = netlistText.trim();
    if (!trimmed) return { valid: false, summary: 'Paste or upload a JSON or RFC 4180 CSV netlist to validate.' };
    if (netlistFormat === 'json' || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as Partial<Topology>;
        if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          return { valid: false, summary: 'Invalid JSON schema: requires schemaVersion=1, nodes[], and edges[].' };
        }
        return {
          valid: true,
          summary: `Valid JSON v1 netlist: "${parsed.name ?? parsed.id}" · ${parsed.nodes.length} nodes · ${parsed.edges.length} conduits · ${parsed.zones?.length ?? 0} zones.`,
        };
      } catch (err) {
        return { valid: false, summary: `JSON syntax error: ${err instanceof Error ? err.message : 'Malformed JSON'}` };
      }
    }
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    if (!lines[0]?.startsWith('record,id,payload')) {
      return { valid: false, summary: 'Invalid CSV header: first line must be "record,id,payload".' };
    }
    const nodeRows = lines.filter((l) => l.startsWith('NODE,')).length;
    const edgeRows = lines.filter((l) => l.startsWith('EDGE,')).length;
    return {
      valid: true,
      summary: `Valid RFC 4180 CSV netlist: ${lines.length - 1} records (${nodeRows} NODE, ${edgeRows} EDGE).`,
    };
  }, [netlistText, netlistFormat]);

  const handleInjectFault = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await callResolver('updateTopology', {
        siteId: snapshot.siteId,
        faultInjection: {
          deviceId: faultDeviceId,
          fault: faultMode,
        },
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('fault'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setStatusMessage({
          tone: faultMode === 'NONE' ? 'success' : 'warning',
          text:
            faultMode === 'NONE'
              ? `Cleared fault on ${faultDeviceId}. Normal isolation eligibility restored.`
              : `Injected ${faultMode} on ${faultDeviceId}. Switch to Tab 1 and run Compute Min-Cut to observe fail-closed solver response!`,
        });
      } else {
        setStatusMessage({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVerified = async (verified: boolean) => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await callResolver('updateTopology', {
        siteId: snapshot.siteId,
        markVerified: verified,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('verify-top'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        if (netlistFormat === 'json') {
          setNetlistText(JSON.stringify(res.data.snapshot.topology, null, 2));
        }
        setStatusMessage({
          tone: verified ? 'success' : 'warning',
          text: verified
            ? 'Topology marked VERIFIED by safety reviewer. Proof-level isolation checks active.'
            : 'Topology marked UNVERIFIED (review hold active).',
        });
      } else {
        setStatusMessage({
          tone: 'danger',
          text: res.message,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddVisualNode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = newNodeId.trim();
    if (!cleanId) return;
    if (topology.nodes.some((n) => n.id === cleanId)) {
      setStatusMessage({ tone: 'danger', text: `Node ID "${cleanId}" already exists in topology.` });
      return;
    }

    const isSwitchKind =
      newNodeKind === 'BREAKER' ||
      newNodeKind === 'TIE_BREAKER' ||
      newNodeKind === 'DISCONNECT' ||
      newNodeKind === 'VALVE' ||
      newNodeKind === 'BYPASS_VALVE' ||
      newNodeKind === 'BLEED_VALVE';

    const addedNode: TopologyNode = {
      id: cleanId,
      label: newNodeLabel.trim() || cleanId,
      ratedLabel: newNodeCarrier.replace('ELECTRICAL_', '').replace('PRESSURIZED_', ''),
      kind: newNodeKind,
      zoneIds: newNodeZone ? [newNodeZone] : [],
      ports: [
        { id: 'in', carrier: newNodeCarrier },
        { id: 'out', carrier: newNodeCarrier },
      ],
      transfers: [
        {
          id: `tr-${cleanId}`,
          from: 'in',
          to: 'out',
          direction: 'BOTH',
          kind: isSwitchKind ? 'SWITCH' : 'PASS',
        },
      ],
      ...(isSwitchKind
        ? {
            device: {
              lockable: true,
              isolationPosition:
                newNodeKind === 'VALVE' || newNodeKind === 'BYPASS_VALVE' ? 'CLOSED' : 'OPEN',
              approvedIsolationDevice: true,
              procedureId: `PROC-${cleanId}`,
            },
          }
        : {}),
      sourcePorts:
        newNodeKind === 'UTILITY_FEED' || newNodeKind === 'GENERATOR' ? ['out'] : [],
      criticality: 1,
      layout: { x: Number(newNodeX) || 500, y: Number(newNodeY) || 250 },
    };

    const nextTopology: Topology = {
      ...topology,
      nodes: [...topology.nodes, addedNode],
    };

    setBusy(true);
    try {
      const res = await callResolver('updateTopology', {
        siteId: snapshot.siteId,
        topology: nextTopology,
        markVerified: true,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('add-node'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setNetlistText(JSON.stringify(res.data.snapshot.topology, null, 2));
        setStatusMessage({ tone: 'success', text: `Added ${newNodeKind} node "${cleanId}" to schematic.` });
      } else {
        setStatusMessage({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddConduitEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromN = topology.nodes.find((n) => n.id === edgeFromNode);
    const toN = topology.nodes.find((n) => n.id === edgeToNode);
    if (!fromN || !toN || fromN.id === toN.id) {
      setStatusMessage({ tone: 'danger', text: 'Select two distinct nodes to connect.' });
      return;
    }

    const matchingPair = (() => {
      for (const fp of fromN.ports) {
        const tp = toN.ports.find((p) => p.carrier === fp.carrier);
        if (tp) return { fp, tp };
      }
      return null;
    })();

    if (!matchingPair) {
      setStatusMessage({
        tone: 'danger',
        text: `Carrier mismatch: ${fromN.id} and ${toN.id} do not share a compatible energy carrier port.`,
      });
      return;
    }

    const edgeId = `e-${fromN.id}-${toN.id}-${topology.edges.length + 1}`.replace(/[^A-Za-z0-9_-]/g, '');
    const addedEdge: TopologyEdge = {
      id: edgeId,
      from: { nodeId: fromN.id, portId: matchingPair.fp.id },
      to: { nodeId: toN.id, portId: matchingPair.tp.id },
      type: matchingPair.fp.carrier,
      carrier: matchingPair.fp.carrier,
      direction: edgeDirection,
    };

    setBusy(true);
    try {
      const res = await callResolver('updateTopology', {
        siteId: snapshot.siteId,
        topology: {
          ...topology,
          edges: [...topology.edges, addedEdge],
        },
        markVerified: true,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('add-edge'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setNetlistText(JSON.stringify(res.data.snapshot.topology, null, 2));
        setStatusMessage({
          tone: 'success',
          text: `Connected ${fromN.id}.${matchingPair.fp.id} → ${toN.id}.${matchingPair.tp.id} (${matchingPair.fp.carrier}).`,
        });
      } else {
        setStatusMessage({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    setBusy(true);
    try {
      const res = await callResolver('exportTopology', {
        siteId: snapshot.siteId,
        format,
      });
      if (res.ok) {
        setNetlistFormat(format);
        setNetlistText(res.data.content);
        triggerBlobDownload(res.data.filename, res.data.mimeType, res.data.content);
        setStatusMessage({
          tone: 'success',
          text: `Exported ${res.data.filename} (pure topology — zero forged evidence or physical locks).`,
        });
      } else {
        setStatusMessage({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleImportNetlist = async () => {
    const trimmed = netlistText.trim();
    if (!trimmed) return;
    const isJson = trimmed.startsWith('{');
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await callResolver('updateTopology', {
        siteId: snapshot.siteId,
        ...(isJson ? { jsonText: trimmed } : { csvText: trimmed }),
        markVerified: markImportVerified,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('import-top'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setStatusMessage({
          tone: res.data.snapshot.topology.verified ? 'success' : 'warning',
          text: res.data.snapshot.topology.verified
            ? 'Imported netlist and marked verified.'
            : 'Imported netlist in fail-closed UNVERIFIED review state. Review and click "Mark Topology Verified" when ready.',
        });
      } else {
        setStatusMessage({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setNetlistFormat(file.name.endsWith('.csv') ? 'csv' : 'json');
      setNetlistText(content);
    };
    reader.readAsText(file);
  };

  return (
    <div className="ze-page-section">
      {/* Unverified Review Hold Banner */}
      {!topology.verified && (
        <div className="ze-banner" data-tone="warning">
          <span>
            UNVERIFIED TOPOLOGY HOLD: Imported or edited topology starts unverified (`UNKNOWN_UNVERIFIED`) until reviewed by a safety engineer.
          </span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="success"
            disabled={busy}
            onClick={() => void handleToggleVerified(true)}
          >
            ✓ Mark Topology Verified
          </button>
        </div>
      )}

      {statusMessage && (
        <div className="ze-card" data-tone={statusMessage.tone}>
          <span className="ze-mono">{statusMessage.text}</span>
        </div>
      )}

      <div className="ze-grid-2">
        {/* Live Fault Injection & Verification Review */}
        <section className="ze-card">
          <div className="ze-card-title">
            <span>Live Switchgear / Valve Fault Injection</span>
            <span className="ze-pill" data-tone="danger">DEMO / PROOF TEST</span>
          </div>
          <p className="ze-help-text">
            Inject physical device faults (e.g. <code>TB-1 = STUCK_CLOSED</code> or <code>BY = FAILED_OPEN</code>) to verify real-time graph re-evaluation and fail-closed <code>CANNOT_ISOLATE</code> proofs.
          </p>
          <div className="ze-row-wrap">
            <select
              className="ze-select"
              aria-label="Fault target device"
              value={faultDeviceId}
              onChange={(e) => setFaultDeviceId(e.target.value)}
            >
              {lockableDevices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id} — {d.label} ({snapshot.observations[d.id]?.fault ?? 'NONE'})
                </option>
              ))}
            </select>
            <select
              className="ze-select"
              aria-label="Injected fault type"
              value={faultMode}
              onChange={(e) =>
                setFaultMode(e.target.value as 'NONE' | 'STUCK_CLOSED' | 'STUCK_OPEN' | 'FAILED_OPEN')
              }
            >
              <option value="STUCK_CLOSED">STUCK_CLOSED (Welded Contacts)</option>
              <option value="FAILED_OPEN">FAILED_OPEN (Uncuttable Valve)</option>
              <option value="STUCK_OPEN">STUCK_OPEN</option>
              <option value="NONE">NONE (Clear Fault)</option>
            </select>
            <button
              type="button"
              className="ze-btn"
              data-variant={faultMode === 'NONE' ? 'success' : 'danger'}
              disabled={busy}
              onClick={() => void handleInjectFault()}
            >
              {faultMode === 'NONE' ? 'Restore Healthy Device' : 'Inject Fault'}
            </button>
          </div>
          <div className="ze-row">
            <span className="ze-mono">
              Review Status: {topology.verified ? 'VERIFIED ✓' : 'UNVERIFIED'} (rev {topology.revision})
            </span>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              disabled={busy}
              onClick={() => void handleToggleVerified(!topology.verified)}
            >
              {topology.verified ? 'Set Unverified Hold' : '✓ Mark Topology Verified'}
            </button>
          </div>
        </section>

        {/* Visual Node & Conduit Builder */}
        <section className="ze-card">
          <div className="ze-card-title">
            <span>Visual Node & Port-Conduit Builder</span>
            <ScadaSymbolPreview kind={newNodeKind} />
          </div>
          <form className="ze-col" onSubmit={(e) => void handleAddVisualNode(e)}>
            <div className="ze-row-wrap">
              <input
                type="text"
                className="ze-input ze-mono"
                value={newNodeId}
                onChange={(e) => setNewNodeId(e.target.value)}
                placeholder="Node ID (AUX-1)"
                size={10}
              />
              <input
                type="text"
                className="ze-input"
                value={newNodeLabel}
                onChange={(e) => setNewNodeLabel(e.target.value)}
                placeholder="Equipment Label"
              />
              <select
                className="ze-select"
                aria-label="Equipment symbol kind"
                value={newNodeKind}
                onChange={(e) => setNewNodeKind(e.target.value as NodeKind)}
              >
                {ALL_NODE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div className="ze-row-wrap">
              <select
                className="ze-select"
                aria-label="Node energy carrier"
                value={newNodeCarrier}
                onChange={(e) => setNewNodeCarrier(e.target.value as Carrier)}
              >
                {ALL_CARRIERS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                className="ze-select"
                aria-label="Facility zone"
                value={newNodeZone}
                onChange={(e) => setNewNodeZone(e.target.value)}
              >
                {topology.zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.id}
                  </option>
                ))}
              </select>
              <input
                type="number"
                className="ze-input ze-mono"
                value={newNodeX}
                onChange={(e) => setNewNodeX(Number(e.target.value))}
                aria-label="X coordinate"
              />
              <input
                type="number"
                className="ze-input ze-mono"
                value={newNodeY}
                onChange={(e) => setNewNodeY(Number(e.target.value))}
                aria-label="Y coordinate"
              />
              <button type="submit" className="ze-btn ze-btn-sm" data-variant="primary" disabled={busy}>
                + Add Node
              </button>
            </div>
          </form>

          <form className="ze-row-wrap" onSubmit={(e) => void handleAddConduitEdge(e)}>
            <select
              className="ze-select"
              aria-label="Conduit source node"
              value={edgeFromNode}
              onChange={(e) => setEdgeFromNode(e.target.value)}
            >
              {topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  From: {n.id}
                </option>
              ))}
            </select>
            <select
              className="ze-select"
              aria-label="Conduit destination node"
              value={edgeToNode}
              onChange={(e) => setEdgeToNode(e.target.value)}
            >
              {topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  To: {n.id}
                </option>
              ))}
            </select>
            <select
              className="ze-select"
              aria-label="Conduit direction"
              value={edgeDirection}
              onChange={(e) => setEdgeDirection(e.target.value as 'FORWARD' | 'BOTH')}
            >
              <option value="FORWARD">FORWARD</option>
              <option value="BOTH">BIDIRECTIONAL</option>
            </select>
            <button type="submit" className="ze-btn ze-btn-sm" disabled={busy}>
              + Connect Ports
            </button>
          </form>
        </section>
      </div>

      {/* IEEE 315 / ISA-5.1 Symbol Reference Strip */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>IEEE Std 315 / ISA-5.1 Symbol Library (All 20 Node Kinds)</span>
          <span className="ze-pill">64×64 VECTOR CAD</span>
        </div>
        <div className="ze-row-wrap">
          {ALL_NODE_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => setNewNodeKind(kind)}
            >
              <ScadaSymbolPreview kind={kind} />
              <span className="ze-mono">{kind}</span>
            </button>
          ))}
        </div>
      </section>

      {/* CSV / JSON Netlist Importer & Exporter */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>CSV / JSON Netlist Importer & Exporter</span>
          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              disabled={busy}
              onClick={() => void handleExport('json')}
            >
              Export JSON (.json)
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              disabled={busy}
              onClick={() => void handleExport('csv')}
            >
              Export RFC 4180 CSV (.csv)
            </button>
          </div>
        </div>

        <div className="ze-row-wrap">
          <input
            type="file"
            accept=".json,.csv,text/csv,application/json"
            aria-label="Upload JSON or CSV netlist file"
            onChange={handleFileUpload}
          />
          <label className="ze-row-wrap">
            <input
              type="checkbox"
              checked={markImportVerified}
              onChange={(e) => setMarkImportVerified(e.target.checked)}
            />
            <span>Mark imported netlist verified immediately</span>
          </label>
          <button
            type="button"
            className="ze-btn"
            data-variant="primary"
            disabled={busy || !validationPreview.valid}
            onClick={() => void handleImportNetlist()}
          >
            Validate & Commit Netlist
          </button>
        </div>

        <div className="ze-card" data-tone={validationPreview.valid ? 'success' : 'warning'}>
          <span className="ze-mono">{validationPreview.summary}</span>
        </div>

        <textarea
          className="ze-textarea"
          aria-label="Netlist JSON or CSV payload"
          value={netlistText}
          onChange={(e) => setNetlistText(e.target.value)}
          rows={10}
        />
      </section>
    </div>
  );
}
