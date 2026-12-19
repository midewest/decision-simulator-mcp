/**
 * Financial / investment trial simulation.
 *
 * One trial walks BOTH wealth paths year by year — the option under
 * consideration and the status-quo alternative — with correlated shocks:
 * per year, the option is driven by a standard normal z and the alternative
 * by z_alt = rho*z + sqrt(1 - rho^2)*z', where z' is an independent standard
 * normal and rho is `path_correlation` (-1..1, default 0).
 *
 * BOTH normals are drawn every year at every rho (four uniforms/year), so
 * the RNG stream is identical regardless of the correlation — this keeps
 * sensitivity sweeps over path_correlation perfectly aligned. At rho = 1
 * the idiosyncratic weight is exactly zero, so z_alt = z is float-exact
 * (the v1 common-random-numbers behavior); at rho = 0 the paths are
 * fully independent.
 *
 * Per year: return_path = mean + stdev * z_path, clamped to >= -1 (a return
 * below -100% is impossible). Value = (value + contributions) * (1 + return),
 * with the year's contributions deposited at the START of the year and
 * applied to both paths equally.
 */

import type { Rng, TrialResult } from '../../core/types.js';
import { standardNormal } from '../../core/distributions.js';

export interface ResolvedFinancialVariables {
  initial_capital: number;
  expected_annual_return: { mean: number; stdev: number };
  alternative_return: { mean: number; stdev: number };
  time_horizon_years: number;
  monthly_contribution: number;
  liquidity_need_year: number | null;
  /** Correlation of the two paths' yearly shocks, -1..1. Optional here only
   * because validation fills the default (0) at the contract boundary. */
  path_correlation?: number;
}

export interface FinancialTrial extends TrialResult {
  /** Option-path value at the end of each year. */
  option_path: number[];
  /** Alternative-path value at the end of each year. */
  alternative_path: number[];
  option_ending_value: number;
  alternative_ending_value: number;
  /** Strictly greater ending value (exact ties are not beats). */
  option_beats_alternative: boolean;
  /** Option value at the liquidity year below total capital contributed by then; null when no liquidity year is set. */
  underwater_at_liquidity_year: boolean | null;
}

export function financialSimulate(variables: unknown, rng: Rng): FinancialTrial {
  const v = variables as ResolvedFinancialVariables;
  const annualContribution = v.monthly_contribution * 12;
  const rho = v.path_correlation ?? 0;
  // Weight of the alternative's idiosyncratic shock z'. Exactly 0 at
  // |rho| = 1, which makes z_alt float-exact (z at rho = 1, -z at rho = -1).
  const idiosyncraticWeight = Math.sqrt(1 - rho * rho);

  let optionValue = v.initial_capital;
  let alternativeValue = v.initial_capital;
  const optionPath: number[] = [];
  const alternativePath: number[] = [];

  for (let year = 1; year <= v.time_horizon_years; year++) {
    // The option's shock z is drawn first every year; the alternative's z'
    // second — unconditionally, so the stream never depends on rho.
    const z = standardNormal(rng);
    const zAlt = rho * z + idiosyncraticWeight * standardNormal(rng);
    const optionReturn = Math.max(v.expected_annual_return.mean + v.expected_annual_return.stdev * z, -1);
    const alternativeReturn = Math.max(v.alternative_return.mean + v.alternative_return.stdev * zAlt, -1);

    optionValue = (optionValue + annualContribution) * (1 + optionReturn);
    alternativeValue = (alternativeValue + annualContribution) * (1 + alternativeReturn);
    optionPath.push(optionValue);
    alternativePath.push(alternativeValue);
  }

  const liquidityYear = v.liquidity_need_year;
  const underwaterAtLiquidityYear =
    liquidityYear === null
      ? null
      : optionPath[liquidityYear - 1]! < v.initial_capital + annualContribution * liquidityYear;

  return {
    option_path: optionPath,
    alternative_path: alternativePath,
    option_ending_value: optionValue,
    alternative_ending_value: alternativeValue,
    option_beats_alternative: optionValue > alternativeValue,
    underwater_at_liquidity_year: underwaterAtLiquidityYear,
  };
}
