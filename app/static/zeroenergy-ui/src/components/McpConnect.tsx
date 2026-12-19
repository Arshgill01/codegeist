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
  {key:'inspect-audit-forensics',verb:'GET',purpose:'Verify the audit chain and inspect redacted event deltas'},
];

export function McpConnect(){
 return <><h2>MCP Connect</h2><p>Enable ZeroEnergy in Atlassian Administration → Connected apps. Open Studio and accept the Jira consent request first.</p>
 <h3>Forge endpoint</h3><code>{ZEROENERGY_MCP_ENDPOINT}</code><h3>Claude</h3><code>{CLAUDE_MCP_ADD_CMD}</code>
 <h3>Cursor</h3><code>{JSON.stringify({mcpServers:{zeroenergy:{url:ZEROENERGY_MCP_ENDPOINT}}})}</code>
 <details><summary>{ZEROENERGY_MCP_TOOLS.length} available tools</summary>{ZEROENERGY_MCP_TOOLS.map(t=><p key={t.key}>{t.key} · {t.purpose}</p>)}</details></>
}
