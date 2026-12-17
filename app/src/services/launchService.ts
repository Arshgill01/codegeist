import crypto from 'node:crypto';
import { computeDueDate, parseDateOnly, todayInTimezone } from '../domain/dates';
import { renderStepSummary } from '../domain/mergeEngine';
import type { Launch, StepBinding, Template, TemplateVersion } from '../domain/types';
import {
  type CompatibleProjectDestination,
  createBoundIssue,
  deleteExampleIssueIfSafe,
  discoverCompatibleProjectById,
  discoverCompatibleProjects,
  getCurrentCaller,
  patchJiraIssue,
  transitionIssueToDoneIfPossible,
} from '../jira/jiraAdapter';
import {
  deleteBindingRecord,
  deleteCreationReservation,
  deleteLaunchRecord,
  deleteTemplateRecord,
  getBindingsForMatrix,
  getTemplate,
  getTemplateVersion,
  listLaunches,
  listTemplateVersions,
  listTemplates,
  reserveCreationSlot,
  saveBinding,
  saveLaunch,
  updateCreationReservation,
} from '../storage/store';
import { createTemplate, publishTemplateVersion } from './templateService';

export interface CreateLaunchInput {
  templateId: string;
  name: string;
  anchorDate: string;
  timezone?: string;
  destination: CompatibleProjectDestination;
  actorAccountId: string;
  isExample?: boolean;
}

export async function createManagedLaunch(input: CreateLaunchInput): Promise<{
  launch: Launch;
  bindings: StepBinding[];
  warnings: string[];
}> {
  const trimmedName = (input.name ?? '').trim();
  if (!trimmedName) {
    throw new Error('Launch name is required.');
  }

  const trimmedAnchor = (input.anchorDate ?? '').trim();
  // Validate YYYY-MM-DD strictly BEFORE touching KVS or Jira (fixes H4)
  parseDateOnly(trimmedAnchor);

  const template = await getTemplate(input.templateId);
  if (!template) {
    throw new Error(`Template "${input.templateId}" not found.`);
  }
  if (template.ownerAccountId !== input.actorAccountId) {
    throw new Error('Only the template owner can create launches for this template.');
  }

  const version = await getTemplateVersion(template.id, template.latestVersion);
  if (!version) {
    throw new Error(`Template version v${template.latestVersion} not found.`);
  }

  const activeSteps = version.steps.filter((s) => !s.retired);
  // Pre-compute rendered payloads for every active step before persisting anything
  const preparedSteps = activeSteps.map((step) => ({
    step,
    summary: renderStepSummary(trimmedName, step.title, input.isExample),
    dueDate: input.destination.supportsDueDate
      ? computeDueDate(trimmedAnchor, step.dueOffsetDays)
      : null,
  }));

  const now = new Date().toISOString();
  const launchId = `lnch-${crypto.randomUUID()}`;
  const launch: Launch = {
    id: launchId,
    templateId: template.id,
    name: trimmedName,
    projectId: input.destination.projectId,
    projectKey: input.destination.projectKey,
    issueTypeId: input.destination.issueTypeId,
    issueTypeName: input.destination.issueTypeName,
    supportsDueDate: input.destination.supportsDueDate,
    anchorDate: trimmedAnchor,
    timezone: input.timezone ?? 'UTC',
    ownerAccountId: input.actorAccountId,
    createdFromVersion: version.version,
    isExample: input.isExample,
    createdAt: now,
  };

  const bindings: StepBinding[] = [];
  const warnings: string[] = [...input.destination.warnings];

  await saveLaunch(launch);

  const createOneStep = async ({
    step,
    summary,
    dueDate,
  }: (typeof preparedSteps)[number]): Promise<StepBinding> => {
    const creationId = crypto.randomUUID();
    const slot = await reserveCreationSlot({
      launchId: launch.id,
      stepId: step.stepId,
      creationId,
      state: 'RESERVED',
      updatedAt: now,
    });

    if (!slot.acquired) {
      throw new Error(
        `Creation slot for ${launch.name} / "${step.title}" is already reserved (${slot.existing?.state ?? 'unknown'}).`,
      );
    }

    const created = await createBoundIssue({
      projectId: launch.projectId,
      issueTypeId: launch.issueTypeId,
      summary,
      dueDate,
      launchId: launch.id,
      stepId: step.stepId,
      creationId,
    });

    if (!created.ok || !created.issueId || !created.issueKey) {
      if (created.status === 0 || created.status >= 500) {
        await updateCreationReservation({
          launchId: launch.id,
          stepId: step.stepId,
          creationId,
          state: 'AMBIGUOUS',
          updatedAt: new Date().toISOString(),
        });
      } else {
        // Definitive Jira 4xx/429 rejection -> release reservation so slot isn't permanently stranded (fixes C3)
        await deleteCreationReservation(launch.id, step.stepId);
      }
      throw new Error(
        `Failed to create Jira task "${summary}" in ${launch.projectKey}: ${created.error ?? `HTTP ${created.status}`}`,
      );
    }

    const createdAt = new Date().toISOString();
    await updateCreationReservation({
      launchId: launch.id,
      stepId: step.stepId,
      creationId,
      state: 'CREATED',
      issueId: created.issueId,
      issueKey: created.issueKey,
      updatedAt: createdAt,
    });

    const binding: StepBinding = {
      launchId: launch.id,
      stepId: step.stepId,
      issueId: created.issueId,
      issueKey: created.issueKey,
      expectedProjectId: launch.projectId,
      expectedParentId: null,
      revision: 1,
      lastAcknowledgedVersion: version.version,
      summaryBaseline: {
        acknowledgedUpstream: summary,
        lastUpdatedAt: createdAt,
      },
      dueDateBaseline: {
        acknowledgedUpstream: dueDate,
        lastUpdatedAt: createdAt,
      },
      dueOffsetRuleAtAck: step.dueOffsetDays,
      createdVersion: version.version,
    };
    await saveBinding(binding);
    return binding;
  };

  // Create steps in bounded waves of 3 (fast within Forge 25s limit while gentle on Jira rate limits)
  for (let i = 0; i < preparedSteps.length; i += 3) {
    const wave = preparedSteps.slice(i, i + 3);
    const waveBindings = await Promise.all(wave.map((item) => createOneStep(item)));
    bindings.push(...waveBindings);
  }

  return { launch, bindings, warnings };
}

