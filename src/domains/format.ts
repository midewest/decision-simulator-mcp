/**
 * Presentation helpers shared by the domain packs (NOT core — core is math
 * only). Currency is formatted as USD as a display convention; the models
 * themselves are currency-agnostic (amounts are just numbers).
 *
 * Every helper renders unavailable values as "not available" so persona
 * prompts never print "null" or "NaN".
 */

export function fmtMoney(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'not available';
  const rounded = Math.round(v);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

export function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'not available';
  return `${(100 * v).toFixed(digits)}%`;
}

export function fmtValue(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'not available';
  return String(v);
}
