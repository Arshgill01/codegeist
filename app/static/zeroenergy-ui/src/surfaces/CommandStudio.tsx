import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DeviceFaultImpact,
  Id,
  IsolationPlan,
  LayoutCoord,
  ResilienceReport,
  SimulationResult,
  SwitchAction,
  Witness,
} from '../../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  ReplayFramePayload,
  SiteSummary,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  inForgeIframe,
  makeCommandId,
  openJiraIssue,
  openRovoSafetyOfficer,
} from '../bridge';
import { AuditLedgerTab } from '../components/AuditLedgerTab';
import {
  GuidedJudgeTour,
  type JudgeDrillDescriptor,
  type JudgeDrillId,
} from '../components/GuidedJudgeTour';
import { InspectorDrawer } from '../components/InspectorDrawer';
import { OnboardingCard } from '../components/OnboardingCard';
import { PermitsTab } from '../components/PermitsTab';
import { ReplayScrubberBar } from '../components/ReplayScrubberBar';
import { ResilienceOverlayPanel } from '../components/ResilienceOverlayPanel';
import { SchematicCanvas } from '../components/SchematicCanvas';
import { SimopsTimeline } from '../components/SimopsTimeline';
import { TopologyEditor } from '../components/TopologyEditor';
import { formatShortHash } from '../utils/cryptoAndFormat';

const LazyRunbookAndCertificateModal = lazy(() =>
  import('../components/RunbookAndCertificateModal').then((m) => ({
    default: m.RunbookAndCertificateModal,
  })),
);

const LazyHandoverAndE3Modal = lazy(() =>
  import('../components/HandoverAndE3Modal').then((m) => ({
    default: m.HandoverAndE3Modal,
  })),
);

export type StudioMode = 1 | 2 | 3 | 4 | 5;

const HEAD_SYNC_COOLDOWN_MS = 5000;

function pickPreferredNodeId(site: SiteViewPayload | undefined): Id {
  const nodes = site?.snapshot.topology.nodes ?? [];
  if (nodes.length === 0) return '';
  const permits = Object.values(site?.snapshot.permits ?? {});
  const activePermitTarget =
    permits.find((p) => p.phase === 'ISOLATION_LOCKED')?.scope.targetNodeId ??
    permits.find((p) => p.phase === 'WORK_ACTIVE')?.scope.targetNodeId ??
    permits[0]?.scope.targetNodeId;
  if (activePermitTarget && nodes.some((n) => n.id === activePermitTarget)) {
    return activePermitTarget;
  }
  const nonSource = nodes.find((n) => n.sourcePorts.length === 0);
  return nonSource?.id ?? nodes[0].id;
}

function oppositeSwitchPosition(
  position: string | undefined,
  isolationPosition?: 'OPEN' | 'CLOSED',
): 'OPEN' | 'CLOSED' {
  if (position === 'OPEN' || position === 'LOCKED_OPEN' || position === 'FAILED_OPEN') {
    return 'CLOSED';
  }
  if (position === 'CLOSED' || position === 'LOCKED_CLOSED') {
    return 'OPEN';
  }
  return isolationPosition === 'CLOSED' ? 'OPEN' : 'CLOSED';
}

function buildRackServiceGoal(
  site: SiteViewPayload,
): { targetNodeId: Id; minEnergizedPorts: number } | undefined {
  const rackLoad = site.snapshot.topology.nodes.find((n) => n.kind === 'RACK_LOAD');
  if (!rackLoad) return undefined;
  const liveKeys = new Set(
    site.observedReachability.energizedPorts.map((p) => `${p.nodeId}:${p.portId}`),
  );
  const currentEnergized = rackLoad.ports.filter((p) =>
    liveKeys.has(`${rackLoad.id}:${p.id}`),
  ).length;
  const desiredPorts = Math.max(1, Math.min(rackLoad.ports.length, currentEnergized + 1));
  return { targetNodeId: rackLoad.id, minEnergizedPorts: desiredPorts };
}

function pickQuickSimTarget(site: SiteViewPayload): {
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
  serviceGoal?: { targetNodeId: Id; minEnergizedPorts: number };
} | null {
  const { topology, observations } = site.snapshot;
  const switchNodes = topology.nodes.filter((n) => Boolean(n.device));
  if (switchNodes.length === 0) return null;

  const ranked = [...switchNodes].sort((a, b) => {
    const lockA = site.deviceLocks[a.id];
    const lockB = site.deviceLocks[b.id];
    const lockedA = (lockA?.lockCount ?? 0) > 0 ? 1 : 0;
    const lockedB = (lockB?.lockCount ?? 0) > 0 ? 1 : 0;
    if (lockedB !== lockedA) return lockedB - lockedA;

    const tieA = a.kind === 'TIE_BREAKER' ? 1 : 0;
    const tieB = b.kind === 'TIE_BREAKER' ? 1 : 0;
    if (tieB !== tieA) return tieB - tieA;

    const permitsA = lockA?.activePermitIds.length ?? 0;
    const permitsB = lockB?.activePermitIds.length ?? 0;
    if (permitsB !== permitsA) return permitsB - permitsA;

    const countA = lockA?.lockCount ?? 0;
    const countB = lockB?.lockCount ?? 0;
    if (countB !== countA) return countB - countA;

    return a.id.localeCompare(b.id);
  });

  const chosen = ranked[0];
  if (!chosen) return null;

  const currentPos = observations[chosen.id]?.position;
  const desiredPosition = oppositeSwitchPosition(currentPos, chosen.device?.isolationPosition);

  return {
    deviceId: chosen.id,
    desiredPosition,
    serviceGoal: buildRackServiceGoal(site),
  };
}

function replayFrameToSiteView(frame: ReplayFramePayload): SiteViewPayload {
  return {
    snapshot: frame.snapshot,
    observedReachability: frame.observedReachability,
    proofReachability: frame.proofReachability,
    permitEvaluations: frame.permitEvaluations,
    deviceLocks: frame.deviceLocks,
    simopsPlan: frame.simopsPlan,
    liveJiraIssues: frame.liveJiraIssues,
    stagedDrafts: frame.stagedDrafts,
    headEventHash: frame.headEventHash,
    eventCount: frame.eventCount,
    activeDriftAlerts: frame.activeDriftAlerts,
  };
}

function isRedactedIssueKey(issueKey: string | undefined): boolean {
  if (!issueKey) return true;
  return issueKey.startsWith('[') || issueKey.includes('Restricted');
}

export interface CommandStudioProps {
  bootstrap: BootstrapResponse;
  scopedProjectKey?: string;
  onRefreshBootstrap: (siteId?: Id | null, options?: { preserveAlert?: boolean }) => Promise<void>;
  onSiteUpdated?: (nextSite: SiteViewPayload, options?: { preserveAlert?: boolean }) => void;
}

