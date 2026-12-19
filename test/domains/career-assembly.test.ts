import { describe, expect, it } from 'vitest';
import { getDomainPack } from '../../src/domains/registry.js';
import { runSimulation } from '../../src/core/monte-carlo.js';
import { runSweep } from '../../src/core/sensitivity.js';
import { validatePackInput } from '../../src/core/validation.js';
import { careerPack } from '../../src/domains/career/index.js';

const validCareerInput = {
  current_monthly_income: 5000,
  new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
  monthly_expenses: 3000,
  current_savings: 2000,
  success_probability: 0.7,
  transition_period_months: 2,
};

describe('career pack registration and schema', () => {
  it('is registered under the name "career"', () => {
    expect(getDomainPack('career')).toBe(careerPack);
    expect(careerPack.name).toBe('career');
    expect(careerPack.description.length).toBeGreaterThan(20);
  });

  it('declares exactly the ten specified variables with correct required flags and defaults', () => {
    const byName = new Map(careerPack.schema.fields.map((f) => [f.name, f]));
    expect([...byName.keys()].sort()).toEqual(
      [
        'current_monthly_income',
        'current_savings',
        'income_volatility',
        'monthly_expenses',
        'new_income_estimate',
        'reentry_delay_months',
        'success_probability',
        'time_horizon_months',
        'transition_monthly_income',
        'transition_period_months',
      ].sort(),
    );
    expect(byName.get('current_monthly_income')).toMatchObject({ type: 'number', required: true, min: 0 });
    expect(byName.get('new_income_estimate')).toMatchObject({ type: 'triangular', required: true, subjective: true });
    expect(byName.get('monthly_expenses')).toMatchObject({ type: 'number', required: true, min: 0 });
    expect(byName.get('current_savings')).toMatchObject({ type: 'number', required: true, min: 0 });
    expect(byName.get('success_probability')).toMatchObject({ type: 'probability', required: true, subjective: true });
    expect(byName.get('transition_period_months')).toMatchObject({ type: 'integer', required: true, min: 0 });
    expect(byName.get('time_horizon_months')).toMatchObject({
      type: 'integer',
      required: false,
      min: 1,
      default: 24,
    });
    expect(byName.get('transition_monthly_income')).toMatchObject({
      type: 'number',
      required: false,
      min: 0,
      default: 0,
    });
    expect(byName.get('reentry_delay_months')).toMatchObject({
      type: 'triangular',
      required: false,
      default: { low: 1, mode: 3, high: 6 },
    });
    expect(byName.get('income_volatility')).toMatchObject({
      type: 'number',
      required: false,
      min: 0,
      max: 1,
      default: 0.15,
    });
  });

  it('flags exactly the subjective inputs', () => {
    const subjective = careerPack.schema.fields.filter((f) => f.subjective).map((f) => f.name).sort();
    expect(subjective).toEqual(['new_income_estimate', 'success_probability']);
  });
});

