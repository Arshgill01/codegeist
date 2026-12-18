import type { ServiceGoal, SimulationResult, SiteSnapshot, SwitchAction } from './types';

export interface SimulationOptions {
  serviceGoal?: ServiceGoal;
  nowIso?: string;
  maxStates?: number;
}

export function simulateSwitchAction(
  _snapshot: SiteSnapshot,
  _actions: SwitchAction[],
  _options?: SimulationOptions,
): SimulationResult {
  throw new Error('Not implemented: Wave 1A');
}
