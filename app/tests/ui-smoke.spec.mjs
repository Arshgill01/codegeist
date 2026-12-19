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
    assert.doesNotMatch(content, /\bstyle\s*=|\.style\.|\bcssText\b|[🧪🛡⏱💾⚡✦✥🔌📋🔁🔒🔄]/u, rel);
    // Namespace and the copy-only MCP setup string are not resource requests.
    assert.doesNotMatch(content.replaceAll('http://www.w3.org/2000/svg','').replaceAll('https://mcp.atlassian.com/forge/',''),/https?:\/\//,rel);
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
    combinedCss.includes('html[data-ze-theme="light"]') || combinedCss.includes('html[data-ze-theme=light]'),
    'Compiled CSS missing Light Mode token selector',
  );
  assert.ok(
    combinedCss.includes('html[data-ze-theme="dark"]') || combinedCss.includes('html[data-ze-theme=dark]'),
    'Compiled CSS missing Dark Mode token selector',
  );
  assert.ok(
    combinedCss.includes('prefers-reduced-motion'),
    'Compiled CSS missing prefers-reduced-motion accessibility rule',
  );
  assert.ok(
    combinedCss.includes('.gantt') &&
      combinedCss.includes('text-overflow:ellipsis') &&
      combinedCss.includes('white-space:nowrap'),
    'Compiled CSS missing .gantt narrow-bar overflow/ellipsis clipping rules',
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
    const load=name=>ssrServer.ssrLoadModule('/src/'+name);
    const mockMod=await load('mockData.ts');
    const ledgerMod=await load('components/AuditLedgerTab.tsx');
    const bridgeMod=await load('bridge.ts');
    const autoMod=await load('surfaces/AutomationConfig.tsx');
    const ctxMod=await load('surfaces/IssueContextView.tsx');
    const {proof,meterChecks}=await load('components/evidence.ts');
    const {feasible}=await load('components/SimopsTimeline.tsx');
    const {drawingLayout}=await load('components/layout.ts');
    const {routeDrawing}=await load('components/routing.ts');
    const {ScadaSymbolPreview}=await load('components/scadaSymbols.tsx');
    const {SimulationVerdictCard,witnessFor}=await load('components/SimulationVerdictCard.tsx');
    const {mockInvoke:invoke}=mockMod;
    const siteId='hall-4';
    const bootstrap=(await invoke('getBootstrap',{issueKey:'DC-102'})).data;
    const site=bootstrap.activeSite;
    for(const kind of REQUIRED_NODE_KINDS)assert.match(renderToStaticMarkup(React.createElement(ScadaSymbolPreview,{kind})),/<(path|circle|rect)/);
    for(const [id,n] of [['hall-4',24],['process-200',20],['microgrid-500',22]]){
      const {data:view}=await invoke('getSiteState',{siteId:id});
      const drawing=drawingLayout(view.snapshot.topology);
      assert.equal(drawing.nodes.length,n);
      assert.deepEqual(routeDrawing(drawing).missing,[]);
      assert.equal(feasible(view,view.simopsPlan,view.snapshot.stamp),true);
      for(const invalid of [{status:'UNKNOWN'},{status:'INFEASIBLE'},{after:[]},{after:[view.simopsPlan.after[0],...view.simopsPlan.after.slice(0,-1)]}])
       assert.equal(feasible(view,{...view.simopsPlan,...invalid},view.snapshot.stamp),false);
      assert.equal(feasible(view,view.simopsPlan,'stale'),false);
    }
    const permitId='DC-102';
    const cert=site.permitEvaluations[permitId].certificate;
    assert.equal(proof(site,cert)?.k,4);
    const tampered=structuredClone(cert);
    tampered.paths[0].portKeys[0]='invalid';
    assert.equal(proof(site,tampered),undefined);
    const doubled=await invoke('computeMinCut',{siteId,equipmentId:'P-201',minBarriers:2});
    assert.equal(doubled.data.minBarriers,2);
    const processCut=await invoke('computeMinCut',{siteId:'process-200',equipmentId:'P1'});
    assert.deepEqual(processCut.data.observedVsProofDivergence.witnessPath,['H','VO','CV','P1']);
    assert.equal((await invoke('analyzeN1Resilience',{siteId})).data.criticalSpofDeviceIds.includes('TB-1'),true);
    const sim=(await invoke('simulateSwitch',{siteId,actions:[{deviceId:'TB-1',desiredPosition:'CLOSED'}],serviceGoal:{targetNodeId:'R4',minEnergizedPorts:1}})).data;
    assert.equal(sim.decision,'BLOCKED');
    assert.equal(sim.allBlockingPermits.length,3);
    assert.deepEqual(witnessFor(sim,'P-201').nodeIds,['UPS-B','TB-1','BA','P-201']);
    assert.equal(sim.safeAlternative.actions[0].deviceId,'QB');
    const renderVerdict=result=>renderToStaticMarkup(React.createElement(SimulationVerdictCard,{site,result,queue:sim.requestedActions,setQueue:()=>{}}));
    const already=renderVerdict({...sim,safeAlternative:{status:'OPTIMAL',actions:[]}});
    assert.match(already,/Service already available/);
    assert.doesNotMatch(already,/No feasible|Compare QB/);
    assert.match(renderVerdict({...sim,decision:'UNKNOWN',safeAlternative:{status:'INFEASIBLE'}}),/Unknown · evidence incomplete/);
    const hidden=structuredClone(sim);
    hidden.allBlockingPermits=[{...hidden.allBlockingPermits[0],issueKey:'PRIVATE-1',redacted:true}];
    assert.doesNotMatch(renderVerdict(hidden),/PRIVATE-1/);
    bridgeMod.setStudioReadOnly(true);
    for(const method of ['operateUnlockedDevice','dismissOrApplyDraft','optimizeSimops','cleanupExampleSite','affixPersonalLock'])
      assert.equal((await bridgeMod.callResolver(method,{siteId,commit:true})).code,'GUARD_BLOCKED');
    bridgeMod.setStudioReadOnly(false);
    const sampleFields={siteId:'',issueKey:'{{issue.key}}',requestedTransition:'',equipmentId:'P-201',deviceId:'TB-1',desiredPosition:'CLOSED',restoreTargetNodeId:''};
    assert.deepEqual(autoMod.buildDeclaredInputsPayload('compute-safe-isolation',{...sampleFields,minBarriers:'2'}),{equipmentId:'P-201',minBarriers:2});
    assert.deepEqual(autoMod.buildDeclaredInputsPayload('inspect-audit-forensics',{...sampleFields,maxEvents:'10'}),{issueKey:'{{issue.key}}',maxEvents:10});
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
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['DC-101']).label,
      'SHARED LOCK (3)',
    );
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['DC-102']).label,
      'UNVERIFIED',
    );
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(site, site.snapshot.permits['DC-104']).label,
      'ISOLATING',
    );
    const draftBackfeedSite = structuredClone(site);
    draftBackfeedSite.permitEvaluations['DC-104'].backfeedCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(
        draftBackfeedSite,
        draftBackfeedSite.snapshot.permits['DC-104'],
      ).label,
      'ISOLATING',
      'DRAFT permits must NOT show BACKFEED HAZARD when backfeedCount > 0 (#25 guard)',
    );
    const backfeedSite = structuredClone(site);
    backfeedSite.permitEvaluations['DC-101'].backfeedCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(backfeedSite, backfeedSite.snapshot.permits['DC-101']).label,
      'BACKFEED HAZARD',
    );
    const singleHolderVerifiedSite = structuredClone(site);
    singleHolderVerifiedSite.deviceLocks['QA'].lockCount = 1;
    singleHolderVerifiedSite.deviceLocks['QA'].activePermitIds = ['DC-101'];
    singleHolderVerifiedSite.deviceLocks['TB-1'].lockCount = 1;
    singleHolderVerifiedSite.deviceLocks['TB-1'].activePermitIds = ['DC-101'];
    singleHolderVerifiedSite.permitEvaluations['DC-101'].lockCount = 1;
    assert.equal(
      ctxMod.resolveFrontendIssueContextLozenge(
        singleHolderVerifiedSite,
        singleHolderVerifiedSite.snapshot.permits['DC-101'],
      ).label,
      'ZERO ENERGY ✓',
    );

    const validSite=structuredClone(site);
    const verifiedPermit=validSite.snapshot.permits['DC-101'];
    const meter=meterChecks(validSite,verifiedPermit)[0];
    assert.equal(meter.valid,true);
    validSite.snapshot.meters[meter.id].push({...meter.latest,reading:'1.0'});
    assert.equal(meterChecks(validSite,verifiedPermit)[0].valid,false);
    const command={siteId,expectedStamp:site.snapshot.stamp,commandId:'layout'};
    const saved=await invoke('saveNodeLayout',{...command,nodeLayouts:{R4:{x:1150,y:350}}});
    assert.equal(saved.data.snapshot.topologyHash,site.snapshot.topologyHash);
    assert.equal(drawingLayout(saved.data.snapshot.topology).nodes.find(n=>n.id==='R4').layout.x,1150);
    assert.equal((await invoke('releaseEquipmentLock',{...command,deviceId:'TB-1'})).code,'STALE_SNAPSHOT');
    const vent=await invoke('toggleBleedValve',{siteId,deviceId:'BV4',desiredPosition:'OPEN',expectedStamp:saved.data.snapshot.stamp,commandId:'vent'});
    assert.ok(vent.ok&&vent.data.residualDecay[0].remainingSeconds>0);
    const record={siteId,permitId,meterId:'MG',instrumentId:'QA',expectedStamp:vent.data.snapshot.stamp};
    assert.equal((await invoke('recordMeterEvidence',{...record,commandId:'early',reading:'0.0'})).code,'EVIDENCE_IMPLAUSIBLE');
    record.expectedStamp=(await invoke('getSiteHeadStatus',{siteId})).data.stamp;
    assert.equal((await invoke('recordMeterEvidence',{...record,commandId:'live',reading:'12.4'})).details.eventType,'METER_LIVE_DETECTED');
    assert.equal((await invoke('getReplayFrame',{siteId,sequence:1})).data.snapshot.observations.BV4.position,'CLOSED');
    assert.equal((await invoke('inspectAuditForensics',{siteId,maxEvents:1})).data.eventDeltas.length,1);
    assert.equal((await invoke('reconcilePendingOutbox',{siteId})).data.stillFailingCount,0);
    const ledgerRes = await mockMod.mockInvoke('getAuditLedger', { siteId: 'hall-4' });
    assert.ok(ledgerRes.ok && ledgerRes.data.events.length >= 4);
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

    const restricted=structuredClone(ledgerRes.data.events);
    restricted[0].redacted=true;
    assert.deepEqual((await ledgerMod.verifyAuditChainWithWebCrypto(restricted)).redactedSequences,[1]);
    console.log('[ui-smoke] Domain fixtures, 66 centers, 20 symbols, proof tamper, time gates, guards and redaction passed.');
  } finally { await ssrServer.close(); }
}