describe('career pack validation', () => {
  it('rejects low > mode in the income estimate', () => {
    const report = validatePackInput(careerPack, {
      ...validCareerInput,
      new_income_estimate: { low: 9000, mode: 5000, high: 12000 },
    });
    expect(report.valid).toBe(false);
  });

  it('rejects negative amounts', () => {
    for (const field of ['current_monthly_income', 'monthly_expenses', 'current_savings', 'transition_monthly_income']) {
      const report = validatePackInput(careerPack, { ...validCareerInput, [field]: -1 });
      expect(report.valid, field).toBe(false);
    }
  });

  it('rejects probabilities outside [0, 1]', () => {
    for (const bad of [-0.1, 1.5]) {
      expect(validatePackInput(careerPack, { ...validCareerInput, success_probability: bad }).valid).toBe(false);
    }
  });

  it('rejects invalid horizons and transition periods', () => {
    expect(validatePackInput(careerPack, { ...validCareerInput, time_horizon_months: 0 }).valid).toBe(false);
    expect(validatePackInput(careerPack, { ...validCareerInput, transition_period_months: -1 }).valid).toBe(false);
  });

  it('rejects invalid reentry_delay_months (low > mode or mode > high)', () => {
    // low > mode
    expect(validatePackInput(careerPack, { ...validCareerInput, reentry_delay_months: { low: 5, mode: 3, high: 6 } }).valid).toBe(false);
    // mode > high
    expect(validatePackInput(careerPack, { ...validCareerInput, reentry_delay_months: { low: 1, mode: 5, high: 4 } }).valid).toBe(false);
  });

  it('rejects invalid income_volatility', () => {
    expect(validatePackInput(careerPack, { ...validCareerInput, income_volatility: -0.1 }).valid).toBe(false);
    expect(validatePackInput(careerPack, { ...validCareerInput, income_volatility: 1.1 }).valid).toBe(false);
  });

  it('applies the documented defaults for optional fields', () => {
    const report = validatePackInput(careerPack, validCareerInput);
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables).toMatchObject({
      time_horizon_months: 24,
      transition_monthly_income: 0,
      reentry_delay_months: { low: 1, mode: 3, high: 6 },
      income_volatility: 0.15,
    });
  });

  it('emits soft review warnings for degenerate-but-valid setups', () => {
    const longTransition = validatePackInput(careerPack, {
      ...validCareerInput,
      transition_period_months: 30, // > default horizon of 24
    });
    expect(longTransition.warnings.some((w) => w.field === 'transition_period_months' && /entire horizon/.test(w.message))).toBe(true);

    const certain = validatePackInput(careerPack, { ...validCareerInput, success_probability: 1 });
    expect(certain.warnings.some((w) => w.field === 'success_probability' && /degenerate/.test(w.message))).toBe(true);

    const zeroTransition = validatePackInput(careerPack, { ...validCareerInput, transition_period_months: 0 });
    expect(zeroTransition.warnings.some((w) => w.field === 'transition_period_months' && /month 1/.test(w.message))).toBe(true);

    const highVolatility = validatePackInput(careerPack, { ...validCareerInput, income_volatility: 0.6 });
    expect(highVolatility.warnings.some((w) => w.field === 'income_volatility' && /high income_volatility/.test(w.message))).toBe(true);
  });
});

