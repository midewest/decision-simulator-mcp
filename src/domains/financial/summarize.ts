/**
 * Financial-domain summary metrics derived from trial results.
 *
 * Metrics (see the build prompt):
 *  - probability_option_beats_alternative: fraction of trials where the
 *    option's ending value STRICTLY exceeds the alternative's (exact ties,
 *    possible only in degenerate configs, are not beats)
 *  - probability_underwater_at_liquidity_year: fraction of trials where the
 *    option's value at the liquidity year is below the total capital
 *    contributed by then (initial + contributions); null when no liquidity
 *    year is set
 *  - ending-value P10/P50/P90 for BOTH paths
 */

import type { MetricMap, RiskBand, SimulationSummary, TrialResult } from '../../core/types.js';
import { percentiles } from '../../core/stats.js';
import type { FinancialTrial } from './simulate.js';

export const FINANCIAL_RISK_BANDS: RiskBand[] = [
  { label: 'Strong', condition: 'probability_option_beats_alternative >= 0.60' },
  { label: 'Even', condition: '0.40 <= probability_option_beats_alternative < 0.60' },
  { label: 'Weak', condition: 'probability_option_beats_alternative < 0.40' },
];

function bandLabel(beatsProbability: number | null): string | null {
  if (beatsProbability === null) return null;
  if (beatsProbability >= 0.6) return 'Strong';
  if (beatsProbability >= 0.4) return 'Even';
  return 'Weak';
}

export function financialSummarize(trials: TrialResult[]): SimulationSummary {
  const ft = trials as FinancialTrial[];
  const n = ft.length;
  const beats = ft.filter((t) => t.option_beats_alternative).length;
  const beatsProbability = n > 0 ? beats / n : null;

  const underwaterTrials = ft.filter((t) => t.underwater_at_liquidity_year !== null);
  const underwaterProbability =
    underwaterTrials.length > 0
      ? underwaterTrials.filter((t) => t.underwater_at_liquidity_year === true).length / underwaterTrials.length
      : null;

  const metrics: MetricMap = {
    probability_option_beats_alternative: beatsProbability,
    probability_underwater_at_liquidity_year: underwaterProbability,
  };

  return {
    percentiles: {
      option_ending_value: percentiles(ft.map((t) => t.option_ending_value)),
      alternative_ending_value: percentiles(ft.map((t) => t.alternative_ending_value)),
    },
    metrics,
    risk_band: bandLabel(beatsProbability),
    risk_bands: FINANCIAL_RISK_BANDS,
  };
}
