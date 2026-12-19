import type {
  AuditEventRecord,
  BlockingPermit,
  DeviceLockSummary,
  ResilienceReport,
  RunbookStep,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  SwitchingRunbook,
} from '../domain/zeroenergy/types';
import type { JiraIssueLiveStatus, SiteViewPayload } from '../handlers/resolverContract';

export const REDACTED_ISSUE_LABEL = '[Restricted Permit]';
export const REDACTED_WORKER_LABEL = 'Authorized Worker (Restricted)';

function isLiveIssueAccessible(
  liveIssues: Record<string, JiraIssueLiveStatus>,
  jiraIssueId?: string,
  issueKey?: string,
): boolean {
  if (jiraIssueId) {
    const live = liveIssues[jiraIssueId];
    return live?.accessible === true && live.issueId === jiraIssueId;
  }
  return Object.values(liveIssues).some(status => status.accessible === true && status.issueKey === issueKey);
}

function escapeRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceKeyToken(text: string, token: string, replacement: string): string {
  if (!token) return text;
  const rx = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(token)}(?![A-Za-z0-9_-])`, 'g');
  return text.replace(rx, replacement);
}

function replaceNameToken(text: string, token: string, replacement: string): string {
  if (!token) return text;
  const rx = new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(token)}(?![A-Za-z0-9_-])`, 'g');
  return text.replace(rx, replacement);
}

function replaceEmbeddedIdKeyToken(text: string, token: string, replacement: string): string {
  if (!token) return text;
  const esc = escapeRegex(token);
  const embeddedRx = new RegExp(
    `((?:^|[^A-Za-z0-9_])(?:PRM|PL|CLM|SN|C|EV|HO|E3|WORK)-(?:PRM-)?)${esc}(?![A-Za-z0-9])`,
    'g',
  );
  const withEmbeddedMasked = text.replace(embeddedRx, (_match, prefix: string) => prefix + replacement);
  return replaceKeyToken(withEmbeddedMasked, token, replacement);
}

// Some legacy permit, lock and claim IDs embed Jira keys. Preserve distinct references
// across maps and arrays even when several restricted tickets share one device.
export function maskReferences<T>(value: T, keys: string[]): T {
  if (!keys.length) return value;
  const aliases = [...new Set(keys.filter(Boolean))].sort((a, b) => b.length - a.length || a.localeCompare(b));
  function mask(text: string) {
    let out = text;
    for (const [i, key] of aliases.entries()) out = replaceEmbeddedIdKeyToken(out, key, 'restricted-' + (i + 1));
    return out;
  }
  function visit(item: unknown): unknown {
    if (typeof item === 'string') return mask(item);
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).map(([key, val]) => [mask(key), visit(val)]));
  }
  return visit(value) as T;
}

export function sanitizeText(
  text: string,
  restrictedKeys: string[],
  restrictedNames: string[],
): string {
  let out = text;
  const sortedKeys = [...new Set(restrictedKeys.filter(Boolean))].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const sortedNames = [...new Set(restrictedNames.filter(Boolean))].sort((a, b) => b.length - a.length || a.localeCompare(b));
  for (const key of sortedKeys) {
    out = replaceKeyToken(out, key, REDACTED_ISSUE_LABEL);
  }
  for (const name of sortedNames) {
    out = replaceNameToken(out, name, REDACTED_WORKER_LABEL);
  }
  return out;
}

function redactBlockingPermit(
  permit: BlockingPermit,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): BlockingPermit {
  if (isLiveIssueAccessible(liveIssues, permit.jiraIssueId, permit.issueKey)) {
    return {
      ...permit,
      redacted: false,
      lockIds: [...permit.lockIds],
      holderAccountIds: [...permit.holderAccountIds],
      holderDisplayNames: [...permit.holderDisplayNames],
      witnesses: [...permit.witnesses],
      reasons: [...permit.reasons],
    };
  }

  const restrictedKeys = [permit.issueKey];
  const restrictedNames = permit.holderDisplayNames;

  return {
    ...permit,
    jiraIssueId: 'restricted',
    issueKey: REDACTED_ISSUE_LABEL,
    redacted: true,
    lockIds: [...permit.lockIds],
    holderAccountIds: permit.holderAccountIds.map(() => 'restricted'),
    holderDisplayNames: permit.holderDisplayNames.map(() => REDACTED_WORKER_LABEL),
    witnesses: [...permit.witnesses],
    reasons: permit.reasons.map((r) => sanitizeText(r, restrictedKeys, restrictedNames)),
  };
}