describe('career pack through the core runners', () => {
  it('runs a full simulation with the documented output shape', () => {
    const results = runSimulation(careerPack, validCareerInput, { trials: 5000, seed: 11 });
    expect(results.domain).toBe('career');
    expect([...results.subjective_inputs].sort()).toEqual(['new_income_estimate', 'success_probability']);
    expect(results.summary.metrics['ruin_probability']).toBeGreaterThanOrEqual(0);
    expect(results.summary.metrics['ruin_probability']).toBeLessThanOrEqual(1);
    expect(results.summary.percentiles['ending_balance']).toBeDefined();
    expect(results.summary.risk_band).toBeTruthy();
    expect(results.disclaimer).toContain('simplified decision-support model');
    // Determinism through the full stack.
    expect(results).toEqual(runSimulation(careerPack, validCareerInput, { trials: 5000, seed: 11 }));
  });

  it('produces four personas wired to real results', () => {
    const results = runSimulation(careerPack, validCareerInput, { trials: 2000, seed: 3 });
    const personas = careerPack.debatePersonas(results);
    expect(personas.map((p) => p.name)).toEqual(['Optimist', 'Skeptic', 'Risk Manager', "Devil's Advocate"]);
  });

  it('produces stay_put_ending_balance and probability_beats_staying_put metrics', () => {
    const results = runSimulation(careerPack, validCareerInput, { trials: 5000, seed: 11 });
    expect(results.summary.metrics['stay_put_ending_balance']).toBeGreaterThan(0);
    expect(results.summary.metrics['probability_beats_staying_put']).toBeGreaterThanOrEqual(0);
    expect(results.summary.metrics['probability_beats_staying_put']).toBeLessThanOrEqual(1);
  });

  it('sweeps monthly_expenses: ruin probability is non-decreasing', () => {
    const sweep = runSweep(careerPack, validCareerInput, 'monthly_expenses', { min: 1000, max: 4000 }, { steps: 8, seed: 5 });
    expect(sweep.metric).toBe('ruin_probability');
    for (let i = 1; i < sweep.curve.length; i++) {
      expect(sweep.curve[i]!.metric).toBeGreaterThanOrEqual(sweep.curve[i - 1]!.metric!);
    }
  });

  it('sweeps success_probability: ruin probability is non-increasing when the new path dominates', () => {
    const sweep = runSweep(careerPack, validCareerInput, 'success_probability', { min: 0, max: 1 }, { steps: 11, seed: 7 });
    for (let i = 1; i < sweep.curve.length; i++) {
      expect(sweep.curve[i]!.metric).toBeLessThanOrEqual(sweep.curve[i - 1]!.metric!);
    }
  });

  it('sweeps current_savings: ruin probability is non-increasing', () => {
    const sweep = runSweep(careerPack, validCareerInput, 'current_savings', { min: 0, max: 10_000 }, { steps: 6, seed: 9 });
    for (let i = 1; i < sweep.curve.length; i++) {
      expect(sweep.curve[i]!.metric).toBeLessThanOrEqual(sweep.curve[i - 1]!.metric!);
    }
  });

  it('sweeps income_volatility: ruin probability is non-decreasing', () => {
    const sweep = runSweep(careerPack, validCareerInput, 'income_volatility', { min: 0, max: 0.5 }, { steps: 6, seed: 11 });
    expect(sweep.metric).toBe('ruin_probability');
    for (let i = 1; i < sweep.curve.length; i++) {
      expect(sweep.curve[i]!.metric).toBeGreaterThanOrEqual(sweep.curve[i - 1]!.metric!);
    }
  });

  it('sweeps current_savings 12k-24k: ruin probability non-increasing, >=4 distinct values, max step <= 0.5 x total drop', () => {
    const sweep = runSweep(careerPack, { ...validCareerInput, transition_period_months: 3 }, 'current_savings', { min: 12000, max: 24000 }, { steps: 20, seed: 13 });
    expect(sweep.metric).toBe('ruin_probability');
    // non-increasing
    for (let i = 1; i < sweep.curve.length; i++) {
      expect(sweep.curve[i]!.metric).toBeLessThanOrEqual(sweep.curve[i - 1]!.metric!);
    }
    // >= 4 distinct values
    const distinct = new Set(sweep.curve.map(p => p.metric)).size;
    expect(distinct).toBeGreaterThanOrEqual(4);
    // max single step <= 0.5 * total drop
    const totalDrop = sweep.curve[0]!.metric! - sweep.curve[sweep.curve.length - 1]!.metric!;
    let maxStep = 0;
    for (let i = 1; i < sweep.curve.length; i++) {
      const step = sweep.curve[i - 1]!.metric! - sweep.curve[i]!.metric!;
      if (step > maxStep) maxStep = step;
    }
    expect(maxStep).toBeLessThanOrEqual(totalDrop * 0.5 + 1e-9);
  });

  it('changing reentry_delay_months from fixed 3 to fixed 6 moves ruin probability', () => {
    const vars = { ...validCareerInput, success_probability: 0.5, current_savings: 21000, transition_period_months: 3 };
    const r3 = runSimulation(careerPack, { ...vars, reentry_delay_months: { low: 3, mode: 3, high: 3 } }, { trials: 5000, seed: 1 });
    const r6 = runSimulation(careerPack, { ...vars, reentry_delay_months: { low: 6, mode: 6, high: 6 } }, { trials: 5000, seed: 1 });
    // Fixed delay 6 burns more savings before re-employment -> more ruin
    const ruin3 = r3.summary.metrics['ruin_probability']!;
    const ruin6 = r6.summary.metrics['ruin_probability']!;
    expect(ruin6).toBeGreaterThan(ruin3);
    // At savings=21000, delay=3 should have near-zero ruin, delay=6 should have substantial ruin
    expect(ruin3).toBeLessThan(0.05);
    expect(ruin6).toBeGreaterThan(0.25);
  });
});
