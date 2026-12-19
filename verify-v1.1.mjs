// Run from the repo root after `pnpm build`:  node verify-v1.1.mjs
// Checks whether the career model is still a cliff / the identity line (v1.0 behavior).
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'verify', version: '0' });
await client.connect(new StdioClientTransport({ command: 'node', args: [path.resolve('dist/server/index.js')] }));
const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;

const base = {
  current_monthly_income: 5000,
  new_income_estimate: { low: 6000, mode: 8000, high: 10000 },
  monthly_expenses: 3000, current_savings: 15000,
  success_probability: 0.7, transition_period_months: 3,
};
const sim = (over) => call('run_simulation', { domain: 'career', variables: { ...base, ...over }, trials: 10000, seed: 0 });
const sweep = (variable, min, max, steps) =>
  call('run_sensitivity', { domain: 'career', variables: base, vary_variable: variable, range: { min, max }, steps, seed: 0 });

console.log('\n1. Career fields:');
const schema = await call('get_variable_schema', { domain: 'career' });
for (const f of schema.fields) console.log(`   ${f.name} (${f.type})${f.default !== undefined ? ' default=' + JSON.stringify(f.default) : ''}`);

console.log('\n2. Metrics reported:');
const baseline = await sim({});
console.log('   ' + Object.keys(baseline.summary.metrics).join(', '));
const hasStayPut = Object.keys(baseline.summary.metrics).some((k) => k.includes('stay'));
console.log(`   stay-put metrics present: ${hasStayPut ? 'YES' : 'NO  <-- missing'}`);

console.log('\n3. Savings sweep ($12k-$24k):');
const sv = (await sweep('current_savings', 12000, 24000, 13)).curve.map((p) => p.metric);
console.log('   ' + sv.join(' '));
const drops = sv.slice(1).map((v, i) => sv[i] - v);
const total = sv[0] - sv[sv.length - 1];
const maxStep = Math.max(...drops);
console.log(total > 0.1 && maxStep < 0.5 * total
  ? '   verdict: SMOOTH (good)'
  : '   verdict: STEP / FLAT  <-- still a cliff');

console.log('\n4. Ruin vs 1 - success_probability:');
const sp = (await sweep('success_probability', 0.1, 0.9, 9)).curve;
const dev = Math.max(...sp.map((p) => Math.abs(p.metric - (1 - p.value))));
console.log(`   max |ruin - (1-p)| = ${dev.toFixed(3)}  (informational only: ruin is linear in p by construction;`);
console.log(`   the slope is P(ruin | failure). Only a slope of ~1.0 means the failure path is always ruinous.)`);

console.log('\n5. Re-entry delay sensitivity:');
const re = schema.fields.find((f) => f.name.includes('reentry'));
if (!re) console.log('   no re-entry field found');
else {
  const mk = (n) => (re.type === 'triangular' ? { low: n, mode: n, high: n } : n);
  // At $21k savings a 3-month delay is survivable (21k > 6 x 3k) but a 6-month one is not (21k < 9 x 3k),
  // so a working delay input must change ruin here. (At $15k both are already ruinous, so they tie.)
  const a = (await sim({ current_savings: 21000, [re.name]: mk(3) })).summary.metrics.ruin_probability;
  const b = (await sim({ current_savings: 21000, [re.name]: mk(6) })).summary.metrics.ruin_probability;
  console.log(`   at $21k savings: ${re.name} 3 months -> ruin ${a}, 6 months -> ruin ${b}  ${a === b ? '<-- no change' : '(moves, good)'}`);
}
await client.close();
