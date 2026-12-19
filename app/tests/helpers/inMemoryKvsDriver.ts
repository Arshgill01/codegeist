import type { BatchGetResult, BatchResult, PolicySetOptions, SetOptions } from '@forge/kvs';
import type { KvsDriver, KvsTransactionBuilder } from '../../src/storage/safetyStore';

type ForgeSetEntityArg<T> = Parameters<KvsTransactionBuilder['set']>[2] extends infer E
  ? E extends { entityName: string; conditions?: infer C } | undefined
    ? { entityName: string; conditions?: C } | undefined
    : never
  : never;

interface RuntimeFilterLike {
  filters(): unknown[];
  operator(): 'and' | 'or';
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
 * Test-only deterministic in-memory KVS & Custom Entity driver implementing exact Forge KVS
 * semantics: FAIL_IF_EXISTS key policy, FilterConditions.equalTo / notExists,
 * atomic all-or-nothing transact().execute() with rollback, and batchGet/batchDelete.
 * Kept strictly under `app/tests/helpers/` so it is NEVER bundled into production `index.cjs`.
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
