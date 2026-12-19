import { describe, expect, it } from 'vitest';
import { runSweep, DEFAULT_STEPS } from '../../src/core/sensitivity.js';
import { runTrials, DEFAULT_TRIALS } from '../../src/core/monte-carlo.js';
import { SimulationInputError } from '../../src/core/validation.js';
import type { DomainPack, SimulationSummary } from '../../src/core/types.js';
import { fakePack } from '../fixtures/fakePack.js';

const wagerInput = { rounds: 5, win_probability: 0.5, payout: 2, cost: 1 };

// An inline pack with a structured field, to prove sweeps reject it.
const structuredPack: DomainPack = {
  name: 'structtest',
  description: 'Inline test pack with a structured field.',
  schema: {
    fields: [
      { name: 'dist', type: 'triangular', required: true, description: 'd' },
      { name: 'k', type: 'number', required: true, min: 0, description: 'd' },
    ],
  },
  simulate: () => ({}),
  summarize: (): SimulationSummary => ({ percentiles: {}, metrics: { m: 0 }, risk_band: null, risk_bands: [] }),
  sensitivityMetric: 'm',
  debatePersonas: () => [],
};

describe('runSweep (scalar sweeps)', () => {
  it('sweeps a probability field across the requested range', () => {
    const results = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 }, { steps: 5, seed: 3 });
    expect(results.domain).toBe('wager');
    expect(results.vary_variable).toBe('win_probability');
    expect(results.range).toEqual({ min: 0, max: 1 });
    expect(results.steps_requested).toBe(5);
    expect(results.points).toBe(5);
    expect(results.metric).toBe('win_any_probability');
    expect(results.seed).toBe(3);
    expect(results.curve.map((p) => p.value)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    for (const point of results.curve) {
      expect(point.metric).toBeGreaterThanOrEqual(0);
      expect(point.metric).toBeLessThanOrEqual(1);
    }
    expect(results.disclaimer).toContain('simplified decision-support model');
  });

  it('defaults to 10 steps and seed 0', () => {
    expect(DEFAULT_STEPS).toBe(10);
    const defaulted = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 });
    const explicit = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 }, { steps: 10, seed: 0 });
    expect(defaulted).toEqual(explicit);
    expect(defaulted.points).toBe(10);
  });

  it('is monotone non-decreasing in win_probability (common random numbers per step)', () => {
    const results = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 }, { steps: 11, seed: 5 });
    for (let i = 1; i < results.curve.length; i++) {
      expect(results.curve[i]!.metric).toBeGreaterThanOrEqual(results.curve[i - 1]!.metric!);
    }
  });

  it('is constant when sweeping a variable that cannot affect the metric', () => {
    const results = runSweep(fakePack, wagerInput, 'payout', { min: 0, max: 100 }, { steps: 6, seed: 8 });
    const first = results.curve[0]!.metric;
    for (const point of results.curve) expect(point.metric).toBe(first);
  });

  it('uses the same seed and default trial count at every step', () => {
    const seed = 12;
    const results = runSweep(fakePack, wagerInput, 'win_probability', { min: 0.1, max: 0.9 }, { steps: 3, seed });
    const manualMiddle = fakePack.summarize(
      runTrials(fakePack, { ...wagerInput, bonus: 0, win_probability: 0.5 }, DEFAULT_TRIALS, seed),
    );
    expect(results.curve[1]!.metric).toBe(manualMiddle.metrics['win_any_probability']);
  });

  it('sweeps integer fields with rounded, deduplicated values', () => {
    const results = runSweep(fakePack, wagerInput, 'rounds', { min: 1, max: 10 }, { steps: 7, seed: 2 });
    expect(results.steps_requested).toBe(7);
    const values = results.curve.map((p) => p.value);
    for (const v of values) expect(Number.isInteger(v)).toBe(true);
    expect(values[0]).toBe(1);
    expect(values[values.length - 1]).toBe(10);
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThan(values[i - 1]!); // strictly increasing -> deduped
    }
  });

  it('does not require the swept variable to be present in the base input', () => {
    const inputWithoutSwept = { rounds: 4, payout: 2, cost: 1 };
    const results = runSweep(fakePack, inputWithoutSwept, 'win_probability', { min: 0.2, max: 0.8 }, { steps: 3, seed: 1 });
    expect(results.points).toBe(3);
  });

  it('is deterministic for the same seed', () => {
    const a = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 }, { steps: 5, seed: 33 });
    const b = runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 1 }, { steps: 5, seed: 33 });
    expect(a).toEqual(b);
  });
});

describe('runSweep (rejections)', () => {
  const expectInputError = (fn: () => unknown): SimulationInputError => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(SimulationInputError);
      return e as SimulationInputError;
    }
    throw new Error('expected SimulationInputError');
  };

  it('rejects an unknown variable name', () => {
    const err = expectInputError(() => runSweep(fakePack, wagerInput, 'nope', { min: 0, max: 1 }, { steps: 2 }));
    expect(err.message + JSON.stringify(err.report.fields)).toContain('unknown variable');
  });

  it('rejects sweeping a structured (triangular/normal) field', () => {
    const err = expectInputError(() =>
      runSweep(structuredPack, { dist: { low: 1, mode: 2, high: 3 }, k: 1 }, 'dist', { min: 0, max: 5 }, { steps: 2 }),
    );
    expect(JSON.stringify(err.report.fields)).toContain('cannot sweep');
  });

  it('rejects ranges outside the field declared bounds', () => {
    const tooLow = expectInputError(() => runSweep(fakePack, wagerInput, 'rounds', { min: -5, max: 5 }, { steps: 2 }));
    expect(JSON.stringify(tooLow.report.fields)).toContain('bounds');

    const probTooHigh = expectInputError(() =>
      runSweep(fakePack, wagerInput, 'win_probability', { min: 0, max: 2 }, { steps: 2 }),
    );
    expect(JSON.stringify(probTooHigh.report.fields)).toContain('bounds');
  });

  it('rejects min > max ranges', () => {
    expectInputError(() => runSweep(fakePack, wagerInput, 'payout', { min: 10, max: 0 }, { steps: 2 }));
  });

  it('rejects non-integer range endpoints for integer fields', () => {
    const err = expectInputError(() => runSweep(fakePack, wagerInput, 'rounds', { min: 1.5, max: 5 }, { steps: 2 }));
    expect(JSON.stringify(err.report.fields)).toContain('integer');
  });

  it('rejects fewer than 2 steps', () => {
    expect(() => runSweep(fakePack, wagerInput, 'payout', { min: 0, max: 1 }, { steps: 1 })).toThrow(/steps/);
  });

  it('still validates the other base variables', () => {
    const incomplete = { payout: 2, cost: 1 }; // rounds + win_probability missing
    const err = expectInputError(() =>
      runSweep(fakePack, incomplete, 'win_probability', { min: 0, max: 1 }, { steps: 2 }),
    );
    expect(err.report.missing_required).toContain('rounds');
  });

  it('throws a contract error if the pack summary lacks the declared sensitivity metric', () => {
    const brokenPack: DomainPack = {
      ...structuredPack,
      name: 'broken',
      sensitivityMetric: 'nonexistent',
    };
    expect(() => runSweep(brokenPack, { dist: { low: 1, mode: 2, high: 3 }, k: 1 }, 'k', { min: 0, max: 1 }, { steps: 2 })).toThrow(
      /sensitivity metric/,
    );
  });
});
