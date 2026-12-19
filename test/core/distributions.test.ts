import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';
import { bernoulli, sampleTriangular, standardNormal } from '../../src/core/distributions.js';

describe('bernoulli', () => {
  it('p=0 never succeeds', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 10_000; i++) expect(bernoulli(rng, 0)).toBe(false);
  });

  it('p=1 always succeeds', () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 10_000; i++) expect(bernoulli(rng, 1)).toBe(true);
  });

  it('hit rate lands near p over a large sample', () => {
    const rng = mulberry32(777);
    const n = 100_000;
    let hits = 0;
    for (let i = 0; i < n; i++) if (bernoulli(rng, 0.5)) hits++;
    expect(Math.abs(hits / n - 0.5)).toBeLessThan(0.01);
  });

  it('consumes exactly one uniform per call', () => {
    const used = mulberry32(5);
    bernoulli(used, 0.3);
    const fresh = mulberry32(5);
    fresh(); // first uniform consumed by the bernoulli call
    expect(used()).toBe(fresh());
  });
});

describe('sampleTriangular', () => {
  it('degenerate (low=mode=high) always returns the point value', () => {
    const rng = mulberry32(3);
    for (let i = 0; i < 1_000; i++) {
      expect(sampleTriangular(rng, { low: 8000, mode: 8000, high: 8000 })).toBe(8000);
    }
  });

  it('rejects parameters with low > mode', () => {
    const rng = mulberry32(3);
    expect(() => sampleTriangular(rng, { low: 5, mode: 2, high: 10 })).toThrow();
  });

  it('rejects parameters with mode > high', () => {
    const rng = mulberry32(3);
    expect(() => sampleTriangular(rng, { low: 1, mode: 11, high: 10 })).toThrow();
  });

  it('stays within [low, high]', () => {
    const rng = mulberry32(11);
    for (let i = 0; i < 100_000; i++) {
      const x = sampleTriangular(rng, { low: 0, mode: 1, high: 3 });
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(3);
    }
  });

  it('sample mean and variance land near theory over a large sample', () => {
    // Triangular(0, 1, 3): mean = (0+1+3)/3 = 4/3; variance = 7/18.
    const rng = mulberry32(2024);
    const n = 200_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const x = sampleTriangular(rng, { low: 0, mode: 1, high: 3 });
      sum += x;
      sumSq += x * x;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    expect(Math.abs(mean - 4 / 3)).toBeLessThan(0.01);
    expect(Math.abs(variance - 7 / 18)).toBeLessThan(0.015);
  });

  it('handles mode == low (mass concentrated at the low end)', () => {
    // Triangular(2, 2, 5): mean = 3.
    const rng = mulberry32(31);
    const n = 200_000;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const x = sampleTriangular(rng, { low: 2, mode: 2, high: 5 });
      sum += x;
    }
    expect(Math.abs(sum / n - 3)).toBeLessThan(0.01);
  });

  it('consumes exactly one uniform per call (non-degenerate case)', () => {
    const used = mulberry32(9);
    sampleTriangular(used, { low: 0, mode: 1, high: 3 });
    const fresh = mulberry32(9);
    fresh();
    expect(used()).toBe(fresh());
  });
});

describe('standardNormal', () => {
  it('sample mean lands near 0 and stdev near 1 over a large sample', () => {
    const rng = mulberry32(55);
    const n = 200_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const z = standardNormal(rng);
      sum += z;
      sumSq += z * z;
    }
    const mean = sum / n;
    const stdev = Math.sqrt(sumSq / n - mean * mean);
    expect(Math.abs(mean)).toBeLessThan(0.01);
    expect(Math.abs(stdev - 1)).toBeLessThan(0.01);
  });

  it('produces plausible magnitudes (|z| < 6 over a large sample)', () => {
    const rng = mulberry32(123);
    for (let i = 0; i < 200_000; i++) {
      const z = standardNormal(rng);
      expect(Math.abs(z)).toBeLessThan(6);
    }
  });

  it('is deterministic for a fixed seed', () => {
    const a = mulberry32(64);
    const b = mulberry32(64);
    for (let i = 0; i < 1_000; i++) expect(standardNormal(a)).toBe(standardNormal(b));
  });

  it('consumes exactly two uniforms per call', () => {
    const used = mulberry32(21);
    standardNormal(used);
    const fresh = mulberry32(21);
    fresh();
    fresh();
    expect(used()).toBe(fresh());
  });
});
