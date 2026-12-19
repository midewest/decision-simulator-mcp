import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../../src/server/build.js';

let client: Client;

beforeAll(async () => {
  const server = buildServer();
  client = new Client({ name: 'integration-test', version: '0.0.1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
});

afterAll(async () => {
  await client.close();
});

function sc<T>(result: unknown): T {
  return (result as { structuredContent?: unknown }).structuredContent as T;
}

const careerVariables = {
  current_monthly_income: 5000,
  new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
  monthly_expenses: 3000,
  current_savings: 2000,
  success_probability: 0.7,
  transition_period_months: 2,
};

const financialVariables = {
  initial_capital: 100_000,
  expected_annual_return: { mean: 0.08, stdev: 0.15 },
  alternative_return: { mean: 0.05, stdev: 0.12 },
  time_horizon_years: 10,
};

describe('tool listing', () => {
  it('exposes exactly the six specified tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_debate_brief',
      'get_variable_schema',
      'list_decision_domains',
      'run_sensitivity',
      'run_simulation',
      'validate_variables',
    ]);
    for (const tool of tools) {
      expect(tool.description!.length).toBeGreaterThan(20);
    }
  });

  it('run_simulation description contains "Never estimate" rule', async () => {
    const { tools } = await client.listTools();
    const runSimTool = tools.find(t => t.name === 'run_simulation');
    expect(runSimTool).toBeDefined();
    expect(runSimTool!.description).toContain('Never estimate');
  });
});

describe('list_decision_domains', () => {
  it('returns both shipped domains with descriptions', async () => {
    const result = await client.callTool({ name: 'list_decision_domains', arguments: {} });
    const data = sc<{ domains: { name: string; description: string }[] }>(result);
    expect(result.isError).toBeFalsy();
    expect(data.domains.map((d) => d.name).sort()).toEqual(['career', 'financial']);
    for (const d of data.domains) expect(d.description.length).toBeGreaterThan(20);
  });
});

describe('get_variable_schema', () => {
  it('returns the variable schema for a known domain', async () => {
    const result = await client.callTool({ name: 'get_variable_schema', arguments: { domain: 'career' } });
    const data = sc<{ domain: string; fields: { name: string; type: string; required: boolean }[] }>(result);
    expect(data.domain).toBe('career');
    expect(data.fields.length).toBe(10);
    const success = data.fields.find((f) => f.name === 'success_probability')!;
    expect(success.type).toBe('probability');
    expect(success.required).toBe(true);
  });

  it('fails with UNKNOWN_DOMAIN for an unknown domain, listing available ones', async () => {
    const result = await client.callTool({ name: 'get_variable_schema', arguments: { domain: 'nope' } });
    expect(result.isError).toBe(true);
    const data = sc<{ error: { code: string; available_domains: string[] } }>(result);
    expect(data.error.code).toBe('UNKNOWN_DOMAIN');
    expect(data.error.available_domains.sort()).toEqual(['career', 'financial']);
  });
});

describe('validate_variables', () => {
  it('validates, reports per-field detail, and returns cleaned variables with defaults', async () => {
    const result = await client.callTool({
      name: 'validate_variables',
      arguments: { domain: 'career', variables: { ...careerVariables, current_monthly_income: '6000' } },
    });
    const data = sc<{
      domain: string;
      valid: boolean;
      fields: { field: string; status: string }[];
      missing_required: string[];
      warnings: { field: string; message: string }[];
      coercions: { field: string; from: unknown; to: unknown }[];
      cleaned_variables: Record<string, unknown>;
    }>(result);
    expect(data.valid).toBe(true);
    expect(data.coercions).toEqual([{ field: 'current_monthly_income', from: '6000', to: 6000 }]);
    expect(data.cleaned_variables['time_horizon_months']).toBe(24); // default applied
    expect(data.cleaned_variables['current_monthly_income']).toBe(6000);
  });

  it('reports missing required fields and out-of-range errors without cleaning', async () => {
    const result = await client.callTool({
      name: 'validate_variables',
      arguments: {
        domain: 'career',
        variables: { current_monthly_income: -5, monthly_expenses: 100, new_income_estimate: { low: 9, mode: 2, high: 5 } },
      },
    });
    const data = sc<{ valid: boolean; missing_required: string[]; cleaned_variables: unknown }>(result);
    expect(data.valid).toBe(false);
    expect(data.missing_required).toContain('success_probability');
    expect(data.cleaned_variables).toBeNull();
  });
});