/**
 * Fail-closed 403/404 redaction for counterfactual switch simulations.
 * Preserves `decision: 'BLOCKED'`, accurate blocking permit counts, lock counts,
 * and physical energy witness paths while redacting inaccessible Jira issue keys
 * and holder display names.
 */
export function redactSimulationForUser(
  simulation: SimulationResult,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): SimulationResult {
  const restricted = [...simulation.newlyExposedPermits, ...simulation.allBlockingPermits]
    .filter(p => !isLiveIssueAccessible(liveIssues, p.jiraIssueId, p.issueKey));
  return maskReferences({
    ...simulation,
    newlyExposedPermits: simulation.newlyExposedPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
    allBlockingPermits: simulation.allBlockingPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
  }, restricted.map(p => p.issueKey));
}

/**
 * Fail-closed 403/404 redaction for Group Lockbox device summaries.
 * Preserves exact `lockCount`, `canReleaseEquipmentLock`, and permit/lock counts
 * while masking restricted issue keys and holder identities.
 */
export function redactDeviceLockSummaryForUser(
  summary: DeviceLockSummary,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): DeviceLockSummary {
  const restrictedKeys: string[] = [];
  const restrictedNames: string[] = [];

  const activeIssueKeys = summary.activeIssueKeys.map((key) => {
    if (isLiveIssueAccessible(liveIssues, undefined, key)) {
      return key;
    }
    restrictedKeys.push(key);
    return REDACTED_ISSUE_LABEL;
  });

  const activePersonalLocks = summary.activePersonalLocks.map((lock) => {
    const anyAccessible = lock.issueKeys.some((key) =>
      isLiveIssueAccessible(liveIssues, undefined, key),
    );
    const mappedKeys = lock.issueKeys.map((key) => {
      if (isLiveIssueAccessible(liveIssues, undefined, key)) {
        return key;
      }
      restrictedKeys.push(key);
      return REDACTED_ISSUE_LABEL;
    });

    if (!anyAccessible) {
      restrictedNames.push(lock.holderDisplayName);
      return {
        ...lock,
        holderAccountId: 'restricted',
        holderDisplayName: REDACTED_WORKER_LABEL,
        permitIds: [...lock.permitIds],
        issueKeys: mappedKeys,
      };
    }

    return {
      ...lock,
      permitIds: [...lock.permitIds],
      issueKeys: mappedKeys,
    };
  });

  const releaseBlockReasons = summary.releaseBlockReasons.map((reason) =>
    sanitizeText(reason, restrictedKeys, restrictedNames),
  );

  return maskReferences({
    ...summary,
    activePermitIds: [...summary.activePermitIds],
    activeIssueKeys,
    activePersonalLocks,
    releaseBlockReasons,
  }, restrictedKeys);
}

export function redactSimopsPlan(
  plan: SimopsPlan, snapshot: SiteSnapshot, live: Record<string, JiraIssueLiveStatus>,
): SimopsPlan {
  const restricted = Object.values(snapshot.permits)
    .filter(p => !isLiveIssueAccessible(live, p.jiraIssueId)).map(p => p.issueKey);
  const key = (value: string) => restricted.includes(value) ? REDACTED_ISSUE_LABEL : value;
  const allocation = (a: SimopsPlan['before'][number]) => ({ ...a, issueKey: key(a.issueKey) });
  const conflict = (c: SimopsPlan['initialConflicts'][number]) => ({
    ...c, issueKeyA: key(c.issueKeyA), issueKeyB: key(c.issueKeyB),
    reason: sanitizeText(c.reason, restricted, []),
  });
  const envelope = (e: NonNullable<SimopsPlan['lockHoldoverEnvelopes']>[number]) => ({
    ...e,
    issueKeys: e.issueKeys.map(key),
    restorationConflicts: e.restorationConflicts.map(c => ({
      ...c, issueKey: key(c.issueKey), heldByIssueKeys: c.heldByIssueKeys.map(key),
      reason: sanitizeText(c.reason, restricted, []),
    })),
  });
  return maskReferences({
    ...plan, before: plan.before.map(allocation), after: plan.after.map(allocation),
    initialConflicts: plan.initialConflicts.map(conflict), repairedConflicts: plan.repairedConflicts.map(conflict),
    ...(plan.lockHoldoverEnvelopes ? { lockHoldoverEnvelopes: plan.lockHoldoverEnvelopes.map(envelope) } : {}),
  }, restricted);
}

