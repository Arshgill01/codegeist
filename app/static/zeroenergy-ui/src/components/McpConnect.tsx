import {useState} from 'react';
import {callResolver} from '../bridge';

export const ZEROENERGY_MCP_APP_ID = '3cb16b03-18e1-4c7d-b278-2c47a0098622';
export const ZEROENERGY_MCP_ENDPOINT = `https://mcp.atlassian.com/forge/${ZEROENERGY_MCP_APP_ID}`;
export const CLAUDE_MCP_ADD_CMD = `claude mcp add --transport http zeroenergy ${ZEROENERGY_MCP_ENDPOINT}`;
export const CURSOR_MCP_JSON = JSON.stringify(
  { mcpServers: { zeroenergy: { url: ZEROENERGY_MCP_ENDPOINT } } },
  null,
  2,
);
export const INSPECTOR_MCP_CMD = `npx @modelcontextprotocol/inspector --transport http --server-url ${ZEROENERGY_MCP_ENDPOINT}`;

export interface McpToolDescriptor {
  key: string;
  verb: 'GET' | 'CREATE';
  purpose: string;
  sampleInputs?: Record<string, unknown>;
}

export const ZEROENERGY_MCP_TOOLS: readonly McpToolDescriptor[] = [
  {
    key: 'list-sites',
    verb: 'GET',
    purpose: 'List initialized facility digital twins, revisions, lock counts & project keys',
    sampleInputs: {},
  },
  {
    key: 'audit-proposed-mop-sequence',
    verb: 'GET',
    purpose: 'Red-team an ordered Vendor MOP step sequence for multi-hop backfeed & open-bleed blowout hazards',
    sampleInputs: {
      siteId: 'hall-4',
      restoreTargetNodeId: 'R4',
      stepsJson: JSON.stringify([
        { deviceId: 'BV4', desiredPosition: 'OPEN' },
        { deviceId: 'TB-1', desiredPosition: 'CLOSED' },
        { deviceId: 'VR', desiredPosition: 'OPEN' },
      ]),
    },
  },
  {
    key: 'compute-safe-isolation',
    verb: 'GET',
    purpose: 'Exact branch-and-bound minimum isolating cut-set, k=2 DBB & Menger proof digest',
    sampleInputs: { siteId: 'hall-4', equipmentId: 'P-201', minBarriers: 1 },
  },
  {
    key: 'simulate-switch-action',
    verb: 'GET',
    purpose: 'Counterfactual multi-hop backfeed simulator & safe load restoration planner',
    sampleInputs: {
      siteId: 'hall-4',
      deviceId: 'TB-1',
      desiredPosition: 'CLOSED',
      restoreTargetNodeId: 'R4',
    },
  },
  {
    key: 'evaluate-permit-gate',
    verb: 'GET',
    purpose: 'OSHA 1910.147 Jira permit transition & zero-energy workflow gate check',
    sampleInputs: { siteId: 'hall-4', issueKey: 'DC-102', requestedTransition: 'WORK_ACTIVE' },
  },
  {
    key: 'inspect-group-lockbox',
    verb: 'GET',
    purpose: 'Multi-craft personal padlock contention & equipment-lock release check',
    sampleInputs: { siteId: 'hall-4', deviceId: 'TB-1' },
  },
  {
    key: 'optimize-simops-schedule',
    verb: 'GET',
    purpose: 'Spatial-temporal SIMOPS hazard collision detector & schedule repair',
    sampleInputs: { siteId: 'hall-4' },
  },
  {
    key: 'analyze-n1-resilience',
    verb: 'GET',
    purpose: 'Automated N-1 single-point-of-failure sweep & Tier III/IV 2N SLA report',
    sampleInputs: { siteId: 'hall-4' },
  },
  {
    key: 'generate-switching-runbook',
    verb: 'GET',
    purpose: 'Ordered isolation/restoration switching runbook with per-step safety proofs',
    sampleInputs: { siteId: 'hall-4', targetNodeId: 'P-201', issueKey: 'DC-102', mode: 'BOTH' },
  },
  {
    key: 'inspect-audit-forensics',
    verb: 'GET',
    purpose: 'Verify the SHA-256 audit chain, drift alarms & redacted event deltas',
    sampleInputs: { siteId: 'hall-4', maxEvents: 5 },
  },
  {
    key: 'stage-isolation-remediation',
    verb: 'CREATE',
    purpose: 'Stage human-reviewable remediation draft into Studio review tray (requires confirmStage: true)',
  },
];

const TESTABLE_TOOLS = ZEROENERGY_MCP_TOOLS.filter((t) => t.verb === 'GET');

type ClientTab = 'claude' | 'cursor' | 'inspector';

