import { describe, expect, it } from 'vitest';
import { mean, percentile, percentiles } from '../../src/core/stats.js';

describe('percentile (linear interpolation, type 7)', () => {
  it('matches hand-computed values on 1..10', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(values, 0.1)).toBeCloseTo(1.9, 10);
    expect(percentile(values, 0.5)).toBeCloseTo(5.5, 10);
    expect(percentile(values, 0.9)).toBeCloseTo(9.1, 10);
  });

  it('returns the min at q=0 and max at q=1', () => {
    const values = [4, 8, 15, 16, 23, 42];
    expect(percentile(values, 0)).toBe(4);
    expect(percentile(values, 1)).toBe(42);
  });

  it('sorts internally (does not require pre-sorted input)', () => {
    expect(percentile([3, 1, 2], 0.5)).toBe(2);
    expect(percentile([10, 2, 8, 4], 0.5)).toBe(6);
  });

  it('does not mutate the input array', () => {
    const values = [3, 1, 2];
    percentile(values, 0.5);
    expect(values).toEqual([3, 1, 2]);
  });

  it('returns the element itself for a single-value array', () => {
    expect(percentile([7], 0.5)).toBe(7);
  });

  it('throws on an empty array', () => {
    expect(() => percentile([], 0.5)).toThrow();
  });
});

describe('percentiles', () => {
  it('returns p10/p50/p90 from raw values', () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const p = percentiles(values);
    expect(p.p10).toBeCloseTo(1.9, 10);
    expect(p.p50).toBeCloseTo(5.5, 10);
    expect(p.p90).toBeCloseTo(9.1, 10);
  });

  it('keeps ordering p10 <= p50 <= p90 on a random-ish fixed dataset', () => {
    const values = [12, -3, 7, 19, 4, 0, 25, 8, 15, 2, 11, 6];
    const p = percentiles(values);
    expect(p.p10).toBeLessThanOrEqual(p.p50);
    expect(p.p50).toBeLessThanOrEqual(p.p90);
  });
});

describe('mean', () => {
  it('computes the arithmetic mean', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(mean([5])).toBe(5);
  });

  it('returns null for an empty array', () => {
    expect(mean([])).toBeNull();
  });
});