export function redactSiteViewForUser(view: SiteViewPayload): SiteViewPayload {
  const { snapshot, liveJiraIssues: live } = view;
  const restricted = Object.values(snapshot.permits).filter(p => !isLiveIssueAccessible(live, p.jiraIssueId));
  const keys = restricted.map(p => p.issueKey);
  const ids = new Set(restricted.map(p => p.id));
  const meters = new Set(restricted.flatMap(p => p.scope.requiredMeterIds));
  const result = structuredClone(view);
  result.liveJiraIssues = Object.fromEntries(Object.entries(live).filter(([id]) => isLiveIssueAccessible(live, id)));
  result.simopsPlan = redactSimopsPlan(view.simopsPlan, snapshot, live);
  const restrictedNames: string[] = [];
  const accessibleLockIds = new Set<string>();
  const accessibleNames = new Set<string>();
  for (const claim of Object.values(snapshot.claims)) {
    if (!ids.has(claim.permitId)) {
      accessibleLockIds.add(claim.personalLockId);
      const lock = snapshot.personalLocks[claim.personalLockId];
      if (lock?.holderDisplayName) accessibleNames.add(lock.holderDisplayName);
    }
  }
  const pushRestrictedName = (name?: string) => {
    if (name && name !== REDACTED_WORKER_LABEL && !accessibleNames.has(name)) {
      restrictedNames.push(name);
    }
  };
  for (const [idx, p] of restricted.entries()) {
    const permit = result.snapshot.permits[p.id];
    const redactedIssueId = `restricted-${idx + 1}`;
    permit.jiraIssueId = redactedIssueId;
    permit.issueKey = permit.summary = REDACTED_ISSUE_LABEL;
    delete permit.vendorMopProse;
    permit.authorizedWorkerIds = [];
    permit.coordinatorId = 'restricted';
    permit.scope = {
      targetNodeId: 'restricted',
      protectedPorts: [],
      mandatoryDeviceIds: [],
      requiredMeterIds: [],
      residualIds: [],
      zoneIds: [],
      hazards: [],
      procedureId: 'restricted',
    };
    if (Array.isArray(permit.handoverHistory)) {
      permit.handoverHistory = permit.handoverHistory.map((h) => {
        pushRestrictedName(h.outgoingDisplayName);
        pushRestrictedName(h.incomingDisplayName);
        return {
          ...h,
          issueKey: REDACTED_ISSUE_LABEL,
          outgoingAccountId: 'restricted',
          outgoingDisplayName: REDACTED_WORKER_LABEL,
          incomingAccountId: 'restricted',
          incomingDisplayName: REDACTED_WORKER_LABEL,
          handoverNotes: REDACTED_ISSUE_LABEL,
        };
      });
    }
    if (Array.isArray(permit.emergencyRemovals)) {
      permit.emergencyRemovals = permit.emergencyRemovals.map((r) => {
        pushRestrictedName(r.absentHolderDisplayName);
        pushRestrictedName(r.supervisorDisplayName);
        pushRestrictedName(r.witnessName);
        return {
          ...r,
          issueKey: REDACTED_ISSUE_LABEL,
          absentHolderAccountId: 'restricted',
          absentHolderDisplayName: REDACTED_WORKER_LABEL,
          supervisorAccountId: 'restricted',
          supervisorDisplayName: REDACTED_WORKER_LABEL,
          witnessName: REDACTED_WORKER_LABEL,
          contactAttemptLog: REDACTED_ISSUE_LABEL,
        };
      });
    }
    if (result.permitEvaluations[p.id]) {
      const ev = result.permitEvaluations[p.id];
      ev.jiraIssueId = redactedIssueId;
      ev.issueKey = REDACTED_ISSUE_LABEL;
      ev.blockingReasons = ev.blockingReasons.length > 0
        ? ['Restricted permit — details hidden for calling user.']
        : [];
      if (ev.gate) {
        ev.gate = {
          ...ev.gate,
          reason: ev.gate.workActiveAllowed
            ? 'ALLOW (restricted permit)'
            : 'BLOCK (restricted permit)',
        };
      }
    }
  }
  for (const claim of Object.values(result.snapshot.claims)) {
    if (!ids.has(claim.permitId)) continue;
    claim.workerAccountId = 'restricted';
    const lock = result.snapshot.personalLocks[claim.personalLockId];
    if (lock && !accessibleLockIds.has(lock.id)) {
      pushRestrictedName(lock.holderDisplayName);
      lock.holderAccountId = 'restricted';
      lock.holderDisplayName = REDACTED_WORKER_LABEL;
    }
  }
  for (const [id, entries] of Object.entries(result.snapshot.meters)) {
    for (const e of entries) {
      if ('permitId' in e ? ids.has(String(e.permitId)) : meters.has(id)) {
        pushRestrictedName(e.verifiedByName);
        e.verifiedBy = 'restricted';
        e.verifiedByName = REDACTED_WORKER_LABEL;
      }
    }
  }
  for (const [id, summary] of Object.entries(view.deviceLocks)) {
    result.deviceLocks[id] = redactDeviceLockSummaryForUser(summary, result.liveJiraIssues);
  }
  for (const draft of result.stagedDrafts) {
    if (draft.issueKey && !isLiveIssueAccessible(result.liveJiraIssues, undefined, draft.issueKey)) {
      draft.issueKey = draft.rationale = REDACTED_ISSUE_LABEL;
      draft.stagedBy = 'restricted';
      draft.payload = {};
    }
  }
  if (Array.isArray(result.activeDriftAlerts)) {
    result.activeDriftAlerts = result.activeDriftAlerts.map((alert) => {
      const permit = alert.permitId ? snapshot.permits[alert.permitId] : undefined;
      const accessible = isLiveIssueAccessible(live, permit?.jiraIssueId, alert.issueKey);
      if (accessible) {
        return {
          ...alert,
          summary: sanitizeText(alert.summary, keys, restrictedNames),
        };
      }
      return {
        ...alert,
        issueKey: REDACTED_ISSUE_LABEL,
        summary: sanitizeText(alert.summary, [...keys, alert.issueKey], restrictedNames),
      };
    });
  }
  return maskReferences(result, keys);
}

