/**
 * Career-transition trial simulation v1.1.
 *
 * One trial: draw success ~ Bernoulli(success_probability),
 * newIncome ~ Triangular(low, mode, high), and if failure:
 * reentryDelay ~ Triangular(low, mode, high) from reentry_delay_months.
 * Then walk the cash balance month by month for the horizon:
 *
 *   - during the transition period, income = transition_monthly_income
 *     (regardless of success/failure — the new path has not started yet);
 *   - after the transition: success -> income = newIncome * (1 + Normal(0, income_volatility))
 *     floored at 0 each month;
 *   - after the transition: failure -> income = 0 for reentryDelay months,
 *     then current_monthly_income (fallback re-employment).
 *
 * Ruin = the balance EVER goes strictly below zero. The walk continues
 * after ruin so the ending balance is still recorded for every trial.
 */

import type { Rng, TrialResult } from '../../core/types.js';
import { bernoulli, sampleTriangular } from '../../core/distributions.js';
import { standardNormal } from '../../core/distributions.js';

export interface ResolvedCareerVariables {
  current_monthly_income: number;
  new_income_estimate: { low: number; mode: number; high: number };
  monthly_expenses: number;
  current_savings: number;
  success_probability: number;
  transition_period_months: number;
  time_horizon_months: number;
  transition_monthly_income: number;
  reentry_delay_months: { low: number; mode: number; high: number };
  income_volatility: number;
}

export interface CareerTrial extends TrialResult {
  success: boolean;
  /** The drawn new-path monthly income (used after transition on success, before volatility). */
  new_income: number;
  /** The drawn re-entry delay in months (used on failure). */
  reentry_delay: number;
  ending_balance: number;
  min_balance: number;
  ruined: boolean;
  /** First month (1-based) where the balance went below zero, or null. */
  months_to_ruin: number | null;
}

/**
 * Accepts `unknown` and narrows internally: the DomainPack contract already
 * types this as Record<string, unknown> at the interface boundary, and the
 * variables have been validated and cleaned upstream.
 */
export function careerSimulate(variables: unknown, rng: Rng): CareerTrial {
  const v = variables as ResolvedCareerVariables;

  const success = bernoulli(rng, v.success_probability);
  const newIncome = sampleTriangular(rng, v.new_income_estimate);
  const reentryDelay = Math.round(sampleTriangular(rng, v.reentry_delay_months));

  let balance = v.current_savings;
  let minBalance = balance;
  let ruined = false;
  let monthsToRuin: number | null = null;

  for (let month = 1; month <= v.time_horizon_months; month++) {
    let income: number;
    if (month <= v.transition_period_months) {
      income = v.transition_monthly_income;
    } else if (success) {
      // Apply monthly volatility to new-path income, floored at 0
      // Skip the normal draw entirely when volatility is zero for stream alignment
      if (v.income_volatility === 0) {
        income = newIncome;
      } else {
        const volatilityFactor = 1 + standardNormal(rng) * v.income_volatility;
        income = Math.max(0, newIncome * volatilityFactor);
      }
    } else if (month <= v.transition_period_months + reentryDelay) {
      income = 0;
    } else {
      income = v.current_monthly_income;
    }

    balance += income - v.monthly_expenses;
    if (balance < minBalance) minBalance = balance;
    if (!ruined && balance < 0) {
      ruined = true;
      monthsToRuin = month;
    }
  }

  return {
    success,
    new_income: newIncome,
    reentry_delay: reentryDelay,
    ending_balance: balance,
    min_balance: minBalance,
    ruined,
    months_to_ruin: monthsToRuin,
  };
}
