import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import type { TrialResult } from '../../src/core/types.js';
import {
  financialSimulate,
  type FinancialTrial,
  type ResolvedFinancialVariables,
} from '../../src/domains/financial/simulate.js';
import { financialSummarize, FINANCIAL_RISK_BANDS } from '../../src/domains/financial/summarize.js';

function syntheticTrial(overrides: Partial<FinancialTrial>): FinancialTrial {
  return {
    option_path: [100],
    alternative_path: [100],
    option_ending_value: 100,
    alternative_ending_value: 100,
    option_beats_alternative: false,
    underwater_at_liquidity_year: null,
    ...overrides,
  };
}

describe('financialSummarize (synthetic trials, exact math)', () => {
  it('computes beats and underwater probabilities and both percentile sets', () => {
    const trials: TrialResult[] = [
      syntheticTrial({ option_ending_value: 100, alternative_ending_value: 200, option_beats_alternative: false, underwater_at_liquidity_year: true }),
      syntheticTrial({ option_ending_value: 300, alternative_ending_value: 50, option_beats_alternative: true, underwater_at_liquidity_year: false }),
      syntheticTrial({ option_ending_value: 250, alternative_ending_value: 250, option_beats_alternative: false }),
      syntheticTrial({ option_ending_value: 90, alternative_ending_value: 90, option_beats_alternative: false }),
    ];
    const s = financialSummarize(trials);
    expect(s.metrics['probability_option_beats_alternative']).toBe(0.25);
    // Underwater over the trials where it is defined (2 of 4 here).
    expect(s.metrics['probability_underwater_at_liquidity_year']).toBe(0.5);
    // option endings [90, 100, 250, 300]; alternative endings [50, 90, 200, 250]
    expect(s.percentiles['option_ending_value']).toEqual({ p10: 93, p50: 175, p90: 285 });
    expect(s.percentiles['alternative_ending_value']).toEqual({ p10: 62, p50: 145, p90: 235 });
    expect(s.risk_band).toBe('Weak'); // 0.25 < 0.40
    expect(s.risk_bands).toEqual(FINANCIAL_RISK_BANDS);
  });

  it('returns null underwater probability when no liquidity year is set', () => {
    const s = financialSummarize([syntheticTrial({}), syntheticTrial({})]);
    expect(s.metrics['probability_underwater_at_liquidity_year']).toBeNull();
  });

  it('classifies Strong / Even / Weak bands at the boundaries', () => {
    const band = (beatsCount: number, total = 10): string | null => {
      const trials: TrialResult[] = Array.from({ length: total }, (_, i) =>
        syntheticTrial({ option_beats_alternative: i < beatsCount }),
      );
      return financialSummarize(trials).risk_band;
    };
    expect(band(10)).toBe('Strong');
    expect(band(6)).toBe('Strong'); // exactly 0.60
    expect(band(5)).toBe('Even'); // exactly 0.50
    expect(band(4)).toBe('Even'); // exactly 0.40
    expect(band(3)).toBe('Weak'); // 0.30
  });
});

describe('financialSummarize (integrated with financialSimulate)', () => {
  function runTrials(vars: ResolvedFinancialVariables, n: number, seed: number): TrialResult[] {
    const rng = mulberry32(seed);
    return Array.from({ length: n }, () => financialSimulate(vars, rng));
  }

  it('zero stdev and higher mean: beats probability is exactly 1', () => {
    const vars: ResolvedFinancialVariables = {
      initial_capital: 10_000,
      expected_annual_return: { mean: 0.5, stdev: 0 },
      alternative_return: { mean: 0.25, stdev: 0 },
      time_horizon_years: 3,
      monthly_contribution: 0,
      liquidity_need_year: null,
    };
    const s = financialSummarize(runTrials(vars, 500, 1));
    expect(s.metrics['probability_option_beats_alternative']).toBe(1);
    expect(s.risk_band).toBe('Strong');
    expect(s.percentiles['option_ending_value']).toEqual({ p10: 33_750, p50: 33_750, p90: 33_750 });
  });

  it('identical parameters at path_correlation = 1: beats probability is exactly 0 (common random numbers)', () => {
    const vars: ResolvedFinancialVariables = {
      initial_capital: 10_000,
      expected_annual_return: { mean: 0.08, stdev: 0.15 },
      alternative_return: { mean: 0.08, stdev: 0.15 },
      time_horizon_years: 5,
      monthly_contribution: 100,
      liquidity_need_year: null,
      path_correlation: 1,
    };
    const s = financialSummarize(runTrials(vars, 2000, 7));
    // At rho = 1 both paths share every draw, so identical parameters give
    // identical paths (0 beats). With the DEFAULT rho = 0 the paths are
    // independent and this lands near 0.5 instead — covered in
    // financial-correlation.test.ts.
    expect(s.metrics['probability_option_beats_alternative']).toBe(0);
    expect(s.percentiles['option_ending_value']).toEqual(s.percentiles['alternative_ending_value']);
  });

  it('sinking option with liquidity need: underwater probability is exactly 1', () => {
    const vars: ResolvedFinancialVariables = {
      initial_capital: 10_000,
      expected_annual_return: { mean: -0.5, stdev: 0 },
      alternative_return: { mean: -0.4, stdev: 0 },
      time_horizon_years: 3,
      monthly_contribution: 100,
      liquidity_need_year: 2,
    };
    const s = financialSummarize(runTrials(vars, 300, 3));
    expect(s.metrics['probability_underwater_at_liquidity_year']).toBe(1);
  });

  it('is deterministic for the same seed and sane for a random case', () => {
    const vars: ResolvedFinancialVariables = {
      initial_capital: 50_000,
      expected_annual_return: { mean: 0.08, stdev: 0.18 },
      alternative_return: { mean: 0.06, stdev: 0.12 },
      time_horizon_years: 10,
      monthly_contribution: 500,
      liquidity_need_year: null,
      path_correlation: 1,
    };
    const a = financialSummarize(runTrials(vars, 5000, 42));
    const b = financialSummarize(runTrials(vars, 5000, 42));
    expect(a).toEqual(b);
    const beats = a.metrics['probability_option_beats_alternative']!;
    expect(beats).toBeGreaterThan(0);
    expect(beats).toBeLessThan(1);
    // With equal stdev the higher-mean option must dominate in most trials.
    expect(beats).toBeGreaterThan(0.6);
  });
});
