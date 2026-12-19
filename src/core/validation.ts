/**
 * Generic, schema-driven variable validation.
 *
 * Given a DomainSchema (field definitions) and a raw input object, produce a
 * per-field report: pass/fail, missing required fields, soft warnings for
 * degenerate-but-valid values, coercions (numeric strings, etc.), and a
 * fully-resolved "cleaned variables" object (defaults applied).
 *
 * Hard constraint violations (ranges, distribution ordering, probability
 * bounds, cross-field rules) make the report invalid; degenerate-but-valid
 * inputs only produce warnings.
 */

import type { DomainPack, DomainSchema, DomainWarning, FieldDef } from './types.js';

export type FieldStatus = 'ok' | 'defaulted' | 'coerced' | 'warning' | 'error';

export interface FieldReport {
  field: string;
  present: boolean;
  status: FieldStatus;
  messages: string[];
  original: unknown;
  /** Cleaned value for this field, or null when it failed validation. */
  value: unknown;
}

export interface Coercion {
  field: string;
  from: unknown;
  to: unknown;
}

export interface ValidationReport {
  valid: boolean;
  fields: FieldReport[];
  missing_required: string[];
  warnings: DomainWarning[];
  coercions: Coercion[];
  /** Fully resolved variables (defaults applied), or null when invalid. */
  cleaned_variables: Record<string, unknown> | null;
}

export interface ValidateOptions {
  /** Field names to exclude entirely (the sensitivity sweep supplies these). */
  skip?: string[];
}

/**
 * Thrown by the runners when input variables fail validation.
 * Carries the full ValidationReport so callers (e.g. the MCP tool layer)
 * can surface per-field details.
 */
export class SimulationInputError extends Error {
  readonly report: ValidationReport;

  constructor(report: ValidationReport) {
    super(
      `invalid variables: ${report.fields.filter((f) => f.status === 'error').length} field error(s), ` +
        `${report.missing_required.length} missing required field(s); see the report`,
    );
    this.name = 'SimulationInputError';
    this.report = report;
  }
}

interface NumberParse {
  ok: boolean;
  value: number;
  coerced: boolean;
}

/** Accepts finite numbers and numeric strings; everything else fails. */
function toNumber(v: unknown): NumberParse {
  if (typeof v === 'number') {
    return { ok: Number.isFinite(v), value: v, coerced: false };
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.length === 0) return { ok: false, value: NaN, coerced: false };
    const n = Number(s);
    return { ok: Number.isFinite(n), value: n, coerced: true };
  }
  return { ok: false, value: NaN, coerced: false };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

interface FieldOutcome {
  status: FieldStatus;
  messages: string[];
  value: unknown | null;
  coercions: Coercion[];
  warnings: DomainWarning[];
}

function applyBounds(def: FieldDef, n: number, messages: string[]): void {
  if (def.min !== undefined && n < def.min) {
    messages.push(`must be >= ${def.min}`);
  }
  if (def.minExclusive !== undefined && n <= def.minExclusive) {
    messages.push(`must be > ${def.minExclusive}`);
  }
  if (def.max !== undefined && n > def.max) {
    messages.push(`must be <= ${def.max}`);
  }
}

/** Validate one present, non-null value against its field definition. */
function validateValue(def: FieldDef, raw: unknown): FieldOutcome {
  const messages: string[] = [];
  const coercions: Coercion[] = [];
  const warnings: DomainWarning[] = [];

  const fail = (): FieldOutcome => ({ status: 'error', messages, value: null, coercions, warnings });

  switch (def.type) {
    case 'number':
    case 'integer':
    case 'probability': {
      const parsed = toNumber(raw);
      if (!parsed.ok) {
        messages.push(
          def.type === 'integer'
            ? 'must be an integer (numeric strings are accepted)'
            : def.type === 'probability'
              ? 'must be a probability in [0, 1] (numeric strings are accepted)'
              : 'must be a finite number (numeric strings are accepted)',
        );
        return fail();
      }
      let n = parsed.value;
      if (def.type === 'integer' && !Number.isInteger(n)) {
        messages.push('must be an integer (numeric strings are accepted)');
        return fail();
      }
      if (def.type === 'probability' && (n < 0 || n > 1)) {
        messages.push('must be a probability in [0, 1]');
        return fail();
      }
      applyBounds(def, n, messages);
      if (messages.length > 0) return fail();
      n = def.type === 'integer' ? Math.trunc(n) : n;
      if (parsed.coerced) coercions.push({ field: def.name, from: raw, to: n });
      return { status: parsed.coerced ? 'coerced' : 'ok', messages, value: n, coercions, warnings };
    }

    case 'triangular': {
      if (!isPlainObject(raw)) {
        messages.push('must be an object { low, mode, high }');
        return fail();
      }
      const leaves: Array<'low' | 'mode' | 'high'> = ['low', 'mode', 'high'];
      const resolved: Record<string, number> = {};
      for (const leaf of leaves) {
        const parsed = toNumber(raw[leaf]);
        if (!parsed.ok) {
          messages.push(`triangular requires numeric low, mode, and high (got invalid ${leaf})`);
          return fail();
        }
        resolved[leaf] = parsed.value;
        if (parsed.coerced) coercions.push({ field: `${def.name}.${leaf}`, from: raw[leaf], to: parsed.value });
      }
      if (!(resolved.low <= resolved.mode && resolved.mode <= resolved.high)) {
        messages.push('triangular requires low <= mode <= high');
        return fail();
      }
      if (resolved.low === resolved.mode && resolved.mode === resolved.high) {
        warnings.push({
          field: def.name,
          message: 'degenerate triangular (point mass): low == mode == high, every draw returns the same value',
        });
      }
      return {
        status: warnings.length > 0 ? 'warning' : coercions.length > 0 ? 'coerced' : 'ok',
        messages,
        value: resolved,
        coercions,
        warnings,
      };
    }

    case 'normal': {
      if (!isPlainObject(raw)) {
        messages.push('must be an object { mean, stdev }');
        return fail();
      }
      const leaves: Array<'mean' | 'stdev'> = ['mean', 'stdev'];
      const resolved: Record<string, number> = {};
      for (const leaf of leaves) {
        const parsed = toNumber(raw[leaf]);
        if (!parsed.ok) {
          messages.push(`normal requires numeric mean and stdev (got invalid ${leaf})`);
          return fail();
        }
        resolved[leaf] = parsed.value;
        if (parsed.coerced) coercions.push({ field: `${def.name}.${leaf}`, from: raw[leaf], to: parsed.value });
      }
      if (resolved.stdev < 0) {
        messages.push('normal requires stdev >= 0');
        return fail();
      }
      if (resolved.stdev === 0) {
        warnings.push({
          field: def.name,
          message: 'zero stdev: every draw equals the mean (deterministic outcome)',
        });
      }
      return {
        status: warnings.length > 0 ? 'warning' : coercions.length > 0 ? 'coerced' : 'ok',
        messages,
        value: resolved,
        coercions,
        warnings,
      };
    }
  }
}

