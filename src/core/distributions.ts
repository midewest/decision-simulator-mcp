/**
 * Domain-agnostic random distributions.
 *
 * Every sampler draws from a caller-supplied seeded RNG (never Math.random)
 * and consumes a fixed number of uniforms per call, so the exact stream
 * alignment is reproducible and testable.
 */

import type { Rng } from './rng.js';

export interface TriangularParams {
  low: number;
  mode: number;
  high: number;
}

export interface NormalParams {
  mean: number;
  stdev: number;
}

/** Bernoulli trial: true with probability p. Consumes exactly one uniform. */
export function bernoulli(rng: Rng, p: number): boolean {
  return rng() < p;
}

/**
 * Triangular sample via inverse-CDF. Consumes exactly one uniform
 * (zero for the fully degenerate case low == mode == high).
 */
export function sampleTriangular(rng: Rng, params: TriangularParams): number {
  const { low, mode, high } = params;
  if (!(low <= mode && mode <= high)) {
    throw new Error(`invalid triangular parameters: need low (${low}) <= mode (${mode}) <= high (${high})`);
  }
  if (high === low) return low; // point mass
  const u = rng();
  const range = high - low;
  const c = (mode - low) / range;
  if (u < c) {
    return low + Math.sqrt(u * range * (mode - low));
  }
  return high - Math.sqrt((1 - u) * range * (high - mode));
}

/**
 * Standard normal z-score via Box-Muller. Consumes exactly two uniforms.
 * u1 is mapped into (0, 1] so the log argument is never zero.
 */
export function standardNormal(rng: Rng): number {
  const u1 = 1 - rng(); // (0, 1]
  const u2 = rng(); // [0, 1)
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Convenience: normal draw with the given mean/stdev (consumes two uniforms). */
export function sampleNormal(rng: Rng, params: NormalParams): number {
  return params.mean + params.stdev * standardNormal(rng);
}
