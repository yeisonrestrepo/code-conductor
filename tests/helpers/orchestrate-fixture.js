// Shared fixture of the orchestrate.mjs suites (FEAT-076): split out of tests/scripts/orchestrate.test.js
// so its describes run as several files, in parallel. Importing it registers the per-test root.
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { spawnWatched } from './spawn-watch.js';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { fakeGh, issue, pull } from './fake-gh.js';
import { parseSnapshotHeader } from '../../scripts/ticket.mjs';
import { CAN_SYMLINK } from './can-symlink.js';
import { cleanGitEnv } from './git-env.js';
import { orchInProcess } from './orch-inproc.js';
import * as orchestrateModule from '../../scripts/orchestrate.mjs';
import {
  ENVELOPE_FILE, HANDBACK_DIR, MAY_HAND_BACK, ROLE_ARTIFACTS, REVIEW_CAP, REVIEW_DIR, RUN_FILE, RUN_FILE_MAX_BYTES, SHELL_METACHARACTERS, WRITE_SURFACE,
  Halt, checkTestCommand, docScopes, documentHash, extractTasks, findAgent, forwardGate, isValidRun, nextStep, parseVerdict, recordHandback, taskScope,
} from '../../scripts/orchestrate.mjs';
import { CANDIDATE_PAIRS, DEFAULT_PAIR } from '../../scripts/doc-locations.mjs';
import { docSurface } from '../../scripts/docs-sync.mjs';
import { releaseSurface, validateProfile } from '../../scripts/release.mjs';

export const SEC_NONE = '; security: threshold high, dependency scan not covered for no lockfile';
export const START_USAGE = 'orchestrate: usage: orchestrate.mjs start <ITEM> [--auto] [--ticket <N|issue URL>] [--audit-rounds <0-5>] [--security-threshold <low|moderate|high|critical>] [--no-dependency-audit] [--unattended] [--known-failure \'<text>\']...';
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const SCRIPT = join(REPO_ROOT, 'scripts/orchestrate.mjs');
export const ROLES = ['spec', 'plan', 'code', 'audit', 'qa', 'security'];
export const PLAN = 'docs/plans/demo.md';
export const SPEC = 'docs/specs/demo-design.md';
// Every root gets a test script with no lockfile, so start records `npm test` (FEAT-012 D6).
export const PKG = '{"scripts":{"test":"vitest run"}}';

export let root, home, script;
beforeEach(() => {
  script = SCRIPT;
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-root-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-home-')));
  mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
  writeFileSync(join(root, 'package.json'), PKG);
});
// After a hang Windows can still hold a folder; a removal error here would fail the test and, as its last error,
// block the rerun (BUG-125). A folder left behind sits in the OS temp directory.
const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
function removeOrLeave(dir) {
  try { rmSync(dir, RM); } catch { /* left for the OS temp cleanup */ }
}
afterEach(() => {
  removeOrLeave(root);
  removeOrLeave(home);
});
// Below the 30 s test limit, so a hung CLI or git ends with its report; the test is rerun, not the call (BUG-125).
const ORCH_ATTEMPT_MS = 25000;

