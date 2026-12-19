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
const EMOJI = /[\p{Emoji_Presentation}\uFE0F\u{1F6E1}\u23F1\u2726\u2725]/u;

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
    assert.doesNotMatch(content, /\bstyle\s*=|\.style\.|\bcssText\b/, rel);
    assert.doesNotMatch(content, EMOJI, rel);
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
    const {routeDrawing,proofRoutes,orderedRoute}=await load('components/routing.ts');
    const {ScadaSymbolPreview}=await load('components/scadaSymbols.tsx');
    const {SimulationVerdictCard,witnessFor,suggestion}=await load('components/SimulationVerdictCard.tsx');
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
      const zone=view.snapshot.topology.zones[0];
      const custom=structuredClone(view.snapshot.topology);
      custom.zones[0].bounds.x=zone.bounds.x+16;
      assert.deepEqual(drawingLayout(custom).zones[0].bounds,custom.zones[0].bounds,'Operator bounds must survive fit');
      const edge=id=>routeDrawing(drawing).routes.find(r=>r.edge.id===id).points;
      if(id==='microgrid-500'){
        assert.ok(edge('E7').every(([,y])=>y===250));
        assert.deepEqual(edge('E14').at(-1),[978,250]);
        assert.deepEqual(edge('E6').at(-1),[490,250]);
      }
      if(id==='process-200'){
        const actions=suggestion(view);
        assert.deepEqual(actions,[{deviceId:'VI',desiredPosition:'CLOSED'},{deviceId:'V0',desiredPosition:'OPEN'}]);
        assert.equal(suggestion(view,'VI').length,1);
        const bypass=witnessFor((await invoke('simulateSwitch',{siteId:id,actions})).data,'P1');
        assert.deepEqual(bypass.nodeIds,['H','V0','BY','P1']);
        assert.deepEqual(bypass.physicalEdgeIds,['E9','E12','E13']);
        assert.ok(['E14','E15','E16'].every(id=>edge(id).every(([,y])=>y===320)));
        assert.deepEqual(edge('E11').at(-1),[600,338]);
        const dbb=(await invoke('computeMinCut',{siteId:id,equipmentId:'ME',minBarriers:2})).data;
        assert.equal(dbb.doubleBlockProven,true);
        const scope={targetNodeId:'ME',barriers:2,isolators:dbb.isolators.map(d=>d.deviceId)};
        const verified=proof(view,dbb.certificate,scope);
        assert.equal(verified.minBarriers*verified.k,2);
      }
      assert.equal(feasible(view,view.simopsPlan,view.snapshot.stamp),true);
      for(const invalid of [{status:'UNKNOWN'},{status:'INFEASIBLE'},{after:[]},{after:[view.simopsPlan.after[0],...view.simopsPlan.after.slice(0,-1)]}])
       assert.equal(feasible(view,{...view.simopsPlan,...invalid},view.snapshot.stamp),false);
      assert.equal(feasible(view,view.simopsPlan,'stale'),false);
    }
    const permitId='DC-102';
    const cert=site.permitEvaluations[permitId].certificate;
    const {routes}=routeDrawing(drawingLayout(site.snapshot.topology));
    const lanes=proofRoutes(routes,cert,.8);
    for(const [i,path] of cert.paths.entries()){
      const edges=orderedRoute(routes,path.nodeIds);
      assert.ok(edges.length&&lanes[i].length===edges.length);
      for(const [j,points] of lanes[i].entries()){
        assert.deepEqual(points[0],edges[j][0],'Proof must leave the device terminal');
        assert.deepEqual(points.at(-1),edges[j].at(-1),'Proof must reach the device terminal');
        assert.ok(points.slice(1).every(([x,y],k)=>points[k][0]===x||points[k][1]===y),'Diagonal proof segment');
        const offset=Math.hypot(points[1][0]-points[0][0],points[1][1]-points[0][1])*.8;
        assert.ok(Math.abs(offset-Math.abs(i-(lanes.length-1)/2)*6)<.001,'Proof lane spacing');
      }
    }
    const scope={permit:site.snapshot.permits[permitId]};
    assert.equal(proof(site,cert,scope)?.k,4);
    const tampered=structuredClone(cert);
    tampered.paths[0].portKeys[0]='invalid';
    assert.equal(proof(site,tampered,scope),undefined);
    assert.equal(proof(site,cert,{permit:{...scope.permit,id:'other'}}),undefined);
    assert.equal(proof(site,cert,{permit:{...scope.permit,scope:{...scope.permit.scope,protectedPorts:[scope.permit.scope.protectedPorts[0]]}}}),undefined);
    const {certifyIsolation}=await ssrServer.ssrLoadModule(path.join(REPO_ROOT,'app/src/domain/zeroenergy/certification.ts'));
    const extra=certifyIsolation(site.snapshot,scope.permit.scope.protectedPorts,[...cert.cutDeviceIds,'QB'],cert.subject);
    assert.equal(extra.sufficient,true);
    assert.equal(proof(site,extra,scope),undefined,'A sufficient cut cannot credit an unsecured QB');
    assert.equal(proof({...site,snapshot:{...site.snapshot,claims:{}}},cert,scope),undefined,'Permit claims are required');
    const sufficient=certifyIsolation(site.snapshot,scope.permit.scope.protectedPorts,[...cert.cutDeviceIds,'QB'],'plan:P-201');
    const largerCut={targetNodeId:'P-201',barriers:1,isolators:sufficient.cutDeviceIds};
    assert.equal(proof(site,sufficient,largerCut)?.optimalityCertified,false,'Valid non-minimal cut is sufficient, not optimal');
    assert.equal(proof(site,sufficient,{...largerCut,barriers:2}),undefined);
    assert.equal(proof({...site,snapshot:{...site.snapshot,topologyHash:'other'}},sufficient,largerCut),undefined);
    const doubled=await invoke('computeMinCut',{siteId,equipmentId:'P-201',minBarriers:2});
    assert.equal(doubled.data.minBarriers,2);
    const processCut=await invoke('computeMinCut',{siteId:'process-200',equipmentId:'P1'});
    assert.deepEqual(processCut.data.observedVsProofDivergence.witnessPath,['H','VO','CV','P1']);
    assert.equal((await invoke('analyzeN1Resilience',{siteId})).data.criticalSpofDeviceIds.includes('TB-1'),true);
    const sim=(await invoke('simulateSwitch',{siteId,actions:[{deviceId:'TB-1',desiredPosition:'CLOSED'}],serviceGoal:{targetNodeId:'R4',minEnergizedPorts:1}})).data;
    assert.equal(sim.decision,'BLOCKED');
    assert.equal(sim.allBlockingPermits.length,3);
    assert.deepEqual(witnessFor(sim,'P-201').nodeIds,['UPS-B','TB-1','BA','P-201']);
    const blowout=['CH4','VS','P-201','A4','BV4'];
    assert.deepEqual(witnessFor({...sim,allBlockingPermits:[],bleedBlowoutHazards:[{witness:blowout}]}).nodeIds,blowout);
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
    assert.equal(autoMod.resolveAutomationInitialValues({moduleKey:'inspect-audit-forensics'}).fields.issueKey,'');
    const invalidConfig=renderToStaticMarkup(React.createElement(autoMod.AutomationConfig,{
      moduleKey:'inspect-audit-forensics',initialInvalidInputs:{maxEvents:'At most 25 events'},
    }));
    assert.match(invalidConfig,/aria-invalid="true" aria-describedby="field-error-maxEvents"/);
    assert.match(invalidConfig,/id="field-error-maxEvents".*At most 25 events/);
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

