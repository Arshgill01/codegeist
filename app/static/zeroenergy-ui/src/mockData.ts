import type {
  AuditEventBody,
  AuditEventRecord,
  AuditEventType,
  EmergencyLockRemovalRecord,
  Id,
  LedgerVerificationResult,
  Permit,
  ReplayFrameDelta,
  ShiftHandoverRecord,
  SiteSnapshot,
  StagedRemediationDraft,
  Topology,


} from '../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  CleanupSiteResponse,
  ExportTopologyResponse,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
  ReplayFramePayload,
  ResolverMethodMap,
  ResolverMethodName,
  ResolverResponse,
  SeedPresetResponse,
  SiteHeadStatusResponse,
  SiteSummary,
  SiteViewPayload,
} from '../../../src/handlers/resolverContract';

import { canonicalJsonBrowser, sha256HexBrowser, GENESIS_HASH, isExactZeroReading } from './utils/cryptoAndFormat';
import { buildHall4Fixture, buildProcess200Fixture } from '../../../src/domain/zeroenergy/fixtures';
import { buildMicrogrid500Fixture } from '../../../src/domain/zeroenergy/microgridFixture';
import { evaluateReachability as computeMockReachability, residualDecayStatuses, implausibleZeroResidual, invalidateExposedEvidence } from '../../../src/domain/zeroenergy/reachability';
import { computeAllDeviceLocks as buildDeviceLocks, validatePersonalLockRelease, pendingReturnToWorkHolds } from '../../../src/domain/zeroenergy/lockbox';
import {parseCanonicalDecimal} from '../../../src/domain/zeroenergy/validation';
import { evaluateAllPermits,validateLiveDeadLiveCheck } from '../../../src/domain/zeroenergy/permit';
import { computeMinimumIsolation } from '../../../src/domain/zeroenergy/isolation';
import { evaluateAndRepairSimops } from '../../../src/domain/zeroenergy/simops';
import { simulateSwitchAction } from '../../../src/domain/zeroenergy/switching';
import { analyzeN1Resilience } from '../../../src/domain/zeroenergy/resilience';
import { checkBleedUnderPressure, composeSwitchingRunbook } from '../../../src/domain/zeroenergy/runbook';
import { computeTopologyHash, parseTopologyCsv, parseTopologyJson, serializeTopologyCsv } from '../../../src/domain/zeroenergy/topology';

const CURRENT_USER = {
  accountId: 'user-lead-operator',
  displayName: 'Jordan Vance (You)',
};

interface MockSiteRecord {
  snapshot: SiteSnapshot;
  stagedDrafts: StagedRemediationDraft[];
  events: AuditEventRecord[];
  simopsCommitted: boolean;
  snapshotsBySequence?: Record<number, SiteSnapshot>;
}

const mockStore: {
  initialized: boolean;
  activeSiteId: Id;
  sites: Record<Id, MockSiteRecord>;
} = {
  initialized: false,
  activeSiteId: 'hall-4',
  sites: {},
};

async function appendAuditEvent(
  rec: MockSiteRecord,
  params: {
    actor: string;
    actorDisplayName?: string;
    commandId: string;
    eventType: AuditEventType;
    issueKey?: string;
    equipmentId?: string;
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<AuditEventRecord> {
  const prev = rec.events[rec.events.length - 1];
  const sequence = prev ? prev.sequence + 1 : 1;
  const previousHash = prev ? prev.eventHash : GENESIS_HASH;
  const beforeManifestHash = await sha256HexBrowser(`manifest:${rec.snapshot.siteId}:${sequence - 1}`);
  const afterManifestHash = await sha256HexBrowser(`manifest:${rec.snapshot.siteId}:${sequence}:${rec.snapshot.stamp}`);
  const body: AuditEventBody = {
    siteId: rec.snapshot.siteId,
    sequence,
    previousHash,
    actor: params.actor,
    ...(params.actorDisplayName ? { actorDisplayName: params.actorDisplayName } : {}),
    commandId: params.commandId,
    eventType: params.eventType,
    ...(params.issueKey ? { issueKey: params.issueKey } : {}),
    ...(params.equipmentId ? { equipmentId: params.equipmentId } : {}),
    beforeManifestHash,
    afterManifestHash,
    topologyHash: rec.snapshot.topologyHash,
    evidenceHashes: [],
    summary: params.summary,
    ...(params.details ? { details: params.details } : {}),
    timestamp: new Date().toISOString(),
  };
  const eventHash = await sha256HexBrowser(canonicalJsonBrowser(body));
  const record: AuditEventRecord = {
    stamp: rec.snapshot.stamp,
    sequence,
    previousHash,
    eventHash,
    body,
  };
  rec.events.push(record);
  if (!rec.snapshotsBySequence) {
    rec.snapshotsBySequence = {};
  }
  rec.snapshotsBySequence[sequence] = structuredClone(rec.snapshot);
  return record;
}

const builders = { 'hall-4': buildHall4Fixture, 'process-200': buildProcess200Fixture, 'microgrid-500': buildMicrogrid500Fixture };

async function createRecord(siteId: keyof typeof builders, projectKey: string) {
  const nowIso = new Date().toISOString();
  const finalSnap = builders[siteId]({siteId, projectKey, currentUser: CURRENT_USER, nowIso});
  if (siteId !== 'hall-4') {
    const rec: MockSiteRecord = { snapshot: finalSnap, stagedDrafts: [], events: [], simopsCommitted: false };
    await appendAuditEvent(rec, { actor: CURRENT_USER.accountId, actorDisplayName: CURRENT_USER.displayName,
      commandId: 'seed', eventType: 'SITE_SEEDED', summary: finalSnap.topology.name + ' seeded' });
    return rec;
  }

  // Seed 4 realistic progressive hash-chained replay frames (#1..#4) on Hall 4
  const snap1 = structuredClone(finalSnap);
  snap1.revision = 1;
  snap1.stamp = 'seed-1';
  for (const did of ['QA', 'TB-1', 'VS', 'VR']) {
    if (snap1.observations[did]) snap1.observations[did].position = 'OPEN';
  }
  snap1.equipmentLocks = {};
  snap1.personalLocks = {};
  snap1.claims = {};
  if (snap1.lockboxes['BOX-1']) {
    snap1.lockboxes['BOX-1'].equipmentLockIds = [];
    snap1.lockboxes['BOX-1'].personalLockIds = [];
  }
  for (const p of Object.values(snap1.permits)) p.phase = 'DRAFT';
  for (const k of Object.keys(snap1.meters)) snap1.meters[k] = [];

  const snap2 = structuredClone(finalSnap);
  snap2.revision = 2;
  snap2.stamp = 'seed-2';
  for (const did of ['VS', 'VR']) {
    if (snap2.observations[did]) snap2.observations[did].position = 'OPEN';
    delete snap2.equipmentLocks['EL-' + did];
  }
  delete snap2.personalLocks['PL-DC-102'];
  for (const cid of Object.keys(snap2.claims)) {
    if (snap2.claims[cid].permitId === 'DC-102') delete snap2.claims[cid];
  }
  if (snap2.lockboxes['BOX-1']) {
    snap2.lockboxes['BOX-1'].equipmentLockIds = Object.keys(snap2.equipmentLocks);
    snap2.lockboxes['BOX-1'].personalLockIds = Object.keys(snap2.personalLocks);
  }
  if (snap2.permits['DC-102']) snap2.permits['DC-102'].phase = 'DRAFT';

  const snap3 = structuredClone(finalSnap);
  snap3.revision = 3;
  snap3.stamp = 'seed-3';

  finalSnap.revision = 4;
  finalSnap.stamp = 'seed-4';

  const rec: MockSiteRecord = { snapshot: snap1, stagedDrafts: [], events: [], simopsCommitted: false };
  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'seed-1',
    eventType: 'SITE_SEEDED',
    summary: finalSnap.topology.name + ' seeded',
  });
  rec.snapshot = snap2;
  await appendAuditEvent(rec, {
    actor: 'alice',
    actorDisplayName: 'Alice Chen',
    commandId: 'seed-2',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'DC-101',
    equipmentId: 'BA',
    summary: 'Bus A isolated: QA and TB-1 locked open by Alice Chen (DC-101) and Maya Patel (DC-103).',
  });
  rec.snapshot = snap3;
  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'seed-3',
    eventType: 'PADLOCK_AFFIXED',
    issueKey: 'DC-102',
    equipmentId: 'P-201',
    summary: 'Coolant Pump P-201 isolated: VS and VR locked closed; QA and TB-1 shared lock count 3; A4 185.0 PSI trapped.',
  });
  rec.snapshot = finalSnap;
  await appendAuditEvent(rec, {
    actor: CURRENT_USER.accountId,
    actorDisplayName: CURRENT_USER.displayName,
    commandId: 'seed-4',
    eventType: 'PERMIT_BOUND',
    issueKey: 'DC-104',
    equipmentId: 'R4',
    summary: 'Hot work RFC DC-104 scheduled at 09:30 UTC (2 SIMOPS conflicts); Reserve QB open with AI GPU Rack R4 in 0/2 blackout.',
  });
  return rec;
}

