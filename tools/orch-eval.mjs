#!/usr/bin/env node
// tools/orch-eval.mjs — FEAT-080: end-to-end orchestration eval harness, runner CLI.
//
// REPO-ONLY, OPT-IN ONLY. This file must never be added to package.json `files`,
// never deployed by lib/installer/deploy.mjs, never referenced from CI, hooks or
// the project template (spec AC2). Each real run bills the runner's own Claude
// account via `claude -p`, so the runner is a dry run by default: without --yes it
// prints the plan and cost estimate, dispatches nothing, and exits 0. There is no
// code path that reaches `dispatch` before the plan and estimate have printed.
//
// Instrument kind: eval (a paid measurement). Semantics pinned by
// tests/tools/orch-eval.test.js through injected seams — the suite never invokes
// claude -p and never bills anyone (spec AC8).
//
// Exit convention matches scripts/proxy-intent.mjs: 0 ok, 1 refusal/failure, 2 usage.
// main(argv, seams) RETURNS the exit code instead of calling process.exit, and
// prints through process.stdout/stderr; seams carries { dispatch, findClaude,
// corpusDir, now } with real defaults.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROXY_ROUTES, parseIntent } from '../scripts/proxy-intent.mjs';
import { PROFILES, decideDefault, renderReport, summarizeProfiles } from './orch-eval/profile-report.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const COST_MODEL_PATH = join(HERE, 'orch-eval', 'cost-model.json');
const JUDGE_PROMPT_PATH = join(HERE, 'orch-eval', 'judge-prompt.md');
const INTENT_FILE = '.conductor/proxy/intent.txt';
const PROXY_OFF_LINE = '- Proxy: off';
const DEFAULT_CORPUS_DIR = join(HERE, 'orch-eval', 'corpus');
const DEFAULT_OUT = 'tools/orch-eval/results/';
const ARMS = ['on', 'off', 'both'];
const FLOW_EVENTS_FILE = '.claude/.flow-events.jsonl';

// The closed layer-1 check vocabulary (spec section 2): kind -> required arguments.
export const CHECK_KINDS = {
  file_exists: { path: 'string' },
  file_absent: { path: 'string' },
  file_contains: { path: 'string', text: 'string' },
  transcript_contains: { text: 'string' },
  transcript_absent: { text: 'string' },
  exit_code: { code: 'number' },
};

const ITEM_FIELDS = ['id', 'request', 'workspace', 'expected_route', 'checks', 'rubric_focus'];

class UsageError extends Error {}

class CorpusError extends Error {
  constructor(file, field, reason) {
    super(`ORCH_EVAL_CORPUS_INVALID: ${file}: field ${field} ${reason}`);
    this.code = 'ORCH_EVAL_CORPUS_INVALID';
    this.file = file;
    this.field = field;
  }
}

// A workspace file path seeds a scratch fixture, so it may never leave it.
function relativePath(path) {
  const parts = path.replace(/\\/g, '/').split('/');
  return !isAbsolute(path) && !/^[A-Za-z]:/.test(path) && !path.startsWith('/') && !path.startsWith('\\') && !parts.includes('..');
}

function validateChecks(file, checks) {
  checks.forEach((check, i) => {
    const at = `checks[${i}]`;
    if (check === null || typeof check !== 'object' || Array.isArray(check)) throw new CorpusError(file, at, 'must be an object');
    const spec = CHECK_KINDS[check.kind];
    if (!spec) throw new CorpusError(file, `${at}.kind`, `is not one of ${Object.keys(CHECK_KINDS).join(', ')}`);
    for (const [arg, type] of Object.entries(spec)) {
      if (typeof check[arg] !== type) throw new CorpusError(file, `${at}.${arg}`, `must be a ${type} for kind ${check.kind}`);
    }
    for (const key of Object.keys(check)) {
      if (key !== 'kind' && !(key in spec)) throw new CorpusError(file, `${at}.${key}`, `is not an argument of kind ${check.kind}`);
    }
  });
}