// Through the CLI's real contract: verb on argv, hand-back on stdin, this session's id in env.
export function orch(args, { input = '', sid = 'sess-1', env: extra = {} } = {}) {
  const env = { ...cleanGitEnv(), HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_SESSION_ID;
  delete env.ANTIGRAVITY_ROOT_CONVERSATION_ID;
  if (sid !== null) env.CLAUDE_CODE_SESSION_ID = sid;
  Object.assign(env, extra);
  const r = spawnWatched(process.execPath, [script, ...args], { cwd: root, env, input, encoding: 'utf8', attemptMs: ORCH_ATTEMPT_MS });
  if (r.error) throw new Error(`orchestrate spawn failed: ${r.error.message}`);
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

// A fixture step runs a verb only to reach the state a test asserts on [#419]. It calls the same cli()
// in a long-lived worker instead of starting a process; the call a test asserts on stays orch().
export function step(args, { input = '', sid = 'sess-1' } = {}) {
  const env = { ...cleanGitEnv(), HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CODEX_SESSION_ID;
  delete env.ANTIGRAVITY_ROOT_CONVERSATION_ID;
  if (sid !== null) env.CLAUDE_CODE_SESSION_ID = sid;
  const r = orchInProcess(script, args, { cwd: root, env, input });
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

// Each distinct fixture state is driven once per file, then its root and home are copied into later
// tests' fresh directories instead of replaying the verbs [#419].
const templates = new Map();
afterAll(() => {
  for (const t of templates.values()) { rmSync(t.root, { recursive: true, force: true }); rmSync(t.home, { recursive: true, force: true }); }
  templates.clear();
});
function saveState() {
  const t = { root: mkdtempSync(join(tmpdir(), 'cc-orch-tpl-')), home: mkdtempSync(join(tmpdir(), 'cc-orch-tplh-')), script: script === SCRIPT ? null : relative(root, script) };
  cpSync(root, t.root, { recursive: true });
  cpSync(home, t.home, { recursive: true });
  return t;
}
function restoreState(t) {
  cpSync(t.root, root, { recursive: true });
  cpSync(t.home, home, { recursive: true });
  script = t.script ? join(root, t.script) : SCRIPT;
}
// What a test wrote before driving (a lockfile, a CLAUDE.md) changes the driven state, so it is part of the key.
function treeHash(dir) {
  const h = createHash('sha256');
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name);
      h.update(relative(dir, p));
      if (e.isDirectory()) walk(p); else if (e.isFile()) h.update(readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
}
// key null means the state depends on something a key cannot name (a prep callback), so never cache it.
export function memoState(key, build) {
  if (key === null) return build();
  key = `${key}|${treeHash(root)}|${treeHash(home)}`;
  const hit = templates.get(key);
  if (hit) return restoreState(hit);
  build();
  templates.set(key, saveState());
}
// The fixture-repository helper of the security tests: identity and signing pinned, GIT_* scrubbed (BUG-053).
export function fixtureGit(...args) {
  return spawnWatched('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, env: cleanGitEnv(), encoding: 'utf8', attemptMs: ORCH_ATTEMPT_MS });
}
export const fixtureCommit = () => { fixtureGit('add', '-A'); fixtureGit('commit', '-qm', 'base'); };
export const runFile = () => JSON.parse(readFileSync(join(root, RUN_FILE), 'utf8'));
// BUG-075: end --abandon on a live run prints its abandon line, then the record.
export const abandonedRecord = (out) => JSON.parse(out.slice(out.indexOf('\n') + 1));
export const runFileText = (text) => writeFileSync(join(root, RUN_FILE), text);
export const envelopeText = () => readFileSync(join(root, ENVELOPE_FILE), 'utf8');
export const envelope = () => JSON.parse(envelopeText());
// Raw-byte sha256: the hash approve takes for a spec, and for a plan with no box ticked (FEAT-056).
export const sha = (rel) => createHash('sha256').update(readFileSync(join(root, rel))).digest('hex');
// The spec fixture is written at approval, after start, so FEAT-047 discovery at start never sees it.
export function approveArgs(kind) {
  const rel = kind === 'spec' ? SPEC : PLAN;
  if (kind === 'spec' && !existsSync(join(root, rel))) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), '# Demo spec\n');
  }
  return ['approve', kind, rel, sha(rel)];
}
// approve refuses while the role's review loop is open or never ran (FEAT-058); a recorded skip closes it.
export const skipLoop = (kind) => orch(['review', kind, '--close', 'skipped:fixture']);

// The shipped default-model values (FEAT-053); read only by a run whose CLAUDE.md opts in.
export const FIXTURE_MODELS = { spec: 'opus', plan: 'opus', code: 'sonnet', audit: 'opus', security: 'opus', qa: 'haiku', 'define-review': 'opus' };
export function agents(roles = ROLES, dir = join(root, '.claude', 'agents')) {
  mkdirSync(dir, { recursive: true });
  for (const r of roles) writeFileSync(join(dir, `${r}.md`), `---\nname: ${r}\ndescription: fixture\n${FIXTURE_MODELS[r] ? `default-model: ${FIXTURE_MODELS[r]}\n` : ''}---\nfixture\n`);
}
export function plan(body) {
  mkdirSync(dirname(join(root, PLAN)), { recursive: true });
  writeFileSync(join(root, PLAN), body);
}
export const task = (n, files) => `### Task ${n}: thing ${n}\n\n**Files:**\n${files.map((f) => `- Modify: \`${f}\``).join('\n')}\n\n- [ ] **Step 1: do it**\n`;
export const TWO_TASKS = `# Demo Plan\n\n${task(1, ['src/a.js:10-20', 'src/a.test.js'])}\n${task(2, ['src/b.js'])}\n## Test List\n`;
// BUG-075: a role copies its installed envelope's ops.scope verbatim, so the fixture does too; extra.scope overrides it.
export const installedScope = (role) => { try { const env = envelope(); return env.sys.role === role ? env.ops.scope : undefined; } catch { return undefined; } };
export const handbackLine = (role, gate, extra = {}) => {
  const scope = 'scope' in extra ? extra.scope : installedScope(role);
  return 'SNAP_HANDBACK ' + JSON.stringify({
    v: extra.v ?? 3, sys: { ph: 'impl', c: '0000000', s: 'FEAT-011', role, tk: 'X', ...extra.sys },
    ops: { n: [], f: extra.f ?? (role === 'spec' ? [`${SPEC}:C`] : []), gate, ...(scope === undefined ? {} : { scope }) }, mem: { d: [], x: [] }, pr: '',
  });
};
export const say = (role, gate) => `Done.\nObservation: fine.\n${role === 'audit' ? 'VERDICT: APPROVE\n' : ''}${handbackLine(role, gate)}\n`;
export const auditReport = (verdict, findings = []) => ['Done.', ...findings, ...(verdict === null ? [] : [verdict]), handbackLine('audit', 'build_executed'), ''].join('\n');

