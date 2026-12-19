import { Filter, FilterConditions, kvs } from '@forge/kvs';
import type { BatchGetResult, BatchResult, PolicySetOptions, SetOptions } from '@forge/kvs';
import { GENESIS_HASH, canonicalJson, hashCanonical, sha256Hex } from '../domain/zeroenergy/canonical';
import type {
  AuditEventBody,
  AuditEventRecord,
  DeviceObservation,
  EquipmentLock,
  GroupLockbox,
  Id,
  MeterEvidence,
  Permit,
  PersonalLock,
  ProtectionClaim,
  ResidualState,
  SiteSnapshot,
  StagedRemediationDraft,
  Topology,
  WorkflowGateStatus,
} from '../domain/zeroenergy/types';
import { buildAuditEventRecord } from './auditLedger';

export const MAX_PARTITION_BYTES = 192 * 1024; // 192 KiB margin below Forge's 240 KiB cap
const BATCH_WAVE_SIZE = 25;
const MAX_JQL_IDS = 900;
const MAX_STAGED_DRAFTS = 50;

const SITES_INDEX_KEY = 'ze:sites';
const JQL_INDEX_KEY = 'ze:jql-index';

export interface SiteHeadRecord {
  stamp: string;
  revision: number;
  manifestHash: string;
  eventHash: string;
  topologyHash: string;
  projectKey: string;
  isExample: boolean;
}

export interface IssueBindingIndexEntry {
  siteId: Id;
  permitId: Id;
  issueKey: string;
  jiraIssueId: string;
  updatedAt: string;
}

export interface JqlPrecomputedIndex {
  sharingLock: Record<Id, string[]>;
  backfeedHazard: string[];
  unverifiedIsolation: string[];
  updatedAt: string;
}

export interface SiteJqlContribution {
  sharingLock: Record<Id, string[]>;
  backfeedHazard: string[];
  unverifiedIsolation: string[];
  updatedAt: string;
}

export interface CommitCommandInput {
  siteId: Id;
  commandId: Id;
  requestHash: string;
  expectedStamp?: string;
  createInitial?: boolean;
  nextSnapshot: SiteSnapshot;
  eventDraft: Omit<AuditEventBody, 'sequence' | 'previousHash' | 'beforeManifestHash' | 'afterManifestHash'>;
  outboxPayload?: Record<string, unknown>;
  bindPermitId?: Id;
  stagedDraft?: StagedRemediationDraft;
  /**
   * Skip the default post-commit JQL contribution because the caller immediately writes the refined,
   * engine-evaluated contribution (avoids a duplicate global `ze:jql-index` rebuild per command).
   */
  deferJqlIndex?: boolean;
}

export interface CommitCommandResult {
  replayed: boolean;
  head: SiteHeadRecord;
  event: AuditEventRecord;
}

export interface CommandReceiptRecord {
  stamp: string;
  requestHash: string;
  result: {
    head: SiteHeadRecord;
    event: AuditEventRecord;
  };
}

export interface OutboxRecord {
  stamp: string;
  status: 'PENDING' | 'SYNCED' | 'SYNC_CONFLICT' | 'SYNC_FAILED';
  payload: Record<string, unknown>;
}

export class SafetyStoreError extends Error {
  readonly code: 'STALE_SNAPSHOT' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CORRUPT_STORE' | 'SIZE_LIMIT';
  constructor(
    code: 'STALE_SNAPSHOT' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CORRUPT_STORE' | 'SIZE_LIMIT',
    message: string,
  ) {
    super(message);
    this.name = 'SafetyStoreError';
    this.code = code;
  }
}

// --- Injectable KVS Driver Abstraction ---

export type KvsTransactionBuilder = ReturnType<typeof kvs.transact>;
type ForgeSetEntityArg<T> = Parameters<KvsTransactionBuilder['set']>[2] extends infer E
  ? E extends { entityName: string; conditions?: infer C } | undefined
    ? { entityName: string; conditions?: C } | undefined
    : never
  : never;

interface RuntimeFilterLike {
  filters(): unknown[];
  operator(): 'and' | 'or';
}

export interface KvsDriver {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, options?: PolicySetOptions): Promise<void>;
  delete(key: string): Promise<void>;
  batchGet<T>(items: Array<{ key: string; entityName?: string }>): Promise<BatchGetResult<T>>;
  batchDelete(items: Array<{ key: string; entityName?: string }>): Promise<BatchResult>;
  entityGet<T>(entityName: string, key: string): Promise<T | undefined>;
  entitySet<T>(entityName: string, key: string, value: T, options?: PolicySetOptions): Promise<void>;
  entityDelete(entityName: string, key: string): Promise<void>;
  transact(): KvsTransactionBuilder;
}

export class ForgeKvsDriver implements KvsDriver {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }
  async set<T>(key: string, value: T, options?: PolicySetOptions): Promise<void> {
    if (options) {
      await kvs.set<T>(key, value, options);
    } else {
      await kvs.set<T>(key, value);
    }
  }
  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }
  async batchGet<T>(items: Array<{ key: string; entityName?: string }>): Promise<BatchGetResult<T>> {
    return kvs.batchGet<T>(items);
  }
  async batchDelete(items: Array<{ key: string; entityName?: string }>): Promise<BatchResult> {
    return kvs.batchDelete(items);
  }
  async entityGet<T>(entityName: string, key: string): Promise<T | undefined> {
    return kvs.entity<T>(entityName).get(key);
  }
  async entitySet<T>(entityName: string, key: string, value: T, options?: PolicySetOptions): Promise<void> {
    if (options) {
      await kvs.entity<T>(entityName).set(key, value, options);
    } else {
      await kvs.entity<T>(entityName).set(key, value);
    }
  }
  async entityDelete(entityName: string, key: string): Promise<void> {
    await kvs.entity(entityName).delete(key);
  }
  transact(): KvsTransactionBuilder {
    return kvs.transact();
  }
}

export class KvsConditionError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 409) {
    super(message);
    this.name = 'KvsConditionError';
    this.code = code;
    this.status = status;
  }
}

type RawConditionItem = {
  property: string | number | symbol;
  condition: string;
  values: unknown[];
};

