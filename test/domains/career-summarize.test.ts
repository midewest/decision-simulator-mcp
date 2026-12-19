import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import type { TrialResult } from '../../src/core/types.js';
import { careerSimulate, type CareerTrial, type ResolvedCareerVariables } from '../../src/domains/career/simulate.js';
import { careerSummarize, CAREER_RISK_BANDS, computeStayPutEndingBalance, computeProbabilityBeatsStayingPut } from '../../src/domains/career/summarize.js';

function syntheticTrial(overrides: Partial<CareerTrial>): CareerTrial {
  return {
    success: true,
    new_income: 8000,
    reentry_delay: 3,
    ending_balance: 10000,
    min_balance: 1000,
    ruined: false,
    months_to_ruin: null,
    ...overrides,
  };
}

describe('careerSummarize (synthetic trials, exact math)', () => {
  it('computes ruin probability, conditional means, and percentiles', () => {
    const trials: TrialResult[] = [
      syntheticTrial({ success: true, ending_balance: 100 }),
      syntheticTrial({ success: true, ending_balance: 300 }),
      syntheticTrial({ success: false, ruined: true, months_to_ruin: 3, ending_balance: -50, min_balance: -80 }),
      syntheticTrial({ success: false, ruined: true, months_to_ruin: 7, ending_balance: -10, min_balance: -90 }),
    ];
    const s = careerSummarize(trials);
    expect(s.metrics['ruin_probability']).toBe(0.5);
    expect(s.metrics['median_months_to_ruin']).toBe(5); // median of [3, 7]
    expect(s.metrics['mean_ending_balance_given_success']).toBe(200);
    expect(s.metrics['mean_ending_balance_given_failure']).toBe(-30);
    // p10/p50/p90 of [-50, -10, 100, 300]
    expect(s.percentiles['ending_balance']!.p10).toBeCloseTo(-38, 5);
    expect(s.percentiles['ending_balance']!.p50).toBeCloseTo(45, 5);
    expect(s.percentiles['ending_balance']!.p90).toBeCloseTo(240, 5);
    expect(s.risk_band).toBe('High');
    expect(s.risk_bands).toEqual(CAREER_RISK_BANDS);
  });

  it('returns null median months to ruin when no trial ruins', () => {
    const trials: TrialResult[] = [
      syntheticTrial({ ending_balance: 5 }),
      syntheticTrial({ success: false, ending_balance: 7 }),
    ];
    const s = careerSummarize(trials);
    expect(s.metrics['ruin_probability']).toBe(0);
    expect(s.metrics['median_months_to_ruin']).toBeNull();
    expect(s.risk_band).toBe('Low');
  });

  it('returns null conditional means for empty subsets (degenerate p=0 / p=1)', () => {
    const allSuccess: TrialResult[] = [syntheticTrial({}), syntheticTrial({ ending_balance: 20 })];
    expect(careerSummarize(allSuccess).metrics['mean_ending_balance_given_failure']).toBeNull();

    const allFailure: TrialResult[] = [
      syntheticTrial({ success: false, ending_balance: 1 }),
      syntheticTrial({ success: false, ending_balance: 2 }),
    ];
    expect(careerSummarize(allFailure).metrics['mean_ending_balance_given_success']).toBeNull();
  });

  it('classifies the Moderate band between 5% and 20%', () => {
    // 1 ruined of 10 = 10% -> Moderate.
    const trials: TrialResult[] = Array.from({ length: 10 }, (_, i) =>
      syntheticTrial({ success: false, ruined: i === 0, months_to_ruin: i === 0 ? 2 : null, ending_balance: i }),
    );
    expect(careerSummarize(trials).risk_band).toBe('Moderate');
  });

  it('handles a single trial', () => {
    const s = careerSummarize([syntheticTrial({ ending_balance: 42 })]);
    expect(s.metrics['ruin_probability']).toBe(0);
    expect(s.percentiles['ending_balance']).toEqual({ p10: 42, p50: 42, p90: 42 });
  });
});

