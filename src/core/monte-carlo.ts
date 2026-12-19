/**
 * Generic Monte Carlo trial runner.
 *
 * The runner owns seeding, the trial loop, and result assembly. The domain
 * pack supplies all the math via its `simulate`/`summarize` contract.
 */

import { mulberry32 } from './rng.js';
import { DISCLAIMER } from './disclaimer.js';
import type { DomainPack, SimulationResults, TrialResult } from './types.js';
import { SimulationInputError, validatePackInput } from './validation.js';

export const DEFAULT_TRIALS = 10_000;
export const DEFAULT_SEED = 0;

export interface RunOptions {
  trials?: number;
  seed?: number;
}

/** Execute `trials` independent trials of `pack.simulate` with a fresh seeded stream. */
export function runTrials(
  pack: DomainPack,
  variables: Record<string, unknown>,
  trials: number,
  seed: number,
): TrialResult[] {
  const rng = mulberry32(seed);
  const out: TrialResult[] = new Array(trials);
  for (let i = 0; i < trials; i++) {
    out[i] = pack.simulate(variables, rng);
  }
  return out;
}

/**
 * Validate the input, run the trials, summarize, and assemble the full
 * results envelope (cleaned variables, subjective flags, warnings, disclaimer).
 *
 * Throws SimulationInputError (with the validation report) for invalid input.
 */
export function runSimulation(pack: DomainPack, input: unknown, opts: RunOptions = {}): SimulationResults {
  const trials = opts.trials ?? DEFAULT_TRIALS;
  if (!Number.isInteger(trials) || trials < 1) {
    throw new Error(`trials must be an integer >= 1, got ${trials}`);
  }
  const seed = opts.seed ?? DEFAULT_SEED;

  const report = validatePackInput(pack, input);
  if (!report.valid || report.cleaned_variables === null) {
    throw new SimulationInputError(report);
  }

  const trialResults = runTrials(pack, report.cleaned_variables, trials, seed);
  let summary = pack.summarize(trialResults);

  // Allow packs to augment summary with variable-dependent metrics.
  if (pack.postSummarize) {
    summary = pack.postSummarize(trialResults, report.cleaned_variables, summary);
  }

  return {
    domain: pack.name,
    trials,
    seed,
    variables: report.cleaned_variables,
    summary,
    subjective_inputs: pack.schema.fields.filter((f) => f.subjective).map((f) => f.name),
    warnings: report.warnings,
    disclaimer: DISCLAIMER,
  };
}
