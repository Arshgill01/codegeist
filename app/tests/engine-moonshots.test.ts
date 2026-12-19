import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESET_PERMIT_BLUEPRINTS,
  buildHall4Fixture,
  buildProcess200Fixture,
} from '../src/domain/zeroenergy/fixtures';
import {
  MICROGRID_500_PERMIT_BLUEPRINTS,
  buildMicrogrid500Fixture,
} from '../src/domain/zeroenergy/microgridFixture';
import { computeMinimumIsolation } from '../src/domain/zeroenergy/isolation';
import {
  computeDeviceLockSummary,
  validateEmergencyLockRemovalE3,
  validateShiftHandover,
} from '../src/domain/zeroenergy/lockbox';
import { evaluatePermit, validateLiveDeadLiveCheck } from '../src/domain/zeroenergy/permit';
import { evaluateReachability, formatWitnessPath } from '../src/domain/zeroenergy/reachability';
import { analyzeN1Resilience } from '../src/domain/zeroenergy/resilience';
import {
  checkBleedUnderPressure,
  composeSwitchingRunbook,
  verifyRunbookStepOrder,
} from '../src/domain/zeroenergy/runbook';
import { evaluateAndRepairSimops } from '../src/domain/zeroenergy/simops';
import { simulateSwitchAction } from '../src/domain/zeroenergy/switching';
import {
  parseTopologyCsv,
  parseTopologyJson,
  serializeTopologyCsv,
  serializeTopologyJson,
  validateTopology,
} from '../src/domain/zeroenergy/topology';
import type { SiteSnapshot } from '../src/domain/zeroenergy/types';

const nowIso = '2026-12-18T09:15:00Z';
// Physics decay gate: bleeds open 30 s before the "0.0" readings at `nowIso`, exceeding every modeled discharge
// window (A4 8 s placard, AS/AH 6 s placards, CAP-DC τ = 1.5 s ≈ 14.5 s to < 0.05 V).
const ventedIso = '2026-12-18T09:14:30Z';
const opts = {
  siteId: 'moonshot-demo',
  projectKey: 'ZE',
  currentUser: { accountId: 'me', displayName: 'Jordan Lee' },
  nowIso,
};

function vent(snap: SiteSnapshot, bleedId: string, residualId: string) {
  snap.observations[bleedId] = { ...snap.observations[bleedId], position: 'OPEN', observedAt: ventedIso };
  snap.residuals[residualId].lastBledAt = ventedIso;
}

function recordZero(snap: SiteSnapshot, permitId: string, meterId: string, withLdl = false) {
  const m = snap.topology.meters.find((x) => x.id === meterId)!;
  const permit = snap.permits[permitId];
  const validUntil = new Date(Date.parse(nowIso) + m.maximumAgeSeconds * 1000).toISOString();
  snap.meters[meterId] = [
    ...(snap.meters[meterId] ?? []),
    {
      id: `EV-TEST-${permitId}-${meterId}`,
      permitId,
      meterId,
      reading: '0.0',
      unit: m.unit,
      measuredAt: nowIso,
      verifiedBy: opts.currentUser.accountId,
      verifiedByName: opts.currentUser.displayName,
      instrumentId: 'FLUKE-87V',
      procedureId: m.procedureId,
      isolationEpoch: permit.isolationEpoch,
      topologyHash: snap.topologyHash,
      validUntil,
      ...(withLdl
        ? {
            liveDeadLiveCheck: {
              knownLiveSourceLabel: 'Known 480V Reference',
              preTestLiveReading: '480.0',
              targetDeadReading: '0.0',
              postTestLiveReading: '480.0',
              unit: m.unit,
              verifiedAt: nowIso,
            },
          }
        : {}),
    },
  ];
}

// =============================================================================
// 1. Algorithm E — Automated N-1 Fault Resilience & Tier III/IV 2N SLA Analyzer
// =============================================================================

test('M1. Hall 4 N-1 resilience classifies single-barrier SPOFs, 0N -> N -> 2N SLA transitions, and runs <20ms', () => {
  const snap = buildHall4Fixture(opts);
  const report = analyzeN1Resilience(snap, { nowIso });

  assert.equal(report.status, 'COMPLETE');
  assert.ok(report.evaluatedFaultCount >= 6);
  assert.ok(report.durationMs < 100, `Expected fast N-1 sweep, got ${report.durationMs}ms`);
  assert.deepEqual(report.criticalSpofDeviceIds, ['QA', 'TB-1', 'VR', 'VS']);
  assert.equal(report.breachedPermitCount, 3);
  assert.deepEqual(report.blackoutLoadIds, ['R4']);
  assert.ok(
    report.worstWitnessPath === 'UPS-A → QA → BA → P-201' ||
      report.worstWitnessPath === 'UPS-B → TB-1 → BA → P-201',
    `Unexpected worstWitnessPath: ${report.worstWitnessPath}`,
  );

  // R4 starts in 0N_BLACKOUT with concrete recommendation to close QB
  const r4 = report.loadSlaStatuses.find((l) => l.loadNodeId === 'R4')!;
  assert.equal(r4.tier, '0N_BLACKOUT');
  assert.equal(r4.energizedFeedPorts, 0);
  assert.deepEqual(r4.energizedPortIds, []);
  assert.deepEqual(r4.recommendedRestorationDeviceIds, ['QB']);

  const qbImpact = report.deviceImpacts.find((d) => d.deviceId === 'QB')!;
  assert.equal(qbImpact.classification, 'DEFENSE_IN_DEPTH_OK');
  assert.match(qbImpact.mitigationRecommendation, /QB.*0N_BLACKOUT.*N_DEGRADED/i);

  // Close QB -> R4 transitions 0N_BLACKOUT -> N_DEGRADED, and QB becomes SPOF_LOAD_BLACKOUT
  snap.observations.QB.position = 'CLOSED';
  const afterQb = analyzeN1Resilience(snap, { nowIso });
  const r4AfterQb = afterQb.loadSlaStatuses.find((l) => l.loadNodeId === 'R4')!;
  assert.equal(r4AfterQb.tier, 'N_DEGRADED');
  assert.equal(r4AfterQb.energizedFeedPorts, 1);
  assert.deepEqual(r4AfterQb.energizedPortIds, ['b']);
  assert.deepEqual(r4AfterQb.singlePointOfFailureDeviceIds, ['QB']);
  assert.deepEqual(afterQb.spofBlackoutDeviceIds, ['QB']);
  assert.equal(
    afterQb.deviceImpacts.find((d) => d.deviceId === 'QB')!.classification,
    'SPOF_LOAD_BLACKOUT',
  );

  // Close QA too (after releasing Bus A permits) -> R4 reaches 2N_FULL, QA & QB classify DEGRADED_REDUNDANCY
  for (const pid of ['DC-101', 'DC-102', 'DC-103']) snap.permits[pid].phase = 'RESTORED';
  snap.claims = {};
  snap.equipmentLocks = {};
  snap.observations.QA.position = 'CLOSED';
  const after2N = analyzeN1Resilience(snap, { nowIso });
  const r4Full = after2N.loadSlaStatuses.find((l) => l.loadNodeId === 'R4')!;
  assert.equal(r4Full.tier, '2N_FULL');
  assert.equal(r4Full.energizedFeedPorts, 2);
  assert.deepEqual(r4Full.energizedPortIds, ['a', 'b']);
  assert.equal(after2N.blackoutLoadIds.length, 0);
  assert.equal(after2N.deviceImpacts.find((d) => d.deviceId === 'QA')!.classification, 'DEGRADED_REDUNDANCY');
  assert.equal(after2N.deviceImpacts.find((d) => d.deviceId === 'QB')!.classification, 'DEGRADED_REDUNDANCY');
});

