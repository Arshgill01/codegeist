import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Id, SwitchAction } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';

export const ZEROENERGY_MCP_APP_ID = '3cb16b03-18e1-4c7d-b278-2c47a0098622';
export const ZEROENERGY_MCP_ENDPOINT = `https://mcp.atlassian.com/forge/${ZEROENERGY_MCP_APP_ID}`;
export const CLAUDE_MCP_ADD_CMD = `claude mcp add --transport http zeroenergy ${ZEROENERGY_MCP_ENDPOINT}`;

export interface McpToolDescriptor {
  key: string;
  verb: 'GET' | 'CREATE';
  purpose: string;
}

export const ZEROENERGY_MCP_TOOLS: readonly McpToolDescriptor[] = [
  {
    key: 'compute-safe-isolation',
    verb: 'GET',
    purpose: 'Exact branch-and-bound minimum isolating cut-set, bleeds & meters',
  },
  {
    key: 'simulate-switch-action',
    verb: 'GET',
    purpose: 'Multi-hop backfeed simulator & safe load restoration planner',
  },
  {
    key: 'evaluate-permit-gate',
    verb: 'GET',
    purpose: 'OSHA 1910.147 Jira permit transition & zero-energy proof gate',
  },
  {
    key: 'inspect-group-lockbox',
    verb: 'GET',
    purpose: 'Multi-craft personal padlock contention & equipment-lock release check',
  },
  {
    key: 'optimize-simops-schedule',
    verb: 'GET',
    purpose: 'Spatial-temporal SIMOPS hazard collision detector & schedule repair',
  },
  {
    key: 'stage-isolation-remediation',
    verb: 'CREATE',
    purpose: 'Stage human-reviewable remediation draft into Studio review tray',
  },
  {
    key: 'analyze-n1-resilience',
    verb: 'GET',
    purpose: 'Automated N-1 single-point-of-failure sweep & Tier III/IV 2N SLA report',
  },
  {
    key: 'generate-switching-runbook',
    verb: 'GET',
    purpose: 'Ordered OSHA isolation/restoration runbook with per-step safety proofs',
  },
];

export type JudgeDrillId = 'backfeed' | 'residual' | 'resilience' | 'simops' | 'replay';

export interface JudgeDrillDescriptor {
  id: JudgeDrillId;
  step: number;
  title: string;
  subtitle: string;
  tone: 'danger' | 'warning' | 'rovo' | 'fluid' | 'verified';
  targetDeviceId?: Id;
  targetNodeId?: Id;
  residualId?: Id;
  bleedDeviceId?: Id;
  desiredPosition?: 'OPEN' | 'CLOSED';
  simulationActions?: SwitchAction[];
}

