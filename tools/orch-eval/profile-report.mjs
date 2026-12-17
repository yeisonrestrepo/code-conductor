#!/usr/bin/env node
// tools/orch-eval/profile-report.mjs — FEAT-088: the strict vs lean comparison over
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

export const REPORT_HEADER = '| Profile | Runs | Pass rate | Mean tokens per run | Mean wall time (s) | Guard denials |';

// The gate the epic (#471) sets: lean must not become the default on reasoning alone.
export const DEFAULT_RULE = "The default profile may change from strict to lean only if lean matches strict's pass rate at lower cost (mean tokens per run). Otherwise strict stays the default.";

// Kept in every generated report, so a report written over the committed
// template (docs/evals/feat088-strict-vs-lean.md) still says how to reproduce it.
export const RUN_COMMAND = 'node tools/orch-eval.mjs --profiles strict,lean --arms on --reps 3 --yes';
export const REPORT_COMMAND = 'node tools/orch-eval/profile-report.mjs <results.jsonl> --out docs/evals/feat088-strict-vs-lean.md';

// A run passes when it completed without a recorded error and every layer-1 check passed.
function runPassed(row) {
  return row.error === null && Array.isArray(row.layer1) && row.layer1.length > 0 && row.layer1.every((c) => c.pass);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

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
    guardDenials: rows.reduce((sum, r) => sum + (typeof r.guard_denials === 'number' ? r.guard_denials : 0), 0),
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
  if (lean.tokensMean >= strict.tokensMean) return { verdict: 'keep-strict', reason: 'lean matches the pass rate but does not cost less' };
  return { verdict: 'lean-eligible', reason: 'lean matches the strict pass rate at lower cost' };
}

function tableRow(profile, s) {
  const na = (v, fmt) => (v === null ? 'n/a' : fmt(v));
  const pass = na(s.passRate, (r) => `${s.passed}/${s.runs} (${(r * 100).toFixed(1)}%)`);
  return `| ${profile} | ${s.runs} | ${pass} | ${na(s.tokensMean, Math.round)} | ${na(s.wallMsMean, (ms) => (ms / 1000).toFixed(1))} | ${s.guardDenials} |`;
}

export function renderReport(summary, decision, meta = {}) {
  return [
    '# FEAT-088: strict vs lean profile eval',
    '',
    meta.source ? `Source: \`${meta.source}\`` : 'Source: not recorded',
    '',
    REPORT_HEADER,
    '|---|---|---|---|---|---|',
    ...PROFILES.map((p) => tableRow(p, summary[p])),
    '',
    `Verdict: **${decision.verdict}**: ${decision.reason}.`,
    '',
    DEFAULT_RULE,
    '',
    'Pass rate: runs with no recorded error and every layer-1 check passed. Tokens: all usage fields of the task session, judge excluded; runs without a figure are left out of the mean. Guard denials: deny verdicts in the workspace flow log.',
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