export interface SeedVerification {
  supportsDueDate: boolean;
  atlasTitleCustomized: boolean;
  beaconConflictReady: boolean;
  beaconConflictField: 'dueDate' | 'summary' | 'none';
  cedarDoneTransitioned: boolean;
  cedarStatusName?: string;
}

export interface SeedExampleResult {
  template: Template;
  version: TemplateVersion;
  launches: Launch[];
  destination: CompatibleProjectDestination;
  verification: SeedVerification;
  notes: string[];
}

/**
 * One-click agency campaign workspace seeder:
 * - Creates "Client Campaign Launch" v1 (3 steps: Creative assets T-7, Creative approval T-2, Launch sign-off T-1)
 * - Spins up 3 real managed launches in ONE compatible Jira project in parallel (stays well under 25s resolver limit):
 *   - Atlas: locally customizes Creative approval title (preserves title when v2 changes date)
 *   - Beacon: locally negotiates Creative approval due date to T-3 (triggers 3-way conflict when v2 moves to T-5!)
 *   - Cedar: transitions Creative approval to Done (protected in v2 while new usage-rights step still creates!)
 */
export async function seedAgencyExampleWorkspace(projectId?: string): Promise<SeedExampleResult> {
  const caller = await getCurrentCaller();

  let destination: CompatibleProjectDestination;
  if (projectId && projectId.trim()) {
    // Fast single-project compatibility check (~0.7s instead of scanning 10 projects)
    const matched = await discoverCompatibleProjectById(projectId.trim());
    if (!matched) {
      throw new Error(
        `Selected Jira project "${projectId}" is not compatible or accessible. Refresh projects and select a valid destination.`,
      );
    }
    destination = matched;
  } else {
    const destinations = await discoverCompatibleProjects();
    if (destinations.length === 0) {
      throw new Error(
        'No compatible Jira project found (need a non-JSM project where you have Browse, Create, and Edit permissions with a standard work item type).',
      );
    }
    // discoverCompatibleProjects already prioritizes due-date-capable projects first
    destination = destinations[0];
  }

  const today = todayInTimezone('UTC');
  const anchorDate = computeDueDate(today, 30)!;

  const { template, version } = await createTemplate({
    name: 'Client Campaign Launch',
    description:
      'Agency client campaign delivery process (example workspace with Atlas, Beacon, and Cedar launches).',
    ownerAccountId: caller.accountId,
    isExample: true,
    steps: [
      {
        stepId: 'step-assets',
        title: 'Collect creative assets',
        dueOffsetDays: -7,
        required: true,
      },
      {
        stepId: 'step-approval',
        title: 'Creative approval',
        dueOffsetDays: -2,
        required: true,
      },
      {
        stepId: 'step-signoff',
        title: 'Final launch sign-off',
        dueOffsetDays: -1,
        required: true,
      },
    ],
  });

  const notes: string[] = [
    `Seeded into ${destination.projectKey} (${destination.issueTypeName}), anchor date ${anchorDate}.`,
    ...destination.warnings,
  ];

  // Create Atlas, Beacon, Cedar sequentially (each launch creates its 3 steps in parallel -> 3 waves total, zero index RMW race)
  const atlasRes = await createManagedLaunch({
    templateId: template.id,
    name: 'Atlas',
    anchorDate,
    timezone: 'UTC',
    destination,
    actorAccountId: caller.accountId,
    isExample: true,
  });
  const beaconRes = await createManagedLaunch({
    templateId: template.id,
    name: 'Beacon',
    anchorDate,
    timezone: 'UTC',
    destination,
    actorAccountId: caller.accountId,
    isExample: true,
  });
  const cedarRes = await createManagedLaunch({
    templateId: template.id,
    name: 'Cedar',
    anchorDate,
    timezone: 'UTC',
    destination,
    actorAccountId: caller.accountId,
    isExample: true,
  });

  const verification: SeedVerification = {
    supportsDueDate: destination.supportsDueDate,
    atlasTitleCustomized: false,
    beaconConflictReady: false,
    beaconConflictField: 'none',
    cedarDoneTransitioned: false,
  };

  const atlasApproval = atlasRes.bindings.find((b) => b.stepId === 'step-approval');
  const beaconApproval = beaconRes.bindings.find((b) => b.stepId === 'step-approval');
  const cedarApproval = cedarRes.bindings.find((b) => b.stepId === 'step-approval');

  // Apply the 3 local divergence edits concurrently
  const [atlasEdit, beaconEdit, cedarTrans] = await Promise.all([
    atlasApproval
      ? patchJiraIssue(atlasApproval.issueId, {
          summary: '[RollForward Example] Atlas - Creative approval (London legal signoff)',
        })
      : Promise.resolve(null),
    beaconApproval
      ? destination.supportsDueDate
        ? patchJiraIssue(beaconApproval.issueId, {
            duedate: computeDueDate(anchorDate, -3),
          })
        : patchJiraIssue(beaconApproval.issueId, {
            summary: '[RollForward Example] Beacon - Client-negotiated approval gate',
          })
      : Promise.resolve(null),
    cedarApproval
      ? transitionIssueToDoneIfPossible(cedarApproval.issueId)
      : Promise.resolve(null),
  ]);

  if (atlasApproval && atlasEdit) {
    if (atlasEdit.ok) {
      verification.atlasTitleCustomized = true;
      notes.push(`Atlas (${atlasApproval.issueKey}): customized title locally to test field-level preservation.`);
    } else {
      notes.push(`Atlas local title edit skipped: ${atlasEdit.error}`);
    }
  }

  if (beaconApproval && beaconEdit) {
    if (destination.supportsDueDate) {
      const negotiatedDate = computeDueDate(anchorDate, -3);
      if (beaconEdit.ok) {
        verification.beaconConflictReady = true;
        verification.beaconConflictField = 'dueDate';
        notes.push(
          `Beacon (${beaconApproval.issueKey}): negotiated deadline set locally to ${negotiatedDate} (T-3) to trigger a 3-way conflict against v2.`,
        );
      } else {
        notes.push(`Beacon local deadline edit skipped: ${beaconEdit.error}`);
      }
    } else if (beaconEdit.ok) {
      verification.beaconConflictReady = true;
      verification.beaconConflictField = 'summary';
      notes.push(
        `Beacon (${beaconApproval.issueKey}): customized title locally (due dates unavailable in ${destination.projectKey}).`,
      );
    } else {
      notes.push(`Beacon local edit skipped: ${beaconEdit.error}`);
    }
  }

  if (cedarApproval && cedarTrans) {
    if (cedarTrans.transitioned) {
      verification.cedarDoneTransitioned = true;
      verification.cedarStatusName = cedarTrans.statusName;
      notes.push(
        `Cedar (${cedarApproval.issueKey}): transitioned to "${cedarTrans.statusName}" (Done) to demonstrate completed-work protection.`,
      );
    } else if (cedarTrans.note) {
      notes.push(`Cedar (${cedarApproval.issueKey}): ${cedarTrans.note}`);
    }
  }

  return {
    template,
    version,
    launches: [atlasRes.launch, beaconRes.launch, cedarRes.launch],
    destination,
    verification,
    notes,
  };
}