export function redactAuditEvents(
  events: AuditEventRecord[],
  restrictedKeys: string[],
  restrictedNames: string[] = [],
): AuditEventRecord[] {
  const uniqueRestricted = [...new Set(restrictedKeys.filter(Boolean))];
  const uniqueNames = [...new Set(restrictedNames.filter(Boolean))];
  return events.map((event) => {
    const rec = structuredClone(event);
    const beforeBodyJson = JSON.stringify(rec.body);
    const { body } = rec;
    if (body.issueKey && uniqueRestricted.includes(body.issueKey)) {
      body.issueKey = body.summary = REDACTED_ISSUE_LABEL;
      body.actor = 'restricted';
      body.actorDisplayName = REDACTED_WORKER_LABEL;
      body.commandId = 'restricted-' + body.sequence;
      delete body.details;
    } else {
      if (Array.isArray(body.details?.createdIssueKeys)) {
        body.details.createdIssueKeys = body.details.createdIssueKeys.map((key) =>
          uniqueRestricted.includes(key) ? REDACTED_ISSUE_LABEL : key,
        );
      }
      if (uniqueRestricted.length || uniqueNames.length) {
        body.summary = sanitizeText(body.summary, uniqueRestricted, uniqueNames);
        if (body.actorDisplayName && uniqueNames.includes(body.actorDisplayName)) {
          body.actor = 'restricted';
          body.actorDisplayName = REDACTED_WORKER_LABEL;
        }
      }
    }
    const masked = maskReferences(rec, uniqueRestricted);
    if (JSON.stringify(masked.body) !== beforeBodyJson) {
      masked.redacted = true;
    }
    return masked;
  });
}

