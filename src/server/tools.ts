/**
 * Registration of the six MCP tools.
 *
 * This layer routes by domain name through the registry and shapes errors
 * into structured JSON. It contains no domain knowledge and no LLM calls:
 * every tool returns pure data (the debate brief is a prompt FACTORY —
 * templates filled with numbers, never generated reasoning).
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getDomainPack, listDomainPacks } from '../domains/registry.js';
import { runSimulation } from '../core/monte-carlo.js';
import { runSweep } from '../core/sensitivity.js';
import { SimulationInputError, validatePackInput } from '../core/validation.js';
import type { SimulationResults } from '../core/types.js';

type ToolPayload = Record<string, unknown>;

function ok(payload: object) {
  const structured = payload as Record<string, unknown>;
  return {
    structuredContent: structured,
    content: [{ type: 'text' as const, text: JSON.stringify(structured, null, 2) }],
  };
}

function fail(code: string, message: string, extra: ToolPayload = {}) {
  const payload = { error: { code, message, ...extra } };
  return {
    isError: true,
    structuredContent: payload,
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

const domainArg = z.string().min(1).describe('Domain name (list them with list_decision_domains).');
const variablesArg = z
  .record(z.unknown())
  .describe('Raw variable values for the domain. Validate first with validate_variables.');
const seedArg = z
  .number()
  .int()
  .min(0)
  .max(4294967295)
  .default(0)
  .describe('Seed for the deterministic PRNG (uint32). Same seed = identical results. Default 0.');

export function registerTools(server: McpServer): void {
  server.registerTool(
    'list_decision_domains',
    {
      title: 'List decision domains',
      description: 'List every available decision domain with a short description of what it models.',
    },
    async () => {
      return ok({
        domains: listDomainPacks().map((p) => ({ name: p.name, description: p.description })),
      });
    },
  );

  server.registerTool(
    'get_variable_schema',
    {
      title: 'Get variable schema',
      description:
        'Get the variable schema for a domain: field names, types, ranges, defaults, required flags, ' +
        'and descriptions. Use it to extract variables from the user situation.',
      inputSchema: { domain: domainArg },
    },
    async ({ domain }) => {
      const pack = getDomainPack(domain);
      if (!pack) {
        return fail('UNKNOWN_DOMAIN', `Unknown domain '${domain}'.`, {
          available_domains: listDomainPacks().map((p) => p.name),
        });
      }
      return ok({ domain: pack.name, fields: pack.schema.fields });
    },
  );

  server.registerTool(
    'validate_variables',
    {
      title: 'Validate variables',
      description:
        'Validate raw variables against a domain schema. Returns pass/fail per field, missing required ' +
        'fields, soft warnings, coerced values, and a cleaned variables object with defaults applied.',
      inputSchema: { domain: domainArg, variables: variablesArg },
    },
    async ({ domain, variables }) => {
      const pack = getDomainPack(domain);
      if (!pack) {
        return fail('UNKNOWN_DOMAIN', `Unknown domain '${domain}'.`, {
          available_domains: listDomainPacks().map((p) => p.name),
        });
      }
      const report = validatePackInput(pack, variables);
      return ok({
        domain: pack.name,
        valid: report.valid,
        fields: report.fields,
        missing_required: report.missing_required,
        warnings: report.warnings,
        coercions: report.coercions,
        cleaned_variables: report.cleaned_variables,
      });
    },
  );

  server.registerTool(
    'run_simulation',
    {
      title: 'Run Monte Carlo simulation',
      description:
        'Run a Monte Carlo simulation for a domain (default 10,000 trials, deterministic given the seed). ' +
        'Returns outcome percentiles (P10/P50/P90), domain probability metrics, risk bands, soft warnings, ' +
        'the list of subjective inputs, and a disclaimer. Not advice of any kind. ' +
        'Never estimate a figure for a changed assumption. Call run_simulation with the changed variables and quote that result.',
      inputSchema: {
        domain: domainArg,
        variables: variablesArg,
        trials: z
          .number()
          .int()
          .min(1)
          .max(1_000_000)
          .default(10_000)
          .describe('Number of Monte Carlo trials (1 to 1,000,000). Default 10,000.'),
        seed: seedArg,
      },
    },
    async ({ domain, variables, trials, seed }) => {
      const pack = getDomainPack(domain);
      if (!pack) {
        return fail('UNKNOWN_DOMAIN', `Unknown domain '${domain}'.`, {
          available_domains: listDomainPacks().map((p) => p.name),
        });
      }
      try {
        return ok(runSimulation(pack, variables, { trials, seed }));
      } catch (e) {
        if (e instanceof SimulationInputError) {
          return fail(
            'INVALID_VARIABLES',
            'One or more variables failed validation; run validate_variables for details.',
            { validation: e.report },
          );
        }
        throw e;
      }
    },
  );

  server.registerTool(
    'run_sensitivity',
    {
      title: 'Run sensitivity sweep',
      description:
        'Sweep ONE scalar variable across a range (all other variables held fixed) and return the ' +
        'response curve of the domain sensitivity metric versus the variable value. Single-variable only. ' +
        'The same seed is reused at every step for smooth, comparable curves.',
      inputSchema: {
        domain: domainArg,
        variables: variablesArg,
        vary_variable: z.string().min(1).describe('Name of the scalar variable to sweep.'),
        range: z
          .object({
            min: z.number().finite().describe('Sweep start (inclusive).'),
            max: z.number().finite().describe('Sweep end (inclusive).'),
          })
          .describe('Sweep range; must lie within the field bounds declared in the schema.'),
        steps: z
          .number()
          .int()
          .min(2)
          .max(100)
          .default(10)
          .describe('Number of curve points requested (integer sweeps may dedupe). Default 10.'),
        seed: seedArg,
      },
    },
    async ({ domain, variables, vary_variable, range, steps, seed }) => {
      const pack = getDomainPack(domain);
      if (!pack) {
        return fail('UNKNOWN_DOMAIN', `Unknown domain '${domain}'.`, {
          available_domains: listDomainPacks().map((p) => p.name),
        });
      }
      try {
        return ok(runSweep(pack, variables, vary_variable, range, { steps, seed }));
      } catch (e) {
        if (e instanceof SimulationInputError) {
          return fail(
            'INVALID_VARIABLES',
            'The sweep could not run; see the attached validation report (bad variables, unknown or ' +
              'structured variable, or a range outside the field bounds).',
            { validation: e.report },
          );
        }
        throw e;
      }
    },
  );

  server.registerTool(
    'get_debate_brief',
    {
      title: 'Get debate brief',
      description:
        'Given a previous run_simulation result, return four persona prompts (Optimist, Skeptic, ' +
        'Risk Manager, Devil\'s Advocate) that quote the actual numbers. This is a prompt factory: YOUR ' +
        'model does the debating, using only the quoted figures.',
      inputSchema: {
        domain: domainArg,
        simulation_results: variablesArg.describe(
          'The structured result object returned by a previous run_simulation call for this domain.',
        ),
      },
    },
    async ({ domain, simulation_results }) => {
      const pack = getDomainPack(domain);
      if (!pack) {
        return fail('UNKNOWN_DOMAIN', `Unknown domain '${domain}'.`, {
          available_domains: listDomainPacks().map((p) => p.name),
        });
      }
      const results = simulation_results as Partial<SimulationResults> | null;
      const looksLikeResults =
        typeof results === 'object' &&
        results !== null &&
        typeof results.summary === 'object' &&
        results.summary !== null &&
        typeof results.summary.metrics === 'object' &&
        results.summary.metrics !== null;
      if (!looksLikeResults) {
        return fail(
          'INVALID_SIMULATION_RESULTS',
          'simulation_results must be the structured object returned by a previous run_simulation call ' +
            'for this domain (expected at least { summary: { metrics, percentiles, risk_bands, ... } }).',
        );
      }
      if (typeof results!.domain === 'string' && results!.domain !== pack.name) {
        return fail(
          'INVALID_SIMULATION_RESULTS',
          `These simulation results came from the '${results!.domain}' domain but '${pack.name}' was requested.`,
        );
      }
      return ok({
        domain: pack.name,
        personas: pack.debatePersonas(results as SimulationResults),
      });
    },
  );
}