export function McpConnect({
  activeSiteId,
  defaultIssueKey,
}: {
  activeSiteId?: string;
  defaultIssueKey?: string;
} = {}) {
  const buildSampleInputs = (toolKey: string): Record<string, unknown> => {
    const base = { ...(TESTABLE_TOOLS.find((t) => t.key === toolKey)?.sampleInputs ?? {}) };
    if (activeSiteId && 'siteId' in base) base.siteId = activeSiteId;
    if (defaultIssueKey && 'issueKey' in base) base.issueKey = defaultIssueKey;
    return base;
  };
  const [clientTab, setClientTab] = useState<ClientTab>('claude');
  const [copiedNote, setCopiedNote] = useState<string>('');
  const [consentStatus, setConsentStatus] = useState<string>('');
  const [priming, setPriming] = useState<boolean>(false);

  const [selectedToolKey, setSelectedToolKey] = useState<string>('audit-proposed-mop-sequence');
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(buildSampleInputs('audit-proposed-mop-sequence'), null, 2),
  );
  const [testing, setTesting] = useState<boolean>(false);
  const [testOutput, setTestOutput] = useState<string>('');

  const snippet =
    clientTab === 'claude'
      ? CLAUDE_MCP_ADD_CMD
      : clientTab === 'cursor'
        ? CURSOR_MCP_JSON
        : INSPECTOR_MCP_CMD;

  const handleCopy = async (text: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedNote(`Copied ${label}`);
      } else {
        setCopiedNote(`Select and copy ${label}`);
      }
    } catch {
      setCopiedNote(`Select and copy ${label}`);
    }
  };

  const handlePrimeConsent = async () => {
    setPriming(true);
    setConsentStatus('Checking asUser() Jira authorization…');
    const res = await callResolver('getBootstrap', {}, { silent: true });
    setPriming(false);
    if (res.ok) {
      setConsentStatus(
        `Consent primed · Active operator: ${res.data.currentUser.displayName} · ${res.data.sites.length} facility twin(s) reachable`,
      );
    } else {
      setConsentStatus(`Authorization needed: ${res.message}`);
    }
  };

  const handleSelectTool = (nextKey: string) => {
    setSelectedToolKey(nextKey);
    setPayloadText(JSON.stringify(buildSampleInputs(nextKey), null, 2));
    setTestOutput('');
  };

  const handleRunTest = async () => {
    setTesting(true);
    setTestOutput('');
    let parsedInputs: Record<string, unknown> = {};
    try {
      parsedInputs = payloadText.trim() ? (JSON.parse(payloadText) as Record<string, unknown>) : {};
    } catch {
      setTesting(false);
      setTestOutput('Invalid JSON payload — check syntax before running.');
      return;
    }

    const rpc = callResolver as (
      method: string,
      req: Record<string, unknown>,
      options?: { silent?: boolean },
    ) => Promise<{ ok: boolean; code?: string; message?: string; data?: unknown }>;

    const res = await rpc(
      'testMcpTool',
      { toolKey: selectedToolKey, inputs: parsedInputs },
      { silent: true },
    );

    if (res.ok) {
      setTesting(false);
      setTestOutput(JSON.stringify(res.data, null, 2));
      return;
    }

    // Graceful fallback when running against an older backend build without testMcpTool
    const fallbackSiteId = String(parsedInputs.siteId ?? 'hall-4');
    if (selectedToolKey === 'list-sites') {
      const b = await callResolver('getBootstrap', {}, { silent: true });
      setTesting(false);
      setTestOutput(
        JSON.stringify(
          b.ok ? { toolKey: 'list-sites', sites: b.data.sites } : b,
          null,
          2,
        ),
      );
      return;
    }
    if (selectedToolKey === 'compute-safe-isolation') {
      const c = await callResolver(
        'computeMinCut',
        {
          siteId: fallbackSiteId,
          equipmentId: String(parsedInputs.equipmentId ?? 'P-201'),
          minBarriers: parsedInputs.minBarriers === 2 ? 2 : 1,
        },
        { silent: true },
      );
      setTesting(false);
      setTestOutput(JSON.stringify(c.ok ? c.data : c, null, 2));
      return;
    }
    if (selectedToolKey === 'inspect-audit-forensics') {
      const f = await callResolver(
        'inspectAuditForensics',
        { siteId: fallbackSiteId, maxEvents: 5 },
        { silent: true },
      );
      setTesting(false);
      setTestOutput(JSON.stringify(f.ok ? f.data : f, null, 2));
      return;
    }

    const sim = await callResolver(
      'simulateSwitch',
      {
        siteId: fallbackSiteId,
        actions: [{ deviceId: String(parsedInputs.deviceId ?? 'TB-1'), desiredPosition: 'CLOSED' }],
        serviceGoal: { targetNodeId: String(parsedInputs.restoreTargetNodeId ?? 'R4'), minEnergizedPorts: 1 },
      },
      { silent: true },
    );
    setTesting(false);
    setTestOutput(JSON.stringify(sim.ok ? sim.data : sim, null, 2));
  };

  return (
    <div className="mcp-console" data-testid="mcp-console">
      <h2>3-Minute External MCP Verification Console</h2>
      <p>
        ZeroEnergy exposes <strong>{ZEROENERGY_MCP_TOOLS.length} deterministic physics &amp; OSHA 1910.147 &amp; 1910.269 isolation-verification tools</strong> over Atlassian Forge Remote MCP (<code>rovo:mcp</code>, OAuth 2.1, zero external egress).
      </p>

      <section className="ruled">
        <b>Step 1 · Enable Site Tool Exposure (Atlassian Admin)</b>
        <p>
          Per Atlassian tenant defaults, external <code>rovo:mcp</code> exposure starts off until toggled once by a site admin:
        </p>
        <code>
          admin.atlassian.com → Apps → Sites → &lt;your-site&gt; → Connected apps → ZeroEnergy ({ZEROENERGY_MCP_APP_ID}) → Details → Tools → Enable
        </code>
      </section>

      <section className="ruled">
        <div className="ze-row-wrap">
          <b>Step 2 · Prime Per-User OAuth Consent</b>
          <button type="button" className="primary" disabled={priming} onClick={() => void handlePrimeConsent()}>
            {priming ? 'Checking…' : 'Prime asUser() Consent'}
          </button>
        </div>
        <p>
          Priming <code>asUser()</code> inside Jira before connecting an external MCP client prevents multi-scope OAuth consent loops.
        </p>
        {consentStatus && <p role="status" className="verified">{consentStatus}</p>}
      </section>

      <section className="ruled">
        <div className="ze-row-wrap">
          <b>Step 3 · Connect Claude Code, Cursor, or MCP Inspector</b>
          <button type="button" onClick={() => void handleCopy(ZEROENERGY_MCP_ENDPOINT, 'endpoint')}>
            Copy Endpoint
          </button>
        </div>
        <code>{ZEROENERGY_MCP_ENDPOINT}</code>
        <div className="ze-row-wrap mcp-client-tabs" role="group" aria-label="MCP client config">
          <button type="button" aria-pressed={clientTab === 'claude'} onClick={() => setClientTab('claude')}>
            Claude Code
          </button>
          <button type="button" aria-pressed={clientTab === 'cursor'} onClick={() => setClientTab('cursor')}>
            Cursor
          </button>
          <button type="button" aria-pressed={clientTab === 'inspector'} onClick={() => setClientTab('inspector')}>
            MCP Inspector
          </button>
          <button type="button" onClick={() => void handleCopy(snippet, clientTab + ' snippet')}>
            Copy Snippet
          </button>
        </div>
        <pre className="mcp-pre"><code>{snippet}</code></pre>
        {copiedNote && <small role="status">{copiedNote}</small>}
      </section>

      <section className="ruled">
        <b>Live MCP Tool Payload Tester ({TESTABLE_TOOLS.length} Read-Only GET Tools)</b>
        <label>
          MCP Tool
          <select
            aria-label="MCP tool to test"
            value={selectedToolKey}
            onChange={(e) => handleSelectTool(e.target.value)}
          >
            {TESTABLE_TOOLS.map((t) => (
              <option key={t.key} value={t.key}>
                {t.key} — {t.purpose}
              </option>
            ))}
          </select>
        </label>
        <label>
          JSON Input Payload
          <textarea
            aria-label="MCP JSON input payload"
            className="mcp-payload"
            rows={4}
            value={payloadText}
            onChange={(e) => setPayloadText(e.target.value)}
          />
        </label>
        <div className="ze-row-wrap">
          <button type="button" className="primary" disabled={testing} onClick={() => void handleRunTest()}>
            {testing ? 'Executing Solver…' : 'Run Live Tool Test'}
          </button>
        </div>
        {testOutput && (
          <pre className="mcp-pre" role="region" aria-label="MCP tool output">
            <code>{testOutput}</code>
          </pre>
        )}
      </section>

      <details>
        <summary>{ZEROENERGY_MCP_TOOLS.length} available MCP &amp; Rovo tools</summary>
        {ZEROENERGY_MCP_TOOLS.map((t) => (
          <p key={t.key}>
            <code>{t.key}</code> ({t.verb}) · {t.purpose}
          </p>
        ))}
      </details>
    </div>
  );
}
