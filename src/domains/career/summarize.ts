/**
 * Career-domain summary metrics derived from trial results v1.1.
 *
 * Metrics:
 *  - ruin_probability: fraction of trials whose balance ever went below zero
 *  - ending_balance P10/P50/P90 across ALL trials
 *  - median_months_to_ruin: median first-ruin month over ruined trials
 *    (null when ruin never occurs)
 *  - mean ending balance conditional on success vs. failure (null when the
 *    subset is empty, e.g. degenerate success_probability of 0 or 1)
 *  - ruin_probability_given_success: ruin probability among successful trials
 *    (null when no successes)
 *  - ruin_probability_given_failure: ruin probability among failed trials
 *    (null when no failures)
 *  - stay_put_ending_balance: deterministic ending balance if no transition is
 *    made (current_income - expenses) * time_horizon + current_savings
 *  - probability_beats_staying_put: fraction of trials where ending_balance >
 *    stay_put_ending_balance
 */

import type { MetricMap, RiskBand, SimulationSummary, TrialResult } from '../../core/types.js';
import { mean, percentile, percentiles } from '../../core/stats.js';
import type { CareerTrial, ResolvedCareerVariables } from './simulate.js';

export const CAREER_RISK_BANDS: RiskBand[] = [
  { label: 'Low', condition: 'ruin_probability < 0.05' },
  { label: 'Moderate', condition: '0.05 <= ruin_probability < 0.20' },
  { label: 'High', condition: 'ruin_probability >= 0.20' },
];

function riskBandLabel(ruinProbability: number | null): string | null {
  if (ruinProbability === null) return null;
  if (ruinProbability < 0.05) return 'Low';
  if (ruinProbability < 0.2) return 'Moderate';
  return 'High';
}

export function careerSummarize(trials: TrialResult[]): SimulationSummary {
  const ct = trials as CareerTrial[];
  const n = ct.length;

  // Extract variables from the first trial to compute stay-put baseline
  // The trial includes variables from the simulation
  // We need to compute this from the input variables - but we don't have them here
  // The stay_put_ending_balance is deterministic based on the input variables

  const ruined = ct.filter((t) => t.ruined);
  const successes = ct.filter((t) => t.success);
  const failures = ct.filter((t) => !t.success);

  const endingBalances = ct.map((t) => t.ending_balance);

  const metrics: MetricMap = {
    ruin_probability: n > 0 ? ruined.length / n : null,
    median_months_to_ruin:
      ruined.length > 0 ? percentile(ruined.map((t) => t.months_to_ruin as number), 0.5) : null,
    mean_ending_balance_given_success: mean(successes.map((t) => t.ending_balance)),
    mean_ending_balance_given_failure: mean(failures.map((t) => t.ending_balance)),
    ruin_probability_given_success:
      successes.length > 0 ? successes.filter((t) => t.ruined).length / successes.length : null,
    ruin_probability_given_failure:
      failures.length > 0 ? failures.filter((t) => t.ruined).length / failures.length : null,
    // These will be computed by the caller with the input variables
    stay_put_ending_balance: null,
    probability_beats_staying_put: null,
  };

  return {
    percentiles: { ending_balance: percentiles(endingBalances) },
    metrics,
    risk_band: riskBandLabel(metrics['ruin_probability'] ?? null),
    risk_bands: CAREER_RISK_BANDS,
  };
}

/**
 * Compute the deterministic stay-put ending balance from input variables.
 */
export function computeStayPutEndingBalance(variables: ResolvedCareerVariables): number {
  const { current_monthly_income, monthly_expenses, current_savings, time_horizon_months } = variables;
  return current_savings + (current_monthly_income - monthly_expenses) * time_horizon_months;
}

/**
 * Compute probability of beating the stay-put alternative.
 */
export function computeProbabilityBeatsStayingPut(trials: CareerTrial[], stayPutEndingBalance: number): number {
  if (trials.length === 0) return 0;
  const beats = trials.filter((t) => t.ending_balance > stayPutEndingBalance).length;
  return beats / trials.length;
}