let initialized: Promise<void> | undefined;
async function ensureInitialized() {
  mockStore.sites['hall-4'] = await createRecord('hall-4','DC');
  mockStore.sites['process-200'] = await createRecord('process-200','PU');
  mockStore.sites['microgrid-500'] = await createRecord('microgrid-500','MG');
}

function buildSiteViewPayload(rec: MockSiteRecord,nowIso=new Date().toISOString()): SiteViewPayload {
  const observedReachability = computeMockReachability(rec.snapshot, 'OBSERVED',{nowIso});
  const proofReachability = computeMockReachability(rec.snapshot, 'PROOF',{nowIso});
  const deviceLocks = buildDeviceLocks(rec.snapshot);
  const permitEvaluations = evaluateAllPermits(rec.snapshot,{nowIso});
  const simopsPlan = evaluateAndRepairSimops(rec.snapshot);
  const liveJiraIssues: Record<string, JiraIssueLiveStatus> = {};
  for (const p of Object.values(rec.snapshot.permits)) {
    liveJiraIssues[p.jiraIssueId] = {
      issueId: p.jiraIssueId,
      issueKey: p.issueKey,
      summary: p.summary,
      statusName: p.phase === 'WORK_ACTIVE' ? 'In Progress' : p.phase === 'DRAFT' ? 'To Do' : 'Isolation Hold',
      statusCategoryKey: p.phase === 'WORK_ACTIVE' ? 'indeterminate' : 'new',
      dueDate: '2026-12-18',
      accessible: true,
    };
  }
  const headEventHash = rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH;
  return {
    snapshot: structuredClone(rec.snapshot),
    evaluatedAt: nowIso, failedOutboxCount: 0, residualDecay: residualDecayStatuses(rec.snapshot, Date.parse(nowIso)),
    observedReachability,
    proofReachability,
    permitEvaluations,
    deviceLocks,
    simopsPlan,
    liveJiraIssues,
    stagedDrafts: structuredClone(rec.stagedDrafts),
    headEventHash,
    eventCount: rec.events.length,
  };
}

function buildSiteSummary(rec: MockSiteRecord): SiteSummary {
  const view = buildSiteViewPayload(rec);
  const evals = Object.values(view.permitEvaluations);
  const uniquePersonalLocks = Object.values(rec.snapshot.personalLocks).filter((l) => !l.removedAt).length;
  return {
    siteId: rec.snapshot.siteId,
    name: rec.snapshot.topology.name,
    projectKey: rec.snapshot.projectKey,
    isExample: rec.snapshot.isExample,
    revision: rec.snapshot.revision,
    permitCount: evals.length,
    verifiedCount: evals.filter((e) => e.zeroEnergyVerified).length,
    activeLockCount: uniquePersonalLocks,
    hazardCount: evals.filter((e) => e.hasActiveHazard).length,
    simopsConflictCount: view.simopsPlan.initialConflicts.length,
    headEventHash: view.headEventHash,
  };
}

