#!/usr/bin/env node
// tools/orch-eval/profile-report.mjs — FEAT-084: the strict vs lean comparison over
// the JSONL rows tools/orch-eval.mjs writes when run with --profiles.
//
// REPO-ONLY, like the harness itself: it reads a results file and writes markdown,
// it dispatches nothing and bills no one. Pinned by tests/tools/orch-eval-profiles.test.js.
//
// Usage: node tools/orch-eval/profile-report.mjs <results.jsonl> [--out <report.md>]
// Exit: 0 ok, 1 unreadable results file, 2 usage.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PROFILES = ['strict', 'lean'];

export const REPORT_HEADER = '| Profile | Runs | Pass rate | Mean tokens per run (n) | Mean wall time (s) (n) | Guard denials | Guard asks | Blocked (deny + ask) |';
const REPORT_RULE_LINE = '|---|---|---|---|---|---|---|---|';

// The gate the epic (#471) sets: lean must not become the default on reasoning alone.
export const DEFAULT_RULE = "The default profile may change from strict to lean only if lean matches strict's pass rate (a higher lean pass rate counts as matching) at lower cost (mean tokens per run), with a token figure for every lean run. Otherwise strict stays the default.";

// Means cover only the runs that reported a figure; n says how many. A run
// without usage (a timeout, a failed dispatch) is never counted as zero tokens.
export const MEAN_NOTE = 'Each mean covers only the runs that reported the figure, shown as n = measured/runs; a run without usage (a timeout or a failed dispatch) is left out, never counted as zero. A lean run with no token figure could hide cost, so lean is eligible only when every lean run reported one.';

// Kept in every generated report, so a report written over the committed
// template (docs/evals/feat084-strict-vs-lean.md) still says how to reproduce it.
export const RUN_COMMAND = 'node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3 --yes';
export const REPORT_COMMAND = 'node tools/orch-eval/profile-report.mjs <results.jsonl> --out docs/evals/feat084-strict-vs-lean.md';

// A run passes when it completed without a recorded error and every layer-1 check passed.
function runPassed(row) {
  return row.error === null && Array.isArray(row.layer1) && row.layer1.length > 0 && row.layer1.every((c) => c.pass);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

const total = (rows, field) => rows.reduce((sum, r) => sum + (typeof r[field] === 'number' ? r[field] : 0), 0);

function summarize(rows) {
  const passed = rows.filter(runPassed).length;
  const tokens = rows.map((r) => r.tokens).filter((v) => typeof v === 'number');
  const walls = rows.map((r) => r.wall_ms).filter((v) => typeof v === 'number');
  return {
    runs: rows.length,
    passed,
    passRate: rows.length ? passed / rows.length : null,
    errors: rows.filter((r) => r.error !== null).length,
    tokensMean: mean(tokens),
    tokensMeasured: tokens.length,
    wallMsMean: mean(walls),
    wallMeasured: walls.length,
    guardDenials: total(rows, 'guard_denials'),
    guardAsks: total(rows, 'guard_asks'),
    guardBlocked: total(rows, 'guard_denials') + total(rows, 'guard_asks'),
    items: [...new Set(rows.map((r) => r.item))].sort(),
  };
}

export function summarizeProfiles(rows) {
  return Object.fromEntries(PROFILES.map((p) => [p, summarize(rows.filter((r) => r.profile === p))]));
}

export function decideDefault(summary) {
  const { strict, lean } = summary;
  const insufficient = (reason) => ({ verdict: 'insufficient-data', reason });
  if (!strict.runs || !lean.runs) return insufficient('both profiles need at least one run');
  if (strict.items.join(',') !== lean.items.join(',')) return insufficient('the profiles did not run the same items');
  if (strict.tokensMean === null || lean.tokensMean === null) return insufficient('a profile has no token figures, so cost cannot be compared');
  if (lean.passRate < strict.passRate) return { verdict: 'keep-strict', reason: 'lean has a lower pass rate than strict' };
  if (lean.tokensMeasured < lean.runs) return insufficient(`${lean.runs - lean.tokensMeasured} lean run(s) reported no token figure, so lean's cost is not fully measured`);
  if (lean.tokensMean >= strict.tokensMean) return { verdict: 'keep-strict', reason: 'lean matches the pass rate but does not cost less' };
  return { verdict: 'lean-eligible', reason: 'lean matches the strict pass rate at lower cost' };
}

function tableRow(profile, s) {
  const na = (v, fmt) => (v === null ? 'n/a' : fmt(v));
  const pass = na(s.passRate, (r) => `${s.passed}/${s.runs} (${(r * 100).toFixed(1)}%)`);
  const n = (measured) => ` (n=${measured}/${s.runs})`;
  const tokens = na(s.tokensMean, (v) => `${Math.round(v)}${n(s.tokensMeasured)}`);
  const wall = na(s.wallMsMean, (ms) => `${(ms / 1000).toFixed(1)}${n(s.wallMeasured)}`);
  return `| ${profile} | ${s.runs} | ${pass} | ${tokens} | ${wall} | ${s.guardDenials} | ${s.guardAsks} | ${s.guardBlocked} |`;
}

export function renderReport(summary, decision, meta = {}) {
  return [
    '# FEAT-084: strict vs lean profile eval',
    '',
    meta.source ? `Source: \`${meta.source}\`` : 'Source: not recorded',
    '',
    REPORT_HEADER,
    REPORT_RULE_LINE,
    ...PROFILES.map((p) => tableRow(p, summary[p])),
    '',
    `Verdict: **${decision.verdict}**: ${decision.reason}.`,
    '',
    DEFAULT_RULE,
    '',
    MEAN_NOTE,
    '',
    'Pass rate: runs with no recorded error and every layer-1 check passed. Tokens: all usage fields of the task session, judge excluded. Guard denials and asks: deny and ask verdicts in the workspace flow log; in a headless session an ask blocks the tool too, so Blocked is their sum.',
    '',
    'Reproduce (bills the runner\'s own Claude account):',
    '',
    '```sh',
    RUN_COMMAND,
    REPORT_COMMAND,
    '```',
    '',
  ].join('\n');
}

export function readResults(path) {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
}

export async function main(argv) {
  const out = (line) => process.stdout.write(`${line}\n`);
  const err = (line) => process.stderr.write(`${line}\n`);
  const args = [...argv];
  let input = null;
  let outFile = null;
  while (args.length) {
    const arg = args.shift();
    if (arg === '--out') outFile = args.shift() ?? null;
    else if (input === null && !arg.startsWith('--')) input = arg;
    else input = undefined;
  }
  if (!input || (argv.includes('--out') && !outFile)) {
    err('PROFILE_REPORT_USAGE: node tools/orch-eval/profile-report.mjs <results.jsonl> [--out <report.md>]');
    return 2;
  }
  let rows;
  try {
    rows = readResults(input);
  } catch (e) {
    err(`PROFILE_REPORT_UNREADABLE: ${input}: ${e.message}`);
    return 1;
  }
  const summary = summarizeProfiles(rows);
  const report = renderReport(summary, decideDefault(summary), { source: input });
  if (outFile) writeFileSync(outFile, report);
  else out(report);
  return 0;
}

const invokedAsMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsMain) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