async function settleDrawing(page) {
  await page.waitForFunction(()=>{
    const el=document.querySelector('.ze-schematic-svg');
    return el&&Math.abs(el.viewBox.baseVal.width-el.clientWidth)<1&&Math.abs(el.viewBox.baseVal.height-el.clientHeight)<1;
  });
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}

let minConductor=Infinity,minLabel=Infinity;
async function checkDrawing(page,count,context) {
  await settleDrawing(page);
  const {defects,conductor,labelGap}=await page.locator('.world').evaluate((world,count)=>{
    const all=selector=>[...world.querySelectorAll(selector)];
    const project=(el,x,y)=>new DOMPoint(x,y).matrixTransform(el.getScreenCTM());
    const nodes=all('[data-node]').map(el=>({id:el.dataset.node,el,...{point:project(el,0,0)}}));
    const segments=all('[data-edge],.bus,.trace,.proof-lane path').flatMap(el=>{
      const source=el.dataset.edge??el.getAttribute('class')??'proof lane';
      const points=el.getAttribute('d').split(/[ML]/).filter(Boolean).map(pair=>project(el,...pair.trim().split(/\s+/).map(Number)));
      const pad=parseFloat(getComputedStyle(el).strokeWidth)/2;
      return points.slice(1).map(({x,y},i)=>({
        source,left:Math.min(x,points[i].x)-pad,right:Math.max(x,points[i].x)+pad,
        top:Math.min(y,points[i].y)-pad,bottom:Math.max(y,points[i].y)+pad,
      }));
    });
    const errors=[];
    const bounds=world.closest('svg').getBoundingClientRect();
    if(nodes.length!==count)errors.push(`Expected ${count} nodes, got ${nodes.length}`);
    for(const {el,id,point} of nodes){
      const text=el.querySelector('.tag-id');
      if(text?.textContent!==id){errors.push(`Missing ${id}`);continue}
      const m=text.getScreenCTM();
      if(parseFloat(getComputedStyle(text).fontSize)*Math.hypot(m.c,m.d)<10.999)errors.push(`Undersized ${id}`);
      for(const tag of [text,el.querySelector('.nameplate')]){
        const b=tag.getBoundingClientRect();
        const distance=p=>Math.hypot(p.x-(b.left+b.right)/2,p.y-(b.top+b.bottom)/2);
        const closer=nodes.find(n=>n.id!==id&&distance(n.point)<=distance(point));
        if(closer)errors.push(`${id} nearer ${closer.id}`);
        if(b.left<bounds.left+15||b.right>bounds.right-15||b.top<bounds.top+15||b.bottom>bounds.bottom-15)errors.push(`Out of bounds: ${id}`);
      }
      const b=text.getBoundingClientRect();
      if(!el.querySelector('.nameplate rect.label-plate'))errors.push(`Missing backplate on ${id}`);
      if(getComputedStyle(text).stroke!=='none')errors.push(`Fragile stroke halo on ${id}`);
      if(['PV-INV','CB-LOAD'].includes(id)&&b.top>=point.y)errors.push(`${id} not above device`);
      if(['R4','CRIT-LOAD'].includes(id)&&b.top<=point.y)errors.push(`${id} not below device`);
      const status=el.querySelector('.nameplate').textContent;
      if(id==='R4'&&!/BLACKOUT.*0\/2|RESTORED.*1\/2|0 feeds.*Blackout/i.test(status))errors.push('Missing recorded blackout');
      if(id==='PLC-ESTOP'&&!status.includes('Control only'))errors.push('Missing control-only label');
      if(id==='BY'&&!status.includes('Failed open'))errors.push('Missing bypass fault');
      if(el.dataset.kind==='ACCUMULATOR'&&!/TRAPPED|Trapped|Discharging/.test(status))errors.push(`Missing reading at ${id}`);
    }
    let conductor=Infinity,labelGap=Infinity;
    const labels=[];
    const obstacles=all('.tap,.hardware,.cut-bar,.padlock,.witness circle,.arrow').map(el=>({el,b:el.getBoundingClientRect()}));
    for(const text of all('.nameplate text,.proof-lane text,.witness text,.zone-label,.padlock text')){
      const b=text.getBoundingClientRect();
      const overlaps=r=>b.right>r.left&&b.left<r.right&&b.bottom>r.top&&b.top<r.bottom;
      const gap=r=>Math.hypot(Math.max(0,b.left-r.right,r.left-b.right),Math.max(0,b.top-r.bottom,r.top-b.bottom));
      for(const segment of segments){
        const distance=gap(segment);
        conductor=Math.min(conductor,distance);
        if(distance<4)errors.push(`${text.textContent} only ${distance}px from ${segment.source}`);
      }
      const mark=obstacles.find(o=>!o.el.contains(text)&&!(o.el.matches('circle')&&o.el.parentNode===text.parentNode)&&overlaps(o.b));
      if(mark)errors.push(`${text.textContent} overlaps ${mark.el.getAttribute('class')??mark.el.tagName}`);
      for(const label of labels){
        if(text.parentNode===label.parent&&label.parent.matches('.nameplate')){
          if(overlaps(label.b))errors.push(`${text.textContent} overlaps ${label.text}`);
          continue;
        }
        const distance=gap(label.b);
        labelGap=Math.min(labelGap,distance);
        if(distance<6)errors.push(`${text.textContent} only ${distance}px from ${label.text}`);
      }
      labels.push({b,text:text.textContent,parent:text.parentNode});
    }
    if(all('.proof-lane,.witness').some(g=>!g.querySelector('text')))errors.push('Missing proof or hop label');
    return {defects:errors,conductor,labelGap};
  },count);
  minConductor=Math.min(minConductor,conductor);
  minLabel=Math.min(minLabel,labelGap);
  assert.deepEqual(defects,[],context);
  assert.equal(await page.locator('.drawing-warning').count(),0,context);
  const clipped=await page.locator('.title-block>*,.command,.proof-count,.hud,.track,.ze-evidence,.incident-strip,.incident-strip .beat-pill,.incident-title').evaluateAll(elements=>
    elements.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.textContent));
  assert.deepEqual(clipped,[],`${context}: clipped content`);
}

