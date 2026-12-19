import { describe, expect, it } from 'vitest';
import type { SimulationResults } from '../../src/core/types.js';
import { FINANCIAL_RISK_BANDS } from '../../src/domains/financial/summarize.js';
import { financialPersonas } from '../../src/domains/financial/personas.js';

function makeResults(overrides: {
  beats?: number | null;
  underwater?: number | null;
  optionP10?: number;
  optionP50?: number;
  optionP90?: number;
  altP10?: number;
  altP50?: number;
  altP90?: number;
  horizon?: number;
  riskBand?: string | null;
}): SimulationResults {
  return {
    domain: 'financial',
    trials: 10_000,
    seed: 42,
    variables: {
      initial_capital: 100_000,
      expected_annual_return: { mean: 0.08, stdev: 0.15 },
      alternative_return: { mean: 0.05, stdev: 0.12 },
      time_horizon_years: overrides.horizon ?? 10,
      monthly_contribution: 500,
      liquidity_need_year: 5,
      path_correlation: 0.7,
    },
    summary: {
      percentiles: {
        option_ending_value: {
          p10: overrides.optionP10 ?? 140_000,
          p50: overrides.optionP50 ?? 210_000,
          p90: overrides.optionP90 ?? 310_000,
        },
        alternative_ending_value: {
          p10: overrides.altP10 ?? 150_000,
          p50: overrides.altP50 ?? 200_000,
          p90: overrides.altP90 ?? 270_000,
        },
      },
      metrics: {
        probability_option_beats_alternative: overrides.beats ?? 0.62,
        probability_underwater_at_liquidity_year: overrides.underwater ?? 0.15,
      },
      risk_band: overrides.riskBand ?? 'Strong',
      risk_bands: FINANCIAL_RISK_BANDS,
    },
    subjective_inputs: ['expected_annual_return', 'alternative_return', 'path_correlation'],
    warnings: [],
    disclaimer: 'test',
  };
}

describe('financialPersonas (prompt factory)', () => {
  const personas = financialPersonas(makeResults({}));

  it('returns exactly the four required personas in order', () => {
    expect(personas.map((p) => p.name)).toEqual(['Optimist', 'Skeptic', 'Risk Manager', "Devil's Advocate"]);
  });

  it('every prompt is non-empty, cites the trial count, and bans invented numbers', () => {
    for (const persona of personas) {
      expect(persona.prompt.length).toBeGreaterThan(80);
      expect(persona.prompt).toContain('10,000');
      expect(/cite only|do not invent/i.test(persona.prompt)).toBe(true);
    }
  });

  it('Optimist quotes the upside figures', () => {
    const prompt = personas[0]!.prompt;
    expect(prompt).toContain('62.0%'); // beats probability
    expect(prompt).toContain('$210,000'); // option P50
    expect(prompt).toContain('$310,000'); // option P90
  });

  it('Skeptic quotes the alternative and the downside', () => {
    const prompt = personas[1]!.prompt;
    expect(prompt).toContain('38.0%'); // probability the option does NOT beat (1 - 0.62)
    expect(prompt).toContain('$200,000'); // alternative P50
    expect(prompt).toContain('$140,000'); // option P10
    expect(prompt).toContain('15.0%'); // underwater probability
  });

  it('Risk Manager quotes the underwater risk, both P10s, and the correlation assumption', () => {
    const prompt = personas[2]!.prompt;
    expect(prompt).toContain('15.0%');
    expect(prompt).toContain('$140,000');
    expect(prompt).toContain('$150,000');
    expect(prompt).toContain('Strong');
    expect(prompt).toContain('10'); // horizon in years
    expect(prompt).toContain('path correlation');
    expect(prompt).toContain('0.7'); // the assumed path_correlation
  });

  it("Devil's Advocate quotes both P50s and the beats probability", () => {
    const prompt = personas[3]!.prompt;
    expect(prompt).toContain('$210,000');
    expect(prompt).toContain('$200,000');
    expect(prompt).toContain('62.0%');
  });

  it('renders "not available" (never null/NaN) when underwater is unset', () => {
    const sparse = financialPersonas(makeResults({ underwater: null }));
    const joined = sparse.map((p) => p.prompt).join('\n');
    expect(joined).toContain('not available');
    expect(joined).not.toContain('null');
    expect(joined).not.toContain('NaN');
  });
});
