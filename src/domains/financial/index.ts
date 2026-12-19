/**
 * The financial / investment decision domain pack.
 *
 * Compares deploying capital into an option (given return estimates) versus
 * a status-quo alternative, with correlated Monte Carlo draws: the two paths
 * share systematic shocks in proportion to `path_correlation` (default 0 =
 * independent idiosyncratic shocks; 1 = fully shared shocks). Reports
 * ending-value percentiles for both paths, the probability the option beats
 * the alternative, and — when a liquidity year is set — the probability of
 * being underwater at that point.
 */

import type { DomainPack, DomainWarning } from '../../core/types.js';
import { financialSimulate, type ResolvedFinancialVariables } from './simulate.js';
import { financialSummarize } from './summarize.js';
import { financialPersonas } from './personas.js';

export const financialPack: DomainPack = {
  name: 'financial',
  description:
    'Quantify an investment or capital-allocation decision: compare the option under consideration ' +
    'against a status-quo alternative with correlated Monte Carlo draws (path_correlation, default ' +
    'independent shocks), including the risk of being underwater when funds are needed early.',

  schema: {
    fields: [
      {
        name: 'initial_capital',
        type: 'number',
        required: true,
        minExclusive: 0,
        description: 'Capital being deployed at the start (must be positive).',
      },
      {
        name: 'expected_annual_return',
        type: 'normal',
        required: true,
        subjective: true,
        description:
          'Annual return assumption for the option as { mean, stdev } (stdev >= 0). ' +
          'A user/model estimate, not a fact; returns are clamped at -100%.',
      },
      {
        name: 'alternative_return',
        type: 'normal',
        required: true,
        subjective: true,
        description:
          'Annual return assumption for the status-quo alternative as { mean, stdev }. ' +
          'Its shocks are correlated with the option\'s via path_correlation.',
      },
      {
        name: 'time_horizon_years',
        type: 'integer',
        required: true,
        min: 1,
        description: 'Investment period in years.',
      },
      {
        name: 'monthly_contribution',
        type: 'number',
        required: false,
        min: 0,
        default: 0,
        description: 'Ongoing monthly contribution (default 0), deposited at the start of each year on both paths.',
      },
      {
        name: 'liquidity_need_year',
        type: 'integer',
        required: false,
        min: 1,
        maxField: 'time_horizon_years',
        default: null,
        description:
          'Year (1..time_horizon_years) at which the funds may be needed early, or null for none ' +
          '(default null). When set, the summary reports the probability of being underwater there.',
      },
      {
        name: 'path_correlation',
        type: 'number',
        required: false,
        min: -1,
        max: 1,
        default: 0,
        subjective: true,
        description:
          'Correlation between the option\'s and the alternative\'s yearly return shocks, -1 to 1 ' +
          '(default 0: independent idiosyncratic shocks; 1: both paths share every shock, the v1 ' +
          'assumption). A user/model estimate, not a fact.',
      },
    ],
  },

  simulate: financialSimulate,
  summarize: financialSummarize,
  sensitivityMetric: 'probability_option_beats_alternative',
  debatePersonas: financialPersonas,

  review(variables): DomainWarning[] {
    const v = variables as unknown as ResolvedFinancialVariables;
    const warnings: DomainWarning[] = [];
    for (const field of ['expected_annual_return', 'alternative_return'] as const) {
      if (v[field].mean < -1) {
        warnings.push({
          field,
          message: 'mean return below -100%: every draw clamps at -100% (total loss for that year)',
        });
      }
    }
    if (v.liquidity_need_year !== null && v.liquidity_need_year === v.time_horizon_years) {
      warnings.push({
        field: 'liquidity_need_year',
        message: 'liquidity need lands on the final year of the horizon',
      });
    }
    return warnings;
  },
};