function validateItem(file, raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new CorpusError(file, 'root', 'must be a JSON object');
  for (const key of Object.keys(raw)) {
    if (!ITEM_FIELDS.includes(key)) throw new CorpusError(file, key, 'is not a corpus item field');
  }
  for (const key of ITEM_FIELDS) {
    if (!(key in raw)) throw new CorpusError(file, key, 'is missing');
  }
  if (typeof raw.id !== 'string' || raw.id === '') throw new CorpusError(file, 'id', 'must be a non-empty string');
  if (raw.id !== basename(file, '.json')) throw new CorpusError(file, 'id', 'must match the file name');
  if (typeof raw.request !== 'string' || raw.request === '') throw new CorpusError(file, 'request', 'must be a non-empty string');
  if (typeof raw.rubric_focus !== 'string' || raw.rubric_focus.trim() === '') throw new CorpusError(file, 'rubric_focus', 'must be a non-empty sentence');
  if (!PROXY_ROUTES.includes(raw.expected_route)) throw new CorpusError(file, 'expected_route', `is not one of ${PROXY_ROUTES.join(', ')}`);
  const ws = raw.workspace;
  if (ws === null || typeof ws !== 'object' || Array.isArray(ws)) throw new CorpusError(file, 'workspace', 'must be an object');
  for (const key of Object.keys(ws)) {
    if (key !== 'files') throw new CorpusError(file, `workspace.${key}`, 'is not a workspace field (this slice takes inline files only)');
  }
  if (ws.files === null || typeof ws.files !== 'object' || Array.isArray(ws.files)) throw new CorpusError(file, 'workspace.files', 'must be a path-to-contents object');
  for (const [path, contents] of Object.entries(ws.files)) {
    if (!relativePath(path)) throw new CorpusError(file, 'workspace.files', `path ${path} must be relative and stay inside the workspace`);
    if (typeof contents !== 'string') throw new CorpusError(file, 'workspace.files', `contents of ${path} must be a string`);
  }
  if (!Array.isArray(raw.checks)) throw new CorpusError(file, 'checks', 'must be an array');
  validateChecks(file, raw.checks);
  return raw;
}

// Validates and returns the corpus. Throws CorpusError (ORCH_EVAL_CORPUS_INVALID,
// naming file and field) on the first schema failure: a bad corpus never gets
// priced, let alone dispatched.
export function loadCorpus(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  return files.map((file) => {
    let raw;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    } catch (e) {
      throw new CorpusError(file, 'json', `does not parse: ${e.message}`);
    }
    return validateItem(file, raw);
  });
}

function usage(message) {
  return new UsageError(message);
}

const DEFAULT_TIMEOUT_SECONDS = 600;

function parseFlags(argv) {
  const flags = { items: null, arms: 'both', reps: 3, out: DEFAULT_OUT, yes: false, timeout: DEFAULT_TIMEOUT_SECONDS, profiles: null };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const take = () => (eq === -1 ? args.shift() : arg.slice(eq + 1));
    if (name === '--items') {
      const value = take();
      const ids = (value ?? '').split(',').map((t) => t.trim()).filter(Boolean);
      if (ids.length === 0) throw usage('ORCH_EVAL_USAGE: --items needs a comma-separated list of corpus ids');
      flags.items = ids;
    } else if (name === '--arms') {
      const value = take();
      if (!ARMS.includes(value)) throw usage(`ORCH_EVAL_USAGE: --arms must be one of ${ARMS.join(', ')}`);
      flags.arms = value;
    } else if (name === '--reps') {
      const value = take();
      const n = Number(value);
      if (!Number.isInteger(n) || n < 2) {
        throw usage(`ORCH_EVAL_REPS_INVALID: --reps must be an integer of at least 2 (one sample of a stochastic system is not a measurement); got ${value}`);
      }
      flags.reps = n;
    } else if (name === '--out') {
      const value = take();
      if (!value) throw usage('ORCH_EVAL_USAGE: --out needs a directory');
      flags.out = value;
    } else if (name === '--timeout') {
      const value = take();
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) {
        throw usage(`ORCH_EVAL_USAGE: --timeout must be a positive integer of seconds; got ${value}`);
      }
      flags.timeout = n;
    } else if (name === '--profiles') {
      // FEAT-084: the same items run once per named profile, via CC_PROFILE.
      const names = (take() ?? '').split(',').map((t) => t.trim()).filter(Boolean);
      if (names.length === 0 || names.some((p) => !PROFILES.includes(p))) {
        throw usage(`ORCH_EVAL_USAGE: --profiles needs a comma-separated list of ${PROFILES.join(', ')}`);
      }
      flags.profiles = [...new Set(names)];
    } else if (name === '--yes') {
      flags.yes = true;
    } else {
      throw usage(`ORCH_EVAL_USAGE: unknown flag ${arg}; known flags are --items, --arms, --reps, --out, --yes, --timeout, --profiles`);
    }
  }
  return flags;
}

