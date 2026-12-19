import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import {
  financialSimulate,
  type ResolvedFinancialVariables,
} from '../../src/domains/financial/simulate.js';
import { financialPack } from '../../src/domains/financial/index.js';
import { validatePackInput } from '../../src/core/validation.js';
import { runSimulation } from '../../src/core/monte-carlo.js';

/**
 * Correlated two-path model: per year the option is driven by a standard
 * normal z and the alternative by z_alt = rho*z + sqrt(1 - rho^2)*z', where
 * z' is an independent standard normal. `path_correlation` (rho) defaults
 * to 0 — independent idiosyncratic components. v1's implicit assumption
 * (both paths share every shock) is now the explicit special case rho = 1.
 */

// The smoke inputs: 100k deployed, option (0.08, 0.15) vs alternative
// (0.05, 0.12), 10 years, liquidity need at year 6.
const smokeInput = {
  initial_capital: 100_000,
  expected_annual_return: { mean: 0.08, stdev: 0.15 },
  alternative_return: { mean: 0.05, stdev: 0.12 },
  time_horizon_years: 10,
  liquidity_need_year: 6,
};

function beatsProbability(vars: Record<string, unknown>, seed = 0, trials = 10_000): number {
  const results = runSimulation(financialPack, vars, { trials, seed });
  return results.summary.metrics['probability_option_beats_alternative'] as number;
}

describe('financial path_correlation (schema and validation)', () => {
  it('declares path_correlation as optional, subjective, bounded [-1, 1], default 0', () => {
    const def = financialPack.schema.fields.find((f) => f.name === 'path_correlation')!;
    expect(def).toMatchObject({
      type: 'number',
      required: false,
      min: -1,
      max: 1,
      default: 0,
      subjective: true,
    });
    expect(def.description.length).toBeGreaterThan(20);
  });

  it('defaults to 0 and enforces the [-1, 1] range', () => {
    const report = validatePackInput(financialPack, smokeInput);
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables!['path_correlation']).toBe(0);

    for (const ok of [-1, -0.5, 0, 0.5, 1]) {
      expect(validatePackInput(financialPack, { ...smokeInput, path_correlation: ok }).valid).toBe(true);
    }
    for (const bad of [1.5, -1.01, 'high']) {
      const r = validatePackInput(financialPack, { ...smokeInput, path_correlation: bad });
      expect(r.valid).toBe(false);
      expect(r.fields.find((f) => f.field === 'path_correlation')?.status).toBe('error');
    }
  });
});

describe('financial path_correlation (anchors on the smoke inputs, seed 0, 10k trials)', () => {
  it('rho = 1 reproduces v1 behavior: beat probability ~0.997 (fully shared shocks)', () => {
    const beats = beatsProbability({ ...smokeInput, path_correlation: 1 });
    // Theory: with every shock shared, the higher-mean option wins almost
    // surely (v1 measured 0.9967 on these inputs). Statistical anchor.
    expect(beats).toBeGreaterThan(0.98);
    expect(beats).toBeLessThanOrEqual(1);
  });

  it('rho = 0 (the default) gives beat probability ~0.667 (+/- 0.02, fixed seed)', () => {
    const beats = beatsProbability(smokeInput); // default path_correlation applies
    expect(Math.abs(beats - 0.667)).toBeLessThanOrEqual(0.02);
  });
});

describe('financial path_correlation (monotonicity)', () => {
  it('beat probability INCREASES with rho when the option has the higher mean', () => {
    // Var(option - alternative) = sigma_o^2 + sigma_a^2 - 2*rho*sigma_o*sigma_a
    // strictly decreases in rho, so the higher-mean option wins more
    // certainly as the paths' shocks become more shared.
    const rhos = [-1, -0.5, 0, 0.5, 1];
    const beatsAt = rhos.map((rho) => beatsProbability({ ...smokeInput, path_correlation: rho }));
    for (let i = 1; i < rhos.length; i++) {
      expect(beatsAt[i], `rho ${rhos[i]} vs ${rhos[i - 1]}`).toBeGreaterThan(beatsAt[i - 1]!);
    }
    expect(beatsAt[0]!).toBeLessThan(beatsAt[4]!);
  });

  it('beat probability DECREASES with rho when the alternative has the higher mean', () => {
    // Mirrored inputs: the alternative is the better-on-average path, so
    // sharing shocks makes the option's loss more certain, not less.
    const mirrored = {
      ...smokeInput,
      expected_annual_return: { mean: 0.05, stdev: 0.12 },
      alternative_return: { mean: 0.08, stdev: 0.15 },
    };
    const rhos = [-1, -0.5, 0, 0.5, 1];
    const beatsAt = rhos.map((rho) => beatsProbability({ ...mirrored, path_correlation: rho }));
    for (let i = 1; i < rhos.length; i++) {
      expect(beatsAt[i], `rho ${rhos[i]} vs ${rhos[i - 1]}`).toBeLessThan(beatsAt[i - 1]!);
    }
  });
});

