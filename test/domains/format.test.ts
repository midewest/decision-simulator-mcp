import { describe, expect, it } from 'vitest';
import { fmtMoney, fmtPct, fmtValue } from '../../src/domains/format.js';

describe('fmtMoney', () => {
  it('formats positive amounts with thousands separators', () => {
    expect(fmtMoney(21000)).toBe('$21,000');
    expect(fmtMoney(57000.4)).toBe('$57,000');
  });

  it('formats negative amounts with the sign before the currency', () => {
    expect(fmtMoney(-6000)).toBe('-$6,000');
    expect(fmtMoney(-0.4)).toBe('$0');
  });

  it('renders unavailable numbers explicitly', () => {
    expect(fmtMoney(null)).toBe('not available');
    expect(fmtMoney(undefined)).toBe('not available');
    expect(fmtMoney(Number.NaN)).toBe('not available');
  });
});

describe('fmtPct', () => {
  it('formats probabilities as percentages', () => {
    expect(fmtPct(0.12345)).toBe('12.3%');
    expect(fmtPct(0.5, 0)).toBe('50%');
    expect(fmtPct(1)).toBe('100.0%');
    expect(fmtPct(0)).toBe('0.0%');
  });

  it('renders unavailable values explicitly', () => {
    expect(fmtPct(null)).toBe('not available');
    expect(fmtPct(Number.NaN)).toBe('not available');
  });
});

describe('fmtValue', () => {
  it('stringifies plain numbers and handles unavailable ones', () => {
    expect(fmtValue(4)).toBe('4');
    expect(fmtValue(4.5)).toBe('4.5');
    expect(fmtValue(null)).toBe('not available');
  });
});