export function buildPresetDrills(site: SiteViewPayload): JudgeDrillDescriptor[] {
  const { topology, observations } = site.snapshot;
  const topoId = topology.id;
  const nodeIds = new Set(topology.nodes.map((n) => n.id));
  const simopsConflicts = site.simopsPlan.initialConflicts.length;
  const unresolvedResiduals = site.proofReachability.unresolvedResidualIds;

  // 1. Backfeed Drill (adapts dynamically across Hall 4, Process 200, Substation 500, and custom)
  let backfeedTitle = 'Multi-Hop Backfeed Drill';
  let backfeedSub = 'Simulate unsafe re-energization across locked barriers';
  let backfeedDeviceId: Id | undefined;
  let backfeedTargetId: Id | undefined;
  let backfeedDesired: 'OPEN' | 'CLOSED' = 'CLOSED';
  let backfeedActions: SwitchAction[] | undefined;

  if (topoId === 'hall-4' || (nodeIds.has('TB-1') && nodeIds.has('P-201'))) {
    backfeedTitle = '3-Hop Backfeed Drill';
    backfeedSub = 'Close TB-1 → UPS-B backfeeds P-201; proves safe QB path for R4';
    backfeedDeviceId = 'TB-1';
    backfeedTargetId = nodeIds.has('R4') ? 'R4' : 'P-201';
    backfeedDesired = 'CLOSED';
    backfeedActions = [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }];
  } else if (
    topoId === 'microgrid-500' ||
    (nodeIds.has('CB-BESS') && nodeIds.has('XFMR-1'))
  ) {
    backfeedTitle = '4-Hop Step-Up Backfeed';
    backfeedSub = 'Close CB-BESS → 800V DC→480V→13.8kV step-up backfeed via XFMR-1';
    backfeedDeviceId = 'CB-BESS';
    backfeedTargetId = nodeIds.has('MV-LINE') ? 'MV-LINE' : 'XFMR-1';
    backfeedDesired = 'CLOSED';
    backfeedActions = [{ deviceId: 'CB-BESS', desiredPosition: 'CLOSED' }];
  } else if (topoId === 'process-200' || (nodeIds.has('V0') && nodeIds.has('P1'))) {
    backfeedTitle = 'Bypass Backfeed Drill';
    backfeedSub = nodeIds.has('VI')
      ? 'Close VI, then Open V0 → Hydrocarbon backfeeds P1 through FAILED_OPEN BY (H → V0 → BY → P1)'
      : 'Open V0 → Hydrocarbon bypasses FAILED_OPEN BY into pump P1';
    backfeedDeviceId = 'V0';
    backfeedTargetId = 'P1';
    backfeedDesired = 'OPEN';
    backfeedActions = nodeIds.has('VI')
      ? [
          { deviceId: 'VI', desiredPosition: 'CLOSED' },
          { deviceId: 'V0', desiredPosition: 'OPEN' },
        ]
      : [{ deviceId: 'V0', desiredPosition: 'OPEN' }];
  } else {
    const lockedDev = topology.nodes.find((n) => {
      if (!n.device || !n.device.approvedIsolationDevice) return false;
      const pos = observations[n.id]?.position;
      return pos === 'LOCKED_OPEN' || pos === 'LOCKED_CLOSED';
    });
    const anyDev = lockedDev ?? topology.nodes.find((n) => Boolean(n.device));
    backfeedDeviceId = anyDev?.id;
    backfeedDesired =
      anyDev?.device?.isolationPosition === 'CLOSED' ? 'OPEN' : 'CLOSED';
    backfeedTargetId = Object.values(site.snapshot.permits)[0]?.scope.targetNodeId;
    if (backfeedDeviceId) {
      backfeedSub = `Simulate ${backfeedDesired} on ${backfeedDeviceId} against active locks`;
      backfeedActions = [{ deviceId: backfeedDeviceId, desiredPosition: backfeedDesired }];
    }
  }

  // 2. Trapped Residual Pressure / 800V DC Discharge Drill
  const primaryResidual =
    topology.residuals.find((r) => unresolvedResiduals.includes(r.id)) ??
    topology.residuals[0];
  let residualTitle = 'Trapped Residual Drill';
  let residualSub = 'Inspect latched residual reservoir, bleed valve & 0.0 meter proof';
  if (primaryResidual) {
    const isDc = primaryResidual.unit === 'V';
    const bleedId = primaryResidual.bleedDeviceIds[0];
    residualTitle = isDc
      ? `${primaryResidual.nominalReading}V DC Discharge Drill`
      : `${primaryResidual.nominalReading} PSI Residual Drill`;
    residualSub = isDc
      ? `Discharge ${primaryResidual.id} via ${bleedId ?? 'ground switch'} & verify 0.0 V`
      : `Bleed trapped ${primaryResidual.id} via ${bleedId ?? 'bleed valve'} & verify 0.0 PSI`;
  }

  // 3. N-1 Fault Resilience Heatmap
  const resilienceSub =
    topoId === 'microgrid-500'
      ? 'Sweep N-1 step-up SPOFs & inspect non-isolating PLC-ESTOP trap'
      : topoId === 'process-200'
        ? 'Sweep N-1 valve/check-valve faults & FAILED_OPEN BY single barrier'
        : 'Sweep N-1 single-barrier SPOFs & Tier III/IV 2N/N/0N Rack SLA';

  // 4. SIMOPS Turnaround Repair
  const simopsSub =
    simopsConflicts > 0
      ? `Resolve ${simopsConflicts} live spatial-temporal hazard collision(s)`
      : 'Review conflict-free turnaround Gantt schedule';

  // 5. Time-Travel SHA-256 Forensic Replay
  const replaySub = `Scrub immutable SHA-256 chain (#1 → #${Math.max(1, site.eventCount)}) on live SVG`;

  return [
    {
      id: 'backfeed',
      step: 1,
      title: backfeedTitle,
      subtitle: backfeedSub,
      tone: 'danger',
      targetDeviceId: backfeedDeviceId,
      targetNodeId: backfeedTargetId,
      desiredPosition: backfeedDesired,
      simulationActions: backfeedActions,
    },
    {
      id: 'residual',
      step: 2,
      title: residualTitle,
      subtitle: residualSub,
      tone: 'warning',
      residualId: primaryResidual?.id,
      bleedDeviceId: primaryResidual?.bleedDeviceIds[0],
      targetNodeId:
        primaryResidual?.exposedPorts[0]?.nodeId ?? primaryResidual?.reservoir.nodeId,
    },
    {
      id: 'resilience',
      step: 3,
      title: 'N-1 Fault Heatmap',
      subtitle: resilienceSub,
      tone: 'rovo',
    },
    {
      id: 'simops',
      step: 4,
      title: 'SIMOPS Repair',
      subtitle: simopsSub,
      tone: simopsConflicts > 0 ? 'danger' : 'verified',
    },
    {
      id: 'replay',
      step: 5,
      title: 'SHA-256 Replay',
      subtitle: replaySub,
      tone: 'fluid',
    },
  ];
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for sandboxed iframe clipboard permissions
  }
  try {
    if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.className = 'ze-sr-only';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}

