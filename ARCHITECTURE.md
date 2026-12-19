# Architecture

Three layers, strictly separated. The property that makes the "extensible framework" claim real rather than cosmetic: **the core engine and the MCP shell contain zero domain knowledge**, and a second domain pack exists that shares the same engine with no special-casing. An automated architecture test enforces this (see below).

```
src/
  core/        domain-agnostic engine: rng, distributions, schema/validation,
               monte-carlo runner, stats, sensitivity sweep
  domains/
    career/    implements DomainPack
    financial/ implements DomainPack
    registry.ts  the ONLY place that imports the packs
  server/      MCP shell: registers the 6 tools, routes by domain name
```

## Dependency direction (one-way, no exceptions)

```
server  ──>  registry  ──>  domain packs  ──>  core
```

- `core` imports nothing from the layers above it.
- A domain pack imports from `core` only (plus the tiny shared `domains/format.ts` presentation helper). Packs never import the server or the registry.
- `server` imports the registry and `core` — but never names a concrete domain.
- The registry is the single extension point: it is the only file in the codebase that imports concrete packs.

## The DomainPack contract (`src/core/types.ts`)

```ts
interface DomainPack {
  name: string;                                    // registry key, e.g. 'career'
  description: string;                             // shown by list_decision_domains
  schema: DomainSchema;                            // field definitions (see below)
  simulate(variables, rng): TrialResult;           // ONE trial of the domain math
  summarize(trials): SimulationSummary;            // metrics, percentiles, risk bands
  sensitivityMetric: string;                       // which summary metric a sweep reports
  debatePersonas(results): PersonaPrompt[];        // prompt factory quoting real numbers
  review?(variables): DomainWarning[];             // optional soft warnings
  /** Optional hook: augment summary with variable-dependent metrics.
   *  Called after summarize() with (trials, cleaned_variables, base_summary).
   *  Keeps DomainPack non-generic; packs narrow variables inside (D17 pattern). */
  postSummarize?(trials, variables, summary): SimulationSummary;
}
```

### Field types (first-class in the schema system)

- `number` / `integer` / `probability` — scalars with optional `min`, `max`, `minExclusive`, and the cross-field `maxField` ("value must be ≤ that field's value").
- `triangular` — `{ low, mode, high }` with the hard rule `low <= mode <= high`; a fully degenerate (point-mass) value passes with a soft warning.
- `normal` — `{ mean, stdev }` with the hard rule `stdev >= 0`; zero stdev passes with a soft warning.

Validation is generic and schema-driven: per-field pass/fail, missing required fields, numeric-string coercion, defaults applied for optional fields, unknown keys ignored with a warning, and cross-field rules. Hard violations block simulation; degenerate-but-valid inputs only produce warnings (a pack's `review` hook adds domain-specific soft warnings).

### What the engine owns vs. what the pack owns

| Engine (core) | Pack (domain) |
|---|---|
| Seeded PRNG (mulberry32) and distribution samplers | Per-trial math (`simulate`) |
| Trial loop, seeding, determinism | Summary metrics, percentiles keys, risk bands (`summarize`) |
| Validation, coercion, defaults (from the pack's schema data) | The schema itself, as data |
| Sensitivity sweep mechanics (same seed per step, integer rounding/dedupe) | Which metric the sweep reports (`sensitivityMetric`) |
| Results envelope, disclaimer, subjective-input flags (from schema data) | Persona prompt templates (`debatePersonas`) |

Two generic schema capabilities were added to core **because a real domain needed them** (both logged in DECISIONS.md as the build's friction findings): `maxField` (financial: `liquidity_need_year <= time_horizon_years`) and `minExclusive` (financial: strictly positive `initial_capital`). Both are data declarations, not domain logic — the core still compiles with no pack present. The later `path_correlation` modeling fix (correlated two-path draws) required **zero** core changes — the generic `min`/`max` bounds already covered the −1..1 range, which is the layering paying off.

## The architecture test

`test/architecture.test.ts` scans every TypeScript file under `src/core/` and `src/server/` and **fails if any of them mention "career", "financial", or ANY registered pack name** (case-insensitive, including comments and identifiers). The pack-name list is pulled dynamically from the registry, so future packs are automatically covered. A self-check inside the test proves the checker can actually fail (it is not vacuous).

This is the enforcement mechanism for the layering claim. If you are tempted to add a domain special-case to core or server, the test will catch it.

## The MCP shell (`src/server/`)

- `build.ts` — constructs a `McpServer` with all six tools registered (used by both the stdio entry point and the in-memory integration tests).
- `tools.ts` — the six tool registrations with zod input schemas, domain routing via the registry, and structured error payloads (`{ error: { code, message, ... } }` with `isError: true`).
- `index.ts` — stdio entry point. Stdout is the protocol channel; diagnostics go to stderr only.

Tool parameters are flattened into the MCP params object (e.g. `run_simulation(domain, variables, trials?, seed?)`) with zod defaults: `trials` 10,000, `seed` 0 (uint32), `steps` 10.

## Testing strategy

- **Core is proven domain-agnostic** by testing every core module against a fake pack (`test/fixtures/fakePack.ts`, a "wager" domain) that exists ONLY in the test tree — core unit tests never import the shipped packs.
- **Math tests are real math tests**: seeded determinism; triangular/normal sample means and variances near theory over 200k draws; degenerate probabilities (0 and 1); zero stdev determinism; correlation tests (at `path_correlation = 1` identical parameters produce exactly equal paths and the realized cross-path return correlation matches the parameter, while at the default 0 identical parameters give ~0.5 beats — independence proven); sensitivity monotonicity guaranteed by the math (verified with identical seeds across steps, including a `path_correlation` sweep whose beat probability is strictly monotone in the direction the return means dictate).
- **Integration tests** connect an in-memory MCP client to the real server and call every tool end to end, including error paths.
- **The stdio smoke script** (`scripts/stdio-smoke.mjs`) runs the BUILT server as a real child process over stdio and calls every tool.
