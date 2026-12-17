import Resolver from '@forge/resolver';
import type { AuditReceipt, ConflictResolutionChoice, Launch } from '../domain/types';
import {
  type CompatibleProjectDestination,
  discoverCompatibleProjectById,
  discoverCompatibleProjects,
  getCurrentCaller,
} from '../jira/jiraAdapter';
import { runCounterfactualSimulation } from '../services/impactService';
import {
  cleanupExampleWorkspaces,
  createManagedLaunch,
  publishExampleLegalV2,
  seedAgencyExampleWorkspace,
} from '../services/launchService';
import {
  applyNextBatch,
  buildRolloutPreview,
  setCellResolution,
} from '../services/rolloutService';
import {
  createTemplate,
  getAllTemplatesWithLatest,
  publishTemplateVersion,
} from '../services/templateService';
import { getLatestPlanForTemplate, listLaunches, listReceipts } from '../storage/store';

const resolver = new Resolver();

resolver.define('getWorkspaceState', async ({ payload }) => {
  const caller = await getCurrentCaller();
  const allTemplates = await getAllTemplatesWithLatest();
  const ownedTemplates = allTemplates.filter((t) => t.template.ownerAccountId === caller.accountId);

  const includeDestinations = payload?.includeDestinations === true || ownedTemplates.length === 0;
  const destinations: CompatibleProjectDestination[] = includeDestinations
    ? await discoverCompatibleProjects()
    : [];

  const requestedId = typeof payload?.templateId === 'string' ? payload.templateId : undefined;
  const selected =
    (requestedId ? ownedTemplates.find((t) => t.template.id === requestedId) : undefined) ??
    ownedTemplates[0] ??
    null;

  let launches: Launch[] = [];
  let plan = null;
  let receipts: AuditReceipt[] = [];

  if (selected) {
    launches = await listLaunches(selected.template.id);
    receipts = await listReceipts(selected.template.id, 8);
    const latestPlan = await getLatestPlanForTemplate(selected.template.id);
    // Fix H8: when latest plan is already terminal (COMPLETED / COMPLETED_WITH_ISSUES),
    // compute a fresh live PREVIEW matrix so the UI immediately reflects post-Apply Jira state.
    const needsFreshPreview =
      !latestPlan ||
      latestPlan.targetVersion !== selected.template.latestVersion ||
      latestPlan.status === 'COMPLETED' ||
      latestPlan.status === 'COMPLETED_WITH_ISSUES';

    plan = needsFreshPreview
      ? await buildRolloutPreview(selected.template.id, selected.template.latestVersion)
      : latestPlan;
  }

  return {
    caller,
    destinations,
    destinationsLoaded: includeDestinations,
    templates: ownedTemplates,
    selectedTemplateId: selected?.template.id ?? null,
    launches,
    plan,
    receipts,
  };
});

resolver.define('discoverDestinations', async () => {
  const destinations = await discoverCompatibleProjects();
  return { destinations };
});

resolver.define('seedExampleWorkspace', async ({ payload }) => {
  const projectId =
    typeof payload?.projectId === 'string' && payload.projectId.trim()
      ? payload.projectId.trim()
      : undefined;
  const seeded = await seedAgencyExampleWorkspace(projectId);
  const plan = await buildRolloutPreview(seeded.template.id, seeded.version.version);
  return { seeded, plan };
});

resolver.define('stageExampleLegalV2', async ({ payload }) => {
  if (typeof payload?.templateId !== 'string') {
    throw new Error('templateId is required.');
  }
  const published = await publishExampleLegalV2(payload.templateId);
  const plan = await buildRolloutPreview(published.template.id, published.version.version);
  return { published, plan };
});

resolver.define('cleanupExampleWorkspaces', async ({ payload }) => {
  const maxIssuesPerBatch =
    typeof payload?.maxIssuesPerBatch === 'number' ? payload.maxIssuesPerBatch : 6;
  return cleanupExampleWorkspaces(maxIssuesPerBatch);
});

