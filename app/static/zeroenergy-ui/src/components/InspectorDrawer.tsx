import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type {
  Id,
  IsolationPlan,
  LiveDeadLiveCheck,
  Permit,
  SimulationResult,
  StagedRemediationDraft,
  SwitchAction,
  Witness,
} from '../../../../src/domain/zeroenergy/types';
import type {
  CurrentUserInfo,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  makeCommandId,
  openJiraIssue,
  openRovoSafetyOfficer,
} from '../bridge';
import { isExactZeroReading } from '../utils/cryptoAndFormat';
import { selectPrimarySimulationWitness } from './SchematicCanvas';

const LazyRunbookAndCertificateModal = lazy(() =>
  import('./RunbookAndCertificateModal').then((m) => ({ default: m.RunbookAndCertificateModal })),
);
const LazyHandoverAndE3Modal = lazy(() =>
  import('./HandoverAndE3Modal').then((m) => ({ default: m.HandoverAndE3Modal })),
);

export interface InspectorDrawerProps {
  site: SiteViewPayload;
  currentUser: CurrentUserInfo;
  selectedNodeId: Id;
  onSelectNode: (nodeId: Id) => void;
  isolationPlan: IsolationPlan | null;
  onIsolationPlanChange: (plan: IsolationPlan | null) => void;
  simulation: SimulationResult | null;
  onSimulationChange: (sim: SimulationResult | null) => void;
  onSiteUpdated: (next: SiteViewPayload) => void;
  queuedActions?: SwitchAction[];
  onQueuedActionsChange?: (actions: SwitchAction[]) => void;
  onOpenRunbookModal?: (targetNodeId: Id, permitId?: Id) => void;
  onOpenHandoverModal?: (permitId: Id, tab?: 'handover' | 'e3') => void;
}

function draftApplyLabel(type: StagedRemediationDraft['remediationType']): string {
  switch (type) {
    case 'SAFE_RESTORATION':
      return 'Apply Safe Switch';
    case 'SIMOPS_REPAIR':
      return 'Commit SIMOPS Schedule';
    case 'ISOLATION_CHECKLIST':
      return 'Acknowledge Checklist';
  }
}