function evaluateClause(existing: unknown, item: RawConditionItem): boolean {
  const exists = existing !== undefined && existing !== null;
  const fieldVal =
    exists && typeof existing === 'object'
      ? (existing as Record<string, unknown>)[String(item.property)]
      : undefined;

  switch (item.condition) {
    case 'NOT_EXISTS':
      return !exists || fieldVal === undefined || fieldVal === null;
    case 'EXISTS':
      return exists && fieldVal !== undefined && fieldVal !== null;
    case 'EQUAL_TO':
      return exists && fieldVal === item.values[0];
    case 'NOT_EQUAL_TO':
      return !exists || fieldVal !== item.values[0];
    case 'GREATER_THAN':
      return exists && typeof fieldVal === typeof item.values[0] && (fieldVal as number | string) > (item.values[0] as number | string);
    case 'GREATER_THAN_EQUAL_TO':
      return exists && typeof fieldVal === typeof item.values[0] && (fieldVal as number | string) >= (item.values[0] as number | string);
    case 'LESS_THAN':
      return exists && typeof fieldVal === typeof item.values[0] && (fieldVal as number | string) < (item.values[0] as number | string);
    case 'LESS_THAN_EQUAL_TO':
      return exists && typeof fieldVal === typeof item.values[0] && (fieldVal as number | string) <= (item.values[0] as number | string);
    case 'BEGINS_WITH':
      return exists && typeof fieldVal === 'string' && fieldVal.startsWith(String(item.values[0]));
    case 'CONTAINS':
      return exists && typeof fieldVal === 'string' && fieldVal.includes(String(item.values[0]));
    case 'NOT_CONTAINS':
      return !exists || (typeof fieldVal === 'string' && !fieldVal.includes(String(item.values[0])));
    case 'BETWEEN': {
      if (!exists) return false;
      const [lo, hi] = item.values as [number | string, number | string];
      return typeof fieldVal === typeof lo && (fieldVal as number | string) >= lo && (fieldVal as number | string) <= hi;
    }
    default:
      return false;
  }
}

function evaluateFilter(existing: unknown, filter?: RuntimeFilterLike): boolean {
  if (!filter) return true;
  const items = filter.filters() as RawConditionItem[];
  if (items.length === 0) return true;
  if (filter.operator() === 'or') {
    return items.some((item) => evaluateClause(existing, item));
  }
  return items.every((item) => evaluateClause(existing, item));
}

function deepClone<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

/**
 * Deterministic in-memory KVS & Custom Entity driver implementing exact Forge KVS
 * semantics: FAIL_IF_EXISTS key policy, FilterConditions.equalTo / notExists,
 * atomic all-or-nothing transact().execute() with rollback, and batchGet/batchDelete.
 */
export class InMemoryKvsDriver implements KvsDriver {
  private readonly kv = new Map<string, unknown>();
  private readonly entities = new Map<string, Map<string, unknown>>();
  private failNextTxError: Error | undefined;

  private getEntityMap(entityName: string): Map<string, unknown> {
    let bucket = this.entities.get(entityName);
    if (!bucket) {
      bucket = new Map<string, unknown>();
      this.entities.set(entityName, bucket);
    }
    return bucket;
  }

  /** Test helper: force the next transact().execute() to fail (simulates crash after staging). */
  failNextTransaction(err: Error = new Error('Simulated crash before transaction commit')): void {
    this.failNextTxError = err;
  }

  /** Test helper: inspect raw KVS key directly without touching entity namespaces. */
  inspectRawKey(key: string): unknown {
    return deepClone(this.kv.get(key));
  }

  /** Test helper: overwrite a raw KVS key directly (e.g. to simulate storage corruption). */
  overwriteRawKey(key: string, value: unknown): void {
    this.kv.set(key, deepClone(value));
  }

  /** Test helper: delete a raw KVS key directly. */
  deleteRawKey(key: string): void {
    this.kv.delete(key);
  }

  /** Test helper: inspect or mutate a custom entity directly (e.g. ledger tamper tests). */
  inspectEntityKey(entityName: string, key: string): unknown {
    return deepClone(this.entities.get(entityName)?.get(key));
  }

  overwriteEntityKey(entityName: string, key: string, value: unknown): void {
    this.getEntityMap(entityName).set(key, deepClone(value));
  }

  deleteEntityKey(entityName: string, key: string): void {
    this.entities.get(entityName)?.delete(key);
  }

  listRawKeys(prefix = ''): string[] {
    return [...this.kv.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  async get<T>(key: string): Promise<T | undefined> {
    await Promise.resolve();
    return deepClone(this.kv.get(key) as T | undefined);
  }

  async set<T>(key: string, value: T, options?: PolicySetOptions): Promise<void> {
    await Promise.resolve();
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && this.kv.has(key)) {
      throw new KvsConditionError('KEY_ALREADY_EXISTS', `Key already exists: ${key}`, 409);
    }
    this.kv.set(key, deepClone(value));
  }

  async delete(key: string): Promise<void> {
    await Promise.resolve();
    this.kv.delete(key);
  }

  async batchGet<T>(items: Array<{ key: string; entityName?: string }>): Promise<BatchGetResult<T>> {
    await Promise.resolve();
    const successfulKeys: BatchGetResult<T>['successfulKeys'] = [];
    const failedKeys: BatchGetResult<T>['failedKeys'] = [];
    for (const item of items) {
      const store = item.entityName ? this.entities.get(item.entityName) : this.kv;
      if (store && store.has(item.key)) {
        successfulKeys.push({
          key: item.key,
          entityName: item.entityName,
          value: deepClone(store.get(item.key) as T),
        });
      }
    }
    return { successfulKeys, failedKeys };
  }

  async batchDelete(items: Array<{ key: string; entityName?: string }>): Promise<BatchResult> {
    await Promise.resolve();
    const successfulKeys: BatchResult['successfulKeys'] = [];
    for (const item of items) {
      const store = item.entityName ? this.entities.get(item.entityName) : this.kv;
      store?.delete(item.key);
      successfulKeys.push({ key: item.key, entityName: item.entityName });
    }
    return { successfulKeys, failedKeys: [] };
  }

  async entityGet<T>(entityName: string, key: string): Promise<T | undefined> {
    await Promise.resolve();
    return deepClone(this.entities.get(entityName)?.get(key) as T | undefined);
  }

  async entitySet<T>(entityName: string, key: string, value: T, options?: PolicySetOptions): Promise<void> {
    await Promise.resolve();
    const bucket = this.getEntityMap(entityName);
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && bucket.has(key)) {
      throw new KvsConditionError('KEY_ALREADY_EXISTS', `Entity key already exists: ${entityName}:${key}`, 409);
    }
    bucket.set(key, deepClone(value));
  }

  async entityDelete(entityName: string, key: string): Promise<void> {
    await Promise.resolve();
    this.entities.get(entityName)?.delete(key);
  }

