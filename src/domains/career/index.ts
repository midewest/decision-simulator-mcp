/**
 * The career decision domain pack v1.1.
 *
 * Models a job/career transition (new job, industry switch, going
 * independent): during a transition period income drops to
 * transition_monthly_income; afterwards the new path either succeeds
 * (income drawn from a triangular estimate with optional monthly volatility)
 * or fails (zero income for a re-entry delay drawn from a triangular
 * distribution, then the previous income). The pack computes ruin
 * probability, ending-balance percentiles, conditional means, probability
 * of beating the stay-put alternative, and builds debate persona prompts
 * that quote the real numbers.
 */

import type { DomainPack, DomainWarning, TrialResult, SimulationSummary } from '../../core/types.js';
import { careerSimulate, type ResolvedCareerVariables, type CareerTrial } from './simulate.js';
import { careerSummarize, computeStayPutEndingBalance, computeProbabilityBeatsStayingPut } from './summarize.js';
import { careerPersonas } from './personas.js';

export const careerPack: DomainPack & {
  postSummarize: (trials: TrialResult[], variables: Record<string, unknown>, summary: SimulationSummary) => SimulationSummary;
} = {
  name: 'career',
  description:
    'Quantify a career or job transition (new role, industry switch, going independent): ' +
    'does your cash balance survive the transition period, and what ending balance can you expect?',

  schema: {
    fields: [
      {
        name: 'current_monthly_income',
        type: 'number',
        required: true,
        min: 0,
        description: 'Current monthly net income (the fallback income if the new path fails).',
      },
      {
        name: 'new_income_estimate',
        type: 'triangular',
        required: true,
        subjective: true,
        description:
          'Estimate of monthly income on the new path as a triangular range { low, mode, high } ' +
          '(low <= mode <= high). A range, not a point estimate: this is a user/model estimate, not a fact.',
      },
      {
        name: 'monthly_expenses',
        type: 'number',
        required: true,
        min: 0,
        description: 'Monthly burn rate (expenses), assumed constant across the horizon.',
      },
      {
        name: 'current_savings',
        type: 'number',
        required: true,
        min: 0,
        description: 'Starting cash buffer at the beginning of the transition.',
      },
      {
        name: 'success_probability',
        type: 'probability',
        required: true,
        subjective: true,
        description:
          'Probability the new path works out, 0 to 1. Subjective estimate supplied by the user or ' +
          'the calling model — NOT a fact; flagged as subjective in all outputs.',
      },
      {
        name: 'transition_period_months',
        type: 'integer',
        required: true,
        min: 0,
        description: 'Months of reduced income before the new path starts (0 = the new path starts immediately).',
      },
      {
        name: 'time_horizon_months',
        type: 'integer',
        required: false,
        min: 1,
        default: 24,
        description: 'Simulation horizon in months (default 24).',
      },
      {
        name: 'transition_monthly_income',
        type: 'number',
        required: false,
        min: 0,
        default: 0,
        description:
          'Monthly income during the transition period (default 0). Covers partial income such as ' +
          'savings-only months, severance spread, or side gigs.',
      },
      {
        name: 'reentry_delay_months',
        type: 'triangular',
        required: false,
        default: { low: 1, mode: 3, high: 6 },
        description:
          'Re-entry delay after a failed new path as a triangular range { low, mode, high } months ' +
          '(default { low: 1, mode: 3, high: 6 }). Sampled per trial on the failure path. ' +
          'Models the time it takes to find fallback employment.',
      },
      {
        name: 'income_volatility',
        type: 'number',
        required: false,
        min: 0,
        max: 1,
        default: 0.15,
        description:
          'Monthly multiplicative noise on the new-path income (default 0.15). ' +
          'Each month the drawn new-path income is multiplied by (1 + Normal(0, income_volatility)), ' +
          'floored at 0. Mean-preserving so the expected value equals the triangular draw. ' +
          'Allows the success path to dip below the original triangular draw.',
      },
    ],
  },

  simulate: careerSimulate,
  summarize: careerSummarize,
  sensitivityMetric: 'ruin_probability',
  debatePersonas: careerPersonas,

  postSummarize(trials: TrialResult[], variables: Record<string, unknown>, summary: SimulationSummary): SimulationSummary {
    const vars = variables as unknown as ResolvedCareerVariables;
    const careerTrials = trials as unknown as CareerTrial[];
    const stayPutEndingBalance = computeStayPutEndingBalance(vars);
    const probabilityBeatsStayingPut = computeProbabilityBeatsStayingPut(careerTrials, stayPutEndingBalance);
    return {
      ...summary,
      metrics: {
        ...summary.metrics,
        stay_put_ending_balance: stayPutEndingBalance,
        probability_beats_staying_put: probabilityBeatsStayingPut,
      },
    };
  },

  review(variables): DomainWarning[] {
    const v = variables as unknown as ResolvedCareerVariables;
    const warnings: DomainWarning[] = [];
    if (v.transition_period_months > v.time_horizon_months) {
      warnings.push({
        field: 'transition_period_months',
        message: 'transition period spans the entire horizon: the new path never starts within the simulation',
      });
    }
    if (v.transition_period_months === 0) {
      warnings.push({
        field: 'transition_period_months',
        message: 'zero transition period: the new path (or the failure path) starts in month 1',
      });
    }
    if (v.success_probability === 0 || v.success_probability === 1) {
      warnings.push({
        field: 'success_probability',
        message: 'degenerate probability: the outcome is certain by assumption',
      });
    }
    if (v.new_income_estimate.low < 0) {
      warnings.push({
        field: 'new_income_estimate',
        message:
          'negative low income estimate: income floors are typically 0 — failure is modeled by the ' +
          'success probability, not by negative income',
      });
    }
    if (v.income_volatility !== undefined && v.income_volatility > 0.5) {
      warnings.push({
        field: 'income_volatility',
        message: 'high income_volatility: monthly draws can vary wildly; results may be unrealistic',
      });
    }
    return warnings;
  },
};
