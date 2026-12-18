import type { Topology } from './types';

export type TopologyValidationResult =
  | { ok: true; topology: Topology }
  | { ok: false; errors: string[] };

export function computeTopologyHash(_topology: Topology): string {
  throw new Error('Not implemented: Wave 1A');
}

export function validateTopology(_input: unknown): TopologyValidationResult {
  throw new Error('Not implemented: Wave 1A');
}

export function parseTopologyJson(_text: string): TopologyValidationResult {
  throw new Error('Not implemented: Wave 1A');
}

export function serializeTopologyJson(_topology: Topology): string {
  throw new Error('Not implemented: Wave 1A');
}

export function parseTopologyCsv(_csvText: string): TopologyValidationResult {
  throw new Error('Not implemented: Wave 1A');
}

export function serializeTopologyCsv(_topology: Topology): string {
  throw new Error('Not implemented: Wave 1A');
}
