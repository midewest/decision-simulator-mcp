import { describe, expect, it } from 'vitest';
import { getDomainPack } from '../../src/domains/registry.js';
import { runSimulation } from '../../src/core/monte-carlo.js';
import { runSweep } from '../../src/core/sensitivity.js';
import { validatePackInput } from '../../src/core/validation.js';
import { financialPack } from '../../src/domains/financial/index.js';

const validFinancialInput = {
  initial_capital: 100_000,
  expected_annual_return: { mean: 0.08, stdev: 0.15 },
  alternative_return: { mean: 0.05, stdev: 0.12 },
  time_horizon_years: 10,
};

describe('financial pack registration and schema', () => {
  it('is registered under the name "financial"', () => {
    expect(getDomainPack('financial')).toBe(financialPack);
    expect(financialPack.name).toBe('financial');
    expect(financialPack.description.length).toBeGreaterThan(20);
  });

  it('declares exactly the seven variables (six specified + path_correlation)', () => {
    const byName = new Map(financialPack.schema.fields.map((f) => [f.name, f]));
    expect([...byName.keys()].sort()).toEqual(
      [
        'alternative_return',
        'expected_annual_return',
        'initial_capital',
        'liquidity_need_year',
        'monthly_contribution',
        'path_correlation',
        'time_horizon_years',
      ].sort(),
    );
    expect(byName.get('initial_capital')).toMatchObject({ type: 'number', required: true, minExclusive: 0 });
    expect(byName.get('expected_annual_return')).toMatchObject({ type: 'normal', required: true, subjective: true });
    expect(byName.get('alternative_return')).toMatchObject({ type: 'normal', required: true, subjective: true });
    expect(byName.get('time_horizon_years')).toMatchObject({ type: 'integer', required: true, min: 1 });
    expect(byName.get('monthly_contribution')).toMatchObject({ type: 'number', required: false, min: 0, default: 0 });
    expect(byName.get('liquidity_need_year')).toMatchObject({
      type: 'integer',
      required: false,
      min: 1,
      maxField: 'time_horizon_years',
      default: null,
    });
    expect(byName.get('path_correlation')).toMatchObject({
      type: 'number',
      required: false,
      min: -1,
      max: 1,
      default: 0,
      subjective: true,
    });
  });

  it('flags exactly the subjective inputs', () => {
    const subjective = financialPack.schema.fields.filter((f) => f.subjective).map((f) => f.name).sort();
    expect(subjective).toEqual(['alternative_return', 'expected_annual_return', 'path_correlation']);
  });
});

describe('financial pack validation', () => {
  it('rejects liquidity_need_year greater than the horizon (cross-field rule)', () => {
    const report = validatePackInput(financialPack, { ...validFinancialInput, liquidity_need_year: 11 });
    expect(report.valid).toBe(false);
    const liquidity = report.fields.find((f) => f.field === 'liquidity_need_year');
    expect(liquidity?.status).toBe('error');
    expect(liquidity?.messages.join(' ')).toContain('time_horizon_years');
  });

  it('accepts liquidity_need_year equal to the horizon', () => {
    expect(validatePackInput(financialPack, { ...validFinancialInput, liquidity_need_year: 10 }).valid).toBe(true);
  });

  it('rejects non-positive initial capital', () => {
    expect(validatePackInput(financialPack, { ...validFinancialInput, initial_capital: 0 }).valid).toBe(false);
    expect(validatePackInput(financialPack, { ...validFinancialInput, initial_capital: -5 }).valid).toBe(false);
  });

  it('rejects negative stdev and invalid horizons', () => {
    expect(
      validatePackInput(financialPack, { ...validFinancialInput, expected_annual_return: { mean: 0.08, stdev: -0.1 } })
        .valid,
    ).toBe(false);
    expect(validatePackInput(financialPack, { ...validFinancialInput, time_horizon_years: 0 }).valid).toBe(false);
    expect(validatePackInput(financialPack, { ...validFinancialInput, liquidity_need_year: 0 }).valid).toBe(false);
  });

  it('applies the documented defaults and coerces numeric strings', () => {
    const report = validatePackInput(financialPack, {
      ...validFinancialInput,
      initial_capital: '100000',
    });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables).toMatchObject({
      initial_capital: 100_000,
      monthly_contribution: 0,
      liquidity_need_year: null,
      path_correlation: 0,
    });
  });

  it('warns when a mean return sits below -100% (clamped to total loss)', () => {
    const report = validatePackInput(financialPack, {
      ...validFinancialInput,
      expected_annual_return: { mean: -1.5, stdev: 0.1 },
    });
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.field === 'expected_annual_return' && /-100%/.test(w.message))).toBe(true);
  });
});

describe('financial pack through the core runners', () => {
  it('runs a full simulation with the documented output shape', () => {
    const results = runSimulation(financialPack, validFinancialInput, { trials: 3000, seed: 17 });
    expect(results.domain).toBe('financial');
    expect([...results.subjective_inputs].sort()).toEqual([
      'alternative_return',
      'expected_annual_return',
      'path_correlation',
    ]);
    expect(results.summary.metrics['probability_option_beats_alternative']).toBeGreaterThanOrEqual(0);
    expect(results.summary.metrics['probability_option_beats_alternative']).toBeLessThanOrEqual(1);
    expect(results.summary.metrics['probability_underwater_at_liquidity_year']).toBeNull(); // no liquidity year set
    expect(results.summary.percentiles['option_ending_value']).toBeDefined();
    expect(results.summary.percentiles['alternative_ending_value']).toBeDefined();
    expect(results.disclaimer).toContain('simplified decision-support model');
    expect(results).toEqual(runSimulation(financialPack, validFinancialInput, { trials: 3000, seed: 17 }));
  });

  it('produces four personas wired to real results', () => {
    const results = runSimulation(financialPack, validFinancialInput, { trials: 2000, seed: 3 });
    const personas = financialPack.debatePersonas(results);
    expect(personas.map((p) => p.name)).toEqual(['Optimist', 'Skeptic', 'Risk Manager', "Devil's Advocate"]);
  });

  it('sensitivity: with equal stdev, a higher mean, and path_correlation = 1, beats probability is exactly 1 everywhere', () => {
    // Per-step exact dominance is a common-draws (rho = 1) property; the
    // default rho = 0 gives independent shocks and a lower, rho-dependent
    // curve (see financial-correlation.test.ts for the rho sweep).
    const sweep = runSweep(
      financialPack,
      {
        ...validFinancialInput,
        alternative_return: { mean: 0.05, stdev: 0.15 },
        path_correlation: 1,
      },
      'monthly_contribution',
      { min: 0, max: 2000 },
      { steps: 6, seed: 23 },
    );
    expect(sweep.metric).toBe('probability_option_beats_alternative');
    expect(sweep.curve.length).toBe(6);
    for (const point of sweep.curve) {
      expect(point.metric).toBe(1);
    }
  });
});