  transact(): KvsTransactionBuilder {
    const sets: Array<{ key: string; value: unknown; entity?: { entityName: string; conditions?: RuntimeFilterLike } }> = [];
    const deletes: Array<{ key: string; entity?: { entityName: string; conditions?: RuntimeFilterLike } }> = [];
    const checks: Array<{ key: string; entity: { entityName: string; conditions: RuntimeFilterLike } }> = [];
    const self = this;

    const builder: KvsTransactionBuilder = {
      set<T>(key: string, value: T, entity?: ForgeSetEntityArg<T>, _options?: SetOptions) {
        sets.push({
          key,
          value: deepClone(value),
          entity: entity as { entityName: string; conditions?: RuntimeFilterLike } | undefined,
        });
        return builder;
      },
      delete<T>(key: string, entity?: ForgeSetEntityArg<T>) {
        deletes.push({
          key,
          entity: entity as { entityName: string; conditions?: RuntimeFilterLike } | undefined,
        });
        return builder;
      },
      check(key: string, entity: { entityName: string; conditions: unknown }) {
        checks.push({
          key,
          entity: entity as { entityName: string; conditions: RuntimeFilterLike },
        });
        return builder;
      },
      async execute(): Promise<void> {
        await Promise.resolve();
        if (self.failNextTxError) {
          const err = self.failNextTxError;
          self.failNextTxError = undefined;
          throw err;
        }

        // Validate no duplicate targets within a single transaction.
        const seenTargets = new Set<string>();
        const registerTarget = (entityName: string | undefined, key: string) => {
          const targetId = `${entityName ?? '__kv__'}::${key}`;
          if (seenTargets.has(targetId)) {
            throw new KvsConditionError('DUPLICATE_TRANSACTION_KEY', `Duplicate key in transaction: ${targetId}`, 400);
          }
          seenTargets.add(targetId);
        };

        const readCurrent = (entityName: string | undefined, key: string): unknown => {
          if (entityName) {
            return self.entities.get(entityName)?.get(key);
          }
          return self.kv.get(key);
        };

        // Phase 1: Validate ALL checks & conditions atomically before applying ANY write.
        for (const op of checks) {
          registerTarget(op.entity.entityName, op.key);
          const current = readCurrent(op.entity.entityName, op.key);
          if (!evaluateFilter(current, op.entity.conditions)) {
            throw new KvsConditionError(
              'TRANSACTION_CONDITION_FAILED',
              `Check condition failed on ${op.entity.entityName}:${op.key}`,
              409,
            );
          }
        }
        for (const op of sets) {
          registerTarget(op.entity?.entityName, op.key);
          if (op.entity?.conditions) {
            const current = readCurrent(op.entity.entityName, op.key);
            if (!evaluateFilter(current, op.entity.conditions)) {
              throw new KvsConditionError(
                'TRANSACTION_CONDITION_FAILED',
                `Set condition failed on ${op.entity.entityName}:${op.key}`,
                409,
              );
            }
          }
        }
        for (const op of deletes) {
          registerTarget(op.entity?.entityName, op.key);
          if (op.entity?.conditions) {
            const current = readCurrent(op.entity.entityName, op.key);
            if (!evaluateFilter(current, op.entity.conditions)) {
              throw new KvsConditionError(
                'TRANSACTION_CONDITION_FAILED',
                `Delete condition failed on ${op.entity.entityName}:${op.key}`,
                409,
              );
            }
          }
        }

        // Phase 2: All conditions passed; commit atomically in one synchronous step.
        for (const op of sets) {
          if (op.entity?.entityName) {
            self.getEntityMap(op.entity.entityName).set(op.key, deepClone(op.value));
          } else {
            self.kv.set(op.key, deepClone(op.value));
          }
        }
        for (const op of deletes) {
          if (op.entity?.entityName) {
            self.entities.get(op.entity.entityName)?.delete(op.key);
          } else {
            self.kv.delete(op.key);
          }
        }
      },
    };

    return builder;
  }
}

// --- Content-Addressed Partition Models ---

type SnapshotSection =
  | 'observations'
  | 'residuals'
  | 'meters'
  | 'permits'
  | 'lockboxes'
  | 'equipmentLocks'
  | 'personalLocks'
  | 'claims';

const SNAPSHOT_SECTIONS: SnapshotSection[] = [
  'observations',
  'residuals',
  'meters',
  'permits',
  'lockboxes',
  'equipmentLocks',
  'personalLocks',
  'claims',
];

interface SnapshotChunkEntry {
  section: SnapshotSection;
  key: string;
  value: unknown;
}

interface SnapshotChunkDocument {
  schemaVersion: 1;
  kind: 'STATE_CHUNK';
  entries: SnapshotChunkEntry[];
}

interface SiteManifestDocument {
  schemaVersion: 1;
  siteId: Id;
  projectKey: string;
  isExample: boolean;
  revision: number;
  stamp: string;
  topologyHash: string;
  topologyDocHash: string;
  chunkHashes: string[];
  turnaroundAnchorIso: string;
  workflowGateStatus?: WorkflowGateStatus;
}

interface SiteBindingSummary {
  jiraIssueId: string;
  issueKey: string;
  permitId?: Id;
}

export interface OutboxListing {
  commandId: Id;
  record: OutboxRecord;
}

function topologyKey(siteId: Id, hash: string): string {
  return `ze:site:${siteId}:top:${hash}`;
}

function chunkKey(siteId: Id, hash: string): string {
  return `ze:site:${siteId}:chunk:${hash}`;
}

function manifestKey(siteId: Id, hash: string): string {
  return `ze:site:${siteId}:manifest:${hash}`;
}

function draftsKey(siteId: Id): string {
  return `ze:drafts:${siteId}`;
}

function issueMapKey(jiraIssueId: string): string {
  return `ze:issue-map:${jiraIssueId}`;
}

function issueKeyMapKey(issueKey: string): string {
  return `ze:issue-key:${issueKey.toUpperCase()}`;
}

function siteBindingsKey(siteId: Id): string {
  return `ze:site:${siteId}:bindings`;
}

function siteJqlKey(siteId: Id): string {
  return `ze:site:${siteId}:jql`;
}

function siteCommandsKey(siteId: Id): string {
  return `ze:site:${siteId}:commands`;
}

function assertPartitionByteLimit(label: string, value: unknown): { serialized: string; bytes: number } {
  const serialized = canonicalJson(value);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > MAX_PARTITION_BYTES) {
    throw new SafetyStoreError(
      'SIZE_LIMIT',
      `${label} exceeds 192 KiB partition limit (${bytes} bytes > ${MAX_PARTITION_BYTES} bytes)`,
    );
  }
  return { serialized, bytes };
}

