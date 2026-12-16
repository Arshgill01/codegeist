import kvs, { WhereConditions } from '@forge/kvs';
import type {
  AuditReceipt,
  CreationReservation,
  Launch,
  RolloutPlan,
  StepBinding,
  Template,
  TemplateVersion,
} from '../domain/types';

export interface StoreClient {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(
    key: string,
    value: T,
    options?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'; ttl?: { value: number; unit: 'SECONDS' | 'MINUTES' | 'HOURS' | 'DAYS' } },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  listByPrefix<T>(prefix: string): Promise<Array<{ key: string; value: T }>>;
}

const defaultStoreClient: StoreClient = {
  get: <T>(key: string) => kvs.get<T>(key),
  set: async <T>(key: string, value: T, options?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS'; ttl?: { value: number; unit: 'SECONDS' | 'MINUTES' | 'HOURS' | 'DAYS' } }) => {
    if (options?.keyPolicy) {
      await kvs.set(key, value, { keyPolicy: options.keyPolicy, ttl: options.ttl });
    } else if (options?.ttl) {
      await kvs.set(key, value, { ttl: options.ttl });
    } else {
      await kvs.set(key, value);
    }
  },
  delete: (key: string) => kvs.delete(key),
  listByPrefix: async <T>(prefix: string) => {
    const out: Array<{ key: string; value: T }> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      let qb = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(50);
      if (cursor) qb = qb.cursor(cursor);
      const res = await qb.getMany();
      for (const item of res.results ?? []) {
        out.push({ key: item.key, value: item.value as T });
      }
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return out;
  },
};

let activeClient: StoreClient = defaultStoreClient;

/** Test-only injection hook for deterministic in-memory service verification. */
export function __setStoreClientForTesting(client: StoreClient | null): void {
  activeClient = client ?? defaultStoreClient;
}

const KEYS = {
  templateIndex: 'idx:templates',
  template: (id: string) => `tpl:${id}`,
  version: (templateId: string, version: number) => `ver:${templateId}:${version}`,
  launchIndex: (templateId: string) => `idx:launches:${templateId}`,
  launchPrefix: (templateId: string) => `lnch:${templateId}:`,
  launch: (templateId: string, launchId: string) => `lnch:${templateId}:${launchId}`,
  launchPtr: (launchId: string) => `lnchptr:${launchId}`,
  binding: (launchId: string, stepId: string) => `bind:${launchId}:${stepId}`,
  creation: (launchId: string, stepId: string) => `cres:${launchId}:${stepId}`,
  plan: (planId: string) => `plan:${planId}`,
  planLock: (planId: string) => `lock:plan:${planId}`,
  latestPlan: (templateId: string) => `idx:latest-plan:${templateId}`,
  receiptIndex: (templateId: string) => `idx:receipts:${templateId}`,
  receipt: (receiptId: string) => `rcpt:${receiptId}`,
};

async function getIdList(key: string): Promise<string[]> {
  const list = await activeClient.get<string[]>(key);
  return Array.isArray(list) ? list : [];
}

async function addToIdList(key: string, id: string): Promise<void> {
  const list = await getIdList(key);
  if (!list.includes(id)) {
    list.push(id);
    await activeClient.set(key, list);
  }
}

async function removeFromIdList(key: string, id: string): Promise<void> {
  const list = await getIdList(key);
  const next = list.filter((item) => item !== id);
  if (next.length !== list.length) {
    await activeClient.set(key, next);
  }
}

/**
 * Merges strongly-consistent index list with prefix query so concurrent creations are never lost
 * AND freshly written items are immediately visible even before KVS query indexing catches up.
 */
export async function listTemplates(): Promise<Template[]> {
  const [ids, queried] = await Promise.all([
    getIdList(KEYS.templateIndex),
    activeClient.listByPrefix<Template>('tpl:').catch(() => []),
  ]);
  const byId = new Map<string, Template>();
  for (const row of queried) {
    if (row.value?.id) byId.set(row.value.id, row.value);
  }
  const missingIds = ids.filter((id) => !byId.has(id));
  const fetched = await Promise.all(
    missingIds.map((id) => activeClient.get<Template>(KEYS.template(id))),
  );
  for (const item of fetched) {
    if (item?.id) byId.set(item.id, item);
  }
  // Always refresh via strongly consistent direct get for all discovered ids so latestVersion is exact
  const allIds = Array.from(byId.keys());
  const fresh = await Promise.all(allIds.map((id) => activeClient.get<Template>(KEYS.template(id))));
  return fresh.filter((t): t is Template => Boolean(t));
}

export async function getTemplate(templateId: string): Promise<Template | null> {
  return (await activeClient.get<Template>(KEYS.template(templateId))) ?? null;
}

export async function saveTemplate(template: Template): Promise<void> {
  await activeClient.set(KEYS.template(template.id), template);
  await addToIdList(KEYS.templateIndex, template.id);
}

export async function deleteTemplateRecord(templateId: string): Promise<void> {
  const tpl = await getTemplate(templateId);
  if (tpl) {
    for (let v = 1; v <= tpl.latestVersion; v += 1) {
      await activeClient.delete(KEYS.version(templateId, v));
    }
  }
  await activeClient.delete(KEYS.template(templateId));
  await activeClient.delete(KEYS.launchIndex(templateId));
  await activeClient.delete(KEYS.latestPlan(templateId));
  const receiptIds = await getIdList(KEYS.receiptIndex(templateId));
  await Promise.all(receiptIds.map((rid) => activeClient.delete(KEYS.receipt(rid))));
  await activeClient.delete(KEYS.receiptIndex(templateId));
  await removeFromIdList(KEYS.templateIndex, templateId);
}

export async function getTemplateVersion(
  templateId: string,
  version: number,
): Promise<TemplateVersion | null> {
  return (await activeClient.get<TemplateVersion>(KEYS.version(templateId, version))) ?? null;
}

/**
 * Immutable version write using FAIL_IF_EXISTS so simultaneous publishers cannot overwrite a version.
 */
export async function createImmutableTemplateVersion(version: TemplateVersion): Promise<void> {
  await activeClient.set(KEYS.version(version.templateId, version.version), version, {
    keyPolicy: 'FAIL_IF_EXISTS',
  });
}

export async function listTemplateVersions(template: Template): Promise<TemplateVersion[]> {
  const nums = Array.from({ length: template.latestVersion }, (_, i) => i + 1);
  const versions = await Promise.all(nums.map((v) => getTemplateVersion(template.id, v)));
  return versions.filter((v): v is TemplateVersion => Boolean(v));
}

export async function listLaunches(templateId: string): Promise<Launch[]> {
  const [ids, queried] = await Promise.all([
    getIdList(KEYS.launchIndex(templateId)),
    activeClient.listByPrefix<Launch>(KEYS.launchPrefix(templateId)).catch(() => []),
  ]);
  const allIds = new Set<string>(ids);
  for (const row of queried) {
    if (row.value?.id) allIds.add(row.value.id);
  }
  const fresh = await Promise.all(
    Array.from(allIds).map((id) => activeClient.get<Launch>(KEYS.launch(templateId, id))),
  );
  return fresh.filter((l): l is Launch => Boolean(l));
}

export async function getLaunch(launchId: string): Promise<Launch | null> {
  const templateId = await activeClient.get<string>(KEYS.launchPtr(launchId));
  if (templateId) {
    const found = await activeClient.get<Launch>(KEYS.launch(templateId, launchId));
    if (found) return found;
  }
  // Back-compat lookup for legacy key shape `lnch:{launchId}`
  return (await activeClient.get<Launch>(`lnch:${launchId}`)) ?? null;
}

export async function saveLaunch(launch: Launch): Promise<void> {
  await activeClient.set(KEYS.launch(launch.templateId, launch.id), launch);
  await activeClient.set(KEYS.launchPtr(launch.id), launch.templateId);
  await addToIdList(KEYS.launchIndex(launch.templateId), launch.id);
}

export async function deleteBindingRecord(launchId: string, stepId: string): Promise<void> {
  await activeClient.delete(KEYS.binding(launchId, stepId));
  await activeClient.delete(KEYS.creation(launchId, stepId));
}

export async function deleteLaunchRecord(launch: Launch): Promise<void> {
  await activeClient.delete(KEYS.launch(launch.templateId, launch.id));
  await activeClient.delete(KEYS.launchPtr(launch.id));
  await removeFromIdList(KEYS.launchIndex(launch.templateId), launch.id);
}

export async function getBinding(launchId: string, stepId: string): Promise<StepBinding | null> {
  return (await activeClient.get<StepBinding>(KEYS.binding(launchId, stepId))) ?? null;
}

export async function saveBinding(binding: StepBinding): Promise<void> {
  await activeClient.set(KEYS.binding(binding.launchId, binding.stepId), binding);
}

export async function getBindingsForMatrix(
  launches: Launch[],
  stepIds: string[],
): Promise<Map<string, StepBinding>> {
  const pairs: Array<{ launchId: string; stepId: string }> = [];
  for (const launch of launches) {
    for (const stepId of stepIds) {
      pairs.push({ launchId: launch.id, stepId });
    }
  }
  const results = await Promise.all(
    pairs.map(async (p) => ({
      key: `${p.launchId}::${p.stepId}`,
      val: await getBinding(p.launchId, p.stepId),
    })),
  );
  const map = new Map<string, StepBinding>();
  for (const r of results) {
    if (r.val) map.set(r.key, r.val);
  }
  return map;
}

export async function getCreationReservation(
  launchId: string,
  stepId: string,
): Promise<CreationReservation | null> {
  return (await activeClient.get<CreationReservation>(KEYS.creation(launchId, stepId))) ?? null;
}

export async function reserveCreationSlot(
  reservation: CreationReservation,
): Promise<{ acquired: boolean; existing?: CreationReservation | null }> {
  const key = KEYS.creation(reservation.launchId, reservation.stepId);
  try {
    await activeClient.set(key, reservation, { keyPolicy: 'FAIL_IF_EXISTS' });
    return { acquired: true };
  } catch (err) {
    const existing = await activeClient.get<CreationReservation>(key);
    if (existing) {
      return { acquired: false, existing };
    }
    throw err;
  }
}

export async function updateCreationReservation(reservation: CreationReservation): Promise<void> {
  await activeClient.set(KEYS.creation(reservation.launchId, reservation.stepId), reservation);
}

export async function deleteCreationReservation(launchId: string, stepId: string): Promise<void> {
  await activeClient.delete(KEYS.creation(launchId, stepId));
}

export async function getCreationReservationsForMatrix(
  launches: Launch[],
  stepIds: string[],
): Promise<Map<string, CreationReservation>> {
  const pairs: Array<{ launchId: string; stepId: string }> = [];
  for (const launch of launches) {
    for (const stepId of stepIds) {
      pairs.push({ launchId: launch.id, stepId });
    }
  }
  const results = await Promise.all(
    pairs.map(async (p) => ({
      key: `${p.launchId}::${p.stepId}`,
      val: await getCreationReservation(p.launchId, p.stepId),
    })),
  );
  const map = new Map<string, CreationReservation>();
  for (const r of results) {
    if (r.val) map.set(r.key, r.val);
  }
  return map;
}

export async function acquirePlanExecutionLock(
  planId: string,
  holderId: string,
): Promise<boolean> {
  const key = KEYS.planLock(planId);
  try {
    await activeClient.set(
      key,
      { holderId, acquiredAt: new Date().toISOString() },
      { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 45, unit: 'SECONDS' } },
    );
    return true;
  } catch {
    return false;
  }
}

