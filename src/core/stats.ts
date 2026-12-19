/**
 * Summary statistics over collections of trial outputs.
 */

import type { Percentiles } from './types.js';

/**
 * Quantile with linear interpolation between order statistics
 * (the "type 7" method, matching numpy's default). `q` is in [0, 1].
 * Sorts internally; the input array is not mutated.
 */
export function percentile(values: number[], q: number): number {
  if (values.length === 0) {
    throw new Error('percentile requires a non-empty array');
  }
  if (values.length === 1) {
    return values[0]!;
  }
  if (q < 0 || q > 1) {
    throw new Error(`percentile requires q in [0, 1], got ${q}`);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const loVal = sorted[lo]!;
  const hiVal = sorted[hi]!;
  return loVal + (pos - lo) * (hiVal - loVal);
}

/** P10/P50/P90 of a raw (unsorted) collection. */
export function percentiles(values: number[]): Percentiles {
  return {
    p10: percentile(values, 0.1),
    p50: percentile(values, 0.5),
    p90: percentile(values, 0.9),
  };
}

/** Arithmetic mean; null for an empty collection (used for conditional means). */
export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}