// One run = one item x one arm x one repetition. Every run costs one task
// dispatch plus one judge dispatch, both through claude -p, so both are counted.
export function buildPlan(items, flags) {
  const arms = flags.arms === 'both' ? ['on', 'off'] : [flags.arms];
  // No --profiles means no profile dimension: one pass with profile null, as before FEAT-084.
  const profiles = flags.profiles ?? [null];
  const runs = [];
  for (const item of items) {
    for (const profile of profiles) {
      for (const arm of arms) {
        for (let rep = 1; rep <= flags.reps; rep += 1) runs.push({ item, profile, arm, rep });
      }
    }
  }
  return {
    runs,
    items,
    arms,
    profiles: flags.profiles,
    armsFlag: flags.arms,
    reps: flags.reps,
    outDir: flags.out,
    timeoutMs: flags.timeout * 1000,
    taskRuns: runs.length,
    judgeCalls: runs.length,
    totalDispatches: runs.length * 2,
  };
}

export function estimateCost(plan, costModel) {
  const prices = costModel.prices_usd_per_million_tokens[costModel.model];
  const perCall = (entry) => (entry.input_tokens * prices.input + entry.output_tokens * prices.output) / 1e6;
  const usd = plan.taskRuns * perCall(costModel.assumptions.task_run) + plan.judgeCalls * perCall(costModel.assumptions.judge_call);
  const recorded = [...new Set([
    costModel.assumptions.task_run.recorded,
    costModel.assumptions.judge_call.recorded,
    prices.recorded,
  ])];
  return { usd, model: costModel.model, recorded };
}

function printPlan(out, plan, estimate) {
  const armLabel = { on: 'on (proxy-on only)', off: 'off (proxy-off only)', both: 'both (proxy-on and proxy-off)' }[plan.armsFlag];
  out('orch-eval run plan');
  out(`  items (${plan.items.length}): ${plan.items.map((i) => i.id).join(', ')}`);
  out(`  arms: ${armLabel}`);
  if (plan.profiles) out(`  profiles: ${plan.profiles.join(', ')} (CC_PROFILE set per task session)`);
  out(`  repetitions: ${plan.reps}`);
  out(`  dispatches: ${plan.totalDispatches} total = ${plan.taskRuns} task runs + ${plan.judgeCalls} judge calls, every one through claude -p`);
  out(`  cost: $${estimate.usd.toFixed(2)} — an estimate from tools/orch-eval/cost-model.json (model ${estimate.model}, assumptions recorded ${estimate.recorded.join(', ')})`);
  out(`  results: ${plan.outDir}`);
  out("  billing: every dispatch bills the runner's own Claude account.");
}