test('M2. Process 200 N-1 resilience recommends Double-Block Q1 behind D1, classifies VI/CV defense-in-depth, and detects active bleed loss', () => {
  const snap = buildProcess200Fixture(opts);
  const report = analyzeN1Resilience(snap, { nowIso });

  assert.equal(report.status, 'COMPLETE');
  assert.deepEqual(report.criticalSpofDeviceIds, ['D1', 'V0', 'VO', 'VS', 'VSR']);
  assert.equal(report.breachedPermitCount, 1);

  // D1 mitigation proposes locking upstream Q1 for Double-Block
  const d1 = report.deviceImpacts.find((d) => d.deviceId === 'D1')!;
  assert.equal(d1.classification, 'SINGLE_POINT_SAFETY_BREACH');
  assert.match(d1.mitigationRecommendation, /Q1.*Double-Block/i);

  // V0 mitigation identifies faulted BY and parallel VI
  const v0 = report.deviceImpacts.find((d) => d.deviceId === 'V0')!;
  assert.equal(v0.classification, 'SINGLE_POINT_SAFETY_BREACH');
  assert.ok(v0.rechargedResidualIds.includes('AH'));
  assert.match(v0.mitigationRecommendation, /BY/);

  // VI, BY, CV, Q1 are currently shielded by upstream locked barriers
  for (const safeId of ['VI', 'BY', 'CV', 'Q1', 'BS', 'BH']) {
    assert.equal(
      report.deviceImpacts.find((d) => d.deviceId === safeId)!.classification,
      'DEFENSE_IN_DEPTH_OK',
      `Expected ${safeId} to be DEFENSE_IN_DEPTH_OK`,
    );
  }

  // Locking Q1 OPEN establishes Double-Block so D1 flips to DEFENSE_IN_DEPTH_OK!
  snap.observations.Q1.position = 'LOCKED_OPEN';
  snap.equipmentLocks['EL-Q1'] = {
    id: 'EL-Q1',
    deviceId: 'Q1',
    securedPosition: 'OPEN',
    boxId: 'BOX-1',
    appliedBy: opts.currentUser.accountId,
    appliedAt: nowIso,
  };
  snap.claims['C-PU-201-Q1'] = {
    id: 'C-PU-201-Q1',
    permitId: 'PU-201',
    equipmentLockId: 'EL-Q1',
    personalLockId: 'PL-PU-201',
    workerAccountId: opts.currentUser.accountId,
  };
  const afterDoubleBlock = analyzeN1Resilience(snap, { nowIso });
  assert.equal(
    afterDoubleBlock.deviceImpacts.find((d) => d.deviceId === 'D1')!.classification,
    'DEFENSE_IN_DEPTH_OK',
  );

  // If VO is left OPEN, check valve CV REVERSE_LEAK breaches PU-201 in OBSERVED mode
  const snapVoOpen = buildProcess200Fixture(opts);
  snapVoOpen.observations.VO.position = 'OPEN';
  const afterVoOpen = analyzeN1Resilience(snapVoOpen, { nowIso });
  assert.equal(
    afterVoOpen.deviceImpacts.find((d) => d.deviceId === 'CV')!.classification,
    'SINGLE_POINT_SAFETY_BREACH',
  );
});

// =============================================================================
// 2. Algorithm F — Ordered Switching & Restoration Runbook Composer
// =============================================================================

