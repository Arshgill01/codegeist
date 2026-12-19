#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const UI_DIR = path.join(REPO_ROOT, 'app', 'static', 'zeroenergy-ui');
const BUILD_DIR = path.join(UI_DIR, 'build');
const SRC_DIR = path.join(UI_DIR, 'src');

const SURFACES = [
  'global',
  'project',
  'issuePanel',
  'issueContext',
  'gadgetView',
  'gadgetEdit',
  'cmdBackfeed',
  'cmdSimops',
  'automationConfig',
];

const THEMES = ['dark', 'light'];

const REQUIRED_NODE_KINDS = [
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

function collectFiles(dir, extFilter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, extFilter));
    } else if (!extFilter || extFilter.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4173;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for vite preview at ${url}`);
}

function verifyBuildAndCspHygiene() {
  if (!fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
    execFileSync('npm', ['--prefix', UI_DIR, 'run', 'build'], { stdio: 'inherit' });
  }

  // 1. Verify bundled zero-egress icons exist in build/icons/
  const logoPath = path.join(BUILD_DIR, 'icons', 'zeroenergy-logo.svg');
  const thumbPath = path.join(BUILD_DIR, 'icons', 'gadget-thumb.svg');
  assert.ok(fs.existsSync(logoPath), 'Missing build/icons/zeroenergy-logo.svg');
  assert.ok(fs.existsSync(thumbPath), 'Missing build/icons/gadget-thumb.svg');

  // 2. Verify strict CSP hygiene across all UI source files
  const srcFiles = collectFiles(SRC_DIR, ['.ts', '.tsx', '.css']);
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    assert.ok(!content.includes('target="_blank"'), `Forbidden target="_blank" in ${rel}`);
    assert.ok(!content.includes("target='_blank'"), `Forbidden target='_blank' in ${rel}`);
    assert.ok(!content.includes('style={{'), `Forbidden inline style={{ in ${rel}`);
    assert.ok(!content.includes('<style'), `Forbidden runtime <style> tag in ${rel}`);
    assert.ok(
      !/https?:\/\/(fonts\.googleapis|fonts\.gstatic|unpkg\.com|cdn\.jsdelivr|cdnjs\.cloudflare)/i.test(content),
      `Forbidden external CDN URL in ${rel}`,
    );
  }

  // 3. Verify compiled Vite bundle assets & lazy mockData code-splitting (#9 §3)
  const assetsDir = path.join(BUILD_DIR, 'assets');
  const jsAssets = collectFiles(assetsDir, ['.js']);
  const cssAssets = collectFiles(assetsDir, ['.css']);
  assert.ok(jsAssets.length > 0, 'Expected compiled JS bundle in build/assets/');
  assert.ok(cssAssets.length > 0, 'Expected compiled CSS bundle in build/assets/');

  const indexHtml = fs.readFileSync(path.join(BUILD_DIR, 'index.html'), 'utf8');
  const entryScriptMatch = indexHtml.match(/src="\.\/assets\/([^"]+\.js)"/);
  assert.ok(entryScriptMatch, 'Expected main Vite entry script in build/index.html');
  const entryJsPath = path.join(assetsDir, entryScriptMatch[1]);
  const entryJs = fs.readFileSync(entryJsPath, 'utf8');
  const mockChunkAssets = jsAssets.filter((f) => path.basename(f).startsWith('mockData-'));
  assert.ok(
    mockChunkAssets.length >= 1,
    `Expected mockData.ts to be code-split into its own lazy Vite chunk (found: ${jsAssets.map((f) => path.basename(f)).join(', ')})`,
  );
  assert.ok(
    !entryJs.includes('PAD-J202') && !entryJs.includes('Hall 4 Data Center Ops'),
    'mockData.ts must NOT be statically inlined into the main production Forge entry chunk',
  );

  const combinedJs = jsAssets.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const combinedCss = cssAssets.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

  assert.ok(!combinedJs.includes('node:crypto'), 'Node runtime module node:crypto leaked into UI bundle');
  assert.ok(!combinedJs.includes('node:fs'), 'Node runtime module node:fs leaked into UI bundle');

  for (const surface of SURFACES) {
    assert.ok(combinedJs.includes(surface), `Compiled bundle missing surface route "${surface}"`);
  }
  assert.ok(
    combinedJs.includes('AUTOMATION_ACTION_SUBMIT') &&
      combinedJs.includes('AUTOMATION_ACTION_VALIDATE_RULE_EVENT'),
    'Compiled bundle missing Forge Automation Custom UI host event listeners',
  );
  for (const kind of REQUIRED_NODE_KINDS) {
    assert.ok(combinedJs.includes(kind), `Compiled bundle missing IEEE/ISA NodeKind "${kind}"`);
  }

  assert.ok(
    combinedCss.includes('html[data-color-mode="light"]') || combinedCss.includes('html[data-color-mode=light]'),
    'Compiled CSS missing Light Mode token selector',
  );
  assert.ok(
    combinedCss.includes('html[data-color-mode="dark"]') || combinedCss.includes('html[data-color-mode=dark]'),
    'Compiled CSS missing Dark Mode token selector',
  );
  assert.ok(
    combinedCss.includes('prefers-reduced-motion'),
    'Compiled CSS missing prefers-reduced-motion accessibility rule',
  );
  assert.ok(
    combinedCss.includes('.ze-gantt-bar') &&
      combinedCss.includes('text-overflow:ellipsis') &&
      combinedCss.includes('white-space:nowrap'),
    'Compiled CSS missing .ze-gantt-bar narrow-bar overflow/ellipsis clipping rules',
  );
}

async function verifyComponentsAndWebCryptoViaViteSsr() {
  const { createServer } = await import(
    pathToFileURL(path.join(UI_DIR, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href
  );
  const ReactMod = await import(
    pathToFileURL(path.join(UI_DIR, 'node_modules', 'react', 'index.js')).href
  );
  const ReactDOMServerMod = await import(
    pathToFileURL(path.join(UI_DIR, 'node_modules', 'react-dom', 'server.node.js')).href
  );
  const React = ReactMod.default ?? ReactMod;
  const renderToStaticMarkup =
    ReactDOMServerMod.renderToStaticMarkup ?? ReactDOMServerMod.default?.renderToStaticMarkup;

  const ssrServer = await createServer({
    root: UI_DIR,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });

  try {
    const appMod = await ssrServer.ssrLoadModule('/src/App.tsx');
    const bridgeMod = await ssrServer.ssrLoadModule('/src/bridge.ts');
    const mockMod = await ssrServer.ssrLoadModule('/src/mockData.ts');
    const symbolsMod = await ssrServer.ssrLoadModule('/src/components/scadaSymbols.tsx');
    const canvasMod = await ssrServer.ssrLoadModule('/src/components/SchematicCanvas.tsx');
    const inspectorMod = await ssrServer.ssrLoadModule('/src/components/InspectorDrawer.tsx');
    const topologyMod = await ssrServer.ssrLoadModule('/src/components/TopologyEditor.tsx');
    const simopsMod = await ssrServer.ssrLoadModule('/src/components/SimopsTimeline.tsx');
    const permitsMod = await ssrServer.ssrLoadModule('/src/components/PermitsTab.tsx');
    const ledgerMod = await ssrServer.ssrLoadModule('/src/components/AuditLedgerTab.tsx');
    const onboardMod = await ssrServer.ssrLoadModule('/src/components/OnboardingCard.tsx');
    const studioMod = await ssrServer.ssrLoadModule('/src/surfaces/CommandStudio.tsx');
    const panelMod = await ssrServer.ssrLoadModule('/src/surfaces/IssuePanelView.tsx');
    const ctxMod = await ssrServer.ssrLoadModule('/src/surfaces/IssueContextView.tsx');
    const gadgetMod = await ssrServer.ssrLoadModule('/src/surfaces/GadgetView.tsx');
    const cmdMod = await ssrServer.ssrLoadModule('/src/surfaces/CommandModalView.tsx');
    const autoMod = await ssrServer.ssrLoadModule('/src/surfaces/AutomationConfig.tsx');
    const replayMod = await ssrServer.ssrLoadModule('/src/components/ReplayScrubberBar.tsx');
    const resilienceMod = await ssrServer.ssrLoadModule('/src/components/ResilienceOverlayPanel.tsx');
    const tourMod = await ssrServer.ssrLoadModule('/src/components/GuidedJudgeTour.tsx');
    const runbookMod = await ssrServer.ssrLoadModule('/src/components/RunbookAndCertificateModal.tsx');
    const handoverMod = await ssrServer.ssrLoadModule('/src/components/HandoverAndE3Modal.tsx');

    // 1. Verify bootstrap, Min-Cut, What-If TB-1 backfeed + QB safe alternative
    const bootRes = await mockMod.mockInvoke('getBootstrap', { issueKey: 'DC-102' });
    assert.ok(bootRes.ok && bootRes.data.activeSite, 'Expected Hall 4 bootstrap activeSite');
    const bootstrap = bootRes.data;
    const site = bootstrap.activeSite;
    assert.equal(site.snapshot.topology.nodes.length, 24, 'Hall 4 must contain 24 nodes');

    const minCutRes = await mockMod.mockInvoke('computeMinCut', {
      siteId: 'hall-4',
      equipmentId: 'P-201',
    });
    assert.ok(minCutRes.ok && minCutRes.data.status === 'OPTIMAL', 'Expected OPTIMAL P-201 Min-Cut');
    assert.equal(minCutRes.data.isolators.length, 4, 'Expected 4 P-201 isolators (QA, TB-1, VS, VR)');

    const simRes = await mockMod.mockInvoke('simulateSwitch', {
      siteId: 'hall-4',
      actions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }],
      serviceGoal: { targetNodeId: 'R4', minEnergizedPorts: 1 },
    });
    assert.ok(simRes.ok && simRes.data.decision === 'BLOCKED', 'Closing TB-1 must be BLOCKED');
    assert.equal(simRes.data.safeAlternative?.actions[0]?.deviceId, 'QB', 'Safe alternative must close QB');

    // 2. Render all 20 IEEE/ISA symbols cleanly
    for (const kind of REQUIRED_NODE_KINDS) {
      const symSvg = renderToStaticMarkup(
        React.createElement(symbolsMod.ScadaSymbolPreview, { kind }),
      );
      assert.ok(symSvg.includes('<svg'), `Failed rendering symbol ${kind}`);
    }

    // 3. Render SchematicCanvas with active Min-Cut hull + 3-hop Backfeed medallions + Emerald QB preview
    const canvasHtml = renderToStaticMarkup(
      React.createElement(canvasMod.SchematicCanvas, {
        site,
        selectedNodeId: 'P-201',
        isolationPlan: minCutRes.data,
        simulation: simRes.data,
      }),
    );
    assert.ok(canvasHtml.includes('data-testid="mincut-hull"'), 'Missing Min-Cut hull in SVG');
    assert.ok(canvasHtml.includes('data-testid="hop-medallion-1"'), 'Missing hop medallion ①');
    assert.ok(canvasHtml.includes('data-testid="hop-medallion-2"'), 'Missing hop medallion ②');
    assert.ok(canvasHtml.includes('data-testid="hop-medallion-3"'), 'Missing hop medallion ③');
    assert.ok(canvasHtml.includes('L1') && canvasHtml.includes('B1') && canvasHtml.includes('M1'), 'Missing Min-Cut callouts');

    // 4. Render all 7 Native Jira Surfaces + all 5 Studio tabs
    const noopAsync = async () => {};
    const noop = () => {};

    const studioGlobalHtml = renderToStaticMarkup(
      React.createElement(studioMod.CommandStudio, {
        bootstrap,
        onRefreshBootstrap: noopAsync,
      }),
    );
    assert.ok(studioGlobalHtml.includes('OSHA 29 CFR 1910.147'), 'Missing regulatory boundary microcopy');

    const studioProjectHtml = renderToStaticMarkup(
      React.createElement(studioMod.CommandStudio, {
        bootstrap,
        scopedProjectKey: 'DC',
        onRefreshBootstrap: noopAsync,
      }),
    );
    assert.ok(studioProjectHtml.includes('(DC)'), 'Missing project scope title');

    const panelBoundHtml = renderToStaticMarkup(
      React.createElement(panelMod.IssuePanelView, {
        bootstrap,
        issueKey: 'DC-102',
        onSiteUpdated: noop,
      }),
    );
    assert.ok(panelBoundHtml.includes('Simulate Re-Energize'), 'Missing IssuePanel Simulate Re-Energize CTA');

    const panelUnboundHtml = renderToStaticMarkup(
      React.createElement(panelMod.IssuePanelView, {
        bootstrap: { ...bootstrap, boundPermitForIssue: undefined },
        issueKey: 'DC-199',
        onSiteUpdated: noop,
      }),
    );
    assert.ok(panelUnboundHtml.includes('data-testid="unbound-quick-bind-bar"'), 'Missing 44px unbound quick-bind bar');

    const ctxUnverifiedHtml = renderToStaticMarkup(
      React.createElement(ctxMod.IssueContextView, {
        bootstrap,
        issueKey: 'DC-102',
      }),
    );
    assert.ok(
      ctxUnverifiedHtml.includes('UNVERIFIED'),
      'Expected UNVERIFIED lozenge on locked-but-unbled DC-102 before BV4 bleed (#21 precedence)',
    );

    const ctxSharedHtml = renderToStaticMarkup(
      React.createElement(ctxMod.IssueContextView, {
        bootstrap: {
          ...bootstrap,
          boundPermitForIssue: {
            siteId: 'hall-4',
            permitId: 'PRM-101',
            evaluation: site.permitEvaluations['PRM-101'],
          },
        },
        issueKey: 'DC-101',
      }),
    );
    assert.ok(
      ctxSharedHtml.includes('SHARED LOCK (3)'),
      'Expected SHARED LOCK (3) lozenge on verified multi-holder DC-101',
    );

    const gadgetViewHtml = renderToStaticMarkup(
      React.createElement(gadgetMod.GadgetView, {
        bootstrap,
        editMode: false,
        onRefresh: noopAsync,
      }),
    );
    assert.ok(gadgetViewHtml.includes('ZeroEnergy Turnaround Readiness'), 'Missing Gadget View title');

    const gadgetEditHtml = renderToStaticMarkup(
      React.createElement(gadgetMod.GadgetView, {
        bootstrap,
        editMode: true,
        onRefresh: noopAsync,
      }),
    );
    assert.ok(gadgetEditHtml.includes('data-testid="gadget-edit-form"'), 'Missing Gadget Edit form');

    const cmdBackfeedHtml = renderToStaticMarkup(
      React.createElement(cmdMod.CommandModalView, {
        bootstrap,
        initialTab: 'backfeed',
        onSiteUpdated: noop,
      }),
    );
    assert.ok(cmdBackfeedHtml.includes('Backfeed Simulator'), 'Missing Command Backfeed modal');

    const cmdSimopsHtml = renderToStaticMarkup(
      React.createElement(cmdMod.CommandModalView, {
        bootstrap,
        initialTab: 'simops',
        onSiteUpdated: noop,
      }),
    );
    assert.ok(cmdSimopsHtml.includes('SHA-256 Audit Verifier'), 'Missing Command SIMOPS/Audit modal');

    const autoHtml = renderToStaticMarkup(
      React.createElement(autoMod.AutomationConfig, {
        bootstrap,
        moduleKey: 'evaluate-permit-gate',
      }),
    );
    assert.ok(
      autoHtml.includes('{{getZeroenergyPermitGate.gateDecision}}'),
      'Missing Forge smart value preview {{getZeroenergyPermitGate.gateDecision}}',
    );

    // Render Studio secondary tabs & OnboardingCard
    assert.ok(renderToStaticMarkup(React.createElement(topologyMod.TopologyEditor, { site, onSiteUpdated: noop })).includes('Netlist'));
    assert.ok(renderToStaticMarkup(React.createElement(simopsMod.SimopsTimeline, { site, onSiteUpdated: noop })).includes('08:00'));
    assert.ok(renderToStaticMarkup(React.createElement(permitsMod.PermitsTab, { site, onSiteUpdated: noop })).includes('zeroEnergySharingLock'));
    assert.ok(renderToStaticMarkup(React.createElement(ledgerMod.AuditLedgerTab, { siteId: 'hall-4', headEventHash: site.headEventHash, eventCount: site.eventCount })).includes('SHA-256'));
    assert.ok(renderToStaticMarkup(React.createElement(onboardMod.OnboardingCard, { compatibleProjects: bootstrap.compatibleProjects, filteredProjectNotes: [], onSiteReady: noop })).includes('Process Unit 200'));

    // 5. Verify non-zero meter rejection ("12.4" -> METER_LIVE_DETECTED) + bleed + exact "0.0" verification + Web Crypto chain check
    const liveMeterReject = await mockMod.mockInvoke('recordMeterEvidence', {
      siteId: 'hall-4',
      permitId: 'PRM-102',
      meterId: 'ME',
      reading: '12.4',
      instrumentId: 'FLUKE-87V-01',
      expectedStamp: site.snapshot.stamp,
      commandId: 'cmd-test-live',
    });
    assert.equal(liveMeterReject.ok, false, 'Non-zero meter reading 12.4 must be rejected');
    assert.ok(liveMeterReject.message.includes('METER_LIVE_DETECTED'), 'Expected METER_LIVE_DETECTED rejection');

    await mockMod.mockInvoke('toggleBleedValve', {
      siteId: 'hall-4',
      deviceId: 'BV4',
      desiredPosition: 'OPEN',
      expectedStamp: 'stamp',
      commandId: 'cmd-test-bleed',
    });
    const zeroMe = await mockMod.mockInvoke('recordMeterEvidence', {
      siteId: 'hall-4',
      permitId: 'PRM-102',
      meterId: 'ME',
      reading: '0.0',
      instrumentId: 'FLUKE-87V-01',
      expectedStamp: 'stamp',
      commandId: 'cmd-test-me0',
    });
    assert.equal(zeroMe.ok, true, 'Exact 0.0 V on ME should succeed');
    const zeroMg = await mockMod.mockInvoke('recordMeterEvidence', {
      siteId: 'hall-4',
      permitId: 'PRM-102',
      meterId: 'MG',
      reading: '0.0',
      instrumentId: 'ASHCROFT-PSI-01',
      expectedStamp: 'stamp',
      commandId: 'cmd-test-mg0',
    });
    assert.equal(zeroMg.ok, true, 'Exact 0.0 PSI on MG after BV4 bleed should succeed');
    assert.equal(
      zeroMg.data.permitEvaluations['PRM-102'].zeroEnergyVerified,
      true,
      'DC-102 / P-201 must become ZERO_ENERGY_VERIFIED after BV4 bleed + ME/MG 0.0!',
    );

    const ledgerRes = await mockMod.mockInvoke('getAuditLedger', { siteId: 'hall-4' });
    assert.ok(ledgerRes.ok && ledgerRes.data.events.length >= 9);
    const verified = await ledgerMod.verifyAuditChainWithWebCrypto(ledgerRes.data.events);
    assert.equal(verified.result.valid, true, 'Untampered SHA-256 chain must verify valid via Web Crypto');

    // Tamper test: mutate 1 character in block #2 summary and verify Web Crypto catches it
    const tamperedEvents = structuredClone(ledgerRes.data.events);
    tamperedEvents[1].body.summary += ' [forged]';
    const tamperedCheck = await ledgerMod.verifyAuditChainWithWebCrypto(tamperedEvents);
    assert.equal(tamperedCheck.result.valid, false, 'Web Crypto verifier must detect tampered block');

    // 6. Wave 2 Hardening Checks:
    // 6a. Strict AuditLedgerTab checks: no silent re-sort, incomplete/truncated detection, empty detection, backend failure propagation
    const reorderedEvents = structuredClone(ledgerRes.data.events);
    const swapTmp = reorderedEvents[1];
    reorderedEvents[1] = reorderedEvents[2];
    reorderedEvents[2] = swapTmp;
    const reorderedCheck = await ledgerMod.verifyAuditChainWithWebCrypto(reorderedEvents);
    assert.equal(
      reorderedCheck.result.valid,
      false,
      'Strict verifier must reject out-of-order events without re-sorting',
    );

    const truncatedEvents = structuredClone(ledgerRes.data.events.slice(0, -1));
    const truncatedCheck = await ledgerMod.verifyAuditChainWithWebCrypto(truncatedEvents, {
      expectedHeadHash: ledgerRes.data.verification.headEventHash,
      expectedEventCount: ledgerRes.data.events.length,
      backendVerification: ledgerRes.data.verification,
    });
    assert.equal(
      truncatedCheck.result.valid,
      false,
      'Strict verifier must detect truncated/incomplete event chains against headEventHash',
    );

    const emptyCheck = await ledgerMod.verifyAuditChainWithWebCrypto([]);
    assert.equal(emptyCheck.result.valid, false, 'Empty event array must never verify as valid');

    const backendFailedCheck = await ledgerMod.verifyAuditChainWithWebCrypto(ledgerRes.data.events, {
      backendVerification: {
        ...ledgerRes.data.verification,
        valid: false,
        failures: [{ sequence: 2, reason: 'Backend storage sequence gap' }],
      },
    });
    assert.equal(
      backendFailedCheck.result.valid,
      false,
      'Client verifier must fail when backend verification reports invalid',
    );

    // 6b. P0-4 UNKNOWN simulation & INFEASIBLE safeAlternative must NEVER render as green/safe
    const unknownSim = {
      decision: 'UNKNOWN',
      requestedActions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }],
      newlyEnergized: [],
      newlyDeenergized: [],
      newlyAddedSourcePorts: [],
      newlyExposedPermits: [],
      allBlockingPermits: [],
      residualsRecharged: [],
      conflictingLockIds: [],
      safeAlternative: {
        status: 'INFEASIBLE',
        actions: [],
        energizedPathNodeIds: [],
        energizedEdgeIds: [],
        summary: 'No verified safe sequence while topology is unverified.',
      },
      snapshotRevision: site.snapshot.revision,
    };
    const inspectorUnknownHtml = renderToStaticMarkup(
      React.createElement(inspectorMod.InspectorDrawer, {
        site,
        currentUser: bootstrap.currentUser,
        selectedNodeId: 'P-201',
        onSelectNode: noop,
        isolationPlan: null,
        onIsolationPlanChange: noop,
        simulation: unknownSim,
        onSimulationChange: noop,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      inspectorUnknownHtml.includes('UNKNOWN / UNVERIFIED — Cannot Confirm Safe'),
      'Expected Amber UNKNOWN warning in InspectorDrawer',
    );
    assert.ok(
      !inspectorUnknownHtml.includes('NO MODELED CONFLICT') &&
        !inspectorUnknownHtml.includes('Clear to re-energize'),
      'UNKNOWN simulation must never display safe/no-conflict copy',
    );
    assert.ok(
      inspectorUnknownHtml.includes('No Safe Alternative Restoration Sequence Found') &&
        !inspectorUnknownHtml.includes('data-testid="safe-alternative-card"'),
      'INFEASIBLE safeAlternative must render warning banner, never emerald verified card',
    );

    // 6c. P0-2 InspectorDrawer strict permit & meter scoping
    const inspectorBaHtml = renderToStaticMarkup(
      React.createElement(inspectorMod.InspectorDrawer, {
        site,
        currentUser: bootstrap.currentUser,
        selectedNodeId: 'BA',
        onSelectNode: noop,
        isolationPlan: null,
        onIsolationPlanChange: noop,
        simulation: null,
        onSimulationChange: noop,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(inspectorBaHtml.includes('MA (V)'), 'Expected MA meter for DC-101 (BA)');
    assert.ok(
      !inspectorBaHtml.includes('ME (V)') && !inspectorBaHtml.includes('MG (PSI)'),
      'Must filter out P-201 meters ME/MG when inspecting BA (DC-101)',
    );

    const inspectorUbHtml = renderToStaticMarkup(
      React.createElement(inspectorMod.InspectorDrawer, {
        site,
        currentUser: bootstrap.currentUser,
        selectedNodeId: 'UB',
        onSelectNode: noop,
        isolationPlan: null,
        onIsolationPlanChange: noop,
        simulation: null,
        onSimulationChange: noop,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      inspectorUbHtml.includes('data-testid="no-meter-permit-note"'),
      'Unpermitted node UB must not fall back to DC-102/DC-101 meter form',
    );

    // 6d. P0-13 3-hop witness selection & P1-8 mini-schematic clip-free fit across Hall 4 and Process 200
    assert.equal(
      simRes.data.allBlockingPermits[0].witnesses[0].physicalHops,
      2,
      'First blocking permit PRM-101 has 2-hop witness to BA',
    );
    const chosenForTb1 = canvasMod.selectPrimarySimulationWitness(simRes.data, 'TB-1');
    assert.deepEqual(
      chosenForTb1?.nodeIds,
      ['UPS-B', 'TB-1', 'BA', 'P-201'],
      'Selecting TB-1 must showcase longest 3-hop witness to P-201 instead of stopping at 2-hop BA',
    );
    const chosenForBa = canvasMod.selectPrimarySimulationWitness(simRes.data, 'BA');
    assert.deepEqual(
      chosenForBa?.nodeIds,
      ['UPS-B', 'TB-1', 'BA'],
      'Selecting BA must prefer witness targeting selectedNodeId BA',
    );

    const proc200Res = await mockMod.mockInvoke('getSiteState', { siteId: 'process-200' });
    assert.ok(proc200Res.ok, 'Expected Process 200 site state');
    const proc200Site = proc200Res.data;

    // IssuePanelView on Process 200 must derive D1 (never hardcoded TB-1)
    const procPanelHtml = renderToStaticMarkup(
      React.createElement(panelMod.IssuePanelView, {
        bootstrap: {
          ...bootstrap,
          activeSite: proc200Site,
          boundPermitForIssue: {
            siteId: 'process-200',
            permitId: 'PRM-201',
            evaluation: proc200Site.permitEvaluations['PRM-201'],
          },
        },
        issueKey: 'PU-201',
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      procPanelHtml.includes('Simulate Re-Energize (D1)') && !procPanelHtml.includes('TB-1'),
      'Process 200 IssuePanelView must derive isolator D1, never hardcoded TB-1',
    );

    // Verify mini-schematic fit math never clips ±48px equipment glyphs in 185px height
    for (const [label, nodes] of [
      ['Hall 4', site.snapshot.topology.nodes],
      ['Process 200', proc200Site.snapshot.topology.nodes],
    ]) {
      for (const viewW of [540, 320]) {
        const viewH = 185;
        const fit = canvasMod.computeSchematicFitTransform(nodes, [], {
          viewW,
          viewH,
          isMini: true,
        });
        assert.ok(fit.zoom >= 0.15, `${label} mini zoom must be >= 0.15`);
        for (const n of nodes) {
          const left = (n.layout.x - 48) * fit.zoom + fit.pan.x;
          const right = (n.layout.x + 48) * fit.zoom + fit.pan.x;
          const top = (n.layout.y - 48) * fit.zoom + fit.pan.y;
          const bottom = (n.layout.y + 48) * fit.zoom + fit.pan.y;
          assert.ok(
            left >= 0 && right <= viewW && top >= 0 && bottom <= viewH,
            `${label} glyph ${n.id} clipped in ${viewW}x${viewH} mini viewport: [${left.toFixed(1)}, ${top.toFixed(1)}]..[${right.toFixed(1)}, ${bottom.toFixed(1)}]`,
          );
        }
      }
    }

    // 6e. P0-10 AutomationConfig immediate standalone render, declared-only payloads, and invalidInputs
    const immediateAutoAppHtml = renderToStaticMarkup(
      React.createElement(appMod.App, {
        surfaceContext: {
          surface: 'automationConfig',
          inForgeIframe: true,
          moduleKey: 'simulate-switch-action',
          rawContext: {
            moduleKey: 'simulate-switch-action',
            extension: {
              type: 'automation:actionProvider',
              data: {
                inputs: {
                  deviceId: 'TB-1',
                  desiredPosition: 'CLOSED',
                },
              },
              errors: {
                invalidInputs: {
                  deviceId: ['Device ID is locked by rule validator'],
                },
              },
            },
          },
        },
      }),
    );
    assert.ok(
      immediateAutoAppHtml.includes('data-testid="automation-config-form"') &&
        !immediateAutoAppHtml.includes('ze-skeleton-block'),
      'AutomationConfig surface must render immediately without blocking on getBootstrap',
    );
    assert.ok(
      immediateAutoAppHtml.includes('data-testid="field-error-deviceId"') &&
        immediateAutoAppHtml.includes('Device ID is locked by rule validator'),
      'AutomationConfig must render inline invalidInputs errors from host context',
    );

    const sampleFields = {
      siteId: 'hall-4',
      issueKey: '{{issue.key}}',
      requestedTransition: '',
      equipmentId: 'P-201',
      deviceId: 'TB-1',
      desiredPosition: 'CLOSED',
      restoreTargetNodeId: '',
    };
    assert.deepEqual(
      autoMod.buildDeclaredInputsPayload('evaluate-permit-gate', sampleFields),
      { issueKey: '{{issue.key}}' },
      'evaluate-permit-gate must emit only declared keys and omit empty optional requestedTransition',
    );
    assert.deepEqual(
      autoMod.buildDeclaredInputsPayload('compute-safe-isolation', sampleFields),
      { equipmentId: 'P-201', siteId: 'hall-4' },
      'compute-safe-isolation must emit only equipmentId and optional siteId',
    );
    assert.deepEqual(
      autoMod.buildDeclaredInputsPayload('simulate-switch-action', sampleFields),
      { deviceId: 'TB-1', desiredPosition: 'CLOSED', siteId: 'hall-4' },
      'simulate-switch-action must emit only declared keys and omit empty restoreTargetNodeId',
    );
    assert.deepEqual(
      autoMod.buildDeclaredInputsPayload('optimize-simops-schedule', { ...sampleFields, siteId: '' }),
      {},
      'optimize-simops-schedule must emit empty object when optional siteId is blank',
    );

    // 6f. P1-7 PermitsTab jiraIssueId lookup & UNAVAILABLE badge + P0-7 non-example cleanup guard + P1-10 unique custom site IDs + P1-6 Gadget accuracy
    const restrictedSite = structuredClone(site);
    restrictedSite.liveJiraIssues = {
      '10101': {
        issueId: '10101',
        issueKey: 'DC-101',
        summary: 'Accessible by jiraIssueId only',
        statusName: 'In Progress',
        statusCategoryKey: 'indeterminate',
        accessible: true,
      },
      '10102': {
        issueId: '10102',
        issueKey: 'DC-102',
        summary: '',
        statusName: '',
        statusCategoryKey: '',
        accessible: false,
        errorCode: 'FORBIDDEN',
      },
    };
    const permitsRestrictedHtml = renderToStaticMarkup(
      React.createElement(permitsMod.PermitsTab, {
        site: restrictedSite,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      permitsRestrictedHtml.includes('Jira: In Progress') &&
        permitsRestrictedHtml.includes('UNAVAILABLE (FORBIDDEN)') &&
        permitsRestrictedHtml.includes('UNAVAILABLE (403/404)') &&
        !permitsRestrictedHtml.includes('Jira: Synced'),
      'PermitsTab must look up by jiraIssueId and render UNAVAILABLE on 403/404 or missing live status',
    );

    const customId1 = onboardMod.makeCustomFacilitySiteId('DC');
    const customId2 = onboardMod.makeCustomFacilitySiteId('DC');
    assert.notEqual(customId1, customId2, 'Sequential custom facility site IDs must never collide');
    assert.match(customId1, /^custom-dc-[a-z0-9]+$/, 'Custom site ID must match custom-<proj>-<base36>');

    const customCreateRes = await mockMod.mockInvoke('updateTopology', {
      siteId: customId1,
      projectKey: 'DC',
      markVerified: false,
      commandId: 'cmd-custom-1',
    });
    assert.ok(customCreateRes.ok && customCreateRes.data.snapshot.isExample === false);
    const customStudioHtml = renderToStaticMarkup(
      React.createElement(studioMod.CommandStudio, {
        bootstrap: { ...bootstrap, activeSite: customCreateRes.data },
        onRefreshBootstrap: noopAsync,
      }),
    );
    assert.ok(
      customStudioHtml.includes('Cleanup is only enabled for practice example facilities') &&
        !customStudioHtml.includes('data-testid="cleanup-example-site-btn"'),
      'Non-example custom facilities must disable/hide example cleanup',
    );

    const procGadgetHtml = renderToStaticMarkup(
      React.createElement(gadgetMod.GadgetView, {
        bootstrap: { ...bootstrap, activeSite: proc200Site },
        editMode: false,
        configuredSiteId: 'process-200',
        onRefresh: noopAsync,
      }),
    );
    assert.ok(
      procGadgetHtml.includes('RES-AH @ 210.0 PSI') &&
        !procGadgetHtml.includes('185.0 PSI') &&
        procGadgetHtml.includes('Ledger Head Recorded (#') &&
        !procGadgetHtml.includes('ALL PERMITS VERIFIED'),
      'GadgetView must dynamically render Process 200 210.0 PSI residual and honest Ledger Head Recorded status',
    );

    // Expose bridgeMod verification for Forge Automation event round-trip + IssueContext priority matrix
    const submittedPayloads = [];
    const unsubCapture = bridgeMod.onMockForgeSubmit((p) => submittedPayloads.push(p));
    const unsubAutoEvt = await bridgeMod.subscribeForgeEvent('AUTOMATION_ACTION_SUBMIT', () => {
      void bridgeMod.submitForgeView(
        autoMod.buildDeclaredInputsPayload('evaluate-permit-gate', sampleFields),
        { silentStandaloneAlert: true },
      );
    });
    bridgeMod.emitMockForgeEvent('AUTOMATION_ACTION_SUBMIT');
    unsubAutoEvt();
    unsubCapture();
    assert.deepEqual(
      submittedPayloads,
      [{ issueKey: '{{issue.key}}' }],
      'AUTOMATION_ACTION_SUBMIT must forward declared-only payload to view.submit',
    );

    // Verify IssueContextView 1-to-1 status lozenge priority matrix (#21 + #25 canonical 5-tier precedence)
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['PRM-101']).label,
      'SHARED LOCK (3)',
    );
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['PRM-102']).label,
      'UNVERIFIED',
    );
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['PRM-104']).label,
      'ISOLATING',
    );
    const draftBackfeedSite = structuredClone(site);
    draftBackfeedSite.permitEvaluations['PRM-104'].backfeedCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(
        draftBackfeedSite,
        draftBackfeedSite.snapshot.permits['PRM-104'],
      ).label,
      'ISOLATING',
      'DRAFT permits must NOT show BACKFEED HAZARD when backfeedCount > 0 (#25 guard)',
    );
    const backfeedSite = structuredClone(site);
    backfeedSite.permitEvaluations['PRM-101'].backfeedCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(backfeedSite, backfeedSite.snapshot.permits['PRM-101']).label,
      'BACKFEED HAZARD',
    );
    const singleHolderVerifiedSite = structuredClone(site);
    singleHolderVerifiedSite.deviceLocks['QA'].lockCount = 1;
    singleHolderVerifiedSite.deviceLocks['QA'].activePermitIds = ['PRM-101'];
    singleHolderVerifiedSite.deviceLocks['TB-1'].lockCount = 1;
    singleHolderVerifiedSite.deviceLocks['TB-1'].activePermitIds = ['PRM-101'];
    singleHolderVerifiedSite.permitEvaluations['PRM-101'].lockCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(
        singleHolderVerifiedSite,
        singleHolderVerifiedSite.snapshot.permits['PRM-101'],
      ).label,
      'ZERO ENERGY ✓',
    );

    // 7. Wave 2 Moonshots SSR & Functional Verification (All 5 Moonshots + Substation 500 + Gap Kills)
    // 7a. Studio toolbar moonshot controls + GuidedJudgeTour + ProjectPage Onboarding (#8 item 16) + Drift Banner
    assert.ok(
      studioGlobalHtml.includes('data-testid="n1-stress-test-btn"') &&
        studioGlobalHtml.includes('data-testid="replay-timeline-toggle-btn"') &&
        studioGlobalHtml.includes('data-testid="guided-judge-tour"') &&
        studioGlobalHtml.includes('data-testid="header-arrange-toggle-btn"'),
      'CommandStudio must render N-1 Stress Test, Replay Timeline, Arrange Layout, and GuidedJudgeTour',
    );

    const emptyScopedProjectHtml = renderToStaticMarkup(
      React.createElement(studioMod.CommandStudio, {
        bootstrap,
        scopedProjectKey: 'EMPTY',
        onRefreshBootstrap: noopAsync,
      }),
    );
    assert.ok(
      emptyScopedProjectHtml.includes('Process Unit 200') &&
        emptyScopedProjectHtml.includes('Substation 500') &&
        !emptyScopedProjectHtml.includes('data-testid="n1-stress-test-btn"'),
      'jira:projectPage with 0 facilities in scopedProjectKey must show OnboardingCard instead of falling back to another project (#8 item 16)',
    );

    const driftSite = structuredClone(site);
    driftSite.activeDriftAlerts = [
      {
        eventSequence: 9,
        eventHash: 'a'.repeat(64),
        issueKey: 'DC-102',
        permitId: 'PRM-102',
        equipmentId: 'P-201',
        jiraStatusName: 'In Progress',
        effectiveState: 'ISOLATION_LOCKED',
        summary: 'Jira status moved to In Progress while DC-102 is NOT zero-energy verified!',
        detectedAt: '2026-12-18T09:10:00.000Z',
      },
    ];
    const driftStudioHtml = renderToStaticMarkup(
      React.createElement(studioMod.CommandStudio, {
        bootstrap: { ...bootstrap, activeSite: driftSite },
        onRefreshBootstrap: noopAsync,
      }),
    );
    assert.ok(
      driftStudioHtml.includes('data-testid="jira-drift-alert-banner"') &&
        driftStudioHtml.includes('JIRA WORKFLOW DRIFT') &&
        driftStudioHtml.includes('DC-102 ↗'),
      'CommandStudio must surface activeDriftAlerts as urgent crimson drift alarm banner with clickable issue keys',
    );

    // 7b. Substation 500 (microgrid-500) preset + 4-hop step-up backfeed + PLC-ESTOP exclusion + clip-free mini fit
    const mgRes = await mockMod.mockInvoke('getSiteState', { siteId: 'microgrid-500' });
    assert.ok(mgRes.ok, 'Expected microgrid-500 site state');
    const mgSite = mgRes.data;
    assert.equal(mgSite.snapshot.topology.nodes.length, 22, 'Substation 500 must have 22 nodes');
    assert.equal(mgSite.snapshot.topology.edges.length, 21, 'Substation 500 must have 21 edges');

    const mgMinCut = await mockMod.mockInvoke('computeMinCut', {
      siteId: 'microgrid-500',
      equipmentId: 'PV-INV',
    });
    assert.ok(mgMinCut.ok && mgMinCut.data.status === 'OPTIMAL');
    assert.ok(
      !mgMinCut.data.isolators.some((i) => i.deviceId === 'PLC-ESTOP'),
      'Substation 500 Min-Cut must exclude non-isolating control trap PLC-ESTOP',
    );
    const mgSim = await mockMod.mockInvoke('simulateSwitch', {
      siteId: 'microgrid-500',
      actions: [{ deviceId: 'CB-BESS', desiredPosition: 'CLOSED' }],
      serviceGoal: { targetNodeId: 'CRIT-LOAD', minEnergizedPorts: 1 },
    });
    assert.ok(mgSim.ok && mgSim.data.decision === 'BLOCKED');
    assert.equal(
      mgSim.data.allBlockingPermits[0].witnesses[0].physicalHops,
      4,
      'Closing CB-BESS must produce 4-hop step-up backfeed witness',
    );

    const mgCanvasHtml = renderToStaticMarkup(
      React.createElement(canvasMod.SchematicCanvas, {
        site: mgSite,
        selectedNodeId: 'PV-INV',
        isolationPlan: mgMinCut.data,
        simulation: mgSim.data,
      }),
    );
    assert.ok(
      mgCanvasHtml.includes('CTRL ONLY') &&
        mgCanvasHtml.includes('data-testid="hop-medallion-4"'),
      'Substation 500 canvas must render PLC-ESTOP CTRL ONLY badge and 4-hop medallion ④',
    );

    // 7c. ReplayScrubberBar, ResilienceOverlayPanel, GuidedJudgeTour, RunbookAndCertificateModal, HandoverAndE3Modal SSR
    const replayFrameRes = await mockMod.mockInvoke('getReplayFrame', {
      siteId: 'hall-4',
      sequence: 1,
    });
    assert.ok(replayFrameRes.ok && replayFrameRes.data.manifestVerified === true);
    const replayHtml = renderToStaticMarkup(
      React.createElement(replayMod.ReplayScrubberBar, {
        frame: replayFrameRes.data,
        currentSequence: 1,
        totalEvents: site.eventCount,
        onSelectSequence: noop,
        onExitReplay: noop,
      }),
    );
    assert.ok(
      replayHtml.includes('data-testid="replay-scrubber-bar"') &&
        replayHtml.includes('TIME-TRAVEL REPLAY'),
      'ReplayScrubberBar SSR failed',
    );

    const n1Res = await mockMod.mockInvoke('analyzeN1Resilience', { siteId: 'hall-4' });
    assert.ok(n1Res.ok && n1Res.data.criticalSpofDeviceIds.includes('TB-1'));
    const resilienceHtml = renderToStaticMarkup(
      React.createElement(resilienceMod.ResilienceOverlayPanel, {
        report: n1Res.data,
        siteName: site.snapshot.topology.name,
        selectedDeviceId: 'TB-1',
        onSelectImpact: noop,
        onAskRovo: noop,
        onClose: noop,
      }),
    );
    assert.ok(
      resilienceHtml.includes('data-testid="resilience-overlay-panel"') &&
        resilienceHtml.includes('Ask Rovo about N-1 Risks'),
      'ResilienceOverlayPanel SSR failed',
    );

    const tourHtml = renderToStaticMarkup(
      React.createElement(tourMod.GuidedJudgeTour, {
        site: mgSite,
        onRunDrill: noop,
      }),
    );
    assert.ok(
      tourHtml.includes('4-Hop Step-Up Backfeed') &&
        tourHtml.includes('800.0V DC Discharge Drill') &&
        tourHtml.includes('Connect Claude / Cursor MCP'),
      'GuidedJudgeTour must adapt drills dynamically to Substation 500',
    );

    const runbookRes = await mockMod.mockInvoke('generateSwitchingRunbook', {
      siteId: 'hall-4',
      targetNodeId: 'P-201',
      mode: 'BOTH',
      permitId: 'PRM-102',
    });
    assert.ok(runbookRes.ok && runbookRes.data.steps.length >= 6);
    const runbookHtml = renderToStaticMarkup(
      React.createElement(runbookMod.RunbookAndCertificateModal, {
        site,
        targetNodeId: 'P-201',
        permit: site.snapshot.permits['PRM-102'],
        initialTab: 'certificate',
        onClose: noop,
      }),
    );
    assert.ok(
      runbookHtml.includes('data-testid="runbook-certificate-modal"') &&
        runbookHtml.includes('DANGER — DO NOT OPERATE'),
      'RunbookAndCertificateModal SSR failed',
    );
    const certHtml = runbookMod.buildPrintableCertificateHtml({
      site,
      targetNodeId: 'P-201',
      permit: site.snapshot.permits['PRM-102'],
      runbook: runbookRes.data,
    });
    assert.ok(
      certHtml.includes('OSHA 29 CFR 1910.147') && !certHtml.includes('https://'),
      'Printable certificate HTML must be zero-egress self-contained',
    );

    const handoverHtml = renderToStaticMarkup(
      React.createElement(handoverMod.HandoverAndE3Modal, {
        site,
        permit: site.snapshot.permits['PRM-101'],
        currentUser: bootstrap.currentUser,
        initialTab: 'e3',
        onSiteUpdated: noop,
        onClose: noop,
      }),
    );
    assert.ok(
      handoverHtml.includes('data-testid="handover-e3-modal"') &&
        handoverHtml.includes('data-testid="e3-work-active-block"'),
      'HandoverAndE3Modal must hard-block E3 removal on WORK_ACTIVE permits',
    );

    // 7d. Verify saveNodeLayout preserves topologyHash and operateUnlockedDevice guards locks
    const prevHash = mgSite.snapshot.topologyHash;
    const savedLayoutRes = await mockMod.mockInvoke('saveNodeLayout', {
      siteId: 'microgrid-500',
      nodeLayouts: { 'XFMR-1': { x: 480, y: 160 } },
      expectedStamp: mgSite.snapshot.stamp,
      commandId: 'cmd-smoke-layout',
    });
    assert.ok(savedLayoutRes.ok);
    assert.equal(
      savedLayoutRes.data.snapshot.topologyHash,
      prevHash,
      'saveNodeLayout must preserve logical topologyHash',
    );

    const headStatusRes = await mockMod.mockInvoke('getSiteHeadStatus', { siteId: 'microgrid-500' });
    assert.ok(headStatusRes.ok && headStatusRes.data.stamp === savedLayoutRes.data.snapshot.stamp);

    // 8. Wave 3 Live QA Polish Regression Assertions (All 6 Findings)
    // 8a. Fix 1: ReplayScrubberBar never shows newly requested sequence over stale loaded frame while loading
    const replayLoadingHtml = renderToStaticMarkup(
      React.createElement(replayMod.ReplayScrubberBar, {
        frame: replayFrameRes.data,
        currentSequence: 5,
        totalEvents: 10,
        loading: true,
        onSelectSequence: noop,
        onExitReplay: noop,
      }),
    );
    assert.ok(
      replayLoadingHtml.includes('Block #1 / 10') &&
        !replayLoadingHtml.includes('Block #5 / 10') &&
        replayLoadingHtml.includes('Loading #5…'),
      'ReplayScrubberBar must display loaded frame sequence #1 with Loading #5… indicator while fetching #5',
    );

    // 8b. Fix 3: SimopsTimeline renders compact time-range inside .ze-gantt-bar with issueKey in title tooltip
    const simopsHtml = renderToStaticMarkup(
      React.createElement(simopsMod.SimopsTimeline, { site, onSiteUpdated: noop }),
    );
    assert.ok(
      simopsHtml.includes('class="ze-gantt-bar ze-gantt-bar-label" title="DC-104: 09:30–10:30">09:30–10:30</div>'),
      'SimopsTimeline bar must render compact time window inside clipped .ze-gantt-bar with full issueKey tooltip',
    );

    // 8c. Fix 4: Process Unit 200 Guided Bypass Backfeed Drill sends [{VI: CLOSED}, {V0: OPEN}] and proves H -> V0 -> BY -> P1
    const procDrills = tourMod.buildPresetDrills(proc200Site);
    const procBackfeedDrill = procDrills.find((d) => d.id === 'backfeed');
    assert.ok(procBackfeedDrill, 'Expected backfeed drill on Process Unit 200');
    assert.equal(procBackfeedDrill.targetDeviceId, 'V0');
    assert.deepEqual(procBackfeedDrill.simulationActions, [
      { deviceId: 'VI', desiredPosition: 'CLOSED' },
      { deviceId: 'V0', desiredPosition: 'OPEN' },
    ]);
    const procBypassSim = await mockMod.mockInvoke('simulateSwitch', {
      siteId: 'process-200',
      actions: procBackfeedDrill.simulationActions,
    });
    assert.ok(procBypassSim.ok && procBypassSim.data.decision === 'BLOCKED');
    assert.deepEqual(
      procBypassSim.data.allBlockingPermits[0]?.witnesses[0]?.nodeIds,
      ['H', 'V0', 'BY', 'P1'],
      'Process Unit 200 Bypass Backfeed Drill must prove H -> V0 -> BY -> P1 through FAILED_OPEN BY',
    );

    // 8d. Fix 5: InspectorDrawer shows explicit BACKFEED HAZARD heading + STEP-UP badge only when crossing TRANSFORMER
    const inspectorBackfeedHtml = renderToStaticMarkup(
      React.createElement(inspectorMod.InspectorDrawer, {
        site,
        currentUser: bootstrap.currentUser,
        selectedNodeId: 'TB-1',
        onSelectNode: noop,
        isolationPlan: null,
        onIsolationPlanChange: noop,
        simulation: simRes.data,
        onSimulationChange: noop,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      inspectorBackfeedHtml.includes('⚡ BACKFEED HAZARD · REFUSED / BLOCKED') &&
        !inspectorBackfeedHtml.includes('data-testid="backfeed-step-up-badge"'),
      'Hall 4 TB-1 backfeed must show explicit BACKFEED HAZARD heading without STEP-UP badge',
    );

    const inspectorStepUpHtml = renderToStaticMarkup(
      React.createElement(inspectorMod.InspectorDrawer, {
        site: mgSite,
        currentUser: bootstrap.currentUser,
        selectedNodeId: 'CB-BESS',
        onSelectNode: noop,
        isolationPlan: null,
        onIsolationPlanChange: noop,
        simulation: mgSim.data,
        onSimulationChange: noop,
        onSiteUpdated: noop,
      }),
    );
    assert.ok(
      inspectorStepUpHtml.includes('⚡ BACKFEED HAZARD · REFUSED / BLOCKED') &&
        inspectorStepUpHtml.includes('data-testid="backfeed-step-up-badge"') &&
        inspectorStepUpHtml.includes('>STEP-UP<'),
      'Substation 500 XFMR-1 backfeed must show explicit BACKFEED HAZARD heading and STEP-UP badge',
    );

    // 8e. Fix 6: OnboardingCard tucks skipped projects into collapsed <details> with clean non-URL text on happy path
    const raw404Note =
      'SCRUM (Legacy Board): skipped — metadata check failed (Jira API GET /rest/api/3/issue/createmeta/SCRUM/issuetypes failed (404 Not Found)).';
    const onboardHappyHtml = renderToStaticMarkup(
      React.createElement(onboardMod.OnboardingCard, {
        compatibleProjects: bootstrap.compatibleProjects,
        filteredProjectNotes: [raw404Note],
        onSiteReady: noop,
      }),
    );
    assert.ok(
      onboardHappyHtml.includes('data-testid="skipped-projects-details"') &&
        !onboardHappyHtml.includes('data-testid="skipped-projects-details" open') &&
        onboardHappyHtml.includes('1 unavailable project(s) skipped') &&
        !onboardHappyHtml.includes('/rest/api/3/issue/createmeta') &&
        !onboardHappyHtml.includes('404 Not Found'),
      'Onboarding happy path must hide raw createmeta 404 URL inside collapsed details with clean reason text',
    );

    const onboardEmptyHtml = renderToStaticMarkup(
      React.createElement(onboardMod.OnboardingCard, {
        compatibleProjects: [],
        filteredProjectNotes: [raw404Note],
        onSiteReady: noop,
      }),
    );
    assert.ok(
      onboardEmptyHtml.includes('data-testid="empty-projects-filter-note"') &&
        !onboardEmptyHtml.includes('data-testid="skipped-projects-details"'),
      'Onboarding with 0 compatible projects must keep full skipped-project warning visible inline',
    );
  } finally {
    await ssrServer.close();
  }
}

async function tryLoadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    try {
      return await import('playwright-core');
    } catch {
      return null;
    }
  }
}

async function runSmoke() {
  verifyBuildAndCspHygiene();
  await verifyComponentsAndWebCryptoViaViteSsr();

  const port = await getFreePort();
  const viteBin = path.join(UI_DIR, 'node_modules', '.bin', 'vite');
  const previewProc = spawn(
    viteBin,
    ['preview', '--outDir', 'build', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: UI_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await waitForServer(baseUrl);

    for (const iconPath of ['/icons/zeroenergy-logo.svg', '/icons/gadget-thumb.svg']) {
      const iconRes = await fetch(`${baseUrl}${iconPath}`);
      assert.equal(iconRes.status, 200, `Expected 200 for ${iconPath}`);
      const svgText = await iconRes.text();
      assert.ok(svgText.includes('<svg'), `Invalid SVG payload for ${iconPath}`);
    }

    for (const theme of THEMES) {
      for (const surface of SURFACES) {
        const res = await fetch(`${baseUrl}/?surface=${surface}&theme=${theme}`);
        assert.equal(res.status, 200, `Expected HTTP 200 for surface=${surface} theme=${theme}`);
        const html = await res.text();
        assert.ok(html.includes('<div id="root"></div>'), `Missing #root container on ${surface}`);
      }
    }

    const pw = await tryLoadPlaywright();
    if (!pw?.chromium) {
      console.log(
        `[ui-smoke] Passed static CSP/bundle hygiene + Vite SSR render across all 7 Jira surfaces, 20 IEEE/ISA symbols & Web Crypto SHA-256 tamper check + live vite preview HTTP smoke (${SURFACES.length} routes × ${THEMES.length} themes).`,
      );
      return;
    }

    const browser = await pw.chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();

      const errors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
      });
      page.on('pageerror', (err) => {
        errors.push(`pageerror: ${err.message}`);
      });

      for (const theme of THEMES) {
        for (const surface of SURFACES) {
          await page.goto(`${baseUrl}/?surface=${surface}&theme=${theme}`, {
            waitUntil: 'networkidle',
          });
          const colorMode = await page.getAttribute('html', 'data-color-mode');
          assert.equal(colorMode, theme, `Expected data-color-mode="${theme}" on ${surface}`);
          const rootChildren = await page.locator('#root > *').count();
          assert.ok(rootChildren > 0, `Empty render on surface=${surface} theme=${theme}`);
        }
      }

      await page.goto(`${baseUrl}/?surface=global&theme=dark`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: /Simulate Closing TB-1/i }).click();
      await page.locator('[data-testid="hop-medallion-1"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hop-medallion-2"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="hop-medallion-3"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="safe-alternative-card"]').waitFor({ state: 'visible' });

      await page.getByRole('button', { name: /SHA-256 Audit Ledger/i }).click();
      await page.getByRole('button', { name: /Verify SHA-256 Chain Integrity/i }).click();
      const bannerText = await page.locator('[data-testid="ledger-verification-banner"]').textContent();
      assert.ok(
        bannerText?.includes('WEB CRYPTO SHA-256 CHAIN VERIFIED'),
        `Expected verified ledger banner, got: ${bannerText}`,
      );

      // Verify AutomationConfig immediate render + Forge smart-value preview without redundant Save button
      await page.goto(`${baseUrl}/?surface=automationConfig&actionKey=simulate-switch-action&theme=dark`, {
        waitUntil: 'networkidle',
      });
      await page.locator('[data-testid="automation-config-form"]').waitFor({ state: 'visible' });
      const autoText = await page.locator('[data-testid="automation-config-form"]').textContent();
      assert.ok(
        autoText?.includes('{{getZeroenergySimulation.decision}}'),
        `Expected Forge smart value {{getZeroenergySimulation.decision}} on AutomationConfig, got: ${autoText}`,
      );

      assert.deepEqual(errors, [], `Browser console/page errors detected:\n${errors.join('\n')}`);
      console.log(
        `[ui-smoke] Passed headless Playwright + Vite SSR verification across all ${SURFACES.length} routes × ${THEMES.length} themes with 0 console errors!`,
      );
    } finally {
      await browser.close();
    }
  } finally {
    previewProc.kill('SIGTERM');
  }
}

runSmoke().catch((err) => {
  console.error('[ui-smoke] FAILED:', err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