export function validateVariables(
  schema: DomainSchema,
  input: unknown,
  opts: ValidateOptions = {},
): ValidationReport {
  const fields: FieldReport[] = [];
  const missingRequired: string[] = [];
  const warnings: DomainWarning[] = [];
  const coercions: Coercion[] = [];
  const cleaned: Record<string, unknown> = {};
  let valid = true;

  const skip = new Set(opts.skip ?? []);
  const inputObj = isPlainObject(input) ? input : null;

  for (const def of schema.fields) {
    if (skip.has(def.name)) continue;

    if (!inputObj || !(def.name in inputObj) || inputObj[def.name] === undefined) {
      if (def.required) {
        missingRequired.push(def.name);
        fields.push({
          field: def.name,
          present: false,
          status: 'error',
          messages: ['required field is missing'],
          original: undefined,
          value: null,
        });
        valid = false;
      } else if ('default' in def) {
        cleaned[def.name] = def.default;
        fields.push({
          field: def.name,
          present: false,
          status: 'defaulted',
          messages: ['optional field not provided; default applied'],
          original: undefined,
          value: def.default,
        });
      } else {
        fields.push({
          field: def.name,
          present: false,
          status: 'ok',
          messages: ['optional field not provided'],
          original: undefined,
          value: null,
        });
      }
      continue;
    }

    const raw = inputObj[def.name];

    if (raw === null) {
      if (def.required) {
        fields.push({
          field: def.name,
          present: true,
          status: 'error',
          messages: ['required field must not be null'],
          original: raw,
          value: null,
        });
        valid = false;
      } else if ('default' in def) {
        cleaned[def.name] = def.default;
        fields.push({
          field: def.name,
          present: true,
          status: 'defaulted',
          messages: ['explicit null treated as not provided; default applied'],
          original: raw,
          value: def.default,
        });
      } else {
        fields.push({
          field: def.name,
          present: true,
          status: 'defaulted',
          messages: ['explicit null treated as not provided'],
          original: raw,
          value: null,
        });
      }
      continue;
    }

    const outcome = validateValue(def, raw);
    coercions.push(...outcome.coercions);
    warnings.push(...outcome.warnings);
    if (outcome.status === 'error') {
      valid = false;
      fields.push({
        field: def.name,
        present: true,
        status: 'error',
        messages: outcome.messages,
        original: raw,
        value: null,
      });
    } else {
      if (outcome.value !== null) cleaned[def.name] = outcome.value;
      fields.push({
        field: def.name,
        present: true,
        status: outcome.status,
        messages: outcome.messages,
        original: raw,
        value: outcome.value,
      });
    }
  }

  // Cross-field max rules (e.g. "this field must not exceed that field").
  // Evaluated after all fields are cleaned so forward references work; only
  // enforced when both this field and the referenced field hold numbers.
  for (const def of schema.fields) {
    if (skip.has(def.name) || def.maxField === undefined) continue;
    const value = cleaned[def.name];
    const reference = cleaned[def.maxField];
    if (typeof value !== 'number' || typeof reference !== 'number') continue;
    if (value > reference) {
      valid = false;
      delete cleaned[def.name];
      const report = fields.find((f) => f.field === def.name);
      if (report) {
        report.status = 'error';
        report.messages.push(`must be <= ${def.maxField} (${reference})`);
        report.value = null;
      }
    }
  }

  // Unknown keys are ignored but surfaced as soft warnings (catches typos
  // by the calling agent).
  if (inputObj) {
    const known = new Set(schema.fields.map((f) => f.name));
    for (const key of Object.keys(inputObj)) {
      if (!known.has(key)) {
        warnings.push({ field: key, message: 'unknown field: not part of this domain schema; ignored' });
      }
    }
  }

  return {
    valid,
    fields,
    missing_required: missingRequired,
    warnings,
    coercions,
    cleaned_variables: valid ? cleaned : null,
  };
}

/**
 * Validate input for a whole pack: schema validation plus the pack's
 * optional review() soft warnings (run only on valid, cleaned variables).
 */
export function validatePackInput(
  pack: DomainPack,
  input: unknown,
  opts: ValidateOptions = {},
): ValidationReport {
  const report = validateVariables(pack.schema, input, opts);
  if (report.valid && report.cleaned_variables && pack.review) {
    report.warnings = [...report.warnings, ...pack.review(report.cleaned_variables)];
  }
  return report;
}
