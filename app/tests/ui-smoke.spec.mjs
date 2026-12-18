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

  // 3. Verify compiled Vite bundle assets
  const assetsDir = path.join(BUILD_DIR, 'assets');
  const jsAssets = collectFiles(assetsDir, ['.js']);
  const cssAssets = collectFiles(assetsDir, ['.css']);
  assert.ok(jsAssets.length > 0, 'Expected compiled JS bundle in build/assets/');
  assert.ok(cssAssets.length > 0, 'Expected compiled CSS bundle in build/assets/');

  const combinedJs = jsAssets.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const combinedCss = cssAssets.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

  assert.ok(!combinedJs.includes('node:crypto'), 'Node runtime module node:crypto leaked into UI bundle');
  assert.ok(!combinedJs.includes('node:fs'), 'Node runtime module node:fs leaked into UI bundle');

  for (const surface of SURFACES) {
    assert.ok(combinedJs.includes(surface), `Compiled bundle missing surface route "${surface}"`);
  }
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
    const mockMod = await ssrServer.ssrLoadModule('/src/mockData.ts');
    const symbolsMod = await ssrServer.ssrLoadModule('/src/components/scadaSymbols.tsx');
    const canvasMod = await ssrServer.ssrLoadModule('/src/components/SchematicCanvas.tsx');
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

    const ctxHtml = renderToStaticMarkup(
      React.createElement(ctxMod.IssueContextView, {
        bootstrap,
        issueKey: 'DC-102',
      }),
    );
    assert.ok(ctxHtml.includes('SHARED LOCK (3)'), 'Expected SHARED LOCK (3) lozenge on DC-102');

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
    assert.ok(autoHtml.includes('{{zeroenergyGate.gateDecision}}'), 'Missing Automation smart value preview');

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