async function checkSchedule(page,preview=false){
  const result=await page.locator('.gantt').evaluate(gantt=>{
    const ticks=new Map([...gantt.querySelectorAll('text[data-minute]')].map(t=>{
      const b=t.getBoundingClientRect();
      return [Number(t.dataset.minute),b.left+b.width/2];
    }));
    const errors=[];
    const [[start,left],[next,right]]=[...ticks];
    for(const bar of gantt.querySelectorAll('rect[data-start]')){
      const rect=bar.getBoundingClientRect();
      for(const [minute,x] of [[bar.dataset.start,rect.left],[bar.dataset.end,rect.right]]){
        const ruler=ticks.get(+minute)??left+(+minute-start)*(right-left)/(next-start);
        errors.push(Math.abs(x-ruler));
      }
    }
    return {matches:errors.length,worst:Math.max(...errors)};
  });
  assert.ok(result.matches>0&&result.worst<=.5,`Schedule tick alignment: ${JSON.stringify(result)}`);
  assert.equal(await page.locator('.gantt span').evaluateAll(spans=>spans.some(el=>el.scrollWidth>el.clientWidth+1)),false);
  const hold=page.locator('[data-holdover="TB-1"]');
  assert.match(await hold.innerText(),/10:00–11:00.*DC-102.*60 min/);
  assert.ok((await hold.locator('.extension').first().boundingBox()).width>10);
  const b=await hold.boundingBox();
  assert.ok(b.y+b.height<=page.viewportSize().height,'Holdover is clipped');
  if(preview){
    const row=page.locator('[data-window="DC-104"]');
    assert.match(await row.innerText(),/09:30–10:30.*11:00–12:00/);
    const proposed=row.locator('.proposed[data-start="660"][data-end="720"]');
    await proposed.waitFor();
    const a=await row.locator('.recorded').boundingBox(),b=await proposed.boundingBox();
    assert.ok(b.x>a.x&&b.y>a.y+a.height&&b.width>0&&b.height>=9);
    assert.ok(b.x+b.width<=page.viewportSize().width&&b.y+b.height<=page.viewportSize().height);
    assert.equal(await proposed.evaluate(el=>getComputedStyle(el).fill),'none');
    assert.notEqual(await proposed.evaluate(el=>getComputedStyle(el).stroke),'none');
    assert.equal(await page.locator('[data-collision]').count(),0);
  }
  return result.worst;
}

async function checkActiveControl(control){
  const contrast=await control.evaluate(button=>{
    const css=getComputedStyle(button);
    const luminance=color=>{
      const [r,g,b]=color.match(/\d+/g).slice(0,3).map(channel=>{
        const s=Number(channel)/255;
        return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
      });
      return .2126*r+.7152*g+.0722*b;
    };
    const a=luminance(css.borderBottomColor),b=luminance(css.backgroundColor);
    return parseFloat(css.borderBottomWidth)>0?(Math.max(a,b)+.05)/(Math.min(a,b)+.05):0;
  });
  assert.ok(contrast>=3,`Active control contrast ${contrast}:1`);
}

async function checkStepper(page,id,count){
  await page.locator('.permit-row').first().click();
  const steps=page.locator('.step-head');
  const record=page.getByRole('button',{name:'Runbook & danger tag'});
  const sizes=[[1440,900],[1280,800],[1024,800],[760,800],[760,900],[759,800],[390,800]];
  for(const step of ['proof','DBB','meter']){
    if(step==='proof')await steps.first().click();
    if(step==='DBB'){
      await page.getByRole('button',{name:'2 barriers · DBB'}).click();
      await page.getByText('Double isolation not proven',{exact:true}).waitFor();
      assert.match(await page.locator('.dbb').innerText(),/A single-barrier minimum is available.*\nUnavoidable single barriers:/);
    }
    if(step==='meter')await steps.nth(3).click();
    else await page.locator('.proof-result').waitFor();
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height});
      if(step==='proof')await checkDrawing(page,count,`${id} proof at ${width}x${height}`);
      const panel=await page.locator('.ze-evidence').boundingBox();
      const box=await record.boundingBox();
      assert.ok(box.y+box.height<=panel.y+panel.height+.5,`${id} ${step}: record clipped at ${width}x${height}`);
      assert.equal(await steps.count(),7);
      assert.ok((await steps.last().boundingBox()).y<box.y);
      assert.ok(await page.locator('.step-body').evaluate(el=>el.clientHeight>100&&
        (el.scrollHeight<=el.clientHeight||getComputedStyle(el).overflowY==='auto')),'Expanded step contents must be reachable');
    }
    await page.setViewportSize({width:1280,height:800});
  }
}

async function checkKeyboard(page){
  const press=key=>page.keyboard.press(key);
  const focused=async selector=>assert.ok(await page.locator(selector+':focus').count(),`Focus expected at ${selector}`);
  await press('Tab');
  await focused('[aria-label="Facility"]');
  await press('Tab');
  for(const name of ['Live','What-if','Barriers','Topology','Permits']){
    await focused('[role=radio][aria-checked=true]');
    assert.equal(await page.locator('[role=radio]:focus').innerText(),name);
    await press('ArrowRight');
  }
  await focused('[role=radio][aria-checked=true]');
  await press('Tab');
  await focused('[aria-label="Ask Rovo"]');
  await press('Tab');
  await focused('.mcp-pill');
  await press('Tab');
  await focused('[aria-label=More]');
  await press('Enter');
  await press('Tab');
  await press('Tab');
  await press('Enter');
  await page.getByRole('dialog',{name:'Drawing key'}).waitFor();
  for(const key of ['Tab','Shift+Tab']){
    await press(key);
    await focused('dialog .dialog-close');
  }
  await press('Escape');
  await page.locator('[aria-label=More]:focus').waitFor();
  await press('Tab');
  await focused('.incident-strip .beat-pill');
  await press('Tab');
  await focused('[data-node=UA]');
  await press('ArrowRight');
  await focused('[data-node=UPS-A]');
  await press('Enter');
  await page.locator('[data-node=UPS-A] .brackets.selected').waitFor();
  await press('Escape');
  await page.locator('.permit-row').first().waitFor();
}

