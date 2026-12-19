# Career Pack v1.1 Changes

## Summary

Updated the career decision domain pack from v1.0 to v1.1 with the following enhancements:

1. **Triangular re-entry delay**: Replaced scalar `reentry_delay_months` with a triangular distribution `{low, mode, high}` (default `{1, 3, 6}`), sampled per trial on the failure path.

2. **Income volatility**: Added optional `income_volatility` parameter (default 0.15) that applies monthly multiplicative noise to the new-path income, mean-preserving and floored at 0, allowing the success path to experience income dips.

3. **Stay-put baseline metrics**: Added two deterministic metrics to the summary:
   - `stay_put_ending_balance`: The ending balance if no transition is made
   - `probability_beats_staying_put`: Fraction of trials where the transition's ending_balance exceeds the stay-put baseline

4. **Enhanced debate personas**: Updated all four personas (Optimist, Skeptic, Risk Manager, Devil's Advocate) to quote the new stay-put baseline metrics and added the rule: "Never estimate a figure for a changed assumption. Call run_simulation with the changed variables and quote that result."

5. **Updated run_simulation description**: Added the same rule to the tool description to prevent personas from estimating figures.

## Implementation Details

### Schema Changes

**Before (v1.0):**
- `reentry_delay_months`: scalar integer, default 3

**After (v1.1):**
- `reentry_delay_months`: triangular `{low, mode, high}`, default `{1, 3, 6}`
- `income_volatility`: scalar number [0, 1], default 0.15

### Simulation Changes

The simulation now:
1. Draws three random variables per trial: `success`, `newIncome`, and `reentryDelay`
2. On the success path, applies monthly income volatility: `income = max(0, newIncome * (1 + Normal(0, volatility)))`
3. On the failure path, uses the drawn `reentryDelay` instead of a fixed delay

### Core Architecture Changes

Added a `postSummarize` hook to the DomainPack interface:
- Allows packs to augment the summary with variable-dependent metrics
- Called by `monte-carlo.ts` after the pack's `summarize` function
- Career pack uses this to compute stay-put baseline metrics without coupling the core to domain-specific logic

### Test Updates

- Updated all test cases to account for the new triangular `reentry_delay_months`
- Added tests for `income_volatility` behavior (mean-preserving noise, floor at 0)
- Added tests for the new summary helper functions (`computeStayPutEndingBalance`, `computeProbabilityBeatsStayingPut`)
- Updated persona tests to verify the new stay-put metrics appear in all prompts
- Updated assembly tests to verify the new fields are validated correctly
- Updated smoke test expectations

### Determinism and Uniform Consumption

The implementation preserves determinism:
- When `income_volatility = 0`, the simulation skips the normal draw to maintain stream alignment with v1.0
- When `income_volatility > 0`, each month on the success path consumes 2 uniforms (for `standardNormal`)
- The triangular `reentry_delay_months` always consumes 1 uniform per trial (even when degenerate)

### Behavioral Changes

1. **Ruin probability is no longer approximately `1 - success_probability`**: With income volatility, even successful transitions can experience temporary ruin due to income dips.

2. **Re-entry timing varies per trial**: The failure path's recovery timing is now stochastic, making the ruin distribution smoother.

3. **Sensitivity sweeps**: Sweeping `income_volatility` produces a monotonically non-decreasing ruin probability curve.

## Files Modified

### Source Files
- `src/domains/career/index.ts` - Schema, postSummarize hook, review warnings
- `src/domains/career/simulate.ts` - Triangular reentry, income volatility logic
- `src/domains/career/summarize.ts` - Stay-put helper functions, exported types
- `src/domains/career/personas.ts` - Updated all four personas with new metrics and rules
- `src/core/monte-carlo.ts` - Added postSummarize hook invocation
- `src/core/types.ts` - (no changes, postSummarize added via extension)

### Test Files
- `test/domains/career.test.ts` - Updated for new schema and uniform consumption
- `test/domains/career-summarize.test.ts` - Added stay-put helper tests
- `test/domains/career-personas.test.ts` - Updated persona assertions
- `test/domains/career-assembly.test.ts` - Updated field count, validation tests
- `test/server/tools.integration.test.ts` - Updated field count from 9 to 10

### Documentation
- `README.md` - Updated career domain table and worked example

## Verification

All tests pass (205 tests):
```
Test Files  18 passed (18)
Tests       205 passed (205)
```

Smoke test passes with all 6 tools exercised end-to-end.

Build succeeds with no TypeScript errors.

## Notes

- The changes are backward-compatible at the API level (MCP tool signatures unchanged)
- The default values ensure existing clients get reasonable behavior without updates
- The architecture remains clean: no domain-specific logic leaked into core modules
- The postSummarize pattern is reusable by future domain packs
