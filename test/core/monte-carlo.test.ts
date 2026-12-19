import { describe, expect, it } from 'vitest';
import { DEFAULT_SEED, DEFAULT_TRIALS, runSimulation } from '../../src/core/monte-carlo.js';
import { SimulationInputError } from '../../src/core/validation.js';
import { fakePack } from '../fixtures/fakePack.js';

const wagerInput = { rounds: 5, win_probability: 0.5, payout: 2, cost: 1 };

describe('runSimulation', () => {
  it('runs the requested number of trials and assembles full results', () => {
    const results = runSimulation(fakePack, wagerInput, { trials: 1000, seed: 42 });
    expect(results.domain).toBe('wager');
    expect(results.trials).toBe(1000);
    expect(results.seed).toBe(42);
    expect(results.variables).toEqual({ ...wagerInput, bonus: 0, rounds_cap: null });
    expect(results.subjective_inputs).toEqual(['win_probability']);
    expect(results.summary.metrics).toHaveProperty('win_any_probability');
    expect(results.summary.metrics).toHaveProperty('mean_net_total');
    expect(results.summary.percentiles).toHaveProperty('net_total');
    expect(Array.isArray(results.warnings)).toBe(true);
  });

  it('includes the standard disclaimer', () => {
    const results = runSimulation(fakePack, wagerInput, { trials: 10, seed: 1 });
    expect(results.disclaimer).toContain('simplified decision-support model');
    expect(results.disclaimer).toContain('no fat tails');
    // Reworded with the correlation fix: draws are independent EXCEPT where
    // an explicit correlation parameter couples paired outcomes (see
    // DECISIONS.md — the old "no cross-variable correlation" claim no
    // longer matches the model).
    expect(results.disclaimer).toContain('independent except where an explicit correlation parameter');
    expect(results.disclaimer).toContain('not professional advice');
  });

  it('is deterministic for the same seed', () => {
    const a = runSimulation(fakePack, wagerInput, { trials: 2000, seed: 99 });
    const b = runSimulation(fakePack, wagerInput, { trials: 2000, seed: 99 });
    expect(a).toEqual(b);
  });

  it('differs for different seeds', () => {
    const a = runSimulation(fakePack, wagerInput, { trials: 2000, seed: 1 });
    const b = runSimulation(fakePack, wagerInput, { trials: 2000, seed: 2 });
    expect(a.summary.metrics).not.toEqual(b.summary.metrics);
  });

  it('defaults to seed 0 and 10,000 trials', () => {
    expect(DEFAULT_TRIALS).toBe(10_000);
    expect(DEFAULT_SEED).toBe(0);
    const defaulted = runSimulation(fakePack, wagerInput);
    const explicit = runSimulation(fakePack, wagerInput, { trials: 10_000, seed: 0 });
    expect(defaulted).toEqual(explicit);
  });

  it('hit rate lands near theory, proving the runner executes every trial', () => {
    // P(win at least one of 5 rounds at p=0.5) = 1 - 0.5^5 = 0.96875.
    // Expected net per round = 0.5*(2-1) + 0.5*(-1) = 0, so mean net = 0.
    const results = runSimulation(fakePack, wagerInput, { trials: 100_000, seed: 7 });
    expect(results.summary.metrics['win_any_probability']).toBeCloseTo(0.96875, 2);
    expect(results.summary.metrics['mean_net_total']).toBeCloseTo(0, 1);
  });

  it('throws SimulationInputError with the report for invalid variables', () => {
    let caught: unknown;
    try {
      runSimulation(fakePack, { rounds: -1 }, { trials: 10, seed: 1 });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(SimulationInputError);
    const err = caught as SimulationInputError;
    expect(err.report.valid).toBe(false);
    expect(err.report.missing_required.length).toBeGreaterThan(0);
    expect(err.report.cleaned_variables).toBeNull();
  });

  it('rejects non-integer or non-positive trial counts', () => {
    for (const bad of [0, -5, 2.5]) {
      expect(() => runSimulation(fakePack, wagerInput, { trials: bad, seed: 1 })).toThrow(/trials/);
    }
  });
});
