import { describe, expect, it } from 'vitest';
import { validatePackInput, validateVariables } from '../../src/core/validation.js';
import type { DomainSchema } from '../../src/core/types.js';
import { fakePack } from '../fixtures/fakePack.js';

// A standalone schema exercising every generic field type (the fake pack
// only uses scalars; structured types are checked here without any domain).
const typeSchema: DomainSchema = {
  fields: [
    { name: 'amount', type: 'number', required: true, min: 0, description: 'd' },
    { name: 'count', type: 'integer', required: true, min: 1, max: 10, description: 'd' },
    { name: 'chance', type: 'probability', required: true, description: 'd' },
    { name: 'spread', type: 'triangular', required: true, description: 'd' },
    { name: 'returns', type: 'normal', required: true, description: 'd' },
    { name: 'tip', type: 'number', required: false, min: 0, default: 7, description: 'd' },
    { name: 'entry_fee', type: 'number', required: false, minExclusive: 0, default: 1, description: 'd' },
  ],
};

const validTypedInput = {
  amount: 5,
  count: 3,
  chance: 0.5,
  spread: { low: 1, mode: 2, high: 4 },
  returns: { mean: 0.1, stdev: 0.2 },
};

describe('validateVariables (scalar types)', () => {
  it('accepts valid input and applies defaults for optional fields', () => {
    const report = validateVariables(typeSchema, validTypedInput);
    expect(report.valid).toBe(true);
    expect(report.missing_required).toEqual([]);
    expect(report.cleaned_variables).toEqual({
      amount: 5,
      count: 3,
      chance: 0.5,
      spread: { low: 1, mode: 2, high: 4 },
      returns: { mean: 0.1, stdev: 0.2 },
      tip: 7,
      entry_fee: 1,
    });
  });

  it('reports missing required fields and rejects the input', () => {
    const report = validateVariables(typeSchema, { amount: 5 });
    expect(report.valid).toBe(false);
    expect(report.missing_required.sort()).toEqual(['chance', 'count', 'returns', 'spread']);
    expect(report.cleaned_variables).toBeNull();
  });

  it('rejects numbers below the declared min', () => {
    const report = validateVariables(typeSchema, { ...validTypedInput, amount: -1 });
    expect(report.valid).toBe(false);
    const amount = report.fields.find((f) => f.field === 'amount');
    expect(amount?.status).toBe('error');
    expect(amount?.messages.join(' ')).toContain('>= 0');
  });

  it('rejects integers above the declared max and non-integer values', () => {
    const tooBig = validateVariables(typeSchema, { ...validTypedInput, count: 11 });
    expect(tooBig.valid).toBe(false);
    expect(tooBig.fields.find((f) => f.field === 'count')?.messages.join(' ')).toContain('<= 10');

    const fractional = validateVariables(typeSchema, { ...validTypedInput, count: 2.5 });
    expect(fractional.valid).toBe(false);
    expect(fractional.fields.find((f) => f.field === 'count')?.messages.join(' ')).toContain('integer');
  });

  it('rejects probabilities outside [0, 1]', () => {
    for (const bad of [-0.01, 1.5, 42]) {
      const report = validateVariables(typeSchema, { ...validTypedInput, chance: bad });
      expect(report.valid).toBe(false);
      expect(report.fields.find((f) => f.field === 'chance')?.status).toBe('error');
    }
  });

  it('rejects NaN, Infinity, booleans, and non-numeric strings for numeric fields', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, true, 'abc', '']) {
      const report = validateVariables(typeSchema, { ...validTypedInput, amount: bad });
      expect(report.valid).toBe(false);
      const amount = report.fields.find((f) => f.field === 'amount');
      expect(amount?.status).toBe('error');
    }
  });

  it('coerces numeric strings and records the coercion', () => {
    const report = validateVariables(typeSchema, {
      ...validTypedInput,
      amount: '12.5',
      count: '3',
      chance: '0.25',
    });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables?.amount).toBe(12.5);
    expect(report.cleaned_variables?.count).toBe(3);
    expect(report.cleaned_variables?.chance).toBe(0.25);
    const coercedFields = report.coercions.map((c) => c.field).sort();
    expect(coercedFields).toEqual(['amount', 'chance', 'count']);
  });

  it('treats explicit null on an optional field as absent (default applied)', () => {
    const report = validateVariables(typeSchema, { ...validTypedInput, tip: null });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables?.tip).toBe(7);
  });

  it('rejects explicit null on a required field', () => {
    const report = validateVariables(typeSchema, { ...validTypedInput, amount: null });
    expect(report.valid).toBe(false);
    expect(report.fields.find((f) => f.field === 'amount')?.status).toBe('error');
  });

  it('rejects a non-object variables payload', () => {
    for (const bad of [null, 5, 'x', []]) {
      const report = validateVariables(typeSchema, bad as unknown as Record<string, unknown>);
      expect(report.valid).toBe(false);
      // A non-object payload means every required field is missing; the
      // per-field breakdown is kept because it is more useful to callers.
      expect(report.missing_required.sort()).toEqual(['amount', 'chance', 'count', 'returns', 'spread']);
      expect(report.cleaned_variables).toBeNull();
    }
  });

  it('warns (but passes) on unknown keys, and omits them from cleaned variables', () => {
    const report = validateVariables(typeSchema, { ...validTypedInput, oops: 1 } as Record<string, unknown>);
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.field === 'oops')).toBe(true);
    expect(report.cleaned_variables).not.toHaveProperty('oops');
  });

  it('enforces exclusive minima (value must be strictly greater)', () => {
    const zero = validateVariables(typeSchema, { ...validTypedInput, entry_fee: 0 });
    expect(zero.valid).toBe(false);
    expect(zero.fields.find((f) => f.field === 'entry_fee')?.messages.join(' ')).toContain('> 0');

    const tiny = validateVariables(typeSchema, { ...validTypedInput, entry_fee: 0.01 });
    expect(tiny.valid).toBe(true);
    expect(tiny.cleaned_variables?.entry_fee).toBe(0.01);

    const defaulted = validateVariables(typeSchema, validTypedInput);
    expect(defaulted.cleaned_variables?.entry_fee).toBe(1);
  });
});

