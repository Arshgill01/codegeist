import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { handleListManagedProcesses } from '../actions/rovoActions';
import type { LiveIssueSnapshot } from '../domain/types';
import {
  type CompatibleProjectDestination,
  type JiraClient,
  type JiraCreateResult,
  type JiraWriteResult,
  type LiveIssueFetchResult,
  __setJiraClientForTesting,
  isForgeAuthChallenge,
} from '../jira/jiraAdapter';
import {
  type StoreClient,
  __setStoreClientForTesting,
  getBinding,
  getCreationReservation,
  getTemplate,
  listLaunches,
  saveBinding,
  updateCreationReservation,
} from '../storage/store';
import { runCounterfactualSimulation } from './impactService';
import {
  cleanupExampleWorkspaces,
  createManagedLaunch,
  seedAgencyExampleWorkspace,
} from './launchService';
import { applyNextBatch, buildRolloutPreview, setCellResolution } from './rolloutService';
import { createTemplate, publishTemplateVersion } from './templateService';

function createInMemoryStore(): StoreClient & { raw: Map<string, unknown> } {
  const raw = new Map<string, unknown>();
  return {
    raw,
    async get<T>(key: string): Promise<T | undefined> {
      const v = raw.get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    async set<T>(
      key: string,
      value: T,
      options?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
    ): Promise<void> {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && raw.has(key)) {
        throw new Error(`KEY_ALREADY_EXISTS: ${key}`);
      }
      raw.set(key, structuredClone(value));
    },
    async delete(key: string): Promise<void> {
      raw.delete(key);
    },
    async listByPrefix<T>(prefix: string): Promise<Array<{ key: string; value: T }>> {
      const rows: Array<{ key: string; value: T }> = [];
      for (const [k, v] of raw.entries()) {
        if (k.startsWith(prefix)) {
          rows.push({ key: k, value: structuredClone(v) as T });
        }
      }
      return rows;
    },
  };
}

class FakeJiraHarness {
  public issues = new Map<string, LiveIssueSnapshot>();
  public nextIssueNum = 100;
  public patchCalls: Array<{ issueId: string; fields: { summary?: string; duedate?: string | null } }> = [];
  public createCalls: Array<{ summary: string; dueDate: string | null }> = [];
  public destinations: CompatibleProjectDestination[] = [
    {
      projectId: '10000',
      projectKey: 'MKT',
      projectName: 'Marketing',
      projectTypeKey: 'business',
      issueTypeId: '10001',
      issueTypeName: 'Task',
      supportsDueDate: true,
      canTransition: true,
      warnings: [],
    },
  ];
  public caller = {
    accountId: 'owner-1',
    displayName: 'Test Owner',
    siteBaseUrl: 'https://demo.atlassian.net',
  };

  public patchOverride?: (
    issueId: string,
    fields: { summary?: string; duedate?: string | null },
  ) => Promise<JiraWriteResult>;
  public createOverride?: (params: {
    summary: string;
    dueDate: string | null;
  }) => Promise<JiraCreateResult>;
  public getDetailedOverride?: (issueId: string) => Promise<LiveIssueFetchResult>;
  public deleteOverride?: (
    issueId: string,
  ) => Promise<{ deleted: boolean; kept?: boolean; error?: string; skippedReason?: string }>;
  public getCallerOverride?: () => Promise<typeof this.caller>;