export function CommandStudio({
  bootstrap,
  scopedProjectKey,
  onRefreshBootstrap,
  onSiteUpdated,
}: CommandStudioProps): React.ReactElement {
  const [site, setSite] = useState<SiteViewPayload | undefined>(bootstrap.activeSite);
  const [sites, setSites] = useState<SiteSummary[]>(bootstrap.sites);
  const [mode, setMode] = useState<StudioMode>(1);
  const [selectedNodeId, setSelectedNodeId] = useState<Id>(() =>
    pickPreferredNodeId(bootstrap.activeSite),
  );
  const [isolationPlan, setIsolationPlan] = useState<IsolationPlan | null>(null);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [whatIfBannerOpen, setWhatIfBannerOpen] = useState<boolean>(false);
  const [queuedSwitchActions, setQueuedSwitchActions] = useState<SwitchAction[]>([]);
  const [showSeedModal, setShowSeedModal] = useState<boolean>(false);
  const [cleaningUp, setCleaningUp] = useState<boolean>(false);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);

  // Moonshot #1: Cryptographic Time-Travel SHA-256 Replay
  const [replayMode, setReplayMode] = useState<boolean>(false);
  const [replaySequence, setReplaySequence] = useState<number>(1);
  const [activeReplayFrame, setActiveReplayFrame] = useState<ReplayFramePayload | null>(null);
  const [replayLoading, setReplayLoading] = useState<boolean>(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const replayCacheRef = useRef<Map<string, ReplayFramePayload>>(new Map());
  const replayRequestIdRef = useRef<number>(0);

  // Moonshot #2: Automated N-1 Fault Resilience Heatmap
  const [resilienceReport, setResilienceReport] = useState<ResilienceReport | null>(null);
  const [resilienceLoading, setResilienceLoading] = useState<boolean>(false);
  const [selectedResilienceDeviceId, setSelectedResilienceDeviceId] = useState<Id | null>(null);
  const [highlightedWitness, setHighlightedWitness] = useState<Witness | null>(null);

  // Moonshot #3: Lazy Modals (Runbook / Certificate & Shift Handover / E3)
  const [runbookModalState, setRunbookModalState] = useState<{
    targetNodeId: Id;
    permitId?: Id;
    initialTab?: 'runbook' | 'certificate';
  } | null>(null);
  const [handoverModalState, setHandoverModalState] = useState<{
    permitId: Id;
    tab?: 'handover' | 'e3';
  } | null>(null);

  // Moonshot #5: Drag-to-Arrange Layout & Guided Judge Tour
  const [arrangeMode, setArrangeMode] = useState<boolean>(false);
  const [pendingNodeLayouts, setPendingNodeLayouts] = useState<Record<Id, LayoutCoord>>({});
  const [savingLayout, setSavingLayout] = useState<boolean>(false);
  const [layoutNotice, setLayoutNotice] = useState<string | null>(null);
  const [activeDrillId, setActiveDrillId] = useState<JudgeDrillId | null>(null);

  // Accessibility & Standalone Theme
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.getAttribute('data-motion') === 'reduced';
  });
  const [standaloneTheme, setStandaloneTheme] = useState<'dark' | 'light'>(() => {
    if (typeof document === 'undefined') return 'dark';
    return document.documentElement.getAttribute('data-color-mode') === 'light' ? 'light' : 'dark';
  });

  // Refs for Multi-Tab Freshness Sync (`getSiteHeadStatus`)
  const currentSiteIdRef = useRef<Id | undefined>(site?.snapshot.siteId);
  const currentStampRef = useRef<string | undefined>(site?.snapshot.stamp);
  const replayModeRef = useRef<boolean>(replayMode);
  const lastHeadSyncAtRef = useRef<number>(0);
  const headSyncInFlightRef = useRef<boolean>(false);

  currentSiteIdRef.current = site?.snapshot.siteId;
  currentStampRef.current = site?.snapshot.stamp;
  replayModeRef.current = replayMode;

  const bootSiteId = bootstrap.activeSite?.snapshot.siteId;
  const bootSiteStamp = bootstrap.activeSite?.snapshot.stamp;
  const prevBootKeyRef = useRef<string>(
    bootSiteId && bootSiteStamp ? `${bootSiteId}::${bootSiteStamp}` : '',
  );

  useEffect(() => {
    setSites(bootstrap.sites);
  }, [bootstrap.sites]);

  // Synchronize site ONLY when bootstrap.activeSite siteId or stamp genuinely changes — NEVER on selectedNodeId!
  useEffect(() => {
    const nextKey = bootSiteId && bootSiteStamp ? `${bootSiteId}::${bootSiteStamp}` : '';
    if (nextKey === prevBootKeyRef.current) {
      return;
    }
    const prevBootSiteId = prevBootKeyRef.current.split('::')[0] || undefined;
    prevBootKeyRef.current = nextKey;
    setSite(bootstrap.activeSite);
    if (!prevBootSiteId && bootSiteId) {
      setCleanupNotice(null);
    }
    if (bootstrap.activeSite) {
      const nodes = bootstrap.activeSite.snapshot.topology.nodes;
      setSelectedNodeId((prevSelected) => {
        if (nodes.some((n) => n.id === prevSelected)) return prevSelected;
        return pickPreferredNodeId(bootstrap.activeSite) || prevSelected;
      });
    }
  }, [bootSiteId, bootSiteStamp, bootstrap.activeSite]);

  const visibleSites = useMemo(() => {
    if (!scopedProjectKey) return sites;
    return sites.filter((s) => s.projectKey === scopedProjectKey);
  }, [sites, scopedProjectKey]);

  // Project-scoped guard (#8 item 16): NEVER fall back to another project's facility on jira:projectPage!
  const scopedSiteMissing = Boolean(scopedProjectKey && visibleSites.length === 0);

  // If scoped to a project that HAS facilities, ensure active site belongs to that project
  useEffect(() => {
    if (!scopedProjectKey || visibleSites.length === 0) return;
    if (site && site.snapshot.projectKey === scopedProjectKey) return;
    const targetSiteId = visibleSites[0].siteId;
    let cancelled = false;
    void callResolver('getSiteState', { siteId: targetSiteId }, { silent: true }).then((res) => {
      if (!cancelled && res.ok) {
        setSite(res.data);
        setSelectedNodeId(pickPreferredNodeId(res.data));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [scopedProjectKey, visibleSites, site]);

  const applyLocalSiteUpdate = useCallback(
    (nextSite: SiteViewPayload) => {
      setSite(nextSite);
      onSiteUpdated?.(nextSite);
      setSites((prev) => {
        const evals = Object.values(nextSite.permitEvaluations);
        const updatedSummary: SiteSummary = {
          siteId: nextSite.snapshot.siteId,
          name: nextSite.snapshot.topology.name,
          projectKey: nextSite.snapshot.projectKey,
          isExample: nextSite.snapshot.isExample,
          revision: nextSite.snapshot.revision,
          permitCount: Object.keys(nextSite.snapshot.permits).length,
          verifiedCount: evals.filter((e) => e.zeroEnergyVerified).length,
          activeLockCount: Object.values(nextSite.snapshot.personalLocks).filter((l) => !l.removedAt).length,
          hazardCount: evals.filter((e) => e.hasActiveHazard).length,
          simopsConflictCount: nextSite.simopsPlan.initialConflicts.length,
          headEventHash: nextSite.headEventHash,
        };
        const exists = prev.some((s) => s.siteId === updatedSummary.siteId);
        return exists
          ? prev.map((s) => (s.siteId === updatedSummary.siteId ? updatedSummary : s))
          : [...prev, updatedSummary];
      });
    },
    [onSiteUpdated],
  );

  // Keep live N-1 report synced after live state mutations (e.g., closing QB updates R4 0N -> N live!)
  const resilienceOpenRef = useRef<boolean>(false);
  resilienceOpenRef.current = Boolean(resilienceReport);

  const handleSiteMutated = useCallback(
    (nextSite: SiteViewPayload) => {
      applyLocalSiteUpdate(nextSite);
      if (resilienceOpenRef.current) {
        void callResolver(
          'analyzeN1Resilience',
          { siteId: nextSite.snapshot.siteId },
          { silent: true },
        ).then((res) => {
          if (res.ok) {
            setResilienceReport(res.data);
          }
        });
      }
    },
    [applyLocalSiteUpdate],
  );

  // Multi-Tab Freshness Sync (`visibilitychange` + `focus`, >=5s cooldown, in-flight mutex, lightweight `getSiteHeadStatus`)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;

    const checkHeadFreshness = async () => {
      if (document.visibilityState !== 'visible') return;
      if (replayModeRef.current) return;
      const activeSiteId = currentSiteIdRef.current;
      const activeStamp = currentStampRef.current;
      if (!activeSiteId || !activeStamp) return;

      const now = Date.now();
      if (now - lastHeadSyncAtRef.current < HEAD_SYNC_COOLDOWN_MS) return;
      if (headSyncInFlightRef.current) return;

      headSyncInFlightRef.current = true;
      lastHeadSyncAtRef.current = now;
      try {
        const headRes = await callResolver(
          'getSiteHeadStatus',
          { siteId: activeSiteId },
          { silent: true },
        );
        if (
          headRes.ok &&
          headRes.data.siteId === currentSiteIdRef.current &&
          headRes.data.stamp !== currentStampRef.current
        ) {
          const stateRes = await callResolver(
            'getSiteState',
            { siteId: activeSiteId },
            { silent: true },
          );
          if (stateRes.ok && stateRes.data.snapshot.siteId === currentSiteIdRef.current) {
            applyLocalSiteUpdate(stateRes.data);
          }
        }
      } finally {
        headSyncInFlightRef.current = false;
      }
    };

    const onVisibilityOrFocus = () => {
      void checkHeadFreshness();
    };

    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
    };
  }, [applyLocalSiteUpdate]);

  const toggleReducedMotion = () => {
    const next = !reducedMotion;
    setReducedMotion(next);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-motion', next ? 'reduced' : 'auto');
    }
  };

  const toggleStandaloneTheme = () => {
    if (inForgeIframe || typeof document === 'undefined') return;
    const next = standaloneTheme === 'dark' ? 'light' : 'dark';
    setStandaloneTheme(next);
    document.documentElement.setAttribute('data-color-mode', next);
  };

  // --- Moonshot #1: Replay Frame Fetcher w/ Client Cache (`${siteId}:${sequence}`) ---
  const loadReplayFrame = useCallback(async (targetSiteId: Id, sequence: number) => {
    const cacheKey = `${targetSiteId}:${sequence}`;
    const cached = replayCacheRef.current.get(cacheKey);
    if (cached) {
      setReplayError(null);
      setReplayLoading(false);
      setActiveReplayFrame(cached);
      return;
    }

    const reqId = replayRequestIdRef.current + 1;
    replayRequestIdRef.current = reqId;
    setReplayLoading(true);
    setReplayError(null);
    try {
      const res = await callResolver(
        'getReplayFrame',
        { siteId: targetSiteId, sequence },
        { silent: true },
      );
      if (replayRequestIdRef.current !== reqId) return;
      if (res.ok) {
        replayCacheRef.current.set(cacheKey, res.data);
        setActiveReplayFrame(res.data);
      } else {
        setReplayError(res.message);
      }
    } finally {
      if (replayRequestIdRef.current === reqId) {
        setReplayLoading(false);
      }
    }
  }, []);

  const exitReplay = useCallback(() => {
    replayRequestIdRef.current += 1;
    setReplayMode(false);
    setActiveReplayFrame(null);
    setReplayError(null);
    setReplayLoading(false);
    setActiveDrillId((prev) => (prev === 'replay' ? null : prev));
  }, []);

  const enterReplayAtSequence = useCallback(
    (sequence?: number) => {
      if (!site) return;
      const total = Math.max(1, site.eventCount);
      const targetSeq = Math.max(1, Math.min(total, sequence ?? total));
      setArrangeMode(false);
      setPendingNodeLayouts({});
      setSimulation(null);
      setWhatIfBannerOpen(false);
      setQueuedSwitchActions([]);
      setResilienceReport(null);
      setSelectedResilienceDeviceId(null);
      setHighlightedWitness(null);
      setMode(1);
      setReplayMode(true);
      setReplaySequence(targetSeq);
      void loadReplayFrame(site.snapshot.siteId, targetSeq);
    },
    [site, loadReplayFrame],
  );

  // --- Moonshot #2: Automated N-1 Fault Resilience Heatmap ---
  const runN1ResilienceSweep = useCallback(
    async (forceOpen = false) => {
      if (!site) return;
      if (!forceOpen && resilienceReport) {
        setResilienceReport(null);
        setSelectedResilienceDeviceId(null);
        setHighlightedWitness(null);
        setActiveDrillId((prev) => (prev === 'resilience' ? null : prev));
        return;
      }
      exitReplay();
      setArrangeMode(false);
      setMode(1);
      setResilienceLoading(true);
      try {
        const res = await callResolver('analyzeN1Resilience', {
          siteId: site.snapshot.siteId,
        });
        if (res.ok) {
          setResilienceReport(res.data);
          const firstSpof =
            res.data.deviceImpacts.find(
              (imp) => imp.classification === 'SINGLE_POINT_SAFETY_BREACH',
            ) ??
            res.data.deviceImpacts.find(
              (imp) => imp.classification === 'SPOF_LOAD_BLACKOUT',
            ) ??
            null;
          setSelectedResilienceDeviceId(firstSpof?.deviceId ?? null);
          setHighlightedWitness(firstSpof?.witnesses[0] ?? null);
          if (firstSpof) {
            setSelectedNodeId(firstSpof.deviceId);
          }
        }
      } finally {
        setResilienceLoading(false);
      }
    },
    [site, resilienceReport, exitReplay],
  );

  const handleSelectResilienceImpact = useCallback((impact: DeviceFaultImpact | null) => {
    setSelectedResilienceDeviceId(impact?.deviceId ?? null);
    setHighlightedWitness(impact?.witnesses[0] ?? null);
    if (impact) {
      setSelectedNodeId(impact.deviceId);
    }
  }, []);

  const handleSelectFacility = async (nextSiteId: Id) => {
    exitReplay();
    setCleanupNotice(null);
    setIsolationPlan(null);
    setSimulation(null);
    setWhatIfBannerOpen(false);
    setQueuedSwitchActions([]);
    setResilienceReport(null);
    setSelectedResilienceDeviceId(null);
    setHighlightedWitness(null);
    setArrangeMode(false);
    setPendingNodeLayouts({});
    setLayoutNotice(null);
    setActiveDrillId(null);
    const res = await callResolver('getSiteState', { siteId: nextSiteId });
    if (res.ok) {
      setSite(res.data);
      setSelectedNodeId(pickPreferredNodeId(res.data));
    }
  };

  // Dynamic quick-sim (`W` shortcut & What-If toolbar toggle — zero Hall-4 hardcoding!)
  const handleQuickSimulate = useCallback(async () => {
    if (!site) return;
    exitReplay();
    setArrangeMode(false);
    setMode(1);
    setWhatIfBannerOpen(true);
    const target = pickQuickSimTarget(site);
    if (!target) return;

    const actions: SwitchAction[] = [
      { deviceId: target.deviceId, desiredPosition: target.desiredPosition },
    ];
    setQueuedSwitchActions(actions);
    setSelectedNodeId(target.deviceId);

    const res = await callResolver('simulateSwitch', {
      siteId: site.snapshot.siteId,
      actions,
      serviceGoal: target.serviceGoal,
    });
    if (res.ok) {
      setSimulation(res.data);
    }
  }, [site, exitReplay]);

  // Direct On-Canvas Switching (`whatIfInteractive` click builds multi-step queue & runs live simulation)
  const handleCanvasToggleDevice = useCallback(
    (deviceId: Id) => {
      if (!site || replayMode || arrangeMode) return;
      const node = site.snapshot.topology.nodes.find((n) => n.id === deviceId);
      if (!node?.device) return;

      const currentPos = site.snapshot.observations[deviceId]?.position;
      const desiredPosition = oppositeSwitchPosition(currentPos, node.device.isolationPosition);
      const exists = queuedSwitchActions.some((a) => a.deviceId === deviceId);
      const nextQueue = exists
        ? queuedSwitchActions.filter((a) => a.deviceId !== deviceId)
        : [...queuedSwitchActions, { deviceId, desiredPosition }];

      setQueuedSwitchActions(nextQueue);
      setSelectedNodeId(deviceId);

      if (nextQueue.length === 0) {
        setSimulation(null);
        return;
      }

      void callResolver('simulateSwitch', {
        siteId: site.snapshot.siteId,
        actions: nextQueue,
        serviceGoal: buildRackServiceGoal(site),
      }).then((res) => {
        if (res.ok) {
          setSimulation(res.data);
        }
      });
    },
    [site, replayMode, arrangeMode, queuedSwitchActions],
  );

  // Drag-to-Arrange Layout handlers (`saveNodeLayout` preserves topologyHash & verified permits!)
  const handleToggleArrangeMode = useCallback(() => {
    if (replayMode) return;
    setArrangeMode((prev) => {
      const next = !prev;
      if (next) {
        setWhatIfBannerOpen(false);
        setSimulation(null);
        setQueuedSwitchActions([]);
      }
      return next;
    });
  }, [replayMode]);

  const handleNodeDragEnd = useCallback((nodeId: Id, coord: LayoutCoord) => {
    setPendingNodeLayouts((prev) => ({
      ...prev,
      [nodeId]: coord,
    }));
    setLayoutNotice(null);
  }, []);

  const handleSaveNodeLayout = useCallback(async () => {
    if (!site) return;
    const movedIds = Object.keys(pendingNodeLayouts);
    if (movedIds.length === 0) return;

    setSavingLayout(true);
    setLayoutNotice(null);
    try {
      const res = await callResolver('saveNodeLayout', {
        siteId: site.snapshot.siteId,
        nodeLayouts: pendingNodeLayouts,
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('layout'),
      });
      if (res.ok) {
        handleSiteMutated(res.data);
        setPendingNodeLayouts({});
        setArrangeMode(false);
        setLayoutNotice(
          `Saved CAD layout for ${movedIds.length} node(s) — logical topologyHash (${formatShortHash(res.data.snapshot.topologyHash, 10)}) and active ZERO_ENERGY_VERIFIED permits preserved!`,
        );
      }
    } finally {
      setSavingLayout(false);
    }
  }, [site, pendingNodeLayouts, handleSiteMutated]);

  const handleQuickMinCut = useCallback(async () => {
    if (!site || !selectedNodeId || replayMode) return;
    const res = await callResolver('computeMinCut', {
      siteId: site.snapshot.siteId,
      equipmentId: selectedNodeId,
    });
    if (res.ok) {
      setIsolationPlan(res.data);
    }
  }, [site, selectedNodeId, replayMode]);

  // Dynamic `R` Ask Rovo prompt referencing actual facility name, top locked device, active permits & trapped residuals!
  const handleHeaderAskRovo = useCallback(() => {
    if (!site) {
      void openRovoSafetyOfficer(
        'Run an OSHA 29 CFR 1910.147 turnaround readiness audit on the active ZeroEnergy facility: check Group Lockbox contention, trapped residual energy, N-1 single-point barriers, and SIMOPS collisions.',
      );
      return;
    }
    const { topology } = site.snapshot;
    const quickTarget = pickQuickSimTarget(site);
    const activePermits = Object.values(site.snapshot.permits)
      .filter((p) => !isRedactedIssueKey(p.issueKey))
      .slice(0, 4)
      .map((p) => `${p.issueKey} (${p.scope.targetNodeId})`)
      .join(', ');
    const unresolvedResiduals = site.proofReachability.unresolvedResidualIds
      .map((rid) => {
        const spec = topology.residuals.find((r) => r.id === rid);
        return spec
          ? `${rid} (${spec.nominalReading} ${spec.unit}, bleed: ${spec.bleedDeviceIds.join('/') || 'none'})`
          : rid;
      })
      .join(', ');
    const prompt =
      `Run an OSHA 29 CFR 1910.147 turnaround readiness audit on ${topology.name} (siteId: ${site.snapshot.siteId}, rev ${site.snapshot.revision}): ` +
      `${quickTarget ? `inspect Group Lockbox contention & backfeed risk on ${quickTarget.deviceId}; ` : ''}` +
      `${activePermits ? `verify active permits [${activePermits}]; ` : ''}` +
      `${unresolvedResiduals ? `check trapped residuals [${unresolvedResiduals}]; ` : 'confirm zero trapped residuals; '}` +
      `run N-1 resilience check and inspect ${site.simopsPlan.initialConflicts.length} SIMOPS collision(s).`;
    void openRovoSafetyOfficer(prompt);
  }, [site]);

  // Guided Judge Tour 5-drill dispatcher
  const handleRunJudgeDrill = useCallback(
    async (drillId: JudgeDrillId, descriptor: JudgeDrillDescriptor) => {
      if (!site) return;
      setActiveDrillId(drillId);

      if (drillId === 'backfeed') {
        exitReplay();
        setArrangeMode(false);
        setResilienceReport(null);
        setHighlightedWitness(null);
        setMode(1);
        setWhatIfBannerOpen(true);

        let actions: SwitchAction[] =
          descriptor.simulationActions && descriptor.simulationActions.length > 0
            ? descriptor.simulationActions.map((a) => ({ ...a }))
            : [];
        let selectedDeviceId = descriptor.targetDeviceId;

        if (actions.length === 0) {
          const deviceId = selectedDeviceId ?? pickQuickSimTarget(site)?.deviceId;
          if (!deviceId) return;
          const desiredPosition =
            descriptor.desiredPosition ??
            oppositeSwitchPosition(
              site.snapshot.observations[deviceId]?.position,
              site.snapshot.topology.nodes.find((n) => n.id === deviceId)?.device?.isolationPosition,
            );
          actions = [{ deviceId, desiredPosition }];
          selectedDeviceId = deviceId;
        }

        setQueuedSwitchActions(actions);
        setSelectedNodeId(selectedDeviceId ?? actions[actions.length - 1].deviceId);
        const res = await callResolver('simulateSwitch', {
          siteId: site.snapshot.siteId,
          actions,
          serviceGoal: buildRackServiceGoal(site),
        });
        if (res.ok) {
          setSimulation(res.data);
        }
        return;
      }

      if (drillId === 'residual') {
        exitReplay();
        setArrangeMode(false);
        setSimulation(null);
        setWhatIfBannerOpen(false);
        setQueuedSwitchActions([]);
        setResilienceReport(null);
        setHighlightedWitness(null);
        setMode(1);
        const targetId =
          descriptor.targetNodeId ?? descriptor.bleedDeviceId ?? descriptor.residualId;
        if (targetId) {
          setSelectedNodeId(targetId);
          const minCutRes = await callResolver('computeMinCut', {
            siteId: site.snapshot.siteId,
            equipmentId: targetId,
          });
          if (minCutRes.ok) {
            setIsolationPlan(minCutRes.data);
          }
        }
        return;
      }

      if (drillId === 'resilience') {
        await runN1ResilienceSweep(true);
        return;
      }

      if (drillId === 'simops') {
        exitReplay();
        setArrangeMode(false);
        setMode(3);
        return;
      }

      if (drillId === 'replay') {
        enterReplayAtSequence(1);
      }
    },
    [site, exitReplay, runN1ResilienceSweep, enterReplayAtSequence],
  );

  // Studio keyboard shortcuts (1-5 modes, W What-If, M Min-Cut, R Rovo, Esc clear active overlay)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        if (replayMode) exitReplay();
        setMode(Number(e.key) as StudioMode);
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        void handleQuickSimulate();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void handleQuickMinCut();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleHeaderAskRovo();
      } else if (e.key === 'Escape' && !runbookModalState && !handoverModalState) {
        if (replayMode) {
          exitReplay();
        } else if (simulation || whatIfBannerOpen) {
          setSimulation(null);
          setWhatIfBannerOpen(false);
          setQueuedSwitchActions([]);
        } else if (arrangeMode) {
          setArrangeMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleQuickSimulate,
    handleQuickMinCut,
    handleHeaderAskRovo,
    replayMode,
    exitReplay,
    simulation,
    whatIfBannerOpen,
    arrangeMode,
    runbookModalState,
    handoverModalState,
  ]);

  const handleCleanupSite = async () => {
    if (!site || !site.snapshot.isExample || replayMode) return;
    setCleaningUp(true);
    setCleanupNotice(null);
    try {
      const res = await callResolver('cleanupExampleSite', {
        siteId: site.snapshot.siteId,
      });
      if (res.ok) {
        exitReplay();
        replayCacheRef.current.clear();
        setCleanupNotice(
          `Cleaned up in ${(res.data.durationMs / 1000).toFixed(2)}s: deleted ${res.data.deletedIssueKeys.length} example ticket(s); unbound ${res.data.unboundIssueKeys.length} user ticket(s) safely.`,
        );
        setIsolationPlan(null);
        setSimulation(null);
        setWhatIfBannerOpen(false);
        setQueuedSwitchActions([]);
        setResilienceReport(null);
        setHighlightedWitness(null);
        setArrangeMode(false);
        setPendingNodeLayouts({});
        setSite(undefined);
        await onRefreshBootstrap(null);
      }
    } finally {
      setCleaningUp(false);
    }
  };

  // Historical frame swapped into strictly read-only view while in Replay mode
  const displayedSite = useMemo<SiteViewPayload | undefined>(() => {
    if (replayMode && activeReplayFrame) {
      return replayFrameToSiteView(activeReplayFrame);
    }
    return site;
  }, [replayMode, activeReplayFrame, site]);

  // Live (or replayed) KPI Strip computations
  const kpi = useMemo(() => {
    if (!displayedSite) {
      return {
        verifiedPermits: 0,
        totalPermits: 0,
        activeLocks: 0,
        trappedResiduals: 0,
        trappedResidualMeta: 'All Reservoirs 0.0',
        simopsConflicts: 0,
      };
    }
    const evals = Object.values(displayedSite.permitEvaluations);
    const activeLocks = Object.values(displayedSite.snapshot.personalLocks).filter(
      (l) => !l.removedAt,
    ).length;
    const unresolvedIds = displayedSite.proofReachability.unresolvedResidualIds;
    const trappedResidualMeta =
      unresolvedIds.length > 0
        ? unresolvedIds
            .map((rid) => {
              const spec = displayedSite.snapshot.topology.residuals.find((r) => r.id === rid);
              return spec ? `${rid} (${spec.nominalReading} ${spec.unit})` : rid;
            })
            .join(', ')
        : 'All Reservoirs 0.0';
    return {
      verifiedPermits: evals.filter((e) => e.zeroEnergyVerified).length,
      totalPermits: evals.length,
      activeLocks,
      trappedResiduals: unresolvedIds.length,
      trappedResidualMeta,
      simopsConflicts: displayedSite.simopsPlan.initialConflicts.length,
    };
  }, [displayedSite]);

  const activeDriftAlerts = displayedSite?.activeDriftAlerts ?? [];
  const pendingLayoutCount = Object.keys(pendingNodeLayouts).length;
  const showOnboarding = !site || showSeedModal || scopedSiteMissing;

  const activeHandoverPermit =
    site && handoverModalState ? site.snapshot.permits[handoverModalState.permitId] : undefined;
  const activeRunbookPermit =
    site && runbookModalState?.permitId
      ? site.snapshot.permits[runbookModalState.permitId]
      : undefined;

  // Read-only Replay Frame Inspector summary for selected node
  const replaySelectedNode =
    displayedSite && replayMode
      ? displayedSite.snapshot.topology.nodes.find((n) => n.id === selectedNodeId) ??
        displayedSite.snapshot.topology.nodes[0]
      : undefined;

  return (
    <div className="ze-app-shell">
      {/* Honest Regulatory Boundary Microcopy */}
      <div className="ze-regulatory-bar">
        <span className="ze-regulatory-tag">
          <span>⚖</span>
          <span>
            Digital-Twin ePTW &amp; Group Lockbox Coordinator — OSHA 29 CFR 1910.147 / 1910.333. Does not remotely actuate physical switchgear.
          </span>
        </span>
        <span className="ze-mono">
          Operator: {bootstrap.currentUser.displayName}
          {scopedProjectKey ? ` · Project ${scopedProjectKey}` : ''}
        </span>
      </div>

      {/* Persistent Command Studio Header */}
      <header className="ze-studio-header">
        <div className="ze-brand-lockup">
          <span className="ze-brand-mark" aria-hidden="true">0E</span>
          <div>
            <h1 className="ze-brand-title">
              ZeroEnergy Command Studio {scopedProjectKey ? `(${scopedProjectKey})` : ''}
            </h1>
            <p className="ze-brand-subtitle">
              Port-Level Energy Isolation · Multi-Hop Backfeed Solver · Group Lockbox · SIMOPS
            </p>
          </div>
        </div>

        <div className="ze-header-controls">
          {visibleSites.length > 0 && site && !scopedSiteMissing && (
            <select
              className="ze-select"
              aria-label="Active facility digital twin"
              value={site.snapshot.siteId}
              onChange={(e) => void handleSelectFacility(e.target.value)}
            >
              {visibleSites.map((s) => (
                <option key={s.siteId} value={s.siteId}>
                  [{s.projectKey}] {s.name}
                </option>
              ))}
            </select>
          )}

          {site && !scopedSiteMissing && (
            <>
              <button
                type="button"
                className="ze-btn"
                data-variant={simulation || whatIfBannerOpen ? 'warning' : 'default'}
                disabled={replayMode}
                onClick={() => {
                  if (simulation || whatIfBannerOpen) {
                    setSimulation(null);
                    setWhatIfBannerOpen(false);
                    setQueuedSwitchActions([]);
                  } else {
                    void handleQuickSimulate();
                  }
                }}
              >
                🧪 What-If Simulator <span className="ze-kbd">W</span>
              </button>

              <button
                type="button"
                className="ze-btn"
                data-variant={resilienceReport ? 'danger' : 'default'}
                data-testid="n1-stress-test-btn"
                disabled={resilienceLoading || replayMode}
                title={
                  replayMode
                    ? 'Exit Replay Timeline before modifying or cleaning up the site'
                    : undefined
                }
                onClick={() => void runN1ResilienceSweep(false)}
              >
                {resilienceLoading ? '🛡 Sweeping N-1…' : '🛡 N-1 Stress Test'}
              </button>

              <button
                type="button"
                className="ze-btn"
                data-variant={replayMode ? 'rovo' : 'default'}
                data-testid="replay-timeline-toggle-btn"
                disabled={site.eventCount < 1}
                onClick={() => {
                  if (replayMode) {
                    exitReplay();
                  } else {
                    enterReplayAtSequence(site.eventCount);
                  }
                }}
              >
                {replayMode ? '⏱ Exit Replay' : '⏱ Replay Timeline'}
              </button>

              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant={arrangeMode ? 'primary' : 'default'}
                data-testid="header-arrange-toggle-btn"
                disabled={replayMode}
                onClick={handleToggleArrangeMode}
              >
                {arrangeMode ? '✓ Arranging' : '✥ Arrange Layout'}
              </button>

              {pendingLayoutCount > 0 && !replayMode && (
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="success"
                  data-testid="save-layout-btn"
                  disabled={savingLayout}
                  onClick={() => void handleSaveNodeLayout()}
                >
                  {savingLayout ? 'Saving…' : `💾 Save Layout (${pendingLayoutCount})`}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className="ze-btn"
            data-variant="rovo"
            onClick={handleHeaderAskRovo}
          >
            ✦ Ask Rovo Safety Officer <span className="ze-kbd">R</span>
          </button>

          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-testid="seed-blueprints-btn"
            disabled={replayMode}
            title={
              replayMode
                ? 'Exit Replay Timeline before modifying or cleaning up the site'
                : undefined
            }
            onClick={() => setShowSeedModal((v) => !v)}
          >
            + Seed / Blueprints
          </button>

          {site &&
            !scopedSiteMissing &&
            (site.snapshot.isExample ? (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="danger"
                data-testid="cleanup-example-site-btn"
                disabled={cleaningUp || replayMode}
                title={
                  replayMode
                    ? 'Exit Replay Timeline before modifying or cleaning up the site'
                    : undefined
                }
                onClick={() => void handleCleanupSite()}
              >
                {cleaningUp ? 'Cleaning…' : 'Clean Up Example Site'}
              </button>
            ) : (
              <span className="ze-help-text" data-testid="cleanup-disabled-note">
                Cleanup is only enabled for practice example facilities
              </span>
            ))}

          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-pressed={reducedMotion}
            onClick={toggleReducedMotion}
          >
            Motion: {reducedMotion ? 'Reduced' : 'Auto'}
          </button>

          {!inForgeIframe && (
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={toggleStandaloneTheme}
            >
              Theme: {standaloneTheme === 'dark' ? 'Dark SCADA' : 'Light CAD'}
            </button>
          )}
        </div>
      </header>

      {/* Urgent Crimson Jira Workflow Drift Alarm Banner */}
      {activeDriftAlerts.length > 0 && !showOnboarding && (
        <div
          className="ze-banner"
          data-tone="danger"
          data-testid="jira-drift-alert-banner"
          role="alert"
        >
          <div className="ze-row-wrap">
            <span className="ze-pill" data-tone="danger">
              ⚠ JIRA WORKFLOW DRIFT ({activeDriftAlerts.length})
            </span>
            <span className="ze-mono">{activeDriftAlerts[0].summary}</span>
            {activeDriftAlerts.slice(0, 4).map((alert) =>
              isRedactedIssueKey(alert.issueKey) ? (
                <span
                  key={`${alert.eventSequence}-${alert.issueKey}`}
                  className="ze-pill"
                  data-tone="warning"
                >
                  {alert.issueKey}
                </span>
              ) : (
                <button
                  key={`${alert.eventSequence}-${alert.issueKey}`}
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="danger"
                  onClick={() => void openJiraIssue(alert.issueKey)}
                >
                  {alert.issueKey} ↗
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => {
              if (replayMode) exitReplay();
              setMode(5);
            }}
          >
            Inspect Drift in Ledger
          </button>
        </div>
      )}

      {cleanupNotice && (
        <div className="ze-banner" data-tone="success" data-testid="cleanup-success-banner">
          <span className="ze-mono">{cleanupNotice}</span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => setCleanupNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {layoutNotice && (
        <div className="ze-banner" data-tone="success" data-testid="layout-saved-banner">
          <span className="ze-mono">{layoutNotice}</span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => setLayoutNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {arrangeMode && !replayMode && !showOnboarding && (
        <div className="ze-banner" data-tone="discovery" data-testid="arrange-layout-banner">
          <span className="ze-mono">
            ✥ ARRANGE LAYOUT MODE — Drag equipment symbols on the 10px CAD grid. Saving preserves logical topologyHash &amp; verified OSHA permits.
          </span>
          <div className="ze-row-wrap">
            {pendingLayoutCount > 0 && (
              <>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="success"
                  disabled={savingLayout}
                  onClick={() => void handleSaveNodeLayout()}
                >
                  {savingLayout ? 'Saving…' : `💾 Save Layout (${pendingLayoutCount} moved)`}
                </button>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => setPendingNodeLayouts({})}
                >
                  Discard Moves
                </button>
              </>
            )}
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => setArrangeMode(false)}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Striped Counterfactual What-If Banner */}
      {(simulation || whatIfBannerOpen) && site && !replayMode && !showOnboarding && (
        <div className="ze-banner" data-tone="sim">
          <span className="ze-mono">
            🧪 COUNTERFACTUAL SIMULATION ONLY — Click switches on canvas or build a sequence in the Inspector. Live Jira tickets &amp; Group Lockbox untouched (Snapshot rev {site.snapshot.revision}).
          </span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => {
              setSimulation(null);
              setWhatIfBannerOpen(false);
              setQueuedSwitchActions([]);
            }}
          >
            Exit Simulation (Esc)
          </button>
        </div>
      )}

      {/* Empty State OR Seed Blueprint Launcher (including ProjectPage with 0 facilities in scopedProjectKey!) */}
      {showOnboarding ? (
        <OnboardingCard
          compatibleProjects={bootstrap.compatibleProjects}
          filteredProjectNotes={bootstrap.filteredProjectNotes}
          defaultProjectKey={scopedProjectKey}
          onCancel={site && !scopedSiteMissing ? () => setShowSeedModal(false) : undefined}
          onSiteReady={(seededSite, openMode = 1) => {
            exitReplay();
            replayCacheRef.current.clear();
            setCleanupNotice(null);
            applyLocalSiteUpdate(seededSite);
            setSelectedNodeId(pickPreferredNodeId(seededSite));
            setShowSeedModal(false);
            setIsolationPlan(null);
            setSimulation(null);
            setWhatIfBannerOpen(false);
            setQueuedSwitchActions([]);
            setResilienceReport(null);
            setHighlightedWitness(null);
            setArrangeMode(false);
            setPendingNodeLayouts({});
            setMode(openMode);
            void onRefreshBootstrap(seededSite.snapshot.siteId);
          }}
        />
      ) : displayedSite ? (
        <>
          {/* Live (or Historical Replay) KPI Strip */}
          <section className="ze-kpi-strip" aria-label="Facility Safety Readiness KPIs">
            <div
              className="ze-kpi-card"
              data-status={
                kpi.verifiedPermits === kpi.totalPermits && kpi.totalPermits > 0
                  ? 'verified'
                  : 'warning'
              }
            >
              <span className="ze-kpi-label">Zero-Energy Ready</span>
              <span className="ze-kpi-value">
                {kpi.verifiedPermits} / {kpi.totalPermits}
              </span>
              <span className="ze-kpi-meta">Permits 0.0 Verified</span>
            </div>

            <div className="ze-kpi-card" data-status="rovo">
              <span className="ze-kpi-label">Active Group Padlocks</span>
              <span className="ze-kpi-value">🔒 {kpi.activeLocks}</span>
              <span className="ze-kpi-meta">Distinct Worker Locks</span>
            </div>

            <div
              className="ze-kpi-card"
              data-status={kpi.trappedResiduals > 0 ? 'warning' : 'verified'}
            >
              <span className="ze-kpi-label">Trapped Residuals</span>
              <span className="ze-kpi-value">
                {kpi.trappedResiduals > 0 ? `${kpi.trappedResiduals} ACTIVE` : '0 BLED ✓'}
              </span>
              <span className="ze-kpi-meta">{kpi.trappedResidualMeta}</span>
            </div>

            <div
              className="ze-kpi-card"
              data-status={kpi.simopsConflicts > 0 ? 'danger' : 'verified'}
            >
              <span className="ze-kpi-label">SIMOPS Collisions</span>
              <span className="ze-kpi-value">
                {kpi.simopsConflicts > 0 ? `${kpi.simopsConflicts} CONFLICTS` : '0 CLEAR ✓'}
              </span>
              <span className="ze-kpi-meta">Spatial-Temporal Schedule</span>
            </div>

            <div
              className="ze-kpi-card"
              data-status={replayMode ? 'rovo' : 'verified'}
              data-testid="kpi-sha256-card"
            >
              <span className="ze-kpi-label">
                {replayMode ? 'Replay SHA-256 Frame' : 'SHA-256 Chain Status'}
              </span>
              <span className="ze-kpi-value" data-testid="kpi-sha256-value">
                {replayMode
                  ? activeReplayFrame
                    ? `#${activeReplayFrame.sequence} / #${site.eventCount}`
                    : `Loading #${replaySequence}…`
                  : `#${displayedSite.eventCount} INTACT`}
              </span>
              <span className="ze-kpi-meta ze-mono" data-testid="kpi-sha256-meta">
                {replayMode && !activeReplayFrame
                  ? replayError
                    ? 'Frame unavailable'
                    : 'Fetching frame snapshot…'
                  : replayMode && replayLoading && activeReplayFrame
                    ? `Loading #${replaySequence}… · ${displayedSite.headEventHash.slice(0, 12)}… (rev ${displayedSite.snapshot.revision})`
                    : `${displayedSite.headEventHash.slice(0, 12)}… (rev ${displayedSite.snapshot.revision})`}
              </span>
            </div>
          </section>

          {/* 5 Studio Mode Tabs */}
          <nav className="ze-mode-tabs" aria-label="ZeroEnergy Command Studio Modes">
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 1 ? 'true' : 'false'}
              onClick={() => setMode(1)}
            >
              <span className="ze-kbd">1</span> Schematic &amp; Isolation Studio
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 2 ? 'true' : 'false'}
              onClick={() => {
                if (replayMode) exitReplay();
                setMode(2);
              }}
            >
              <span className="ze-kbd">2</span> Topology Editor &amp; Netlist
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 3 ? 'true' : 'false'}
              onClick={() => {
                if (replayMode) exitReplay();
                setMode(3);
              }}
            >
              <span className="ze-kbd">3</span> SIMOPS Timeline
              {kpi.simopsConflicts > 0 && (
                <span className="ze-pill" data-tone="danger">
                  {kpi.simopsConflicts}
                </span>
              )}
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 4 ? 'true' : 'false'}
              onClick={() => {
                if (replayMode) exitReplay();
                setMode(4);
              }}
            >
              <span className="ze-kbd">4</span> Permits &amp; Bind Jira Issues ({kpi.totalPermits})
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 5 ? 'true' : 'false'}
              onClick={() => {
                if (replayMode) exitReplay();
                setMode(5);
              }}
            >
              <span className="ze-kbd">5</span> SHA-256 Audit Ledger ({site.eventCount})
            </button>
          </nav>

          {/* Active Studio Workspace */}
          {mode === 1 && (
            <>
              {/* Guided 5-Drill Judge Tour + External MCP Quick-Connect Drawer */}
              <GuidedJudgeTour
                site={site}
                activeDrillId={activeDrillId}
                onRunDrill={(id, desc) => void handleRunJudgeDrill(id, desc)}
                onAskRovo={(prompt) => void openRovoSafetyOfficer(prompt)}
              />

              {/* Moonshot #1: Cryptographic Time-Travel SHA-256 Scrubber Bar */}
              {replayMode && (
                <div className="ze-studio-overlay-slot">
                  <ReplayScrubberBar
                    frame={activeReplayFrame}
                    currentSequence={replaySequence}
                    totalEvents={site.eventCount}
                    loading={replayLoading}
                    error={replayError}
                    onSelectSequence={(seq) => {
                      setReplaySequence(seq);
                      void loadReplayFrame(site.snapshot.siteId, seq);
                    }}
                    onExitReplay={exitReplay}
                  />
                </div>
              )}

              {/* Moonshot #2: Automated N-1 Fault Resilience Heatmap Overlay */}
              {!replayMode && resilienceReport && (
                <div className="ze-studio-overlay-slot">
                  <ResilienceOverlayPanel
                    report={resilienceReport}
                    siteName={site.snapshot.topology.name}
                    selectedDeviceId={selectedResilienceDeviceId}
                    onSelectImpact={handleSelectResilienceImpact}
                    onSelectLoad={(loadNodeId) => setSelectedNodeId(loadNodeId)}
                    onAskRovo={(prompt) => void openRovoSafetyOfficer(prompt)}
                    onClose={() => {
                      setResilienceReport(null);
                      setSelectedResilienceDeviceId(null);
                      setHighlightedWitness(null);
                    }}
                  />
                </div>
              )}

              <main className="ze-studio-workspace">
                <SchematicCanvas
                  site={displayedSite}
                  selectedNodeId={selectedNodeId}
                  onSelectNode={(nid) => setSelectedNodeId(nid)}
                  isolationPlan={replayMode ? null : isolationPlan}
                  simulation={replayMode ? null : simulation}
                  onClearSimulation={() => {
                    setSimulation(null);
                    setWhatIfBannerOpen(false);
                    setQueuedSwitchActions([]);
                  }}
                  onQuickSimulateTb1={() => void handleQuickSimulate()}
                  whatIfInteractive={Boolean(
                    (whatIfBannerOpen || simulation) && !arrangeMode && !replayMode,
                  )}
                  queuedSwitchActions={queuedSwitchActions}
                  onCanvasToggleDevice={handleCanvasToggleDevice}
                  arrangeMode={arrangeMode && !replayMode}
                  onToggleArrangeMode={handleToggleArrangeMode}
                  onNodeDragEnd={handleNodeDragEnd}
                  resilienceReport={replayMode ? null : resilienceReport}
                  highlightedWitness={replayMode ? null : highlightedWitness}
                  replayActive={replayMode}
                />

                {replayMode ? (
                  <aside
                    className="ze-inspector"
                    aria-label="Read-Only Historical Replay Inspector"
                    data-testid="replay-readonly-inspector"
                  >
                    <section className="ze-card" data-tone="rovo">
                      <div className="ze-card-title">
                        <span>
                          ⏱{' '}
                          {activeReplayFrame
                            ? `Historical Frame #${activeReplayFrame.sequence}`
                            : `Loading Frame #${replaySequence}…`}
                        </span>
                        <span className="ze-pill" data-tone="rovo">
                          {replayLoading && activeReplayFrame
                            ? `Loading #${replaySequence}…`
                            : 'READ-ONLY'}
                        </span>
                      </div>
                      <p className="ze-help-text">
                        Live mutations (padlocks, bleed valves, meter verifications, switch operations) are locked out while inspecting immutable SHA-256 history.
                      </p>
                      <button
                        type="button"
                        className="ze-btn ze-btn-sm"
                        data-variant="primary"
                        onClick={exitReplay}
                      >
                        Return to Live Telemetry
                      </button>
                    </section>

                    {replaySelectedNode && (
                      <section className="ze-card">
                        <div className="ze-card-title">
                          <span>{replaySelectedNode.id}</span>
                          <span className="ze-pill">
                            {replaySelectedNode.ratedLabel ?? replaySelectedNode.kind}
                          </span>
                        </div>
                        <div className="ze-kv-list">
                          <span className="ze-kv-key">Equipment</span>
                          <span className="ze-kv-val">{replaySelectedNode.label}</span>
                          <span className="ze-kv-key">
                            Position @ #{activeReplayFrame ? activeReplayFrame.sequence : '…'}
                          </span>
                          <span className="ze-kv-val">
                            {displayedSite.snapshot.observations[replaySelectedNode.id]?.position ??
                              'N/A'}
                          </span>
                          <span className="ze-kv-key">
                            Group Locks @ #{activeReplayFrame ? activeReplayFrame.sequence : '…'}
                          </span>
                          <span className="ze-kv-val">
                            🔒 {displayedSite.deviceLocks[replaySelectedNode.id]?.lockCount ?? 0}
                          </span>
                          <span className="ze-kv-key">Snapshot Rev</span>
                          <span className="ze-kv-val">{displayedSite.snapshot.revision}</span>
                        </div>
                      </section>
                    )}

                    <section className="ze-card">
                      <div className="ze-card-title">
                        <span>
                          Permits at Block #{activeReplayFrame ? activeReplayFrame.sequence : '…'}
                        </span>
                      </div>
                      <div className="ze-col">
                        {Object.values(displayedSite.snapshot.permits).map((p) => {
                          const ev = displayedSite.permitEvaluations[p.id];
                          return (
                            <div key={p.id} className="ze-row">
                              <span className="ze-mono">
                                {p.issueKey} ({p.scope.targetNodeId})
                              </span>
                              <span
                                className="ze-pill"
                                data-tone={ev?.zeroEnergyVerified ? 'verified' : 'warning'}
                              >
                                {ev?.effectiveState ?? p.phase}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </aside>
                ) : (
                  <InspectorDrawer
                    site={site}
                    currentUser={bootstrap.currentUser}
                    selectedNodeId={selectedNodeId}
                    onSelectNode={(nid) => setSelectedNodeId(nid)}
                    isolationPlan={isolationPlan}
                    onIsolationPlanChange={setIsolationPlan}
                    simulation={simulation}
                    onSimulationChange={(sim) => {
                      setSimulation(sim);
                      setWhatIfBannerOpen(Boolean(sim));
                    }}
                    onSiteUpdated={handleSiteMutated}
                    queuedActions={queuedSwitchActions}
                    onQueuedActionsChange={setQueuedSwitchActions}
                    onOpenRunbookModal={(targetNodeId, permitId) =>
                      setRunbookModalState({ targetNodeId, permitId, initialTab: 'runbook' })
                    }
                    onOpenHandoverModal={(permitId, tab) =>
                      setHandoverModalState({ permitId, tab })
                    }
                  />
                )}
              </main>
            </>
          )}

          {mode === 2 && (
            <TopologyEditor
              site={site}
              onSiteUpdated={(next) => {
                handleSiteMutated(next);
                setIsolationPlan(null);
                setSimulation(null);
                setWhatIfBannerOpen(false);
                setQueuedSwitchActions([]);
                setPendingNodeLayouts({});
              }}
            />
          )}

          {mode === 3 && (
            <SimopsTimeline
              site={site}
              onSiteUpdated={handleSiteMutated}
            />
          )}

          {mode === 4 && (
            <PermitsTab
              site={site}
              onSiteUpdated={handleSiteMutated}
              onOpenRunbookModal={(targetNodeId, permitId) =>
                setRunbookModalState({ targetNodeId, permitId, initialTab: 'runbook' })
              }
            />
          )}

          {mode === 5 && (
            <AuditLedgerTab
              siteId={site.snapshot.siteId}
              headEventHash={site.headEventHash}
              eventCount={site.eventCount}
              onReplaySequence={(seq) => enterReplayAtSequence(seq)}
            />
          )}
        </>
      ) : null}

      {/* Lazy-Loaded OSHA Runbook & Certificate Modal */}
      {runbookModalState && site && (
        <Suspense fallback={null}>
          <LazyRunbookAndCertificateModal
            site={site}
            targetNodeId={runbookModalState.targetNodeId}
            permit={activeRunbookPermit}
            initialTab={runbookModalState.initialTab}
            onClose={() => setRunbookModalState(null)}
          />
        </Suspense>
      )}

      {/* Lazy-Loaded OSHA Shift Handover & E3 Modal */}
      {handoverModalState && site && activeHandoverPermit && (
        <Suspense fallback={null}>
          <LazyHandoverAndE3Modal
            site={site}
            permit={activeHandoverPermit}
            currentUser={bootstrap.currentUser}
            initialTab={handoverModalState.tab}
            onSiteUpdated={handleSiteMutated}
            onClose={() => setHandoverModalState(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