export interface GuidedJudgeTourProps {
  site: SiteViewPayload;
  activeDrillId?: JudgeDrillId | null;
  defaultCollapsed?: boolean;
  onRunDrill: (drillId: JudgeDrillId, descriptor: JudgeDrillDescriptor) => void;
  onAskRovo?: (prompt: string) => void;
}

export function GuidedJudgeTour({
  site,
  activeDrillId = null,
  defaultCollapsed = false,
  onRunDrill,
}: GuidedJudgeTourProps): React.ReactElement {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [mcpOpen, setMcpOpen] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const drills = useMemo(() => buildPresetDrills(site), [site]);
  const activeSiteId = site.snapshot.siteId;

  const cursorJsonSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            zeroenergy: {
              url: ZEROENERGY_MCP_ENDPOINT,
            },
          },
        },
        null,
        2,
      ),
    [],
  );

  const sampleMcpPrompt = useMemo(
    () =>
      `Use ZeroEnergy MCP on siteId "${activeSiteId}": run analyze-n1-resilience and simulate-switch-action on the primary locked isolator, citing witness paths and snapshotRevision.`,
    [activeSiteId],
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextSafe(text);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
    }, 2000);
  };

  return (
    <section
      className="ze-judge-tour"
      data-testid="guided-judge-tour"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label="Guided Incident Drills and External MCP Quick-Connect"
    >
      <div className="ze-judge-tour-bar ze-row-wrap">
        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-testid="judge-tour-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? '▸ Guided Judge Drills (5)' : '▾ Guided Judge Drills'}
          </button>
          <span className="ze-pill ze-mono" data-tone="fluid">
            {site.snapshot.topology.id}
          </span>
          <span className="ze-help-text">
            1-click deterministic drills adapted to {site.snapshot.topology.name}
          </span>
        </div>

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant={mcpOpen ? 'primary' : 'rovo'}
            data-testid="mcp-quick-connect-toggle"
            aria-expanded={mcpOpen}
            onClick={() => setMcpOpen((v) => !v)}
          >
            🔌 Connect Claude / Cursor MCP
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="ze-judge-drills-strip ze-row-wrap" data-testid="judge-drills-list">
          {drills.map((drill) => {
            const isActive = activeDrillId === drill.id;
            return (
              <button
                key={drill.id}
                type="button"
                className="ze-btn ze-btn-sm ze-judge-drill-btn"
                data-variant={isActive ? 'primary' : 'default'}
                data-tone={drill.tone}
                data-testid={`judge-drill-${drill.id}`}
                title={drill.subtitle}
                onClick={() => onRunDrill(drill.id, drill)}
              >
                <span className="ze-kbd">{drill.step}</span>
                <span>{drill.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {mcpOpen && (
        <div
          className="ze-mcp-drawer ze-card"
          data-testid="mcp-quick-connect-popover"
          data-tone="rovo"
          role="region"
          aria-label="ZeroEnergy External Forge MCP Quick-Connect"
        >
          <div className="ze-row-wrap">
            <div className="ze-row-wrap">
              <strong className="ze-card-title">
                🔌 ZeroEnergy Forge MCP Server (Atlassian OAuth 2.1 · 0 External Egress)
              </strong>
              <span className="ze-pill" data-tone="verified">
                {ZEROENERGY_MCP_TOOLS.length} MCP TOOLS
              </span>
              <span className="ze-pill ze-mono" data-testid="mcp-active-site-id">
                siteId: {activeSiteId}
              </span>
            </div>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => setMcpOpen(false)}
            >
              Close
            </button>
          </div>

          <div className="ze-grid-2">
            <div className="ze-col">
              <span className="ze-field-label">Live Forge MCP Endpoint</span>
              <div className="ze-row-wrap">
                <code className="ze-mono ze-mcp-code-inline" data-testid="mcp-endpoint-url">
                  {ZEROENERGY_MCP_ENDPOINT}
                </code>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => void handleCopy('endpoint', ZEROENERGY_MCP_ENDPOINT)}
                >
                  {copiedKey === 'endpoint' ? 'Copied ✓' : 'Copy URL'}
                </button>
              </div>

              <span className="ze-field-label">Claude Code CLI (1-Click Add)</span>
              <div className="ze-row-wrap">
                <code className="ze-mono ze-mcp-code-block" data-testid="mcp-claude-cmd">
                  {CLAUDE_MCP_ADD_CMD}
                </code>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="primary"
                  data-testid="mcp-copy-claude-btn"
                  onClick={() => void handleCopy('claude', CLAUDE_MCP_ADD_CMD)}
                >
                  {copiedKey === 'claude' ? 'Copied ✓' : 'Copy Claude Command'}
                </button>
              </div>

              <span className="ze-field-label">Cursor (.cursor/mcp.json)</span>
              <div className="ze-row-wrap">
                <pre className="ze-mono ze-mcp-pre">{cursorJsonSnippet}</pre>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => void handleCopy('cursor', cursorJsonSnippet)}
                >
                  {copiedKey === 'cursor' ? 'Copied ✓' : 'Copy Cursor JSON'}
                </button>
              </div>

              <div className="ze-row-wrap">
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => void handleCopy('prompt', sampleMcpPrompt)}
                >
                  {copiedKey === 'prompt' ? 'Prompt Copied ✓' : `Copy Test Prompt (${activeSiteId})`}
                </button>
              </div>
            </div>

            <div className="ze-col">
              <span className="ze-field-label">
                All {ZEROENERGY_MCP_TOOLS.length} Deterministic MCP Tools
              </span>
              <div className="ze-col ze-mcp-tool-list" data-testid="mcp-tool-list">
                {ZEROENERGY_MCP_TOOLS.map((tool) => (
                  <div key={tool.key} className="ze-row-wrap ze-mcp-tool-row">
                    <span className="ze-pill ze-mono" data-tone={tool.verb === 'CREATE' ? 'warning' : 'verified'}>
                      {tool.verb}
                    </span>
                    <code className="ze-mono">{tool.key}</code>
                    <span className="ze-help-text">{tool.purpose}</span>
                  </div>
                ))}
              </div>

              <div className="ze-card" data-tone="warning">
                <span className="ze-field-label">One-Time Site Prerequisites</span>
                <p className="ze-help-text">
                  <strong>1. Admin Connected Apps Toggle:</strong> In Atlassian Administration → Apps → Sites → your Jira site → <strong>Connected apps</strong> → select <strong>ZeroEnergy</strong> (<code>{ZEROENERGY_MCP_APP_ID}</code>) and toggle on external <strong>ZeroEnergy MCP</strong> tool exposure.
                </p>
                <p className="ze-help-text">
                  <strong>2. Rovo Consent Priming:</strong> Open Command Studio in Jira or send one prompt to native <strong>ZeroEnergy Safety Officer</strong> in Rovo Chat and accept the Forge <code>asUser()</code> OAuth consent screen first so external MCP OAuth 2.1 calls execute without an unprimed consent challenge.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