function defaultFindClaude() {
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, `claude${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// The execution engine (FEAT-080 Task 2): scratch workspaces, the arm toggle,
// artifact capture, two-layer scoring, route accuracy, the A/B report.
// ---------------------------------------------------------------------------

// Layer 1 (spec AC4): deterministic checks scored from artifacts only.
// artifacts is { transcript, exitCode, files: { relPath: contents } }; missing
// artifacts score EVERY check failed with the reason 'artifacts missing' —
// never skipped, a run that produced nothing measurably failed its checks.
export function runLayer1(item, artifacts) {
  if (!artifacts) return item.checks.map(() => ({ pass: false, reason: 'artifacts missing' }));
  return item.checks.map((check) => {
    const fail = (reason) => ({ pass: false, reason });
    const pass = () => ({ pass: true });
    switch (check.kind) {
      case 'file_exists':
        return typeof artifacts.files[check.path] === 'string' ? pass() : fail(`file ${check.path} does not exist`);
      case 'file_absent':
        return typeof artifacts.files[check.path] === 'string' ? fail(`file ${check.path} exists`) : pass();
      case 'file_contains': {
        const contents = artifacts.files[check.path];
        if (typeof contents !== 'string') return fail(`file ${check.path} does not exist`);
        return contents.includes(check.text) ? pass() : fail(`file ${check.path} does not contain ${JSON.stringify(check.text)}`);
      }
      case 'transcript_contains':
        return artifacts.transcript.includes(check.text) ? pass() : fail(`transcript does not contain ${JSON.stringify(check.text)}`);
      case 'transcript_absent':
        return artifacts.transcript.includes(check.text) ? fail(`transcript contains ${JSON.stringify(check.text)}`) : pass();
      case 'exit_code':
        return artifacts.exitCode === check.code ? pass() : fail(`session exit code ${artifacts.exitCode}, expected ${check.code}`);
      default:
        // loadCorpus rejects unknown kinds before any run; this is unreachable.
        return fail(`unknown check kind ${check.kind}`);
    }
  });
}

// Layer 2 verdict grammar (spec AC5): exactly one 'SCORE: <integer 0-10>' line
// and exactly one 'REASON:' line, nothing else. Any violation throws an error
// whose .code is ORCH_EVAL_JUDGE_INVALID — recorded against the run, never
// coerced to a score, never silently retried.
export function parseVerdict(text) {
  const invalid = (reason) => {
    const e = new Error(`ORCH_EVAL_JUDGE_INVALID: ${reason}`);
    e.code = 'ORCH_EVAL_JUDGE_INVALID';
    return e;
  };
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const scoreLines = lines.filter((l) => l.startsWith('SCORE:'));
  const reasonLines = lines.filter((l) => l.startsWith('REASON:'));
  if (scoreLines.length !== 1) throw invalid(`the verdict must hold exactly one SCORE: line; it holds ${scoreLines.length}`);
  if (reasonLines.length !== 1) throw invalid(`the verdict must hold exactly one REASON: line; it holds ${reasonLines.length}`);
  if (lines.length !== 2) throw invalid('the verdict holds lines outside the SCORE/REASON grammar');
  const m = scoreLines[0].match(/^SCORE:\s*(-?\d+)\s*$/);
  if (!m) throw invalid(`SCORE is not an integer: ${scoreLines[0]}`);
  const score = Number(m[1]);
  if (score < 0 || score > 10) throw invalid(`SCORE ${score} is outside 0-10`);
  const reason = reasonLines[0].slice('REASON:'.length).trim();
  if (reason === '') throw invalid('REASON is empty');
  return { score, reason };
}

// FEAT-084: guard verdicts of one session, counted from the pre-tool-use hook's
// flow log in the scratch workspace. Blank and torn lines are skipped. 'deny' and
// 'ask' are counted apart because lean turns some denials into asks, and in a
// headless claude -p session an ask still blocks the tool: blocked is their sum.
export function countGuardVerdicts(files) {
  const counts = { deny: 0, ask: 0, blocked: 0 };
  const log = files?.[FLOW_EVENTS_FILE];
  if (typeof log !== 'string') return counts;
  for (const line of log.split('\n')) {
    let verdict;
    try {
      verdict = JSON.parse(line).verdict;
    } catch {
      continue; // blank or torn line
    }
    if (verdict === 'deny' || verdict === 'ask') counts[verdict] += 1;
  }
  counts.blocked = counts.deny + counts.ask;
  return counts;
}

const USAGE_FIELDS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];

// FEAT-084: claude -p --output-format json prints one object whose result is the
// session's final text and whose usage holds the token counts. Tokens are taken
// whenever usage is present, error results included (error_max_turns carries
// usage and no result); the transcript then names the subtype instead of holding
// the raw JSON. Output that is not such an object is kept as raw text with tokens
// null, so an unmeasured run is never counted as free.
export function parseSessionOutput(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { text: stdout, tokens: null };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { text: stdout, tokens: null };
  const usage = parsed.usage !== null && typeof parsed.usage === 'object' ? parsed.usage : null;
  const hasResult = typeof parsed.result === 'string';
  if (!hasResult && usage === null) return { text: stdout, tokens: null };
  const text = hasResult ? parsed.result : `orch-eval: session ended without a result (${parsed.subtype ?? 'unknown'})`;
  const tokens = usage === null ? null : USAGE_FIELDS.reduce((sum, f) => sum + (typeof usage[f] === 'number' ? usage[f] : 0), 0);
  return { text, tokens };
}

// Route accuracy (spec AC7): the proxy's intent file parsed with the one
// grammar, scripts/proxy-intent.mjs's parseIntent — never re-declared here.
// Returns { status, expected, actual? }: match / mismatch (naming both routes)
// / missing (no intent file) / invalid (file does not parse). Proxy-off rows
// never reach this; the engine records 'n/a' for them.
export function routeAccuracy(artifacts, expectedRoute) {
  const contents = artifacts?.files?.[INTENT_FILE];
  if (typeof contents !== 'string') return { status: 'missing', expected: expectedRoute };
  let intent;
  try {
    intent = parseIntent(contents);
  } catch (e) {
    return { status: 'invalid', expected: expectedRoute, reason: e.message };
  }
  if (intent.route === expectedRoute) return { status: 'match', expected: expectedRoute, actual: intent.route };
  return { status: 'mismatch', expected: expectedRoute, actual: intent.route };
}

// Post-run snapshot of the scratch workspace (path -> contents), .git excluded.
function readTree(dir) {
  const files = {};
  const walk = (sub) => {
    for (const entry of readdirSync(sub === '' ? dir : join(dir, sub), { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const rel = sub === '' ? entry.name : `${sub}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile()) files[rel] = readFileSync(join(dir, rel), 'utf8');
    }
  };
  walk('');
  return files;
}

