import { isValidId } from '../domain/zeroenergy/canonical';
import { defaultSafetyStore, type SafetyStore } from '../storage/safetyStore';
import { isForgeAuthChallenge } from '../jira/jiraAdapter';

export const MAX_JQL_SHARED_LOCK_IDS = 900;
export const EMPTY_JQL_FALLBACK = 'zeSiteId = "__EMPTY__"';
export const BACKFEED_HAZARD_JQL = '(zeBackfeedCount > 0 OR zePermitState = "BACKFEED_BLOCKED")';
export const UNVERIFIED_ISOLATION_JQL =
  'zePermitState in ("DRAFT", "ISOLATION_LOCKED", "UNKNOWN_UNVERIFIED") AND zeZeroEnergyVerified = "false"';

const NUMERIC_ISSUE_ID_REGEX = /^\d+$/;

export interface JqlFunctionClause {
  field?: string;
  type?: string[];
  operator?: string;
  functionName?: string;
  arguments?: unknown[];
}

export interface JqlFunctionArgs {
  precomputationId?: string;
  clause?: JqlFunctionClause;
}

export type JqlFunctionResult =
  | { jql: string }
  | { error: string; storeErrorAsPrecomputation?: boolean };

function isNegatedOperator(args?: JqlFunctionArgs): boolean {
  return args?.clause?.operator?.trim().toLowerCase() === 'not in';
}

export function createJqlBackfeedHazardHandler() {
  return async function jqlBackfeedHazard(args?: JqlFunctionArgs): Promise<JqlFunctionResult> {
    if (isNegatedOperator(args)) {
      return { jql: `NOT (${BACKFEED_HAZARD_JQL})` };
    }
    return { jql: BACKFEED_HAZARD_JQL };
  };
}

export function createJqlUnverifiedIsolationHandler() {
  return async function jqlUnverifiedIsolation(args?: JqlFunctionArgs): Promise<JqlFunctionResult> {
    if (isNegatedOperator(args)) {
      return { jql: `NOT (${UNVERIFIED_ISOLATION_JQL})` };
    }
    return { jql: UNVERIFIED_ISOLATION_JQL };
  };
}

export function createJqlSharingLockHandler(store: Pick<SafetyStore, 'getJqlIndex'> = defaultSafetyStore) {
  return async function jqlSharingLock(args?: JqlFunctionArgs): Promise<JqlFunctionResult> {
    const rawArgs = args?.clause?.arguments;
    if (!Array.isArray(rawArgs) || rawArgs.length !== 1 || !isValidId(rawArgs[0])) {
      return {
        error:
          'Invalid equipment/device ID for zeroEnergySharingLock(). Expected a single ID matching ^[A-Za-z][A-Za-z0-9_-]{0,63}$ with no quotes, spaces, or JQL operators.',
      };
    }

    const deviceId = rawArgs[0];

    try {
      const index = await store.getJqlIndex();
      const sharingLock = index?.sharingLock;
      const rawIds =
        sharingLock &&
        typeof sharingLock === 'object' &&
        Object.prototype.hasOwnProperty.call(sharingLock, deviceId) &&
        Array.isArray(sharingLock[deviceId])
          ? sharingLock[deviceId]
          : [];

      const uniqueValidIds: string[] = [];
      const seen = new Set<string>();
      for (const candidate of rawIds) {
        if (typeof candidate === 'string' && NUMERIC_ISSUE_ID_REGEX.test(candidate) && !seen.has(candidate)) {
          seen.add(candidate);
          uniqueValidIds.push(candidate);
          if (uniqueValidIds.length >= MAX_JQL_SHARED_LOCK_IDS) {
            break;
          }
        }
      }

      const negated = isNegatedOperator(args);
      if (uniqueValidIds.length === 0) {
        return { jql: negated ? `NOT (${EMPTY_JQL_FALLBACK})` : EMPTY_JQL_FALLBACK };
      }

      return {
        jql: negated
          ? `id not in (${uniqueValidIds.join(', ')})`
          : `id in (${uniqueValidIds.join(', ')})`,
      };
    } catch (err) {
      if (isForgeAuthChallenge(err)) {
        throw err;
      }
      return { error: 'Unable to query ZeroEnergy Group Lockbox index right now.' };
    }
  };
}

export const jqlBackfeedHazardHandler = createJqlBackfeedHazardHandler();
export const jqlUnverifiedIsolationHandler = createJqlUnverifiedIsolationHandler();
export const jqlSharingLockHandler = createJqlSharingLockHandler();