function partitionSnapshotState(snapshot: SiteSnapshot): Array<{ hash: string; doc: SnapshotChunkDocument }> {
  const entries: SnapshotChunkEntry[] = [];
  for (const section of SNAPSHOT_SECTIONS) {
    const mapObj = snapshot[section] as Record<string, unknown>;
    const sortedKeys = Object.keys(mapObj).sort();
    for (const key of sortedKeys) {
      entries.push({ section, key, value: mapObj[key] });
    }
  }

  if (entries.length === 0) {
    const emptyDoc: SnapshotChunkDocument = { schemaVersion: 1, kind: 'STATE_CHUNK', entries: [] };
    return [{ hash: hashCanonical(emptyDoc), doc: emptyDoc }];
  }

  const chunks: Array<{ hash: string; doc: SnapshotChunkDocument }> = [];
  let currentEntries: SnapshotChunkEntry[] = [];
  const baseOverhead = Buffer.byteLength(
    canonicalJson({ schemaVersion: 1, kind: 'STATE_CHUNK', entries: [] }),
    'utf8',
  );
  let currentBytes = baseOverhead;

  for (const entry of entries) {
    const entryBytes = Buffer.byteLength(canonicalJson(entry), 'utf8') + 1; // +1 for comma separator
    if (baseOverhead + entryBytes > MAX_PARTITION_BYTES) {
      throw new SafetyStoreError(
        'SIZE_LIMIT',
        `Single snapshot entry ${entry.section}.${entry.key} exceeds 192 KiB partition limit (${baseOverhead + entryBytes} bytes)`,
      );
    }

    if (currentEntries.length > 0 && currentBytes + entryBytes > MAX_PARTITION_BYTES) {
      const doc: SnapshotChunkDocument = {
        schemaVersion: 1,
        kind: 'STATE_CHUNK',
        entries: currentEntries,
      };
      assertPartitionByteLimit('Snapshot state chunk', doc);
      chunks.push({ hash: hashCanonical(doc), doc });
      currentEntries = [entry];
      currentBytes = baseOverhead + entryBytes;
    } else {
      currentEntries.push(entry);
      currentBytes += entryBytes;
    }
  }

  if (currentEntries.length > 0) {
    const doc: SnapshotChunkDocument = {
      schemaVersion: 1,
      kind: 'STATE_CHUNK',
      entries: currentEntries,
    };
    assertPartitionByteLimit('Snapshot state chunk', doc);
    chunks.push({ hash: hashCanonical(doc), doc });
  }

  return chunks;
}

function isKeyAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; responseDetails?: { status?: unknown }; message?: unknown };
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  const msg = typeof e.message === 'string' ? e.message.toUpperCase() : '';
  const status = typeof e.status === 'number' ? e.status : e.responseDetails?.status;
  return (
    code.includes('ALREADY_EXISTS') ||
    code.includes('KEY_EXISTS') ||
    code === 'CONFLICT' ||
    msg.includes('ALREADY EXISTS') ||
    status === 409
  );
}

function isTransactionConditionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; responseDetails?: { status?: unknown }; message?: unknown };
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  const msg = typeof e.message === 'string' ? e.message.toUpperCase() : '';
  const status = typeof e.status === 'number' ? e.status : e.responseDetails?.status;
  return (
    code.includes('CONDITION') ||
    code.includes('CONFLICT') ||
    code.includes('TRANSACTION') ||
    msg.includes('CONDITION') ||
    msg.includes('CONFLICT') ||
    status === 409 ||
    status === 412
  );
}

function deriveDefaultSiteJqlContribution(snapshot: SiteSnapshot, nowIso: string): SiteJqlContribution {
  const sharingLockMap = new Map<Id, Set<string>>();
  const backfeedSet = new Set<string>();
  const unverifiedSet = new Set<string>();

  const addDeviceIssue = (deviceId: Id, jiraIssueId: string) => {
    let set = sharingLockMap.get(deviceId);
    if (!set) {
      set = new Set<string>();
      sharingLockMap.set(deviceId, set);
    }
    set.add(jiraIssueId);
  };

  for (const permit of Object.values(snapshot.permits)) {
    if (permit.holds.includes('BACKFEED_BLOCKED')) {
      backfeedSet.add(permit.jiraIssueId);
    }
    if (
      permit.phase === 'DRAFT' ||
      permit.phase === 'ISOLATION_LOCKED' ||
      permit.holds.includes('UNKNOWN_UNVERIFIED')
    ) {
      unverifiedSet.add(permit.jiraIssueId);
    }
    if (permit.phase === 'RESTORED') continue;

    for (const claim of Object.values(snapshot.claims)) {
      if (claim.permitId !== permit.id || claim.releasedAt) continue;
      const eqLock = snapshot.equipmentLocks[claim.equipmentLockId];
      const pLock = snapshot.personalLocks[claim.personalLockId];
      if (eqLock && !eqLock.removedAt && pLock && !pLock.removedAt) {
        addDeviceIssue(eqLock.deviceId, permit.jiraIssueId);
      }
    }
  }

  const sharingLock: Record<Id, string[]> = {};
  for (const [deviceId, ids] of sharingLockMap.entries()) {
    sharingLock[deviceId] = [...ids].sort().slice(0, MAX_JQL_IDS);
  }

  return {
    sharingLock,
    backfeedHazard: [...backfeedSet].sort().slice(0, MAX_JQL_IDS),
    unverifiedIsolation: [...unverifiedSet].sort().slice(0, MAX_JQL_IDS),
    updatedAt: nowIso,
  };
}

export class SafetyStore {
  private readonly driver: KvsDriver;

  constructor(driver: KvsDriver = new ForgeKvsDriver()) {
    this.driver = driver;
  }

  private async writeImmutablePartition<T>(key: string, expectedHash: string, value: T, label: string): Promise<void> {
    assertPartitionByteLimit(label, value);
    try {
      await this.driver.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
    } catch (err) {
      if (!isKeyAlreadyExistsError(err)) {
        throw err;
      }
      // Content-addressed deduplication: verify existing immutable blob matches digest!
      const existing = await this.driver.get<T>(key);
      if (existing === undefined) {
        throw new SafetyStoreError(
          'CORRUPT_STORE',
          `Immutable partition ${key} reported conflict but could not be read back`,
        );
      }
      const actualHash = hashCanonical(existing);
      if (actualHash !== expectedHash) {
        throw new SafetyStoreError(
          'CORRUPT_STORE',
          `Immutable partition ${key} digest mismatch: expected ${expectedHash}, found ${actualHash}`,
        );
      }
    }
  }

