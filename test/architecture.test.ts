import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { listDomainPacks } from '../src/domains/registry.js';

/**
 * Architecture guard: NOTHING in src/core or src/server may mention a
 * concrete decision domain ("career", "financial", or any registered pack
 * name). Those layers must stay domain-agnostic; the registry is the only
 * place that imports the packs. This test is how the "extensible framework"
 * claim is enforced rather than asserted.
 */

// The literal terms required by the build prompt, plus every registered
// pack name (so future packs are automatically covered).
const FORBIDDEN_TERMS: string[] = ['career', 'financial', ...listDomainPacks().map((p) => p.name)];

function findForbiddenTerms(content: string, terms: string[]): string[] {
  const lower = content.toLowerCase();
  return terms.filter((t) => lower.includes(t.toLowerCase()));
}

function listTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(path));
    } else if (entry.name.endsWith('.ts')) {
      out.push(path);
    }
  }
  return out;
}

function expectNoDomainTerms(dir: string): void {
  const files = listTsFiles(dir);
  expect(files.length, `expected TypeScript files under ${dir}`).toBeGreaterThan(0);
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const found = findForbiddenTerms(content, FORBIDDEN_TERMS);
    expect(found, `${file} must not mention domain terms (found: ${found.join(', ')})`).toEqual([]);
  }
}

describe('architecture guard', () => {
  it('runs from the project root', () => {
    expect(existsSync('package.json')).toBe(true);
  });

  it('src/core exists and contains no domain terms', () => {
    expect(existsSync('src/core')).toBe(true);
    expectNoDomainTerms('src/core');
  });

  it('src/server (when present) contains no domain terms', () => {
    // src/server has no TypeScript files yet in the core-engine phase; once
    // the MCP shell lands there this scan becomes active automatically.
    // (If the server sources were deleted later, the server integration
    // tests would fail on their imports, closing the vacuous-pass hole.)
    if (listTsFiles('src/server').length === 0) return;
    expectNoDomainTerms('src/server');
  });

  it('the term checker actually catches violations', () => {
    // Self-check: prove this test can fail, i.e. it is not vacuous.
    expect(findForbiddenTerms('the career pack leaks in here', ['career', 'financial'])).toEqual(['career']);
    expect(findForbiddenTerms('FINANCIAL advice', ['career', 'financial'])).toEqual(['financial']);
    expect(findForbiddenTerms('purely generic engine code', ['career', 'financial'])).toEqual([]);
  });
});