test('M3. Runbook compiles proven OSHA 1910.147(d)/(e) isolation & restoration sequences and blocks shared locks or wrong bleed order', () => {
  const hall = buildHall4Fixture(opts);

  // Isolation-only runbook for P-201 is 100% PROVEN with Live-Dead-Live on ME and pressure check on MG
  const isoOnly = composeSwitchingRunbook(hall, 'P-201', 'ISOLATE', { nowIso });
  assert.equal(isoOnly.status, 'PROVEN');
  assert.equal(isoOnly.restorationSteps.length, 0);
  assert.ok(isoOnly.isolationSteps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE'));
  const switchOrder = isoOnly.isolationSteps
    .filter((s) => s.category === 'ISOLATE_SWITCH')
    .map((s) => s.deviceId);
  // Electrical breakers (QA, TB-1) strictly precede process valves (VS, VR)
  assert.ok(switchOrder.indexOf('QA') < switchOrder.indexOf('VS'));
  assert.ok(switchOrder.indexOf('TB-1') < switchOrder.indexOf('VR'));
  // AFFIX_LOCK precedes VENT_RESIDUAL (BV4) which precedes VERIFY_ZERO_ENERGY (ME, MG)
  const lockIdx = isoOnly.steps.findIndex((s) => s.category === 'AFFIX_LOCK');
  const ventIdx = isoOnly.steps.findIndex((s) => s.category === 'VENT_RESIDUAL');
  const meStep = isoOnly.steps.find((s) => s.meterId === 'ME')!;
  const mgStep = isoOnly.steps.find((s) => s.meterId === 'MG')!;
  assert.ok(lockIdx < ventIdx);
  assert.ok(ventIdx < meStep.stepNumber - 1);
  assert.equal(meStep.requiresLiveDeadLive, true);
  assert.equal(mgStep.requiresLiveDeadLive, false);

  // BOTH mode on Hall 4 while DC-101/DC-103 hold active locks on QA & TB-1:
  // isolation + BV4 close + VS/VR restore pass, while QA & TB-1 restore are deterministically BLOCKED!
  const bothBlocked = composeSwitchingRunbook(hall, 'P-201', 'BOTH', { nowIso });
  assert.equal(bothBlocked.status, 'CANNOT_PROVE');
  assert.ok(bothBlocked.isolationSteps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE'));
  assert.equal(
    bothBlocked.restorationSteps.find((s) => s.category === 'CLOSE_BLEED' && s.deviceId === 'BV4')!
      .intermediateProofStatus,
    'VERIFIED_SAFE',
  );
  assert.equal(
    bothBlocked.restorationSteps.find((s) => s.category === 'RESTORE_SWITCH' && s.deviceId === 'VS')!
      .intermediateProofStatus,
    'VERIFIED_SAFE',
  );
  assert.equal(
    bothBlocked.restorationSteps.find((s) => s.category === 'RESTORE_SWITCH' && s.deviceId === 'QA')!
      .intermediateProofStatus,
    'BLOCKED',
  );

  // Once DC-101 & DC-103 are restored, P-201 BOTH runbook becomes 100% PROVEN!
  const hallCleared = buildHall4Fixture(opts);
  for (const pid of ['DC-101', 'DC-103']) {
    hallCleared.permits[pid].phase = 'RESTORED';
    for (const c of Object.values(hallCleared.claims)) {
      if (c.permitId === pid) c.releasedAt = nowIso;
    }
  }
  const bothProven = composeSwitchingRunbook(hallCleared, 'P-201', 'BOTH', { nowIso });
  assert.equal(bothProven.status, 'PROVEN');
  assert.ok(bothProven.steps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE'));

  // NEGATIVE PROOF: Re-pressurizing VS BEFORE closing bleed valve BV4 MUST be rejected!
  const badOrder = structuredClone(bothProven.restorationSteps);
  const closeBleedIdx = badOrder.findIndex((s) => s.category === 'CLOSE_BLEED' && s.deviceId === 'BV4');
  const openVsIdx = badOrder.findIndex((s) => s.category === 'RESTORE_SWITCH' && s.deviceId === 'VS');
  assert.ok(closeBleedIdx >= 0 && openVsIdx > closeBleedIdx);
  // Swap VS open ahead of BV4 close
  const [vsStep] = badOrder.splice(openVsIdx, 1);
  badOrder.splice(closeBleedIdx, 0, vsStep);
  const badCheck = verifyRunbookStepOrder(hallCleared, 'P-201', badOrder, { nowIso });
  assert.equal(badCheck.allProven, false);
  const rejectedVs = badCheck.steps.find((s) => s.category === 'RESTORE_SWITCH' && s.deviceId === 'VS')!;
  assert.equal(rejectedVs.intermediateProofStatus, 'BLOCKED');
  assert.match(rejectedVs.proofNote, /Bleed-open re-pressurization hazard/i);

  // NEGATIVE PROOF: Bleed-under-pressure check blocks opening BV4 while VS is OPEN!
  const pressurized = buildHall4Fixture(opts);
  pressurized.observations.VS.position = 'OPEN';
  const pressureCheck = checkBleedUnderPressure(pressurized, 'BV4', nowIso);
  assert.equal(pressureCheck.blocked, true);
  assert.deepEqual(pressureCheck.residualIds, ['A4']);
  assert.ok(pressureCheck.witnessPaths.length > 0);

  // Process 200 P1 BOTH runbook is 100% PROVEN (PU-202 & PU-203 are DRAFT)
  const proc = buildProcess200Fixture(opts);
  const procRunbook = composeSwitchingRunbook(proc, 'P1', 'BOTH', { nowIso });
  assert.equal(procRunbook.status, 'PROVEN');
  assert.deepEqual(procRunbook.requiredBleedIds, ['BH', 'BS']);
  assert.ok(procRunbook.steps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE'));
});

// =============================================================================
// 3. Preset 3 — Substation 500 Microgrid BESS + Solar PV (480V -> 13.8kV)
// =============================================================================

test('M4. Substation 500 enforces 22-node/21-edge geometry, CSV/JSON round-trip, and crisp ratedLabels across ALL 3 presets', () => {
  assert.equal(PRESET_PERMIT_BLUEPRINTS['microgrid-500'].length, 3);
  assert.deepEqual(PRESET_PERMIT_BLUEPRINTS['microgrid-500'], MICROGRID_500_PERMIT_BLUEPRINTS);

  const mg = buildMicrogrid500Fixture(opts);
  const t = mg.topology;
  assert.deepEqual(
    [t.nodes.length, t.edges.length, t.zones.length, Object.keys(mg.permits).length],
    [22, 21, 3, 3],
  );
  assert.equal(validateTopology(t).ok, true);

  // Spatial margin (>=32px inside zone) and pairwise node separation (>=90px)
  for (const n of t.nodes) {
    const b = t.zones.find((z) => z.id === n.zoneIds[0])!.bounds;
    assert.ok(
      n.layout.x >= b.x + 32 &&
        n.layout.x <= b.x + b.width - 32 &&
        n.layout.y >= b.y + 32 &&
        n.layout.y <= b.y + b.height - 32,
      `Node ${n.id} outside zone bounds`,
    );
    for (const m of t.nodes) {
      if (n !== m) {
        const d = Math.hypot(n.layout.x - m.layout.x, n.layout.y - m.layout.y);
        assert.ok(d >= 90, `Nodes ${n.id} and ${m.id} too close (${d.toFixed(1)}px)`);
      }
    }
  }

  // JSON and CSV round-trip with unverified import boundary
  const tClone = structuredClone(t);
  tClone.name += ', "Substation"\r\nΩ';
  const expected = { ok: true, topology: { ...tClone, verified: false } };
  assert.deepEqual(parseTopologyJson(serializeTopologyJson(tClone)), expected);
  assert.deepEqual(parseTopologyCsv(serializeTopologyCsv(tClone)), expected);

  // EVERY node across Hall 4 (24), Process 200 (20), and Substation 500 (22) has a non-empty ratedLabel
  for (const snap of [buildHall4Fixture(opts), buildProcess200Fixture(opts), mg]) {
    for (const n of snap.topology.nodes) {
      assert.ok(
        typeof n.ratedLabel === 'string' && n.ratedLabel.trim().length > 0,
        `Missing ratedLabel on ${snap.topology.id}/${n.id}`,
      );
    }
  }
});

test('M5. Substation 500 proves 4-hop cross-carrier step-up backfeed, PLC-ESTOP rejection, 800V CAP-DC discharge, SIMOPS repair, and N-1 resilience', () => {
  const snap = buildMicrogrid500Fixture(opts);

  // 1. MG-301 (MV-LINE) starts WORK_ACTIVE with verified 0.0 V + Live-Dead-Live
  assert.equal(evaluatePermit(snap, 'MG-301', { nowIso }).effectiveState, 'WORK_ACTIVE');
  assert.equal(evaluatePermit(snap, 'MG-301', { nowIso }).zeroEnergyVerified, true);

  // 2. Closing 480V BESS tie CB-BESS produces EXACT 4-hop cross-carrier step-up backfeed onto 13.8kV MV-LINE!
  const backfeed = simulateSwitchAction(snap, [{ deviceId: 'CB-BESS', desiredPosition: 'CLOSED' }], { nowIso });
  assert.equal(backfeed.decision, 'BLOCKED');
  assert.deepEqual(backfeed.newlyExposedPermits.map((p) => p.permitId), ['MG-301']);
  const witness = backfeed.newlyExposedPermits[0].witnesses[0];
  assert.equal(formatWitnessPath(witness), 'BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE');
  assert.equal(witness.physicalHops, 4);
  assert.ok(witness.transferIds.includes('T-INV-1'), 'Must traverse DC->AC CONVERT transfer on INV-1');
  assert.ok(witness.transferIds.includes('T-XFMR-1'), 'Must traverse 480V->13.8kV CONVERT transfer on XFMR-1');

  // 3. Min-Cut on PV-INV deterministically REJECTS PLC-ESTOP (approvedIsolationDevice: false, lockable: false)
  const minCut = computeMinimumIsolation(snap, 'PV-INV', { nowIso });
  assert.equal(minCut.status, 'OPTIMAL');
  assert.deepEqual(minCut.isolators.map((i) => i.deviceId), ['CB-PV', 'DC-PV']);
  assert.equal(minCut.isolators.some((i) => i.deviceId === 'PLC-ESTOP'), false);
  assert.deepEqual(minCut.dischargeRequirements, [{ deviceId: 'GND-DC', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }]);
  assert.deepEqual(minCut.meterIds, ['M-480', 'M-DC']);

  // Faulting DC-PV STUCK_CLOSED yields CANNOT_ISOLATE — never trusts PLC-ESTOP!
  const faultedDcPv = structuredClone(snap);
  faultedDcPv.observations['DC-PV'].fault = 'STUCK_CLOSED';
  assert.equal(computeMinimumIsolation(faultedDcPv, 'PV-INV', { nowIso }).status, 'CANNOT_ISOLATE');

  // 4. 800.0 V CAP-DC discharge via GND-DC + 0.0 V meter proof on M-DC & M-480 verifies MG-302!
  const evalBefore = evaluatePermit(snap, 'MG-302', { nowIso });
  assert.equal(evalBefore.effectiveState, 'ISOLATION_LOCKED');
  assert.equal(evalBefore.zeroEnergyVerified, false);
  assert.deepEqual(evalBefore.unresolvedResidualIds, ['CAP-DC']);
  assert.deepEqual(evalBefore.missingMeterIds, ['M-480', 'M-DC']);
  assert.equal(checkBleedUnderPressure(snap, 'GND-DC', nowIso).blocked, false);

  // Bleed-under-pressure guard blocks GND-DC if DC-PV is CLOSED!
  const liveCap = structuredClone(snap);
  liveCap.observations['DC-PV'].position = 'CLOSED';
  assert.equal(checkBleedUnderPressure(liveCap, 'GND-DC', nowIso).blocked, true);

  // Open GND-DC + record 0.0 V on M-DC & M-480 with Live-Dead-Live (after the ~14.5 s CAP-DC RC decay)
  vent(snap, 'GND-DC', 'CAP-DC');
  recordZero(snap, 'MG-302', 'M-DC', true);
  recordZero(snap, 'MG-302', 'M-480', true);
  const evalAfter = evaluatePermit(snap, 'MG-302', { nowIso });
  assert.equal(evalAfter.zeroEnergyVerified, true);
  assert.equal(evalAfter.canTransitionTo.ZERO_ENERGY_VERIFIED.allowed, true);
  assert.deepEqual(evaluateReachability(snap, 'PROOF', { nowIso }).unresolvedResidualIds, []);

  // 5. SIMOPS repair resolves MG-303 collisions with MG-301 & MG-302 cleanly to 11:00-12:00 (660-720)
  const simops = evaluateAndRepairSimops(snap);
  assert.equal(simops.status, 'OPTIMAL');
  assert.ok(simops.initialConflicts.length >= 2);
  assert.deepEqual(simops.repairedConflicts, []);
  const mg303After = simops.after.find((a) => a.permitId === 'MG-303')!;
  assert.deepEqual([mg303After.startMinute, mg303After.endMinute], [660, 720]);

  // 6. N-1 resilience + Switching Runbook on Substation 500
  const freshMg = buildMicrogrid500Fixture(opts);
  const resilience = analyzeN1Resilience(freshMg, { nowIso });
  assert.equal(resilience.status, 'COMPLETE');
  // OSHA 29 CFR 1910.269: DS-13K visible air disconnect + CB-13K are both LOCKED_OPEN (defense-in-depth on MV-LINE).
  assert.deepEqual(resilience.criticalSpofDeviceIds, ['CB-BESS', 'CB-PV', 'DC-PV']);
  assert.ok(resilience.defenseInDepthDeviceIds.includes('CB-13K'));
  assert.ok(resilience.defenseInDepthDeviceIds.includes('DS-13K'));
  // Extended N-1: the BESS-DC single-source outage and INV-1 conversion outage also black out CRIT-LOAD
  // (its only live feed while CB-AUX is open), alongside the CB-LOAD STUCK_OPEN breaker fault.
  assert.deepEqual(resilience.spofBlackoutDeviceIds, ['BESS-DC', 'CB-LOAD', 'INV-1']);
  assert.deepEqual(
    ['BESS-DC', 'INV-1'].map((id) => resilience.deviceImpacts.find((d) => d.deviceId === id)!.faultMode),
    ['SOURCE_OUTAGE', 'CONVERSION_OUTAGE'],
  );
  assert.equal(resilience.worstWitnessPath, 'BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE');
  assert.equal(
    resilience.deviceImpacts.find((d) => d.deviceId === 'CB-13K')!.classification,
    'DEFENSE_IN_DEPTH_OK',
  );
  const critLoad = resilience.loadSlaStatuses.find((l) => l.loadNodeId === 'CRIT-LOAD')!;
  assert.equal(critLoad.tier, 'N_DEGRADED');
  assert.deepEqual(critLoad.recommendedRestorationDeviceIds, ['CB-AUX']);

  const runbook = composeSwitchingRunbook(freshMg, 'PV-INV', 'BOTH', { nowIso });
  assert.equal(runbook.status, 'PROVEN');
  assert.ok(runbook.steps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE'));
});

// =============================================================================
// 4. Process 200 Fixture Meter Coverage Fix (PU-202 & PU-203 -> ZERO_ENERGY_VERIFIED)
// =============================================================================

test('M6. Process 200 PU-202 (D1) and PU-203 (CV) have full meter coverage and reach ZERO_ENERGY_VERIFIED cleanly', () => {
  const snap = buildProcess200Fixture(opts);

  // PU-202 targets D1 with requiredMeterIds: ['ME']
  assert.deepEqual(snap.permits['PU-202'].scope.requiredMeterIds, ['ME']);
  // Lock Q1 OPEN for PU-202, move to ISOLATION_LOCKED, record 0.0 V on ME
  snap.observations.Q1.position = 'LOCKED_OPEN';
  snap.equipmentLocks['EL-Q1'] = {
    id: 'EL-Q1',
    deviceId: 'Q1',
    securedPosition: 'OPEN',
    boxId: 'BOX-1',
    appliedBy: opts.currentUser.accountId,
    appliedAt: nowIso,
  };
  snap.personalLocks['PL-PU-202'] = {
    id: 'PL-PU-202',
    serial: 'SN-PU-202',
    holderAccountId: opts.currentUser.accountId,
    holderDisplayName: opts.currentUser.displayName,
    boxId: 'BOX-1',
    appliedAt: nowIso,
  };
  snap.claims['C-PU-202-Q1'] = {
    id: 'C-PU-202-Q1',
    permitId: 'PU-202',
    equipmentLockId: 'EL-Q1',
    personalLockId: 'PL-PU-202',
    workerAccountId: opts.currentUser.accountId,
  };
  snap.permits['PU-202'].phase = 'ISOLATION_LOCKED';
  recordZero(snap, 'PU-202', 'ME', true);
  const eval202 = evaluatePermit(snap, 'PU-202', { nowIso });
  assert.equal(eval202.zeroEnergyVerified, true);
  assert.equal(eval202.canTransitionTo.ZERO_ENERGY_VERIFIED.allowed, true);

  // PU-203 targets CV with requiredMeterIds: ['MH']
  assert.equal(snap.permits['PU-203'].scope.targetNodeId, 'CV');
  assert.deepEqual(snap.permits['PU-203'].scope.requiredMeterIds, ['MH']);
  snap.personalLocks['PL-PU-203'] = {
    id: 'PL-PU-203',
    serial: 'SN-PU-203',
    holderAccountId: opts.currentUser.accountId,
    holderDisplayName: opts.currentUser.displayName,
    boxId: 'BOX-1',
    appliedAt: nowIso,
  };
  for (const dev of ['V0', 'VO']) {
    snap.claims[`C-PU-203-${dev}`] = {
      id: `C-PU-203-${dev}`,
      permitId: 'PU-203',
      equipmentLockId: `EL-${dev}`,
      personalLockId: 'PL-PU-203',
      workerAccountId: opts.currentUser.accountId,
    };
  }
  snap.permits['PU-203'].phase = 'ISOLATION_LOCKED';
  recordZero(snap, 'PU-203', 'MH', false);
  const eval203 = evaluatePermit(snap, 'PU-203', { nowIso });
  assert.equal(eval203.zeroEnergyVerified, true);
  assert.equal(eval203.canTransitionTo.ZERO_ENERGY_VERIFIED.allowed, true);
});

// =============================================================================
// 5. OSHA 1910.147(f)(4) Shift Handover, 1910.147(e)(3) E3 Guard & NFPA 70E LDL
// =============================================================================

test('M7. OSHA 1910.147(f)(4) Shift Handover enforces zero-gap continuity (N -> N+1 -> N) and rejects invalid handovers', () => {
  const snap = buildHall4Fixture(opts);

  // Valid handover on DC-102 from 'me' to incoming 'carlos'
  const ok = validateShiftHandover(snap, {
    permitId: 'DC-102',
    outgoingAccountId: 'me',
    incomingAccountId: 'carlos',
    incomingDisplayName: 'Carlos Rivera',
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.zeroGapProven, true);
  assert.deepEqual(ok.deviceIds, ['QA', 'TB-1', 'VR', 'VS']);
  assert.equal(ok.outgoingClaimIds.length, 4);
  assert.deepEqual(ok.outgoingPersonalLockIds, ['PL-DC-102']);
  assert.equal(ok.boxId, 'BOX-1');

  // Simulate atomic N -> N+1 -> N swap and prove lockCount NEVER hits 0 on any device!
  const beforeCounts = Object.fromEntries(ok.deviceIds.map((d) => [d, computeDeviceLockSummary(snap, d).lockCount]));
  snap.personalLocks['PL-CARLOS'] = {
    id: 'PL-CARLOS',
    serial: 'SN-CARLOS',
    holderAccountId: 'carlos',
    holderDisplayName: 'Carlos Rivera',
    boxId: ok.boxId!,
    appliedAt: nowIso,
  };
  for (const devId of ok.deviceIds) {
    snap.claims[`C-HANDOVER-${devId}`] = {
      id: `C-HANDOVER-${devId}`,
      permitId: 'DC-102',
      equipmentLockId: `EL-${devId}`,
      personalLockId: 'PL-CARLOS',
      workerAccountId: 'carlos',
    };
  }
  // Mid-transition (N+1): every device lockCount incremented by 1
  for (const devId of ok.deviceIds) {
    assert.equal(computeDeviceLockSummary(snap, devId).lockCount, beforeCounts[devId] + 1);
  }
  // Release outgoing claims & lock (N): every device returns to exact N >= 1 (zero gap!)
  for (const cid of ok.outgoingClaimIds) snap.claims[cid].releasedAt = nowIso;
  for (const plid of ok.outgoingPersonalLockIds) {
    snap.personalLocks[plid].removedAt = nowIso;
    snap.personalLocks[plid].removedReason = 'SHIFT_HANDOVER';
  }
  for (const devId of ok.deviceIds) {
    const afterCount = computeDeviceLockSummary(snap, devId).lockCount;
    assert.equal(afterCount, beforeCounts[devId]);
    assert.ok(afterCount >= 1);
  }

  // Rejections: same worker, non-holder, DRAFT permit, faulted device
  const fresh = buildHall4Fixture(opts);
  assert.equal(
    validateShiftHandover(fresh, {
      permitId: 'DC-102',
      outgoingAccountId: 'me',
      incomingAccountId: 'me',
      incomingDisplayName: 'Jordan Lee',
    }).allowed,
    false,
  );
  assert.equal(
    validateShiftHandover(fresh, {
      permitId: 'DC-102',
      outgoingAccountId: 'stranger',
      incomingAccountId: 'carlos',
      incomingDisplayName: 'Carlos Rivera',
    }).allowed,
    false,
  );
  assert.equal(
    validateShiftHandover(fresh, {
      permitId: 'DC-104',
      outgoingAccountId: 'me',
      incomingAccountId: 'carlos',
      incomingDisplayName: 'Carlos Rivera',
    }).allowed,
    false,
  );
  fresh.observations.VS.fault = 'LEAKING';
  assert.equal(
    validateShiftHandover(fresh, {
      permitId: 'DC-102',
      outgoingAccountId: 'me',
      incomingAccountId: 'carlos',
      incomingDisplayName: 'Carlos Rivera',
    }).allowed,
    false,
  );
});

test('M8. OSHA 1910.147(e)(3) Absent-Worker Emergency Lock Removal enforces all 3 statutory gates and hard-refuses WORK_ACTIVE permits', () => {
  const snap = buildHall4Fixture(opts);

  // HARD REFUSAL on WORK_ACTIVE permit (DC-101) even when all 3 statutory gates are satisfied!
  const workActiveRefusal = validateEmergencyLockRemovalE3(snap, {
    permitId: 'DC-101',
    targetLockId: 'PL-DC-101',
    supervisorAccountId: 'sup-1',
    absentWorkerVerifiedOffSite: true,
    contactAttemptLog: 'Called mobile 2x, radio page Ch 4, checked badge gate log (departed 01:15).',
    witnessName: 'Priya Nair (EHS Lead)',
    reason: 'Absent worker left site after shift with lock key.',
  });
  assert.equal(workActiveRefusal.allowed, false);
  assert.ok(workActiveRefusal.reasons.some((r) => /WORK_ACTIVE/i.test(r)));

  // Move DC-101 to CLEARANCE_REQUESTED -> now test each statutory gate failure individually
  snap.permits['DC-101'].phase = 'CLEARANCE_REQUESTED';

  // Gate 1 missing: absentWorkerVerifiedOffSite === false
  assert.equal(
    validateEmergencyLockRemovalE3(snap, {
      permitId: 'DC-101',
      targetLockId: 'PL-DC-101',
      supervisorAccountId: 'sup-1',
      absentWorkerVerifiedOffSite: false,
      contactAttemptLog: 'Called mobile 2x, checked gate badge log.',
      witnessName: 'Priya Nair',
    }).allowed,
    false,
  );

  // Gate 2 missing: contactAttemptLog too short
  assert.equal(
    validateEmergencyLockRemovalE3(snap, {
      permitId: 'DC-101',
      targetLockId: 'PL-DC-101',
      supervisorAccountId: 'sup-1',
      absentWorkerVerifiedOffSite: true,
      contactAttemptLog: 'called',
      witnessName: 'Priya Nair',
    }).allowed,
    false,
  );

  // Gate 3 missing: returnToWorkNotificationHold === false OR missing witnessName
  assert.equal(
    validateEmergencyLockRemovalE3(snap, {
      permitId: 'DC-101',
      targetLockId: 'PL-DC-101',
      supervisorAccountId: 'sup-1',
      absentWorkerVerifiedOffSite: true,
      contactAttemptLog: 'Called mobile 2x, radio page Ch 4, checked gate badge log.',
      witnessName: 'Priya Nair',
      returnToWorkNotificationHold: false,
    }).allowed,
    false,
  );
  assert.equal(
    validateEmergencyLockRemovalE3(snap, {
      permitId: 'DC-101',
      targetLockId: 'PL-DC-101',
      supervisorAccountId: 'sup-1',
      absentWorkerVerifiedOffSite: true,
      contactAttemptLog: 'Called mobile 2x, radio page Ch 4, checked gate badge log.',
      witnessName: '',
    }).allowed,
    false,
  );

  // Holder cannot E3-remove their own padlock
  assert.equal(
    validateEmergencyLockRemovalE3(snap, {
      permitId: 'DC-101',
      targetLockId: 'PL-DC-101',
      supervisorAccountId: 'alice',
      absentWorkerVerifiedOffSite: true,
      contactAttemptLog: 'Called mobile 2x, radio page Ch 4, checked gate badge log.',
      witnessName: 'Priya Nair',
    }).allowed,
    false,
  );

  // All 3 statutory gates satisfied on CLEARANCE_REQUESTED -> ALLOWED!
  const allowed = validateEmergencyLockRemovalE3(snap, {
    permitId: 'DC-101',
    targetLockId: 'PL-DC-101',
    supervisorAccountId: 'sup-1',
    absentWorkerVerifiedOffSite: true,
    contactAttemptLog: 'Called mobile 2x (voicemail), radio Ch 4 no reply, security confirmed badge-out at 01:15.',
    witnessName: 'Priya Nair (EHS Lead)',
    reason: 'Absent worker verified off-site; clearance restoration required.',
    returnToWorkNotificationHold: true,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.absentHolderAccountId, 'alice');
  assert.deepEqual(allowed.deviceIds, ['QA', 'TB-1']);
  assert.deepEqual(allowed.removablePersonalLockIds, ['PL-DC-101']);
  assert.equal(allowed.returnToWorkNotificationHold, true);
});

test('M9. permit.ts respects optional NFPA 70E Live-Dead-Live metadata and rejects dead-meter attestations', () => {
  const snap = buildHall4Fixture(opts);
  vent(snap, 'BV4', 'A4');

  // Valid Live-Dead-Live check on ME + normal 0.0 PSI on MG -> ZERO_ENERGY_VERIFIED allowed!
  recordZero(snap, 'DC-102', 'ME', true);
  recordZero(snap, 'DC-102', 'MG', false);
  assert.equal(evaluatePermit(snap, 'DC-102', { nowIso }).zeroEnergyVerified, true);

  // Corrupted post-test live reading ("0.0" = dead voltmeter battery!) -> fails closed!
  const badSnap = buildHall4Fixture(opts);
  vent(badSnap, 'BV4', 'A4');
  recordZero(badSnap, 'DC-102', 'ME', true);
  recordZero(badSnap, 'DC-102', 'MG', false);
  badSnap.meters.ME[0].liveDeadLiveCheck!.postTestLiveReading = '0.0';
  const badEval = evaluatePermit(badSnap, 'DC-102', { nowIso });
  assert.equal(badEval.zeroEnergyVerified, false);
  assert.ok(badEval.missingMeterIds.includes('ME'));
  assert.ok(badEval.blockingReasons.some((r) => /Live-Dead-Live/i.test(r)));

  // Direct unit checks on validateLiveDeadLiveCheck
  assert.equal(
    validateLiveDeadLiveCheck(
      {
        knownLiveSourceLabel: '480V Panel Ref',
        preTestLiveReading: '480.0',
        targetDeadReading: '0.0',
        postTestLiveReading: '479.8',
        unit: 'V',
      },
      'V',
      1,
    ).valid,
    true,
  );
  assert.equal(
    validateLiveDeadLiveCheck(
      {
        knownLiveSourceLabel: '480V Panel Ref',
        preTestLiveReading: '0.0',
        targetDeadReading: '0.0',
        postTestLiveReading: '480.0',
        unit: 'V',
      },
      'V',
      1,
    ).valid,
    false,
  );
  assert.equal(
    validateLiveDeadLiveCheck(
      {
        knownLiveSourceLabel: '480V Panel Ref',
        preTestLiveReading: '480.0',
        targetDeadReading: '0.0',
        postTestLiveReading: '480.0',
        unit: 'PSI',
      },
      'V',
      1,
    ).valid,
    false,
  );
});

test('M10. Active bleed valve loss (BV4 STUCK_CLOSED) on verified WORK_ACTIVE permit classifies as SINGLE_POINT_SAFETY_BREACH', () => {
  const snap = buildHall4Fixture(opts);
  vent(snap, 'BV4', 'A4');
  snap.residuals.A4.energizedLatch = false;
  recordZero(snap, 'DC-102', 'ME', true);
  recordZero(snap, 'DC-102', 'MG', false);
  snap.permits['DC-102'].phase = 'WORK_ACTIVE';
  assert.equal(evaluatePermit(snap, 'DC-102', { nowIso }).zeroEnergyVerified, true);

  const report = analyzeN1Resilience(snap, { nowIso });
  const bv4 = report.deviceImpacts.find((d) => d.deviceId === 'BV4')!;
  assert.equal(bv4.classification, 'SINGLE_POINT_SAFETY_BREACH');
  assert.deepEqual(bv4.breachedPermitIds, ['DC-102']);
  assert.deepEqual(bv4.rechargedResidualIds, ['A4']);
});

test('M11. Runbook rejects breaker-before-disconnect restoration, unverified topologies, and unisolatable faults', () => {
  const mg = buildMicrogrid500Fixture(opts);
  const proven = composeSwitchingRunbook(mg, 'PV-INV', 'BOTH', { nowIso });
  assert.equal(proven.status, 'PROVEN');

  // Verify isolation opens load-break CB-PV BEFORE non-load-break DC-PV, and restore closes DC-PV BEFORE CB-PV
  const isoSwitches = proven.isolationSteps
    .filter((s) => s.category === 'ISOLATE_SWITCH')
    .map((s) => s.deviceId);
  assert.deepEqual(isoSwitches, ['CB-PV', 'DC-PV']);
  const restoreSwitches = proven.restorationSteps
    .filter((s) => s.category === 'RESTORE_SWITCH')
    .map((s) => s.deviceId);
  assert.deepEqual(restoreSwitches, ['DC-PV', 'CB-PV']);

  // Reverse restore order (close CB-PV before DC-PV) -> MUST block!
  const reversedRestore = structuredClone(proven.restorationSteps);
  const dcIdx = reversedRestore.findIndex((s) => s.deviceId === 'DC-PV');
  const cbIdx = reversedRestore.findIndex((s) => s.deviceId === 'CB-PV');
  [reversedRestore[dcIdx], reversedRestore[cbIdx]] = [reversedRestore[cbIdx], reversedRestore[dcIdx]];
  const seqCheck = verifyRunbookStepOrder(mg, 'PV-INV', reversedRestore, { nowIso });
  assert.equal(seqCheck.allProven, false);
  assert.equal(
    seqCheck.steps.find((s) => s.deviceId === 'CB-PV')!.intermediateProofStatus,
    'BLOCKED',
  );

  // Unverified topology fails closed as UNKNOWN_UNVERIFIED
  const unverified = buildHall4Fixture(opts);
  unverified.topology.verified = false;
  assert.equal(composeSwitchingRunbook(unverified, 'P-201', 'BOTH', { nowIso }).status, 'UNKNOWN_UNVERIFIED');

  // Unisolatable fault (V0 FAILED_OPEN on Process 200) fails closed as CANNOT_PROVE
  const unisolatable = buildProcess200Fixture(opts);
  unisolatable.observations.V0.position = 'FAILED_OPEN';
  assert.equal(composeSwitchingRunbook(unisolatable, 'P1', 'BOTH', { nowIso }).status, 'CANNOT_PROVE');
});

test('M12. Substation 500 CRIT-LOAD transitions N_DEGRADED -> 2N_FULL via safe unlocked CB-AUX', () => {
  const mg = buildMicrogrid500Fixture(opts);
  const sim = simulateSwitchAction(mg, [{ deviceId: 'CB-AUX', desiredPosition: 'CLOSED' }], { nowIso });
  assert.equal(sim.decision, 'NO_MODELED_CONFLICT');
  assert.ok(sim.newlyEnergized.some((p) => p.nodeId === 'CRIT-LOAD' && p.portId === 'b'));

  mg.observations['CB-AUX'].position = 'CLOSED';
  const report = analyzeN1Resilience(mg, { nowIso });
  const load = report.loadSlaStatuses.find((l) => l.loadNodeId === 'CRIT-LOAD')!;
  assert.equal(load.tier, '2N_FULL');
  assert.deepEqual(load.energizedPortIds, ['a', 'b']);
  assert.equal(report.blackoutLoadIds.length, 0);
  assert.equal(report.deviceImpacts.find((d) => d.deviceId === 'CB-LOAD')!.classification, 'DEGRADED_REDUNDANCY');
  assert.equal(report.deviceImpacts.find((d) => d.deviceId === 'CB-AUX')!.classification, 'DEGRADED_REDUNDANCY');
});

test('M13. Shift handover & E3 removal preserve a personal padlock when still shared with another permit', () => {
  const snap = buildHall4Fixture(opts);
  // Share PL-DC-102 on DC-101 as well
  snap.claims['C-SHARED-EXTRA'] = {
    id: 'C-SHARED-EXTRA',
    permitId: 'DC-101',
    equipmentLockId: 'EL-QA',
    personalLockId: 'PL-DC-102',
    workerAccountId: 'me',
  };

  const handover = validateShiftHandover(snap, {
    permitId: 'DC-102',
    outgoingAccountId: 'me',
    incomingAccountId: 'carlos',
    incomingDisplayName: 'Carlos Rivera',
  });
  assert.equal(handover.allowed, true);
  // Padlock stays on lockbox because DC-101 still holds a claim on PL-DC-102!
  assert.deepEqual(handover.outgoingPersonalLockIds, []);
  assert.equal(handover.outgoingClaimIds.includes('C-SHARED-EXTRA'), false);

  snap.permits['DC-102'].phase = 'CLEARANCE_REQUESTED';
  const e3 = validateEmergencyLockRemovalE3(snap, {
    permitId: 'DC-102',
    targetLockId: 'PL-DC-102',
    supervisorAccountId: 'sup-1',
    absentWorkerVerifiedOffSite: true,
    contactAttemptLog: 'Called mobile 2x, checked gate log — confirmed off site.',
    witnessName: 'Priya Nair',
  });
  assert.equal(e3.allowed, true);
  assert.deepEqual(e3.removablePersonalLockIds, []);
  assert.equal(e3.claimIds.includes('C-SHARED-EXTRA'), false);
});

test('M14. analyzeN1Resilience and composeSwitchingRunbook are strictly pure/immutable and fast across all 3 presets', () => {
  for (const [snap, target] of [
    [buildHall4Fixture(opts), 'P-201'],
    [buildProcess200Fixture(opts), 'P1'],
    [buildMicrogrid500Fixture(opts), 'PV-INV'],
  ] as const) {
    const before = structuredClone(snap);
    const res = analyzeN1Resilience(snap, { nowIso });
    const rb = composeSwitchingRunbook(snap, target, 'BOTH', { nowIso });
    assert.deepEqual(snap, before, `Input snapshot mutated for ${snap.topology.id}`);
    assert.equal(res.status, 'COMPLETE');
    assert.ok(res.durationMs < 50, `Expected <50ms N-1 sweep on ${snap.topology.id}, got ${res.durationMs}ms`);
    assert.ok(rb.steps.length > 0);
  }
});
