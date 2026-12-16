import { evaluateCell, simulateHypotheticalChange } from '../domain/mergeEngine';
import type { CounterfactualResult, HypotheticalStepChange } from '../domain/types';
import { bulkFetchLiveIssues, getCurrentCaller } from '../jira/jiraAdapter';
import {
  getBindingsForMatrix,
  getTemplateVersion,
  listLaunches,
  listTemplates,
} from '../storage/store';

export interface ManagedProcessSummary {
  templateId: string;
  name: string;
  description: string;
  latestVersion: number;
  activeLaunchCount: number;
  launches: Array<{
    launchId: string;
    name: string;
    projectKey: string;
    anchorDate: string;
    supportsDueDate: boolean;
  }>;
  steps: Array<{
    stepId: string;
    title: string;
    dueOffsetDays: number | null;
    retired: boolean;
  }>;
}

export async function listManagedProcessesForCaller(): Promise<{
  ok: true;
  caller: string;
  processes: ManagedProcessSummary[];
}> {
  const caller = await getCurrentCaller();
  const templates = await listTemplates();
  const owned = templates.filter((t) => t.ownerAccountId === caller.accountId);

  const processes: ManagedProcessSummary[] = [];
  for (const tpl of owned) {
    const version = await getTemplateVersion(tpl.id, tpl.latestVersion);
    const launches = await listLaunches(tpl.id);
    if (!version) continue;
    processes.push({
      templateId: tpl.id,
      name: tpl.name,
      description: tpl.description,
      latestVersion: tpl.latestVersion,
      activeLaunchCount: launches.length,
      launches: launches.map((l) => ({
        launchId: l.id,
        name: l.name,
        projectKey: l.projectKey,
        anchorDate: l.anchorDate,
        supportsDueDate: l.supportsDueDate,
      })),
      steps: version.steps.map((s) => ({
        stepId: s.stepId,
        title: s.title,
        dueOffsetDays: s.dueOffsetDays,
        retired: Boolean(s.retired),
      })),
    });
  }

  return { ok: true, caller: caller.displayName, processes };
}

async function resolveTemplateByIdOrName(
  templateIdOrName: string | undefined,
  callerAccountId: string,
) {
  const templates = (await listTemplates()).filter((t) => t.ownerAccountId === callerAccountId);
  if (templates.length === 0) {
    throw new Error(
      'No RollForward managed processes exist for your account yet. Open RollForward in Jira Apps and seed or create a process first.',
    );
  }
  if (!templateIdOrName || !templateIdOrName.trim()) {
    return templates[0];
  }
  const needle = templateIdOrName.trim().toLowerCase();
  const match =
    templates.find((t) => t.id.toLowerCase() === needle) ??
    templates.find((t) => t.name.toLowerCase().includes(needle));
  if (!match) {
    throw new Error(
      `No managed process matching "${templateIdOrName}". Available: ${templates.map((t) => `${t.name} (${t.id})`).join(', ')}.`,
    );
  }
  return match;
}

function summarizeFriction(sim: CounterfactualResult): string {
  const parts: string[] = [];
  if (sim.summary.conflicts > 0) parts.push(`${sim.summary.conflicts} conflict(s)`);
  if (sim.summary.inProgressReview > 0) {
    parts.push(`${sim.summary.inProgressReview} In Progress review(s)`);
  }
  if (sim.summary.blockedOrMissing > 0) {
    parts.push(`${sim.summary.blockedOrMissing} blocked/missing issue(s)`);
  }
  if (sim.summary.doneProtected > 0) {
    parts.push(`${sim.summary.doneProtected} Done task(s) protected`);
  }
  return parts.join(', ');
}

