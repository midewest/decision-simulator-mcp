# Decision Simulator MCP Server

An open-source [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that turns messy, real-world decisions into quantified Monte Carlo simulations.

The split that makes it cheap to run:

- **The calling agent's LLM does the reasoning** — understanding the user's situation, extracting structured variables, and animating a multi-perspective debate from the results.
- **This server does only deterministic math** — schema validation, seeded Monte Carlo trials, percentiles, probability metrics, and single-variable sensitivity sweeps. It never calls an LLM. No LLM SDKs, no API keys, no network calls.
- **The user owns the decision** — every result ships with an explicit disclaimer and flags which inputs are subjective estimates rather than facts.

Because there is zero inference inside the server, it is deployed once and runs indefinitely: any number of users can connect their own agent and their own model at no cost to the maintainer.

## The six tools

| # | Tool | Input | Output |
|---|------|-------|--------|
| 1 | `list_decision_domains` | — | Available domains with short descriptions |
| 2 | `get_variable_schema` | `domain` | Field names, types, ranges, defaults, required flags, descriptions |
| 3 | `validate_variables` | `domain`, `variables` | Pass/fail per field, missing required fields, warnings, coerced values, cleaned variables |
| 4 | `run_simulation` | `domain`, `variables`, `trials?` (default 10,000), `seed?` | P10/P50/P90 percentiles, domain probability metrics, risk bands, subjective-input flags, disclaimer |
| 5 | `run_sensitivity` | `domain`, `variables`, `vary_variable`, `range {min,max}`, `steps?` (default 10), `seed?` | Response curve of the domain metric vs. the swept variable (single-variable only) |
| 6 | `get_debate_brief` | `domain`, `simulation_results` | Four persona prompts (Optimist, Skeptic, Risk Manager, Devil's Advocate) quoting the actual numbers |

`get_debate_brief` is a **prompt factory**: it returns text templates filled with numbers from a previous `run_simulation` result. It never generates reasoning — the calling agent's model does the debating, using only the quoted figures.

Every `run_simulation` and `run_sensitivity` response includes a `disclaimer` field stating that this is a simplified decision-support model (simple distributions, no fat tails; draws independent except where an explicit correlation parameter couples paired outcomes), not professional advice of any kind. Inputs marked subjective (e.g. `success_probability`) are listed in `subjective_inputs` in the output, labeled as user/model estimates rather than facts.

## Typical agent workflow

```
list_decision_domains()                     -> pick a domain
get_variable_schema(domain)                 -> agent LLM extracts variables from the user's raw situation
validate_variables(domain, extracted)       -> loop back to the user if fields are missing/invalid
run_simulation(domain, validated_vars)      -> outcome distribution
run_sensitivity(domain, vars, "success_probability", {min: 0.3, max: 0.9})   -> optional response curve
get_debate_brief(domain, simulation_results)-> agent LLM animates the debate
```

## Domain: `career`

Models a job/career transition (new role, industry switch, going independent): does your cash balance survive the transition, and what ending balance can you expect?

| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `current_monthly_income` | number ≥ 0 | yes | — | Fallback income if the new path fails |
| `new_income_estimate` | `{low, mode, high}` | yes | — | Triangular; `low <= mode <= high`; subjective |
| `monthly_expenses` | number ≥ 0 | yes | — | Burn rate, constant |
| `current_savings` | number ≥ 0 | yes | — | Starting cash buffer |
| `success_probability` | 0..1 | yes | — | **Subjective estimate, flagged in output** |
| `transition_period_months` | integer ≥ 0 | yes | — | Months of reduced income before the new path starts |
| `time_horizon_months` | integer ≥ 1 | no | 24 | Simulation horizon |
| `transition_monthly_income` | number ≥ 0 | no | 0 | Income during the transition |
| `reentry_delay_months` | `{low, mode, high}` | no | `{1, 3, 6}` | Triangular; months of zero income after a failed new path before the previous income resumes |
| `income_volatility` | 0..1 | no | 0.15 | Monthly multiplicative noise on new-path income (mean-preserving, floored at 0) |

Per trial: draw `success ~ Bernoulli(success_probability)`, `newIncome ~ Triangular(low, mode, high)`, and `reentryDelay ~ Triangular(low, mode, high)`, then walk the balance month by month (`balance += income − monthly_expenses`). On the success path, each month's income is `newIncome * (1 + Normal(0, income_volatility))` floored at 0. On the failure path, income is 0 for `reentryDelay` months, then `current_monthly_income` resumes. Ruin = the balance ever goes strictly below zero. Summary metrics: `ruin_probability`, ending-balance P10/P50/P90, `median_months_to_ruin` (when ruin occurs), mean ending balance conditional on success vs. failure, `stay_put_ending_balance` (deterministic baseline if no transition is made), and `probability_beats_staying_put` (fraction of trials where ending_balance > stay_put_ending_balance). Risk bands on `ruin_probability`: Low < 5%, Moderate 5–20%, High ≥ 20%.

**Worked example** (the scenario used by `pnpm smoke`, 10k trials, seed 42): savings $15,000, current income $5,000/mo, new income estimate tri(6000, 8000, 10000), expenses $3,000/mo, 3-month transition at $0 income, re-entry delay tri(1, 3, 6) months, income_volatility 0.15, 24-month horizon, `success_probability` 0.7. Results: `ruin_probability` 23.1%, `ruin_probability_given_failure` 77.0%, median months to ruin 6. The success path can dip below $6,000 due to volatility; the failure path burns through savings during transition and re-entry, first goes negative around month 6-7 (depending on the drawn re-entry delay), and can still recover to positive by month 24 — ruin is about the cash dip, not the ending balance. So `ruin_probability` is influenced by both the success probability and the volatility-driven dips on the success path.

## Domain: `financial`

Compares deploying capital into an option versus a status-quo alternative with **correlated Monte Carlo draws**: per year, the option is driven by a standard normal `z` and the alternative by `z_alt = rho·z + sqrt(1 − rho²)·z'`, with `z'` an independent standard normal. `path_correlation` (rho) defaults to 0 — independent idiosyncratic shocks. At `path_correlation = 1` both paths share every shock (the v1 assumption); at 0 the paths are fully independent.

| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `initial_capital` | number > 0 | yes | — | Capital being deployed |
| `expected_annual_return` | `{mean, stdev}` | yes | — | Option's annual return assumption; subjective |
| `alternative_return` | `{mean, stdev}` | yes | — | Status-quo comparison; subjective |
| `time_horizon_years` | integer ≥ 1 | yes | — | Investment period |
| `monthly_contribution` | number ≥ 0 | no | 0 | Deposited at the start of each year on both paths |
| `liquidity_need_year` | integer or null | no | null | Year funds may be needed early; must be ≤ `time_horizon_years` |
| `path_correlation` | −1..1 | no | 0 | Correlation of the two paths' yearly shocks; **subjective**. 0 = independent shocks, 1 = fully shared shocks |

Why it matters: sharing shocks shrinks the variance of the *difference* between the paths, so the same return assumptions can look far more decisive at `path_correlation = 1` than at 0. On the smoke inputs (option (0.08, 0.15) vs alternative (0.05, 0.12), 10 years), the probability the option beats the alternative is ~0.67 at the default 0 and ~0.996 at 1. Per year each path's return is `mean + stdev · z_path`, clamped to ≥ −100%; value compounds as `(value + 12·monthly_contribution) · (1 + return)`. Summary metrics: ending-value P10/P50/P90 for **both** paths, `probability_option_beats_alternative` (strictly greater), and — when a liquidity year is set — `probability_underwater_at_liquidity_year` (option value at that year below the total capital contributed by then). Bands on the beats probability: Strong ≥ 60%, Even 40–60%, Weak < 40%.

## Determinism and seeding

The engine uses a seeded PRNG (mulberry32). **The same seed always produces identical results** — pass `seed` to make runs reproducible; omit it and the default `seed: 0` applies. Sensitivity sweeps reuse the same seed at every step (common random numbers across the curve), which makes the curves smooth and monotone wherever the underlying math is monotone. The simulation code never touches `Math.random`.

## Install and run

Requirements: Node 22+ and pnpm.

```bash
git clone https://github.com/midewest/decision-simulator-mcp.git decision-simulator
cd decision-simulator
pnpm install
pnpm build
node dist/server/index.js    # speaks MCP over stdio
```

Not published to npm yet, so run it from source as shown above. Once built, the package exposes a `decision-simulator` bin.

### Connecting an agent host

The server is a standard stdio MCP server. The generic client configuration is a command that launches it:

- **command:** `node`
- **args:** `["/absolute/path/to/decision-simulator/dist/server/index.js"]`

The exact configuration syntax differs between hosts (Claude Desktop, Claude Code, Hermes, OpenClaw, and others each have their own config format) — consult your host's MCP documentation and plug the command above into it. This repo intentionally documents only the generic stdio command, not host-specific syntax.

## Model limitations (surfaced in tool output, not just here)

Both packs use simplified models: simple distributions with no fat-tail modeling, and independence everywhere except the financial pack's explicit `path_correlation` between its two paths (no other cross-variable correlation). The `disclaimer` field appears in every `run_simulation` and `run_sensitivity` response, and subjective inputs are flagged. Being upfront about model limitations in the API response itself is a deliberate engineering choice.

## Development

```bash
pnpm test        # vitest (unit + math + architecture + in-memory MCP integration)
pnpm typecheck   # tsc --noEmit (strict)
pnpm build       # tsc -> dist/
pnpm smoke       # run the BUILT server over real stdio and call every tool
```

See `ARCHITECTURE.md` for the three-layer design and `CONTRIBUTING.md` for how to add a domain pack without touching the core engine. `DECISIONS.md` logs every non-obvious decision made during the build.

Out of scope for v1: hosted demo or web UI, session/state storage, auth or multi-tenancy, multi-variable (tornado) sensitivity, and any LLM call.

## License

MIT — see [LICENSE](LICENSE).
