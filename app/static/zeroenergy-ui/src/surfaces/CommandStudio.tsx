import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Id,
  IsolationPlan,
  SimulationResult,
} from '../../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  SiteSummary,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  inForgeIframe,
  openRovoSafetyOfficer,
} from '../bridge';
import { AuditLedgerTab } from '../components/AuditLedgerTab';
import { InspectorDrawer } from '../components/InspectorDrawer';
import { OnboardingCard } from '../components/OnboardingCard';
import { PermitsTab } from '../components/PermitsTab';
import { SchematicCanvas } from '../components/SchematicCanvas';
import { SimopsTimeline } from '../components/SimopsTimeline';
import { TopologyEditor } from '../components/TopologyEditor';

export type StudioMode = 1 | 2 | 3 | 4 | 5;

export interface CommandStudioProps {
  bootstrap: BootstrapResponse;
  scopedProjectKey?: string;
  onRefreshBootstrap: (siteId?: Id | null) => Promise<void>;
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
  const [selectedNodeId, setSelectedNodeId] = useState<Id>(() => {
    const nodes = bootstrap.activeSite?.snapshot.topology.nodes ?? [];
    const preferred = nodes.find((n) => n.id === 'P-201' || n.id === 'P1') ?? nodes[0];
    return preferred?.id ?? 'P-201';
  });
  const [isolationPlan, setIsolationPlan] = useState<IsolationPlan | null>(null);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [whatIfBannerOpen, setWhatIfBannerOpen] = useState<boolean>(false);
  const [showSeedModal, setShowSeedModal] = useState<boolean>(false);
  const [cleaningUp, setCleaningUp] = useState<boolean>(false);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false;
    return document.documentElement.getAttribute('data-motion') === 'reduced';
  });
  const [standaloneTheme, setStandaloneTheme] = useState<'dark' | 'light'>(() => {
    if (typeof document === 'undefined') return 'dark';
    return document.documentElement.getAttribute('data-color-mode') === 'light' ? 'light' : 'dark';
  });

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
    prevBootKeyRef.current = nextKey;
    setSite(bootstrap.activeSite);
    if (bootstrap.activeSite) {
      const nodes = bootstrap.activeSite.snapshot.topology.nodes;
      setSelectedNodeId((prevSelected) => {
        if (nodes.some((n) => n.id === prevSelected)) return prevSelected;
        const preferred = nodes.find((n) => n.id === 'P-201' || n.id === 'P1') ?? nodes[0];
        return preferred ? preferred.id : prevSelected;
      });
    }
  }, [bootSiteId, bootSiteStamp, bootstrap.activeSite]);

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
  }, [onSiteUpdated]);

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

  const handleSelectFacility = async (nextSiteId: Id) => {
    setIsolationPlan(null);
    setSimulation(null);
    const res = await callResolver('getSiteState', { siteId: nextSiteId });
    if (res.ok) {
      setSite(res.data);
      const nodes = res.data.snapshot.topology.nodes;
      const preferred = nodes.find((n) => n.id === 'P-201' || n.id === 'P1') ?? nodes[0];
      if (preferred) setSelectedNodeId(preferred.id);
    }
  };

  const handleQuickSimulateTb1 = useCallback(async () => {
    if (!site) return;
    setMode(1);
    setWhatIfBannerOpen(true);
    const fallbackDevice =
      site.snapshot.topology.nodes.find((n) => n.id === 'TB-1') ??
      site.snapshot.topology.nodes.find((n) => Boolean(n.device));
    if (!fallbackDevice) return;
    const hasR4 = site.snapshot.topology.nodes.some((n) => n.id === 'R4');
    const res = await callResolver('simulateSwitch', {
      siteId: site.snapshot.siteId,
      actions: [{ deviceId: fallbackDevice.id, desiredPosition: 'CLOSED' }],
      serviceGoal: hasR4 ? { targetNodeId: 'R4', minEnergizedPorts: 1 } : undefined,
    });
    if (res.ok) {
      setSimulation(res.data);
    }
  }, [site]);

  const handleQuickMinCut = useCallback(async () => {
    if (!site || !selectedNodeId) return;
    const res = await callResolver('computeMinCut', {
      siteId: site.snapshot.siteId,
      equipmentId: selectedNodeId,
    });
    if (res.ok) {
      setIsolationPlan(res.data);
    }
  }, [site, selectedNodeId]);

  const handleHeaderAskRovo = useCallback(() => {
    const siteName = site?.snapshot.topology.name ?? 'active facility';
    const prompt = `Run an OSHA 29 CFR 1910.147 turnaround readiness audit on ${siteName}: check Group Lockbox contention on TB-1, verify P-201 zero-energy isolation & BV4 residual bleed status, and inspect SIMOPS collisions.`;
    void openRovoSafetyOfficer(prompt);
  }, [site]);

  // Studio keyboard shortcuts (1-5 modes, W What-If, M Min-Cut, R Rovo)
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
        setMode(Number(e.key) as StudioMode);
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        void handleQuickSimulateTb1();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void handleQuickMinCut();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleHeaderAskRovo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleQuickSimulateTb1, handleQuickMinCut, handleHeaderAskRovo]);

  const handleCleanupSite = async () => {
    if (!site || !site.snapshot.isExample) return;
    setCleaningUp(true);
    setCleanupNotice(null);
    try {
      const res = await callResolver('cleanupExampleSite', {
        siteId: site.snapshot.siteId,
      });
      if (res.ok) {
        setCleanupNotice(
          `Cleaned up in ${(res.data.durationMs / 1000).toFixed(2)}s: deleted ${res.data.deletedIssueKeys.length} example ticket(s); unbound ${res.data.unboundIssueKeys.length} user ticket(s) safely.`,
        );
        setIsolationPlan(null);
        setSimulation(null);
        setSite(undefined);
        await onRefreshBootstrap(null);
      }
    } finally {
      setCleaningUp(false);
    }
  };

  // Live KPI Strip computations
  const kpi = useMemo(() => {
    if (!site) {
      return {
        verifiedPermits: 0,
        totalPermits: 0,
        activeLocks: 0,
        trappedResiduals: 0,
        trappedResidualMeta: 'All Reservoirs 0.0',
        simopsConflicts: 0,
      };
    }
    const evals = Object.values(site.permitEvaluations);
    const activeLocks = Object.values(site.snapshot.personalLocks).filter((l) => !l.removedAt).length;
    const unresolvedIds = site.proofReachability.unresolvedResidualIds;
    const trappedResidualMeta =
      unresolvedIds.length > 0
        ? unresolvedIds
            .map((rid) => {
              const spec = site.snapshot.topology.residuals.find((r) => r.id === rid);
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
      simopsConflicts: site.simopsPlan.initialConflicts.length,
    };
  }, [site]);

  const visibleSites = useMemo(() => {
    if (!scopedProjectKey) return sites;
    const matching = sites.filter((s) => s.projectKey === scopedProjectKey);
    return matching.length > 0 ? matching : sites;
  }, [sites, scopedProjectKey]);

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
          {visibleSites.length > 0 && site && (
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

          {site && (
            <button
              type="button"
              className="ze-btn"
              data-variant={simulation || whatIfBannerOpen ? 'warning' : 'default'}
              onClick={() => {
                if (simulation) {
                  setSimulation(null);
                  setWhatIfBannerOpen(false);
                } else {
                  void handleQuickSimulateTb1();
                }
              }}
            >
              🧪 What-If Simulator <span className="ze-kbd">W</span>
            </button>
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
            onClick={() => setShowSeedModal((v) => !v)}
          >
            + Seed / Blueprints
          </button>

          {site &&
            (site.snapshot.isExample ? (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="danger"
                data-testid="cleanup-example-site-btn"
                disabled={cleaningUp}
                onClick={() => void handleCleanupSite()}
              >
                {cleaningUp ? 'Cleaning…' : 'Clean Up Example Site'}
              </button>
            ) : (
              <span
                className="ze-help-text"
                data-testid="cleanup-disabled-note"
              >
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

      {cleanupNotice && (
        <div className="ze-banner" data-tone="success">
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

      {/* Striped Counterfactual What-If Banner */}
      {(simulation || whatIfBannerOpen) && site && (
        <div className="ze-banner" data-tone="sim">
          <span className="ze-mono">
            🧪 COUNTERFACTUAL SIMULATION ONLY — Live Jira tickets &amp; Group Lockbox state untouched (Snapshot rev {site.snapshot.revision}).
          </span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => {
              setSimulation(null);
              setWhatIfBannerOpen(false);
            }}
          >
            Exit Simulation (Esc)
          </button>
        </div>
      )}

      {/* Empty State OR Seed Blueprint Launcher */}
      {!site || showSeedModal ? (
        <OnboardingCard
          compatibleProjects={bootstrap.compatibleProjects}
          filteredProjectNotes={bootstrap.filteredProjectNotes}
          defaultProjectKey={scopedProjectKey}
          onCancel={site ? () => setShowSeedModal(false) : undefined}
          onSiteReady={(seededSite, openMode = 1) => {
            applyLocalSiteUpdate(seededSite);
            const nodes = seededSite.snapshot.topology.nodes;
            const preferred = nodes.find((n) => n.id === 'P-201' || n.id === 'P1') ?? nodes[0];
            if (preferred) setSelectedNodeId(preferred.id);
            setShowSeedModal(false);
            setIsolationPlan(null);
            setSimulation(null);
            setMode(openMode);
            void onRefreshBootstrap(seededSite.snapshot.siteId);
          }}
        />
      ) : (
        <>
          {/* Live KPI Strip */}
          <section className="ze-kpi-strip" aria-label="Facility Safety Readiness KPIs">
            <div
              className="ze-kpi-card"
              data-status={kpi.verifiedPermits === kpi.totalPermits && kpi.totalPermits > 0 ? 'verified' : 'warning'}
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
              <span className="ze-kpi-meta">
                {kpi.trappedResidualMeta}
              </span>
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

            <div className="ze-kpi-card" data-status="verified">
              <span className="ze-kpi-label">SHA-256 Chain Status</span>
              <span className="ze-kpi-value">#{site.eventCount} INTACT</span>
              <span className="ze-kpi-meta ze-mono">
                {site.headEventHash.slice(0, 12)}… (rev {site.snapshot.revision})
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
              onClick={() => setMode(2)}
            >
              <span className="ze-kbd">2</span> Topology Editor &amp; Netlist
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 3 ? 'true' : 'false'}
              onClick={() => setMode(3)}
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
              onClick={() => setMode(4)}
            >
              <span className="ze-kbd">4</span> Permits &amp; Bind Jira Issues ({kpi.totalPermits})
            </button>
            <button
              type="button"
              className="ze-tab-btn"
              data-active={mode === 5 ? 'true' : 'false'}
              onClick={() => setMode(5)}
            >
              <span className="ze-kbd">5</span> SHA-256 Audit Ledger ({site.eventCount})
            </button>
          </nav>

          {/* Active Studio Workspace */}
          {mode === 1 && (
            <main className="ze-studio-workspace">
              <SchematicCanvas
                site={site}
                selectedNodeId={selectedNodeId}
                onSelectNode={(nid) => setSelectedNodeId(nid)}
                isolationPlan={isolationPlan}
                simulation={simulation}
                onClearSimulation={() => {
                  setSimulation(null);
                  setWhatIfBannerOpen(false);
                }}
                onQuickSimulateTb1={() => void handleQuickSimulateTb1()}
              />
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
                onSiteUpdated={applyLocalSiteUpdate}
              />
            </main>
          )}

          {mode === 2 && (
            <TopologyEditor
              site={site}
              onSiteUpdated={(next) => {
                applyLocalSiteUpdate(next);
                setIsolationPlan(null);
                setSimulation(null);
              }}
            />
          )}

          {mode === 3 && (
            <SimopsTimeline
              site={site}
              onSiteUpdated={applyLocalSiteUpdate}
            />
          )}

          {mode === 4 && (
            <PermitsTab
              site={site}
              onSiteUpdated={applyLocalSiteUpdate}
            />
          )}

          {mode === 5 && (
            <AuditLedgerTab
              siteId={site.snapshot.siteId}
              headEventHash={site.headEventHash}
              eventCount={site.eventCount}
            />
          )}
        </>
      )}
    </div>
  );
}
