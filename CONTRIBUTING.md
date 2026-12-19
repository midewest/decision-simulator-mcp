# Contributing: how to add a domain pack

A domain pack models one class of decisions (career, financial, and — as community contributions — potentially relationships, health, business strategy, ...). The rule: **you build a pack without touching the core engine or the server shell.** If you find yourself needing a core change, that is a signal the abstraction is wrong — open an issue first and describe what you need and why (during the v1 build, exactly two generic core capabilities were added this way: `maxField` and `minExclusive`; both are data declarations, not domain logic).

## Step-by-step

### 1. Read the contract

Read `ARCHITECTURE.md` and `src/core/types.ts` (`DomainPack`). Look at `src/domains/career/` and `src/domains/financial/` as references, and at `test/fixtures/fakePack.ts` for a minimal example.

### 2. Create your pack folder

```
src/domains/<your-domain>/
  simulate.ts    # per-trial math: (variables, rng) => YourTrial
  summarize.ts   # (trials) => SimulationSummary
  personas.ts    # (results) => PersonaPrompt[]  (prompt factory, no reasoning)
  index.ts       # schema + pack assembly + optional review() hook
```

Guidelines:

- **`simulate` must be deterministic given `(variables, rng)`** — take all randomness from the passed `Rng` (via `bernoulli`, `sampleTriangular`, `standardNormal` from `core/distributions.js`), never `Math.random`, never `Date`, never globals. Consume a fixed number of draws per trial where possible (this keeps sensitivity sweeps aligned across steps).
- **`summarize` returns** `{ percentiles, metrics, risk_band, risk_bands }`. Metric values are numbers or `null` (null means "not applicable", e.g. no ruin occurred).
- **`sensitivityMetric`** names one key of your `metrics` — the metric a single-variable sweep reports. Pick the one an agent would most want to see respond to a lever.
- **`debatePersonas` is a prompt factory**: quote real numbers from the results with `fmtMoney`/`fmtPct`/`fmtValue` (from `domains/format.js`; they render nulls as "not available"). Every prompt should tell the receiving model to cite only the quoted figures and to label subjective inputs as estimates. Never generate reasoning in the server.
- **Schema fields carry everything validation needs**: type (`number` / `integer` / `probability` / `triangular` / `normal`), `required`, `min`/`max`/`minExclusive`, `maxField` for cross-field bounds, `default` for optional fields, `subjective: true` for estimates, and a description written for the calling agent (it is the prompt the agent uses to extract variables from the user).
- **`review` (optional)** returns soft warnings for degenerate-but-valid combinations (e.g. "transition longer than the horizon"). Hard rejections belong in the schema, not here.
- **`postSummarize` (optional)** receives `(trials, cleaned_variables, base_summary)` after `summarize()` runs and returns a possibly-augmented summary. Use it for variable-dependent metrics that can't be computed from trials alone (e.g., `stay_put_ending_balance` needs the input variables). The hook keeps `DomainPack` non-generic — packs narrow `variables` inside (D17 pattern), and core needs no `any` cast.

### 3. Register the pack (the only edit outside your folder)

`src/domains/registry.ts`:

```ts
import { yourDomainPack } from './your-domain/index.js';

const packs: DomainPack[] = [careerPack, financialPack, yourDomainPack];
```

That's it. The six MCP tools pick it up automatically.

### 4. Write tests (TDD — no production code without a failing test first)

Minimum, mirroring the existing suites:

- **simulate**: deterministic hand-computed cases (use degenerate distributions — probability 0/1, `low == mode == high`, `stdev: 0` — to make values exact), edge cases, draw-consumption count, determinism.
- **summarize**: synthetic trial arrays with exact expected metrics; nulls for empty subsets.
- **personas**: the four personas quote the actual numbers; nulls render "not available".
- **assembly**: schema shape, validation rejections (bounds, ordering, cross-field), defaults applied, subjective flags, determinism through `runSimulation`, and sensitivity behavior where the math guarantees monotonicity (use the same seed across steps — the runner does this for you).

The **architecture test** will fail your build if you leak your domain name into `src/core/` or `src/server/` — that is by design.

### 5. Verify

```bash
pnpm test        # everything green, including the architecture guard
pnpm typecheck   # strict, no errors
pnpm build
```

### 6. Open a PR

Small commits, imperative messages, and a note in `DECISIONS.md` for anything non-obvious you had to decide.

## What NOT to build in v1 packs

No LLM calls (the server must stay zero-inference-cost), no network access, no state or sessions, no multi-variable sensitivity, no host-specific configuration code. Keep the pack pure math + prompt templates.