export function collectRestrictedIdentities(
  liveIssues: Record<string, JiraIssueLiveStatus>,
  snapshot?: SiteSnapshot | SiteSnapshot[],
): { restrictedKeys: string[]; restrictedNames: string[] } {
  const restrictedKeys = new Set<string>();
  const restrictedNames = new Set<string>();

  for (const status of Object.values(liveIssues)) {
    if (!status.accessible && status.issueKey) {
      restrictedKeys.add(status.issueKey);
    }
  }

  const snapshots = Array.isArray(snapshot) ? snapshot : snapshot ? [snapshot] : [];
  if (snapshots.length > 0) {
    const restrictedPermitIds = new Set<string>();
    const accessibleNames = new Set<string>();
    for (const snap of snapshots) {
      for (const permit of Object.values(snap.permits)) {
        if (!isLiveIssueAccessible(liveIssues, permit.jiraIssueId, permit.issueKey)) {
          restrictedPermitIds.add(permit.id);
          if (permit.issueKey) restrictedKeys.add(permit.issueKey);
        }
      }
    }
    for (const snap of snapshots) {
      for (const claim of Object.values(snap.claims)) {
        if (!restrictedPermitIds.has(claim.permitId)) {
          const lock = snap.personalLocks[claim.personalLockId];
          if (lock?.holderDisplayName) accessibleNames.add(lock.holderDisplayName);
        }
      }
      for (const entries of Object.values(snap.meters)) {
        for (const e of entries) {
          if ('permitId' in e && e.permitId && !restrictedPermitIds.has(String(e.permitId)) && e.verifiedByName) {
            accessibleNames.add(e.verifiedByName);
          }
        }
      }
    }
    const pushRestricted = (name?: string) => {
      if (name && name !== REDACTED_WORKER_LABEL && !accessibleNames.has(name)) {
        restrictedNames.add(name);
      }
    };
    for (const snap of snapshots) {
      for (const permit of Object.values(snap.permits)) {
        if (!restrictedPermitIds.has(permit.id)) continue;
        for (const h of permit.handoverHistory ?? []) {
          pushRestricted(h.outgoingDisplayName);
          pushRestricted(h.incomingDisplayName);
        }
        for (const r of permit.emergencyRemovals ?? []) {
          pushRestricted(r.absentHolderDisplayName);
          pushRestricted(r.supervisorDisplayName);
          pushRestricted(r.witnessName);
        }
      }
      for (const claim of Object.values(snap.claims)) {
        if (!restrictedPermitIds.has(claim.permitId)) continue;
        pushRestricted(snap.personalLocks[claim.personalLockId]?.holderDisplayName);
      }
      for (const entries of Object.values(snap.meters)) {
        for (const e of entries) {
          if ('permitId' in e && e.permitId && restrictedPermitIds.has(String(e.permitId))) {
            pushRestricted(e.verifiedByName);
          }
        }
      }
    }
  }

  return {
    restrictedKeys: [...restrictedKeys],
    restrictedNames: [...restrictedNames],
  };
}

/**
 * Fail-closed 403/404 redaction for N-1 Resilience Reports.
 * Preserves all exact fault counts, breach counts, SPOF device IDs, load SLA tiers,
 * and physical witness paths while masking inaccessible Jira issue keys & worker names.
 */