async function checkRecord(page){
  const layout=page.locator('.print-layout');
  const html=await layout.evaluate(el=>el.outerHTML);
  assert.match(html,/Pending · No reading recorded/);
  assert.match(html,/Runbook · Proof incomplete/);
  assert.match(html,/Modeled step verified/);
  assert.doesNotMatch(html,/\(You\)|Hold · <|VERIFIED_SAFE/);
  assert.match(await page.locator('.record-controls').innerText(),/29 characters/);
  assert.equal(await page.locator('.certificate').evaluate(el=>getComputedStyle(el).border),'1px solid rgb(72, 90, 100)');
  assert.equal(await page.locator('.certificate td').first().evaluate(el=>getComputedStyle(el).borderBottom),'1px solid rgb(203, 213, 220)');
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download HTML'}).click()]);
  assert.equal(download.suggestedFilename(),'zeroenergy-record.html');
  const bytes=fs.readFileSync(await download.path());
  const exported=await page.context().newPage();
  const failures=[];
  exported.on('pageerror',error=>failures.push(error.message));
  exported.on('console',msg=>{if(msg.type()==='error')failures.push(msg.text())});
  exported.on('request',req=>{if(/^https?:/.test(req.url()))failures.push(req.url())});
  // Compare the actual downloaded markup and rendered geometry, not a second invocation of the component.
  const geometry=target=>target.locator('.print-layout').evaluate(record=>{
    const origin=record.getBoundingClientRect();
    return [...record.querySelectorAll('*')].map(el=>{
      const r=el.getBoundingClientRect();
      return [el.tagName,r.left-origin.left,r.top-origin.top,r.width,r.height];
    });
  });
  try{
    await exported.setViewportSize(page.viewportSize());
    await exported.goto('data:text/html;charset=utf-8;base64,'+bytes.toString('base64'));
    assert.equal(await exported.locator('.print-layout').evaluate(el=>el.outerHTML),html);
    assert.equal(await exported.locator('svg.danger-tag,article.certificate').count(),2);
    assert.equal(await exported.locator('script,style,[style]').count(),0);
    const css=await exported.locator('link[rel=stylesheet]').getAttribute('href');
    assert.match(css,/^data:text\/css/);
    assert.match(decodeURIComponent(css),/@media print/);
    assert.deepEqual(await geometry(exported),await geometry(page),'Downloaded record differs from preview');
    await Promise.all([page,exported].map(target=>target.emulateMedia({media:'print'})));
    assert.equal(await page.locator('.ze-studio').isVisible(),false);
    assert.equal(await page.locator('.record-actions').isVisible(),false);
    assert.equal(await layout.locator('svg').isVisible(),true);
    assert.equal(await layout.locator('.certificate').isVisible(),true);
    assert.deepEqual(await geometry(exported),await geometry(page),'Print layouts differ');
    assert.deepEqual(failures,[]);
  }finally{
    await exported.close();
    await page.emulateMedia({media:'screen'});
  }
  await page.locator('.record-scroll').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('dialog :focus').innerText(),'Download tag SVG');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('.record-scroll:focus').count(),1);
  const rail=await page.locator('.record-actions').boundingBox();
  await page.keyboard.press('End');
  await page.waitForFunction(()=>document.querySelector('.record-scroll').scrollTop>0);
  assert.deepEqual(await page.locator('.record-actions').boundingBox(),rail);
}

