import { describe, expect, it } from 'vitest';
import type { SimulationResults } from '../../src/core/types.js';
import { CAREER_RISK_BANDS } from '../../src/domains/career/summarize.js';
import { careerPersonas } from '../../src/domains/career/personas.js';
import { runSimulation } from '../../src/core/monte-carlo.js';
import { careerPack } from '../../src/domains/career/index.js';

function makeResults(overrides: {
  ruinProbability?: number | null;
  medianMonths?: number | null;
  meanSuccess?: number | null;
  meanFailure?: number | null;
  p10?: number;
  p50?: number;
  p90?: number;
  successProbability?: number;
  riskBand?: string | null;
  stayPutEndingBalance?: number | null;
  probabilityBeatsStayingPut?: number | null;
}): SimulationResults {
  return {
    domain: 'career',
    trials: 10_000,
    seed: 42,
    variables: {
      current_monthly_income: 5000,
      new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
      monthly_expenses: 3000,
      current_savings: 2000,
      success_probability: overrides.successProbability ?? 0.7,
      transition_period_months: 2,
      time_horizon_months: 24,
      transition_monthly_income: 0,
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
      income_volatility: 0.15,
    },
    summary: {
      percentiles: {
        ending_balance: { p10: overrides.p10 ?? -1000, p50: overrides.p50 ?? 21000, p90: overrides.p90 ?? 45000 },
      },
      metrics: {
        ruin_probability: overrides.ruinProbability ?? 0.18,
        median_months_to_ruin: overrides.medianMonths ?? 6,
        mean_ending_balance_given_success: overrides.meanSuccess ?? 31200,
        mean_ending_balance_given_failure: overrides.meanFailure ?? -4500,
        stay_put_ending_balance: overrides.stayPutEndingBalance ?? 50000,
        probability_beats_staying_put: overrides.probabilityBeatsStayingPut ?? 0.62,
      },
      risk_band: overrides.riskBand ?? 'Moderate',
      risk_bands: CAREER_RISK_BANDS,
    },
    subjective_inputs: ['success_probability', 'new_income_estimate'],
    warnings: [],
    disclaimer: 'test',
  };
}

describe('careerPersonas (prompt factory)', () => {
  const results = makeResults({});
  const personas = careerPersonas(results);
  const names = personas.map((p) => p.name);

  it('returns exactly the four required personas in order', () => {
    expect(names).toEqual(['Optimist', 'Skeptic', 'Risk Manager', "Devil's Advocate"]);
  });

  it('every prompt is non-empty text that cites the trial count and bans invented numbers', () => {
    for (const persona of personas) {
      expect(persona.prompt.length).toBeGreaterThan(80);
      expect(persona.prompt).toContain('10,000');
      expect(/cite only|do not invent/i.test(persona.prompt)).toBe(true);
    }
  });

  it('Optimist quotes the upside figures, stay-put baseline, and labels the success probability an estimate', () => {
    const prompt = personas[0]!.prompt;
    expect(prompt).toContain('70.0%');
    expect(prompt).toContain('$31,200'); // mean ending balance given success
    expect(prompt).toContain('$45,000'); // P90
    expect(prompt).toContain('18.0%'); // honestly acknowledges ruin probability
    expect(prompt).toContain('estimate');
    expect(prompt).toContain('$50,000'); // stay-put ending balance
    expect(prompt).toContain('62.0%'); // probability beats staying put
  });

  it('Skeptic quotes the downside figures and stay-put baseline', () => {
    const prompt = personas[1]!.prompt;
    expect(prompt).toContain('18.0%'); // ruin probability
    expect(prompt).toContain('-$4,500'); // mean ending balance given failure
    expect(prompt).toContain('-$1,000'); // P10
    expect(prompt).toContain('median months to ruin: 6');
    expect(prompt).toContain('$50,000'); // stay-put ending balance
    expect(prompt).toContain('62.0%'); // probability beats staying put
  });

  it('Risk Manager quotes the risk band, ruin timing, and stay-put baseline', () => {
    const prompt = personas[2]!.prompt;
    expect(prompt).toContain('Moderate');
    expect(prompt).toContain('18.0%');
    expect(prompt).toContain('median months to ruin: 6');
    expect(prompt).toContain('-$1,000');
    expect(prompt).toContain('$50,000'); // stay-put ending balance
    expect(prompt).toContain('62.0%'); // probability beats staying put
  });

  it("Devil's Advocate quotes both conditional means, success probability, and stay-put baseline", () => {
    const prompt = personas[3]!.prompt;
    expect(prompt).toContain('$31,200');
    expect(prompt).toContain('-$4,500');
    expect(prompt).toContain('70.0%');
    expect(prompt).toContain('$50,000'); // stay-put ending balance
    expect(prompt).toContain('62.0%'); // probability beats staying put
  });

  it('renders "not available" (never null/NaN/undefined) for missing metrics', () => {
    const sparse = makeResults({
      medianMonths: null,
      meanFailure: null,
      meanSuccess: null,
      stayPutEndingBalance: null,
      probabilityBeatsStayingPut: null,
    });
    const prompts = careerPersonas(sparse).map((p) => p.prompt).join('\n');
    expect(prompts).toContain('not available');
    expect(prompts).not.toContain('null');
    expect(prompts).not.toContain('NaN');
    expect(prompts).not.toContain('undefined');
  });

  it('includes the "Never estimate a figure for a changed assumption" rule in all prompts', () => {
    for (const persona of personas) {
      expect(persona.prompt).toContain('Never estimate a figure for a changed assumption');
      expect(persona.prompt).toContain('Call run_simulation with the changed variables');
    }
  });

  it('Skeptic and Risk Manager quote ruin_probability_given_failure, render "not available" when null', () => {
    // p=1: no failures, ruin_given_failure is null
    const resultsP1 = runSimulation(careerPack, {
      current_monthly_income: 5000,
      new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
      monthly_expenses: 3000,
      current_savings: 2000,
      success_probability: 1,
      transition_period_months: 2,
    }, { trials: 100, seed: 1 });
    const personasP1 = careerPersonas(resultsP1);
    const skepticP1 = personasP1.find(p => p.name === 'Skeptic')!;
    const riskManagerP1 = personasP1.find(p => p.name === 'Risk Manager')!;
    expect(skepticP1.prompt).toContain('not available');
    expect(riskManagerP1.prompt).toContain('not available');

    // p=0.7: mixed, ruin_given_failure should be a percentage
    const resultsP7 = runSimulation(careerPack, {
      current_monthly_income: 5000,
      new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
      monthly_expenses: 3000,
      current_savings: 2000,
      success_probability: 0.7,
      transition_period_months: 2,
    }, { trials: 5000, seed: 1 });
    const personasP7 = careerPersonas(resultsP7);
    const skepticP7 = personasP7.find(p => p.name === 'Skeptic')!;
    const riskManagerP7 = personasP7.find(p => p.name === 'Risk Manager')!;
    expect(skepticP7.prompt).toMatch(/\d+\.\d%/); // e.g. "42.3%"
    expect(riskManagerP7.prompt).toMatch(/\d+\.\d%/);
  });
});
