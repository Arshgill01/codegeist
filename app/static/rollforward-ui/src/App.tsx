import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke, router, rovo } from '@forge/bridge';

async function callResolver<T>(fn: string, payload?: Record<string, unknown>): Promise<T> {
  const res = await invoke<T>(fn, payload);
  return res as T;
}

function defaultAnchorDateString(daysAhead = 30): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

type CellDecisionKind =
  | 'CONVERGED'
  | 'LOCAL_PRESERVED'
  | 'AUTO_UPGRADE'
  | 'IN_PROGRESS_REVIEW'
  | 'CONFLICT'
  | 'DONE_PROTECTED'
  | 'CREATE_NEW_STEP'
  | 'RETIRE_STEP'
  | 'MISSING_OR_INACCESSIBLE'
  | 'STRUCTURAL_FREEZE';

type ConflictResolutionChoice = 'KEEP_LOCAL' | 'APPLY_TEMPLATE' | 'SKIP';

interface TemplateStep {
  stepId: string;
  title: string;
  dueOffsetDays: number | null;
  required: boolean;
  retired?: boolean;
}

interface Template {
  id: string;
  name: string;
  description: string;
  latestVersion: number;
  isExample?: boolean;
}

interface TemplateVersion {
  templateId: string;
  version: number;
  summaryOfChange: string;
  steps: TemplateStep[];
  createdAt: string;
}

interface Launch {
  id: string;
  templateId: string;
  name: string;
  projectId: string;
  projectKey: string;
  issueTypeName: string;
  supportsDueDate: boolean;
  anchorDate: string;
  isExample?: boolean;
}

interface FieldDiff<T> {
  field: 'summary' | 'dueDate';
  outcome: 'CONVERGED' | 'LOCAL_PRESERVED' | 'AUTO_UPGRADE' | 'CONFLICT';
  base: T;
  head: T;
  live: T;
  needsBaselineAdvancement?: boolean;
  retainedException?: {
    rejectedUpstream: T;
    keptLocalAtDecision: T;
    targetVersion: number;
  };
  reason: string;
}

interface PlannedCell {
  cellId: string;
  launchId: string;
  launchName: string;
  stepId: string;
  stepTitle: string;
  decision: CellDecisionKind;
  issueId: string | null;
  issueKey: string | null;
  webUrl?: string;
  liveStatusName: string | null;
  liveStatusCategory: string | null;
  summaryDiff: FieldDiff<string> | null;
  dueDateDiff: FieldDiff<string | null> | null;
  needsConvergedAdvancement?: boolean;
  proposedSummary: string;
  proposedDueDate: string | null;
  warnings: string[];
  reason: string;
  requiresResolution: boolean;
  resolution?: ConflictResolutionChoice;
}

interface OperationRecord {
  operationId: string;
  cellId: string;
  launchName: string;
  stepTitle: string;
  kind: string;
  state: string;
  issueKey: string | null;
  webUrl?: string;
  message: string;
}

interface RolloutPlan {
  planId: string;
  templateId: string;
  templateName: string;
  targetVersion: number;
  status: string;
  cells: PlannedCell[];
  summary: {
    totalCells: number;
    createNew: number;
    autoUpgrade: number;
    conflicts: number;
    unresolvedConflicts: number;
    inProgressReview: number;
    doneProtected: number;
    localPreserved: number;
    converged: number;
    retireStep: number;
    blocked: number;
    executableOps: number;
  };
  operations: OperationRecord[];
}

interface AuditReceipt {
  receiptId: string;
  planId: string;
  templateName: string;
  targetVersion: number;
  appliedAt: string;
  counts: {
    verified: number;
    acknowledgedLocal: number;
    stale: number;
    blocked: number;
    unknownOutcome: number;
    skipped: number;
  };
  operations: OperationRecord[];
}

interface CompatibleDestination {
  projectId: string;
  projectKey: string;
  projectName: string;
  projectTypeKey: string;
  issueTypeId: string;
  issueTypeName: string;
  supportsDueDate: boolean;
  warnings: string[];
}

interface WorkspaceState {
  caller: { accountId: string; displayName: string; siteBaseUrl: string | null };
  destinations: CompatibleDestination[];
  destinationsLoaded?: boolean;
  templates: Array<{
    template: Template;
    latestVersion: TemplateVersion;
    versions: TemplateVersion[];
  }>;
  selectedTemplateId: string | null;
  launches: Launch[];
  plan: RolloutPlan | null;
  receipts: AuditReceipt[];
}

interface SimulationResponse {
  ok: boolean;
  recommendation?: string;
  primary?: {
    proposalDescription: string;
    impacts: Array<{
      launchName: string;
      decision: CellDecisionKind;
      issueKey: string | null;
      inspectedField?: string;
      baseValue: string | null;
      liveValue: string | null;
      proposedValue: string | null;
      reason: string;
    }>;
    summary: {
      safeAutoUpgrades: number;
      newTasksToCreate: number;
      conflicts: number;
      inProgressReview: number;
      doneProtected: number;
      blockedOrMissing: number;
    };
  };
  alternative?: {
    proposalDescription: string;
    impacts: Array<{
      launchName: string;
      decision: CellDecisionKind;
      issueKey: string | null;
      inspectedField?: string;
      baseValue: string | null;
      liveValue: string | null;
      proposedValue: string | null;
      reason: string;
    }>;
    summary: {
      safeAutoUpgrades: number;
      newTasksToCreate: number;
      conflicts: number;
      inProgressReview: number;
      doneProtected: number;
      blockedOrMissing: number;
    };
  };
}

const DECISION_META: Record<
  CellDecisionKind,
  { label: string; pillClass: string; short: string }
> = {
  CREATE_NEW_STEP: { label: 'New Task', pillClass: 'rf-pill-blue', short: 'Will create Jira task' },
  AUTO_UPGRADE: { label: 'Ready', pillClass: 'rf-pill-green', short: 'Safe narrow update' },
  CONFLICT: { label: 'Conflict', pillClass: 'rf-pill-red', short: 'Resolve 3-way conflict' },
  IN_PROGRESS_REVIEW: {
    label: 'In Progress',
    pillClass: 'rf-pill-amber',
    short: 'Protected — confirm action',
  },
  DONE_PROTECTED: { label: 'Done · Protected', pillClass: 'rf-pill-purple', short: 'Never mutated' },
  LOCAL_PRESERVED: {
    label: 'Local Kept',
    pillClass: 'rf-pill-teal',
    short: 'Custom / exception preserved',
  },
  CONVERGED: { label: 'Aligned', pillClass: '', short: 'Matches template' },
  RETIRE_STEP: { label: 'Retire', pillClass: 'rf-pill-amber', short: 'Stop managing (no delete)' },
  MISSING_OR_INACCESSIBLE: {
    label: 'Missing',
    pillClass: 'rf-pill-red',
    short: 'Not found / no access',
  },
  STRUCTURAL_FREEZE: { label: 'Frozen', pillClass: 'rf-pill-red', short: 'Manual review required' },
};

function formatOffset(offset: number | null): string {
  if (offset === null || offset === undefined) return 'No due date';
  return offset === 0 ? 'Launch day (T0)' : `T${offset > 0 ? `+${offset}` : offset}d`;
}

function pickDefaultSimStepId(steps: TemplateStep[]): string {
  const active = steps.filter((s) => !s.retired);
  const approval = active.find((s) => s.stepId === 'step-approval');
  return approval?.stepId ?? active[0]?.stepId ?? '';
}

