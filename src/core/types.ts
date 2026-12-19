/**
 * Core type declarations shared across the engine layers.
 *
 * This module contains ONLY types (no runtime behavior) so that the core
 * engine, domain packs, and MCP shell share one contract.
 *
 * Nothing here may reference a concrete decision domain — see
 * test/architecture.test.ts.
 */

import type { Rng } from './rng.js';

export type { Rng } from './rng.js';

// ---------------------------------------------------------------------------
// Field schemas
// ---------------------------------------------------------------------------

/** Field types that hold a single scalar value (sweepable in sensitivity). */
export type ScalarFieldType = 'number' | 'integer' | 'probability';

/** All first-class field types, including structured distribution fields. */
export type FieldType = ScalarFieldType | 'triangular' | 'normal';

export interface FieldDef {
  /** Variable name as the calling agent will pass it (snake_case). */
  name: string;
  type: FieldType;
  required: boolean;
  /** Human/LLM-readable explanation of the variable. */
  description: string;
  /** Inclusive lower bound for number/integer fields. */
  min?: number;
  /** Inclusive upper bound for number/integer fields. */
  max?: number;
  /** Exclusive lower bound for number/integer fields (value must be strictly greater). */
  minExclusive?: number;
  /**
   * Cross-field constraint: this field's value must be <= the value of the
   * referenced field (when both are present and valid).
   */
  maxField?: string;
  /** Value used when an optional field is absent or explicitly null. */
  default?: unknown;
  /** Marks the field as a user/model estimate rather than an observable fact. */
  subjective?: boolean;
}

export interface DomainSchema {
  fields: FieldDef[];
}

// ---------------------------------------------------------------------------
// Trials and summaries
// ---------------------------------------------------------------------------

/** One Monte Carlo trial. Shape is domain-defined; must be JSON-serializable. */
export interface TrialResult {
  [key: string]: unknown;
}

export interface Percentiles {
  p10: number;
  p50: number;
  p90: number;
}

export interface PercentileMap {
  [metricKey: string]: Percentiles;
}

export type MetricValue = number | null;

export interface MetricMap {
  [metricKey: string]: MetricValue;
}

export interface RiskBand {
  label: string;
  /** Human-readable description of when this band applies. */
  condition: string;
}

/** The summary a domain pack derives from its trial results. */
export interface SimulationSummary {
  percentiles: PercentileMap;
  metrics: MetricMap;
  /** Which risk band the results fall into, or null if undecidable. */
  risk_band: string | null;
  risk_bands: RiskBand[];
}

// ---------------------------------------------------------------------------
// Soft warnings
// ---------------------------------------------------------------------------

export interface DomainWarning {
  field: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Full simulation / sensitivity results
// ---------------------------------------------------------------------------

export interface SimulationResults {
  domain: string;
  trials: number;
  seed: number;
  /** Cleaned variables actually used by the simulation. */
  variables: Record<string, unknown>;
  summary: SimulationSummary;
  /** Field names whose values are user/model estimates, not facts. */
  subjective_inputs: string[];
  warnings: DomainWarning[];
  disclaimer: string;
}

export interface SensitivityPoint {
  /** Value of the swept variable at this step. */
  value: number;
  /** Value of the pack's declared sensitivity metric at this step. */
  metric: MetricValue;
}

export interface SensitivityResults {
  domain: string;
  vary_variable: string;
  range: { min: number; max: number };
  steps_requested: number;
  /** Number of curve points actually produced (integer sweeps may dedupe). */
  points: number;
  /** Name of the summary metric the curve reports. */
  metric: string;
  seed: number;
  curve: SensitivityPoint[];
  disclaimer: string;
}

// ---------------------------------------------------------------------------
// Debate briefs
// ---------------------------------------------------------------------------

export interface PersonaPrompt {
  name: string;
  prompt: string;
}

// ---------------------------------------------------------------------------
// Domain pack contract
// ---------------------------------------------------------------------------

/**
 * A decision domain. Implement this interface to add a domain; never put
 * domain knowledge anywhere in src/core or src/server.
 */
export interface DomainPack {
  name: string;
  description: string;
  schema: DomainSchema;
  /** One trial of the domain math. Must be deterministic given (variables, rng). */
  simulate(variables: Record<string, unknown>, rng: Rng): TrialResult;
  /** Derive domain metrics, percentiles, and risk bands from trials. */
  summarize(trials: TrialResult[]): SimulationSummary;
  /** Which key of `summarize(...).metrics` a sensitivity sweep reports. */
  sensitivityMetric: string;
  /** Prompt factory: quote real numbers from the results; never reason. */
  debatePersonas(results: SimulationResults): PersonaPrompt[];
  /** Optional soft warnings for degenerate-but-valid variable combinations. */
  review?(variables: Record<string, unknown>): DomainWarning[];
  /**
   * Optional hook to augment the summary with variable-dependent metrics.
   * Called after `summarize()` with the trials, cleaned variables, and base summary.
   * Returns the possibly-augmented summary.
   */
  postSummarize?(
    trials: TrialResult[],
    variables: Record<string, unknown>,
    summary: SimulationSummary
  ): SimulationSummary;
}
