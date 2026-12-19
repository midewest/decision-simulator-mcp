import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/core/rng.js';

describe('mulberry32 seeded RNG', () => {
  it('produces the identical sequence for the same seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 1000 }, () => a());
    const seqB = Array.from({ length: 1000 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('always returns values in [0, 1)', () => {
    for (const seed of [0, 1, 42, 123456789, 4294967295]) {
      const rng = mulberry32(seed);
      for (let i = 0; i < 10_000; i++) {
        const v = rng();
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const seqA = Array.from({ length: 100 }, () => a());
    const seqB = Array.from({ length: 100 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });

  it('is approximately uniform over a large sample (mean near 0.5)', () => {
    const rng = mulberry32(20260101);
    const n = 100_000;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += rng();
    const mean = sum / n;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.005);
  });

  it('never repeats within a short window (period is large)', () => {
    const rng = mulberry32(7);
    const seen = new Set<number>();
    for (let i = 0; i < 10_000; i++) seen.add(rng());
    expect(seen.size).toBe(10_000);
  });
});
