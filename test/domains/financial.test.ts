import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import {
  financialSimulate,
  type ResolvedFinancialVariables,
} from '../../src/domains/financial/simulate.js';

/**
 * Deterministic setups use stdev = 0 (zero-variance normal) so every value
 * is exact and binary-friendly (growth factors 1.5, 1.25 are exactly
 * representable), allowing toBe assertions.
 */
const base: ResolvedFinancialVariables = {
  initial_capital: 1000,
  expected_annual_return: { mean: 0.5, stdev: 0 },
  alternative_return: { mean: 0.25, stdev: 0 },
  time_horizon_years: 3,
  monthly_contribution: 0,
  liquidity_need_year: null,
};

describe('financialSimulate (deterministic, zero stdev)', () => {
  it('compounds both paths exactly with zero stdev', () => {
    const trial = financialSimulate(base, mulberry32(1));
    // Option: 1000 -> 1500 -> 2250 -> 3375. Alternative: 1000 -> 1250 -> 1562.5 -> 1953.125.
    expect(trial.option_path).toEqual([1500, 2250, 3375]);
    expect(trial.alternative_path).toEqual([1250, 1562.5, 1953.125]);
    expect(trial.option_ending_value).toBe(3375);
    expect(trial.alternative_ending_value).toBe(1953.125);
    expect(trial.option_beats_alternative).toBe(true);
    expect(trial.underwater_at_liquidity_year).toBeNull();
  });

  it('deposits contributions at the start of each year on both paths', () => {
    const trial = financialSimulate(
      { ...base, alternative_return: { mean: 0.5, stdev: 0 }, monthly_contribution: 50, time_horizon_years: 2 },
      mulberry32(2),
    );
    // (1000 + 600) * 1.5 = 2400; (2400 + 600) * 1.5 = 4500 on both paths.
    expect(trial.option_path).toEqual([2400, 4500]);
    expect(trial.alternative_path).toEqual([2400, 4500]);
    expect(trial.option_beats_alternative).toBe(false); // exact tie is NOT a beat
  });

  it('clamps returns at -100% (value can never go negative)', () => {
    const clamped = financialSimulate(
      { ...base, expected_annual_return: { mean: -5, stdev: 0 }, alternative_return: { mean: -1, stdev: 0 }, initial_capital: 10_000 },
      mulberry32(3),
    );
    expect(clamped.option_path).toEqual([0, 0, 0]);
    expect(clamped.alternative_path).toEqual([0, 0, 0]);
  });

  it('underwater: option value at the liquidity year below all capital contributed by then', () => {
    const sinking = financialSimulate(
      {
        ...base,
        initial_capital: 10_000,
        expected_annual_return: { mean: -0.5, stdev: 0 },
        monthly_contribution: 100,
        liquidity_need_year: 2,
      },
      mulberry32(4),
    );
    // y1: (10000+1200)*0.5 = 5600; y2: (5600+1200)*0.5 = 3400.
    // Contributed by end of y2: 10000 + 2400 = 12400. 3400 < 12400 -> underwater.
    expect(sinking.option_path).toEqual([5600, 3400, 2300]);
    expect(sinking.underwater_at_liquidity_year).toBe(true);

    const rising = financialSimulate(
      {
        ...base,
        initial_capital: 10_000,
        expected_annual_return: { mean: 0.5, stdev: 0 },
        monthly_contribution: 100,
        liquidity_need_year: 2,
      },
      mulberry32(5),
    );
    // y1: 11200*1.5 = 16800; y2: (16800+1200)*1.5 = 27000 > 12400.
    expect(rising.underwater_at_liquidity_year).toBe(false);
  });
});

describe('financialSimulate (random draws)', () => {
  it('at path_correlation = 1 both paths use the SAME normal draw (common random numbers)', () => {
    const vars: ResolvedFinancialVariables = {
      ...base,
      expected_annual_return: { mean: 0.08, stdev: 0.15 },
      alternative_return: { mean: 0.08, stdev: 0.15 },
      path_correlation: 1,
    };
    for (let seed = 1; seed <= 500; seed++) {
      const trial = financialSimulate(vars, mulberry32(seed));
      expect(trial.option_path).toEqual(trial.alternative_path);
      expect(trial.option_beats_alternative).toBe(false); // identical paths: strict > is false
    }
  });

  it('a higher mean with equal stdev strictly dominates at every trial (path_correlation = 1)', () => {
    // Per-trial dominance is a common-draws property: with shared shocks the
    // return spread is constant. With independent draws (rho = 0) the higher
    // mean dominates only on average — see financial-correlation.test.ts.
    const vars: ResolvedFinancialVariables = {
      ...base,
      expected_annual_return: { mean: 0.1, stdev: 0.15 },
      alternative_return: { mean: 0.05, stdev: 0.15 },
      time_horizon_years: 3,
      path_correlation: 1,
    };
    for (let seed = 1; seed <= 1000; seed++) {
      const trial = financialSimulate(vars, mulberry32(seed));
      expect(trial.option_beats_alternative, `seed ${seed}`).toBe(true);
    }
  });

  it('produces varied outcomes with positive stdev and records full paths', () => {
    const vars: ResolvedFinancialVariables = {
      ...base,
      expected_annual_return: { mean: 0.08, stdev: 0.2 },
      alternative_return: { mean: 0.06, stdev: 0.2 },
      time_horizon_years: 10,
    };
    const endings = new Set<number>();
    for (const seed of [11, 22, 33, 44, 55, 66]) {
      const trial = financialSimulate(vars, mulberry32(seed));
      expect(trial.option_path.length).toBe(10);
      expect(trial.alternative_path.length).toBe(10);
      endings.add(trial.option_ending_value);
    }
    expect(endings.size).toBe(6);
  });

  it('is deterministic for a fixed seed', () => {
    const vars: ResolvedFinancialVariables = {
      ...base,
      expected_annual_return: { mean: 0.08, stdev: 0.15 },
      alternative_return: { mean: 0.05, stdev: 0.12 },
    };
    expect(financialSimulate(vars, mulberry32(77))).toEqual(financialSimulate(vars, mulberry32(77)));
  });

  it('consumes exactly four uniforms per year', () => {
    // Two normals per year since the correlation fix: the option's z and the
    // alternative's independent z' (see DECISIONS.md); each normal consumes
    // two uniforms. The count is the same at every path_correlation value.
    const used = mulberry32(9);
    financialSimulate({ ...base, time_horizon_years: 4 }, used);
    const fresh = mulberry32(9);
    for (let i = 0; i < 16; i++) fresh();
    expect(used()).toBe(fresh());
  });

  it('never produces negative values (clamp guarantees non-negative wealth)', () => {
    const vars: ResolvedFinancialVariables = {
      ...base,
      expected_annual_return: { mean: -0.3, stdev: 2 },
      alternative_return: { mean: -0.2, stdev: 1.5 },
      monthly_contribution: 0,
    };
    for (const seed of [1, 2, 3, 4, 5]) {
      const trial = financialSimulate(vars, mulberry32(seed));
      for (const v of [...trial.option_path, ...trial.alternative_path]) {
        expect(v).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