  private async batchGetInWaves<T>(items: Array<{ key: string; entityName?: string }>): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    for (let i = 0; i < items.length; i += BATCH_WAVE_SIZE) {
      const wave = items.slice(i, i + BATCH_WAVE_SIZE);
      const res = await this.driver.batchGet<T>(wave);
      if (res.failedKeys.length) {
        throw new SafetyStoreError('CORRUPT_STORE', 'KVS batch read returned failed keys.');
      }
      for (const hit of res.successfulKeys) {
        out.set(hit.key, hit.value);
      }
    }
    return out;
  }

  private async batchDeleteInWaves(items: Array<{ key: string; entityName?: string }>): Promise<void> {
    for (let i = 0; i < items.length; i += BATCH_WAVE_SIZE) {
      const wave = items.slice(i, i + BATCH_WAVE_SIZE);
      await this.driver.batchDelete(wave);
    }
  }

  async listSiteIds(): Promise<Id[]> {
    const ids = await this.driver.get<Id[]>(SITES_INDEX_KEY);
    return Array.isArray(ids) ? [...ids] : [];
  }

  async getSiteHead(siteId: Id): Promise<SiteHeadRecord | undefined> {
    return this.driver.entityGet<SiteHeadRecord>('ze-head', siteId);
  }

  async getCommandReceipt(siteId: Id, commandId: Id): Promise<CommandReceiptRecord | undefined> {
    return this.driver.entityGet<CommandReceiptRecord>('ze-command', `${siteId}:${commandId}`);
  }

  async loadSnapshotByManifestHash(siteId: Id, manifestHash: string): Promise<SiteSnapshot> {
    if (!manifestHash || typeof manifestHash !== 'string') {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Invalid manifest hash for site ${siteId}`,
      );
    }

    const mKey = manifestKey(siteId, manifestHash);
    const manifest = await this.driver.get<SiteManifestDocument>(mKey);
    if (!manifest) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Missing manifest partition ${manifestHash} for site ${siteId}`,
      );
    }

    const actualManifestHash = hashCanonical(manifest);
    if (actualManifestHash !== manifestHash) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Corrupt manifest partition for site ${siteId}: expected ${manifestHash}, got ${actualManifestHash}`,
      );
    }

    if (manifest.siteId !== siteId || !Array.isArray(manifest.chunkHashes)) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Manifest metadata mismatch for site ${siteId} (manifest ${manifestHash})`,
      );
    }

    const tKey = topologyKey(siteId, manifest.topologyDocHash);
    const partitionItems: Array<{ key: string }> = [
      { key: tKey },
      ...manifest.chunkHashes.map((h) => ({ key: chunkKey(siteId, h) })),
    ];

    const fetched = await this.batchGetInWaves<unknown>(partitionItems);

    const topology = fetched.get(tKey) as Topology | undefined;
    if (!topology) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Missing topology partition ${manifest.topologyDocHash} for site ${siteId}`,
      );
    }
    const actualTopHash = hashCanonical(topology);
    if (actualTopHash !== manifest.topologyDocHash) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Corrupt topology partition for site ${siteId}: expected ${manifest.topologyDocHash}, got ${actualTopHash}`,
      );
    }

    const observations: Record<Id, DeviceObservation> = {};
    const residuals: Record<Id, ResidualState> = {};
    const meters: Record<Id, MeterEvidence[]> = {};
    const permits: Record<Id, Permit> = {};
    const lockboxes: Record<Id, GroupLockbox> = {};
    const equipmentLocks: Record<Id, EquipmentLock> = {};
    const personalLocks: Record<Id, PersonalLock> = {};
    const claims: Record<Id, ProtectionClaim> = {};

    const sectionTargets: Record<SnapshotSection, Record<string, unknown>> = {
      observations,
      residuals,
      meters,
      permits,
      lockboxes,
      equipmentLocks,
      personalLocks,
      claims,
    };

    for (const cHash of manifest.chunkHashes) {
      const cKey = chunkKey(siteId, cHash);
      const chunk = fetched.get(cKey) as SnapshotChunkDocument | undefined;
      if (!chunk) {
        throw new SafetyStoreError(
          'CORRUPT_STORE',
          `Missing state chunk partition ${cHash} for site ${siteId}`,
        );
      }
      const actualChunkHash = hashCanonical(chunk);
      if (actualChunkHash !== cHash) {
        throw new SafetyStoreError(
          'CORRUPT_STORE',
          `Corrupt state chunk partition ${cHash} for site ${siteId}: got ${actualChunkHash}`,
        );
      }
      if (!Array.isArray(chunk.entries)) {
        throw new SafetyStoreError('CORRUPT_STORE', `Malformed state chunk ${cHash} for site ${siteId}`);
      }
      for (const entry of chunk.entries) {
        const target = sectionTargets[entry.section];
        if (!target) {
          throw new SafetyStoreError(
            'CORRUPT_STORE',
            `Unknown snapshot section "${String(entry.section)}" in chunk ${cHash}`,
          );
        }
        target[entry.key] = entry.value;
      }
    }

    return {
      siteId: manifest.siteId,
      projectKey: manifest.projectKey,
      isExample: manifest.isExample,
      revision: manifest.revision,
      stamp: manifest.stamp,
      topologyHash: manifest.topologyHash,
      topology,
      observations,
      residuals,
      meters,
      permits,
      lockboxes,
      equipmentLocks,
      personalLocks,
      claims,
      turnaroundAnchorIso: manifest.turnaroundAnchorIso,
      ...(manifest.workflowGateStatus ? { workflowGateStatus: manifest.workflowGateStatus } : {}),
    };
  }

  async loadSiteSnapshot(siteId: Id): Promise<{ snapshot: SiteSnapshot; head: SiteHeadRecord } | undefined> {
    const head = await this.getSiteHead(siteId);
    if (!head) return undefined;

    const snapshot = await this.loadSnapshotByManifestHash(siteId, head.manifestHash);
    if (snapshot.siteId !== siteId || snapshot.revision !== head.revision || snapshot.stamp !== head.stamp) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Manifest metadata mismatch against ze-head for site ${siteId}`,
      );
    }

    return { snapshot, head };
  }

  async commitSiteCommand(input: CommitCommandInput): Promise<CommitCommandResult> {
    const { siteId, commandId, requestHash } = input;
    const commandEntityKey = `${siteId}:${commandId}`;

    // 1. Idempotency receipt lookup prior to staging or transaction execution.
    const existingReceipt = await this.driver.entityGet<CommandReceiptRecord>('ze-command', commandEntityKey);
    if (existingReceipt) {
      if (existingReceipt.requestHash !== requestHash) {
        throw new SafetyStoreError(
          'IDEMPOTENCY_CONFLICT',
          `Command ${commandId} on site ${siteId} was already committed with a different payload hash`,
        );
      }
      return {
        replayed: true,
        head: existingReceipt.result.head,
        event: existingReceipt.result.event,
      };
    }

    // 2. Read authoritative head and validate expected stamp preconditions.
    const existingHead = await this.getSiteHead(siteId);
    let sequence: number;
    let previousHash: string;
    let beforeManifestHash: string;

    if (input.createInitial) {
      if (existingHead) {
        throw new SafetyStoreError('STALE_SNAPSHOT', `Site ${siteId} already initialized at revision ${existingHead.revision}`);
      }
      sequence = 1;
      previousHash = GENESIS_HASH;
      beforeManifestHash = GENESIS_HASH;
    } else {
      if (!existingHead) {
        throw new SafetyStoreError('NOT_FOUND', `Site ${siteId} not found`);
      }
      if (!input.expectedStamp || existingHead.stamp !== input.expectedStamp) {
        throw new SafetyStoreError(
          'STALE_SNAPSHOT',
          `Expected stamp "${input.expectedStamp ?? ''}" does not match current head stamp "${existingHead.stamp}"`,
        );
      }
      sequence = existingHead.revision + 1;
      previousHash = existingHead.eventHash;
      beforeManifestHash = existingHead.manifestHash;
    }

    // 3. Prepare immutable snapshot, partition chunks, manifest, and audit event.
    const nextStamp =
      input.nextSnapshot.stamp && input.nextSnapshot.stamp !== existingHead?.stamp
        ? input.nextSnapshot.stamp
        : `r${sequence}-${sha256Hex(`${siteId}:${sequence}:${commandId}:${requestHash}`).slice(0, 16)}`;

    const normalizedSnapshot: SiteSnapshot = {
      ...input.nextSnapshot,
      siteId,
      revision: sequence,
      stamp: nextStamp,
    };

    assertPartitionByteLimit('Topology partition', normalizedSnapshot.topology);
    const topologyDocHash = hashCanonical(normalizedSnapshot.topology);
    const stateChunks = partitionSnapshotState(normalizedSnapshot);

    const manifest: SiteManifestDocument = {
      schemaVersion: 1,
      siteId,
      projectKey: normalizedSnapshot.projectKey,
      isExample: normalizedSnapshot.isExample,
      revision: sequence,
      stamp: nextStamp,
      topologyHash: normalizedSnapshot.topologyHash,
      topologyDocHash,
      chunkHashes: stateChunks.map((c) => c.hash),
      turnaroundAnchorIso: normalizedSnapshot.turnaroundAnchorIso,
      ...(normalizedSnapshot.workflowGateStatus
        ? { workflowGateStatus: normalizedSnapshot.workflowGateStatus }
        : {}),
    };
    assertPartitionByteLimit('Manifest partition', manifest);
    const afterManifestHash = hashCanonical(manifest);

    const eventBody: AuditEventBody = {
      ...input.eventDraft,
      siteId,
      sequence,
      previousHash,
      beforeManifestHash,
      afterManifestHash,
      topologyHash: normalizedSnapshot.topologyHash,
    };
    const eventRecord = buildAuditEventRecord(nextStamp, eventBody);
    assertPartitionByteLimit('Audit event record', eventRecord);

    const nextHead: SiteHeadRecord = {
      stamp: nextStamp,
      revision: sequence,
      manifestHash: afterManifestHash,
      eventHash: eventRecord.eventHash,
      topologyHash: normalizedSnapshot.topologyHash,
      projectKey: normalizedSnapshot.projectKey,
      isExample: normalizedSnapshot.isExample,
    };

    const receiptRecord: CommandReceiptRecord = {
      stamp: nextStamp,
      requestHash,
      result: {
        head: nextHead,
        event: eventRecord,
      },
    };
    assertPartitionByteLimit('Command receipt record', receiptRecord);

    // 4. Stage content-addressed immutable partitions BEFORE atomic transaction.
    //    If a crash occurs here, ze-head remains untouched at the previous revision.
    await this.writeImmutablePartition(
      topologyKey(siteId, topologyDocHash),
      topologyDocHash,
      normalizedSnapshot.topology,
      'Topology partition',
    );
    for (const chunk of stateChunks) {
      await this.writeImmutablePartition(
        chunkKey(siteId, chunk.hash),
        chunk.hash,
        chunk.doc,
        'Snapshot state chunk',
      );
    }
    await this.writeImmutablePartition(
      manifestKey(siteId, afterManifestHash),
      afterManifestHash,
      manifest,
      'Manifest partition',
    );

    // 5. Execute single atomic CAS transaction across ze-head, ze-event, ze-command (+ optional ze-outbox).
    const tx = this.driver.transact();
    if (input.createInitial) {
      tx.set<SiteHeadRecord>(siteId, nextHead, {
        entityName: 'ze-head',
        conditions: new Filter<SiteHeadRecord>().and('stamp', FilterConditions.notExists()),
      });
    } else {
      tx.set<SiteHeadRecord>(siteId, nextHead, {
        entityName: 'ze-head',
        conditions: new Filter<SiteHeadRecord>().and('stamp', FilterConditions.equalTo(input.expectedStamp!)),
      });
    }

    tx.set<AuditEventRecord>(`${siteId}:${sequence}`, eventRecord, {
      entityName: 'ze-event',
      conditions: new Filter<AuditEventRecord>().and('stamp', FilterConditions.notExists()),
    });

    tx.set<CommandReceiptRecord>(commandEntityKey, receiptRecord, {
      entityName: 'ze-command',
      conditions: new Filter<CommandReceiptRecord>().and('stamp', FilterConditions.notExists()),
    });

    if (input.outboxPayload !== undefined) {
      const outboxRecord: OutboxRecord = {
        stamp: nextStamp,
        status: 'PENDING',
        payload: input.outboxPayload,
      };
      tx.set<OutboxRecord>(commandEntityKey, outboxRecord, {
        entityName: 'ze-outbox',
        conditions: new Filter<OutboxRecord>().and('stamp', FilterConditions.notExists()),
      });
    }

    if (input.stagedDraft) {
      const draft = input.stagedDraft;
      const prior = await this.listStagedDrafts(siteId);
      tx.set(draftsKey(siteId), [draft, ...prior.filter(d => d.id !== draft.id)].slice(0, MAX_STAGED_DRAFTS));
    }

    // The global issue map must be reserved before two independent site CAS operations can race.
    const binding = input.bindPermitId && normalizedSnapshot.permits[input.bindPermitId];
    if (binding) {
      const entry: IssueBindingIndexEntry = { siteId, permitId: binding.id, issueKey: binding.issueKey,
        jiraIssueId: binding.jiraIssueId, updatedAt: eventBody.timestamp };
      try {
        await this.driver.set(issueMapKey(binding.jiraIssueId), entry, { keyPolicy: 'FAIL_IF_EXISTS' });
      } catch (error) {
        if (!isKeyAlreadyExistsError(error)) throw error;
        throw new SafetyStoreError('STALE_SNAPSHOT', 'Jira issue was already claimed by another binding.');
      }
    }

    try {
      await tx.execute();
    } catch (err) {
      // Handle concurrent identical retry winning the transaction just before us.
      const racedReceipt = await this.driver.entityGet<CommandReceiptRecord>('ze-command', commandEntityKey);
      if (racedReceipt) {
        if (racedReceipt.requestHash !== requestHash) {
          throw new SafetyStoreError(
            'IDEMPOTENCY_CONFLICT',
            `Command ${commandId} on site ${siteId} conflicted with a different committed payload`,
          );
        }
        return {
          replayed: true,
          head: racedReceipt.result.head,
          event: racedReceipt.result.event,
        };
      }
      if (binding) await this.driver.delete(issueMapKey(binding.jiraIssueId));
      if (isTransactionConditionError(err)) {
        throw new SafetyStoreError(
          'STALE_SNAPSHOT',
          `Concurrent write conflict on site ${siteId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      throw err;
    }

    // 6. Synchronously update O(1) lookup projections so JQL and <10ms trigger stay immediately fresh.
    await this.updatePostCommitProjections(normalizedSnapshot, commandId, eventBody.timestamp, input.deferJqlIndex === true);

    return {
      replayed: false,
      head: nextHead,
      event: eventRecord,
    };
  }

  private async updatePostCommitProjections(
    snapshot: SiteSnapshot,
    commandId: Id,
    updatedAt: string,
    deferJqlIndex = false,
  ): Promise<void> {
    const { siteId } = snapshot;

    // 6a. Site registry (`ze:sites`)
    const existingSites = await this.listSiteIds();
    if (!existingSites.includes(siteId)) {
      await this.driver.set(SITES_INDEX_KEY, [...existingSites, siteId].sort());
    }

    // 6b. Track command IDs for clean site deletion
    const prevCommands = (await this.driver.get<Id[]>(siteCommandsKey(siteId))) ?? [];
    if (!prevCommands.includes(commandId)) {
      await this.driver.set(siteCommandsKey(siteId), [...prevCommands, commandId]);
    }

    // 6c. Issue binding lookup maps (`ze:issue-map:{jiraIssueId}` & `ze:issue-key:{issueKey}`)
    const prevBindings = (await this.driver.get<SiteBindingSummary[]>(siteBindingsKey(siteId))) ?? [];
    const nextPermits = Object.values(snapshot.permits);
    const nextIssueIds = new Set(nextPermits.map((p) => p.jiraIssueId));
    const nextIssueKeys = new Set(nextPermits.map((p) => p.issueKey.toUpperCase()));
    const bindingKey = (b: SiteBindingSummary) => `${b.permitId ?? ''}|${b.jiraIssueId}|${b.issueKey.toUpperCase()}`;
    const nextBindingSummaries: SiteBindingSummary[] = nextPermits
      .map((p) => ({ jiraIssueId: p.jiraIssueId, issueKey: p.issueKey, permitId: p.id }))
      .sort((a, b) => (bindingKey(a) < bindingKey(b) ? -1 : 1));
    const bindingsUnchanged = prevBindings.length === nextBindingSummaries.length &&
      prevBindings.map(bindingKey).sort().join('\n') === nextBindingSummaries.map(bindingKey).join('\n');

    // I/O pruning: permit bindings did not change, so every issue-map / issue-key entry is already current.
    if (!bindingsUnchanged) {
      await this.rewriteIssueBindings(siteId, prevBindings, nextBindingSummaries, nextIssueIds, nextIssueKeys, updatedAt);
    }

    // 6d. Precomputed JQL index (`ze:jql-index`) — deferred when the caller writes the refined contribution.
    if (!deferJqlIndex) {
      const contribution = deriveDefaultSiteJqlContribution(snapshot, updatedAt);
      await this.updateJqlIndexForSite(siteId, contribution);
    }
  }

  private async rewriteIssueBindings(
    siteId: Id,
    prevBindings: SiteBindingSummary[],
    nextBindingSummaries: SiteBindingSummary[],
    nextIssueIds: Set<string>,
    nextIssueKeys: Set<string>,
    updatedAt: string,
  ): Promise<void> {
    for (const prev of prevBindings) {
      if (!nextIssueIds.has(prev.jiraIssueId)) {
        const current = await this.driver.get<IssueBindingIndexEntry>(issueMapKey(prev.jiraIssueId));
        if (current?.siteId === siteId) {
          await this.driver.delete(issueMapKey(prev.jiraIssueId));
        }
      }
      if (!nextIssueKeys.has(prev.issueKey.toUpperCase())) {
        const current = await this.driver.get<IssueBindingIndexEntry>(issueKeyMapKey(prev.issueKey));
        if (current?.siteId === siteId) {
          await this.driver.delete(issueKeyMapKey(prev.issueKey));
        }
      }
    }

    for (const binding of nextBindingSummaries) {
      const entry: IssueBindingIndexEntry = {
        siteId,
        permitId: binding.permitId!,
        issueKey: binding.issueKey,
        jiraIssueId: binding.jiraIssueId,
        updatedAt,
      };
      await this.driver.set(issueMapKey(binding.jiraIssueId), entry);
      await this.driver.set(issueKeyMapKey(binding.issueKey), entry);
    }
    await this.driver.set(siteBindingsKey(siteId), nextBindingSummaries);
  }

  /** Most recent `max` outbox records for a site (projection + receipt retry state), oldest first. */
  async listOutboxRecords(siteId: Id, max = 50): Promise<OutboxListing[]> {
    const commands = ((await this.driver.get<Id[]>(siteCommandsKey(siteId))) ?? []).slice(-Math.max(1, max));
    if (!commands.length) return [];
    const fetched = await this.batchGetInWaves<OutboxRecord>(
      commands.map((id) => ({ key: `${siteId}:${id}`, entityName: 'ze-outbox' })),
    );
    return commands.flatMap((commandId) => {
      const record = fetched.get(`${siteId}:${commandId}`);
      return record ? [{ commandId, record }] : [];
    });
  }

  /**
   * Refines and merges a site's JQL index contribution (e.g. with full engine-computed
   * permit evaluations and device lock summaries) into the global `ze:jql-index`.
   */
  async updateJqlIndexForSite(siteId: Id, contribution: SiteJqlContribution): Promise<void> {
    await this.driver.set(siteJqlKey(siteId), contribution);
    await this.rebuildGlobalJqlIndex(contribution.updatedAt);
  }

  private async rebuildGlobalJqlIndex(updatedAt: string): Promise<void> {
    const siteIds = await this.listSiteIds();
    const mergedSharing = new Map<Id, Set<string>>();
    const mergedBackfeed = new Set<string>();
    const mergedUnverified = new Set<string>();

    if (siteIds.length > 0) {
      const contribs = await this.batchGetInWaves<SiteJqlContribution>(
        siteIds.map((id) => ({ key: siteJqlKey(id) })),
      );
      for (const id of siteIds) {
        const contrib = contribs.get(siteJqlKey(id));
        if (!contrib) continue;
        for (const [deviceId, issueIds] of Object.entries(contrib.sharingLock ?? {})) {
          let set = mergedSharing.get(deviceId);
          if (!set) {
            set = new Set<string>();
            mergedSharing.set(deviceId, set);
          }
          for (const issueId of issueIds) {
            set.add(issueId);
          }
        }
        for (const issueId of contrib.backfeedHazard ?? []) {
          mergedBackfeed.add(issueId);
        }
        for (const issueId of contrib.unverifiedIsolation ?? []) {
          mergedUnverified.add(issueId);
        }
      }
    }

    const sharingLock: Record<Id, string[]> = {};
    for (const [deviceId, set] of mergedSharing.entries()) {
      sharingLock[deviceId] = [...set].sort().slice(0, MAX_JQL_IDS);
    }

    const index: JqlPrecomputedIndex = {
      sharingLock,
      backfeedHazard: [...mergedBackfeed].sort().slice(0, MAX_JQL_IDS),
      unverifiedIsolation: [...mergedUnverified].sort().slice(0, MAX_JQL_IDS),
      updatedAt,
    };

    await this.driver.set(JQL_INDEX_KEY, index);
  }

  async getEvent(siteId: Id, sequence: number): Promise<AuditEventRecord | undefined> {
    if (!Number.isSafeInteger(sequence) || sequence < 1) return undefined;
    return this.driver.entityGet<AuditEventRecord>('ze-event', `${siteId}:${sequence}`);
  }

  async getRecentEvents(siteId: Id, maxCount = 50): Promise<AuditEventRecord[]> {
    const head = await this.getSiteHead(siteId);
    if (!head || head.revision <= 0 || maxCount <= 0) return [];
    const startSeq = Math.max(1, head.revision - maxCount + 1);
    const items: Array<{ key: string; entityName: string }> = [];
    for (let seq = startSeq; seq <= head.revision; seq += 1) {
      items.push({ key: `${siteId}:${seq}`, entityName: 'ze-event' });
    }
    const fetched = await this.batchGetInWaves<AuditEventRecord>(items);
    const ordered: AuditEventRecord[] = [];
    for (let seq = startSeq; seq <= head.revision; seq += 1) {
      const rec = fetched.get(`${siteId}:${seq}`);
      if (rec) ordered.push(rec);
    }
    return ordered;
  }

  async getEvents(siteId: Id): Promise<AuditEventRecord[]> {
    const head = await this.getSiteHead(siteId);
    if (!head || head.revision <= 0) return [];

    const items: Array<{ key: string; entityName: string }> = [];
    for (let seq = 1; seq <= head.revision; seq += 1) {
      items.push({ key: `${siteId}:${seq}`, entityName: 'ze-event' });
    }

    const fetched = await this.batchGetInWaves<AuditEventRecord>(items);
    const ordered: AuditEventRecord[] = [];
    for (let seq = 1; seq <= head.revision; seq += 1) {
      const rec = fetched.get(`${siteId}:${seq}`);
      if (!rec) {
        throw new SafetyStoreError('CORRUPT_STORE', `Missing audit event ${seq} of ${head.revision}.`);
      }
      ordered.push(rec);
    }
    return ordered;
  }

  async getOutboxRecord(siteId: Id, commandId: Id): Promise<OutboxRecord | undefined> {
    return this.driver.entityGet<OutboxRecord>('ze-outbox', `${siteId}:${commandId}`);
  }

  async updateOutboxStatus(
    siteId: Id,
    commandId: Id,
    status: OutboxRecord['status'],
    details?: Record<string, unknown>,
  ): Promise<void> {
    const key = `${siteId}:${commandId}`;
    const existing = await this.driver.entityGet<OutboxRecord>('ze-outbox', key);
    const next: OutboxRecord = {
      stamp: existing?.stamp ?? new Date().toISOString(),
      status,
      payload: {
        ...(existing?.payload ?? {}),
        ...(details ?? {}),
      },
    };
    await this.driver.entitySet('ze-outbox', key, next);
  }

  async saveStagedDraft(draft: StagedRemediationDraft): Promise<void> {
    const existing = await this.listStagedDrafts(draft.siteId);
    const filtered = existing.filter((d) => d.id !== draft.id);
    const next = [draft, ...filtered].slice(0, MAX_STAGED_DRAFTS);
    await this.driver.set(draftsKey(draft.siteId), next);
  }

  async listStagedDrafts(siteId: Id): Promise<StagedRemediationDraft[]> {
    const drafts = await this.driver.get<StagedRemediationDraft[]>(draftsKey(siteId));
    return Array.isArray(drafts) ? drafts : [];
  }

  async updateStagedDraftStatus(
    siteId: Id,
    draftId: Id,
    status: StagedRemediationDraft['status'],
  ): Promise<StagedRemediationDraft | undefined> {
    const existing = await this.listStagedDrafts(siteId);
    let updated: StagedRemediationDraft | undefined;
    const next = existing.map((d) => {
      if (d.id === draftId) {
        updated = { ...d, status };
        return updated;
      }
      return d;
    });
    if (!updated) return undefined;
    await this.driver.set(draftsKey(siteId), next);
    return updated;
  }

  async getIssueBinding(jiraIssueId: string): Promise<IssueBindingIndexEntry | undefined> {
    if (!jiraIssueId) return undefined;
    return this.driver.get<IssueBindingIndexEntry>(issueMapKey(jiraIssueId));
  }

  async getIssueBindingByKey(issueKey: string): Promise<IssueBindingIndexEntry | undefined> {
    if (!issueKey) return undefined;
    return this.driver.get<IssueBindingIndexEntry>(issueKeyMapKey(issueKey));
  }

  async getJqlIndex(): Promise<JqlPrecomputedIndex> {
    const idx = await this.driver.get<JqlPrecomputedIndex>(JQL_INDEX_KEY);
    if (!idx) {
      return {
        sharingLock: {},
        backfeedHazard: [],
        unverifiedIsolation: [],
        updatedAt: new Date(0).toISOString(),
      };
    }
    return idx;
  }

  async deleteSiteData(siteId: Id): Promise<void> {
    const head = await this.getSiteHead(siteId);
    const bindings = (await this.driver.get<SiteBindingSummary[]>(siteBindingsKey(siteId))) ?? [];
    const commands = (await this.driver.get<Id[]>(siteCommandsKey(siteId))) ?? [];

    // 1. Remove site from registry first so readers stop discovering it.
    const sites = await this.listSiteIds();
    const remainingSites = sites.filter((id) => id !== siteId);
    await this.driver.set(SITES_INDEX_KEY, remainingSites);

    // 2. Remove issue binding maps owned by this site.
    for (const binding of bindings) {
      const byId = await this.driver.get<IssueBindingIndexEntry>(issueMapKey(binding.jiraIssueId));
      if (byId?.siteId === siteId) {
        await this.driver.delete(issueMapKey(binding.jiraIssueId));
      }
      const byKey = await this.driver.get<IssueBindingIndexEntry>(issueKeyMapKey(binding.issueKey));
      if (byKey?.siteId === siteId) {
        await this.driver.delete(issueKeyMapKey(binding.issueKey));
      }
    }

    // 3. Delete per-site auxiliary KVS documents.
    await this.batchDeleteInWaves([
      { key: siteBindingsKey(siteId) },
      { key: siteJqlKey(siteId) },
      { key: siteCommandsKey(siteId) },
      { key: draftsKey(siteId) },
    ]);

    // 4. Delete custom entity records (ze-head, ze-event, ze-command, ze-outbox) in waves of 25.
    const entityDeletes: Array<{ key: string; entityName: string }> = [
      { key: siteId, entityName: 'ze-head' },
    ];
    if (head && head.revision > 0) {
      for (let seq = 1; seq <= head.revision; seq += 1) {
        entityDeletes.push({ key: `${siteId}:${seq}`, entityName: 'ze-event' });
      }
    }
    for (const cmdId of commands) {
      entityDeletes.push({ key: `${siteId}:${cmdId}`, entityName: 'ze-command' });
      entityDeletes.push({ key: `${siteId}:${cmdId}`, entityName: 'ze-outbox' });
    }
    await this.batchDeleteInWaves(entityDeletes);

    // 5. Rebuild global JQL index without this site.
    await this.rebuildGlobalJqlIndex(new Date().toISOString());
  }
}

export const defaultSafetyStore = new SafetyStore();