export function App() {
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [destinations, setDestinations] = useState<CompatibleDestination[]>([]);
  const [destinationsLoading, setDestinationsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastAppliedReceipt, setLastAppliedReceipt] = useState<AuditReceipt | null>(null);
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'matrix' | 'editor' | 'whatif' | 'receipts'>('matrix');
  const [showNewTemplateForm, setShowNewTemplateForm] = useState(false);
  const [seedProjectId, setSeedProjectId] = useState<string>('');
  const [confirmCleanup, setConfirmCleanup] = useState(false);

  // New custom template state
  const [customTplName, setCustomTplName] = useState('');
  const [customTplDesc, setCustomTplDesc] = useState('');
  const [customTplSteps, setCustomTplSteps] = useState<
    Array<{ title: string; dueOffsetDays: string }>
  >([
    { title: 'Kickoff readiness review', dueOffsetDays: '-7' },
    { title: 'Stakeholder approval', dueOffsetDays: '-2' },
    { title: 'Go-live sign-off', dueOffsetDays: '-1' },
  ]);

  // Template version editor state
  const [editSteps, setEditSteps] = useState<
    Array<{ stepId?: string; title: string; dueOffsetDays: string; retired?: boolean }>
  >([]);
  const [changeSummary, setChangeSummary] = useState('');

  // What-if simulator state
  const [simStepId, setSimStepId] = useState('');
  const [simPrimaryOffset, setSimPrimaryOffset] = useState('-5');
  const [simAltOffset, setSimAltOffset] = useState('-3');
  const [simResult, setSimResult] = useState<SimulationResponse | null>(null);

  // New launch state (dynamic default 30 days ahead — fixes H4/LOW)
  const [newLaunchName, setNewLaunchName] = useState('');
  const [newLaunchAnchor, setNewLaunchAnchor] = useState(() => defaultAnchorDateString(30));
  const [newLaunchProjectId, setNewLaunchProjectId] = useState('');

  const openJiraIssue = useCallback(async (issueKey: string) => {
    try {
      await router.open({ target: 'issue', issueKey });
    } catch (err) {
      setError(
        `Could not open Jira issue ${issueKey}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }, []);

  const refreshDestinations = useCallback(async () => {
    setDestinationsLoading(true);
    try {
      const res = await callResolver<{ destinations: CompatibleDestination[] }>(
        'discoverDestinations',
      );
      setDestinations(res.destinations);
      if (res.destinations.length > 0) {
        setSeedProjectId((prev) =>
          prev && res.destinations.some((d) => d.projectId === prev)
            ? prev
            : res.destinations[0].projectId,
        );
        setNewLaunchProjectId((prev) =>
          prev && res.destinations.some((d) => d.projectId === prev)
            ? prev
            : res.destinations[0].projectId,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDestinationsLoading(false);
    }
  }, []);

  const loadWorkspace = useCallback(async (templateId?: string, clearReceiptBanner = false) => {
    setLoading(true);
    setError(null);
    if (clearReceiptBanner) {
      setLastAppliedReceipt(null);
    }
    try {
      const ws = await callResolver<WorkspaceState>('getWorkspaceState', { templateId });
      setState(ws);
      if (ws.destinationsLoaded) {
        setDestinations(ws.destinations);
        if (ws.destinations.length > 0) {
          setSeedProjectId((prev) =>
            prev && ws.destinations.some((d) => d.projectId === prev)
              ? prev
              : ws.destinations[0].projectId,
          );
          setNewLaunchProjectId((prev) =>
            prev && ws.destinations.some((d) => d.projectId === prev)
              ? prev
              : ws.destinations[0].projectId,
          );
        }
      }

      const activeTpl = ws.templates.find((t) => t.template.id === ws.selectedTemplateId);
      if (activeTpl) {
        setEditSteps(
          activeTpl.latestVersion.steps.map((s) => ({
            stepId: s.stepId,
            title: s.title,
            dueOffsetDays: s.dueOffsetDays === null ? '' : String(s.dueOffsetDays),
            retired: s.retired,
          })),
        );
        // Reset simulator step selection when switching templates & default to step-approval when present (fixes M7)
        const nextSimStep = pickDefaultSimStepId(activeTpl.latestVersion.steps);
        setSimStepId((prev) =>
          prev && activeTpl.latestVersion.steps.some((s) => !s.retired && s.stepId === prev)
            ? prev
            : nextSimStep,
        );
        if (clearReceiptBanner) {
          setSimResult(null);
        }
      } else {
        setSimStepId('');
        setSimResult(null);
      }

      if (ws.plan && ws.plan.cells.length > 0) {
        const defaultCell =
          ws.plan.cells.find((c) => c.requiresResolution) ??
          ws.plan.cells.find((c) => c.decision === 'AUTO_UPGRADE' || c.decision === 'CREATE_NEW_STEP') ??
          ws.plan.cells[0];
        setSelectedCellId((prev) =>
          prev && ws.plan?.cells.some((c) => c.cellId === prev) ? prev : defaultCell.cellId,
        );
      } else {
        setSelectedCellId(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Lazily load project destinations when user opens Editor tab (avoids slow discovery on normal reloads — fixes H7)
  useEffect(() => {
    if (activeTab === 'editor' && destinations.length === 0 && !destinationsLoading) {
      void refreshDestinations();
    }
  }, [activeTab, destinations.length, destinationsLoading, refreshDestinations]);

  const activeTemplateEntry = useMemo(() => {
    if (!state || !state.selectedTemplateId) return null;
    return state.templates.find((t) => t.template.id === state.selectedTemplateId) ?? null;
  }, [state]);

  const selectedCell = useMemo(() => {
    if (!state?.plan || !selectedCellId) return null;
    return state.plan.cells.find((c) => c.cellId === selectedCellId) ?? null;
  }, [state?.plan, selectedCellId]);

  const cellsByKey = useMemo(() => {
    const map = new Map<string, PlannedCell>();
    for (const c of state?.plan?.cells ?? []) {
      map.set(`${c.launchId}::${c.stepId}`, c);
    }
    return map;
  }, [state?.plan]);

  // Honest description of seeded v1 state derived from actual live cells (fixes H6)
  const exampleV1Summary = useMemo(() => {
    if (!activeTemplateEntry?.template.isExample || activeTemplateEntry.template.latestVersion !== 1) {
      return null;
    }
    const launches = state?.launches ?? [];
    const anyDueDate = launches.some((l) => l.supportsDueDate);
    const cedarApproval = (state?.plan?.cells ?? []).find(
      (c) => c.launchName === 'Cedar' && c.stepId === 'step-approval',
    );
    const cedarDone = cedarApproval?.liveStatusCategory === 'done';
    const parts: string[] = ['Atlas has a locally customized title'];
    parts.push(
      anyDueDate
        ? 'Beacon has a negotiated T-3 deadline'
        : 'Beacon has a customized title (project has Due Date disabled)',
    );
    parts.push(
      cedarDone
        ? `Cedar Creative Approval is already "${cedarApproval?.liveStatusName ?? 'Done'}"`
        : 'move Cedar Creative Approval to Done in Jira to verify completed-work protection',
    );
    return `${parts.join('; ')}.`;
  }, [activeTemplateEntry, state?.launches, state?.plan?.cells]);

  const handleSeedExample = async () => {
    setBusyMsg('Creating example agency launches (Atlas, Beacon, Cedar) in Jira...');
    setError(null);
    setNotice(null);
    setLastAppliedReceipt(null);
    try {
      const res = await callResolver<{ seeded: { template: Template; notes: string[] } }>(
        'seedExampleWorkspace',
        { projectId: seedProjectId || undefined },
      );
      setNotice(res.seeded.notes.join(' · '));
      setShowNewTemplateForm(false);
      await loadWorkspace(res.seeded.template.id, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleCreateCustomTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTplName.trim()) return;
    setBusyMsg(`Creating custom process template "${customTplName.trim()}"...`);
    setError(null);
    setNotice(null);
    try {
      const stepsPayload = customTplSteps
        .filter((s) => s.title.trim())
        .map((s) => ({
          title: s.title.trim(),
          dueOffsetDays: s.dueOffsetDays.trim() === '' ? null : Number(s.dueOffsetDays.trim()),
          required: true,
        }));
      const res = await callResolver<{ template: Template }>('createTemplate', {
        name: customTplName.trim(),
        description: customTplDesc.trim(),
        steps: stepsPayload,
      });
      setCustomTplName('');
      setCustomTplDesc('');
      setShowNewTemplateForm(false);
      setNotice(
        `Created template "${res.template.name}" (v1). Add your first live launch in the Editor tab.`,
      );
      await loadWorkspace(res.template.id, true);
      setActiveTab('editor');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleStageLegalV2 = async () => {
    if (!activeTemplateEntry) return;
    setBusyMsg('Publishing Legal v2 update (Approval T-2 → T-5 + Usage-rights evidence)...');
    setError(null);
    setNotice(null);
    setLastAppliedReceipt(null);
    try {
      await callResolver('stageExampleLegalV2', { templateId: activeTemplateEntry.template.id });
      setNotice(
        'Published v2! Inspect each cell in the Rollout Matrix, resolve conflicts, and click Apply Guarded Rollout.',
      );
      await loadWorkspace(activeTemplateEntry.template.id, true);
      setActiveTab('matrix');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleCleanup = async () => {
    setBusyMsg('Cleaning up RollForward example tasks in bounded batches...');
    setError(null);
    setNotice(null);
    setLastAppliedReceipt(null);
    let totalTemplates = 0;
    let totalIssues = 0;
    const allWarnings: string[] = [];

    try {
      let done = false;
      let safetyLoop = 0;
      while (!done && safetyLoop < 20) {
        safetyLoop += 1;
        const res = await callResolver<{
          deletedTemplates: number;
          deletedIssues: number;
          remainingIssues: number;
          done: boolean;
          keptWarnings: string[];
        }>('cleanupExampleWorkspaces', { maxIssuesPerBatch: 6 });

        totalTemplates += res.deletedTemplates;
        totalIssues += res.deletedIssues;
        allWarnings.push(...res.keptWarnings);
        done = res.done;
        if (!done) {
          setBusyMsg(
            `Cleaning up RollForward example tasks (${totalIssues} removed, ${res.remainingIssues} remaining)...`,
          );
        }
        if (res.deletedIssues === 0 && res.deletedTemplates === 0 && res.remainingIssues > 0) {
          break;
        }
      }
      setConfirmCleanup(false);
      const uniqueWarnings = Array.from(new Set(allWarnings));
      const extra = uniqueWarnings.length > 0 ? ` (${uniqueWarnings.join('; ')})` : '';
      setNotice(
        `Cleaned up ${totalTemplates} example template(s) and ${totalIssues} example Jira task(s).${extra}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmCleanup(false);
      // Always refresh workspace state even after a partial failure so stale Apply controls are never left behind
      await loadWorkspace(undefined, true);
      setBusyMsg(null);
    }
  };

  const handleRefreshPreview = async () => {
    if (!activeTemplateEntry) return;
    setBusyMsg('Re-scanning live Jira issues...');
    setError(null);
    try {
      const res = await callResolver<{ plan: RolloutPlan }>('refreshPreview', {
        templateId: activeTemplateEntry.template.id,
        targetVersion: activeTemplateEntry.template.latestVersion,
      });
      setState((prev) => (prev ? { ...prev, plan: res.plan } : prev));
      setNotice('Re-scanned live Jira state and recalculated all 3-way merge cells.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleResolve = async (cellId: string, choice: ConflictResolutionChoice) => {
    if (!state?.plan) return;
    setBusyMsg(`Saving decision (${choice})...`);
    setError(null);
    try {
      const res = await callResolver<{ plan: RolloutPlan }>('resolveConflict', {
        planId: state.plan.planId,
        cellId,
        choice,
      });
      setState((prev) => (prev ? { ...prev, plan: res.plan } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleApplyRollout = async () => {
    if (!state?.plan) return;
    setBusyMsg('Applying approved operations in guarded batches (verifying live Jira before each write)...');
    setError(null);
    setNotice(null);
    try {
      let currentPlan = state.plan;
      let done = false;
      let safetyLoop = 0;
      let finalReceipt: AuditReceipt | undefined;

      while (!done && safetyLoop < 30) {
        safetyLoop += 1;
        const batch = await callResolver<{
          plan: RolloutPlan;
          processedInBatch: number;
          done: boolean;
          receipt?: AuditReceipt;
        }>('applyNextBatch', { planId: currentPlan.planId, maxOps: 3 });

        currentPlan = batch.plan;
        done = batch.done;
        if (batch.receipt) finalReceipt = batch.receipt;
        setState((prev) => (prev ? { ...prev, plan: currentPlan } : prev));
        if (batch.processedInBatch === 0) break;
      }

      if (finalReceipt) {
        setLastAppliedReceipt(finalReceipt);
        const issueNotes: string[] = [];
        if (finalReceipt.counts.stale > 0) {
          issueNotes.push(`${finalReceipt.counts.stale} STALE operation(s) safely REFUSED`);
        }
        if (finalReceipt.counts.blocked > 0) {
          issueNotes.push(`${finalReceipt.counts.blocked} blocked`);
        }
        if (finalReceipt.counts.unknownOutcome > 0) {
          issueNotes.push(`${finalReceipt.counts.unknownOutcome} need verification`);
        }
        const suffix = issueNotes.length > 0 ? ` — ${issueNotes.join(', ')}.` : '.';
        setNotice(
          `Rollout v${finalReceipt.targetVersion} finished: ${finalReceipt.counts.verified} verified, ${finalReceipt.counts.acknowledgedLocal} Keep-Local exception(s) recorded${suffix}`,
        );
      }
      // Reloads a fresh live PREVIEW matrix (fixes H8) while preserving lastAppliedReceipt banner
      await loadWorkspace(activeTemplateEntry?.template.id, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handlePublishVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTemplateEntry) return;
    setBusyMsg('Publishing new immutable template version...');
    setError(null);
    setNotice(null);
    setLastAppliedReceipt(null);
    try {
      const stepsPayload = editSteps.map((s) => ({
        stepId: s.stepId,
        title: s.title.trim(),
        dueOffsetDays: s.dueOffsetDays.trim() === '' ? null : Number(s.dueOffsetDays.trim()),
        required: true,
        retired: Boolean(s.retired),
      }));
      await callResolver('publishTemplateVersion', {
        templateId: activeTemplateEntry.template.id,
        summaryOfChange: changeSummary || 'Updated process steps',
        steps: stepsPayload,
      });
      setChangeSummary('');
      setNotice('Published new template version and recalculated live rollout matrix.');
      await loadWorkspace(activeTemplateEntry.template.id, true);
      setActiveTab('matrix');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTemplateEntry || !simStepId) return;
    setBusyMsg('Simulating counterfactual deadlines against live Jira issues...');
    setError(null);
    try {
      const res = await callResolver<SimulationResponse>('simulateCounterfactual', {
        templateId: activeTemplateEntry.template.id,
        stepId: simStepId,
        proposedDueOffsetDays: simPrimaryOffset.trim() === '' ? null : Number(simPrimaryOffset),
        alternativeDueOffsetDays: simAltOffset.trim() === '' ? null : Number(simAltOffset),
      });
      setSimResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleAddLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTemplateEntry || !newLaunchName.trim() || !newLaunchAnchor.trim()) return;
    const launchLabel = newLaunchName.trim();
    setBusyMsg(`Creating live launch "${launchLabel}" in Jira...`);
    setError(null);
    try {
      await callResolver('createLaunch', {
        templateId: activeTemplateEntry.template.id,
        name: launchLabel,
        anchorDate: newLaunchAnchor.trim(),
        projectId: newLaunchProjectId || undefined,
      });
      setNewLaunchName('');
      setNotice(`Created new managed launch "${launchLabel}" in Jira.`);
      await loadWorkspace(activeTemplateEntry.template.id, true);
      setActiveTab('matrix');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleOpenRovo = async () => {
    try {
      const enabled = await rovo.isEnabled();
      if (!enabled) {
        setNotice('Rovo Chat is not enabled on this Jira site.');
        return;
      }
      await rovo.open({
        type: 'forge',
        agentName: 'RollForward Advisor',
        agentKey: 'rollforward-advisor',
        prompt: `Evaluate what breaks across active launches of "${activeTemplateEntry?.template.name ?? 'Client Campaign Launch'}" if we move Creative approval to T-5 vs T-3.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (loading && !state) {
    return (
      <div className="rf-shell">
        <div className="rf-card" role="status" aria-live="polite">
          Loading RollForward workspace...
        </div>
      </div>
    );
  }

  const plan = state?.plan ?? null;
  const steps = activeTemplateEntry?.latestVersion.steps ?? [];
  const alertOps = [
    ...(plan?.operations ?? []).filter((o) => o.state === 'STALE' || o.state === 'UNKNOWN_OUTCOME'),
    ...(lastAppliedReceipt?.operations ?? []).filter(
      (o) => o.state === 'STALE' || o.state === 'UNKNOWN_OUTCOME' || o.state === 'RETRY_WAIT',
    ),
  ];
  const uniqueAlertOps = Array.from(
    new Map(alertOps.map((op) => [op.operationId, op])).values(),
  );
  const plannedOpCount = (plan?.operations ?? []).filter((o) => o.state === 'PLANNED').length;

  return (
    <div className="rf-shell">
      <header className="rf-header">
        <div className="rf-brand">
          <div className="rf-logo" aria-hidden="true">
            RF
          </div>
          <div>
            <h1 className="rf-title">RollForward</h1>
            <p className="rf-subtitle">
              3-way change management for Jira processes already underway
            </p>
          </div>
        </div>

        <div className="rf-actions">
          {state && state.templates.length > 0 && (
            <select
              aria-label="Select managed template"
              className="rf-select"
              value={state.selectedTemplateId ?? ''}
              onChange={(e) => {
                setShowNewTemplateForm(false);
                void loadWorkspace(e.target.value, true);
              }}
            >
              {state.templates.map((t) => (
                <option key={t.template.id} value={t.template.id}>
                  {t.template.name} (v{t.template.latestVersion})
                </option>
              ))}
            </select>
          )}
          {state && state.templates.length > 0 && (
            <button
              type="button"
              className="rf-btn"
              onClick={() => setShowNewTemplateForm((v) => !v)}
              disabled={Boolean(busyMsg)}
            >
              {showNewTemplateForm ? 'Back to Workspace' : '+ New Template'}
            </button>
          )}
          <button
            type="button"
            className="rf-btn rf-btn-purple"
            onClick={() => void handleOpenRovo()}
            disabled={Boolean(busyMsg)}
          >
            Ask Rovo Advisor
          </button>
          {activeTemplateEntry && (
            <button
              type="button"
              className="rf-btn"
              onClick={() => void handleRefreshPreview()}
              disabled={Boolean(busyMsg)}
            >
              Re-scan Jira
            </button>
          )}
          {state?.templates.some((t) => t.template.isExample) &&
            (!confirmCleanup ? (
              <button
                type="button"
                className="rf-btn rf-btn-danger"
                onClick={() => setConfirmCleanup(true)}
                disabled={Boolean(busyMsg)}
              >
                Clean Up Example
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="rf-btn rf-btn-danger"
                  onClick={() => void handleCleanup()}
                  disabled={Boolean(busyMsg)}
                >
                  Confirm Delete Example Tasks
                </button>
                <button
                  type="button"
                  className="rf-btn"
                  onClick={() => setConfirmCleanup(false)}
                >
                  Cancel
                </button>
              </>
            ))}
        </div>
      </header>

      {busyMsg && (
        <div className="rf-banner rf-banner-info" role="status" aria-live="polite">
          {busyMsg}
        </div>
      )}
      {error && (
        <div className="rf-banner rf-banner-error" role="alert">
          <div>Error: {error}</div>
          <button
            type="button"
            className="rf-btn rf-btn-small"
            onClick={() => setError(null)}
          >
            Dismiss
          </button>
        </div>
      )}
      {notice && (
        <div className="rf-banner rf-banner-success" role="status" aria-live="polite">
          <div>{notice}</div>
          <button
            type="button"
            className="rf-btn rf-btn-small"
            onClick={() => setNotice(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {uniqueAlertOps.length > 0 && (
        <div className="rf-banner rf-banner-warn" role="alert">
          <div>
            <strong>Guardrail Alert ({uniqueAlertOps.length}):</strong>
            <div className="rf-muted" style={{ marginTop: 2 }}>
              The Rollout Matrix below has already been refreshed with the latest live Jira state.
              Inspect the updated cell diff before re-applying.
            </div>
            <ul className="rf-warn-list">
              {uniqueAlertOps.map((op) => (
                <li key={op.operationId}>
                  <strong>
                    [{op.state}] {op.launchName} / {op.stepTitle}
                    {op.issueKey ? ` (${op.issueKey})` : ''}:
                  </strong>{' '}
                  {op.message}
                </li>
              ))}
            </ul>
          </div>
          <div className="rf-actions">
            {uniqueAlertOps[0]?.cellId && (
              <button
                type="button"
                className="rf-btn rf-btn-small"
                onClick={() => {
                  setActiveTab('matrix');
                  setSelectedCellId(uniqueAlertOps[0].cellId);
                }}
              >
                Inspect Affected Cell
              </button>
            )}
            <button
              type="button"
              className="rf-btn rf-btn-small"
              onClick={() => setLastAppliedReceipt(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Empty state OR explicit "+ New Template" view */}
      {(!activeTemplateEntry || showNewTemplateForm) && state && (
        <section className="rf-card rf-empty">
          <h2>Upgrade running Jira launches without breaking local commitments</h2>
          <p>
            When your team updates a process template, existing projects don&apos;t update—and blind
            sync tools overwrite negotiated client deadlines and completed work. RollForward runs a
            guarded 3-way merge across active launches, remembers <strong>Keep Local</strong>{' '}
            exceptions across future versions, and refuses stale edits if Jira changed mid-rollout.
          </p>

          <div className="rf-empty-grid">
            <div className="rf-diff-block">
              <h3>1. Practice with Example Agency Launches</h3>
              <p className="rf-muted">
                Creates 3 launches (Atlas, Beacon, Cedar — 9 clearly labeled{' '}
                <code>[RollForward Example]</code> tasks) with 1-click cleanup.
              </p>
              {destinations.length === 0 ? (
                <div className="rf-form-grid">
                  <div className="rf-banner rf-banner-warn">
                    {destinationsLoading
                      ? 'Scanning compatible Jira projects...'
                      : 'No compatible non-JSM Jira project loaded yet (requires Browse, Create, and Edit permissions).'}
                  </div>
                  <button
                    type="button"
                    className="rf-btn"
                    onClick={() => void refreshDestinations()}
                    disabled={destinationsLoading}
                  >
                    Scan Compatible Projects
                  </button>
                </div>
              ) : (
                <div className="rf-form-grid">
                  <div>
                    <label className="rf-field-label" htmlFor="seed-project">
                      Destination Jira Project
                    </label>
                    <select
                      id="seed-project"
                      className="rf-select"
                      value={seedProjectId}
                      onChange={(e) => setSeedProjectId(e.target.value)}
                    >
                      {destinations.map((d) => (
                        <option key={d.projectId} value={d.projectId}>
                          {d.projectKey} — {d.projectName} ({d.issueTypeName}
                          {d.supportsDueDate ? ', Due Dates OK' : ', Summary-only'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="rf-actions">
                    <button
                      type="button"
                      className="rf-btn rf-btn-primary"
                      onClick={() => void handleSeedExample()}
                      disabled={Boolean(busyMsg)}
                    >
                      Create Example Agency Workspace
                    </button>
                    <button
                      type="button"
                      className="rf-btn"
                      onClick={() => void refreshDestinations()}
                      disabled={destinationsLoading || Boolean(busyMsg)}
                    >
                      Refresh Projects
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="rf-diff-block">
              <h3>2. Create Your Own Process Template</h3>
              <p className="rf-muted">
                Start a real non-example process template with your own steps and launch offsets.
              </p>
              <form className="rf-form-grid" onSubmit={(e) => void handleCreateCustomTemplate(e)}>
                <div>
                  <label className="rf-field-label" htmlFor="custom-tpl-name">
                    Template name
                  </label>
                  <input
                    id="custom-tpl-name"
                    className="rf-input"
                    required
                    placeholder="e.g. Customer Onboarding Checklist"
                    value={customTplName}
                    onChange={(e) => setCustomTplName(e.target.value)}
                  />
                </div>
                <div>
                  <label className="rf-field-label" htmlFor="custom-tpl-desc">
                    Description
                  </label>
                  <input
                    id="custom-tpl-desc"
                    className="rf-input"
                    placeholder="Short description of this recurring process"
                    value={customTplDesc}
                    onChange={(e) => setCustomTplDesc(e.target.value)}
                  />
                </div>
                {customTplSteps.map((st, idx) => (
                  <div key={idx} className="rf-step-row">
                    <input
                      aria-label={`New template step ${idx + 1} title`}
                      className="rf-input"
                      placeholder="Step title"
                      value={st.title}
                      onChange={(e) =>
                        setCustomTplSteps((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, title: e.target.value } : row,
                          ),
                        )
                      }
                    />
                    <input
                      aria-label={`New template step ${idx + 1} due date offset`}
                      className="rf-input"
                      type="number"
                      placeholder="Offset (-2)"
                      value={st.dueOffsetDays}
                      onChange={(e) =>
                        setCustomTplSteps((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, dueOffsetDays: e.target.value } : row,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="rf-btn rf-btn-small"
                      disabled={customTplSteps.length <= 1}
                      onClick={() =>
                        setCustomTplSteps((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="rf-actions">
                  <button
                    type="button"
                    className="rf-btn"
                    onClick={() =>
                      setCustomTplSteps((prev) => [...prev, { title: '', dueOffsetDays: '-3' }])
                    }
                  >
                    + Add Step
                  </button>
                  <button
                    type="submit"
                    className="rf-btn rf-btn-primary"
                    disabled={Boolean(busyMsg) || !customTplName.trim()}
                  >
                    Create Template
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
      )}

      {activeTemplateEntry && plan && !showNewTemplateForm && (
        <>
          {/* Guided demo banner when example is still on v1 — reflects real live Jira state (fixes H6) */}
          {exampleV1Summary && (
            <div className="rf-banner rf-banner-info">
              <div>
                <strong>Ready for Legal v2:</strong> {exampleV1Summary}
              </div>
              <button
                type="button"
                className="rf-btn rf-btn-primary"
                onClick={() => void handleStageLegalV2()}
                disabled={Boolean(busyMsg)}
              >
                Publish Legal v2 (Approval T-2 → T-5 + Usage-Rights Step)
              </button>
            </div>
          )}

          {/* Summary Strip */}
          <div className="rf-summary-strip">
            <span className="rf-pill">
              Template v{activeTemplateEntry.template.latestVersion} ·{' '}
              {activeTemplateEntry.latestVersion.summaryOfChange}
            </span>
            <span className="rf-pill rf-pill-blue">New tasks: {plan.summary.createNew}</span>
            <span className="rf-pill rf-pill-green">Auto-upgrade: {plan.summary.autoUpgrade}</span>
            <span className="rf-pill rf-pill-red">
              Conflicts: {plan.summary.conflicts} ({plan.summary.unresolvedConflicts} unresolved)
            </span>
            {plan.summary.inProgressReview > 0 && (
              <span className="rf-pill rf-pill-amber">
                In Progress review: {plan.summary.inProgressReview}
              </span>
            )}
            <span className="rf-pill rf-pill-purple">
              Done protected: {plan.summary.doneProtected}
            </span>
            <span className="rf-pill rf-pill-teal">
              Local kept: {plan.summary.localPreserved}
            </span>
            {plan.summary.blocked > 0 && (
              <span className="rf-pill rf-pill-red">Blocked: {plan.summary.blocked}</span>
            )}
          </div>

          <nav className="rf-tabs" aria-label="RollForward sections">
            <button
              type="button"
              className={`rf-tab ${activeTab === 'matrix' ? 'rf-tab-active' : ''}`}
              onClick={() => setActiveTab('matrix')}
            >
              Rollout Matrix
            </button>
            <button
              type="button"
              className={`rf-tab ${activeTab === 'editor' ? 'rf-tab-active' : ''}`}
              onClick={() => setActiveTab('editor')}
            >
              Edit Template (v{activeTemplateEntry.template.latestVersion} → v
              {activeTemplateEntry.template.latestVersion + 1})
            </button>
            <button
              type="button"
              className={`rf-tab ${activeTab === 'whatif' ? 'rf-tab-active' : ''}`}
              onClick={() => setActiveTab('whatif')}
            >
              Preflight What-If Simulator
            </button>
            <button
              type="button"
              className={`rf-tab ${activeTab === 'receipts' ? 'rf-tab-active' : ''}`}
              onClick={() => setActiveTab('receipts')}
            >
              Audit Receipts ({state?.receipts.length ?? 0})
            </button>
          </nav>

          {/* TAB 1: ROLLOUT DIFF MATRIX + 3-WAY INSPECTOR */}
          {activeTab === 'matrix' && (
            <>
              {(state?.launches.length ?? 0) === 0 ? (
                <section className="rf-card">
                  <h3>No active launches yet for {activeTemplateEntry.template.name}</h3>
                  <p className="rf-muted">
                    Spin up one or more live launches in the Editor tab to start managing them with
                    3-way change detection.
                  </p>
                  <button
                    type="button"
                    className="rf-btn rf-btn-primary"
                    onClick={() => setActiveTab('editor')}
                  >
                    Create First Launch
                  </button>
                </section>
              ) : (
                <div className="rf-workspace-grid">
                  <div className="rf-matrix-wrap">
                    <table className="rf-matrix">
                      <thead>
                        <tr>
                          <th className="rf-launch-col">Active Launch</th>
                          {steps.map((s) => (
                            <th key={s.stepId}>
                              <div>{s.title}</div>
                              <div className="rf-muted">
                                {s.retired ? 'RETIRED' : formatOffset(s.dueOffsetDays)}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(state?.launches ?? []).map((launch) => (
                          <tr key={launch.id}>
                            <td className="rf-launch-col">
                              <div className="rf-launch-name">{launch.name}</div>
                              <div className="rf-launch-meta">
                                {launch.projectKey} · Go-live {launch.anchorDate}
                              </div>
                            </td>
                            {steps.map((step) => {
                              const cell = cellsByKey.get(`${launch.id}::${step.stepId}`);
                              if (!cell) return <td key={step.stepId}>—</td>;
                              const meta = DECISION_META[cell.decision];
                              const isSelected = selectedCellId === cell.cellId;
                              return (
                                <td key={step.stepId}>
                                  <button
                                    type="button"
                                    className={`rf-cell-btn ${isSelected ? 'rf-cell-selected' : ''}`}
                                    onClick={() => setSelectedCellId(cell.cellId)}
                                  >
                                    <div className="rf-cell-top">
                                      <span className={`rf-pill ${meta.pillClass}`}>
                                        {meta.label}
                                      </span>
                                      {cell.issueKey && (
                                        <span className="rf-cell-key">{cell.issueKey}</span>
                                      )}
                                    </div>
                                    <div className="rf-cell-desc">
                                      {cell.decision === 'DONE_PROTECTED' ||
                                      cell.decision === 'STRUCTURAL_FREEZE' ||
                                      cell.decision === 'MISSING_OR_INACCESSIBLE'
                                        ? meta.short
                                        : cell.dueDateDiff &&
                                            cell.dueDateDiff.outcome === 'AUTO_UPGRADE'
                                          ? `Due ${cell.dueDateDiff.live ?? 'none'} → ${cell.dueDateDiff.head ?? 'none'}`
                                          : cell.dueDateDiff &&
                                              cell.dueDateDiff.outcome === 'CONFLICT'
                                            ? `Live ${cell.dueDateDiff.live ?? 'none'} vs New ${cell.dueDateDiff.head ?? 'none'}`
                                            : meta.short}
                                    </div>
                                    {cell.resolution && (
                                      <div className="rf-cell-choice">
                                        Decision: {cell.resolution.replace('_', ' ')}
                                      </div>
                                    )}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Adjacent 3-Way Comparison Inspector */}
                  <aside className="rf-inspector">
                    {!selectedCell ? (
                      <p className="rf-muted">
                        Select any cell in the rollout matrix to inspect its 3-way diff.
                      </p>
                    ) : (
                      <>
                        <div className="rf-cell-top">
                          <h3>
                            {selectedCell.launchName} / {selectedCell.stepTitle}
                          </h3>
                          <span className={`rf-pill ${DECISION_META[selectedCell.decision].pillClass}`}>
                            {DECISION_META[selectedCell.decision].label}
                          </span>
                        </div>

                        <div className="rf-muted">
                          {selectedCell.issueKey ? (
                            <button
                              type="button"
                              className="rf-link-btn"
                              onClick={() => void openJiraIssue(selectedCell.issueKey!)}
                            >
                              Open {selectedCell.issueKey} in Jira ↗
                            </button>
                          ) : (
                            'Not created in Jira yet'
                          )}
                          {selectedCell.liveStatusName
                            ? ` · Status: ${selectedCell.liveStatusName}`
                            : ''}
                        </div>

                        <p>{selectedCell.reason}</p>

                        {selectedCell.summaryDiff && (
                          <div className="rf-diff-block">
                            <div className="rf-cell-top">
                              <strong>Title</strong>
                              <span className="rf-pill">
                                {selectedCell.decision === 'DONE_PROTECTED'
                                  ? 'PROTECTED'
                                  : selectedCell.summaryDiff.outcome}
                              </span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Baseline (ack)</span>
                              <span className="rf-diff-val">{selectedCell.summaryDiff.base}</span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Live Jira</span>
                              <span className="rf-diff-val">{selectedCell.summaryDiff.live}</span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Template v{plan.targetVersion}</span>
                              <span className="rf-diff-val">{selectedCell.summaryDiff.head}</span>
                            </div>
                            {selectedCell.summaryDiff.retainedException && (
                              <div className="rf-muted">
                                Remembered Keep-Local exception from v
                                {selectedCell.summaryDiff.retainedException.targetVersion}.
                              </div>
                            )}
                          </div>
                        )}

                        {selectedCell.dueDateDiff && (
                          <div className="rf-diff-block">
                            <div className="rf-cell-top">
                              <strong>Due Date</strong>
                              <span className="rf-pill">
                                {selectedCell.decision === 'DONE_PROTECTED'
                                  ? 'PROTECTED'
                                  : selectedCell.dueDateDiff.outcome}
                              </span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Baseline (ack)</span>
                              <span className="rf-diff-val">
                                {selectedCell.dueDateDiff.base ?? 'None'}
                              </span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Live Jira</span>
                              <span className="rf-diff-val">
                                {selectedCell.dueDateDiff.live ?? 'None'}
                              </span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Template v{plan.targetVersion}</span>
                              <span className="rf-diff-val">
                                {selectedCell.dueDateDiff.head ?? 'None'}
                              </span>
                            </div>
                            {selectedCell.dueDateDiff.retainedException && (
                              <div className="rf-muted">
                                Remembered Keep-Local exception from v
                                {selectedCell.dueDateDiff.retainedException.targetVersion} (rejected{' '}
                                {selectedCell.dueDateDiff.retainedException.rejectedUpstream ??
                                  'none'}
                                , kept{' '}
                                {selectedCell.dueDateDiff.retainedException.keptLocalAtDecision ??
                                  'none'}
                                ).
                              </div>
                            )}
                          </div>
                        )}

                        {selectedCell.decision === 'CREATE_NEW_STEP' && (
                          <div className="rf-diff-block">
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">New Task Title</span>
                              <span className="rf-diff-val">{selectedCell.proposedSummary}</span>
                            </div>
                            <div className="rf-diff-row">
                              <span className="rf-diff-label">Due Date</span>
                              <span className="rf-diff-val">
                                {selectedCell.proposedDueDate ?? 'None'}
                              </span>
                            </div>
                          </div>
                        )}

                        {selectedCell.warnings.length > 0 && (
                          <ul className="rf-warn-list">
                            {selectedCell.warnings.map((w, idx) => (
                              <li key={idx}>{w}</li>
                            ))}
                          </ul>
                        )}

                        {(selectedCell.decision === 'CONFLICT' ||
                          selectedCell.decision === 'IN_PROGRESS_REVIEW') &&
                          plan.status === 'PREVIEW' && (
                            <div className="rf-resolve-bar">
                              <button
                                type="button"
                                className={`rf-btn ${selectedCell.resolution === 'KEEP_LOCAL' ? 'rf-btn-primary' : ''}`}
                                onClick={() => void handleResolve(selectedCell.cellId, 'KEEP_LOCAL')}
                                disabled={Boolean(busyMsg)}
                              >
                                Keep Local (Remember Exception)
                              </button>
                              <button
                                type="button"
                                className={`rf-btn ${selectedCell.resolution === 'APPLY_TEMPLATE' ? 'rf-btn-primary' : ''}`}
                                onClick={() =>
                                  void handleResolve(selectedCell.cellId, 'APPLY_TEMPLATE')
                                }
                                disabled={Boolean(busyMsg)}
                              >
                                Apply Template Value
                              </button>
                              <button
                                type="button"
                                className={`rf-btn ${selectedCell.resolution === 'SKIP' ? 'rf-btn-primary' : ''}`}
                                onClick={() => void handleResolve(selectedCell.cellId, 'SKIP')}
                                disabled={Boolean(busyMsg)}
                              >
                                Skip
                              </button>
                            </div>
                          )}
                      </>
                    )}
                  </aside>
                </div>
              )}

              {/* Sticky Apply Footer */}
              {(state?.launches.length ?? 0) > 0 && (
                <div className="rf-sticky-footer">
                  <div>
                    <strong>{plannedOpCount} approved operation(s)</strong> ready to apply for v
                    {plan.targetVersion}.
                    {plan.summary.unresolvedConflicts > 0 && (
                      <span className="rf-muted">
                        {' '}
                        Resolve or skip {plan.summary.unresolvedConflicts} conflict / In Progress
                        item(s) before applying.
                      </span>
                    )}
                  </div>
                  <div className="rf-actions">
                    <button
                      type="button"
                      className="rf-btn"
                      onClick={() => void handleRefreshPreview()}
                      disabled={Boolean(busyMsg)}
                    >
                      Re-scan Jira
                    </button>
                    <button
                      type="button"
                      className="rf-btn rf-btn-primary"
                      onClick={() => void handleApplyRollout()}
                      disabled={
                        Boolean(busyMsg) ||
                        plan.status === 'COMPLETED' ||
                        plan.summary.unresolvedConflicts > 0 ||
                        plannedOpCount === 0
                      }
                    >
                      Apply Guarded Rollout ({plannedOpCount})
                    </button>
                  </div>
                </div>
              )}

              {/* Live Operation Ledger */}
              {plan.operations.length > 0 && (
                <section className="rf-card">
                  <h3>Planned Operations (v{plan.targetVersion})</h3>
                  <ul className="rf-op-list">
                    {plan.operations.map((op) => (
                      <li key={op.operationId} className="rf-op-item">
                        <div>
                          <strong>
                            {op.launchName} · {op.stepTitle}
                          </strong>{' '}
                          {op.issueKey && (
                            <button
                              type="button"
                              className="rf-link-btn"
                              onClick={() => void openJiraIssue(op.issueKey!)}
                            >
                              ({op.issueKey} ↗)
                            </button>
                          )}
                          <div className="rf-muted">{op.message}</div>
                        </div>
                        <span
                          className={`rf-pill ${
                            op.state === 'VERIFIED' || op.state === 'ACKNOWLEDGED_LOCAL'
                              ? 'rf-pill-green'
                              : op.state === 'STALE' ||
                                  op.state === 'BLOCKED' ||
                                  op.state === 'UNKNOWN_OUTCOME' ||
                                  op.state === 'RETRY_WAIT'
                                ? 'rf-pill-red'
                                : 'rf-pill-blue'
                          }`}
                        >
                          {op.state}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {/* TAB 2: EDIT & PUBLISH NEW TEMPLATE VERSION + ADD LAUNCH */}
          {activeTab === 'editor' && (
            <div className="rf-workspace-grid">
              <section className="rf-card">
                <h3>
                  Publish Version v{activeTemplateEntry.template.latestVersion + 1} of{' '}
                  {activeTemplateEntry.template.name}
                </h3>
                <p className="rf-muted">
                  Existing steps retain their immutable Step IDs so RollForward can compute true
                  3-way diffs across v1 → v2 → v3 without re-nagging remembered Keep-Local
                  exceptions.
                </p>
                <form className="rf-form-grid" onSubmit={(e) => void handlePublishVersion(e)}>
                  <div>
                    <label className="rf-field-label" htmlFor="change-summary-input">
                      Summary of change
                    </label>
                    <input
                      id="change-summary-input"
                      className="rf-input"
                      placeholder="e.g. Move Creative approval to T-5 and require usage-rights evidence"
                      value={changeSummary}
                      onChange={(e) => setChangeSummary(e.target.value)}
                    />
                  </div>

                  {editSteps.map((s, idx) => (
                    <div key={s.stepId ?? `new-${idx}`} className="rf-step-row">
                      <input
                        aria-label={`Step ${idx + 1} title`}
                        className="rf-input"
                        placeholder="Step title"
                        value={s.title}
                        onChange={(e) =>
                          setEditSteps((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, title: e.target.value } : row,
                            ),
                          )
                        }
                      />
                      <input
                        aria-label={`Step ${idx + 1} due date offset`}
                        className="rf-input"
                        type="number"
                        placeholder="Offset (e.g. -5)"
                        value={s.dueOffsetDays}
                        onChange={(e) =>
                          setEditSteps((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, dueOffsetDays: e.target.value } : row,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="rf-btn rf-btn-small"
                        onClick={() =>
                          setEditSteps((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, retired: !row.retired } : row,
                            ),
                          )
                        }
                      >
                        {s.retired ? 'Unretire' : 'Retire'}
                      </button>
                    </div>
                  ))}

                  <div className="rf-actions">
                    <button
                      type="button"
                      className="rf-btn"
                      onClick={() =>
                        setEditSteps((prev) => [
                          ...prev,
                          { title: '', dueOffsetDays: '-3', retired: false },
                        ])
                      }
                    >
                      + Add New Step
                    </button>
                    <button
                      type="submit"
                      className="rf-btn rf-btn-primary"
                      disabled={Boolean(busyMsg)}
                    >
                      Publish v{activeTemplateEntry.template.latestVersion + 1} &amp; Preview Diff
                    </button>
                  </div>
                </form>
              </section>

              <section className="rf-card">
                <div className="rf-cell-top">
                  <h3>Spin Up Another Live Launch</h3>
                  <button
                    type="button"
                    className="rf-btn rf-btn-small"
                    onClick={() => void refreshDestinations()}
                    disabled={destinationsLoading || Boolean(busyMsg)}
                  >
                    {destinationsLoading ? 'Scanning...' : 'Refresh Projects'}
                  </button>
                </div>
                <p className="rf-muted">
                  Creates real bound Jira tasks from v{activeTemplateEntry.template.latestVersion}{' '}
                  in any compatible Jira project.
                </p>
                <form className="rf-form-grid" onSubmit={(e) => void handleAddLaunch(e)}>
                  <div>
                    <label className="rf-field-label" htmlFor="new-launch-name">
                      Launch name
                    </label>
                    <input
                      id="new-launch-name"
                      className="rf-input"
                      required
                      placeholder="e.g. Delta"
                      value={newLaunchName}
                      onChange={(e) => setNewLaunchName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="rf-field-label" htmlFor="new-launch-anchor">
                      Go-live anchor date (YYYY-MM-DD)
                    </label>
                    <input
                      id="new-launch-anchor"
                      className="rf-input"
                      type="date"
                      required
                      value={newLaunchAnchor}
                      onChange={(e) => setNewLaunchAnchor(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="rf-field-label" htmlFor="new-launch-project">
                      Target Jira project
                    </label>
                    <select
                      id="new-launch-project"
                      className="rf-select"
                      value={newLaunchProjectId}
                      onChange={(e) => setNewLaunchProjectId(e.target.value)}
                    >
                      {destinations.map((d) => (
                        <option key={d.projectId} value={d.projectId}>
                          {d.projectKey} — {d.projectName} ({d.issueTypeName}
                          {d.supportsDueDate ? ', Due Dates OK' : ', Summary-only'})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="rf-btn rf-btn-primary"
                    disabled={
                      Boolean(busyMsg) ||
                      !newLaunchName.trim() ||
                      !newLaunchAnchor.trim() ||
                      destinations.length === 0
                    }
                  >
                    Create Launch in Jira
                  </button>
                </form>
              </section>
            </div>
          )}

          {/* TAB 3: COUNTERFACTUAL WHAT-IF SIMULATOR (SAME ENGINE AS ROVO AGENT & MCP) */}
          {activeTab === 'whatif' && (
            <section className="rf-card">
              <h3>Preflight What-If Simulator (Shared with RollForward Rovo Advisor &amp; MCP)</h3>
              <p className="rf-muted">
                Compare two candidate deadline changes against live Jira commitments BEFORE editing
                the template.
              </p>
              <form className="rf-actions" onSubmit={(e) => void handleRunSimulation(e)}>
                <label className="rf-muted" htmlFor="sim-step-select">
                  Step
                </label>
                <select
                  id="sim-step-select"
                  className="rf-select"
                  value={simStepId}
                  onChange={(e) => setSimStepId(e.target.value)}
                >
                  {steps
                    .filter((s) => !s.retired)
                    .map((s) => (
                      <option key={s.stepId} value={s.stepId}>
                        {s.title} (currently {formatOffset(s.dueOffsetDays)})
                      </option>
                    ))}
                </select>
                <label className="rf-muted" htmlFor="sim-option-a">
                  Option A
                </label>
                <input
                  id="sim-option-a"
                  className="rf-input"
                  type="number"
                  value={simPrimaryOffset}
                  onChange={(e) => setSimPrimaryOffset(e.target.value)}
                  placeholder="-5"
                />
                <label className="rf-muted" htmlFor="sim-option-b">
                  Option B
                </label>
                <input
                  id="sim-option-b"
                  className="rf-input"
                  type="number"
                  value={simAltOffset}
                  onChange={(e) => setSimAltOffset(e.target.value)}
                  placeholder="-3"
                />
                <button
                  className="rf-btn rf-btn-primary"
                  type="submit"
                  disabled={Boolean(busyMsg) || !simStepId}
                >
                  Run Counterfactual Comparison
                </button>
              </form>

              {simResult?.recommendation && (
                <div className="rf-banner rf-banner-info" style={{ marginTop: 12 }}>
                  <div>
                    <strong>Recommendation:</strong> {simResult.recommendation}
                  </div>
                </div>
              )}

              {simResult?.primary && (
                <div className="rf-sim-grid">
                  {[simResult.primary, simResult.alternative]
                    .filter((item): item is NonNullable<typeof item> => Boolean(item))
                    .map((sim, idx) => (
                      <div key={idx} className="rf-diff-block">
                        <h4>{sim.proposalDescription}</h4>
                        <div className="rf-summary-strip">
                          <span className="rf-pill rf-pill-green">
                            Safe: {sim.summary.safeAutoUpgrades}
                          </span>
                          <span className="rf-pill rf-pill-red">
                            Conflicts: {sim.summary.conflicts}
                          </span>
                          {sim.summary.inProgressReview > 0 && (
                            <span className="rf-pill rf-pill-amber">
                              In Progress: {sim.summary.inProgressReview}
                            </span>
                          )}
                          <span className="rf-pill rf-pill-purple">
                            Done protected: {sim.summary.doneProtected}
                          </span>
                          {sim.summary.blockedOrMissing > 0 && (
                            <span className="rf-pill rf-pill-red">
                              Blocked: {sim.summary.blockedOrMissing}
                            </span>
                          )}
                        </div>
                        <ul className="rf-op-list">
                          {sim.impacts.map((imp, i) => (
                            <li key={i} className="rf-op-item">
                              <div>
                                <strong>{imp.launchName}</strong>{' '}
                                {imp.issueKey ? (
                                  <button
                                    type="button"
                                    className="rf-link-btn"
                                    onClick={() => void openJiraIssue(imp.issueKey!)}
                                  >
                                    ({imp.issueKey} ↗)
                                  </button>
                                ) : (
                                  '(new)'
                                )}
                                <div className="rf-muted">{imp.reason}</div>
                              </div>
                              <span className={`rf-pill ${DECISION_META[imp.decision].pillClass}`}>
                                {DECISION_META[imp.decision].label}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </div>
              )}
            </section>
          )}

          {/* TAB 4: AUDIT RECEIPTS */}
          {activeTab === 'receipts' && (
            <section className="rf-card">
              <h3>Verified Rollout Audit Receipts</h3>
              {(state?.receipts.length ?? 0) === 0 ? (
                <p className="rf-muted">No rollouts have been applied for this template yet.</p>
              ) : (
                state!.receipts.map((rcpt) => (
                  <div key={rcpt.receiptId} className="rf-diff-block">
                    <div className="rf-cell-top">
                      <strong>
                        {rcpt.templateName} → v{rcpt.targetVersion} ({rcpt.receiptId.slice(0, 13)})
                      </strong>
                      <span className="rf-muted">{rcpt.appliedAt}</span>
                    </div>
                    <div className="rf-summary-strip">
                      <span className="rf-pill rf-pill-green">
                        Verified: {rcpt.counts.verified}
                      </span>
                      <span className="rf-pill rf-pill-teal">
                        Keep-Local recorded: {rcpt.counts.acknowledgedLocal}
                      </span>
                      {rcpt.counts.stale > 0 && (
                        <span className="rf-pill rf-pill-red">
                          Stale refused: {rcpt.counts.stale}
                        </span>
                      )}
                      {rcpt.counts.blocked > 0 && (
                        <span className="rf-pill rf-pill-red">Blocked: {rcpt.counts.blocked}</span>
                      )}
                      {rcpt.counts.unknownOutcome > 0 && (
                        <span className="rf-pill rf-pill-amber">
                          Needs check: {rcpt.counts.unknownOutcome}
                        </span>
                      )}
                    </div>
                    <ul className="rf-op-list">
                      {rcpt.operations.map((op) => (
                        <li key={op.operationId} className="rf-op-item">
                          <div>
                            <strong>
                              {op.launchName} · {op.stepTitle}
                            </strong>{' '}
                            {op.issueKey && (
                              <button
                                type="button"
                                className="rf-link-btn"
                                onClick={() => void openJiraIssue(op.issueKey!)}
                              >
                                ({op.issueKey} ↗)
                              </button>
                            )}
                            <div className="rf-muted">{op.message}</div>
                          </div>
                          <span className="rf-pill">{op.state}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