export async function runCounterfactualSimulation(params: {
  templateIdOrName?: string;
  stepIdOrTitle?: string;
  proposedDueOffsetDays?: number | null;
  proposedTitle?: string;
  isNewStep?: boolean;
  alternativeDueOffsetDays?: number | null;
}): Promise<{
  ok: true;
  primary: CounterfactualResult;
  alternative?: CounterfactualResult;
  recommendation: string;
}> {
  const caller = await getCurrentCaller();
  const template = await resolveTemplateByIdOrName(params.templateIdOrName, caller.accountId);
  const currentVersion = await getTemplateVersion(template.id, template.latestVersion);
  if (!currentVersion) {
    throw new Error(`Template version v${template.latestVersion} not found.`);
  }

  const launches = await listLaunches(template.id);
  const stepIds = currentVersion.steps.map((s) => s.stepId);
  const bindings = await getBindingsForMatrix(launches, stepIds);
  const issueIds = Array.from(bindings.values()).map((b) => b.issueId);
  const liveByIssueId = await bulkFetchLiveIssues(issueIds, caller.siteBaseUrl);

  let matchedStepId: string | undefined;
  if (!params.isNewStep) {
    if (!params.stepIdOrTitle?.trim()) {
      throw new Error(
        `Specify an existing step name/ID to simulate, or set isNewStep=true. Available steps: ${currentVersion.steps.map((s) => `${s.title} (${s.stepId})`).join(', ')}.`,
      );
    }
    const q = params.stepIdOrTitle.trim().toLowerCase();
    const matched =
      currentVersion.steps.find((s) => s.stepId.toLowerCase() === q) ??
      currentVersion.steps.find((s) => s.title.toLowerCase().includes(q));
    if (!matched) {
      // Fix M2: never silently reinterpret a misspelled existing step as a brand-new step
      throw new Error(
        `No existing step matching "${params.stepIdOrTitle}" in ${template.name} v${currentVersion.version}. Available steps: ${currentVersion.steps.map((s) => `${s.title} (${s.stepId})`).join(', ')}. Pass isNewStep=true to simulate adding a new step.`,
      );
    }
    matchedStepId = matched.stepId;
  }

  const primaryChange: HypotheticalStepChange = {
    stepId: params.isNewStep ? undefined : matchedStepId,
    title: params.proposedTitle ?? (params.isNewStep ? params.stepIdOrTitle : undefined),
    dueOffsetDays: params.proposedDueOffsetDays,
    isNewStep: Boolean(params.isNewStep),
  };

  const primary = simulateHypotheticalChange({
    template,
    currentVersion,
    launches,
    bindingsByLaunchStep: bindings,
    liveByIssueId,
    change: primaryChange,
  });

  let alternative: CounterfactualResult | undefined;
  if (
    params.alternativeDueOffsetDays !== undefined &&
    matchedStepId &&
    !primaryChange.isNewStep
  ) {
    alternative = simulateHypotheticalChange({
      template,
      currentVersion,
      launches,
      bindingsByLaunchStep: bindings,
      liveByIssueId,
      change: {
        stepId: matchedStepId,
        title: params.proposedTitle,
        dueOffsetDays: params.alternativeDueOffsetDays,
      },
    });
  }

  let recommendation: string;
  if (alternative) {
    const primaryScore =
      primary.summary.conflicts * 10 +
      primary.summary.inProgressReview * 3 +
      primary.summary.blockedOrMissing * 5;
    const altScore =
      alternative.summary.conflicts * 10 +
      alternative.summary.inProgressReview * 3 +
      alternative.summary.blockedOrMissing * 5;

    if (altScore < primaryScore) {
      recommendation = `Alternative (${alternative.proposalDescription}) causes less rollout disruption (${summarizeFriction(alternative) || '0 issues'}) vs primary (${summarizeFriction(primary) || '0 issues'}). Review in RollForward before publishing.`;
    } else if (primaryScore < altScore) {
      recommendation = `Primary proposal (${primary.proposalDescription}) causes less rollout disruption (${summarizeFriction(primary) || '0 issues'}) vs alternative (${summarizeFriction(alternative) || '0 issues'}).`;
    } else {
      recommendation = `Both proposals carry similar rollout impact (${summarizeFriction(primary) || '0 issues'}).`;
    }
  } else {
    const friction = summarizeFriction(primary);
    if (friction) {
      const doneNote =
        primary.summary.doneProtected > 0
          ? ' (if this is a new obligation, add a separate step instead of editing completed work)'
          : '';
      recommendation = `Proposal affects ${launches.length} launch(es): ${friction}${doneNote}.`;
    } else {
      recommendation = `Proposal can roll out cleanly across ${launches.length} launch(es) with 0 conflicts or blockers (${primary.summary.safeAutoUpgrades} safe upgrade(s), ${primary.summary.newTasksToCreate} new task(s)).`;
    }
  }

  return { ok: true, primary, alternative, recommendation };
}