/**
 * Convenience action for guided testing/demo: publishes the Legal v2 update on an example template
 * (moves Creative approval from T-2 -> T-5 and adds "Collect written usage-rights evidence" at T-3).
 * On summary-only projects where due dates aren't exposed, updates step title so conflict behavior still demonstrates cleanly.
 */
export async function publishExampleLegalV2(templateId: string): Promise<{
  template: Template;
  version: TemplateVersion;
}> {
  const caller = await getCurrentCaller();
  const tpl = await getTemplate(templateId);
  if (!tpl) throw new Error(`Template "${templateId}" not found.`);
  if (tpl.ownerAccountId !== caller.accountId) {
    throw new Error('Only the template owner can publish Legal v2.');
  }
  const current = await getTemplateVersion(tpl.id, tpl.latestVersion);
  if (!current) throw new Error('Current template version not found.');

  const launches = await listLaunches(tpl.id);
  const anySupportsDueDate = launches.length === 0 || launches.some((l) => l.supportsDueDate);

  const nextSteps = current.steps.map((s) =>
    s.stepId === 'step-approval'
      ? {
          ...s,
          ...(anySupportsDueDate ? {} : { title: 'Creative approval (Legal policy v2)' }),
          dueOffsetDays: -5,
        }
      : s,
  );

  const hasRights = nextSteps.some((s) => s.stepId === 'step-rights');
  if (!hasRights) {
    nextSteps.push({
      stepId: 'step-rights',
      title: 'Collect written usage-rights evidence',
      dueOffsetDays: -3,
      required: true,
    });
  }

  return publishTemplateVersion({
    templateId: tpl.id,
    actorAccountId: caller.accountId,
    summaryOfChange: anySupportsDueDate
      ? 'Legal policy update: move Creative approval T-2 → T-5 and require written usage-rights evidence (T-3).'
      : 'Legal policy update: revise Creative approval (summary-only project) and require written usage-rights evidence.',
    steps: nextSteps,
  });
}