resolver.define('createTemplate', async ({ payload }) => {
  const caller = await getCurrentCaller();
  const created = await createTemplate({
    name: String(payload?.name ?? ''),
    description: String(payload?.description ?? ''),
    ownerAccountId: caller.accountId,
    steps: Array.isArray(payload?.steps) ? payload.steps : [],
  });
  const plan = await buildRolloutPreview(created.template.id, created.version.version);
  return { ...created, plan };
});

resolver.define('publishTemplateVersion', async ({ payload }) => {
  const caller = await getCurrentCaller();
  const published = await publishTemplateVersion({
    templateId: String(payload?.templateId ?? ''),
    actorAccountId: caller.accountId,
    summaryOfChange: String(payload?.summaryOfChange ?? ''),
    steps: Array.isArray(payload?.steps) ? payload.steps : [],
  });
  const plan = await buildRolloutPreview(published.template.id, published.version.version);
  return { published, plan };
});

resolver.define('createLaunch', async ({ payload }) => {
  const caller = await getCurrentCaller();
  const requestedProjectId =
    typeof payload?.projectId === 'string' && payload.projectId.trim()
      ? payload.projectId.trim()
      : undefined;

  // Fix H5 + fast single-project inspection: never silently fall back when user explicitly chose a project
  let destination: CompatibleProjectDestination;
  if (requestedProjectId) {
    const matched = await discoverCompatibleProjectById(requestedProjectId);
    if (!matched) {
      throw new Error(
        `Selected Jira project "${requestedProjectId}" is not compatible or accessible. Refresh projects and choose a valid destination.`,
      );
    }
    destination = matched;
  } else {
    const destinations = await discoverCompatibleProjects();
    if (destinations.length === 0) {
      throw new Error('No compatible Jira project found for launch creation.');
    }
    destination = destinations[0];
  }

  const res = await createManagedLaunch({
    templateId: String(payload?.templateId ?? ''),
    name: String(payload?.name ?? ''),
    anchorDate: String(payload?.anchorDate ?? ''),
    timezone: typeof payload?.timezone === 'string' ? payload.timezone : 'UTC',
    destination,
    actorAccountId: caller.accountId,
  });
  const plan = await buildRolloutPreview(res.launch.templateId);
  return { ...res, plan };
});

resolver.define('refreshPreview', async ({ payload }) => {
  const templateId = String(payload?.templateId ?? '');
  const targetVersion =
    typeof payload?.targetVersion === 'number' ? payload.targetVersion : undefined;
  const plan = await buildRolloutPreview(templateId, targetVersion);
  return { plan };
});

resolver.define('resolveConflict', async ({ payload }) => {
  const planId = String(payload?.planId ?? '');
  const cellId = String(payload?.cellId ?? '');
  const choice = String(payload?.choice ?? '') as ConflictResolutionChoice;
  if (!['KEEP_LOCAL', 'APPLY_TEMPLATE', 'SKIP'].includes(choice)) {
    throw new Error(`Invalid conflict resolution choice: "${choice}"`);
  }
  const plan = await setCellResolution(planId, cellId, choice);
  return { plan };
});

resolver.define('applyNextBatch', async ({ payload }) => {
  const planId = String(payload?.planId ?? '');
  const maxOps = typeof payload?.maxOps === 'number' ? payload.maxOps : 4;
  return applyNextBatch(planId, maxOps);
});

resolver.define('simulateCounterfactual', async ({ payload }) => {
  return runCounterfactualSimulation({
    templateIdOrName: typeof payload?.templateId === 'string' ? payload.templateId : undefined,
    stepIdOrTitle: typeof payload?.stepId === 'string' ? payload.stepId : undefined,
    proposedDueOffsetDays:
      payload?.proposedDueOffsetDays === null
        ? null
        : typeof payload?.proposedDueOffsetDays === 'number'
          ? payload.proposedDueOffsetDays
          : undefined,
    alternativeDueOffsetDays:
      payload?.alternativeDueOffsetDays === null
        ? null
        : typeof payload?.alternativeDueOffsetDays === 'number'
          ? payload.alternativeDueOffsetDays
          : undefined,
    proposedTitle: typeof payload?.proposedTitle === 'string' ? payload.proposedTitle : undefined,
    isNewStep: payload?.isNewStep === true,
  });
});

export const handler = resolver.getDefinitions();