  public client(): JiraClient {
    return {
      getCurrentCaller: async () => {
        if (this.getCallerOverride) return this.getCallerOverride();
        return this.caller;
      },
      discoverCompatibleProjects: async () => this.destinations,
      discoverCompatibleProjectById: async (projectId: string) =>
        this.destinations.find((d) => d.projectId === projectId) ?? null,
      createBoundIssue: async (params) => {
        this.createCalls.push({ summary: params.summary, dueDate: params.dueDate });
        if (this.createOverride) {
          return this.createOverride({ summary: params.summary, dueDate: params.dueDate });
        }
        this.nextIssueNum += 1;
        const issueId = String(this.nextIssueNum);
        const issueKey = `MKT-${this.nextIssueNum}`;
        this.issues.set(issueId, {
          issueId,
          issueKey,
          projectId: params.projectId,
          parentId: null,
          summary: params.summary,
          dueDate: params.dueDate,
          statusName: 'To Do',
          statusCategory: 'new',
          updated: new Date().toISOString(),
          hasSubtasks: false,
          linkCount: 0,
          webUrl: `${this.caller.siteBaseUrl}/browse/${issueKey}`,
        });
        return { ok: true, status: 201, issueId, issueKey };
      },
      bulkFetchLiveIssues: async (issueIds) => {
        const out = new Map<string, LiveIssueSnapshot>();
        for (const id of issueIds) {
          const found = this.issues.get(id);
          if (found) out.set(id, structuredClone(found));
        }
        return out;
      },
      getLiveIssueDetailed: async (issueId) => {
        if (this.getDetailedOverride) return this.getDetailedOverride(issueId);
        const found = this.issues.get(issueId);
        if (!found) return { status: 'NOT_FOUND', httpStatus: 404, snapshot: null };
        return { status: 'OK', httpStatus: 200, snapshot: structuredClone(found) };
      },
      patchJiraIssue: async (issueId, fields) => {
        this.patchCalls.push({ issueId, fields: structuredClone(fields) });
        if (this.patchOverride) return this.patchOverride(issueId, fields);
        const found = this.issues.get(issueId);
        if (!found) return { ok: false, status: 404, error: 'Not found' };
        if (fields.summary !== undefined) found.summary = fields.summary;
        if (fields.duedate !== undefined) found.dueDate = fields.duedate;
        found.updated = new Date(Date.now() + 1000).toISOString();
        return { ok: true, status: 204 };
      },
      transitionIssueToDoneIfPossible: async (issueId) => {
        const found = this.issues.get(issueId);
        if (!found) return { transitioned: false, note: 'Missing' };
        found.statusName = 'Done';
        found.statusCategory = 'done';
        return { transitioned: true, statusName: 'Done' };
      },
      deleteExampleIssueIfSafe: async (issueId) => {
        if (this.deleteOverride) return this.deleteOverride(issueId);
        const found = this.issues.get(issueId);
        if (!found) return { deleted: true };
        if (found.hasSubtasks || found.linkCount > 0) {
          return { deleted: false, kept: true, skippedReason: `Kept ${found.issueKey}` };
        }
        this.issues.delete(issueId);
        return { deleted: true };
      },
    };
  }
}