export async function mockInvoke<M extends ResolverMethodName>(
  method: M,
  req: ResolverMethodMap[M]['req'],
): Promise<ResolverResponse<ResolverMethodMap[M]['res']>> {
  await (initialized ??= ensureInitialized());
  const id = 'siteId' in req ? req.siteId : undefined;
  const current = id && mockStore.sites[id];
  if (current && 'expectedStamp' in req && req.expectedStamp && req.expectedStamp !== current.snapshot.stamp)
    return { ok: false, code: 'STALE_SNAPSHOT', message: 'Facility changed. Review the new revision.' };

  switch (method) {
    case 'getBootstrap': {
      const r = req as ResolverMethodMap['getBootstrap']['req'];
      const siteIds = Object.keys(mockStore.sites);
      const chosenId =
        r.siteId && mockStore.sites[r.siteId]
          ? r.siteId
          : r.projectKey === 'PU' && mockStore.sites['process-200']
            ? 'process-200'
            : r.projectKey === 'MG' && mockStore.sites['microgrid-500']
              ? 'microgrid-500'
              : siteIds.includes(mockStore.activeSiteId)
                ? mockStore.activeSiteId
                : siteIds[0];

      const activeRec = chosenId ? mockStore.sites[chosenId] : undefined;
      const activeSite = activeRec ? buildSiteViewPayload(activeRec) : undefined;

      let boundPermitForIssue: BootstrapResponse['boundPermitForIssue'];
      if (r.issueKey && activeSite) {
        const found = Object.values(activeSite.snapshot.permits).find((p) => p.issueKey === r.issueKey);
        if (found) {
          boundPermitForIssue = {
            siteId: activeSite.snapshot.siteId,
            permitId: found.id,
            evaluation: activeSite.permitEvaluations[found.id],
          };
        }
      }

      const res: BootstrapResponse = {
        currentUser: CURRENT_USER,
        sites: Object.values(mockStore.sites).map(buildSiteSummary),
        compatibleProjects: [
          { id: '10001', key: 'DC', name: 'Hall 4 Data Center Ops', style: 'company-managed', issueTypeId: '10010', issueTypeName: 'Task', supportsDueDate: true },
          { id: '10002', key: 'PU', name: 'Process Unit 200 Turnaround', style: 'team-managed', issueTypeId: '10011', issueTypeName: 'Task', supportsDueDate: true },
          { id: '10003', key: 'MG', name: 'Substation 500 Grid Ops', style: 'company-managed', issueTypeId: '10012', issueTypeName: 'Task', supportsDueDate: true },
        ],
        filteredProjectNotes: [],
        activeSite,
        boundPermitForIssue,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'getSiteState': {
      const r = req as ResolverMethodMap['getSiteState']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      mockStore.activeSiteId = r.siteId;
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'seedPresetSite': {
      const r = req as ResolverMethodMap['seedPresetSite']['req'];
      const rec = await createRecord(r.presetId, r.projectKey);
      const workflowGateStatus =
        r.autoWireWorkflowGate !== false
          ? {
              attached: true,
              mode: 'AUTO_WIRED' as const,
              detail: 'Auto-wired ze-proof-gate onto Jira In Progress transition.',
              workflowName: `${r.projectKey} Default Workflow`,
              transitionNames: ['Start Progress'],
            }
          : {
              attached: false,
              mode: 'FALLBACK_DRIFT_ONLY' as const,
              detail: 'Live drift-alarm fallback active.',
            };
      rec.snapshot.workflowGateStatus = workflowGateStatus;
      mockStore.sites[rec.snapshot.siteId] = rec;
      mockStore.activeSiteId = rec.snapshot.siteId;
      const res: SeedPresetResponse = {
        site: buildSiteViewPayload(rec),
        createdIssueKeys: Object.values(rec.snapshot.permits).map((p) => p.issueKey),
        durationMs: 1420,
        workflowGateStatus,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'cleanupExampleSite': {
      const r = req as ResolverMethodMap['cleanupExampleSite']['req'];
      const rec = mockStore.sites[r.siteId];
      const deletedIssueKeys = rec ? Object.values(rec.snapshot.permits).filter((p) => p.isExample).map((p) => p.issueKey) : [];
      const unboundIssueKeys = rec ? Object.values(rec.snapshot.permits).filter((p) => !p.isExample).map((p) => p.issueKey) : [];
      delete mockStore.sites[r.siteId];
      const remaining = Object.keys(mockStore.sites);
      mockStore.activeSiteId = remaining[0] ?? '';
      const res: CleanupSiteResponse = {
        deletedIssueKeys,
        unboundIssueKeys,
        skippedIssueKeys: [],
        durationMs: 840,
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'computeMinCut': {
      const r = req as ResolverMethodMap['computeMinCut']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code:'NOT_FOUND',message:'Site not found.' };
      return { ok:true, data:computeMinimumIsolation(rec.snapshot,r.equipmentId,{minBarriers:r.minBarriers}) as ResolverMethodMap[M]['res'] };
    }

    case 'simulateSwitch': {
      const r = req as ResolverMethodMap['simulateSwitch']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code:'NOT_FOUND',message:'Site not found.' };
      return { ok:true, data:simulateSwitchAction(rec.snapshot,r.actions,{serviceGoal:r.serviceGoal}) as ResolverMethodMap[M]['res'] };
    }

    case 'affixPersonalLock': {
      const r = req as ResolverMethodMap['affixPersonalLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      if (pendingReturnToWorkHolds(rec.snapshot,CURRENT_USER.accountId).length)
        return {ok:false,code:'GUARD_BLOCKED',message:'Acknowledge emergency removal before affixing.'};
      const plId = 'PL-YOU-'+permit.id;
      rec.snapshot.personalLocks[plId] = {
        id: plId,
        serial: 'PAD-J202',
        holderAccountId: CURRENT_USER.accountId,
        holderDisplayName: CURRENT_USER.displayName,
        boxId: 'LB-ELEC-A',
        appliedAt: new Date().toISOString(),
      };

      const targetDevices = r.deviceIds && r.deviceIds.length > 0 ? r.deviceIds : permit.scope.mandatoryDeviceIds;
      for (const did of targetDevices) {
        const obs=rec.snapshot.observations[did];
        const spec=rec.snapshot.topology.nodes.find(n=>n.id===did)?.device;
        if(!spec?.lockable||!spec.approvedIsolationDevice||obs?.fault!=='NONE')return {ok:false,code:'GUARD_BLOCKED',message:'Ineligible device.'};
        obs.position=spec.isolationPosition==='OPEN'?'LOCKED_OPEN':'LOCKED_CLOSED';
        let eqLock = Object.values(rec.snapshot.equipmentLocks).find((el) => el.deviceId === did && !el.removedAt);
        if (!eqLock) {
          const elId = `EL-${did}`;
          eqLock = {
            id: elId,
            deviceId: did,
            securedPosition: rec.snapshot.topology.nodes.find((n) => n.id === did)?.device?.isolationPosition ?? 'OPEN',
            boxId: 'LB-ELEC-A',
            appliedBy: CURRENT_USER.accountId,
            appliedAt: new Date().toISOString(),
          };
          rec.snapshot.equipmentLocks[elId] = eqLock;
        }
        const claimId = `CL-${permit.id}-${did}-${CURRENT_USER.accountId}`;
        rec.snapshot.claims[claimId] = {
          id: claimId,
          permitId: permit.id,
          equipmentLockId: eqLock.id,
          personalLockId: plId,
          workerAccountId: CURRENT_USER.accountId,
        };
      }

      if (permit.phase === 'DRAFT') {
        permit.phase = 'ISOLATION_LOCKED';
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PADLOCK_AFFIXED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Affixed personal padlock PAD-J202 (${CURRENT_USER.displayName}) for permit ${permit.issueKey}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'releasePersonalLock': {
      const r = req as ResolverMethodMap['releasePersonalLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      const release=validatePersonalLockRelease(rec.snapshot,r.permitId,CURRENT_USER.accountId,r.deviceIds);
      if(!release.allowed)return {ok:false,code:'GUARD_BLOCKED',message:release.reasons.join(' ')};
      const at=new Date().toISOString();
      for(const id of release.claimIds)rec.snapshot.claims[id].releasedAt=at;
      for(const id of release.personalLockIds)rec.snapshot.personalLocks[id].removedAt=at;

      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PADLOCK_RELEASED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Released personal protection (${CURRENT_USER.displayName}) on ${permit.issueKey}. Shared locks held by other permits remain active.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'toggleBleedValve': {
      const r = req as ResolverMethodMap['toggleBleedValve']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };

      const before = structuredClone(rec.snapshot);
      const pressure = checkBleedUnderPressure(rec.snapshot, r.deviceId);
      if (r.desiredPosition === 'OPEN' && pressure.blocked)
        return {ok:false, code:'GUARD_BLOCKED',message: pressure.reason ?? 'Primary energy present.'};
      rec.snapshot.observations[r.deviceId] = {
        deviceId: r.deviceId,
        position: r.desiredPosition,
        fault: 'NONE',
        observedAt: new Date().toISOString(),
        observedBy: CURRENT_USER.accountId,
        revision: rec.snapshot.revision + 1,
      };

      for (const res of rec.snapshot.topology.residuals) {
        if (res.bleedDeviceIds.includes(r.deviceId)) {
          rec.snapshot.residuals[res.id] = {
            residualId: res.id,
            energizedLatch: true,
            dischargeEpoch: Object.values(rec.snapshot.permits).find(p => p.scope.residualIds.includes(res.id))?.isolationEpoch ?? rec.snapshot.revision + 1,
            lastBledAt: r.desiredPosition === 'OPEN' ? new Date().toISOString() : undefined,
            lastBledBy: r.desiredPosition === 'OPEN' ? CURRENT_USER.accountId : undefined,
          };
        }
      }

      invalidateExposedEvidence(before,rec.snapshot,Date.now());
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: r.desiredPosition === 'OPEN' ? 'BLEED_VENTED' : 'BLEED_CLOSED',
        equipmentId: r.deviceId,
        summary: 'Discharge route '+r.deviceId+' recorded '+r.desiredPosition+'.',
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'recordMeterEvidence': {
      const r = req as ResolverMethodMap['recordMeterEvidence']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      const meter = rec.snapshot.topology.meters.find((m) => m.id === r.meterId);
      if (!permit || !meter) return { ok: false, code: 'NOT_FOUND', message: 'Permit or meter not found.' };

      const decimal=parseCanonicalDecimal(r.reading,meter.precision);
      if (!r.instrumentId.trim()||!decimal||decimal.negative||(decimal.isExactZero&&decimal.fractionalPart.length!==meter.precision))
        return {ok:false,code:'VALIDATION_ERROR',message:'Check instrument ID and decimal precision.'};
      const premature = implausibleZeroResidual(rec.snapshot, meter, Date.now());
      if (premature && decimal.isExactZero) {
        rec.snapshot.stamp='stamp-'+r.siteId+'-r'+(++rec.snapshot.revision);
        await appendAuditEvent(rec,{actor:CURRENT_USER.accountId,commandId:r.commandId,eventType:'EVIDENCE_IMPLAUSIBLE',equipmentId:meter.id,summary:premature.decay.explanation});
        return { ok:false, code:'EVIDENCE_IMPLAUSIBLE', message: premature.decay.explanation,
          details:{...premature.decay,eventType:'EVIDENCE_IMPLAUSIBLE',meterId:meter.id,unit:meter.unit,residualId:premature.residual.id} };
      }
      if(decimal.isExactZero&&r.liveDeadLiveCheck&&!validateLiveDeadLiveCheck(r.liveDeadLiveCheck,meter.unit,meter.precision).valid)
        return {ok:false,code:'VALIDATION_ERROR',message:'Live-Dead-Live test failed.'};
      if (!isExactZeroReading(r.reading)) {
        rec.snapshot.meters[meter.id] = [
          ...(rec.snapshot.meters[meter.id] ?? []),
          {
            id: `ev-${meter.id}-live-${Date.now()}`,
            meterId: meter.id,
            reading: r.reading,
            unit: meter.unit,
            measuredAt: new Date().toISOString(),
            verifiedBy: CURRENT_USER.accountId,
            verifiedByName: CURRENT_USER.displayName,
            instrumentId: r.instrumentId,
            procedureId: meter.procedureId,
            isolationEpoch: permit.isolationEpoch,
            topologyHash: rec.snapshot.topologyHash,
            permitId: permit.id, validUntil: new Date(Date.now()+meter.maximumAgeSeconds*1000).toISOString(),
          },
        ];
        for (const res of rec.snapshot.topology.residuals) {
          if (res.meterIds.includes(meter.id)) {
            rec.snapshot.residuals[res.id] = {
              ...(rec.snapshot.residuals[res.id] ?? {
                residualId: res.id,
                energizedLatch: true,
                dischargeEpoch: permit.isolationEpoch,
              }),
              energizedLatch: true,
            };
          }
        }
        rec.snapshot.revision += 1;
        rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
        await appendAuditEvent(rec, {
          actor: CURRENT_USER.accountId,
          actorDisplayName: CURRENT_USER.displayName,
          commandId: r.commandId,
          eventType: 'METER_LIVE_DETECTED',
          issueKey: permit.issueKey,
          equipmentId: meter.id,
          summary: `METER_LIVE_DETECTED: Non-zero reading ${r.reading} ${meter.unit} recorded on ${meter.id} — Zero-Energy verification REJECTED.`,
        });
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `METER_LIVE_DETECTED: ${r.reading} ${meter.unit} on ${meter.id} is non-zero! Zero-energy verification refused and logged to SHA-256 ledger.`,
          details: {
            eventType: 'METER_LIVE_DETECTED',
            meterId: meter.id,
            reading: r.reading,
            unit: meter.unit,
          },
        };
      }

      // Guard: if meter covers a residual whose bleed valve is still closed!
      for (const res of rec.snapshot.topology.residuals) {
        if (res.meterIds.includes(meter.id)) {
          const bleedOpen = res.bleedDeviceIds.every((bid) => {
            const obs = rec.snapshot.observations[bid];
            return obs && (obs.position === 'OPEN' || obs.position === 'LOCKED_OPEN');
          });
          if (!bleedOpen) {
            return {
              ok: false,
              code: 'GUARD_BLOCKED',
              message: `OSHA 1910.147(d)(5): Cannot verify 0.0 ${meter.unit} on ${meter.id} while accumulator ${res.id.replace('RES-', '')} (${res.nominalReading} ${res.unit}) is still trapped! Vent bleed valve ${res.bleedDeviceIds.join(', ')} first.`,
            };
          }
          rec.snapshot.residuals[res.id] = {
            ...rec.snapshot.residuals[res.id],
            energizedLatch: false,
          };
        }
      }

      rec.snapshot.meters[meter.id] = [
        ...(rec.snapshot.meters[meter.id] ?? []),
        {
          id: `ev-${meter.id}-${Date.now()}`,
          meterId: meter.id,
          reading: r.reading,
          unit: meter.unit,
          measuredAt: new Date().toISOString(),
          verifiedBy: CURRENT_USER.accountId,
          verifiedByName: CURRENT_USER.displayName,
          instrumentId: r.instrumentId,
          procedureId: meter.procedureId,
          isolationEpoch: permit.isolationEpoch,
          topologyHash: rec.snapshot.topologyHash,
          permitId: permit.id, validUntil: new Date(Date.now()+meter.maximumAgeSeconds*1000).toISOString(),
          ...(r.liveDeadLiveCheck ? { liveDeadLiveCheck: r.liveDeadLiveCheck } : {}),
        },
      ];

      // Auto-advance permit phase if all required meters + bleeds are satisfied
      const allMetersZero = evaluateAllPermits(rec.snapshot)[permit.id].canTransitionTo.ZERO_ENERGY_VERIFIED.allowed;
      if (allMetersZero && permit.phase === 'ISOLATION_LOCKED') {
        permit.phase = 'ZERO_ENERGY_VERIFIED';
      }

      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'METER_VERIFIED',
        issueKey: permit.issueKey,
        equipmentId: meter.id,
        summary: `Verified exact ${r.reading} ${meter.unit} zero-energy reading on ${meter.id} (${r.instrumentId}) for ${permit.issueKey}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'transitionPermitPhase': {
      const r = req as ResolverMethodMap['transitionPermitPhase']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };

      const view = buildSiteViewPayload(rec);
      const ev = view.permitEvaluations[permit.id];
      const check = ev?.canTransitionTo[r.targetPhase];
      if (check && !check.allowed) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: check.reasons.join(' ') || `Transition to ${r.targetPhase} blocked by OSHA 1910.147 guard.`,
        };
      }

      permit.phase = r.targetPhase;
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'PERMIT_PHASE_TRANSITIONED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `Transitioned permit ${permit.issueKey} to ${r.targetPhase}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'optimizeSimops': {
      const r = req as ResolverMethodMap['optimizeSimops']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const plan = evaluateAndRepairSimops(rec.snapshot);
      if (r.commit) {
        rec.simopsCommitted = true;
        if (!['OPTIMAL','FEASIBLE_UNPROVEN'].includes(plan.status) || plan.repairedConflicts.length)
          return {ok:false, code:'GUARD_BLOCKED',message:'No feasible schedule.'};
        for (const row of plan.after) rec.snapshot.permits[row.permitId].schedule.proposedStart = row.startMinute;
        rec.snapshot.revision += 1;
        rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
        await appendAuditEvent(rec, {
          actor: CURRENT_USER.accountId,
          actorDisplayName: CURRENT_USER.displayName,
          commandId: r.commandId ?? `cmd-simops-${Date.now()}`,
          eventType: 'SIMOPS_OPTIMIZED',
          summary: 'Recorded reviewed schedule.',
        });
        return {
          ok: true,
          data: { plan: evaluateAndRepairSimops(rec.snapshot), site: buildSiteViewPayload(rec) } as ResolverMethodMap[M]['res'],
        };
      }
      return { ok: true, data: { plan } as ResolverMethodMap[M]['res'] };
    }

    case 'updateTopology': {
      const r = req as ResolverMethodMap['updateTopology']['req'];
      const siteId = r.siteId || mockStore.activeSiteId || 'hall-4';
      let rec = mockStore.sites[siteId];
      const isNewCustomSite = !rec;
      if (!rec) {
        const baseTopology: Topology = r.topology ?? {
          schemaVersion: 1,
          id: siteId,
          name: `${r.projectKey || 'CUSTOM'} — Custom Facility Netlist`,
          revision: 1,
          verified: Boolean(r.markVerified),
          nodes: [],
          edges: [],
          zones: [],
          residuals: [],
          meters: [],
        };
        const initialObs: SiteSnapshot['observations'] = {};
        for (const node of baseTopology.nodes) {
          if (node.device) {
            initialObs[node.id] = {
              deviceId: node.id,
              position: node.device.isolationPosition === 'OPEN' ? 'CLOSED' : 'OPEN',
              fault: 'NONE',
              observedAt: new Date().toISOString(),
              observedBy: CURRENT_USER.accountId,
              revision: 1,
            };
          }
        }
        const initialRes: SiteSnapshot['residuals'] = {};
        for (const res of baseTopology.residuals) {
          initialRes[res.id] = {
            residualId: res.id,
            energizedLatch: true,
            dischargeEpoch: 1,
          };
        }
        const topologyHash = computeTopologyHash(baseTopology);
        rec = {
          snapshot: {
            siteId,
            projectKey: r.projectKey?.trim() || 'CUSTOM',
            isExample: false,
            revision: 0,
            stamp: `stamp-${siteId}-r0`,
            topologyHash,
            topology: baseTopology,
            observations: initialObs,
            residuals: initialRes,
            meters: {},
            permits: {},
            lockboxes: {},
            equipmentLocks: {},
            personalLocks: {},
            claims: {},
            turnaroundAnchorIso: '2026-12-18T00:00:00.000Z',
          },
          stagedDrafts: [],
          events: [],
          simopsCommitted: false,
        };
        mockStore.sites[siteId] = rec;
        mockStore.activeSiteId = siteId;
      }

      if (r.faultInjection) {
        const { deviceId, fault } = r.faultInjection;
        const prevObs = rec.snapshot.observations[deviceId];
        rec.snapshot.observations[deviceId] = {
          deviceId,
          position: fault === 'FAILED_OPEN' ? 'FAILED_OPEN' : prevObs?.position ?? 'LOCKED_OPEN',
          fault: fault === 'FAILED_OPEN' ? 'STUCK_OPEN' : fault,
          observedAt: new Date().toISOString(),
          observedBy: CURRENT_USER.accountId,
          revision: rec.snapshot.revision + 1,
        };
      }

      if (r.topology) {
        rec.snapshot.topology = {
          ...r.topology,
          revision: isNewCustomSite ? r.topology.revision : rec.snapshot.topology.revision + 1,
          verified: r.markVerified ?? r.topology.verified,
        };
      } else if (r.jsonText || r.csvText) {
        const parsed = r.jsonText ? parseTopologyJson(r.jsonText) : parseTopologyCsv(r.csvText!);
        if (!parsed.ok) return { ok:false, code:'VALIDATION_ERROR', message:parsed.errors.join(' ') };
        rec.snapshot.topology = { ...parsed.topology, verified:Boolean(r.markVerified) };
      } else if (r.markVerified !== undefined) {
        rec.snapshot.topology.verified = r.markVerified;
      }

      rec.snapshot.topologyHash = computeTopologyHash(rec.snapshot.topology);
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'TOPOLOGY_UPDATED',
        equipmentId: r.faultInjection?.deviceId,
        summary: r.faultInjection
          ? `Injected device fault state on ${r.faultInjection.deviceId}: ${r.faultInjection.fault}.`
          : `Updated topology "${rec.snapshot.topology.name}" (verified=${String(rec.snapshot.topology.verified)}).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'exportTopology': {
      const r = req as ResolverMethodMap['exportTopology']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      if (r.format === 'json') {
        const res: ExportTopologyResponse = {
          filename: `${r.siteId}-topology.v1.json`,
          mimeType: 'application/json',
          content: JSON.stringify(rec.snapshot.topology, null, 2),
        };
        return { ok: true, data: res as ResolverMethodMap[M]['res'] };
      }
      const res: ExportTopologyResponse = {
        filename: `${r.siteId}-netlist.v1.csv`,
        mimeType: 'text/csv',
        content: serializeTopologyCsv(rec.snapshot.topology),
      };
      return { ok: true, data: res as ResolverMethodMap[M]['res'] };
    }

    case 'searchJiraIssues': {
      const r = req as ResolverMethodMap['searchJiraIssues']['req'];
      const candidates: JiraSearchCandidate[] = [
        { issueId: '10188', issueKey: 'DC-188', summary: 'Replace UPS-B Harmonic Filter Capacitor Bank', projectKey: 'DC', statusName: 'To Do' },
        { issueId: '10192', issueKey: 'DC-192', summary: 'CDU-4 Secondary Plate Heat Exchanger Flush', projectKey: 'DC', statusName: 'Ready for LOTO' },
        { issueId: '10199', issueKey: 'DC-199', summary: 'Rack Pod R4 Overhead Busway Tap Inspection', projectKey: 'DC', statusName: 'To Do' },
        { issueId: '20215', issueKey: 'PU-215', summary: 'Steam Header Trap Strainer Replacement', projectKey: 'PU', statusName: 'To Do' },
      ];
      const q = (r.query || '').trim().toLowerCase();
      const filtered = candidates.filter(
        (c) =>
          (!r.projectKey || c.projectKey === r.projectKey) &&
          (!q || c.issueKey.toLowerCase().includes(q) || c.summary.toLowerCase().includes(q)),
      );
      return { ok: true, data: filtered as ResolverMethodMap[M]['res'] };
    }

    case 'bindJiraIssue': {
      const r = req as ResolverMethodMap['bindJiraIssue']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const targetNode = rec.snapshot.topology.nodes.find((n) => n.id === r.targetNodeId);
      if (!targetNode) return { ok: false, code: 'VALIDATION_ERROR', message: 'Target equipment node not found.' };

      const permitId = `PRM-${r.issueKey.replace(/[^A-Za-z0-9]/g, '')}`;
      const cut=computeMinimumIsolation(rec.snapshot,targetNode.id);
      const residualIds=rec.snapshot.topology.residuals.filter(r=>r.reservoir.nodeId===targetNode.id||r.exposedPorts.some(port=>port.nodeId===targetNode.id)).map(r=>r.id);
      const newPermit: Permit = {
        id: permitId,
        jiraIssueId: String(10500 + Object.keys(rec.snapshot.permits).length),
        issueKey: r.issueKey.toUpperCase(),
        summary: `Bound Maintenance Permit for ${targetNode.label} (${r.issueKey.toUpperCase()})`,
        isExample: false,
        phase: 'DRAFT',
        holds: [],
        scope: {
          targetNodeId: targetNode.id,
          protectedPorts: targetNode.ports.map((p) => ({ nodeId: targetNode.id, portId: p.id })),
          mandatoryDeviceIds:cut.isolators.map(i=>i.deviceId),
          requiredMeterIds:cut.meterIds,
          residualIds,
          zoneIds: targetNode.zoneIds,
          hazards: r.hazards.length > 0 ? r.hazards : ['LIVE_ELECTRICAL'],
          procedureId: `LOTO-${r.issueKey.toUpperCase()}`,
        },
        schedule: {
          durationMinutes: r.durationMinutes || 60,
          releaseMinute: 480,
          deadlineMinute: 960,
          proposedStart: r.proposedStartMinute || 720,
          prerequisites: [],
        },
        coordinatorId: CURRENT_USER.accountId,
        authorizedWorkerIds: [CURRENT_USER.accountId],
        isolationRequirements:[...cut.isolators,...cut.dischargeRequirements],
        topologyHash: rec.snapshot.topologyHash,
        isolationEpoch: 1,
        revision: 1,
      };

      rec.snapshot.permits[permitId] = newPermit;
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: `cmd-bind-${Date.now()}`,
        eventType: 'PERMIT_BOUND',
        issueKey: newPermit.issueKey,
        equipmentId: targetNode.id,
        summary: `Bound existing Jira issue ${newPermit.issueKey} to equipment ${targetNode.id} and projected com.zeroenergy.permit.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'unbindJiraIssue': {
      const r = req as ResolverMethodMap['unbindJiraIssue']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: 'Permit not found.' };
      delete rec.snapshot.permits[r.permitId];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: `cmd-unbind-${Date.now()}`,
        eventType: 'PERMIT_UNBOUND',
        issueKey: permit.issueKey,
        summary: `Unbound Jira ticket ${permit.issueKey} (ticket preserved; removed com.zeroenergy.permit entity property).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'getAuditLedger': {
      const r = req as ResolverMethodMap['getAuditLedger']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const verification: LedgerVerificationResult = {
        valid: true,
        checkedCount: rec.events.length,
        headEventHash: rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH,
        genesisHash: GENESIS_HASH,
        failures: [],
      };
      return {
        ok: true,
        data: {
          siteId: r.siteId,
          events: structuredClone(rec.events),
          verification,
        } as ResolverMethodMap[M]['res'],
      };
    }

    case 'dismissOrApplyDraft': {
      const r = req as ResolverMethodMap['dismissOrApplyDraft']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: 'Site not found.' };
      const draft = rec.stagedDrafts.find((d) => d.id === r.draftId);
      if (!draft || draft.status!=='PENDING')return {ok:false,code:'NOT_FOUND',message:'Draft unavailable.'};
      if(r.action==='APPLY'){
        if(draft.payload.stagedRevision!==rec.snapshot.revision)return {ok:false,code:'STALE_SNAPSHOT',message:'Request a new draft.'};
        if(draft.remediationType==='SAFE_RESTORATION'){
          const actions=draft.payload.actions as ResolverMethodMap['simulateSwitch']['req']['actions'];
          if(draft.payload.advisoryOnly!==false||!actions?.length||simulateSwitchAction(rec.snapshot,actions).decision!=='NO_MODELED_CONFLICT')
            return {ok:false,code:'GUARD_BLOCKED',message:'Staged operation cannot be applied.'};
          for(const a of actions)rec.snapshot.observations[a.deviceId].position=a.desiredPosition;
        }else if(draft.remediationType==='SIMOPS_REPAIR'){
          const plan=evaluateAndRepairSimops(rec.snapshot);
          if(!['OPTIMAL','FEASIBLE_UNPROVEN'].includes(plan.status)||plan.repairedConflicts.length)return {ok:false,code:'GUARD_BLOCKED',message:'No feasible schedule.'};
          for(const row of plan.after)rec.snapshot.permits[row.permitId].schedule.proposedStart=row.startMinute;
        }else return {ok:false,code:'GUARD_BLOCKED',message:'Advisory plan only.'};
      }
      if (draft) {
        draft.status = r.action === 'APPLY' ? 'APPLIED' : 'DISMISSED';
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'REMEDIATION_RESOLVED',
        issueKey: draft?.issueKey,
        summary: `${r.action === 'APPLY' ? 'Reviewed & acknowledged' : 'Dismissed'} staged Rovo remediation draft ${r.draftId}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    // --- Wave 2 Mock Moonshot RPC Implementations (9 methods) ---

    case 'getSiteHeadStatus': {
      const r = req as ResolverMethodMap['getSiteHeadStatus']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const headEventHash = rec.events[rec.events.length - 1]?.eventHash ?? GENESIS_HASH;
      const status: SiteHeadStatusResponse = {
        siteId: rec.snapshot.siteId,
        stamp: rec.snapshot.stamp,
        revision: rec.snapshot.revision,
        headEventHash,
        topologyHash: rec.snapshot.topologyHash,
      };
      return { ok: true, data: status as ResolverMethodMap[M]['res'] };
    }

    case 'getReplayFrame': {
      const r = req as ResolverMethodMap['getReplayFrame']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const idx = r.sequence - 1;
      const event = rec.events[idx];
      if (!event) {
        return {
          ok: false,
          code: 'NOT_FOUND',
          message: `Replay sequence ${r.sequence} not found for site ${r.siteId}.`,
        };
      }
      const afterSnap = structuredClone(
        rec.snapshotsBySequence?.[r.sequence] ?? rec.snapshot,
      );
      const beforeSnap =
        r.sequence > 1 && rec.snapshotsBySequence?.[r.sequence - 1]
          ? structuredClone(rec.snapshotsBySequence[r.sequence - 1])
          : undefined;

      const afterRec: MockSiteRecord = {
        ...rec,
        snapshot: afterSnap,
        events: rec.events.slice(0, r.sequence),
      };
      const afterView = buildSiteViewPayload(afterRec,event.body.timestamp);
      const beforeLocks = beforeSnap ? buildDeviceLocks(beforeSnap) : {};
      const beforeProof = beforeSnap ? computeMockReachability(beforeSnap, 'PROOF') : undefined;
      const beforeEvals = beforeSnap && beforeProof
        ? evaluateAllPermits(beforeSnap)
        : {};

      const deviceChanges: ReplayFrameDelta['deviceChanges'] = [];
      const lockCountChanges: ReplayFrameDelta['lockCountChanges'] = [];
      const permitStateChanges: ReplayFrameDelta['permitStateChanges'] = [];
      const residualChanges: ReplayFrameDelta['residualChanges'] = [];

      if (beforeSnap) {
        const allDevIds = new Set<Id>([
          ...Object.keys(beforeSnap.observations),
          ...Object.keys(afterSnap.observations),
        ]);
        for (const devId of allDevIds) {
          const b = beforeSnap.observations[devId];
          const a = afterSnap.observations[devId];
          if (b?.position !== a?.position || b?.fault !== a?.fault) {
            deviceChanges.push({
              deviceId: devId,
              beforePosition: b?.position ?? 'MISSING',
              afterPosition: a?.position ?? 'MISSING',
              beforeFault: b?.fault,
              afterFault: a?.fault,
            });
          }
        }
        const allLockDevs = new Set<Id>([
          ...Object.keys(beforeLocks),
          ...Object.keys(afterView.deviceLocks),
        ]);
        for (const devId of allLockDevs) {
          const bc = beforeLocks[devId]?.lockCount ?? 0;
          const ac = afterView.deviceLocks[devId]?.lockCount ?? 0;
          if (bc !== ac) {
            lockCountChanges.push({ deviceId: devId, beforeCount: bc, afterCount: ac });
          }
        }
        const allPermitIds = new Set<Id>([
          ...Object.keys(beforeSnap.permits),
          ...Object.keys(afterSnap.permits),
        ]);
        for (const pid of allPermitIds) {
          const bState = beforeEvals[pid]?.effectiveState ?? 'UNBOUND';
          const aState = afterView.permitEvaluations[pid]?.effectiveState ?? 'UNBOUND';
          if (bState !== aState) {
            permitStateChanges.push({
              permitId: pid,
              issueKey: afterSnap.permits[pid]?.issueKey ?? beforeSnap.permits[pid]?.issueKey ?? pid,
              beforeState: bState,
              afterState: aState,
            });
          }
        }
        for (const res of afterSnap.topology.residuals) {
          const bEn = beforeProof ? beforeProof.unresolvedResidualIds.includes(res.id) : true;
          const aEn = afterView.proofReachability.unresolvedResidualIds.includes(res.id);
          if (bEn !== aEn) {
            residualChanges.push({
              residualId: res.id,
              beforeEnergized: bEn,
              afterEnergized: aEn,
              beforeReading: bEn ? `${res.nominalReading} ${res.unit}` : `0.0 ${res.unit}`,
              afterReading: aEn ? `${res.nominalReading} ${res.unit}` : `0.0 ${res.unit} ✓`,
            });
          }
        }
      }

      const frame: ReplayFramePayload = {
        siteId: r.siteId,
        sequence: r.sequence,
        totalEvents: rec.events.length,
        event: structuredClone(event),
        beforeManifestHash: event.body.beforeManifestHash,
        afterManifestHash: event.body.afterManifestHash,
        manifestVerified: true,
        snapshot: afterView.snapshot,
        observedReachability: afterView.observedReachability,
        proofReachability: afterView.proofReachability,
        permitEvaluations: afterView.permitEvaluations,
        deviceLocks: afterView.deviceLocks,
        simopsPlan: afterView.simopsPlan,
        liveJiraIssues: afterView.liveJiraIssues,
        stagedDrafts: afterView.stagedDrafts,
        headEventHash: event.eventHash,
        eventCount: rec.events.length,
        delta: {
          deviceChanges,
          lockCountChanges,
          permitStateChanges,
          residualChanges,
          highlights: [event.body.summary],
        },
      };
      return { ok: true, data: frame as ResolverMethodMap[M]['res'] };
    }

    case 'analyzeN1Resilience': {
      const r = req as ResolverMethodMap['analyzeN1Resilience']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code:'NOT_FOUND',message:'Site not found.' };
      return { ok:true, data:analyzeN1Resilience(rec.snapshot,{includeDeviceIds:r.includeDeviceIds}) as ResolverMethodMap[M]['res'] };
    }

    case 'generateSwitchingRunbook': {
      const r = req as ResolverMethodMap['generateSwitchingRunbook']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code:'NOT_FOUND',message:'Site not found.' };
      return { ok:true, data:composeSwitchingRunbook(rec.snapshot,r.targetNodeId,r.mode,{permitId:r.permitId}) as ResolverMethodMap[M]['res'] };
    }

    case 'operateUnlockedDevice': {
      const r = req as ResolverMethodMap['operateUnlockedDevice']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const locks = buildDeviceLocks(rec.snapshot);
      if ((locks[r.deviceId]?.lockCount ?? 0) > 0) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `OSHA 1910.147(e)(3): Cannot operate locked device ${r.deviceId} (${locks[r.deviceId].lockCount} active padlock(s)).`,
        };
      }
      const simRes = await mockInvoke('simulateSwitch', {
        siteId: r.siteId,
        actions: [{ deviceId: r.deviceId, desiredPosition: r.desiredPosition }],
      });
      if (!simRes.ok || simRes.data.decision !== 'NO_MODELED_CONFLICT') {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `Switch operation ${r.deviceId} -> ${r.desiredPosition} refused by backfeed solver.`,
        };
      }
      rec.snapshot.observations[r.deviceId] = {
        deviceId: r.deviceId,
        position: r.desiredPosition,
        fault: 'NONE',
        observedAt: new Date().toISOString(),
        observedBy: CURRENT_USER.accountId,
        revision: rec.snapshot.revision + 1,
      };
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'SWITCH_OPERATED',
        equipmentId: r.deviceId,
        summary: `Operated unlocked device ${r.deviceId} -> ${r.desiredPosition} after verifying NO_MODELED_CONFLICT.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'saveNodeLayout': {
      const r = req as ResolverMethodMap['saveNodeLayout']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      for (const node of rec.snapshot.topology.nodes) {
        const nextCoord = r.nodeLayouts[node.id];
        if (nextCoord) {
          node.layout = { x: Math.round(nextCoord.x), y: Math.round(nextCoord.y) };
        }
      }
      if (r.zoneBounds) {
        for (const z of rec.snapshot.topology.zones) {
          if (r.zoneBounds[z.id]) {
            z.bounds = { ...r.zoneBounds[z.id] };
          }
        }
      }
      // Preserve logical topologyHash so dragging visual coordinates never voids verified LOTO permits!
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'LAYOUT_UPDATED',
        summary: `Saved CAD schematic coordinates for ${Object.keys(r.nodeLayouts).length} node(s) while preserving logical topologyHash.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'reverifyPermitsForTopology': {
      const r = req as ResolverMethodMap['reverifyPermitsForTopology']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      if (!rec.snapshot.topology.verified) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: 'Mark topology verified before re-baselining permits.',
        };
      }
      const targetIds = r.permitIds ?? Object.keys(rec.snapshot.permits);
      for (const pid of targetIds) {
        const p = rec.snapshot.permits[pid];
        if (p) {
          p.topologyHash = rec.snapshot.topologyHash;
        }
      }
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'TOPOLOGY_REBASELINED',
        summary: `Re-baselined ${targetIds.length} permit(s) to verified topology hash ${rec.snapshot.topologyHash.slice(0, 12)}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'performShiftHandover': {
      const r = req as ResolverMethodMap['performShiftHandover']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: `Permit ${r.permitId} not found.` };
      const outgoingClaims = Object.values(rec.snapshot.claims).filter(
        (c) =>
          c.permitId === r.permitId &&
          c.workerAccountId === CURRENT_USER.accountId &&
          !c.releasedAt,
      );
      if (outgoingClaims.length === 0) {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: 'OSHA 1910.147(f)(4): Outgoing operator does not hold an active padlock on this permit.',
        };
      }
      const nowIso = new Date().toISOString();
      const newLockId = `PL-HO-${Date.now().toString(36)}`;
      const newSerial = r.incomingLockSerial || `PAD-HO-${Math.floor(100 + Math.random() * 900)}`;
      rec.snapshot.personalLocks[newLockId] = {
        id: newLockId,
        serial: newSerial,
        holderAccountId: r.incomingAccountId,
        holderDisplayName: r.incomingDisplayName,
        boxId: rec.snapshot.personalLocks[outgoingClaims[0].personalLockId]?.boxId ?? 'LB-ELEC-A',
        appliedAt: nowIso,
      };
      const swappedDeviceIds: Id[] = [];
      for (const oldClaim of outgoingClaims) {
        const eq = rec.snapshot.equipmentLocks[oldClaim.equipmentLockId];
        if (eq) swappedDeviceIds.push(eq.deviceId);
        // Step 1: Incoming worker affixes padlock (N -> N+1)
        const nextClaimId = `CL-HO-${permit.id}-${oldClaim.equipmentLockId}-${Date.now().toString(36)}`;
        rec.snapshot.claims[nextClaimId] = {
          id: nextClaimId,
          permitId: permit.id,
          equipmentLockId: oldClaim.equipmentLockId,
          personalLockId: newLockId,
          workerAccountId: r.incomingAccountId,
        };
        // Step 2: Outgoing worker releases padlock (N+1 -> N)
        oldClaim.releasedAt = nowIso;
      }
      const handoverRecord: ShiftHandoverRecord = {
        id: `HO-${Date.now().toString(36)}`,
        siteId: r.siteId,
        permitId: permit.id,
        issueKey: permit.issueKey,
        outgoingAccountId: CURRENT_USER.accountId,
        outgoingDisplayName: CURRENT_USER.displayName,
        incomingAccountId: r.incomingAccountId,
        incomingDisplayName: r.incomingDisplayName,
        incomingLockSerial: newSerial,
        deviceIds: Array.from(new Set(swappedDeviceIds)),
        handoverNotes: r.handoverNotes,
        completedAt: nowIso,
        zeroGapProven: true,
      };
      permit.handoverHistory = [...(permit.handoverHistory ?? []), handoverRecord];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'SHIFT_HANDOVER_COMPLETED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `OSHA 1910.147(f)(4) zero-gap shift handover on ${permit.issueKey}: ${CURRENT_USER.displayName} -> ${r.incomingDisplayName} (${newSerial}).`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'emergencyRemoveLock': {
      const r = req as ResolverMethodMap['emergencyRemoveLock']['req'];
      const rec = mockStore.sites[r.siteId];
      if (!rec) return { ok: false, code: 'NOT_FOUND', message: `Site ${r.siteId} not found.` };
      const permit = rec.snapshot.permits[r.permitId];
      if (!permit) return { ok: false, code: 'NOT_FOUND', message: `Permit ${r.permitId} not found.` };
      if (permit.phase === 'WORK_ACTIVE') {
        return {
          ok: false,
          code: 'GUARD_BLOCKED',
          message: `OSHA 1910.147(e)(3) HARD BLOCK: Permit ${permit.issueKey} is WORK_ACTIVE; transition to CLEARANCE_REQUESTED before emergency removal.`,
        };
      }
      if (
        !r.verifiedOffSite ||
        !r.returnToWorkNotificationHold ||
        r.contactAttemptLog.trim().length < 5 ||
        r.witnessName.trim().length < 2
      ) {
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'All 3 OSHA 1910.147(e)(3) statutory gates (off-site verification, contact attempt log, witness, and RTW hold) are required.',
        };
      }
      const pl = rec.snapshot.personalLocks[r.personalLockId];
      if (!pl || pl.removedAt || pl.holderAccountId === CURRENT_USER.accountId) {
        return { ok: false, code: 'NOT_FOUND', message: `Active personal lock ${r.personalLockId} not found.` };
      }
      const nowIso = new Date().toISOString();
      const affectedDevices: Id[] = [];
      for (const claim of Object.values(rec.snapshot.claims)) {
        if (claim.permitId === permit.id && claim.personalLockId === pl.id && !claim.releasedAt) {
          claim.releasedAt = nowIso;
          const eq = rec.snapshot.equipmentLocks[claim.equipmentLockId];
          if (eq) affectedDevices.push(eq.deviceId);
        }
      }
      const stillClaimed = Object.values(rec.snapshot.claims).some(
        (c) => c.personalLockId === pl.id && !c.releasedAt,
      );
      if (!stillClaimed) {
        pl.removedAt = nowIso;
        pl.removedReason = 'EMERGENCY_E3';
      }
      const e3Rec: EmergencyLockRemovalRecord = {
        id: `E3-${Date.now().toString(36)}`,
        siteId: r.siteId,
        permitId: permit.id,
        issueKey: permit.issueKey,
        removedPersonalLockId: pl.id,
        removedLockSerial: pl.serial,
        absentHolderAccountId: pl.holderAccountId,
        absentHolderDisplayName: pl.holderDisplayName,
        supervisorAccountId: CURRENT_USER.accountId,
        supervisorDisplayName: CURRENT_USER.displayName,
        witnessName: r.witnessName.trim(),
        verifiedOffSite: r.verifiedOffSite,
        contactAttemptLog: r.contactAttemptLog.trim(),
        returnToWorkNotificationHold: r.returnToWorkNotificationHold,
        deviceIds: Array.from(new Set(affectedDevices)),
        removedAt: nowIso,
      };
      permit.emergencyRemovals = [...(permit.emergencyRemovals ?? []), e3Rec];
      rec.snapshot.revision += 1;
      rec.snapshot.stamp = `stamp-${rec.snapshot.siteId}-r${rec.snapshot.revision}`;
      await appendAuditEvent(rec, {
        actor: CURRENT_USER.accountId,
        actorDisplayName: CURRENT_USER.displayName,
        commandId: r.commandId,
        eventType: 'EMERGENCY_LOCK_REMOVAL_E3',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        summary: `OSHA 1910.147(e)(3) emergency lock removal of ${pl.serial} (${pl.holderDisplayName}) witnessed by ${r.witnessName}.`,
      });
      return { ok: true, data: buildSiteViewPayload(rec) as ResolverMethodMap[M]['res'] };
    }

    case 'releaseEquipmentLock':
    case 'acknowledgeEmergencyRemoval': {
      if (!current) return {ok:false,code:'NOT_FOUND',message:'Site not found.'};
      const s = current.snapshot;
      const r = req as ResolverMethodMap['releaseEquipmentLock'|'acknowledgeEmergencyRemoval']['req'];
      const now = new Date().toISOString();
      if ('deviceId' in r) {
        const lock = Object.values(s.equipmentLocks).find(l => l.deviceId===r.deviceId && !l.removedAt);
        if (!lock || !buildDeviceLocks(s)[r.deviceId]?.canReleaseEquipmentLock) return {ok:false,code:'GUARD_BLOCKED',message:'Equipment still protected.'};
        lock.removedAt = now;
        s.observations[r.deviceId].position = lock.securedPosition;
      } else {
        const hold = Object.values(s.permits).flatMap(p=>p.emergencyRemovals??[]).find(h=>h.id===r.removalId);
        if (!hold || hold.acknowledgedAt || hold.absentHolderAccountId!==CURRENT_USER.accountId) return {ok:false,code:'FORBIDDEN',message:'Returning worker only.'};
        hold.acknowledgedAt=now;
        hold.acknowledgedBy=CURRENT_USER.accountId;
      }
      s.stamp='stamp-'+s.siteId+'-r'+(++s.revision);
      await appendAuditEvent(current,{actor:CURRENT_USER.accountId,commandId:r.commandId,
        eventType:'deviceId' in r?'EQUIPMENT_LOCK_RELEASED':'EMERGENCY_REMOVAL_ACKNOWLEDGED',summary:'deviceId' in r?'Released '+r.deviceId:'Return hold acknowledged'});
      return {ok:true,data:buildSiteViewPayload(current) as ResolverMethodMap[M]['res']};
    }
    case 'reconcilePendingOutbox':
      return {ok:true,data:{siteId:id,snapshotRevision:current && current.snapshot.revision,examinedCount:0,retriedCount:0,syncedCount:0,stillFailingCount:0,items:[]} as ResolverMethodMap[M]['res']};
    case 'inspectAuditForensics': {
      const r=req as ResolverMethodMap['inspectAuditForensics']['req'];
      const rec=mockStore.sites[r.siteId ?? mockStore.activeSiteId];
      if (!rec) return {ok:false,code:'NOT_FOUND',message:'Site not found.'};
      const siteId=rec.snapshot.siteId;
      const ledger=await mockInvoke('getAuditLedger',{siteId});
      if(!ledger.ok) return ledger;
      const recentEvents=ledger.data.events.filter(e=>!r.issueKey||e.body.issueKey===r.issueKey).slice(-(r.maxEvents??10));
      const eventDeltas=await Promise.all(recentEvents.map(async event=>{
        const frame=await mockInvoke('getReplayFrame',{siteId,sequence:event.sequence});
        return {...event.body,eventHash:event.eventHash,redacted:false,...(frame.ok?frame.data.delta:{})};
      }));
      return {ok:true,data:{siteId,snapshotRevision:rec.snapshot.revision,headEventHash:ledger.data.verification.headEventHash,verification:ledger.data.verification,activeDriftAlerts:[],recentEvents,eventDeltas,summary:recentEvents.length===1?'1 recent event':recentEvents.length+' recent events'} as ResolverMethodMap[M]['res']};
    }
    default: {
      const mName = String(method);
      if (mName === 'listCompatibleProjects') {
        return {
          ok: true,
          data: {
            compatibleProjects: [
              { id: '10001', key: 'DC', name: 'Hall 4 Data Center Ops', style: 'company-managed', issueTypeId: '10010', issueTypeName: 'Task', supportsDueDate: true },
              { id: '10002', key: 'PU', name: 'Process Unit 200 Turnaround', style: 'team-managed', issueTypeId: '10011', issueTypeName: 'Task', supportsDueDate: true },
              { id: '10003', key: 'MG', name: 'Substation 500 Grid Ops', style: 'company-managed', issueTypeId: '10012', issueTypeName: 'Task', supportsDueDate: true },
            ],
            filteredProjectNotes: [],
          } as unknown as ResolverMethodMap[M]['res'],
        };
      }
      if (mName === 'auditProposedMopSequence' || mName === 'testMcpTool') {
        const rawReq = (req ?? {}) as Record<string, unknown>;
        const toolKey = mName === 'testMcpTool' ? String(rawReq.toolKey ?? rawReq.tool ?? 'list-sites') : 'audit-proposed-mop-sequence';
        if (toolKey === 'stage-isolation-remediation') {
          return { ok: false, code: 'GUARD_BLOCKED', message: 'Live MCP tester only executes read-only GET tools.' };
        }
        const inputs = (mName === 'testMcpTool' && (rawReq.inputs ?? rawReq.args) && typeof (rawReq.inputs ?? rawReq.args) === 'object'
          ? (rawReq.inputs ?? rawReq.args)
          : rawReq) as Record<string, unknown>;
        const wrap = (output: Record<string, unknown>) => ({
          ok: true as const,
          data: (mName === 'testMcpTool'
            ? { toolKey, actionVerb: 'GET' as const, durationMs: 4, output }
            : output) as unknown as ResolverMethodMap[M]['res'],
        });
        const targetSiteId = String(inputs.siteId ?? mockStore.activeSiteId);
        const rec = mockStore.sites[targetSiteId] ?? mockStore.sites[mockStore.activeSiteId];
        if (toolKey === 'list-sites') {
          const list = Object.values(mockStore.sites).map(buildSiteSummary);
          return wrap({
            siteCount: list.length,
            defaultSiteId: list[0]?.siteId ?? 'hall-4',
            siteIds: list.map((s) => s.siteId),
            sitesJson: JSON.stringify(list),
            summary: `${list.length} active facility digital twins (${list.map((s) => s.siteId).join(', ')}).`,
          });
        }
        if (toolKey === 'compute-safe-isolation' && rec) {
          const plan = computeMinimumIsolation(rec.snapshot, String(inputs.equipmentId ?? 'P-201'), {
            minBarriers: inputs.minBarriers === 2 ? 2 : 1,
          });
          return wrap({
            status: plan.status,
            isolatorIds: plan.isolators.map((i) => i.deviceId),
            bleedDeviceIds: plan.dischargeRequirements.map((d) => d.deviceId),
            requiredMeterIds: plan.meterIds,
            optimalityProven: plan.optimalityProven,
            doubleBlockProven: plan.doubleBlockProven,
            proofDigest: plan.certificate?.proofDigest ?? '',
            snapshotRevision: rec.snapshot.revision,
          });
        }
        if (toolKey === 'inspect-audit-forensics' && rec) {
          const fRes = await mockInvoke('inspectAuditForensics', { siteId: rec.snapshot.siteId, maxEvents: 5 });
          if (!fRes.ok) return fRes as unknown as ResolverResponse<ResolverMethodMap[M]['res']>;
          return wrap({
            chainValid: fRes.data.verification.valid,
            checkedEventCount: fRes.data.verification.checkedCount,
            headEventHash: fRes.data.headEventHash,
            activeDriftAlarmCount: fRes.data.activeDriftAlerts.length,
            summary: fRes.data.summary,
            snapshotRevision: fRes.data.snapshotRevision,
          });
        }
        if (toolKey === 'optimize-simops-schedule' && rec) {
          const plan = evaluateAndRepairSimops(rec.snapshot);
          return wrap({
            status: plan.status,
            initialConflictCount: plan.initialConflicts.length,
            repairedConflictCount: plan.repairedConflicts.length,
            optimalMakespanMinutes: plan.optimalMakespanMinutes,
            summary: `${plan.initialConflicts.length} -> ${plan.repairedConflicts.length} conflicts (${plan.status}).`,
          });
        }
        if (rec) {
          let parsedSteps: Array<{ deviceId: string; desiredPosition: 'OPEN' | 'CLOSED' }> = [
            { deviceId: 'TB-1', desiredPosition: 'CLOSED' },
          ];
          if (typeof inputs.stepsJson === 'string' && inputs.stepsJson.trim()) {
            try {
              const arr = JSON.parse(inputs.stepsJson);
              if (Array.isArray(arr) && arr.length) parsedSteps = arr;
            } catch {
              // Keep default step if prose string supplied in standalone fallback
            }
          } else if (Array.isArray(inputs.actions) && inputs.actions.length) {
            parsedSteps = inputs.actions as Array<{ deviceId: string; desiredPosition: 'OPEN' | 'CLOSED' }>;
          } else if (typeof inputs.deviceId === 'string') {
            parsedSteps = [{
              deviceId: inputs.deviceId,
              desiredPosition: inputs.desiredPosition === 'OPEN' ? 'OPEN' : 'CLOSED',
            }];
          }
          const sim = simulateSwitchAction(rec.snapshot, parsedSteps, {
            serviceGoal: { targetNodeId: String(inputs.restoreTargetNodeId ?? 'R4'), minEnergizedPorts: 1 },
          });
          const witnessPath = sim.allBlockingPermits[0]?.witnesses[0]?.nodeIds.join(' -> ') ??
            sim.bleedBlowoutHazards?.[0]?.witness.join(' -> ') ?? '';
          const altDev = sim.safeAlternative?.actions[0]?.deviceId ?? '';
          const altPath = sim.safeAlternative?.energizedPathNodeIds.join(' -> ') ?? '';
          return wrap({
            verdict: sim.decision,
            decision: sim.decision,
            failedStepIndex: sim.decision === 'BLOCKED' ? 1 : -1,
            blockingPermitCount: sim.allBlockingPermits.length,
            blockingIssueKeys: sim.allBlockingPermits.map((b) => b.issueKey),
            witnessPath,
            safeAlternativeDeviceId: altDev,
            safeAlternativePath: altPath,
            summary: sim.decision === 'BLOCKED'
              ? `BLOCKED (${sim.allBlockingPermits.length} protected permits via ${witnessPath || 'lockbox'}). Safe alternative: Close ${altDev || 'QB'}.`
              : `No modeled conflict at r${sim.snapshotRevision}.`,
            snapshotRevision: sim.snapshotRevision,
          });
        }
      }
      return {
        ok: false,
        code: 'NOT_FOUND',
        message: `Mock resolver method "${String(method)}" pending Wave 1/2 wiring.`,
      };
    }
  }
}