export async function explainRolloutDecisionForCaller(params: {
  templateIdOrName?: string;
  launchNameOrId: string;
  stepIdOrTitle: string;
}): Promise<{
  ok: true;
  templateName: string;
  latestVersion: number;
  launchName: string;
  stepTitle: string;
  decision: string;
  issueKey: string | null;
  liveStatus: string | null;
  summary: {
    base: string | null;
    live: string | null;
    proposed: string;
    retainedException?: unknown;
  };
  dueDate: {
    base: string | null;
    live: string | null;
    proposed: string | null;
    retainedException?: unknown;
  };
  reason: string;
  warnings: string[];
}> {
  const caller = await getCurrentCaller();
  const template = await resolveTemplateByIdOrName(params.templateIdOrName, caller.accountId);
  const version = await getTemplateVersion(template.id, template.latestVersion);
  if (!version) throw new Error(`Template version v${template.latestVersion} not found.`);

  const launches = await listLaunches(template.id);
  const lq = params.launchNameOrId.trim().toLowerCase();
  const launch =
    launches.find((l) => l.id.toLowerCase() === lq) ??
    launches.find((l) => l.name.toLowerCase().includes(lq));
  if (!launch) {
    throw new Error(
      `No launch matching "${params.launchNameOrId}". Available: ${launches.map((l) => l.name).join(', ')}.`,
    );
  }

  const sq = params.stepIdOrTitle.trim().toLowerCase();
  const step =
    version.steps.find((s) => s.stepId.toLowerCase() === sq) ??
    version.steps.find((s) => s.title.toLowerCase().includes(sq));
  if (!step) {
    throw new Error(
      `No step matching "${params.stepIdOrTitle}". Available: ${version.steps.map((s) => s.title).join(', ')}.`,
    );
  }

  const bindings = await getBindingsForMatrix([launch], [step.stepId]);
  const binding = bindings.get(`${launch.id}::${step.stepId}`) ?? null;
  const liveMap = binding
    ? await bulkFetchLiveIssues([binding.issueId], caller.siteBaseUrl)
    : new Map();
  const live = binding ? (liveMap.get(binding.issueId) ?? null) : null;

  const cell = evaluateCell({ launch, step, binding, live });

  return {
    ok: true,
    templateName: template.name,
    latestVersion: version.version,
    launchName: launch.name,
    stepTitle: step.title,
    decision: cell.decision,
    issueKey: cell.issueKey,
    liveStatus: cell.liveStatusName,
    summary: {
      base: cell.summaryDiff?.base ?? null,
      live: cell.summaryDiff?.live ?? null,
      proposed: cell.proposedSummary,
      retainedException: cell.summaryDiff?.retainedException,
    },
    dueDate: {
      base: cell.dueDateDiff?.base ?? null,
      live: cell.dueDateDiff?.live ?? null,
      proposed: cell.proposedDueDate,
      retainedException: cell.dueDateDiff?.retainedException,
    },
    reason: cell.reason,
    warnings: cell.warnings,
  };
}
