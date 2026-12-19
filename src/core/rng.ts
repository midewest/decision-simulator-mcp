/**
 * Seeded pseudo-random number generator (PRNG).
 *
 * The simulation engine must never use `Math.random`: identical seeds must
 * reproduce identical simulations (required for deterministic tests and for
 * agents that want reproducible results).
 *
 * mulberry32: small, fast, well-tested 32-bit PRNG with a 2^32 period.
 * Returns floats uniformly distributed in [0, 1).
 */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
