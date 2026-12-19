import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import { careerSimulate, type ResolvedCareerVariables } from '../../src/domains/career/simulate.js';

/**
 * Deterministic setups: success_probability of 0 or 1 makes the Bernoulli
 * draw deterministic, and a degenerate triangular (low == mode == high)
 * makes the income draw deterministic — so balances are exact integers
 * and can be asserted with toBe.
 */
const base: ResolvedCareerVariables = {
  current_monthly_income: 5000,
  new_income_estimate: { low: 8000, mode: 8000, high: 8000 },
  monthly_expenses: 3000,
  current_savings: 5000,
  success_probability: 1,
  transition_period_months: 2,
  time_horizon_months: 6,
  transition_monthly_income: 1000,
  reentry_delay_months: { low: 3, mode: 3, high: 3 },
  income_volatility: 0,
};

describe('careerSimulate (deterministic cases)', () => {
  it('success path: transition income, then new income', () => {
    const trial = careerSimulate(base, mulberry32(1));
    // Months 1-2: +1000 - 3000 = -2000/mo -> 5000 -> 1000
    // Months 3-6 (success, income 8000): +5000/mo -> 21000
    expect(trial.success).toBe(true);
    expect(trial.new_income).toBe(8000);
    expect(trial.reentry_delay).toBe(3);
    expect(trial.ending_balance).toBe(21000);
    expect(trial.min_balance).toBe(1000);
    expect(trial.ruined).toBe(false);
    expect(trial.months_to_ruin).toBeNull();
  });

  it('failure path: zero income during re-entry, then current income', () => {
    const vars = { ...base, success_probability: 0 };
    const trial = careerSimulate(vars, mulberry32(1));
    // Months 1-2: 5000 -> 1000. Months 3-5 (reentry, income 0): -3000/mo
    // -> m3: -2000 (first month below zero), m4: -5000, m5: -8000.
    // Month 6 (current income 5000): -8000 + 5000 - 3000 = -6000.
    expect(trial.success).toBe(false);
    expect(trial.reentry_delay).toBe(3);
    expect(trial.ruined).toBe(true);
    expect(trial.months_to_ruin).toBe(3);
    expect(trial.min_balance).toBe(-8000);
    expect(trial.ending_balance).toBe(-6000);
  });

  it('zero transition period: new path starts in month 1', () => {
    const success = careerSimulate(
      { ...base, transition_period_months: 0, time_horizon_months: 1 },
      mulberry32(2),
    );
    expect(success.ending_balance).toBe(5000 + 8000 - 3000);
    expect(success.ruined).toBe(false);

    const failure = careerSimulate(
      { ...base, success_probability: 0, transition_period_months: 0, time_horizon_months: 1 },
      mulberry32(2),
    );
    // Failure with zero transition: income 0 during reentry -> 5000 + 0 - 3000 = 2000? No:
    // expenses 3000 with savings 5000 -> 2000. Not ruined. Use tighter setup below.
    expect(failure.ending_balance).toBe(2000);
  });

  it('balance exactly zero is NOT ruin (ruin means strictly below zero)', () => {
    const trial = careerSimulate(
      {
        ...base,
        current_savings: 2000,
        monthly_expenses: 2000,
        transition_period_months: 10, // covers the horizon
        time_horizon_months: 1,
        transition_monthly_income: 0,
      },
      mulberry32(3),
    );
    expect(trial.ending_balance).toBe(0);
    expect(trial.min_balance).toBe(0);
    expect(trial.ruined).toBe(false);
    expect(trial.months_to_ruin).toBeNull();
  });

  it('months_to_ruin records the FIRST month below zero', () => {
    const trial = careerSimulate(
      {
        ...base,
        current_savings: 1000,
        monthly_expenses: 500,
        transition_period_months: 10, // income 0 throughout the horizon
        transition_monthly_income: 0,
        time_horizon_months: 3,
      },
      mulberry32(4),
    );
    // m1: 500 (not ruin), m2: 0 (not ruin), m3: -500 (ruin).
    expect(trial.months_to_ruin).toBe(3);
    expect(trial.ruined).toBe(true);
    expect(trial.min_balance).toBe(-500);
  });

  it('transition longer than the horizon: transition income all the way', () => {
    const trial = careerSimulate(
      {
        ...base,
        transition_period_months: 12,
        transition_monthly_income: 2000,
        time_horizon_months: 3,
        monthly_expenses: 1000,
      },
      mulberry32(5),
    );
    expect(trial.ending_balance).toBe(8000); // 5000 + 3 * (2000 - 1000)
    expect(trial.ruined).toBe(false);
  });

  it('success draw still happens even when the horizon never reaches the new path', () => {
    const trial = careerSimulate(
      {
        ...base,
        success_probability: 1,
        transition_period_months: 12,
        time_horizon_months: 3,
      },
      mulberry32(6),
    );
    expect(trial.success).toBe(true);
    expect(trial.new_income).toBe(8000);
    expect(trial.reentry_delay).toBe(3);
  });
});