describe('RollForward hardened service-level regression tests (Astra 6.3 review)', () => {
  let store: ReturnType<typeof createInMemoryStore>;
  let jira: FakeJiraHarness;

  beforeEach(() => {
    store = createInMemoryStore();
    jira = new FakeJiraHarness();
    __setStoreClientForTesting(store);
    __setJiraClientForTesting(jira.client());
  });

  afterEach(() => {
    __setStoreClientForTesting(null);
    __setJiraClientForTesting(null);
  });

  async function setupSingleLaunchTemplate() {
    const { template } = await createTemplate({
      name: 'Campaign Launch',
      description: 'Test template',
      ownerAccountId: 'owner-1',
      steps: [
        { stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -2, required: true },
      ],
    });
    const { launch, bindings } = await createManagedLaunch({
      templateId: template.id,
      name: 'Atlas',
      anchorDate: '2027-01-20',
      destination: jira.destinations[0],
      actorAccountId: 'owner-1',
    });
    return { template, launch, binding: bindings[0] };
  }

  it('C1: HTTP 409 and 429 never fall through to VERIFIED or advance baseline', async () => {
    const { template, launch, binding } = await setupSingleLaunchTemplate();
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });

    // 409 case
    const plan409 = await buildRolloutPreview(template.id);
    jira.patchOverride = async () => ({ ok: false, status: 409, error: 'Concurrent edit' });
    const res409 = await applyNextBatch(plan409.planId);
    assert.equal(res409.plan.operations[0].state, 'STALE');
    assert.equal(res409.receipt?.counts.stale, 1);
    assert.equal(res409.receipt?.counts.verified, 0);
    const bAfter409 = await getBinding(launch.id, 'step-approval');
    assert.equal(bAfter409?.dueDateBaseline.acknowledgedUpstream, '2027-01-18');
    assert.equal(bAfter409?.revision, binding.revision);

    // 429 case
    const plan429 = await buildRolloutPreview(template.id);
    jira.patchOverride = async () => ({ ok: false, status: 429, retryAfterSeconds: 7 });
    const res429 = await applyNextBatch(plan429.planId);
    assert.equal(res429.plan.operations[0].state, 'RETRY_WAIT');
    assert.equal(res429.receipt?.counts.blocked, 1);
    const bAfter429 = await getBinding(launch.id, 'step-approval');
    assert.equal(bAfter429?.dueDateBaseline.acknowledgedUpstream, '2027-01-18');
  });

  it('C1: 204 PUT whose post-write GET still returns old value marks UNKNOWN_OUTCOME and preserves baseline', async () => {
    const { template, launch } = await setupSingleLaunchTemplate();
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });

    const plan = await buildRolloutPreview(template.id);
    // Simulate Jira returning 204 OK without actually mutating duedate (e.g. screen silently ignored field)
    jira.patchOverride = async () => ({ ok: true, status: 204 });
    const res = await applyNextBatch(plan.planId);
    assert.equal(res.plan.operations[0].state, 'UNKNOWN_OUTCOME');
    assert.equal(res.receipt?.counts.unknownOutcome, 1);
    assert.equal(res.plan.status, 'COMPLETED_WITH_ISSUES');

    const b = await getBinding(launch.id, 'step-approval');
    assert.equal(b?.dueDateBaseline.acknowledgedUpstream, '2027-01-18');
  });

  it('C2: Exclusive plan lock blocks concurrent duplicate PUTs and terminal plans never re-run or mint duplicate receipts', async () => {
    const { template } = await setupSingleLaunchTemplate();
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });

    const plan = await buildRolloutPreview(template.id);

    let releaseFirstPatch!: () => void;
    let patchStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      patchStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseFirstPatch = resolve;
    });

    jira.patchOverride = async (issueId, fields) => {
      patchStarted();
      await gate;
      const issue = jira.issues.get(issueId)!;
      if (fields.duedate !== undefined) issue.dueDate = fields.duedate;
      return { ok: true, status: 204 };
    };

    const firstCall = applyNextBatch(plan.planId);
    await startedPromise;

    await assert.rejects(() => applyNextBatch(plan.planId), /already being applied/i);

    releaseFirstPatch();
    const firstRes = await firstCall;
    assert.equal(jira.patchCalls.length, 1);
    assert.equal(firstRes.done, true);
    assert.ok(firstRes.receipt);

    // Re-calling on terminal plan must be a zero-write idempotent no-op returning the SAME receipt
    const replay = await applyNextBatch(plan.planId);
    assert.equal(replay.processedInBatch, 0);
    assert.equal(replay.receipt?.receiptId, firstRes.receipt?.receiptId);
    assert.equal(jira.patchCalls.length, 1);
  });

  it('C3: Failed 400 create frees creation slot; interrupted CREATED slot repairs missing binding without duplicate POST', async () => {
    const { template, launch } = await setupSingleLaunchTemplate();
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'Add usage rights step',
      steps: [
        { stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -2 },
        { stepId: 'step-rights', title: 'Usage rights', dueOffsetDays: -3 },
      ],
    });

    // Part A: 400 rejection deletes reservation so cell is not permanently stranded
    const planFail = await buildRolloutPreview(template.id);
    jira.createOverride = async () => ({ ok: false, status: 400, error: 'Missing required field' });
    const failRes = await applyNextBatch(planFail.planId);
    assert.equal(failRes.plan.operations[0].state, 'BLOCKED');
    const stranded = await getCreationReservation(launch.id, 'step-rights');
    assert.equal(stranded, null);

    // Part B: Pre-seed an interrupted CREATED reservation whose Jira issue already exists
    jira.createOverride = undefined;
    jira.createCalls = [];
    jira.issues.set('777', {
      issueId: '777',
      issueKey: 'MKT-777',
      projectId: '10000',
      parentId: null,
      summary: '[Atlas] - Usage rights',
      dueDate: '2027-01-17',
      statusName: 'To Do',
      statusCategory: 'new',
      updated: '2026-12-16T00:00:00Z',
      hasSubtasks: false,
      linkCount: 0,
    });
    await updateCreationReservation({
      launchId: launch.id,
      stepId: 'step-rights',
      creationId: 'prev-op',
      state: 'CREATED',
      issueId: '777',
      issueKey: 'MKT-777',
      updatedAt: '2026-12-16T00:00:00Z',
    });

    const planRepair = await buildRolloutPreview(template.id);
    const repairRes = await applyNextBatch(planRepair.planId);
    assert.equal(jira.createCalls.length, 0); // ZERO duplicate POSTs!
    assert.equal(repairRes.plan.operations[0].state, 'VERIFIED');
    assert.equal(repairRes.plan.operations[0].issueKey, 'MKT-777');
    const repairedBinding = await getBinding(launch.id, 'step-rights');
    assert.equal(repairedBinding?.issueId, '777');
    assert.equal(repairedBinding?.revision, 1);
  });

  it('H1: Mixed-field Keep Local patches non-conflicting title while preserving local dueDate exception', async () => {
    const { template, launch, binding } = await setupSingleLaunchTemplate();
    // Locally negotiate dueDate to T-3 (Jan 17), leave summary untouched
    jira.issues.get(binding.issueId)!.dueDate = '2027-01-17';

    // v2 changes BOTH title and dueDate
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'Rename approval & move to T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative & Legal approval', dueOffsetDays: -5 }],
    });

    let plan = await buildRolloutPreview(template.id);
    assert.equal(plan.cells[0].decision, 'CONFLICT');
    plan = await setCellResolution(plan.planId, plan.cells[0].cellId, 'KEEP_LOCAL');
    assert.equal(plan.operations[0].kind, 'PATCH_AND_KEEP_LOCAL');

    const applied = await applyNextBatch(plan.planId);
    assert.equal(applied.plan.operations[0].state, 'VERIFIED');
    assert.equal(jira.patchCalls.length, 1);
    // Only summary was patched; dueDate untouched in Jira!
    assert.deepEqual(jira.patchCalls[0].fields, { summary: '[Atlas] - Creative & Legal approval' });
    assert.equal(jira.issues.get(binding.issueId)!.dueDate, '2027-01-17');

    // Stored baselines: summary updated, dueDate retains Keep-Local exception at rejected Jan 15
    const nextBinding = await getBinding(launch.id, 'step-approval');
    assert.equal(nextBinding?.summaryBaseline.acknowledgedUpstream, '[Atlas] - Creative & Legal approval');
    assert.equal(nextBinding?.dueDateBaseline.acknowledgedUpstream, '2027-01-15');
    assert.equal(nextBinding?.dueDateBaseline.retainedException?.keptLocalAtDecision, '2027-01-17');
  });

  it('H2: Converged live field advances baseline with zero Jira writes so v3 does not falsely conflict', async () => {
    const { template, launch, binding } = await setupSingleLaunchTemplate();
    // User manually moved Jira dueDate to Jan 15 (T-5), matching what v2 is about to publish!
    jira.issues.get(binding.issueId)!.dueDate = '2027-01-15';

    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });

    const planV2 = await buildRolloutPreview(template.id);
    assert.equal(planV2.cells[0].decision, 'CONVERGED');
    assert.equal(planV2.cells[0].needsConvergedAdvancement, true);
    assert.equal(planV2.operations[0].kind, 'ADVANCE_CONVERGED');

    const resV2 = await applyNextBatch(planV2.planId);
    assert.equal(resV2.plan.operations[0].state, 'VERIFIED');
    assert.equal(jira.patchCalls.length, 0); // ZERO Jira writes!
    const bAfterV2 = await getBinding(launch.id, 'step-approval');
    assert.equal(bAfterV2?.dueDateBaseline.acknowledgedUpstream, '2027-01-15');

    // Now v3 moves T-5 -> T-6 (Jan 14): since baseline advanced to Jan 15, this MUST be safe AUTO_UPGRADE, NOT false CONFLICT!
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v3 T-6',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -6 }],
    });
    const planV3 = await buildRolloutPreview(template.id);
    assert.equal(planV3.cells[0].decision, 'AUTO_UPGRADE');
  });

  it('H3: Older v2 plan cannot regress newer v3 baseline', async () => {
    const { template, binding } = await setupSingleLaunchTemplate();
    jira.issues.get(binding.issueId)!.dueDate = '2027-01-17';

    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });
    let planV2 = await buildRolloutPreview(template.id, 2);
    planV2 = await setCellResolution(planV2.planId, planV2.cells[0].cellId, 'KEEP_LOCAL');

    // Publish v3 before planV2 is applied
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v3 T-6',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -6 }],
    });

    await assert.rejects(() => applyNextBatch(planV2.planId), /now at v3/i);
  });

  it('H4 & H5: Rejects blank anchorDate before persisting launch and rejects missing explicit projectId', async () => {
    const { template } = await createTemplate({
      name: 'Validation Template',
      description: '',
      ownerAccountId: 'owner-1',
      steps: [{ stepId: 's1', title: 'Step 1', dueOffsetDays: -2 }],
    });

    await assert.rejects(
      () =>
        createManagedLaunch({
          templateId: template.id,
          name: 'Broken Launch',
          anchorDate: '',
          destination: jira.destinations[0],
          actorAccountId: 'owner-1',
        }),
      /Invalid YYYY-MM-DD/i,
    );
    assert.equal((await listLaunches(template.id)).length, 0);
    assert.equal(jira.createCalls.length, 0);

    await assert.rejects(
      () => seedAgencyExampleWorkspace('non-existent-project-id'),
      /not compatible or accessible/i,
    );
  });

  it('H9: Blocks apply while unresolved conflicts exist and records MISSING cells in AuditReceipt', async () => {
    const { template, binding } = await setupSingleLaunchTemplate();
    jira.issues.get(binding.issueId)!.dueDate = '2027-01-17';

    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2 T-5',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5 }],
    });

    const unresolvedPlan = await buildRolloutPreview(template.id);
    await assert.rejects(() => applyNextBatch(unresolvedPlan.planId), /Resolve or skip/i);

    // Delete issue from Jira -> MISSING_OR_INACCESSIBLE must produce BLOCKED_CELL in receipt
    jira.issues.delete(binding.issueId);
    const missingPlan = await buildRolloutPreview(template.id);
    assert.equal(missingPlan.cells[0].decision, 'MISSING_OR_INACCESSIBLE');
    assert.equal(missingPlan.operations[0].kind, 'BLOCKED_CELL');
    const res = await applyNextBatch(missingPlan.planId);
    assert.equal(res.plan.status, 'COMPLETED_WITH_ISSUES');
    assert.equal(res.receipt?.counts.blocked, 1);
  });

  it('H10: Concurrent publishTemplateVersion collides cleanly via FAIL_IF_EXISTS', async () => {
    const { template } = await createTemplate({
      name: 'Race Template',
      description: '',
      ownerAccountId: 'owner-1',
      steps: [{ stepId: 's1', title: 'Step 1', dueOffsetDays: -2 }],
    });

    const p1 = publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2-a',
      steps: [{ stepId: 's1', title: 'Step 1A', dueOffsetDays: -3 }],
    });
    const p2 = publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'v2-b',
      steps: [{ stepId: 's1', title: 'Step 1B', dueOffsetDays: -4 }],
    });

    const settled = await Promise.allSettled([p1, p2]);
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    const rejected = settled.filter((s) => s.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
  });

  it('H11 & live QA timeout fix: Batched cleanup drains in bounded batches, retains bindings on 429, and preserves template with non-example launch', async () => {
    const seeded = await seedAgencyExampleWorkspace();
    // Attach a non-example launch to the example template
    await createManagedLaunch({
      templateId: seeded.template.id,
      name: 'Real Client Delta',
      anchorDate: '2027-02-15',
      destination: jira.destinations[0],
      actorAccountId: 'owner-1',
      isExample: false,
    });

    // Fail deletion of one example issue with simulated 429
    const firstIssueId = Array.from(jira.issues.keys())[0];
    jira.deleteOverride = async (issueId) => {
      if (issueId === firstIssueId) {
        return { deleted: false, error: 'HTTP 429 rate limited' };
      }
      jira.issues.delete(issueId);
      return { deleted: true };
    };

    const batch1 = await cleanupExampleWorkspaces(5);
    assert.equal(batch1.done, false);
    assert.equal(batch1.remainingIssues, 4);
    const batch2 = await cleanupExampleWorkspaces(5);
    assert.equal(batch2.done, true);
    assert.equal(batch2.deletedTemplates, 0); // Retained because of Real Client Delta + failed 429 issue!
    const allWarnings = [...batch1.keptWarnings, ...batch2.keptWarnings];
    assert.ok(allWarnings.some((w) => w.includes('Real Client Delta')));
    assert.ok(allWarnings.some((w) => w.includes('429')));
    assert.ok(await getTemplate(seeded.template.id));
  });

  it('Live QA: Batched cleanup deletes 9 example tasks across bounded batches and removes template on final batch', async () => {
    const seeded = await seedAgencyExampleWorkspace();
    assert.equal(jira.issues.size, 9);

    const b1 = await cleanupExampleWorkspaces(4);
    assert.equal(b1.deletedIssues, 4);
    assert.equal(b1.remainingIssues, 5);
    assert.equal(b1.done, false);
    assert.equal(b1.deletedTemplates, 0);

    const b2 = await cleanupExampleWorkspaces(4);
    assert.equal(b2.deletedIssues, 4);
    assert.equal(b2.remainingIssues, 1);
    assert.equal(b2.done, false);
    assert.equal(b2.deletedTemplates, 0);

    const b3 = await cleanupExampleWorkspaces(4);
    assert.equal(b3.deletedIssues, 1);
    assert.equal(b3.remainingIssues, 0);
    assert.equal(b3.done, true);
    assert.equal(b3.deletedTemplates, 1);
    assert.equal(jira.issues.size, 0);
    assert.equal(await getTemplate(seeded.template.id), null);
  });

  it('M1, M2, M3, M5: Auth error detection, unmatched step error, reactivating retired step, and null dueDate afterSnapshot', async () => {
    // M1: SDK's actual error name NEEDS_AUTHENTICATION_ERR must be recognized and rethrown
    const sdkErr = Object.assign(new Error('Auth needed'), { name: 'NEEDS_AUTHENTICATION_ERR' });
    assert.equal(isForgeAuthChallenge(sdkErr), true);
    jira.getCallerOverride = async () => {
      throw sdkErr;
    };
    await assert.rejects(() => handleListManagedProcesses(), /Auth needed/);
    jira.getCallerOverride = undefined;

    // Setup for M2, M3, M5
    const { template, launch, binding } = await setupSingleLaunchTemplate();

    // M2: Typo in stepIdOrTitle must throw instead of faking isNewStep
    await assert.rejects(
      () =>
        runCounterfactualSimulation({
          templateIdOrName: template.id,
          stepIdOrTitle: 'Nonexistent Step Typo',
          proposedDueOffsetDays: -5,
        }),
      /No existing step matching/i,
    );

    // M3 + M5: Mark binding retired, then publish v2 that reactivates it AND clears dueDate to null
    await saveBinding({ ...binding, retiredFromManagement: true });
    await publishTemplateVersion({
      templateId: template.id,
      actorAccountId: 'owner-1',
      summaryOfChange: 'Reactivate and clear due date',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: null }],
    });

    const plan = await buildRolloutPreview(template.id);
    const applied = await applyNextBatch(plan.planId);
    assert.equal(applied.plan.operations[0].state, 'VERIFIED');
    // M5: afterSnapshot.dueDate MUST be null (not coalesced back to old 2027-01-18!)
    assert.equal(applied.plan.operations[0].afterSnapshot?.dueDate, null);
    // M3: retiredFromManagement cleared!
    const refreshed = await getBinding(launch.id, 'step-approval');
    assert.equal(refreshed?.retiredFromManagement, false);
  });
});
