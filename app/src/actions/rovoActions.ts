import { isForgeAuthChallenge } from '../jira/jiraAdapter';
import {
  explainRolloutDecisionForCaller,
  listManagedProcessesForCaller,
  runCounterfactualSimulation,
} from '../services/impactService';

export async function handleListManagedProcesses() {
  try {
    return await listManagedProcessesForCaller();
  } catch (err) {
    if (isForgeAuthChallenge(err)) throw err;
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function handleSimulateRollout(payload: {
  templateName?: unknown;
  stepName?: unknown;
  proposedDueOffsetDays?: unknown;
  alternativeDueOffsetDays?: unknown;
  proposedTitle?: unknown;
  isNewStep?: unknown;
}) {
  try {
    const parseOptionalInt = (v: unknown): number | null | undefined => {
      if (v === undefined || v === '') return undefined;
      if (v === null) return null;
      const n = Number(v);
      return Number.isInteger(n) ? n : undefined;
    };

    return await runCounterfactualSimulation({
      templateIdOrName: typeof payload?.templateName === 'string' ? payload.templateName : undefined,
      stepIdOrTitle: typeof payload?.stepName === 'string' ? payload.stepName : undefined,
      proposedDueOffsetDays: parseOptionalInt(payload?.proposedDueOffsetDays),
      alternativeDueOffsetDays: parseOptionalInt(payload?.alternativeDueOffsetDays),
      proposedTitle: typeof payload?.proposedTitle === 'string' ? payload.proposedTitle : undefined,
      isNewStep: payload?.isNewStep === true,
    });
  } catch (err) {
    if (isForgeAuthChallenge(err)) throw err;
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function handleExplainRolloutDecision(payload: {
  templateName?: unknown;
  launchName?: unknown;
  stepName?: unknown;
}) {
  try {
    if (typeof payload?.launchName !== 'string' || !payload.launchName.trim()) {
      return { ok: false, error: 'launchName is required (e.g., "Beacon").' };
    }
    if (typeof payload?.stepName !== 'string' || !payload.stepName.trim()) {
      return { ok: false, error: 'stepName is required (e.g., "Creative approval").' };
    }
    return await explainRolloutDecisionForCaller({
      templateIdOrName: typeof payload?.templateName === 'string' ? payload.templateName : undefined,
      launchNameOrId: payload.launchName,
      stepIdOrTitle: payload.stepName,
    });
  } catch (err) {
    if (isForgeAuthChallenge(err)) throw err;
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