describe('careerSummarize (integrated with careerSimulate)', () => {
  // Semi-deterministic setup: the failure path is fully deterministic
  // (ruin at month 4, ending balance exactly 1000); the success path has a
  // random triangular draw but can never ruin.
  const mixedVars: ResolvedCareerVariables = {
    current_monthly_income: 2000,
    new_income_estimate: { low: 10000, mode: 12000, high: 14000 },
    monthly_expenses: 1000,
    current_savings: 3000,
    success_probability: 0.5,
    transition_period_months: 2,
    time_horizon_months: 10,
    transition_monthly_income: 0,
    reentry_delay_months: { low: 4, mode: 4, high: 4 },
    income_volatility: 0,
  };

  function runTrials(vars: ResolvedCareerVariables, n: number, seed: number): TrialResult[] {
    const rng = mulberry32(seed);
    return Array.from({ length: n }, () => careerSimulate(vars, rng));
  }

  it('computes ruin metrics that match hand-derived math at p=0.5', () => {
    const s = careerSummarize(runTrials(mixedVars, 10_000, 21));
    // Failures ruin at month 4 deterministically; successes never ruin.
    expect(s.metrics['ruin_probability']).toBeGreaterThan(0.45);
    expect(s.metrics['ruin_probability']).toBeLessThan(0.55);
    expect(s.metrics['median_months_to_ruin']).toBe(4);
    // Failure ending balance: exactly 1000 in every failed trial.
    expect(s.metrics['mean_ending_balance_given_failure']).toBe(1000);
    // Success ending: 8*draw - 7000, mean over draws = 8*12000 - 7000 = 89000.
    // sd of the subset mean is ~93, so allow +/- 400 (over 4 sigma).
    expect(s.metrics['mean_ending_balance_given_success']).toBeGreaterThan(88_600);
    expect(s.metrics['mean_ending_balance_given_success']).toBeLessThan(89_400);
    // p10 falls inside the failure mass (50% of trials at exactly 1000).
    expect(s.percentiles['ending_balance']!.p10).toBe(1000);
    expect(s.risk_band).toBe('High');
  });

  it('is deterministic for the same seed', () => {
    expect(careerSummarize(runTrials(mixedVars, 5000, 33))).toEqual(careerSummarize(runTrials(mixedVars, 5000, 33)));
  });

  it('p=1 makes every trial succeed: no ruin, no failure mean', () => {
    const s = careerSummarize(runTrials({ ...mixedVars, success_probability: 1 }, 1000, 5));
    expect(s.metrics['ruin_probability']).toBe(0);
    expect(s.metrics['median_months_to_ruin']).toBeNull();
    expect(s.metrics['mean_ending_balance_given_failure']).toBeNull();
    expect(s.risk_band).toBe('Low');
  });

  it('p=0 makes every trial fail: certain ruin on this setup', () => {
    const s = careerSummarize(runTrials({ ...mixedVars, success_probability: 0 }, 1000, 5));
    expect(s.metrics['ruin_probability']).toBe(1);
    expect(s.metrics['mean_ending_balance_given_success']).toBeNull();
    expect(s.risk_band).toBe('High');
  });
});

describe('careerSummarize conditional ruin metrics', () => {
  it('computes ruin_probability_given_success and ruin_probability_given_failure', () => {
    const trials: TrialResult[] = [
      syntheticTrial({ success: true, ruined: false, ending_balance: 100 }),
      syntheticTrial({ success: true, ruined: true, months_to_ruin: 2, ending_balance: -50, min_balance: -80 }),
      syntheticTrial({ success: false, ruined: true, months_to_ruin: 3, ending_balance: -10, min_balance: -90 }),
      syntheticTrial({ success: false, ruined: false, ending_balance: 200 }),
    ];
    const s = careerSummarize(trials);
    expect(s.metrics['ruin_probability_given_success']).toBe(0.5);
    expect(s.metrics['ruin_probability_given_failure']).toBe(0.5);
  });

  it('returns null for conditional ruin when branch has zero trials', () => {
    const allSuccess: TrialResult[] = [
      syntheticTrial({ success: true, ruined: false, ending_balance: 100 }),
      syntheticTrial({ success: true, ruined: false, ending_balance: 200 }),
    ];
    const s = careerSummarize(allSuccess);
    expect(s.metrics['ruin_probability_given_failure']).toBeNull();
    expect(s.metrics['ruin_probability_given_success']).toBe(0);

    const allFailure: TrialResult[] = [
      syntheticTrial({ success: false, ruined: true, months_to_ruin: 2, ending_balance: -50, min_balance: -80 }),
      syntheticTrial({ success: false, ruined: true, months_to_ruin: 3, ending_balance: -10, min_balance: -90 }),
    ];
    const s2 = careerSummarize(allFailure);
    expect(s2.metrics['ruin_probability_given_success']).toBeNull();
    expect(s2.metrics['ruin_probability_given_failure']).toBe(1);
  });
});

describe('careerSummarize helper functions', () => {
  const testVars: ResolvedCareerVariables = {
    current_monthly_income: 5000,
    new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
    monthly_expenses: 3000,
    current_savings: 2000,
    success_probability: 0.7,
    transition_period_months: 2,
    time_horizon_months: 24,
    transition_monthly_income: 0,
    reentry_delay_months: { low: 1, mode: 3, high: 6 },
    income_volatility: 0.15,
  };

  it('computes stay_put_ending_balance correctly', () => {
    // savings + (income - expenses) * months = 2000 + (5000 - 3000) * 24 = 2000 + 48000 = 50000
    expect(computeStayPutEndingBalance(testVars)).toBe(50000);
  });

  it('computes probability_beats_staying_put correctly', () => {
    const trials: CareerTrial[] = [
      syntheticTrial({ ending_balance: 60000 }),
      syntheticTrial({ ending_balance: 40000 }),
      syntheticTrial({ ending_balance: 55000 }),
      syntheticTrial({ ending_balance: 30000 }),
    ];
    const stayPut = 50000;
    // 2 out of 4 beat 50000
    expect(computeProbabilityBeatsStayingPut(trials, stayPut)).toBe(0.5);
  });

  it('handles empty trials for probability_beats_staying_put', () => {
    expect(computeProbabilityBeatsStayingPut([], 50000)).toBe(0);
  });
});