describe('validateVariables (structured types)', () => {
  it('rejects triangular with low > mode or mode > high', () => {
    const lowGtMode = validateVariables(typeSchema, {
      ...validTypedInput,
      spread: { low: 5, mode: 2, high: 8 },
    });
    expect(lowGtMode.valid).toBe(false);
    expect(lowGtMode.fields.find((f) => f.field === 'spread')?.messages.join(' ')).toContain('low <= mode <= high');

    const modeGtHigh = validateVariables(typeSchema, {
      ...validTypedInput,
      spread: { low: 1, mode: 9, high: 8 },
    });
    expect(modeGtHigh.valid).toBe(false);
    expect(modeGtHigh.fields.find((f) => f.field === 'spread')?.messages.join(' ')).toContain('low <= mode <= high');
  });

  it('warns (but passes) on a fully degenerate triangular', () => {
    const report = validateVariables(typeSchema, {
      ...validTypedInput,
      spread: { low: 3, mode: 3, high: 3 },
    });
    expect(report.valid).toBe(true);
    expect(report.fields.find((f) => f.field === 'spread')?.status).toBe('warning');
    expect(report.warnings.some((w) => w.field === 'spread' && w.message.includes('degenerate'))).toBe(true);
  });

  it('rejects normal with negative stdev', () => {
    const report = validateVariables(typeSchema, {
      ...validTypedInput,
      returns: { mean: 0.1, stdev: -0.2 },
    });
    expect(report.valid).toBe(false);
    expect(report.fields.find((f) => f.field === 'returns')?.messages.join(' ')).toContain('stdev');
  });

  it('warns (but passes) on zero stdev normal', () => {
    const report = validateVariables(typeSchema, {
      ...validTypedInput,
      returns: { mean: 0.1, stdev: 0 },
    });
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.field === 'returns' && w.message.includes('zero'))).toBe(true);
  });

  it('coerces numeric-string leaves inside structured fields', () => {
    const report = validateVariables(typeSchema, {
      ...validTypedInput,
      spread: { low: '1', mode: '2', high: '4' },
      returns: { mean: '0.1', stdev: '0.2' },
    });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables?.spread).toEqual({ low: 1, mode: 2, high: 4 });
    expect(report.cleaned_variables?.returns).toEqual({ mean: 0.1, stdev: 0.2 });
  });

  it('rejects structured fields that are not objects', () => {
    for (const bad of [5, 'x', null, [1, 2, 3]]) {
      const report = validateVariables(typeSchema, { ...validTypedInput, spread: bad });
      expect(report.valid).toBe(false);
      expect(report.fields.find((f) => f.field === 'spread')?.status).toBe('error');
    }
  });
});