export function InspectorDrawer({
  site,
  currentUser,
  selectedNodeId,
  onSelectNode,
  isolationPlan,
  onIsolationPlanChange,
  simulation,
  onSimulationChange,
  onSiteUpdated,
  queuedActions,
  onQueuedActionsChange,
  onOpenRunbookModal,
  onOpenHandoverModal,
}: InspectorDrawerProps): React.ReactElement {
  const { snapshot, deviceLocks, permitEvaluations, stagedDrafts } = site;
  const selectedNode =
    snapshot.topology.nodes.find((n) => n.id === selectedNodeId) ??
    snapshot.topology.nodes[0];

  const switchableDevices = useMemo(
    () => snapshot.topology.nodes.filter((n) => Boolean(n.device)),
    [snapshot.topology.nodes],
  );

  // Dynamic critical load nodes eligible for Service Goal restoration search
  const candidateLoadNodes = useMemo(
    () =>
      snapshot.topology.nodes.filter(
        (n) =>
          (n.kind === 'RACK_LOAD' ||
            n.kind === 'PDU' ||
            n.kind === 'PUMP' ||
            n.kind === 'EQUIPMENT') &&
          n.criticality > 0,
      ),
    [snapshot.topology.nodes],
  );

  const defaultSimDeviceId = useMemo(() => {
    const lockedSorted = Object.values(deviceLocks)
      .filter((dl) => dl.lockCount > 0)
      .sort((a, b) => {
        if (b.activePermitIds.length !== a.activePermitIds.length) {
          return b.activePermitIds.length - a.activePermitIds.length;
        }
        if (b.lockCount !== a.lockCount) return b.lockCount - a.lockCount;
        const kindA = snapshot.topology.nodes.find((n) => n.id === a.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
        const kindB = snapshot.topology.nodes.find((n) => n.id === b.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
        return kindB - kindA;
      });
    return lockedSorted[0]?.deviceId ?? switchableDevices[0]?.id ?? '';
  }, [deviceLocks, snapshot.topology.nodes, switchableDevices]);

  const defaultLoadNodeId = useMemo(
    () =>
      candidateLoadNodes.find((n) => n.kind === 'RACK_LOAD')?.id ??
      candidateLoadNodes[0]?.id ??
      '',
    [candidateLoadNodes],
  );

  const [simDeviceId, setSimDeviceId] = useState<Id>(defaultSimDeviceId);
  const [simDesiredPos, setSimDesiredPos] = useState<'CLOSED' | 'OPEN'>('CLOSED');
  const [restoreLoadGoal, setRestoreLoadGoal] = useState<boolean>(true);
  const [serviceGoalNodeId, setServiceGoalNodeId] = useState<Id>(defaultLoadNodeId);
  const [internalQueuedActions, setInternalQueuedActions] = useState<SwitchAction[]>([]);
  const [meterReadingInput, setMeterReadingInput] = useState<string>('0.0');
  const [instrumentInput, setInstrumentInput] = useState<string>('FLUKE-87V-CAL');
  const [selectedMeterId, setSelectedMeterId] = useState<Id>('');
  const [includeLiveDeadLive, setIncludeLiveDeadLive] = useState<boolean>(true);
  const [ldlSourceLabel, setLdlSourceLabel] = useState<string>('Known Live Reference Bus');
  const [ldlPreLive, setLdlPreLive] = useState<string>('480.0');
  const [ldlPostLive, setLdlPostLive] = useState<string>('480.0');
  const [meterFeedback, setMeterFeedback] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [switchFeedback, setSwitchFeedback] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [inlineRunbookOpen, setInlineRunbookOpen] = useState<boolean>(false);
  const [inlineHandoverTab, setInlineHandoverTab] = useState<'handover' | 'e3' | null>(null);

  const activeQueue = queuedActions ?? internalQueuedActions;
  const updateQueue = (next: SwitchAction[]) => {
    if (onQueuedActionsChange) {
      onQueuedActionsChange(next);
    } else {
      setInternalQueuedActions(next);
    }
  };

  // Reset facility-scoped defaults when switching sites
  useEffect(() => {
    setServiceGoalNodeId(defaultLoadNodeId);
    if (!switchableDevices.some((d) => d.id === simDeviceId)) {
      setSimDeviceId(defaultSimDeviceId);
    }
    setSwitchFeedback(null);
    setMeterFeedback(null);
    if (!onQueuedActionsChange) {
      setInternalQueuedActions([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.siteId, defaultLoadNodeId, defaultSimDeviceId]);

  // Sync simulator device when user clicks a switchable breaker/valve on canvas
  useEffect(() => {
    if (selectedNode?.device) {
      setSimDeviceId(selectedNode.id);
      const obs = snapshot.observations[selectedNode.id];
      const currentlyOpen =
        obs?.position === 'OPEN' ||
        obs?.position === 'LOCKED_OPEN' ||
        obs?.position === 'FAILED_OPEN';
      setSimDesiredPos(currentlyOpen ? 'CLOSED' : 'OPEN');
    } else if (!switchableDevices.some((d) => d.id === simDeviceId) && defaultSimDeviceId) {
      setSimDeviceId(defaultSimDeviceId);
    }
  }, [selectedNode, snapshot.observations, switchableDevices, simDeviceId, defaultSimDeviceId]);

  // Match permit strictly by targetNodeId, requiredMeterIds covering a selected meter node, or active claims on selectedNode.id
  const nodeMeter = useMemo(
    () =>
      selectedNode
        ? snapshot.topology.meters.find(
            (m) => m.nodeId === selectedNode.id || m.id === selectedNode.id,
          )
        : undefined,
    [selectedNode, snapshot.topology.meters],
  );

  const activePermit: Permit | undefined = useMemo(() => {
    if (!selectedNode) return undefined;
    const allPermits = Object.values(snapshot.permits);

    // 1. Direct target equipment match
    const targetMatch = allPermits.find((p) => p.scope.targetNodeId === selectedNode.id);
    if (targetMatch) return targetMatch;

    // 2. Selected node is a required meter point for a permit
    if (nodeMeter) {
      const meterMatch = allPermits.find((p) =>
        p.scope.requiredMeterIds.includes(nodeMeter.id),
      );
      if (meterMatch) return meterMatch;
    }

    // 3. Selected node is a bleed valve or accumulator linked to a permit's residualIds
    const matchingResidualIds = new Set<Id>(
      snapshot.topology.residuals
        .filter(
          (r) =>
            r.reservoir.nodeId === selectedNode.id ||
            r.bleedDeviceIds.includes(selectedNode.id),
        )
        .map((r) => r.id),
    );
    if (matchingResidualIds.size > 0) {
      const resMatch = allPermits.find((p) =>
        p.scope.residualIds.some((rid) => matchingResidualIds.has(rid)),
      );
      if (resMatch) return resMatch;
    }

    // 4. Active lock claims on selectedNode.id (prefer current operator's active claim if multiple share device)
    const activeClaimPermitIds = new Set<Id>(deviceLocks[selectedNode.id]?.activePermitIds ?? []);
    const operatorClaimPermitIds = new Set<Id>();
    for (const claim of Object.values(snapshot.claims)) {
      if (claim.releasedAt) continue;
      const eqLock = snapshot.equipmentLocks[claim.equipmentLockId];
      if (eqLock && !eqLock.removedAt && eqLock.deviceId === selectedNode.id) {
        activeClaimPermitIds.add(claim.permitId);
        if (claim.workerAccountId === currentUser.accountId) {
          operatorClaimPermitIds.add(claim.permitId);
        }
      }
    }
    return (
      allPermits.find((p) => operatorClaimPermitIds.has(p.id)) ??
      allPermits.find((p) => activeClaimPermitIds.has(p.id))
    );
  }, [
    selectedNode,
    nodeMeter,
    snapshot.permits,
    snapshot.topology.residuals,
    snapshot.claims,
    snapshot.equipmentLocks,
    deviceLocks,
    currentUser.accountId,
  ]);

  const allowedMeterIds = useMemo(
    () => activePermit?.scope.requiredMeterIds ?? [],
    [activePermit],
  );

  const allowedMeters = useMemo(
    () => snapshot.topology.meters.filter((m) => allowedMeterIds.includes(m.id)),
    [snapshot.topology.meters, allowedMeterIds],
  );

  const effectiveMeterId =
    selectedMeterId && allowedMeterIds.includes(selectedMeterId)
      ? selectedMeterId
      : nodeMeter && allowedMeterIds.includes(nodeMeter.id)
        ? nodeMeter.id
        : (allowedMeterIds[0] ?? '');

  // Sync meter selection strictly within activePermit.scope.requiredMeterIds
  useEffect(() => {
    if (selectedMeterId !== effectiveMeterId) {
      setSelectedMeterId(effectiveMeterId);
    }
  }, [selectedMeterId, effectiveMeterId]);

  const selectedMeter = useMemo(
    () => allowedMeters.find((m) => m.id === effectiveMeterId),
    [allowedMeters, effectiveMeterId],
  );

  // Adjust default Live-Dead-Live reference reading for DC vs 480V electrical meters
  useEffect(() => {
    if (!selectedMeter || selectedMeter.unit !== 'V') return;
    const isDc =
      selectedMeter.id.toUpperCase().includes('DC') ||
      selectedMeter.label.toUpperCase().includes('DC') ||
      selectedMeter.label.includes('800');
    setLdlPreLive(isDc ? '800.0' : '480.0');
    setLdlPostLive(isDc ? '800.0' : '480.0');
    setLdlSourceLabel(isDc ? '800V DC Known Live Reference' : '480V AC Known Live Bus');
  }, [selectedMeter]);

  // All bleed/discharge devices relevant to the active permit or selected node (NEVER hardcoded bleedDevices[0])
  const relevantBleedDevices = useMemo(() => {
    const bleedIdSet = new Set<Id>();
    if (selectedNode?.kind === 'BLEED_VALVE') {
      bleedIdSet.add(selectedNode.id);
    }
    if (selectedNode?.kind === 'ACCUMULATOR') {
      for (const res of snapshot.topology.residuals) {
        if (res.reservoir.nodeId === selectedNode.id) {
          for (const bid of res.bleedDeviceIds) bleedIdSet.add(bid);
        }
      }
    }
    if (activePermit) {
      for (const rid of activePermit.scope.residualIds) {
        const res = snapshot.topology.residuals.find((r) => r.id === rid);
        if (res) {
          for (const bid of res.bleedDeviceIds) bleedIdSet.add(bid);
        }
      }
      for (const req of activePermit.isolationRequirements) {
        if (req.purpose === 'DISSIPATE') {
          bleedIdSet.add(req.deviceId);
        }
      }
    } else if (bleedIdSet.size === 0) {
      // Unpermitted node: expose bleeds for any currently unresolved site residuals
      for (const rid of site.proofReachability.unresolvedResidualIds) {
        const res = snapshot.topology.residuals.find((r) => r.id === rid);
        if (res) {
          for (const bid of res.bleedDeviceIds) bleedIdSet.add(bid);
        }
      }
    }
    return snapshot.topology.nodes.filter((n) => bleedIdSet.has(n.id));
  }, [
    selectedNode,
    activePermit,
    snapshot.topology.residuals,
    snapshot.topology.nodes,
    site.proofReachability.unresolvedResidualIds,
  ]);

  const handleComputeMinCut = async () => {
    if (!selectedNode) return;
    setBusyKey('mincut');
    try {
      const res = await callResolver('computeMinCut', {
        siteId: snapshot.siteId,
        equipmentId: selectedNode.id,
      });
      if (res.ok) {
        onIsolationPlanChange(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const buildServiceGoal = () => {
    if (!restoreLoadGoal || !serviceGoalNodeId) return undefined;
    if (!candidateLoadNodes.some((n) => n.id === serviceGoalNodeId)) return undefined;
    return { targetNodeId: serviceGoalNodeId, minEnergizedPorts: 1 };
  };

  const handleRunSimulation = async (overrideActions?: SwitchAction[]) => {
    const actions: SwitchAction[] =
      overrideActions && overrideActions.length > 0
        ? overrideActions
        : simDeviceId
          ? [{ deviceId: simDeviceId, desiredPosition: simDesiredPos }]
          : [];
    if (actions.length === 0) return;

    setBusyKey('sim');
    setSwitchFeedback(null);
    try {
      const res = await callResolver('simulateSwitch', {
        siteId: snapshot.siteId,
        actions,
        serviceGoal: buildServiceGoal(),
      });
      if (res.ok) {
        onSimulationChange(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleQueueStep = () => {
    if (!simDeviceId) return;
    const filtered = activeQueue.filter((a) => a.deviceId !== simDeviceId);
    updateQueue([...filtered, { deviceId: simDeviceId, desiredPosition: simDesiredPos }]);
  };

  const handleRemoveQueuedStep = (deviceId: Id) => {
    updateQueue(activeQueue.filter((a) => a.deviceId !== deviceId));
  };

  const handleExecuteSafeActions = async (actionsToExecute: SwitchAction[]) => {
    if (actionsToExecute.length === 0) return;
    setBusyKey('exec-switch');
    setSwitchFeedback(null);
    try {
      let currentStamp = snapshot.stamp;
      let latestSite: SiteViewPayload | null = null;
      for (const act of actionsToExecute) {
        const res = await callResolver('operateUnlockedDevice', {
          siteId: snapshot.siteId,
          deviceId: act.deviceId,
          desiredPosition: act.desiredPosition,
          expectedStamp: currentStamp,
          commandId: makeCommandId(`switch-${act.deviceId.toLowerCase()}`),
        });
        if (!res.ok) {
          setSwitchFeedback({ tone: 'danger', text: res.message });
          if (latestSite) onSiteUpdated(latestSite);
          return;
        }
        latestSite = res.data;
        currentStamp = res.data.snapshot.stamp;
      }
      if (latestSite) {
        onSiteUpdated(latestSite);
        onSimulationChange(null);
        updateQueue([]);
        setSwitchFeedback({
          tone: 'success',
          text: `Executed safe switch sequence: ${actionsToExecute.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')} ✓`,
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePermitPhase = async (targetPhase: 'WORK_ACTIVE' | 'CLEARANCE_REQUESTED' | 'RESTORED') => {
    if (!activePermit) return;
    setBusyKey(`phase-${targetPhase}`);
    setMeterFeedback(null);
    try {
      const res = await callResolver('transitionPermitPhase', {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        targetPhase,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId(`phase-${targetPhase.toLowerCase()}`),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePersonalLockMutation = async (action: 'affix' | 'release') => {
    if (!activePermit) return;
    setBusyKey(action);
    try {
      const method = action === 'affix' ? 'affixPersonalLock' : 'releasePersonalLock';
      const res = await callResolver(method, {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        deviceIds: selectedNode?.device ? [selectedNode.id] : undefined,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId(action),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleBleed = async (bleedDeviceId: Id, currentlyOpen: boolean) => {
    setBusyKey(`bleed-${bleedDeviceId}`);
    setMeterFeedback(null);
    try {
      const res = await callResolver('toggleBleedValve', {
        siteId: snapshot.siteId,
        deviceId: bleedDeviceId,
        desiredPosition: currentlyOpen ? 'CLOSED' : 'OPEN',
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId(`bleed-${bleedDeviceId.toLowerCase()}`),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setMeterFeedback({
          tone: 'success',
          text: `${bleedDeviceId} set to ${currentlyOpen ? 'CLOSED' : 'OPEN (VENTING)'} ✓`,
        });
      } else {
        setMeterFeedback({
          tone: 'danger',
          text: res.message,
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRecordMeter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePermit || !effectiveMeterId || !allowedMeterIds.includes(effectiveMeterId)) return;
    setBusyKey('meter');
    setMeterFeedback(null);
    try {
      const readingTrimmed = meterReadingInput.trim();
      const liveDeadLiveCheck: LiveDeadLiveCheck | undefined =
        selectedMeter?.unit === 'V' && includeLiveDeadLive
          ? {
              knownLiveSourceLabel: ldlSourceLabel.trim() || 'Known Live Reference',
              preTestLiveReading: ldlPreLive.trim() || '480.0',
              targetDeadReading: readingTrimmed,
              postTestLiveReading: ldlPostLive.trim() || '480.0',
              unit: 'V',
            }
          : undefined;

      const res = await callResolver('recordMeterEvidence', {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        meterId: effectiveMeterId,
        reading: readingTrimmed,
        instrumentId: instrumentInput.trim() || 'FLUKE-87V-CAL',
        ...(liveDeadLiveCheck ? { liveDeadLiveCheck } : {}),
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('meter'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setMeterFeedback({
          tone: 'success',
          text: `Verified exact ${readingTrimmed} zero-energy reading on ${effectiveMeterId}${liveDeadLiveCheck ? ' with NFPA 70E Live-Dead-Live proof' : ''}.`,
        });
      } else {
        const isLiveEnergy =
          res.code === 'GUARD_BLOCKED' &&
          (res.details?.eventType === 'METER_LIVE_DETECTED' ||
            res.message.includes('METER_LIVE_DETECTED') ||
            res.message.toUpperCase().includes('LIVE ENERGY'));
        setMeterFeedback({
          tone: 'danger',
          text: isLiveEnergy
            ? `Live Energy Detected — ${res.message}`
            : res.message,
        });
        if (res.code === 'GUARD_BLOCKED') {
          const refreshed = await callResolver(
            'getSiteState',
            { siteId: snapshot.siteId },
            { silent: true },
          );
          if (refreshed.ok) {
            onSiteUpdated(refreshed.data);
          }
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolveDraft = async (draftId: Id, action: 'APPLY' | 'DISMISS') => {
    setBusyKey(`draft-${draftId}`);
    try {
      const res = await callResolver('dismissOrApplyDraft', {
        siteId: snapshot.siteId,
        draftId,
        action,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('draft'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAskRovo = () => {
    const selectedGoalNode = candidateLoadNodes.find((n) => n.id === serviceGoalNodeId);
    const goalPhrase = selectedGoalNode
      ? ` to restore service to ${selectedGoalNode.label} (${selectedGoalNode.id})`
      : '';
    const prompt = simulation && simulation.decision === 'BLOCKED'
      ? `Simulate ${simulation.requestedActions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ') || `${simDeviceId}→${simDesiredPos}`} on site ${snapshot.siteId} (revision ${snapshot.revision}) and find a verified conflict-free switching sequence${goalPhrase} without exposing ${simulation.allBlockingPermits.map((b) => b.issueKey).join(', ')}.`
      : `Inspect OSHA 1910.147 isolation, bleed valves, zero-energy meters, and Group Lockbox contention for equipment ${selectedNode?.id ?? snapshot.topology.nodes[0]?.id ?? 'equipment'}${activePermit ? ` (permit ${activePermit.issueKey})` : ''} on site ${snapshot.siteId}.`;
    void openRovoSafetyOfficer(prompt);
  };

  // Determine lock summary for selected node or active permit's primary shared device
  const inspectedLockSummary =
    (selectedNode && deviceLocks[selectedNode.id]) ||
    (activePermit?.scope.mandatoryDeviceIds[0]
      ? deviceLocks[activePermit.scope.mandatoryDeviceIds[0]]
      : undefined);

  // Scope personal lock check to selected isolator when a device is selected, or permit-wide otherwise (#8 item 16)
  const userHoldsPersonalLockOnScope = useMemo(() => {
    if (!activePermit) return false;
    const targetDeviceId = selectedNode?.device ? selectedNode.id : undefined;
    return Object.values(snapshot.claims).some((c) => {
      if (
        c.permitId !== activePermit.id ||
        c.workerAccountId !== currentUser.accountId ||
        Boolean(c.releasedAt)
      ) {
        return false;
      }
      if (!targetDeviceId) return true;
      const eq = snapshot.equipmentLocks[c.equipmentLockId];
      return Boolean(eq && !eq.removedAt && eq.deviceId === targetDeviceId);
    });
  }, [snapshot.claims, snapshot.equipmentLocks, activePermit, currentUser.accountId, selectedNode]);

  const pendingDrafts = stagedDrafts.filter((d) => d.status === 'PENDING');
  const relatedEval = activePermit ? permitEvaluations[activePermit.id] : undefined;
  const selectedObs = selectedNode ? snapshot.observations[selectedNode.id] : undefined;
  const primarySimWitness = useMemo(
    () => selectPrimarySimulationWitness(simulation, selectedNode?.id),
    [simulation, selectedNode?.id],
  );

  const simulationWitnesses = useMemo(() => {
    if (!simulation || simulation.decision !== 'BLOCKED') return [];
    const witnesses: Witness[] = [];
    for (const bp of simulation.allBlockingPermits) {
      for (const w of bp.witnesses) witnesses.push(w);
    }
    for (const bp of simulation.newlyExposedPermits) {
      for (const w of bp.witnesses) witnesses.push(w);
    }
    return witnesses;
  }, [simulation]);

  const hasBackfeedHazard = Boolean(
    simulation &&
      simulation.decision === 'BLOCKED' &&
      (simulationWitnesses.length > 0 ||
        simulation.newlyExposedPermits.length > 0 ||
        simulation.residualsRecharged.length > 0),
  );

  const transformerNodeIds = useMemo(
    () =>
      new Set(
        snapshot.topology.nodes
          .filter((n) => n.kind === 'TRANSFORMER')
          .map((n) => n.id),
      ),
    [snapshot.topology.nodes],
  );

  const hasStepUpBackfeed = useMemo(
    () =>
      hasBackfeedHazard &&
      simulationWitnesses.some((w) =>
        w.nodeIds.some((nid) => transformerNodeIds.has(nid)),
      ),
    [hasBackfeedHazard, simulationWitnesses, transformerNodeIds],
  );

  // Relevant unresolved residual badge (scoped to active permit when available)
  const relevantUnresolvedResiduals = useMemo(() => {
    const unresolved = new Set(site.proofReachability.unresolvedResidualIds);
    const scopedIds = activePermit
      ? activePermit.scope.residualIds.filter((rid) => unresolved.has(rid))
      : site.proofReachability.unresolvedResidualIds;
    return scopedIds.map((rid) => {
      const spec = snapshot.topology.residuals.find((r) => r.id === rid);
      return spec ? `${spec.id} (${spec.nominalReading} ${spec.unit})` : rid;
    });
  }, [activePermit, site.proofReachability.unresolvedResidualIds, snapshot.topology.residuals]);

  const trappedResidualBadgeText =
    relevantUnresolvedResiduals.length === 0
      ? 'BLED ✓'
      : `${relevantUnresolvedResiduals.join(', ')} TRAPPED`;

  // Safe execution eligibility (strictly when NO_MODELED_CONFLICT and zero locks on all target devices)
  const canExecuteSimulatedActions = Boolean(
    simulation &&
      simulation.decision === 'NO_MODELED_CONFLICT' &&
      simulation.requestedActions.length > 0 &&
      simulation.requestedActions.every((a) => (deviceLocks[a.deviceId]?.lockCount ?? 0) === 0),
  );

  const canExecuteSafeAlternative = Boolean(
    simulation?.safeAlternative &&
      (simulation.safeAlternative.status === 'OPTIMAL' ||
        simulation.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
      simulation.safeAlternative.actions.length > 0 &&
      simulation.safeAlternative.actions.every(
        (a) => (deviceLocks[a.deviceId]?.lockCount ?? 0) === 0,
      ),
  );

  const triggerOpenRunbook = () => {
    if (!selectedNode) return;
    if (onOpenRunbookModal) {
      onOpenRunbookModal(selectedNode.id, activePermit?.id);
    } else {
      setInlineRunbookOpen(true);
    }
  };

  const triggerOpenHandover = (tab: 'handover' | 'e3' = 'handover') => {
    if (!activePermit) return;
    if (onOpenHandoverModal) {
      onOpenHandoverModal(activePermit.id, tab);
    } else {
      setInlineHandoverTab(tab);
    }
  };

  return (
    <aside className="ze-inspector" aria-label="Equipment and Group Lockbox Inspector">
      {/* 1. Selected Equipment Header */}
      {selectedNode && (
        <section className="ze-card">
          <div className="ze-card-title">
            <span>Selected Equipment</span>
            <span className="ze-pill" data-tone={relatedEval?.zeroEnergyVerified ? 'verified' : 'fluid'}>
              {selectedNode.kind}
            </span>
          </div>
          <div className="ze-row">
            <div>
              <strong className="ze-mono">{selectedNode.id}</strong> — {selectedNode.label}
            </div>
            <select
              className="ze-select"
              aria-label="Jump to equipment node"
              value={selectedNode.id}
              onChange={(e) => onSelectNode(e.target.value)}
            >
              {snapshot.topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} ({n.kind})
                </option>
              ))}
            </select>
          </div>
          <div className="ze-kv-list">
            <span className="ze-kv-key">Zone / Rating</span>
            <span className="ze-kv-val">
              {selectedNode.zoneIds.join(', ') || '—'} · {selectedNode.ratedLabel ?? '—'}
            </span>
            <span className="ze-kv-key">Ports</span>
            <span className="ze-kv-val">
              {selectedNode.ports.map((p) => `${p.id}:${p.carrier.replace('ELECTRICAL_', '').replace('PRESSURIZED_', '')}`).join(', ')}
            </span>
            {selectedObs && (
              <>
                <span className="ze-kv-key">Observed State</span>
                <span className="ze-kv-val">
                  {selectedObs.position} {selectedObs.fault !== 'NONE' ? `[FAULT: ${selectedObs.fault}]` : ''}
                </span>
              </>
            )}
            {selectedNode.device && !selectedNode.device.approvedIsolationDevice && (
              <>
                <span className="ze-kv-key">OSHA 1910.147(b)</span>
                <span className="ze-kv-val">NON-ISOLATING CONTROL CIRCUIT</span>
              </>
            )}
          </div>
          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn"
              data-variant="primary"
              disabled={busyKey === 'mincut'}
              onClick={() => void handleComputeMinCut()}
            >
              {busyKey === 'mincut' ? 'Solving Min-Cut…' : `Compute Min-Cut Isolation (${selectedNode.id})`}
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-testid="open-runbook-modal-btn"
              onClick={triggerOpenRunbook}
            >
              📋 Runbook &amp; Tag/Cert
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant="rovo"
              onClick={handleAskRovo}
            >
              ✦ Ask Rovo
            </button>
          </div>

          {/* Min-Cut Result Card */}
          {isolationPlan && (
            <div
              className="ze-card"
              data-tone={
                isolationPlan.status === 'OPTIMAL'
                  ? 'success'
                  : isolationPlan.status === 'CANNOT_ISOLATE'
                    ? 'danger'
                    : 'warning'
              }
            >
              <div className="ze-row">
                <strong className="ze-mono">
                  MIN-CUT: {isolationPlan.status} ({isolationPlan.targetNodeId})
                </strong>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => onIsolationPlanChange(null)}
                >
                  Clear
                </button>
              </div>
              {isolationPlan.status === 'OPTIMAL' && (
                <div className="ze-col">
                  <div className="ze-mono">
                    Isolators: {isolationPlan.isolators.map((i, idx) => `[L${idx + 1}] ${i.deviceId}=${i.requiredPosition}`).join(', ') || 'None'}
                  </div>
                  <div className="ze-mono">
                    Bleed: {isolationPlan.dischargeRequirements.map((b, idx) => `[B${idx + 1}] ${b.deviceId}=${b.requiredPosition}`).join(', ') || 'None'} · Meters: {isolationPlan.meterIds.map((m, idx) => `[M${idx + 1}] ${m}`).join(', ') || 'None'}
                  </div>
                  <div className="ze-help-text">
                    Collateral Loss: {isolationPlan.affectedLoadIds.join(', ') || 'None'} · Redundancy Impact (1-of-2 Feed): {isolationPlan.lostRedundancyIds.join(', ') || 'None'}
                  </div>
                </div>
              )}
              {isolationPlan.status === 'CANNOT_ISOLATE' && (
                <div className="ze-mono">
                  PROVEN UNCUTTABLE: Faulted device blocks isolation ({isolationPlan.blockingWitnesses[0]?.nodeIds.join(' → ') || 'credible path active'}).
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 2. Multi-Step What-If Counterfactual Switch Simulator + Safe Switch Execution */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>🧪 What-If Switch Simulator</span>
          <span className="ze-pill" data-tone="warning">MULTI-STEP SANDBOX</span>
        </div>
        <div className="ze-row-wrap">
          <select
            className="ze-select"
            aria-label="Switch device to simulate"
            value={simDeviceId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSimDeviceId(nextId);
              const obs = snapshot.observations[nextId];
              const isOpen =
                obs?.position === 'OPEN' ||
                obs?.position === 'LOCKED_OPEN' ||
                obs?.position === 'FAILED_OPEN';
              setSimDesiredPos(isOpen ? 'CLOSED' : 'OPEN');
            }}
          >
            {switchableDevices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.id} ({snapshot.observations[d.id]?.position ?? 'OPEN'})
              </option>
            ))}
          </select>
          <select
            className="ze-select"
            aria-label="Desired switch position"
            value={simDesiredPos}
            onChange={(e) => setSimDesiredPos(e.target.value as 'CLOSED' | 'OPEN')}
          >
            <option value="CLOSED">→ CLOSED</option>
            <option value="OPEN">→ OPEN</option>
          </select>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="warning"
            disabled={busyKey === 'sim' || !simDeviceId}
            onClick={() => void handleRunSimulation()}
          >
            {busyKey === 'sim' ? 'Simulating…' : 'Simulate'}
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            disabled={!simDeviceId}
            onClick={handleQueueStep}
          >
            + Queue Step
          </button>
        </div>

        {/* Multi-Step Switch Action Queue */}
        {activeQueue.length > 0 && (
          <div className="ze-card" data-testid="whatif-queue-box">
            <div className="ze-row">
              <span className="ze-field-label">Queued Switch Sequence ({activeQueue.length})</span>
              <div className="ze-row-wrap">
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="warning"
                  disabled={busyKey === 'sim'}
                  onClick={() => void handleRunSimulation(activeQueue)}
                >
                  Simulate Queue ({activeQueue.length})
                </button>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => updateQueue([])}
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="ze-row-wrap">
              {activeQueue.map((act, idx) => (
                <span key={`${act.deviceId}-${idx}`} className="ze-pill" data-tone="warning">
                  {idx + 1}. {act.deviceId}→{act.desiredPosition}
                  <button
                    type="button"
                    className="ze-btn ze-btn-sm"
                    aria-label={`Remove queued step ${act.deviceId}`}
                    onClick={() => handleRemoveQueuedStep(act.deviceId)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Dynamic Service Goal Load Selector (All critical loads on active site) */}
        {candidateLoadNodes.length > 0 && (
          <div className="ze-row-wrap">
            <label className="ze-row-wrap">
              <input
                type="checkbox"
                checked={restoreLoadGoal}
                onChange={(e) => setRestoreLoadGoal(e.target.checked)}
              />
              <span>Service Goal: Restore</span>
            </label>
            <select
              className="ze-select"
              aria-label="Service goal target load node"
              value={serviceGoalNodeId}
              disabled={!restoreLoadGoal}
              onChange={(e) => setServiceGoalNodeId(e.target.value)}
            >
              {candidateLoadNodes.map((loadNode) => (
                <option key={loadNode.id} value={loadNode.id}>
                  {loadNode.id} — {loadNode.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {switchFeedback && (
          <div className="ze-card" data-tone={switchFeedback.tone}>
            <span className="ze-mono">{switchFeedback.text}</span>
          </div>
        )}

        {simulation && (
          <div
            className="ze-card"
            data-testid="simulation-verdict-card"
            data-tone={
              simulation.decision === 'BLOCKED'
                ? 'danger'
                : simulation.decision === 'UNKNOWN'
                  ? 'warning'
                  : 'success'
            }
          >
            <div className="ze-row">
              <div className="ze-row-wrap">
                <strong className="ze-mono" data-testid="simulation-verdict-heading">
                  {simulation.decision === 'BLOCKED'
                    ? hasBackfeedHazard
                      ? '⚡ BACKFEED HAZARD · REFUSED / BLOCKED'
                      : `REFUSED / BLOCKED: ${simulation.allBlockingPermits.length} BLOCKING PERMITS`
                    : simulation.decision === 'UNKNOWN'
                      ? 'UNKNOWN / UNVERIFIED — Cannot Confirm Safe'
                      : 'No Modeled Conflict'}
                </strong>
                {hasBackfeedHazard && (
                  <span
                    className="ze-pill"
                    data-tone="danger"
                    data-testid="backfeed-blocking-count"
                  >
                    {simulation.allBlockingPermits.length} BLOCKING PERMIT
                    {simulation.allBlockingPermits.length === 1 ? '' : 'S'}
                  </span>
                )}
                {hasStepUpBackfeed && (
                  <span
                    className="ze-pill"
                    data-tone="elec"
                    data-testid="backfeed-step-up-badge"
                    title="Hazard witness path crosses a transformer node (step-up backfeed)"
                  >
                    STEP-UP
                  </span>
                )}
              </div>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => onSimulationChange(null)}
              >
                Reset
              </button>
            </div>

            {simulation.decision === 'NO_MODELED_CONFLICT' && (
              <div className="ze-col">
                <p className="ze-help-text">
                  No modeled backfeed or lockbox conflict in digital-twin snapshot rev {simulation.snapshotRevision}; physical field LOTO verification is still required before actuation.
                </p>
                {canExecuteSimulatedActions && (
                  <button
                    type="button"
                    className="ze-btn ze-btn-sm"
                    data-variant="success"
                    data-testid="execute-safe-switch-btn"
                    disabled={busyKey === 'exec-switch'}
                    onClick={() => void handleExecuteSafeActions(simulation.requestedActions)}
                  >
                    {busyKey === 'exec-switch'
                      ? 'Executing Safe Switch…'
                      : `⚡ Execute Safe Switch (${simulation.requestedActions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')})`}
                  </button>
                )}
              </div>
            )}

            {simulation.decision === 'UNKNOWN' && (
              <p className="ze-help-text">
                Unverified topology or unknown/faulted device telemetry prevents safety confirmation. Treat equipment as energized until verified.
              </p>
            )}

            {simulation.decision === 'BLOCKED' && (
              <div className="ze-col">
                {primarySimWitness && (
                  <div className="ze-mono" data-testid="witness-path-text">
                    Witness ({primarySimWitness.physicalHops} hops):{' '}
                    {primarySimWitness.nodeIds
                      .map((nid, idx) => (idx === 0 ? nid : `${['①', '②', '③', '④', '⑤'][idx - 1] ?? '→'}→ ${nid}`))
                      .join(' ')}
                  </div>
                )}
                <div className="ze-row-wrap">
                  {simulation.allBlockingPermits.map((bp) => (
                    <button
                      key={bp.permitId}
                      type="button"
                      className="ze-btn ze-btn-sm"
                      data-variant="danger"
                      disabled={Boolean(bp.redacted)}
                      onClick={() => void openJiraIssue(bp.issueKey)}
                    >
                      {bp.redacted ? '[Restricted Permit]' : `${bp.issueKey} (${bp.holderDisplayNames.join(', ') || 'Locked'}) ↗`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Safe Alternative Card — ONLY emerald when OPTIMAL/FEASIBLE_UNPROVEN with actions */}
            {simulation.safeAlternative &&
              ((simulation.safeAlternative.status === 'OPTIMAL' ||
                simulation.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
              simulation.safeAlternative.actions.length > 0 ? (
                <div className="ze-card" data-tone="success" data-testid="safe-alternative-card">
                  <div className="ze-row">
                    <strong className="ze-mono">Verified Safe Alternative ✓</strong>
                    <span className="ze-pill" data-tone="verified">
                      {simulation.safeAlternative.actions
                        .map((a) => `${a.deviceId}→${a.desiredPosition}`)
                        .join(', ')}
                    </span>
                  </div>
                  {simulation.safeAlternative.energizedPathNodeIds.length > 0 && (
                    <div className="ze-mono">
                      Emerald Path: {simulation.safeAlternative.energizedPathNodeIds.join(' → ')}
                    </div>
                  )}
                  <p className="ze-help-text">{simulation.safeAlternative.summary}</p>
                  {canExecuteSafeAlternative && (
                    <button
                      type="button"
                      className="ze-btn ze-btn-sm"
                      data-variant="success"
                      data-testid="execute-safe-alternative-btn"
                      disabled={busyKey === 'exec-switch'}
                      onClick={() =>
                        void handleExecuteSafeActions(simulation.safeAlternative?.actions ?? [])
                      }
                    >
                      {busyKey === 'exec-switch'
                        ? 'Executing Safe Alternative…'
                        : `⚡ Execute Safe Switch (${simulation.safeAlternative.actions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')})`}
                    </button>
                  )}
                </div>
              ) : (
                <div
                  className="ze-card"
                  data-tone={simulation.safeAlternative.status === 'INFEASIBLE' ? 'danger' : 'warning'}
                  data-testid="safe-alternative-warning"
                >
                  <div className="ze-row">
                    <strong className="ze-mono">
                      No Safe Alternative Restoration Sequence Found
                    </strong>
                    <span className="ze-pill" data-tone="warning">
                      {simulation.safeAlternative.status}
                    </span>
                  </div>
                  <p className="ze-help-text">{simulation.safeAlternative.summary}</p>
                </div>
              ))}
          </div>
        )}
      </section>

      {/* 3. Group Lockbox, Shift Handover & E3 Exception */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>Group Lockbox (1910.147(f)(3))</span>
          <span className="ze-pill" data-tone="rovo">
            🔒 {inspectedLockSummary?.lockCount ?? 0} LOCKS
          </span>
        </div>
        {activePermit ? (
          <div className="ze-row">
            <span>
              Permit{' '}
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => void openJiraIssue(activePermit.issueKey)}
              >
                {activePermit.issueKey} ↗
              </button>
            </span>
            <span
              className="ze-pill"
              data-tone={relatedEval?.zeroEnergyVerified ? 'verified' : 'warning'}
            >
              {relatedEval?.effectiveState ?? activePermit.phase}
            </span>
          </div>
        ) : (
          <p className="ze-help-text">
            No permit directly covers {selectedNode?.id ?? 'this node'}.
          </p>
        )}

        {inspectedLockSummary && inspectedLockSummary.activePersonalLocks.length > 0 ? (
          <div className="ze-col">
            {inspectedLockSummary.activePersonalLocks.map((pl) => {
              const isMine = pl.holderAccountId === currentUser.accountId;
              return (
                <div key={pl.lockId} className="ze-row">
                  <span className="ze-mono">
                    🔒 {pl.holderDisplayName} ({pl.serial})
                  </span>
                  <span className="ze-pill" data-tone={isMine ? 'verified' : 'rovo'}>
                    {pl.issueKeys.join(', ')}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="ze-help-text">No active personal locks on this device.</p>
        )}

        {activePermit && (
          <div className="ze-row-wrap">
            {activePermit.phase === 'ZERO_ENERGY_VERIFIED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="success"
                disabled={busyKey === 'phase-WORK_ACTIVE'}
                onClick={() => void handlePermitPhase('WORK_ACTIVE')}
              >
                Start Work
              </button>
            )}
            {activePermit.phase === 'WORK_ACTIVE' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="warning"
                disabled={busyKey === 'phase-CLEARANCE_REQUESTED'}
                onClick={() => void handlePermitPhase('CLEARANCE_REQUESTED')}
              >
                Request Clearance
              </button>
            )}
            {activePermit.phase === 'CLEARANCE_REQUESTED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="primary"
                disabled={
                  busyKey === 'phase-RESTORED' || !relatedEval?.canTransitionTo.RESTORED.allowed
                }
                title={relatedEval?.canTransitionTo.RESTORED.reasons.join('; ') || 'Mark restored'}
                onClick={() => void handlePermitPhase('RESTORED')}
              >
                Mark Restored
              </button>
            )}
            {!userHoldsPersonalLockOnScope ? (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="primary"
                disabled={busyKey === 'affix'}
                onClick={() => void handlePersonalLockMutation('affix')}
              >
                🔒 Affix My Padlock ({selectedNode?.device ? selectedNode.id : activePermit.issueKey})
              </button>
            ) : (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="danger"
                disabled={busyKey === 'release'}
                onClick={() => void handlePersonalLockMutation('release')}
              >
                🔓 Release My Padlock{selectedNode?.device ? ` (${selectedNode.id})` : ' Only'}
              </button>
            )}
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-testid="open-handover-e3-btn"
              onClick={() => triggerOpenHandover('handover')}
            >
              🔁 Handover / E3
            </button>
          </div>
        )}
        <p className="ze-help-text">
          OSHA 1910.147(e)(3) &amp; (f)(4): Workers can only release their own personal lock. Use Handover for zero-gap shift relief or E3 for absent-worker supervisor removal.
        </p>
      </section>

      {/* 4. Stored Residual Bleed & Canonical 0.0 + Live-Dead-Live Meter Verification */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>Bleed &amp; Zero-Energy Test (0.0)</span>
          <span
            className="ze-pill"
            data-tone={relevantUnresolvedResiduals.length === 0 ? 'verified' : 'warning'}
          >
            {trappedResidualBadgeText}
          </span>
        </div>

        {/* Render ALL relevant bleed / discharge devices (e.g. BOTH BS & BH on Process 200 PU-201, GND-DC on Substation 500) */}
        {relevantBleedDevices.length > 0 && (
          <div className="ze-col" data-testid="inspector-bleed-list">
            {relevantBleedDevices.map((bleedDev) => {
              const obs = snapshot.observations[bleedDev.id];
              const isOpen = obs?.position === 'OPEN' || obs?.position === 'LOCKED_OPEN';
              const linkedResidual = snapshot.topology.residuals.find((r) =>
                r.bleedDeviceIds.includes(bleedDev.id),
              );
              const isElecDischarge = linkedResidual?.unit === 'V';
              const isUnresolved = linkedResidual
                ? site.proofReachability.unresolvedResidualIds.includes(linkedResidual.id)
                : false;

              return (
                <div key={bleedDev.id} className="ze-row">
                  <span className="ze-mono">
                    {bleedDev.id}:{' '}
                    {isOpen
                      ? isElecDischarge
                        ? 'OPEN (DISCHARGING)'
                        : 'OPEN (VENTING)'
                      : 'CLOSED'}
                    {linkedResidual
                      ? ` · ${linkedResidual.id} (${isUnresolved ? `${linkedResidual.nominalReading} ${linkedResidual.unit}` : '0.0 ✓'})`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className="ze-btn ze-btn-sm"
                    data-variant={isOpen ? 'default' : 'warning'}
                    disabled={busyKey === `bleed-${bleedDev.id}`}
                    onClick={() => void handleToggleBleed(bleedDev.id, isOpen)}
                  >
                    {isOpen
                      ? `Close ${bleedDev.id}`
                      : isElecDischarge
                        ? `Discharge ${bleedDev.id}`
                        : `Vent Bleed Valve ${bleedDev.id}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {activePermit && allowedMeters.length > 0 ? (
          <form className="ze-col" onSubmit={(e) => void handleRecordMeter(e)}>
            <div className="ze-row-wrap">
              <select
                className="ze-select"
                aria-label="Target meter point"
                value={effectiveMeterId}
                onChange={(e) => setSelectedMeterId(e.target.value)}
              >
                {allowedMeters.map((m) => {
                  const evs = snapshot.meters[m.id] ?? [];
                  const latestEv = evs[evs.length - 1];
                  const okZero = Boolean(latestEv && isExactZeroReading(latestEv.reading));
                  const liveDetected = Boolean(latestEv && !isExactZeroReading(latestEv.reading));
                  return (
                    <option key={m.id} value={m.id}>
                      {m.id} ({m.unit}){' '}
                      {okZero
                        ? '✓ 0.0'
                        : liveDetected
                          ? `! LIVE (${latestEv.reading})`
                          : '· Pending'}
                    </option>
                  );
                })}
              </select>
              <input
                type="text"
                className="ze-input ze-mono"
                aria-label="Canonical decimal meter reading"
                value={meterReadingInput}
                onChange={(e) => setMeterReadingInput(e.target.value)}
                placeholder="0.0"
                size={7}
              />
              <button
                type="submit"
                className="ze-btn ze-btn-sm"
                data-variant="success"
                disabled={busyKey === 'meter' || !effectiveMeterId}
              >
                Verify 0.0
              </button>
            </div>
            <div className="ze-row-wrap">
              <input
                type="text"
                className="ze-input ze-mono"
                aria-label="Calibrated instrument serial"
                value={instrumentInput}
                onChange={(e) => setInstrumentInput(e.target.value)}
                placeholder="FLUKE-87V-CAL"
              />
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => setMeterReadingInput('0.0')}
              >
                Set &quot;0.0&quot;
              </button>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => setMeterReadingInput('12.4')}
              >
                Test Live &quot;12.4&quot;
              </button>
            </div>

            {/* NFPA 70E 120.5(7) Live-Dead-Live 3-Point Meter Check for electrical (V) meters */}
            {selectedMeter?.unit === 'V' && (
              <div className="ze-card" data-testid="live-dead-live-box">
                <label className="ze-row-wrap">
                  <input
                    type="checkbox"
                    checked={includeLiveDeadLive}
                    onChange={(e) => setIncludeLiveDeadLive(e.target.checked)}
                  />
                  <span className="ze-mono">
                    <strong>NFPA 70E Live-Dead-Live 3-Point Check</strong>
                  </span>
                </label>
                {includeLiveDeadLive && (
                  <div className="ze-col">
                    <span className="ze-help-text ze-mono">
                      1. Known Live ({ldlPreLive} V) → 2. Target Dead ({meterReadingInput || '0.0'} V) → 3. Known Live Re-Verified ({ldlPostLive} V)
                    </span>
                    <div className="ze-row-wrap">
                      <input
                        type="text"
                        className="ze-input ze-mono"
                        aria-label="Known live reference source"
                        value={ldlSourceLabel}
                        onChange={(e) => setLdlSourceLabel(e.target.value)}
                        placeholder="Known Live Bus"
                      />
                      <input
                        type="text"
                        className="ze-input ze-mono"
                        aria-label="Pre-test live voltage reading"
                        value={ldlPreLive}
                        onChange={(e) => setLdlPreLive(e.target.value)}
                        size={6}
                      />
                      <input
                        type="text"
                        className="ze-input ze-mono"
                        aria-label="Post-test live voltage reading"
                        value={ldlPostLive}
                        onChange={(e) => setLdlPostLive(e.target.value)}
                        size={6}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>
        ) : (
          <p className="ze-help-text" data-testid="no-meter-permit-note">
            {activePermit
              ? `Permit ${activePermit.issueKey} requires no zero-energy meter points.`
              : `Select a permitted equipment node, locked isolator, or required meter point to record zero-energy meter evidence.`}
          </p>
        )}

        {meterFeedback && (
          <div className="ze-card" data-tone={meterFeedback.tone}>
            <span className="ze-mono">{meterFeedback.text}</span>
          </div>
        )}
      </section>

      {/* 5. Staged Rovo Remediation Drafts Tray */}
      {pendingDrafts.length > 0 && (
        <section className="ze-card" data-tone="rovo">
          <div className="ze-card-title">
            <span>✦ Staged Rovo Drafts ({pendingDrafts.length})</span>
            <span className="ze-pill" data-tone="rovo">HUMAN REVIEW</span>
          </div>
          {pendingDrafts.map((draft) => (
            <div key={draft.id} className="ze-col">
              <div className="ze-mono">
                {draft.remediationType} {draft.issueKey ? `· ${draft.issueKey}` : ''}
              </div>
              <p className="ze-help-text">{draft.rationale}</p>
              <div className="ze-row-wrap">
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="primary"
                  disabled={busyKey === `draft-${draft.id}`}
                  onClick={() => void handleResolveDraft(draft.id, 'APPLY')}
                >
                  {draftApplyLabel(draft.remediationType)}
                </button>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  disabled={busyKey === `draft-${draft.id}`}
                  onClick={() => void handleResolveDraft(draft.id, 'DISMISS')}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Inline Fallback Modals when parent does not lift modal state */}
      {inlineRunbookOpen && selectedNode && (
        <Suspense
          fallback={
            <div className="ze-modal-backdrop">
              <div className="ze-modal">
                <div className="ze-skeleton-block" />
              </div>
            </div>
          }
        >
          <LazyRunbookAndCertificateModal
            site={site}
            targetNodeId={selectedNode.id}
            permit={activePermit}
            onClose={() => setInlineRunbookOpen(false)}
          />
        </Suspense>
      )}

      {inlineHandoverTab && activePermit && (
        <Suspense
          fallback={
            <div className="ze-modal-backdrop">
              <div className="ze-modal">
                <div className="ze-skeleton-block" />
              </div>
            </div>
          }
        >
          <LazyHandoverAndE3Modal
            site={site}
            permit={activePermit}
            currentUser={currentUser}
            initialTab={inlineHandoverTab}
            onSiteUpdated={onSiteUpdated}
            onClose={() => setInlineHandoverTab(null)}
          />
        </Suspense>
      )}
    </aside>
  );
}