async function checkMeterRefusal(page){
  const form=page.locator('[data-meter="M-DC"]');
  assert.match(await page.locator('.discharge').innerText(),/GND-DC · Ground disengaged/);
  await page.getByRole('button',{name:/Record ground engagement/}).click();
  await page.locator('[data-discharging=true]').waitFor();
  assert.match(await page.locator('.discharge').innerText(),/GND-DC · Ground engaged/);
  await page.locator('.step-head').nth(3).click();
  const label=page.locator('[data-node="CAP-DC"] .nameplate');
  assert.match(await label.textContent(),/Discharging.*00:\d+.*~[\d.]+\sV/);
  assert.match(await page.locator('.step-head').nth(2).innerText(),/Discharging/);
  assert.match(await form.locator('.decay').innerText(),/Discharging/);
  const values={instrument:'Meter 12',live:'Bench',pre:'24.0',post:'24.0',reading:'0.0'};
  for(const [name,value] of Object.entries(values))await form.locator(`[name=${name}]`).fill(value);
  const submissions=()=>page.evaluate(()=>window.resolverCalls.filter(method=>method==='recordMeterEvidence').length);
  const fields=()=>form.evaluate(el=>Object.fromEntries(new FormData(el)));
  assert.match(await form.innerText(),/Refused until \d\d:\d\d:\d\d UTC \(logged as implausible\)/);
  await form.getByRole('button').click();
  assert.equal(await submissions(),0,'An early zero must require a second explicit click');
  await form.getByRole('button',{name:/Confirm logged refusal/}).click();
  await form.getByRole('alert').filter({hasText:/modeled value .*logged as implausible/}).waitFor();
  await page.getByText(/Ledger #3 · SHA-256 Verified in browser/).waitFor();
  assert.equal(await submissions(),1);
  assert.deepEqual(await fields(),values);
  await form.locator('[name=reading]').fill('4.2');
  await form.getByRole('button').click();
  await form.getByRole('alert').filter({hasText:'Live energy detected'}).waitFor();
  await page.getByText(/Ledger #4 · SHA-256 Verified in browser/).waitFor();
  assert.equal(await submissions(),2,'A live reading is logged in one click');
  assert.deepEqual(await fields(),{...values,reading:'4.2'});
  await page.locator('.step-head').nth(4).click();
  assert.match(await page.locator('.step-body').innerText(),/Jira workflow validator · BLOCK/);
}

async function checkRestoration(page){
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.locator('.permit-row').filter({hasText:'MG-301'}).click();
  await button('Request clearance').click();
  await page.getByText(/Ledger #2 · SHA-256 Verified in browser/).waitFor();
  await page.locator('.step-head').nth(1).click();
  await button('Emergency removal · E3').click();
  const dialog=page.locator('dialog[open]');
  const submit=dialog.locator('button[type=submit]');
  assert.ok(await submit.isDisabled());
  await dialog.locator('#ze-e3-contact').fill('Off-site status confirmed by phone');
  await dialog.locator('#ze-e3-witness').fill('Test witness');
  await dialog.locator('#ze-e3-justification').fill('Inspection complete, equipment clear');
  await dialog.getByRole('checkbox').first().check();
  assert.ok(await submit.isDisabled());
  await dialog.getByRole('checkbox').last().check();
  await submit.click();
  await dialog.getByText(/Emergency Lock Removal committed/).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.step-head').nth(6).click();
  assert.equal(await page.getByRole('button',{name:/Release Equipment Lock/}).count(),0);
  await button('Record restoration').click();
  const release=button('Release Equipment Lock · CB-13K');
  await release.waitFor();
  assert.ok(await release.isEnabled());
  assert.match(await page.locator('.stepper').innerText(),/E3 return-to-work hold.*Alice Chen/);
  await page.locator('[data-node=CB-13K] .hardware').click();
  await release.click();
  await page.getByText(/Ledger #5 · SHA-256 Verified in browser/).waitFor();
  assert.equal(await release.count(),0);
  assert.equal(await page.locator('[data-node=CB-13K] .padlock').count(),0);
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
     const context=await browser.newContext({viewport:{width:1440,height:900}});
     const page=await context.newPage();
     page.setDefaultTimeout(5000);
     // Observe the actual lazy resolver boundary, not just button visibility.
     await page.route(/\/assets\/mockData-[\w-]+\.js$/,route=>route.fulfill({
       contentType:'text/javascript',body:`
         import {mockInvoke as invoke} from '${route.request().url()}?original';
         window.resolverCalls=[];
         export async function mockInvoke(method,req){
           window.resolverCalls.push(method==='optimizeSimops'&&req.commit===false?'previewSimops':method);
           return invoke(method,req);
         }`,
     }));
     const assertReadOnly=async()=>{
       const calls=await page.evaluate(()=>window.resolverCalls);
       assert.ok(calls.includes('getBootstrap'),'Resolver observer inactive');
       assert.deepEqual(calls.filter(c=>!['getBootstrap','getSiteState','getAuditLedger','getSiteHeadStatus','getReplayFrame','inspectAuditForensics','analyzeN1Resilience','computeMinCut','simulateSwitch','generateSwitchingRunbook','previewSimops','listCompatibleProjects','testMcpTool','auditProposedMopSequence'].includes(c)),[]);
     };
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
     const captures=[];
     const capture=async id=>{
       if(!process.env.ZE_CAPTURE_DIR)return;
       fs.mkdirSync(process.env.ZE_CAPTURE_DIR,{recursive:true});
       await page.screenshot({path:path.join(process.env.ZE_CAPTURE_DIR,id+'.png'),animations:'disabled'});
       captures.push(id);
     };
     const sizes=[[1680,1000],[1440,900],[1280,800],[1200,720],[1024,720],[760,720],[759,720],[390,720]];
     const presets=[['hall-4',24],['process-200',20],['microgrid-500',22]];
     for(const [id,count] of presets){
       await goto('global','light','&siteId='+id);
       for(const [width,height] of sizes){
         await page.setViewportSize({width,height});
         await checkDrawing(page,count,`${id} ${width}x${height}`);
         const box=await page.locator('.ze-canvas-stage').boundingBox();
         const strip=await page.locator('.incident-strip').boundingBox();
         assert.ok(Math.abs(box.y-(48+(strip?.height??0)))<.5,`Canvas y ${box.y} vs 48 + ${strip?.height}`);
         const beatOverflow=await page.locator('.incident-strip .beat-pill,.incident-strip .incident-dismiss').evaluateAll((els,vw)=>
           els.filter(el=>{const r=el.getBoundingClientRect();return r.left<-.5||r.right>vw+.5}).map(el=>el.textContent),width);
         assert.deepEqual(beatOverflow,[],`Incident strip clipped at ${id} ${width}x${height}`);
         if(id==='hall-4'&&width>=1024)assert.match(await page.locator('[data-node="UPS-B"] .nameplate').textContent(),/UPS/);
         if(id==='process-200'&&width>=1024)assert.match(await page.locator('[data-node="P1"] .nameplate').textContent(),/Pump/);
         if(id==='microgrid-500'&&width>=1024)assert.match(await page.locator('[data-node="MV-LINE"] .nameplate').textContent(),/Feeder/);
         assert.equal(box.width,width<760?width:width-Math.max(300,Math.min(360,width*.25)));
         assert.equal((await page.locator('.time').boundingBox()).height,56);
         assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
         const title=await page.locator('.title-block').boundingBox();
         assert.deepEqual([title.width,title.height],box.width<560?[216,60]:[300,48]);
         if(id==='hall-4'&&width>=760){
           const zTexts=await page.locator('.zone-label').allTextContents();
           assert.ok(zTexts.some(t=>/Z-SWGR · /.test(t))&&zTexts.some(t=>/Z-COOL · /.test(t))&&zTexts.some(t=>/Z-POD · /.test(t)),`Zone headers stripped at ${width}: ${zTexts.join(', ')}`);
           assert.match(await page.locator('[data-node="TB-1"] .nameplate').textContent(),/Tie/);
           assert.match(await page.locator('[data-node="P-201"] .nameplate').textContent(),/Pump/);
         }
         if(id==='hall-4'&&width<=760)await capture('width-'+width);
       }
       await page.setViewportSize({width:1280,height:800});
       await checkStepper(page,id,count);
       await assertReadOnly();
     }
     await page.setViewportSize({width:1440,height:900});
     await goto('global');
     await checkKeyboard(page);
     await page.locator('.permit-row').filter({hasText:'DC-101'}).click();
     await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()-3600000});
     await click('Runbook & danger tag');
     await page.locator('.certificate h2').filter({hasText:'Pre-Window MOP Isolation & Verification Packet'}).waitFor();
     await page.locator('.certificate td').filter({hasText:'Accepted'}).first().waitFor();
     await page.getByText('Runbook · Isolation verified (restoration held by shared locks)',{exact:true}).waitFor();
     const captured=await page.locator('.certificate p').filter({hasText:'Captured '}).innerText();
     assert.ok(Math.abs(Date.parse(captured.slice(9))-Date.now())<60000,captured);
     await capture('certificate-clock-skew');
     await assertReadOnly();
     for(const theme of THEMES){
      for(const surface of SURFACES){
       await page.setViewportSize(surface==='global'?{width:1440,height:900}:{width:1280,height:800});
       await goto(surface,theme);
       assert.equal(await page.getAttribute('html','data-ze-theme'),theme);
       assert.equal(await page.locator('head meta[name=darkreader-lock]').count(),1);
       assert.equal(await page.locator('.ze-surface').count(),1);
       assert.equal(await page.locator('[style],style').count(),0);
       assert.doesNotMatch(await page.locator('body').innerText(),EMOJI);
       if(surface==='global'){
        await page.getByText(/SHA-256 Verified in browser/).waitFor();
        assert.equal(await page.locator('[data-collision]').count(),0);
        assert.equal(await page.locator('[data-node]').count(),24);
        assert.equal(await page.locator('.incident-strip .beat-pill').count(),4);
        assert.equal(await page.locator('.axis .drawer-pill .chevron').count(),2);
        assert.ok(await page.locator('.lockbox-strip .padlock-chip').count()>=3);
        assert.equal(await page.getByRole('button',{name:'Preview MOP Packet & Field Tag'}).count(),1);
        assert.match(await page.locator('.permit-row').first().innerText(),/CDU Primary Glycol Pump[\s\S]*P-201 CDU Pump Seal Swap & Coolant Opening/);
        assert.equal(await page.locator('.ze-canvas-stage').evaluate(el=>getComputedStyle(el).backgroundColor),theme==='dark'?'rgb(18, 25, 31)':'rgb(243, 245, 243)');
        await capture(theme);
        // Verify R4 click dead-end fix -> Find Safe Power Restoration Route CTA jumps directly into What-if
        await page.locator('[data-node="R4"] .hardware').click();
        await page.getByRole('button',{name:'Find Safe Power Restoration Route'}).waitFor();
        await click('Find Safe Power Restoration Route');
        await page.getByRole('heading',{name:'BLOCKED'}).waitFor();
        assert.equal(await page.locator('.witness .arrow').count(),3);
        assert.equal(await page.locator('.hud').innerText(),'What-if · BLOCKED · TB-1 · 3 permits');
        assert.equal(await page.locator('.hud button').count(),0);
        assert.equal(await page.locator('.tools button').count(),3);
        assert.equal(await page.locator('.blockers').count(),1);
        assert.equal(await page.locator('.blocker').count(),3);
        await checkDrawing(page,24,'Hall 4 witness');
        await capture('witness-'+theme);
        await click('2. Compare & Restore via QB');
        await page.getByRole('heading',{name:'SAFE RESTORATION PROVEN · CLOSE QB'}).waitFor();
        await page.getByText(/Rejected Shortcut Tested/).waitFor();
        assert.equal(await page.locator('.witness-ghost .trace').count(),3,'Blocked crimson path must remain ghosted during comparison');
        assert.equal(await page.locator('.comparison .arrow').count(),4);
        assert.equal(await page.getAttribute('[data-node="R4"]','data-crisis'),'restored');
        await checkDrawing(page,24,'Hall 4 comparison');
        await capture('comparison-'+theme);
        await assertReadOnly();
        await lens('Live');
        assert.equal(await page.locator('.incident-strip .beat-pill[aria-pressed="true"]').count(),0,'Switching lens must clear activeBeat');
        await page.getByRole('button',{name:/Turnaround/}).click();
        await page.locator('.permit-row').filter({hasText:'DC-102'}).click();
        assert.equal(await page.locator('.step-head').count(),7);
        // Verify Menger proof lanes auto-display on Step 3 before clicking Step 1!
        await page.locator('.proof-lane').first().waitFor();
        assert.equal(await page.locator('.proof-lane').count(),4);
        const proofToggle=page.getByRole('button',{name:'Show Menger Proof Lanes (P1..P4)'});
        assert.equal(await proofToggle.getAttribute('aria-pressed'),'true');
        await proofToggle.click();
        await page.waitForFunction(()=>document.querySelectorAll('.proof-lane').length===0);
        await proofToggle.click();
        await page.locator('.proof-lane').first().waitFor();
        assert.equal(await page.locator('.proof-lane').count(),4);
        await page.locator('.step-head').nth(3).click();
        assert.equal(await page.getByRole('button',{name:'Test Early 0.0 PSI (Physics Guard)'}).count(),1);
        assert.equal(await page.getByRole('button',{name:'Prefill Valid 0.0 Live-Dead-Live'}).count(),1);
        await page.locator('.step-head').first().click();
        await page.getByText(/4 independent paths/).waitFor();
        assert.equal(await page.locator('.proof-lane').count(),4);
        await checkActiveControl(page.locator('.barrier-choice [aria-pressed=true]'));
        await checkDrawing(page,24,'Hall 4 proof');
        await capture('proof-'+theme);
        const active=page.locator('.step-head[aria-current=step]');
        assert.equal(await active.getAttribute('aria-expanded'),'false');
        const lanes=page.locator('.proof-lane[role=button][tabindex="0"]');
        assert.equal(await lanes.count(),4);
        await lanes.first().locator('text').click();
        assert.equal(await lanes.first().getAttribute('aria-pressed'),'true');
        const selectedCut=page.locator('[data-proof=cut]');
        const cut=await selectedCut.getAttribute('data-node');
        const detail=await page.locator('.lane-detail').innerText();
        assert.ok(detail.startsWith('P1 · Cut '+cut+' · '));
        assert.equal(detail.split(' · ')[2],(await lanes.first().getAttribute('aria-label')).split(' · ')[1]);
        await checkDrawing(page,24,'Selected proof lane');
        await capture('selected-path-'+theme);
        await lanes.nth(1).press('Enter');
        assert.equal(await lanes.first().getAttribute('aria-pressed'),'false');
        assert.notEqual(await selectedCut.getAttribute('data-node'),cut);
        await lanes.nth(1).press('Space');
        assert.equal(await selectedCut.count(),0);
        await click('Runbook & danger tag');
        await page.getByRole('button',{name:'Download HTML',disabled:false}).waitFor();
        await page.getByText('Runbook · Proof incomplete',{exact:true}).waitFor();
        await capture('print-'+theme);
        await checkRecord(page);
        await page.keyboard.press('Escape');
        await page.locator('.stepper>button:focus').waitFor();
        // Verify 3-Minute MCP Verification Console via promoted top-bar MCP pill
        await click('MCP');
        const mcpDialog=page.locator('[data-testid="mcp-console"]');
        await mcpDialog.waitFor();
        assert.match(await mcpDialog.innerText(),/OSHA 1910\.147 & 1910\.269 isolation-verification tools[\s\S]*admin\.atlassian\.com[\s\S]*11 available MCP & Rovo tools/);
        assert.equal(await mcpDialog.locator('.mcp-pre').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'MCP snippet must wrap cleanly');
        await click('Prime asUser() Consent');
        await mcpDialog.getByText(/Consent primed/).waitFor();
        await click('Run Live Tool Test');
        await mcpDialog.getByLabel('MCP tool output').getByText(/BLOCKED/).waitFor();
        await capture('mcp-console-'+theme);
        await page.keyboard.press('Escape');
        await lens('Barriers');
        await page.locator('.ze-evidence .list-row').first().click();
        assert.match(await page.locator('.ze-evidence').innerText(),/Recorded R4 · 0 feeds · Blackout/);
        await checkDrawing(page,24,'Barriers');
        await capture('barriers-'+theme);
        await assertReadOnly();
        await lens('Topology');
        await page.getByText('Arrange layout',{exact:true}).waitFor();
        await lens('Permits');
        await click('Bind existing Jira ticket');
        await page.locator('[aria-label="Bind Existing Jira Ticket to Equipment Node"]').waitFor();
       }else{
        if(surface!=='project'){
          assert.equal(await page.locator('.ze-surface').evaluate(el=>getComputedStyle(el).minHeight),'0px',`${surface} must not force 100dvh min-height`);
        }
        if(surface==='issuePanel'){
         assert.match(await page.locator('.panel').innerText(),/CDU Primary Glycol Pump[\s\S]*P-201 CDU Pump Seal Swap & Coolant Opening/);
         assert.match(await page.locator('.panel').innerText(),/Proof path · 1 of 4/);
         assert.match(await page.locator('.panel').innerText(),/Isolators · QA, TB-1, VR, VS/);
         await capture('issue-panel-'+theme);
         await page.locator('.step-head').nth(4).click();
         assert.match(await page.locator('.step-body').innerText(),/Jira workflow validator · BLOCK[\s\S]*Proof digest[\s\S]*Expires ·/);
        }else if(surface==='issueContext'){
         assert.match(await page.locator('.context').innerText(),/P-201 · CDU Primary Glycol Pump · Stored energy at A4[\s\S]*P-201 CDU Pump Seal Swap & Coolant Opening[\s\S]*Next: Review BV4, then verify ME and MG\./);
         await capture('issue-context-'+theme);
        }else if(surface==='gadgetView'){
         await page.getByText('Review GND-DC and meter evidence',{exact:true}).waitFor();
         assert.equal(await page.locator('.kpi-strip .kpi-tile').count(),4);
         assert.ok(await page.locator('.facility-bars .readiness-bar').count()>=3);
         assert.match(await page.locator('.gadget').innerText(),/Review both discharge routes/);
         await capture('gadget-'+theme);
        }else if(surface==='cmdBackfeed'){
         await page.locator('.commands .energy-strip').waitFor();
         assert.equal(await page.locator('.command-tabs button').count(),3);
         assert.equal(await page.locator('.commands-canvas [data-node]').count(),24);
         await checkActiveControl(page.locator('.command-tabs [aria-pressed=true]'));
         const review=await page.getByRole('button',{name:'Review in Studio'}).boundingBox();
         assert.ok(review.y+review.height<650);
         const baOrder=await page.locator('.commands-canvas [data-node="BA"] .nameplate').evaluate(g=>{
           const idY=g.querySelector('.tag-id')?.getBoundingClientRect().top??0;
           const roleY=g.querySelector('.role-text')?.getBoundingClientRect().top;
           return roleY===undefined||idY<roleY;
         });
         assert.equal(baOrder,true,'BA ID must stay above Bus A role in Cmd+K canvas');
         await capture('cmd-backfeed-'+theme);
         await click('Audit Chain');
         await page.locator('.commands .audit').getByText(/SHA-256 · Verified in browser/).waitFor();
         await capture('cmd-audit-'+theme);
         await click('Backfeed');
         await page.locator('.commands .energy-strip').waitFor();
         if(theme==='light'){
           await page.getByLabel('Device 1').selectOption('QB');
           await page.getByRole('heading',{name:'No modeled conflict'}).waitFor();
         }
         await assertReadOnly();
         await click('Review in Studio');
         await page.locator('.ze-studio .simulation').waitFor();
         if(theme==='light'){
           await page.getByRole('heading',{name:'No modeled conflict'}).waitFor();
           assert.equal(await page.getByLabel('Device 1').inputValue(),'QB');
           assert.equal(await page.getByLabel('Proposed position 1').inputValue(),'CLOSED');
           await capture('cmd-qb-arrival');
         }else await page.locator('.ze-studio .witness').first().waitFor();
         assert.ok(new URL(page.url()).searchParams.has('revision'));
         assert.ok(await page.evaluate(()=>window.resolverCalls.includes('simulateSwitch')));
         await assertReadOnly();
         assert.equal(new URL(page.url()).searchParams.get('siteId'),'hall-4');
         assert.equal(await page.locator('[role=radio][aria-checked=true]').innerText(),'What-if');
        }else if(surface==='cmdSimops'){
         assert.equal(await page.locator('.commands-canvas [data-node]').count(),24);
         await click('Preview repair');
         await page.getByText(/Finish 12:00/).waitFor();
         await checkSchedule(page,true);
         await assertReadOnly();
         await click('Review in Studio');
         await page.locator('.ze-studio .schedule-review').getByText(/Finish 12:00/).waitFor();
         assert.ok(await page.evaluate(()=>window.resolverCalls.includes('previewSimops')));
         await checkSchedule(page,true);
         await capture('cmd-schedule-arrival-'+theme);
         await assertReadOnly();
        }else if(surface==='automationConfig'){
         await page.selectOption('#ze-auto-action','compute-safe-isolation');
         for(const field of ['proofDigest','doubleBlockProven','observedVsProofDivergence'])
           assert.ok((await page.locator('body').innerText()).includes(`{{getZeroenergyIsolation.${field}}}`));
         await page.selectOption('#ze-auto-action','inspect-audit-forensics');
         assert.equal(await page.inputValue('#ze-auto-issue'),'');
        }
       }
       await page.setViewportSize({width:390,height:800});
       assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390,`${surface} overflows mobile`);
      }
     }
     await page.setViewportSize({width:1440,height:900});
     await goto('global','auto');
     await page.emulateMedia({colorScheme:'dark'});
     await page.locator('html[data-ze-theme=dark]').waitFor();
     await page.getByText(/SHA-256 Verified in browser/).waitFor();
     await settleDrawing(page);
     await capture('auto-theme-dark');
     await page.evaluate(()=>document.documentElement.setAttribute('data-color-mode','light'));
     await page.locator('html[data-ze-theme=light]').waitFor();
     await capture('auto-theme-light');
     await page.setViewportSize({width:1280,height:800});
     await goto('global','dark');
     const slider=page.locator('[aria-label="Ledger block"]');
     await slider.fill('1');
     await page.getByText(/Facility seeded/).waitFor();
     assert.equal(await page.locator('[data-node="TB-1"] .padlock').count(),0);
     assert.equal(await page.getByRole('radio',{name:'Live'}).isDisabled(),true);
     assert.equal(await page.locator('[role=radio][aria-checked=true]').count(),0);
     await checkDrawing(page,24,'Replay #1');
     await slider.fill('2');
     await page.getByText(/Bus A isolated/).first().waitFor();
     assert.equal(await page.locator('[data-node="TB-1"] .padlock text').textContent(),'2');
     await slider.fill('3');
     await page.getByText(/Coolant Pump P-201 isolated/).first().waitFor();
     assert.equal(await page.locator('[data-node="TB-1"] .padlock text').textContent(),'3');
     await checkDrawing(page,24,'Replay #3');
     await capture('replay-dark');
     await page.locator('.axis button').first().click();
     assert.equal(await page.locator('.axis .drawer-pill .chevron').first().innerText(),'▼');
     await page.getByText('Audit forensics · 4 recent events',{exact:true}).waitFor();
     await assertReadOnly();
     await click('NOW');
     await page.locator('.permit-row').first().waitFor();
     await goto('global');
     for(const width of [1440,1280,1024,760,759,600]){
       await page.setViewportSize({width,height:800});
       await settleDrawing(page);
       const notch=await page.locator('.schedule-track path[stroke-width="6"]').first().boundingBox();
       await page.mouse.click(notch.x+notch.width/2,notch.y+notch.height/2);
       assert.equal(await page.getByLabel('Planned minute').getAttribute('aria-valuetext'),'09:30 UTC',`Notch at ${width}`);
       assert.equal(await page.locator('[data-collision] .perimeter[fill^="url"]').count(),2);
       if(width===760)await capture('collapsed-notch-760');
       await click('NOW');
       await page.locator('.permit-row').first().waitFor();
     }
     await page.setViewportSize({width:1280,height:800});
     await page.locator('.axis button').filter({hasText:'SIMOPS'}).click();
     await page.locator('.ze-evidence button').filter({hasText:'Spatial'}).first().click();
     assert.equal(await page.locator('[data-collision]').count(),2);
     assert.equal(await page.locator('.gantt .dependency').count(),1);
     let worst=await checkSchedule(page);
     await capture('schedule-recorded');
     await click('Preview repair');
     await page.getByText(/Finish 12:00/).waitFor();
     await page.getByText('Recorded 11:00 → Preview 12:00',{exact:true}).first().waitFor();
     for(const [width,height] of sizes){
       await page.setViewportSize({width,height});
       await checkDrawing(page,24,'Schedule preview at '+width);
       worst=Math.max(worst,await checkSchedule(page,true));
     }
     await page.setViewportSize({width:1280,height:800});
     await settleDrawing(page);
     await capture('schedule');
     await click('Show recorded');
     assert.equal(await page.locator('[data-collision]').count(),2);
     await assertReadOnly();
     await click('NOW');
     await click('More');
     await click('Scenarios / Seed');
     await page.locator('.onboard').waitFor();
     assert.match(await page.locator('[data-testid="ze-proof-gate-indicator"]').innerText(),/ze-proof-gate/);
     await checkDrawing(page,24,'Onboarding');
     await capture('onboard');
     for(const [index,[id,count]] of presets.entries()){
       await page.locator('.onboard .list-row').nth(index).click();
       for(const width of [760,759,390]){
         await page.setViewportSize({width,height:800});
         await checkDrawing(page,count,`Onboarding ${id} at ${width}`);
         if(width<760)assert.equal((await page.locator('.ze-canvas-stage').boundingBox()).height,260);
         if(width===390)await capture(`onboard-${id}-390`);
       }
     }
     await page.setViewportSize({width:1280,height:800});
     for(const id of ['process-200','microgrid-500']){
       await goto('global','dark','&siteId='+id);
       await lens('What-if');
       await page.getByRole('heading',{name:'BLOCKED'}).waitFor();
       if(id==='microgrid-500'){
         assert.equal(await page.locator('.witness .arrow[transform="rotate(180)"]').count(),4);
         assert.match(await page.locator('.simulation').innerText(),/800\sV DC → 480\sV AC → 13\.8\skV/);
       }
       else {
         assert.equal(await page.locator('.path-text').innerText(),'H → V0 → BY → P1');
         assert.deepEqual(await page.locator('.witness').evaluateAll(hops=>hops.map(g=>[g.dataset.from,g.dataset.to])),[['H','V0'],['V0','BY'],['BY','P1']]);
         assert.equal(await page.getAttribute('[data-node=BY]','data-trace'),'witness');
       }
       await checkDrawing(page,id==='process-200'?20:22,id+' witness');
       await assertReadOnly();
       await capture(id);
       for(const width of [1024,760,759,390]){
         await page.setViewportSize({width,height:720});
         await checkDrawing(page,id==='process-200'?20:22,`${id} witness at ${width}`);
       }
       await page.setViewportSize({width:1280,height:800});
     }
     await goto('global','dark','&siteId=microgrid-500');
     await page.locator('.permit-row').first().click();
     await checkMeterRefusal(page);
     await goto('global','dark','&siteId=microgrid-500');
     await checkRestoration(page);
     assert.deepEqual(errors,[]);
     console.log(`[ui-smoke] Minimum clearances in CSS px: conductor ${minConductor}, independent labels ${minLabel}.`);
     console.log(`[ui-smoke] Playwright passed 9 routes × 2 themes, 66 IDs × ${sizes.length} widths, 3 incidents, proof, replay, SIMOPS (max error ${worst} CSS px), keyboard, print/HTML, meter refusals and E3 restoration.`);
     console.log(`[ui-smoke] No console errors, external requests or analysis writes. ${captures.length} captures.`);
    }finally{await browser.close()}
  }finally{previewProc.kill('SIGTERM')}
}
runSmoke().catch(err=>{console.error('[ui-smoke] FAILED:',err);process.exit(1)});