export function redactResilienceReportForUser(
  report: ResilienceReport,
  liveIssues: Record<string, JiraIssueLiveStatus>,
  snapshot?: SiteSnapshot,
): ResilienceReport {
  const { restrictedKeys, restrictedNames } = collectRestrictedIdentities(liveIssues, snapshot);
  const restrictedKeySet = new Set(restrictedKeys);
  const permitByKey = new Map(
    Object.values(snapshot?.permits ?? {}).map((p) => [p.issueKey, p]),
  );

  const deviceImpacts = report.deviceImpacts.map((impact) => {
    let redactedCount = 0;
    const breachedIssueKeys = impact.breachedIssueKeys.map((key) => {
      const permit = permitByKey.get(key);
      if (isLiveIssueAccessible(liveIssues, permit?.jiraIssueId, key)) {
        return key;
      }
      restrictedKeySet.add(key);
      redactedCount += 1;
      return REDACTED_ISSUE_LABEL;
    });

    const allRestrictedKeys = [...restrictedKeySet];
    return {
      ...impact,
      breachedPermitIds: [...impact.breachedPermitIds],
      breachedIssueKeys,
      ...(redactedCount > 0 ? { breachedRedactedCount: redactedCount } : {}),
      blackoutLoadIds: [...impact.blackoutLoadIds],
      degradedLoadIds: [...impact.degradedLoadIds],
      rechargedResidualIds: [...impact.rechargedResidualIds],
      witnesses: [...impact.witnesses],
      mitigationRecommendation: sanitizeText(
        impact.mitigationRecommendation,
        allRestrictedKeys,
        restrictedNames,
      ),
    };
  });

  const allRestrictedKeys = [...restrictedKeySet];
  const sanitized: ResilienceReport = {
    ...report,
    criticalSpofDeviceIds: [...report.criticalSpofDeviceIds],
    spofBlackoutDeviceIds: [...report.spofBlackoutDeviceIds],
    defenseInDepthDeviceIds: [...report.defenseInDepthDeviceIds],
    blackoutLoadIds: [...report.blackoutLoadIds],
    loadSlaStatuses: report.loadSlaStatuses.map((s) => ({
      ...s,
      energizedPortIds: [...s.energizedPortIds],
      singlePointOfFailureDeviceIds: [...s.singlePointOfFailureDeviceIds],
      recommendedRestorationDeviceIds: [...s.recommendedRestorationDeviceIds],
      summary: sanitizeText(s.summary, allRestrictedKeys, restrictedNames),
    })),
    deviceImpacts,
    tier2nSummary: sanitizeText(report.tier2nSummary, allRestrictedKeys, restrictedNames),
    summary: sanitizeText(report.summary, allRestrictedKeys, restrictedNames),
  };

  return maskReferences(sanitized, allRestrictedKeys);
}

/**
 * Fail-closed 403/404 redaction for Ordered Switching Runbooks.
 * Preserves every physical switching step, OSHA reference, intermediate proof status,
 * and witness path while masking restricted Jira issue keys & worker names.
 */
export function redactSwitchingRunbookForUser(
  runbook: SwitchingRunbook,
  liveIssues: Record<string, JiraIssueLiveStatus>,
  snapshot?: SiteSnapshot,
): SwitchingRunbook {
  const { restrictedKeys, restrictedNames } = collectRestrictedIdentities(liveIssues, snapshot);

  const redactStep = (step: RunbookStep): RunbookStep => ({
    ...step,
    actionTitle: sanitizeText(step.actionTitle, restrictedKeys, restrictedNames),
    instruction: sanitizeText(step.instruction, restrictedKeys, restrictedNames),
    proofNote: sanitizeText(step.proofNote, restrictedKeys, restrictedNames),
    witnessPaths: step.witnessPaths.map((wp) => sanitizeText(wp, restrictedKeys, restrictedNames)),
  });

  const sanitized: SwitchingRunbook = {
    ...runbook,
    steps: runbook.steps.map(redactStep),
    isolationSteps: runbook.isolationSteps.map(redactStep),
    restorationSteps: runbook.restorationSteps.map(redactStep),
    blockingReasons: runbook.blockingReasons.map((r) =>
      sanitizeText(r, restrictedKeys, restrictedNames),
    ),
    requiredIsolatorIds: [...runbook.requiredIsolatorIds],
    requiredBleedIds: [...runbook.requiredBleedIds],
    requiredMeterIds: [...runbook.requiredMeterIds],
    summary: sanitizeText(runbook.summary, restrictedKeys, restrictedNames),
  };

  return maskReferences(sanitized, restrictedKeys);
}
