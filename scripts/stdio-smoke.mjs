#!/usr/bin/env node
/**
 * Stdio smoke test: run the BUILT server (dist/server/index.js) as a real
 * child process over stdio, list its tools, and call each of the six end
 * to end. Exits 0 on success, 1 on any failure.
 *
 * Usage: pnpm build && pnpm smoke
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/server/index.js');

const careerVariables = {
  current_monthly_income: 5000,
  new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
  monthly_expenses: 3000,
  current_savings: 15000,
  success_probability: 0.7,
  transition_period_months: 3,
};

const financialVariables = {
  initial_capital: 100000,
  expected_annual_return: { mean: 0.08, stdev: 0.15 },
  alternative_return: { mean: 0.05, stdev: 0.12 },
  time_horizon_years: 10,
  liquidity_need_year: 6,
};

function section(title) {
  console.log(`\n=== ${title} ===`);
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const payload = result.structuredContent ?? null;
  console.log(`\n--- tool: ${name} (isError: ${result.isError === true}) ---`);
  console.log(JSON.stringify(payload, null, 2));
  return result;
}

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
  });
  const client = new Client({ name: 'stdio-smoke', version: '0.1.0' });
  await client.connect(transport);

  section('listTools');
  const { tools } = await client.listTools();
  console.log(tools.map((t) => `${t.name}: ${t.description.split('\n')[0]}`).join('\n'));
  const names = tools.map((t) => t.name).sort();
  const expected = [
    'get_debate_brief',
    'get_variable_schema',
    'list_decision_domains',
    'run_sensitivity',
    'run_simulation',
    'validate_variables',
  ];
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    throw new Error(`tool list mismatch: ${names.join(', ')}`);
  }

  section('1. list_decision_domains');
  const domains = await call(client, 'list_decision_domains', {});

  section('2. get_variable_schema (career)');
  await call(client, 'get_variable_schema', { domain: 'career' });

  section('3. validate_variables (career, with a coercion and a warning)');
  await call(client, 'validate_variables', {
    domain: 'career',
    variables: { ...careerVariables, current_monthly_income: '5000', transition_period_months: 0 },
  });

  section('4. run_simulation (career, 10000 trials, seed 42)');
  const sim = await call(client, 'run_simulation', {
    domain: 'career',
    variables: careerVariables,
    trials: 10000,
    seed: 42,
  });
  if (sim.isError) throw new Error('run_simulation failed');

  section('4b. run_simulation (financial, default trials/seed, default path_correlation = 0)');
  await call(client, 'run_simulation', { domain: 'financial', variables: financialVariables });

  section('4c. run_simulation (financial, same inputs with path_correlation = 1 — fully shared shocks)');
  await call(client, 'run_simulation', {
    domain: 'financial',
    variables: { ...financialVariables, path_correlation: 1 },
  });

  section('5. run_sensitivity (career, sweep success_probability 0..1, 5 steps, seed 42)');
  const sweep = await call(client, 'run_sensitivity', {
    domain: 'career',
    variables: careerVariables,
    vary_variable: 'success_probability',
    range: { min: 0, max: 1 },
    steps: 5,
    seed: 42,
  });
  if (sweep.isError) throw new Error('run_sensitivity failed');

  section('5b. run_sensitivity (financial, sweep path_correlation -1..1, 5 steps, seed 0)');
  const rhoSweep = await call(client, 'run_sensitivity', {
    domain: 'financial',
    variables: financialVariables,
    vary_variable: 'path_correlation',
    range: { min: -1, max: 1 },
    steps: 5,
    seed: 0,
  });
  if (rhoSweep.isError) throw new Error('run_sensitivity (path_correlation) failed');

  section('6. get_debate_brief (career, from the run_simulation result above)');
  const brief = await call(client, 'get_debate_brief', {
    domain: 'career',
    simulation_results: sim.structuredContent,
  });
  if (brief.isError) throw new Error('get_debate_brief failed');
  const personas = brief.structuredContent?.personas ?? [];
  if (personas.length !== 4) throw new Error(`expected 4 personas, got ${personas.length}`);

  section('error path: validate_variables with bad input');
  await call(client, 'validate_variables', {
    domain: 'career',
    variables: { current_monthly_income: -5 },
  });

  await client.close();
  section('SMOKE OK');
}

main().catch((err) => {
  console.error('SMOKE FAILED:', err);
  process.exit(1);
});