async function tryLoadPlaywright() {
  if(process.env.PLAYWRIGHT_MODULE)return import(process.env.PLAYWRIGHT_MODULE);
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

    const pw=await tryLoadPlaywright();
    if(!pw?.chromium){
      console.log('[ui-smoke] HTTP only for 9 routes × 2 themes. Browser checks skipped. Set PLAYWRIGHT_MODULE to an installed Playwright entry.');
      return;
    }
    const browser=await pw.chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL});
    try{
     const page=await browser.newPage({viewport:{width:1440,height:900}});
     page.setDefaultTimeout(5000);
     const errors=[];
     page.on('pageerror',err=>errors.push(err.message));
     page.on('console',msg=>{if(['error','warning'].includes(msg.type()))errors.push(msg.text())});
     page.on('request',req=>{if(/^https?:/.test(req.url())&&!req.url().startsWith(baseUrl+'/'))errors.push(req.url())});
     const goto=async(surface,theme='light',extra='')=>{
       await page.goto(baseUrl+'/?surface='+surface+'&theme='+theme+extra);
       await page.locator({global:'.ze-studio',project:'.ze-studio',issuePanel:'.energy-strip',issueContext:'.context',gadgetView:'.gadget table',gadgetEdit:'[data-testid=gadget-edit-form]',cmdBackfeed:'.simulation',cmdSimops:'.gantt',automationConfig:'[data-testid=automation-config-form]'}[surface]).waitFor();
     };
     const click=name=>page.getByRole('button',{name,exact:true}).click();
     const lens=name=>page.getByRole('radio',{name,exact:true}).click();
     const capture=async id=>{if(process.env.ZE_CAPTURE_DIR)await page.screenshot({path:path.join(process.env.ZE_CAPTURE_DIR,id+'.png')})};
     for(const theme of THEMES){
      for(const surface of SURFACES){
       await goto(surface,theme);
       assert.equal(await page.getAttribute('html','data-ze-theme'),theme);
       assert.equal(await page.locator('.ze-surface').count(),1);
       assert.equal(await page.locator('[style],style').count(),0);
       assert.doesNotMatch(await page.locator('body').innerText(),/[🧪🛡⏱💾⚡✦✥🔌📋🔁🔒🔄]/u);
       if(surface==='global'){
        await page.getByText(/SHA-256 Verified in browser/).waitFor();
        assert.equal(await page.locator('[data-collision]').count(),0);
        assert.equal(await page.locator('[data-node]').count(),24);
        assert.equal(await page.locator('.ze-canvas-stage').evaluate(el=>getComputedStyle(el).backgroundColor),theme==='dark'?'rgb(18, 25, 31)':'rgb(243, 245, 243)');
        await capture(theme);
        await lens('What-if');
        await page.getByRole('heading',{name:'BLOCKED'}).waitFor();
        assert.equal(await page.locator('.witness .arrow').count(),3);
        await capture('witness-'+theme);
        await click('Compare QB route');
        assert.equal(await page.locator('.comparison .arrow').count(),4);
        assert.match(await page.locator('[data-node=R4]').textContent(),/0N/);
        await lens('Live');
        await page.locator('.permit-row').filter({hasText:'DC-102'}).click();
        assert.equal(await page.locator('.step-head').count(),7);
        await page.locator('.step-head').first().click();
        await page.getByText(/4 independent paths/).waitFor();
        assert.equal(await page.locator('.proof-lane').count(),4);
        await capture('proof-'+theme);
        await click('Runbook & danger tag');
        await page.locator('.danger-tag').waitFor();
        await page.getByText('DO NOT OPERATE',{exact:true}).waitFor();
        await capture('print-'+theme);
        await page.keyboard.press('Escape');
        await lens('Barriers');
        await page.locator('.ze-evidence .list-row').first().click();
        await lens('Topology');
        await page.getByText('Arrange layout',{exact:true}).waitFor();
        await lens('Permits');
        await click('Bind existing Jira ticket');
        await page.locator('[aria-label="Bind Existing Jira Ticket to Equipment Node"]').waitFor();
       }
      }
     }
     await goto('global','auto');
     await page.emulateMedia({colorScheme:'dark'});
     await page.locator('html[data-ze-theme=dark]').waitFor();
     await page.evaluate(()=>document.documentElement.setAttribute('data-color-mode','light'));
     await page.locator('html[data-ze-theme=light]').waitFor();
     for(const [width,height] of [[1680,1000],[1440,900],[1280,800],[1200,720],[1024,720],[760,720],[759,720],[390,720]]){
       await page.setViewportSize({width,height});
       await page.waitForFunction(()=>{const el=document.querySelector(".ze-schematic-svg");return Math.abs(el.viewBox.baseVal.width-el.clientWidth)<1});
       await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
       const box=await page.locator('.ze-canvas-stage').boundingBox();
       assert.equal(box.y,48);
       assert.ok(Math.abs(box.width-(width<760?width:width-Math.max(290,Math.min(350,width*.24))))<1);
       assert.equal((await page.locator('.time').boundingBox()).height,56);
       assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
       if(width<=760)await capture('width-'+width);
     }
     await page.setViewportSize({width:1280,height:800});
     await page.locator('[aria-label="Ledger block"]').click();
     await page.getByText(/Facility seeded/).waitFor();
     assert.equal(await page.getByRole('radio',{name:'Live'}).isDisabled(),true);
     await click('NOW');
     await page.locator('.permit-row').first().waitFor();
     await page.locator('.axis button').filter({hasText:'SIMOPS'}).click();
     await page.locator('.ze-evidence button').filter({hasText:'SPATIAL'}).first().click();
     assert.equal(await page.locator('[data-collision]').count(),2);
     await click('Preview repair');
     await page.getByText(/Finish 12:00/).waitFor();
     await capture('schedule');
     await click('NOW');
     await click('More');
     await click('Scenarios / Seed');
     await page.locator('.onboard').waitFor();
     await capture('onboard');
     await page.getByText('Process Unit 200',{exact:true}).first().click();
     assert.equal(await page.locator('[data-node]').count(),20);
     await page.getByText('Substation 500',{exact:true}).first().click();
     assert.equal(await page.locator('[data-node]').count(),22);
     for(const id of ['process-200','microgrid-500']){
       await goto('global','dark','&siteId='+id);
       await lens('What-if');
       await page.getByRole('heading',{name:'BLOCKED'}).waitFor();
       if(id==='microgrid-500')assert.equal(await page.locator('.witness .arrow[transform="rotate(180)"]').count(),4);
       await capture(id);
     }
     assert.deepEqual(errors,[]);
     console.log('[ui-smoke] Playwright passed all 7 Jira surfaces (9 routes × 2 themes), late theme sync, layouts, proof, replay, SIMOPS, onboarding, and 3 incidents. No console errors or external requests.');
    }finally{await browser.close()}
  }finally{previewProc.kill('SIGTERM')}
}
runSmoke().catch(err=>{console.error('[ui-smoke] FAILED:',err);process.exit(1)});