export async function releasePlanExecutionLock(planId: string): Promise<void> {
  await activeClient.delete(KEYS.planLock(planId));
}

export async function getPlan(planId: string): Promise<RolloutPlan | null> {
  return (await activeClient.get<RolloutPlan>(KEYS.plan(planId))) ?? null;
}

/**
 * Persists plan record. Only updates latest-plan pointer if no newer version plan is already latest.
 */
export async function savePlan(plan: RolloutPlan, updateLatestPointer = true): Promise<void> {
  await activeClient.set(KEYS.plan(plan.planId), plan);
  if (updateLatestPointer) {
    const existingLatestId = await activeClient.get<string>(KEYS.latestPlan(plan.templateId));
    if (existingLatestId && existingLatestId !== plan.planId) {
      const existingLatest = await getPlan(existingLatestId);
      if (existingLatest && existingLatest.targetVersion > plan.targetVersion) {
        return;
      }
    }
    await activeClient.set(KEYS.latestPlan(plan.templateId), plan.planId);
  }
}

export async function getLatestPlanForTemplate(templateId: string): Promise<RolloutPlan | null> {
  const planId = await activeClient.get<string>(KEYS.latestPlan(templateId));
  if (!planId) return null;
  return getPlan(planId);
}

export async function getReceipt(receiptId: string): Promise<AuditReceipt | null> {
  return (await activeClient.get<AuditReceipt>(KEYS.receipt(receiptId))) ?? null;
}

export async function saveReceipt(receipt: AuditReceipt): Promise<void> {
  await activeClient.set(KEYS.receipt(receipt.receiptId), receipt);
  await addToIdList(KEYS.receiptIndex(receipt.templateId), receipt.receiptId);
}

export async function listReceipts(templateId: string, limit = 10): Promise<AuditReceipt[]> {
  const ids = await getIdList(KEYS.receiptIndex(templateId));
  const recentIds = ids.slice(-limit).reverse();
  const items = await Promise.all(
    recentIds.map((id) => activeClient.get<AuditReceipt>(KEYS.receipt(id))),
  );
  return items.filter((r): r is AuditReceipt => Boolean(r));
}
