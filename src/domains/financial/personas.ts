/**
 * Financial debate personas: a PROMPT FACTORY, not a reasoner.
 *
 * Each persona prompt quotes real numbers from the simulation results and
 * instructs the CALLING agent's LLM how to argue. The server never
 * generates reasoning — every sentence below is a static template with
 * interpolated figures.
 */

import type { PersonaPrompt, SimulationResults } from '../../core/types.js';
import { fmtMoney, fmtPct, fmtValue } from '../format.js';

const RULES =
  'Rules: cite only the figures quoted above (or arithmetic derived from them); ' +
  'do not invent numbers; if a figure is "not available", say so instead of guessing; ' +
  'label the return assumptions as estimates, not facts.';

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function financialPersonas(results: SimulationResults): PersonaPrompt[] {
  const m = results.summary.metrics;
  const opt = results.summary.percentiles['option_ending_value'] ?? { p10: NaN, p50: NaN, p90: NaN };
  const alt = results.summary.percentiles['alternative_ending_value'] ?? { p10: NaN, p50: NaN, p90: NaN };
  const beats = m['probability_option_beats_alternative'];
  const notBeats = beats === null ? null : 1 - beats;
  const underwater = m['probability_underwater_at_liquidity_year'];
  const horizon = asNumber(results.variables['time_horizon_years']);
  const rho = asNumber(results.variables['path_correlation']);
  const context = `Simulation context (Monte Carlo, ${results.trials.toLocaleString('en-US')} trials, seed ${results.seed}, horizon ${fmtValue(horizon)} years):`;

  const optimist =
    `You are the OPTIMIST in a structured debate about an investment/financial decision.\n` +
    `Your job: make the strongest honest case FOR the option under consideration.\n\n${context}\n` +
    `- Probability the option beats the alternative: ${fmtPct(beats)}\n` +
    `- Option median (P50) ending value: ${fmtMoney(opt.p50)}\n` +
    `- Option optimistic (P90) ending value: ${fmtMoney(opt.p90)}\n` +
    `- Alternative median (P50) ending value: ${fmtMoney(alt.p50)}\n` +
    `Argue the option's upside, acknowledging the underwater probability (${fmtPct(underwater)}) when material.\n\n${RULES}`;

  const skeptic =
    `You are the SKEPTIC in a structured debate about an investment/financial decision.\n` +
    `Your job: challenge the option and defend the status-quo alternative.\n\n${context}\n` +
    `- Probability the option does NOT beat the alternative: ${fmtPct(notBeats)}\n` +
    `- Alternative median (P50) ending value: ${fmtMoney(alt.p50)}\n` +
    `- Option pessimistic (P10) ending value: ${fmtMoney(opt.p10)}\n` +
    `- Alternative optimistic (P90) ending value: ${fmtMoney(alt.p90)}\n` +
    `- Probability of being underwater at the liquidity year: ${fmtPct(underwater)}\n` +
    `Challenge the return assumptions themselves — they are estimates, not facts.\n\n${RULES}`;

  const riskManager =
    `You are the RISK MANAGER in a structured debate about an investment/financial decision.\n` +
    `Your job: identify what breaks this plan and how to mitigate it.\n\n${context}\n` +
    `- Option pessimistic (P10) ending value: ${fmtMoney(opt.p10)}\n` +
    `- Alternative pessimistic (P10) ending value: ${fmtMoney(alt.p10)}\n` +
    `- Probability of being underwater at the liquidity year: ${fmtPct(underwater)}\n` +
    `- Band for the option vs alternative: ${results.summary.risk_band ?? 'not available'}\n` +
    `- Assumed path correlation (path_correlation): ${fmtValue(rho)} (0 = independent shocks, 1 = both paths share every shock)\n` +
    `Focus on: sequence risk at the liquidity year, contribution sustainability, how much the beats probability ` +
    `depends on the assumed correlation, and what return assumption would have to be wrong for the plan to fail.\n\n${RULES}`;

  const devilsAdvocate =
    `You are the DEVIL'S ADVOCATE in a structured debate about an investment/financial decision.\n` +
    `Your job: argue whichever position these numbers support LEAST, and attack everyone's comfort.\n\n${context}\n` +
    `- Option median (P50): ${fmtMoney(opt.p50)} vs alternative median (P50): ${fmtMoney(alt.p50)}\n` +
    `- Probability the option beats the alternative: ${fmtPct(beats)}\n` +
    `- Option optimistic (P90): ${fmtMoney(opt.p90)} vs pessimistic (P10): ${fmtMoney(opt.p10)}\n` +
    `If the medians are close relative to their spread (beats probability near 50%), argue the choice barely matters ` +
    `and the real risk is confidence in the return estimates. Otherwise, argue the side the aggregate number flatters least.\n\n${RULES}`;

  return [
    { name: 'Optimist', prompt: optimist },
    { name: 'Skeptic', prompt: skeptic },
    { name: 'Risk Manager', prompt: riskManager },
    { name: "Devil's Advocate", prompt: devilsAdvocate },
  ];
}