export const SCANS_NONE = 'SCANS: dependency=not-covered secrets=ran scripts=ran';
export const securityReport = (findings = [], scans = SCANS_NONE, verdict = 'VERDICT: APPROVE', owner = null) => ['Done.',
  ...(owner ? ['PRE-EXISTING (owner only):', ...owner, 'END PRE-EXISTING'] : []), ...findings, scans, ...(verdict === null ? [] : [verdict]),
  handbackLine('security', 'build_executed', { v: 4, sys: { ph: 'rev' } }), ''].join('\n');
export const securityPass = (report = securityReport()) => {
  expect(orch(['install', 'security']).status).toBe(0);
  return orch(['handback', 'security'], { input: report });
};
export const OWNER_FILE = '.conductor/security-pre-existing.txt';
// Two fixture runs always differ in their timestamps and in the base commit's object name (a different tree).
export const norm = (s) => s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<at>').replace(/\b[0-9a-f]{40}\b/g, '<object>');

// The seat re-runs the base commit's scanner, so a run that reaches it needs the installed layout
// committed, as a host project carries it: scripts/ at .claude/scripts/ (FEAT-034 plan decisions).
export function installedRepo() {
  cpSync(join(REPO_ROOT, 'scripts'), join(root, '.claude', 'scripts'), { recursive: true });
  fixtureGit('init', '-q');
  fixtureCommit();
  script = join(root, '.claude', 'scripts', 'orchestrate.mjs');
}

// Drives a fresh run to the point where `role` is next, recording each step on the way.
const NO_PREP = () => {};
export function driveTo(role, { start = [], planText = TWO_TASKS, seat = ['security', 'qa'].includes(role), prep = NO_PREP } = {}) {
  const key = prep === NO_PREP ? JSON.stringify(['driveTo', role, start, planText, seat]) : null;
  memoState(key, () => driveFresh(role, { start, planText, seat, prep }));
}
function driveFresh(role, { start, planText, seat, prep }) {
  agents();
  plan(planText);
  if (seat) installedRepo();
  prep();
  const skip = (kind) => step(['review', kind, '--close', 'skipped:fixture']);
  const steps = [
    ['spec', () => { step(['install', 'spec']); step(['handback', 'spec'], { input: say('spec', 'boundary_routed') }); skip('spec'); step(approveArgs('spec')); }],
    ['plan', () => { step(['install', 'plan']); step(['handback', 'plan'], { input: say('plan', 'boundary_routed') }); skip('plan'); step(approveArgs('plan')); }],
    ['code', () => { for (let i = 0; i < 2; i++) { step(['install', 'code']); step(['handback', 'code'], { input: say('code', 'build_executed') }); } }],
    ['audit', () => { step(['install', 'audit']); step(['handback', 'audit'], { input: say('audit', 'build_executed') }); }],
    ['security', () => { step(['install', 'security']); step(['handback', 'security'], { input: securityReport() }); }],
  ];
  expect(step(['start', 'FEAT-011', ...start]).status).toBe(0);
  for (const [name, run] of steps) { if (name === role) return; run(); }
}

