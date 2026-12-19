// Pure stored-energy decay physics (no Node / Forge imports) so the Custom UI can render
// the identical live countdown that the backend uses to refuse implausible zero readings.
import type { Residual, ResidualDecayEvaluation } from './types';

/** Half of the meter's least significant digit: the largest value that still displays as exact zero. */
export function zeroDisplayEpsilon(decimalPrecision: number): number {
  return 0.5 * 10 ** -Math.max(0, Math.floor(decimalPrecision));
}

/** Seconds after the bleed route opens until a zero reading becomes physically attainable. */
export function dischargeDurationSeconds(residual: Residual, decimalPrecision: number): number | null {
  const model = residual.discharge;
  if (!model) return null;
  if (model.kind === 'PLACARD') return Math.max(0, model.waitSeconds);
  const epsilon = zeroDisplayEpsilon(decimalPrecision);
  return model.initialValue > epsilon ? model.tauMinSeconds * Math.log(model.initialValue / epsilon) : 0;
}

function toMs(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Evaluates whether an exact-zero reading on `residual` is physically attainable at `evalTimeMs`,
 * given the instant the discharge (bleed / earthing) route was observed open.
 * - EXPONENTIAL: `V(t) = V0·e^(−(t−t0)/τ)`, attainable once `V(t) < ε = ½·10^(−precision)` at `t* = t0 + τ·ln(V0/ε)`.
 * - PLACARD: attainable once the placard wait has elapsed; the full nominal charge is assumed until then.
 */
export function evaluateResidualDecay(
  residual: Residual,
  bleedObservedAt: string | number | null | undefined,
  evalTimeMs: number,
  decimalPrecision: number,
): ResidualDecayEvaluation {
  const model = residual.discharge;
  const nominal = Number(residual.nominalReading);
  const nominalValue = Number.isFinite(nominal) ? nominal : 0;
  const unit = residual.unit;
  const openedMs = toMs(bleedObservedAt);
  if (!model) {
    return {
      attainable: true,
      earliestZeroAt: openedMs === undefined ? null : new Date(openedMs).toISOString(),
      remainingSeconds: 0,
      modeledResidualValue: 0,
      explanation: `${residual.id} declares no discharge model; zero attainability is governed by the bleed route and meter evidence only.`,
    };
  }
  const durationSeconds = dischargeDurationSeconds(residual, decimalPrecision) ?? 0;
  const epsilon = zeroDisplayEpsilon(decimalPrecision);
  const bleeds = residual.bleedDeviceIds.join(', ');
  if (openedMs === undefined || !Number.isFinite(evalTimeMs)) {
    return {
      attainable: false,
      earliestZeroAt: null,
      remainingSeconds: round(durationSeconds, 3),
      modeledResidualValue: model.kind === 'EXPONENTIAL' ? round(model.initialValue, decimalPrecision) : nominalValue,
      explanation: `${residual.id} discharge route [${bleeds}] is not open — ${residual.nominalReading} ${unit} remains trapped and cannot decay.`,
    };
  }
  const earliestMs = openedMs + Math.ceil(durationSeconds * 1000);
  const elapsedSeconds = Math.max(0, (evalTimeMs - openedMs) / 1000);
  const remainingSeconds = round(Math.max(0, (earliestMs - evalTimeMs) / 1000), 3);
  const attainable = evalTimeMs >= earliestMs;
  const earliestZeroAt = new Date(earliestMs).toISOString();
  if (model.kind === 'EXPONENTIAL') {
    const modeled = model.initialValue * Math.exp(-elapsedSeconds / model.tauMinSeconds);
    const modeledResidualValue = attainable ? 0 : round(modeled, decimalPrecision);
    return {
      attainable,
      earliestZeroAt,
      remainingSeconds,
      modeledResidualValue,
      explanation: attainable
        ? `${residual.id} exponential discharge via [${bleeds}] (τ = ${model.tauMinSeconds} s) is below ε = ${epsilon} ${unit} since ${earliestZeroAt}; an exact zero reading is physically plausible.`
        : `${residual.id} exponential discharge via [${bleeds}] (τ = ${model.tauMinSeconds} s, V0 = ${model.initialValue} ${unit}) still models ${modeledResidualValue} ${unit} ${round(elapsedSeconds, 3)} s after the route opened; an exact zero is physically implausible until ${earliestZeroAt} (${remainingSeconds} s remaining, ε = ${epsilon} ${unit}).`,
    };
  }
  return {
    attainable,
    earliestZeroAt,
    remainingSeconds,
    modeledResidualValue: attainable ? 0 : nominalValue,
    explanation: attainable
      ? `${residual.id} placard discharge wait of ${model.waitSeconds} s (configurable demo placard) via [${bleeds}] elapsed at ${earliestZeroAt}; an exact zero reading is physically plausible.`
      : `${residual.id} placard requires ${model.waitSeconds} s of venting via [${bleeds}] before verification (configurable demo placard); ${residual.nominalReading} ${unit} is assumed trapped until ${earliestZeroAt} (${remainingSeconds} s remaining).`,
  };
}