/**
 * Bounded, resumable cleanup strictly restricted to `isExample: true` templates/launches.
 * - Processes up to `maxIssuesPerBatch` (default 6) bindings per call in parallel waves of 3
 *   so cleanup finishes well within Forge's 25-second UI resolver timeout even for large workspaces.
 * - Refuses to delete Jira issues that acquired subtasks or links.
 * - Retains binding + launch + template records whenever an issue is kept, fails to delete, or non-example launches exist (fixes H11).
 */
export async function cleanupExampleWorkspaces(maxIssuesPerBatch = 6): Promise<{
  deletedTemplates: number;
  deletedIssues: number;
  remainingIssues: number;
  done: boolean;
  keptWarnings: string[];
}> {
  const caller = await getCurrentCaller();
  const templates = await listTemplates();
  const exampleTemplates = templates.filter(
    (t) => t.isExample && t.ownerAccountId === caller.accountId,
  );

  const budget = Math.max(1, Math.min(maxIssuesPerBatch, 9));
  let processedBindings = 0;
  let remainingIssues = 0;
  let deletedTemplates = 0;
  let deletedIssues = 0;
  const keptWarnings: string[] = [];

  for (const tpl of exampleTemplates) {
    const versions = await listTemplateVersions(tpl);
    const allStepIds = Array.from(
      new Set(versions.flatMap((v) => v.steps.map((s) => s.stepId))),
    );
    const launches = await listLaunches(tpl.id);
    const bindings = await getBindingsForMatrix(launches, allStepIds);

    let templateHasRetainedLaunches = false;

    for (const launch of launches) {
      if (!launch.isExample) {
        templateHasRetainedLaunches = true;
        keptWarnings.push(
          `Kept template "${tpl.name}" because non-example launch "${launch.name}" is attached to it.`,
        );
        continue;
      }

      const activeEntries: Array<{ stepId: string; binding: StepBinding }> = [];
      const emptyStepIds: string[] = [];
      for (const stepId of allStepIds) {
        const b = bindings.get(`${launch.id}::${stepId}`);
        if (b) activeEntries.push({ stepId, binding: b });
        else emptyStepIds.push(stepId);
      }

      const remainingBudget = budget - processedBindings;
      const toProcessNow = remainingBudget > 0 ? activeEntries.slice(0, remainingBudget) : [];
      const deferredCount = activeEntries.length - toProcessNow.length;
      remainingIssues += deferredCount;

      let launchHasRetainedBindings = deferredCount > 0;

      // Process this launch's batch slice in parallel waves of 3 (~1.5s per wave)
      for (let i = 0; i < toProcessNow.length; i += 3) {
        const wave = toProcessNow.slice(i, i + 3);
        const results = await Promise.all(
          wave.map(async ({ stepId, binding }) => {
            const del = await deleteExampleIssueIfSafe(binding.issueId, caller.siteBaseUrl);
            if (del.deleted) {
              await deleteBindingRecord(launch.id, stepId);
            }
            return { binding, del };
          }),
        );
        processedBindings += wave.length;

        for (const { binding, del } of results) {
          if (del.deleted) {
            deletedIssues += 1;
          } else {
            launchHasRetainedBindings = true;
            keptWarnings.push(
              del.skippedReason ?? del.error ?? `Kept ${binding.issueKey}; deletion did not complete.`,
            );
          }
        }
      }

      if (launchHasRetainedBindings) {
        templateHasRetainedLaunches = true;
      } else {
        await Promise.all(emptyStepIds.map((stepId) => deleteBindingRecord(launch.id, stepId)));
        await deleteLaunchRecord(launch);
      }
    }

    if (!templateHasRetainedLaunches) {
      await deleteTemplateRecord(tpl.id);
      deletedTemplates += 1;
    }
  }

  return {
    deletedTemplates,
    deletedIssues,
    remainingIssues,
    done: remainingIssues === 0,
    keptWarnings,
  };
}
