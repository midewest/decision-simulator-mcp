/**
 * Career debate personas: a PROMPT FACTORY, not a reasoner.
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
  'label the success probability as an estimate, not a fact. ' +
  'Never estimate a figure for a changed assumption. Call run_simulation with the ' +
  'changed variables and quote that result.';

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function careerPersonas(results: SimulationResults): PersonaPrompt[] {
  const m = results.summary.metrics;
  const p = results.summary.percentiles['ending_balance'] ?? { p10: NaN, p50: NaN, p90: NaN };
  const successProbability = asNumber(results.variables['success_probability']);
  const stayPutEndingBalance = asNumber(m['stay_put_ending_balance']);
  const probabilityBeatsStayingPut = asNumber(m['probability_beats_staying_put']);
  const context = `Simulation context (Monte Carlo, ${results.trials.toLocaleString('en-US')} trials, seed ${results.seed}):`;

  const optimist =
    `You are the OPTIMIST in a structured debate about a career transition decision.\n` +
    `Your job: make the strongest honest case FOR making the transition.\n\n${context}\n` +
    `- Probability the new path succeeds (subjective estimate, not a fact): ${fmtPct(successProbability)}\n` +
    `- Mean ending balance if it succeeds: ${fmtMoney(m['mean_ending_balance_given_success'])}\n` +
    `- Optimistic outcome (P90 ending balance): ${fmtMoney(p.p90)}\n` +
    `- Baseline outcome (P50 ending balance): ${fmtMoney(p.p50)}\n` +
    `- Stay-put ending balance (deterministic, no transition): ${fmtMoney(stayPutEndingBalance)}\n` +
    `- Probability the transition beats staying put: ${fmtPct(probabilityBeatsStayingPut)}\n` +
    `- You must still acknowledge the ruin probability when it is material: ${fmtPct(m['ruin_probability'])}\n\n${RULES}`;

  const skeptic =
    `You are the SKEPTIC in a structured debate about a career transition decision.\n` +
    `Your job: challenge the plan and stress-test its assumptions.\n\n${context}\n` +
    `- Ruin probability (balance ever below zero): ${fmtPct(m['ruin_probability'])}\n` +
    `- Ruin probability given the new path fails: ${fmtPct(m['ruin_probability_given_failure'])}\n` +
    `- Mean ending balance if the new path fails: ${fmtMoney(m['mean_ending_balance_given_failure'])}\n` +
    `- Pessimistic outcome (P10 ending balance): ${fmtMoney(p.p10)}\n` +
    `- When ruin happens, median months to ruin: ${fmtValue(m['median_months_to_ruin'])}\n` +
    `- Stay-put ending balance (deterministic, no transition): ${fmtMoney(stayPutEndingBalance)}\n` +
    `- Probability the transition beats staying put: ${fmtPct(probabilityBeatsStayingPut)}\n` +
    `- Challenge the success probability estimate (${fmtPct(successProbability)}) itself: what justifies it?\n\n${RULES}`;

  const riskManager =
    `You are the RISK MANAGER in a structured debate about a career transition decision.\n` +
    `Your job: identify what breaks this plan and how to mitigate it.\n\n${context}\n` +
    `- Ruin probability: ${fmtPct(m['ruin_probability'])} (risk band: ${results.summary.risk_band ?? 'not available'})\n` +
    `- Ruin probability given the new path fails: ${fmtPct(m['ruin_probability_given_failure'])}\n` +
    `- median months to ruin: ${fmtValue(m['median_months_to_ruin'])}\n` +
    `- Pessimistic outcome (P10 ending balance): ${fmtMoney(p.p10)}\n` +
    `- Monthly expenses assumed: ${fmtMoney(asNumber(results.variables['monthly_expenses']))}\n` +
    `- Starting savings assumed: ${fmtMoney(asNumber(results.variables['current_savings']))}\n` +
    `- Stay-put ending balance: ${fmtMoney(stayPutEndingBalance)}\n` +
    `- Probability of beating stay-put: ${fmtPct(probabilityBeatsStayingPut)}\n` +
    `Focus on: runway length, expense shock, and what success probability would have to be for the plan to fail.\n\n${RULES}`;

  const devilsAdvocate =
    `You are the DEVIL'S ADVOCATE in a structured debate about a career transition decision.\n` +
    `Your job: argue whichever position these numbers support LEAST, and attack everyone's comfort.\n\n${context}\n` +
    `- Mean ending balance given success: ${fmtMoney(m['mean_ending_balance_given_success'])}\n` +
    `- Mean ending balance given failure: ${fmtMoney(m['mean_ending_balance_given_failure'])}\n` +
    `- Success probability (subjective estimate): ${fmtPct(successProbability)}\n` +
    `- Optimistic (P90) vs pessimistic (P10) ending balances: ${fmtMoney(p.p90)} vs ${fmtMoney(p.p10)}\n` +
    `- Stay-put ending balance: ${fmtMoney(stayPutEndingBalance)}\n` +
    `- Probability the transition beats staying put: ${fmtPct(probabilityBeatsStayingPut)}\n` +
    `If the failure-path mean exceeds the success-path mean, argue staying put is the rational choice. ` +
    `Otherwise, argue the real danger is that the success probability estimate is inflated.\n\n${RULES}`;

  return [
    { name: 'Optimist', prompt: optimist },
    { name: 'Skeptic', prompt: skeptic },
    { name: 'Risk Manager', prompt: riskManager },
    { name: "Devil's Advocate", prompt: devilsAdvocate },
  ];
}