describe('careerSimulate (random cases)', () => {
  it('draws new income from the triangular range when success', () => {
    const vars = {
      ...base,
      new_income_estimate: { low: 5000, mode: 8000, high: 10000 },
      transition_period_months: 0,
      time_horizon_months: 1,
      monthly_expenses: 0,
      current_savings: 10000,
    };
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const trial = careerSimulate(vars, mulberry32(seed));
      expect(trial.success).toBe(true);
      expect(trial.new_income).toBeGreaterThanOrEqual(5000);
      expect(trial.new_income).toBeLessThanOrEqual(10000);
      expect(trial.ending_balance).toBe(10000 + trial.new_income);
    }
  });

  it('draws reentry_delay from the triangular range when failure', () => {
    const vars = {
      ...base,
      success_probability: 0,
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
      transition_period_months: 0,
      time_horizon_months: 1,
      monthly_expenses: 0,
      current_savings: 10000,
    };
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const trial = careerSimulate(vars, mulberry32(seed));
      expect(trial.success).toBe(false);
      expect(trial.reentry_delay).toBeGreaterThanOrEqual(1);
      expect(trial.reentry_delay).toBeLessThanOrEqual(6);
    }
  });

  it('is deterministic for a fixed seed', () => {
    const vars = {
      ...base,
      success_probability: 0.7,
      new_income_estimate: { low: 6000, mode: 8000, high: 11000 },
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
    };
    const a = careerSimulate(vars, mulberry32(42));
    const b = careerSimulate(vars, mulberry32(42));
    expect(a).toEqual(b);
  });

  it('consumes exactly three uniforms per trial (non-degenerate triangulars) when income_volatility = 0', () => {
    const vars = {
      ...base,
      success_probability: 0.7,
      new_income_estimate: { low: 6000, mode: 8000, high: 11000 },
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
      income_volatility: 0,
    };
    const used = mulberry32(9);
    careerSimulate(vars, used);
    const fresh = mulberry32(9);
    fresh(); // bernoulli
    fresh(); // new_income triangular
    fresh(); // reentry_delay triangular
    expect(used()).toBe(fresh());
  });

  it('consumes volatility normals per month on success path when income_volatility > 0', () => {
    const vars = {
      ...base,
      success_probability: 1,
      new_income_estimate: { low: 6000, mode: 8000, high: 11000 },
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
      income_volatility: 0.15,
      transition_period_months: 0,
      time_horizon_months: 1,
    };
    const used = mulberry32(10);
    careerSimulate(vars, used);
    const fresh = mulberry32(10);
    fresh(); // bernoulli
    fresh(); // new_income triangular
    fresh(); // reentry_delay triangular
    fresh(); // standardNormal (2 uniforms)
    fresh();
    expect(used()).toBe(fresh());
  });

  it('produces a mix of successes and failures at p = 0.5', () => {
    const vars = { ...base, success_probability: 0.5 };
    let successes = 0;
    const n = 5000;
    for (let i = 0; i < n; i++) {
      if (careerSimulate(vars, mulberry32(1000 + i)).success) successes++;
    }
    // Each trial uses a fresh seed, so this samples independent Bernoullis.
    expect(Math.abs(successes / n - 0.5)).toBeLessThan(0.03);
  });

  it('income_volatility applies mean-preserving noise on success path', () => {
    const vars = {
      ...base,
      success_probability: 1,
      new_income_estimate: { low: 8000, mode: 8000, high: 8000 },
      transition_period_months: 0,
      time_horizon_months: 12,
      monthly_expenses: 0,
      current_savings: 0,
      income_volatility: 0.2,
    };
    let sumIncome = 0;
    const n = 10000;
    for (let i = 0; i < n; i++) {
      const trial = careerSimulate(vars, mulberry32(2000 + i));
      // The base income is 8000, with volatility the monthly income varies
      // The ending balance is the sum of 12 monthly incomes
      sumIncome += trial.ending_balance;
    }
    // Expected monthly income is 8000 (mean-preserving), so expected total = 12 * 8000 = 96000
    expect(Math.abs(sumIncome / n - 96000) / 96000).toBeLessThan(0.05);
  });

  it('income_volatility floors at 0 (no negative income)', () => {
    const vars = {
      ...base,
      success_probability: 1,
      new_income_estimate: { low: 1000, mode: 1000, high: 1000 },
      transition_period_months: 0,
      time_horizon_months: 1,
      monthly_expenses: 0,
      current_savings: 0,
      income_volatility: 10, // very high volatility
    };
    for (let i = 0; i < 100; i++) {
      const trial = careerSimulate(vars, mulberry32(3000 + i));
      // Income should never be negative
      expect(trial.ending_balance).toBeGreaterThanOrEqual(0);
    }
  });

  it('samples integer reentry_delay with Math.round, mean near (low+mode+high)/3', () => {
    const vars = { ...base, success_probability: 0, reentry_delay_months: { low: 1, mode: 3, high: 6 } };
    let sum = 0,
      max = 0;
    for (let i = 0; i < 10000; i++) {
      const trial = careerSimulate(vars, mulberry32(1000 + i));
      sum += trial.reentry_delay;
      max = Math.max(max, trial.reentry_delay);
    }
    expect(sum / 10000).toBeCloseTo((1 + 3 + 6) / 3, 1); // mean ≈ 3.33
    expect(max).toBe(6); // high is reachable
  });

  it('reentry_delay is always an integer (Math.round applied at sampling site)', () => {
    const vars = { ...base, success_probability: 0, reentry_delay_months: { low: 1, mode: 3, high: 6 } };
    for (let i = 0; i < 100; i++) {
      const trial = careerSimulate(vars, mulberry32(2000 + i));
      expect(Number.isInteger(trial.reentry_delay)).toBe(true);
    }
  });

  it('behavioral test: degenerate delay 2.7 rounds to 3, not truncated to 2', () => {
    const vars = {
      current_monthly_income: 5000,
      new_income_estimate: { low: 8000, mode: 8000, high: 8000 },
      monthly_expenses: 3000,
      current_savings: 15000,
      success_probability: 0,
      transition_period_months: 3,
      time_horizon_months: 24,
      transition_monthly_income: 0,
      reentry_delay_months: { low: 2.7, mode: 2.7, high: 2.7 }, // degenerate at 2.7
      income_volatility: 0,
    };
    const trial = careerSimulate(vars, mulberry32(999));
    // With Math.round: delay=3 -> 3 transition + 3 reentry = 6 months at 0 income
    // Savings 15000 - 6*3000 = -3000, then 18 months * 2000 = +36000 -> ending = 33000
    // With truncation (old): delay=2 -> 5 months at 0 income -> 15000 - 15000 = 0, then 19*2000 = 38000
    expect(trial.reentry_delay).toBe(3);
    expect(trial.ending_balance).toBe(33000);
  });
});