export const blank = { gate: 'boundary_routed', approvals: { spec: null, plan: null }, tasks: { ids: [], done: 0 }, handbacks: [] };
export const hb = (...roles) => roles.map((role) => ({ role }));

export function awaiting(role) {
  memoState(JSON.stringify(['awaiting', role]), () => {
    driveTo(role);
    step(['install', role]);
    step(['handback', role], { input: say(role, 'boundary_routed') });
  });
}
export const loop = (role) => runFile().review?.[role];
export const USAGE = 'orchestrate: usage: orchestrate.mjs review <spec|plan> --round <doc> | --record | --close skipped:<reason>';
export const ROW = '- [AC] acceptance criterion 2 is not addressed (absent)';
export const docOf = (role) => (role === 'spec' ? SPEC : PLAN);
export function putDoc(role, text) {
  if (role === 'plan') return plan(text);
  mkdirSync(dirname(join(root, SPEC)), { recursive: true });
  writeFileSync(join(root, SPEC), text);
}
export const reviewPath = (role, n) => `${REVIEW_DIR}/${role}-${n}.md`;
// Writes a review file the way the orchestrator does and returns the sha256 of its raw bytes.
export function writeReview(role, n, verdict, rows = []) {
  mkdirSync(join(root, REVIEW_DIR), { recursive: true });
  writeFileSync(join(root, reviewPath(role, n)), ['Review.', ...rows, 'Notes: none.', `REVIEW ${role} round ${n}: ${verdict}`, ''].join('\n'));
  return sha(reviewPath(role, n));
}
// Drives `role` into the await window with its document on disk, then opens round 1.
export function openFirst(role, text = role === 'spec' ? '# Demo spec\n' : TWO_TASKS) {
  awaiting(role);
  putDoc(role, text);
  return orch(['review', role, '--round', docOf(role)]);
}
// One OPEN record for round n, then a revision that writes `text`, then the next --round.
export function reviseTo(role, n, text) {
  writeReview(role, n, 'OPEN 1', [ROW]);
  expect(orch(['review', role, '--record']).status).toBe(0);
  putDoc(role, text);
  return orch(['review', role, '--round', docOf(role)]);
}
export const runText = () => readFileSync(join(root, RUN_FILE), 'utf8');

export const DEFAULT_SEGMENT = 'spec=opus, plan=opus, code=sonnet, audit=opus, security=opus, qa=haiku, define-review=opus';
export const DEFAULT_MAP = { spec: 'opus', plan: 'opus', code: 'sonnet', audit: 'opus', security: 'opus', qa: 'haiku', 'define-review': 'opus' };
export const claudeMd = (text) => writeFileSync(join(root, 'CLAUDE.md'), `# P\n\n${text}`);
export const roleModels = (value) => claudeMd(`- Role models: ${value}\n`);
// A driveTo prep: the reviewer's profile and the opt-in line, written before start reads them.
export const configured = (value = 'default') => () => { agents(['define-review']); roleModels(value); };
export const startConfigured = (value = 'default', sid = 'sess-1') => { agents(); configured(value)(); return orch(['start', 'FEAT-011'], { sid }); };
export const lastLine = (out) => out.split('\n').at(-1);
export const RUN_OK = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };


// A fresh fixture root, as beforeEach makes one; the importers cannot assign root or script.
export function resetRoot() {
  rmSync(root, { recursive: true, force: true });
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-root-')));
  mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
  writeFileSync(join(root, 'package.json'), PKG);
  script = SCRIPT;
}