describe('run_simulation', () => {
  it('runs the career domain end to end with structured output', async () => {
    const args = { domain: 'career', variables: careerVariables, trials: 2000, seed: 5 };
    const result = await client.callTool({ name: 'run_simulation', arguments: args });
    const data = sc<{
      domain: string;
      trials: number;
      seed: number;
      summary: {
        metrics: Record<string, number | null>;
        percentiles: Record<string, { p10: number; p50: number; p90: number }>;
        risk_band: string;
      };
      subjective_inputs: string[];
      disclaimer: string;
    }>(result);
    expect(data.domain).toBe('career');
    expect(data.trials).toBe(2000);
    expect(data.summary.metrics['ruin_probability']).toBeGreaterThanOrEqual(0);
    expect(data.summary.metrics['ruin_probability']).toBeLessThanOrEqual(1);
    expect(data.summary.percentiles['ending_balance'].p10).toBeLessThanOrEqual(data.summary.percentiles['ending_balance'].p90);
    expect(data.subjective_inputs).toContain('success_probability');
    expect(data.disclaimer).toContain('not professional advice');

    // Determinism through the whole MCP stack.
    const again = await client.callTool({ name: 'run_simulation', arguments: args });
    expect(sc(again)).toEqual(data);
  });

  it('runs the financial domain and reports null underwater when no liquidity year is set', async () => {
    const result = await client.callTool({
      name: 'run_simulation',
      arguments: { domain: 'financial', variables: financialVariables, trials: 2000, seed: 9 },
    });
    const data = sc<{ summary: { metrics: Record<string, number | null> } }>(result);
    const beats = data.summary.metrics['probability_option_beats_alternative']!;
    expect(beats).toBeGreaterThan(0);
    expect(beats).toBeLessThanOrEqual(1);
    expect(data.summary.metrics['probability_underwater_at_liquidity_year']).toBeNull();
  });

  it('returns an INVALID_VARIABLES error carrying the validation report', async () => {
    const result = await client.callTool({
      name: 'run_simulation',
      arguments: {
        domain: 'career',
        variables: { ...careerVariables, new_income_estimate: { low: 9, mode: 2, high: 5 } },
        trials: 100,
      },
    });
    expect(result.isError).toBe(true);
    const data = sc<{ error: { code: string; validation: { valid: boolean } } }>(result);
    expect(data.error.code).toBe('INVALID_VARIABLES');
    expect(data.error.validation.valid).toBe(false);
  });

  it('rejects unknown domains and malformed params', async () => {
    const unknown = await client.callTool({
      name: 'run_simulation',
      arguments: { domain: 'nope', variables: careerVariables },
    });
    expect(unknown.isError).toBe(true);
    expect(sc<{ error: { code: string } }>(unknown).error.code).toBe('UNKNOWN_DOMAIN');

    // Zod-level param validation failures surface as isError results with
    // the parse message in content (the SDK client does not reject).
    const badParams = await client.callTool({
      name: 'run_simulation',
      arguments: { domain: 'career', variables: careerVariables, trials: 0 },
    });
    expect(badParams.isError).toBe(true);
    expect(JSON.stringify(badParams.content)).toContain('trials');
  });
});

describe('run_sensitivity', () => {
  it('sweeps success_probability and returns a monotone ruin curve', async () => {
    const result = await client.callTool({
      name: 'run_sensitivity',
      arguments: {
        domain: 'career',
        variables: careerVariables,
        vary_variable: 'success_probability',
        range: { min: 0, max: 1 },
        steps: 5,
        seed: 7,
      },
    });
    const data = sc<{
      vary_variable: string;
      metric: string;
      curve: { value: number; metric: number | null }[];
      disclaimer: string;
    }>(result);
    expect(data.vary_variable).toBe('success_probability');
    expect(data.metric).toBe('ruin_probability');
    expect(data.curve.map((p) => p.value)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    for (let i = 1; i < data.curve.length; i++) {
      expect(data.curve[i]!.metric).toBeLessThanOrEqual(data.curve[i - 1]!.metric!);
    }
    expect(data.disclaimer).toContain('simplified decision-support model');
  });

  it('returns INVALID_VARIABLES for a range outside the field bounds', async () => {
    const result = await client.callTool({
      name: 'run_sensitivity',
      arguments: {
        domain: 'career',
        variables: careerVariables,
        vary_variable: 'success_probability',
        range: { min: 0, max: 2 },
        steps: 3,
      },
    });
    expect(result.isError).toBe(true);
    expect(sc<{ error: { code: string } }>(result).error.code).toBe('INVALID_VARIABLES');
  });
});

describe('get_debate_brief', () => {
  it('produces four personas quoting the simulation numbers', async () => {
    const sim = await client.callTool({
      name: 'run_simulation',
      arguments: { domain: 'career', variables: careerVariables, trials: 2000, seed: 5 },
    });
    const simulationResults = sim.structuredContent;

    const brief = await client.callTool({
      name: 'get_debate_brief',
      arguments: { domain: 'career', simulation_results: simulationResults },
    });
    const data = sc<{ domain: string; personas: { name: string; prompt: string }[] }>(brief);
    expect(data.domain).toBe('career');
    expect(data.personas.map((p) => p.name)).toEqual(['Optimist', 'Skeptic', 'Risk Manager', "Devil's Advocate"]);
    // The risk band and the formatted ruin probability must appear in the prompts.
    const simData = sim.structuredContent as { summary: { metrics: Record<string, number | null>; risk_band: string } };
    const ruinPct = (simData.summary.metrics['ruin_probability']! * 100).toFixed(1) + '%';
    const joined = data.personas.map((p) => p.prompt).join('\n');
    expect(joined).toContain(ruinPct);
    expect(joined).toContain('2,000'); // trial count quoted
  });

  it('rejects malformed simulation_results', async () => {
    const result = await client.callTool({
      name: 'get_debate_brief',
      arguments: { domain: 'career', simulation_results: { summary: 42 } },
    });
    expect(result.isError).toBe(true);
    expect(sc<{ error: { code: string } }>(result).error.code).toBe('INVALID_SIMULATION_RESULTS');
  });

  it('rejects results from a different domain when the domain field is present', async () => {
    const sim = await client.callTool({
      name: 'run_simulation',
      arguments: { domain: 'financial', variables: financialVariables, trials: 500, seed: 2 },
    });
    const result = await client.callTool({
      name: 'get_debate_brief',
      arguments: { domain: 'career', simulation_results: sim.structuredContent },
    });
    expect(result.isError).toBe(true);
    expect(sc<{ error: { code: string } }>(result).error.code).toBe('INVALID_SIMULATION_RESULTS');
  });
});