describe('validateVariables (skip option, used by sensitivity sweeps)', () => {
  it('skips the listed field entirely (missing required is not an error)', () => {
    const report = validateVariables(typeSchema, { ...validTypedInput }, { skip: ['count'] });
    expect(report.valid).toBe(true);
    expect(report.fields.find((f) => f.field === 'count')).toBeUndefined();
    expect(report.cleaned_variables).not.toHaveProperty('count');
  });
});

describe('validateVariables (cross-field maxField rule)', () => {
  const base = { rounds: 5, win_probability: 0.4, payout: 3, cost: 1 };

  it('accepts a value within the referenced field value', () => {
    const report = validatePackInput(fakePack, { ...base, rounds_cap: 5 });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables?.rounds_cap).toBe(5);
  });

  it('rejects a value exceeding the referenced field value', () => {
    const report = validatePackInput(fakePack, { ...base, rounds_cap: 7 });
    expect(report.valid).toBe(false);
    const cap = report.fields.find((f) => f.field === 'rounds_cap');
    expect(cap?.status).toBe('error');
    expect(cap?.messages.join(' ')).toContain('rounds');
    expect(report.cleaned_variables).toBeNull();
  });

  it('skips the rule when the optional field is absent or null', () => {
    expect(validatePackInput(fakePack, base).valid).toBe(true);
    expect(validatePackInput(fakePack, { ...base, rounds_cap: null }).valid).toBe(true);
  });

  it('skips the rule when the referenced field itself is invalid (its own error dominates)', () => {
    const report = validatePackInput(fakePack, { ...base, rounds: 0, rounds_cap: 7 });
    expect(report.valid).toBe(false);
    // rounds has its own min error; the cross-field message is not required.
    expect(report.fields.find((f) => f.field === 'rounds')?.status).toBe('error');
  });
});

describe('validatePackInput (pack-level, merges review hook)', () => {
  it('passes valid input through the fake pack with cleaned variables', () => {
    const report = validatePackInput(fakePack, {
      rounds: 10,
      win_probability: 0.4,
      payout: 3,
      cost: 1,
    });
    expect(report.valid).toBe(true);
    expect(report.cleaned_variables).toEqual({
      rounds: 10,
      win_probability: 0.4,
      payout: 3,
      cost: 1,
      bonus: 0,
      rounds_cap: null,
    });
  });

  it('merges the pack review() soft warnings into the report', () => {
    const report = validatePackInput(fakePack, {
      rounds: 10,
      win_probability: 0.4,
      payout: 1,
      cost: 3, // cost > payout -> review warning
    });
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.field === 'payout' && w.message.includes('cost exceeds payout'))).toBe(true);
  });

  it('runs review() even when review warnings coexist with core structural warnings', () => {
    const report = validatePackInput(fakePack, {
      rounds: 10,
      win_probability: 1, // degenerate probability -> review warning
      payout: 3,
      cost: 1,
    });
    expect(report.valid).toBe(true);
    expect(report.warnings.some((w) => w.field === 'win_probability' && w.message.includes('degenerate'))).toBe(true);
  });

  it('does not run review() when the input is invalid', () => {
    const report = validatePackInput(fakePack, { rounds: 10 });
    expect(report.valid).toBe(false);
    expect(report.warnings).toEqual([]);
  });
});