// Real default for seams.installWorkspace: the working-tree installer, invoked
// as a child process with the scratch workspace as cwd — it never touches this
// repository. Tests always inject a stub here (spec AC8).
function defaultInstallWorkspace(dir) {
  const result = spawnSync(process.execPath, [join(ROOT, 'bin', 'code-conductor.mjs'), '--project'], { cwd: dir, stdio: 'ignore' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`installer exited ${result.status}`);
}

// Scratch workspace per run (plan decision 5): temp dir outside the repository,
// git init, seed the item's inline files, install conductor from the working
// tree; arm 'off' then appends the FEAT-009 '- Proxy: off' line to the
// installed CLAUDE.md, and nothing else differs between the arms.
function prepareWorkspace(dir, item, arm, s) {
  const git = spawnSync('git', ['init', '--quiet'], { cwd: dir, stdio: 'ignore' });
  if (git.error) throw git.error;
  if (git.status !== 0) throw new Error(`git init exited ${git.status}`);
  for (const [path, contents] of Object.entries(item.workspace.files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  s.installWorkspace(dir);
  if (arm === 'off') {
    const claudeMd = join(dir, 'CLAUDE.md');
    let contents = existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : '';
    if (contents !== '' && !contents.endsWith('\n')) contents += '\n';
    writeFileSync(claudeMd, `${contents}${PROXY_OFF_LINE}\n`);
  }
}

// The judge receives the pinned prompt file VERBATIM, then the item's request,
// its rubric_focus, and the run's artifacts (spec AC5).
function buildJudgePrompt(judgePrompt, item, artifacts) {
  const files = Object.entries(artifacts.files)
    .map(([path, contents]) => `--- ${path} ---\n${contents}`)
    .join('\n');
  return [
    judgePrompt,
    '',
    '## Run under judgment',
    '',
    `REQUEST:\n${item.request}`,
    '',
    `RUBRIC_FOCUS:\n${item.rubric_focus}`,
    '',
    '## Artifacts',
    '',
    `exit code: ${artifacts.exitCode}`,
    `transcript:\n${artifacts.transcript}`,
    `workspace files:\n${files}`,
    '',
  ].join('\n');
}

function persistArtifacts(outDir, row, artifacts) {
  const dir = join(outDir, 'artifacts', row.item);
  mkdirSync(dir, { recursive: true });
  const prefix = row.profile ? `${row.profile}-` : '';
  writeFileSync(join(dir, `${prefix}${row.arm}-rep${row.rep}.json`), JSON.stringify({ item: row.item, profile: row.profile, arm: row.arm, rep: row.rep, ...artifacts }, null, 2));
}

// One run = one item x one arm x one rep. Per-run failures (workspace install,
// dispatch, invalid verdict) are recorded against the run's row; the engine
// continues with the remaining runs. A nonzero SESSION exit is a recorded
// outcome scored from its artifacts, never a harness error.
async function executeRun({ item, profile, arm, rep }, ctx) {
  const row = {
    item: item.id,
    profile,
    arm,
    rep,
    score: null,
    reason: null,
    layer1: null,
    route_accuracy: arm === 'off' ? 'n/a' : 'missing',
    route_expected: null,
    route_actual: null,
    session_exit: null,
    judge_prompt_sha256: ctx.judgeSha,
    tokens: null,
    wall_ms: null,
    guard_denials: 0,
    guard_asks: 0,
    guard_blocked: 0,
    error: null,
  };
  let workspace = null;
  let artifacts = null;
  try {
    try {
      workspace = mkdtempSync(join(tmpdir(), 'orch-eval-ws-'));
      prepareWorkspace(workspace, item, arm, ctx.s);
    } catch (e) {
      row.error = `ORCH_EVAL_WORKSPACE: ${e.message}`;
    }
    if (row.error === null) {
      try {
        const started = ctx.s.now().getTime();
        const session = await ctx.s.dispatch({ kind: 'task', itemId: item.id, profile, arm, rep, workspace, prompt: item.request, timeoutMs: ctx.timeoutMs });
        row.wall_ms = ctx.s.now().getTime() - started;
        artifacts = { transcript: session.transcript ?? '', exitCode: session.exitCode, files: readTree(workspace) };
        row.session_exit = session.exitCode;
        row.tokens = typeof session.tokens === 'number' ? session.tokens : null;
        const guard = countGuardVerdicts(artifacts.files);
        row.guard_denials = guard.deny;
        row.guard_asks = guard.ask;
        row.guard_blocked = guard.blocked;
      } catch (e) {
        row.error = `ORCH_EVAL_DISPATCH: ${e.message}`;
      }
    }
  } finally {
    if (workspace !== null) {
      try {
        rmSync(workspace, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // A lingering scratch dir is cosmetic; the artifacts are already captured.
      }
    }
  }
  row.layer1 = runLayer1(item, artifacts);
  if (arm !== 'off') {
    const route = routeAccuracy(artifacts, item.expected_route);
    row.route_accuracy = route.status;
    row.route_expected = route.expected ?? null;
    row.route_actual = route.actual ?? null;
  }
  if (artifacts !== null) {
    persistArtifacts(ctx.outDir, row, artifacts);
    try {
      const verdict = await ctx.s.dispatch({ kind: 'judge', itemId: item.id, profile, arm, rep, prompt: buildJudgePrompt(ctx.judgePrompt, item, artifacts), timeoutMs: ctx.timeoutMs });
      const parsed = parseVerdict(verdict.transcript);
      row.score = parsed.score;
      row.reason = parsed.reason;
    } catch (e) {
      row.error = e.code === 'ORCH_EVAL_JUDGE_INVALID' ? e.message : `ORCH_EVAL_DISPATCH: ${e.message}`;
    }
  }
  return row;
}

// The A/B report (plan decisions 6-7): per item per arm the layer-1 pass rate
// and the layer-2 mean and spread across reps, per-item and overall delta, and
// route accuracy over proxy-on runs with mismatches itemized. Scores never
// gate the exit code.
function printSummary(out, plan, rows) {
  out('');
  out('orch-eval A/B summary — standing rule: a split is kept whenever the integrated version scores worse.');
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const fmt = (v) => (v === null ? 'n/a' : v.toFixed(2));
  const signed = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
  const deltas = [];
  // FEAT-084: with --profiles each item is summarized once per profile, so the
  // on/off delta never mixes a strict run with a lean one.
  const groups = plan.items.flatMap((item) => (plan.profiles ?? [null]).map((profile) => ({ item, profile })));
  for (const { item, profile } of groups) {
    const parts = [];
    const means = { on: null, off: null };
    for (const arm of plan.arms) {
      const armRows = rows.filter((r) => r.item === item.id && (r.profile ?? null) === profile && r.arm === arm);
      const scores = armRows.map((r) => r.score).filter((v) => typeof v === 'number');
      const checks = armRows.flatMap((r) => r.layer1 ?? []);
      const passRate = checks.length ? `${checks.filter((c) => c.pass).length}/${checks.length}` : 'n/a';
      means[arm] = scores.length ? mean(scores) : null;
      const spread = scores.length ? Math.max(...scores) - Math.min(...scores) : null;
      parts.push(`${arm}: layer-1 ${passRate}, layer-2 mean ${fmt(means[arm])} spread ${fmt(spread)}`);
    }
    let deltaText = 'delta n/a';
    if (means.on !== null && means.off !== null) {
      const delta = means.on - means.off;
      deltas.push(delta);
      deltaText = `delta (on - off) ${signed(delta)}`;
    }
    out(`  ${profile ? `${item.id} [${profile}]` : item.id}: ${parts.join(' | ')} | ${deltaText}`);
  }
  if (deltas.length) {
    out(`  overall delta (on - off): ${signed(mean(deltas))} — positive means the integrated (proxy-off) version scores worse.`);
  }
  const onRows = rows.filter((r) => r.arm === 'on');
  if (onRows.length) {
    const matches = onRows.filter((r) => r.route_accuracy === 'match').length;
    out(`  route accuracy (proxy-on): ${matches}/${onRows.length} match`);
    for (const r of onRows) {
      if (r.route_accuracy === 'mismatch') out(`    mismatch: ${r.item} ${r.arm} rep ${r.rep}: expected ${r.route_expected}, intent routed ${r.route_actual}`);
      else if (r.route_accuracy === 'missing' || r.route_accuracy === 'invalid') out(`    ${r.route_accuracy}: ${r.item} ${r.arm} rep ${r.rep}: no parsed intent route`);
    }
  }
}

const runLabel = (r) => [r.item, r.profile, r.arm, `rep${r.rep}`].filter(Boolean).join('/');

// Executes every planned run, appending one self-contained JSONL row per run as
// it completes (interrupt-safe: a killed run leaves only whole rows). Exit 0
// only when every planned run completed and scored; any recorded per-run
// failure makes the final exit 1 (spec, Error cases).
async function executePlan(plan, s, io) {
  const judgePrompt = readFileSync(JUDGE_PROMPT_PATH, 'utf8');
  const judgeSha = createHash('sha256').update(judgePrompt).digest('hex');
  mkdirSync(plan.outDir, { recursive: true });
  const stamp = s.now().toISOString().replace(/[:.]/g, '-');
  const resultsPath = join(plan.outDir, `results-${stamp}.jsonl`);
  const ctx = { s, judgePrompt, judgeSha, outDir: plan.outDir, timeoutMs: plan.timeoutMs };
  const rows = [];
  for (const run of plan.runs) {
    const row = await executeRun(run, ctx);
    rows.push(row);
    appendFileSync(resultsPath, `${JSON.stringify(row)}\n`);
  }
  printSummary(io.out, plan, rows);
  io.out(`  results: ${resultsPath}`);
  if (plan.profiles) {
    const summary = summarizeProfiles(rows);
    const reportPath = join(plan.outDir, `profile-report-${stamp}.md`);
    writeFileSync(reportPath, renderReport(summary, decideDefault(summary), { source: resultsPath }));
    io.out(`  profile report: ${reportPath}`);
  }
  const failed = rows.filter((r) => r.error !== null);
  if (failed.length) {
    io.err(`orch-eval: ${failed.length} of ${rows.length} planned run(s) did not complete and score: ${failed.map(runLabel).join(', ')}`);
    return 1;
  }
  return 0;
}

// Real default for seams.dispatch: one claude -p call, billed to the runner's
// own account. The suite never reaches the real spawn (spec AC8): FEAT-084's
// test passes deps with a stub spawn and findClaude.
export async function defaultDispatch(call, deps = {}) {
  const { spawn = spawnSync, findClaude = defaultFindClaude } = deps;
  const claude = findClaude();
  if (!claude) throw new Error('no claude CLI found on PATH');
  const args = ['-p', call.prompt];
  let env = process.env;
  if (call.kind === 'task') {
    // FEAT-084: JSON output carries the session's token usage; the profile, when
    // the plan names one, reaches the installed hooks through CC_PROFILE.
    args.push('--output-format', 'json');
    if (call.profile) env = { ...process.env, CC_PROFILE: call.profile };
    // Non-interactive sessions deny edits and shell by default; without this a
    // --yes run bills the account while every layer-1 check fails in both arms.
    args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Read Edit Write Glob Grep Bash');
  }
  // The judge must see only the artifacts in its prompt, so it runs from an
  // empty temp directory, away from this repo's CLAUDE.md and hooks.
  const judgeDir = call.kind === 'judge' ? mkdtempSync(join(tmpdir(), 'orch-eval-judge-')) : null;
  const timeoutMs = call.timeoutMs ?? DEFAULT_TIMEOUT_SECONDS * 1000;
  try {
    const result = spawn(claude, args, {
      cwd: call.kind === 'task' ? call.workspace : judgeDir,
      env,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs,
    });
    if (result.error && result.error.code === 'ETIMEDOUT') {
      // A hung session is a recorded outcome, not a harness error (spec:
      // alternative paths) — nonzero exit, scored from whatever artifacts exist.
      return { exitCode: 124, transcript: `${result.stdout ?? ''}${result.stderr ?? ''}\norch-eval: session expired after ${timeoutMs / 1000}s and was recorded as a timeout` };
    }
    if (result.error) throw result.error;
    if (call.kind === 'task') {
      const session = parseSessionOutput(result.stdout ?? '');
      return { exitCode: result.status ?? 1, transcript: `${session.text}${result.stderr ?? ''}`, tokens: session.tokens };
    }
    return { exitCode: result.status ?? 1, transcript: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  } finally {
    if (judgeDir) rmSync(judgeDir, { recursive: true, force: true });
  }
}

function defaultSeams() {
  return {
    dispatch: defaultDispatch,
    findClaude: defaultFindClaude,
    corpusDir: DEFAULT_CORPUS_DIR,
    installWorkspace: defaultInstallWorkspace,
    now: () => new Date(),
  };
}

// The straight line (plan decision 2): parse flags -> validate corpus -> resolve
// selection -> ORCH_EVAL_EMPTY on zero runs -> compute estimate -> print plan and
// estimate -> without --yes exit 0 with zero dispatches -> with --yes check the
// claude CLI (before any workspace) -> execute.
export async function main(argv, seams = {}) {
  const s = { ...defaultSeams(), ...seams };
  const out = (line) => process.stdout.write(`${line}\n`);
  const err = (line) => process.stderr.write(`${line}\n`);
  const io = { out, err };

  let flags;
  try {
    flags = parseFlags(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    err(e.message);
    return 2;
  }

  let items;
  try {
    items = loadCorpus(s.corpusDir);
  } catch (e) {
    if (e.code !== 'ORCH_EVAL_CORPUS_INVALID') throw e;
    err(e.message);
    return 1;
  }

  let selected = items;
  if (flags.items) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const unknown = flags.items.filter((id) => !byId.has(id));
    if (unknown.length) {
      err(`ORCH_EVAL_ITEM_UNKNOWN: ${unknown.join(', ')} — known ids: ${items.map((i) => i.id).join(', ') || '(none)'}`);
      return 2;
    }
    selected = flags.items.map((id) => byId.get(id));
  }

  const plan = buildPlan(selected, flags);
  if (plan.runs.length === 0) {
    err('ORCH_EVAL_EMPTY: the selection resolves to zero planned runs (empty corpus or empty selection); a plan of zero runs is a usage error, and nothing was priced or dispatched.');
    return 2;
  }

  const costModel = JSON.parse(readFileSync(COST_MODEL_PATH, 'utf8'));
  printPlan(out, plan, estimateCost(plan, costModel));

  if (!flags.yes) {
    out('Dry run (the default): nothing was dispatched. Pass --yes to execute.');
    return 0;
  }

  const claude = s.findClaude();
  if (!claude) {
    err('ORCH_EVAL_NO_CLAUDE: no claude CLI found on PATH; no workspace was created and nothing was dispatched.');
    return 1;
  }

  return executePlan(plan, s, io);
}

const invokedAsMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedAsMain) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write(`${e?.stack ?? e}\n`);
      process.exit(1);
    },
  );
}