describe('financial path_correlation (statistical structure)', () => {
  it('identical parameters at rho = 0: independent paths give ~0.5 beats (exactly 0 at rho = 1)', () => {
    const vars = {
      ...smokeInput,
      expected_annual_return: { mean: 0.08, stdev: 0.15 },
      alternative_return: { mean: 0.08, stdev: 0.15 },
      liquidity_need_year: null,
    };
    const independent = beatsProbability(vars, 3, 5000);
    expect(Math.abs(independent - 0.5)).toBeLessThanOrEqual(0.03);

    const shared = beatsProbability({ ...vars, path_correlation: 1 }, 3, 5000);
    expect(shared).toBe(0); // identical paths: strictly-greater is never true
  });

  it('the realized correlation of the two paths\' returns matches path_correlation', () => {
    const run = (rho: number): number => {
      const vars: ResolvedFinancialVariables = {
        initial_capital: 1000,
        expected_annual_return: { mean: 0.05, stdev: 0.1 },
        alternative_return: { mean: 0.05, stdev: 0.1 },
        time_horizon_years: 1,
        monthly_contribution: 0,
        liquidity_need_year: null,
        path_correlation: rho,
      };
      const n = 4000;
      const rng = mulberry32(11);
      let sumRO = 0;
      let sumRA = 0;
      let sumOO = 0;
      let sumAA = 0;
      let sumOA = 0;
      for (let i = 0; i < n; i++) {
        const t = financialSimulate(vars, rng);
        const ro = t.option_path[0]! / 1000 - 1;
        const ra = t.alternative_path[0]! / 1000 - 1;
        sumRO += ro;
        sumRA += ra;
        sumOO += ro * ro;
        sumAA += ra * ra;
        sumOA += ro * ra;
      }
      const cov = sumOA / n - (sumRO / n) * (sumRA / n);
      const sdO = Math.sqrt(sumOO / n - (sumRO / n) ** 2);
      const sdA = Math.sqrt(sumAA / n - (sumRA / n) ** 2);
      return cov / (sdO * sdA);
    };
    expect(Math.abs(run(0.6) - 0.6)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(run(-0.4) + 0.4)).toBeLessThanOrEqual(0.05);
    expect(run(1)).toBeGreaterThan(0.999); // z_alt = 1*z + 0*z' is float-exact z
  });

  it('the option path is invariant to rho: only the alternative and the beats metric move', () => {
    const run = (rho: number) =>
      runSimulation(financialPack, { ...smokeInput, path_correlation: rho }, { trials: 2000, seed: 5 });
    const at0 = run(0);
    const at07 = run(0.7);
    const atNeg = run(-0.9);

    // The option is always driven by the first draw of each year, so its
    // whole distribution — and the option-only underwater metric — is
    // identical at every rho.
    expect(at0.summary.percentiles['option_ending_value']).toEqual(at07.summary.percentiles['option_ending_value']);
    expect(at0.summary.percentiles['option_ending_value']).toEqual(atNeg.summary.percentiles['option_ending_value']);
    expect(at0.summary.metrics['probability_underwater_at_liquidity_year']).toBe(
      at07.summary.metrics['probability_underwater_at_liquidity_year'],
    );
    expect(at0.summary.metrics['probability_underwater_at_liquidity_year']).toBe(
      atNeg.summary.metrics['probability_underwater_at_liquidity_year'],
    );

    // ...while the alternative path and the beats probability respond to rho.
    expect(at0.summary.percentiles['alternative_ending_value']).not.toEqual(
      at07.summary.percentiles['alternative_ending_value'],
    );
    expect(at0.summary.metrics['probability_option_beats_alternative']).not.toBe(
      at07.summary.metrics['probability_option_beats_alternative'],
    );
  });

  it('consumes exactly four uniforms per year at every rho (uniform stream protects sweep alignment)', () => {
    const base: ResolvedFinancialVariables = {
      initial_capital: 1000,
      expected_annual_return: { mean: 0.5, stdev: 0 },
      alternative_return: { mean: 0.25, stdev: 0 },
      time_horizon_years: 4,
      monthly_contribution: 0,
      liquidity_need_year: null,
    };
    // Two normals per year (the option's z and the alternative's z'),
    // each consuming two uniforms — regardless of rho.
    for (const rho of [-1, -0.25, 0, 0.6, 1]) {
      const used = mulberry32(9);
      financialSimulate({ ...base, path_correlation: rho }, used);
      const fresh = mulberry32(9);
      for (let i = 0; i < 16; i++) fresh(); // 4 years * 4 uniforms
      expect(used(), `rho ${rho}`).toBe(fresh());
    }
  });
});
