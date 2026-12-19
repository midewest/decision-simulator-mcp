/**
 * Generic single-variable sensitivity sweep.
 *
 * Sweeps ONE scalar variable across a range while holding every other
 * variable fixed, and reports the pack's declared sensitivity metric at
 * each step. Single-variable only — no multi-variable analysis in v1.
 *
 * The SAME seed is used at every step (common random numbers across the
 * sweep). Because each trial consumes the same number of RNG draws at every
 * step, all steps see identical random streams, which makes curves smooth
 * and monotonic wherever the underlying math is monotonic.
 *
 * Each step runs the engine's default trial count (the tool contract has
 * no per-step trials parameter in v1; see DECISIONS.md).
 */

import { DISCLAIMER } from './disclaimer.js';
import { DEFAULT_SEED, DEFAULT_TRIALS, runTrials } from './monte-carlo.js';
import type { DomainPack, FieldDef, SensitivityResults } from './types.js';
import { SimulationInputError, validatePackInput, type ValidationReport } from './validation.js';

export const DEFAULT_STEPS = 10;
export const MAX_STEPS = 100;

export interface SweepOptions {
  steps?: number;
  seed?: number;
}

export interface SweepRange {
  min: number;
  max: number;
}

function fieldErrorReport(field: string, message: string, original: unknown): ValidationReport {
  return {
    valid: false,
    fields: [
      {
        field,
        present: true,
        status: 'error',
        messages: [message],
        original,
        value: null,
      },
    ],
    missing_required: [],
    warnings: [],
    coercions: [],
    cleaned_variables: null,
  };
}

function stepValues(field: FieldDef, range: SweepRange, steps: number): number[] {
  const raw: number[] = [];
  for (let i = 0; i < steps; i++) {
    raw.push(range.min + (i * (range.max - range.min)) / (steps - 1));
  }
  if (field.type !== 'integer') return raw;
  // Integer fields: round to integers and drop consecutive duplicates.
  const rounded: number[] = [];
  for (const v of raw) {
    const r = Math.round(v);
    if (rounded.length === 0 || rounded[rounded.length - 1] !== r) rounded.push(r);
  }
  return rounded;
}

export function runSweep(
  pack: DomainPack,
  input: unknown,
  varyVariable: string,
  range: SweepRange,
  opts: SweepOptions = {},
): SensitivityResults {
  const steps = opts.steps ?? DEFAULT_STEPS;
  if (!Number.isInteger(steps) || steps < 2) {
    throw new Error(`steps must be an integer >= 2, got ${steps}`);
  }
  if (steps > MAX_STEPS) {
    throw new Error(`steps must be <= ${MAX_STEPS}, got ${steps}`);
  }
  const seed = opts.seed ?? DEFAULT_SEED;

  const field = pack.schema.fields.find((f) => f.name === varyVariable);
  if (!field) {
    throw new SimulationInputError(
      fieldErrorReport(varyVariable, `unknown variable: '${varyVariable}' is not in this domain schema`, varyVariable),
    );
  }
  if (field.type === 'triangular' || field.type === 'normal') {
    throw new SimulationInputError(
      fieldErrorReport(
        varyVariable,
        `cannot sweep structured field '${varyVariable}' (${field.type}): only scalar fields can be swept in v1`,
        range,
      ),
    );
  }

  // Range sanity: ordered, finite, integer endpoints for integer fields,
  // and inside the field's declared bounds.
  const rangeProblems: string[] = [];
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) {
    rangeProblems.push('range min and max must be finite numbers');
  } else if (range.min > range.max) {
    rangeProblems.push('range min must be <= range max');
  } else {
    if (field.type === 'integer' && (!Number.isInteger(range.min) || !Number.isInteger(range.max))) {
      rangeProblems.push('range endpoints for an integer field must be integers');
    }
    const lowerBound = field.type === 'probability' ? 0 : field.min;
    const upperBound = field.type === 'probability' ? 1 : field.max;
    if (lowerBound !== undefined && range.min < lowerBound) {
      rangeProblems.push(`range min is outside the field bounds (must be >= ${lowerBound})`);
    }
    if (upperBound !== undefined && range.max > upperBound) {
      rangeProblems.push(`range max is outside the field bounds (must be <= ${upperBound})`);
    }
  }
  if (rangeProblems.length > 0) {
    throw new SimulationInputError(
      fieldErrorReport(varyVariable, `invalid range for '${varyVariable}': ${rangeProblems.join('; ')}`, range),
    );
  }

  // Base variables must be valid on their own; the swept field is excluded
  // because the sweep supplies it at every step.
  const baseReport = validatePackInput(pack, input, { skip: [varyVariable] });
  if (!baseReport.valid || baseReport.cleaned_variables === null) {
    throw new SimulationInputError(baseReport);
  }
  const baseCleaned = baseReport.cleaned_variables;

  const values = stepValues(field, range, steps);
  const curve = values.map((value) => {
    const stepVariables = { ...baseCleaned, [varyVariable]: value };
    const trials = runTrials(pack, stepVariables, DEFAULT_TRIALS, seed);
    const summary = pack.summarize(trials);
    if (!(pack.sensitivityMetric in summary.metrics)) {
      throw new Error(
        `pack contract violation: sensitivity metric '${pack.sensitivityMetric}' is missing from the summary metrics`,
      );
    }
    return { value, metric: summary.metrics[pack.sensitivityMetric] ?? null };
  });

  return {
    domain: pack.name,
    vary_variable: varyVariable,
    range: { min: range.min, max: range.max },
    steps_requested: steps,
    points: curve.length,
    metric: pack.sensitivityMetric,
    seed,
    curve,
    disclaimer: DISCLAIMER,
  };
}
