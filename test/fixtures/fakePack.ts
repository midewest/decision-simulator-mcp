import type {
  DomainPack,
  DomainWarning,
  PersonaPrompt,
  SimulationResults,
  TrialResult,
} from '../../src/core/types.js';
import { bernoulli } from '../../src/core/distributions.js';
import { mean, percentiles } from '../../src/core/stats.js';

/**
 * Test-only domain pack ("wager").
 *
 * Core is proven domain-agnostic by running every core unit test against
 * this fake pack instead of the shipped career/financial packs. It models a
 * series of wagers: enough structure to exercise every part of the pack
 * contract (schema, simulate, summarize, sensitivity metric, personas,
 * review hook) while staying trivial to reason about.
 */

export interface WagerTrial extends TrialResult {
  won_any: boolean;
  net_total: number;
  rounds: number;
}

export const fakePack: DomainPack = {
  name: 'wager',
  description: 'Test-only domain: a series of wagers with a subjective win probability.',
  schema: {
    fields: [
      { name: 'rounds', type: 'integer', required: true, min: 1, max: 100, description: 'Number of wagers.' },
      {
        name: 'win_probability',
        type: 'probability',
        required: true,
        subjective: true,
        description: 'Chance of winning each wager (estimate).',
      },
      { name: 'payout', type: 'number', required: true, min: 0, description: 'Paid out on a win.' },
      { name: 'cost', type: 'number', required: true, min: 0, description: 'Paid per round.' },
      { name: 'bonus', type: 'number', required: false, min: 0, default: 0, description: 'Flat bonus added to the final net.' },
      {
        name: 'rounds_cap',
        type: 'integer',
        required: false,
        min: 1,
        default: null,
        maxField: 'rounds',
        description: 'Optional cap that must not exceed rounds (exercises the cross-field max rule).',
      },
    ],
  },

  simulate(variables, rng) {
    const v = variables as unknown as {
      rounds: number;
      win_probability: number;
      payout: number;
      cost: number;
      bonus: number;
    };
    let net = 0;
    let wonAny = false;
    for (let i = 0; i < v.rounds; i++) {
      if (bernoulli(rng, v.win_probability)) {
        net += v.payout - v.cost;
        wonAny = true;
      } else {
        net -= v.cost;
      }
    }
    net += v.bonus;
    return { won_any: wonAny, net_total: net, rounds: v.rounds } satisfies WagerTrial;
  },

  summarize(trials) {
    const wt = trials as WagerTrial[];
    const n = wt.length;
    const wins = wt.filter((t) => t.won_any).length;
    const winAnyProbability = n > 0 ? wins / n : null;
    return {
      percentiles: { net_total: percentiles(wt.map((t) => t.net_total)) },
      metrics: {
        win_any_probability: winAnyProbability,
        mean_net_total: mean(wt.map((t) => t.net_total)),
      },
      risk_band: winAnyProbability === null ? null : winAnyProbability >= 0.5 ? 'Winning' : 'Losing',
      risk_bands: [
        { label: 'Winning', condition: 'win_any_probability >= 0.5' },
        { label: 'Losing', condition: 'win_any_probability < 0.5' },
      ],
    };
  },

  sensitivityMetric: 'win_any_probability',

  debatePersonas(results: SimulationResults): PersonaPrompt[] {
    const p = results.summary.metrics['win_any_probability'] ?? null;
    const pct = p === null ? 'not available' : `${(p * 100).toFixed(1)}%`;
    return [
      {
        name: 'Optimist',
        prompt:
          `Wager debate (test fixture). Across ${results.trials} trials (seed ${results.seed}), ` +
          `the win-any probability was ${pct}. Argue for the wager citing only this number.`,
      },
    ];
  },

  review(variables): DomainWarning[] {
    const v = variables as unknown as { payout: number; cost: number; win_probability: number };
    const warnings: DomainWarning[] = [];
    if (v.payout > 0 && v.cost > v.payout) {
      warnings.push({
        field: 'payout',
        message: 'cost exceeds payout: every winning round still loses money overall',
      });
    }
    if (v.win_probability === 0 || v.win_probability === 1) {
      warnings.push({ field: 'win_probability', message: 'degenerate probability (outcome is certain)' });
    }
    return warnings;
  },
};
