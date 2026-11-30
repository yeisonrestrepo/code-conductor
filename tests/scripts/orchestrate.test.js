import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { fakeGh, issue, pull } from '../helpers/fake-gh.js';
import { parseSnapshotHeader } from '../../scripts/ticket.mjs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { cleanGitEnv } from '../helpers/git-env.js';
import * as orchestrateModule from '../../scripts/orchestrate.mjs';
import {
  ENVELOPE_FILE, HANDBACK_DIR, MAY_HAND_BACK, ROLE_ARTIFACTS, REVIEW_CAP, REVIEW_DIR, RUN_FILE, RUN_FILE_MAX_BYTES, SHELL_METACHARACTERS, WRITE_SURFACE,
  Halt, checkTestCommand, docScopes, documentHash, extractTasks, findAgent, forwardGate, isValidRun, nextStep, parseVerdict, recordHandback, taskScope,
} from '../../scripts/orchestrate.mjs';
import { CANDIDATE_PAIRS, DEFAULT_PAIR } from '../../scripts/doc-locations.mjs';
import { docSurface } from '../../scripts/docs-sync.mjs';
import { releaseSurface, validateProfile } from '../../scripts/release.mjs';

const SEC_NONE = '; security: threshold high, dependency scan not covered for no lockfile';
const START_USAGE = 'orchestrate: usage: orchestrate.mjs start <ITEM> [--auto] [--ticket <N|issue URL>] [--audit-rounds <0-5>] [--security-threshold <low|moderate|high|critical>] [--no-dependency-audit] [--unattended] [--known-failure \'<text>\']...';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(REPO_ROOT, 'scripts/orchestrate.mjs');
const ROLES = ['spec', 'plan', 'code', 'audit', 'qa', 'security'];
const PLAN = 'docs/plans/demo.md';
const SPEC = 'docs/specs/demo-design.md';
// Every root gets a test script with no lockfile, so start records `npm test` (FEAT-012 D6).
const PKG = '{"scripts":{"test":"vitest run"}}';

let root, home, script;
beforeEach(() => {
  script = SCRIPT;
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-root-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-home-')));
  mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
  writeFileSync(join(root, 'package.json'), PKG);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

// Through the CLI's real contract: verb on argv, hand-back on stdin, this session's id in env.
function orch(args, { input = '', sid = 'sess-1' } = {}) {
  const env = { ...cleanGitEnv(), HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CODE_SESSION_ID;
  if (sid !== null) env.CLAUDE_CODE_SESSION_ID = sid;
  const r = spawnSync(process.execPath, [script, ...args], { cwd: root, env, input, encoding: 'utf8', timeout: 30000 });
  if (r.error) throw new Error(`orchestrate spawn failed: ${r.error.message}`);
  return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
// The fixture-repository helper of the security tests: identity and signing pinned, GIT_* scrubbed (BUG-053).
function fixtureGit(...args) {
  return spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, env: cleanGitEnv(), encoding: 'utf8' });
}
const fixtureCommit = () => { fixtureGit('add', '-A'); fixtureGit('commit', '-qm', 'base'); };
const runFile = () => JSON.parse(readFileSync(join(root, RUN_FILE), 'utf8'));
// BUG-075: end --abandon on a live run prints its abandon line, then the record.
const abandonedRecord = (out) => JSON.parse(out.slice(out.indexOf('\n') + 1));
const runFileText = (text) => writeFileSync(join(root, RUN_FILE), text);
const envelopeText = () => readFileSync(join(root, ENVELOPE_FILE), 'utf8');
const envelope = () => JSON.parse(envelopeText());
// Raw-byte sha256: the hash approve takes for a spec, and for a plan with no box ticked (FEAT-056).
const sha = (rel) => createHash('sha256').update(readFileSync(join(root, rel))).digest('hex');
// The spec fixture is written at approval, after start, so FEAT-047 discovery at start never sees it.
function approveArgs(kind) {
  const rel = kind === 'spec' ? SPEC : PLAN;
  if (kind === 'spec' && !existsSync(join(root, rel))) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), '# Demo spec\n');
  }
  return ['approve', kind, rel, sha(rel)];
}
// approve refuses while the role's review loop is open or never ran (FEAT-058); a recorded skip closes it.
const skipLoop = (kind) => orch(['review', kind, '--close', 'skipped:fixture']);

// The shipped default-model values (FEAT-053); read only by a run whose CLAUDE.md opts in.
const FIXTURE_MODELS = { spec: 'opus', plan: 'opus', code: 'sonnet', audit: 'opus', security: 'opus', qa: 'haiku', 'define-review': 'opus' };
function agents(roles = ROLES, dir = join(root, '.claude', 'agents')) {
  mkdirSync(dir, { recursive: true });
  for (const r of roles) writeFileSync(join(dir, `${r}.md`), `---\nname: ${r}\ndescription: fixture\n${FIXTURE_MODELS[r] ? `default-model: ${FIXTURE_MODELS[r]}\n` : ''}---\nfixture\n`);
}
function plan(body) {
  mkdirSync(dirname(join(root, PLAN)), { recursive: true });
  writeFileSync(join(root, PLAN), body);
}
const task = (n, files) => `### Task ${n}: thing ${n}\n\n**Files:**\n${files.map((f) => `- Modify: \`${f}\``).join('\n')}\n\n- [ ] **Step 1: do it**\n`;
const TWO_TASKS = `# Demo Plan\n\n${task(1, ['src/a.js:10-20', 'src/a.test.js'])}\n${task(2, ['src/b.js'])}\n## Test List\n`;
// BUG-075: a role copies its installed envelope's ops.scope verbatim, so the fixture does too; extra.scope overrides it.
const installedScope = (role) => { try { const env = envelope(); return env.sys.role === role ? env.ops.scope : undefined; } catch { return undefined; } };
const handbackLine = (role, gate, extra = {}) => {
  const scope = 'scope' in extra ? extra.scope : installedScope(role);
  return 'SNAP_HANDBACK ' + JSON.stringify({
    v: extra.v ?? 3, sys: { ph: 'impl', c: '0000000', s: 'FEAT-011', role, tk: 'X', ...extra.sys },
    ops: { n: [], f: extra.f ?? (role === 'spec' ? [`${SPEC}:C`] : []), gate, ...(scope === undefined ? {} : { scope }) }, mem: { d: [], x: [] }, pr: '',
  });
};
const say = (role, gate) => `Done.\nObservation: fine.\n${role === 'audit' ? 'VERDICT: APPROVE\n' : ''}${handbackLine(role, gate)}\n`;
const auditReport = (verdict, findings = []) => ['Done.', ...findings, ...(verdict === null ? [] : [verdict]), handbackLine('audit', 'build_executed'), ''].join('\n');

const SCANS_NONE = 'SCANS: dependency=not-covered secrets=ran scripts=ran';
const securityReport = (findings = [], scans = SCANS_NONE, verdict = 'VERDICT: APPROVE', owner = null) => ['Done.',
  ...(owner ? ['PRE-EXISTING (owner only):', ...owner, 'END PRE-EXISTING'] : []), ...findings, scans, ...(verdict === null ? [] : [verdict]),
  handbackLine('security', 'build_executed', { v: 4, sys: { ph: 'rev' } }), ''].join('\n');
const securityPass = (report = securityReport()) => {
  expect(orch(['install', 'security']).status).toBe(0);
  return orch(['handback', 'security'], { input: report });
};
const OWNER_FILE = '.conductor/security-pre-existing.txt';
// Two fixture runs always differ in their timestamps and in the base commit's object name (a different tree).
const norm = (s) => s.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<at>').replace(/\b[0-9a-f]{40}\b/g, '<object>');

// The seat re-runs the base commit's scanner, so a run that reaches it needs the installed layout
// committed, as a host project carries it: scripts/ at .claude/scripts/ (FEAT-034 plan decisions).
function installedRepo() {
  cpSync(join(REPO_ROOT, 'scripts'), join(root, '.claude', 'scripts'), { recursive: true });
  fixtureGit('init', '-q');
  fixtureCommit();
  script = join(root, '.claude', 'scripts', 'orchestrate.mjs');
}

// Drives a fresh run to the point where `role` is next, recording each step on the way.
function driveTo(role, { start = [], planText = TWO_TASKS, seat = ['security', 'qa'].includes(role), prep = () => {} } = {}) {
  agents();
  plan(planText);
  if (seat) installedRepo();
  prep();
  const steps = [
    ['spec', () => { orch(['install', 'spec']); orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') }); skipLoop('spec'); orch(approveArgs('spec')); }],
    ['plan', () => { orch(['install', 'plan']); orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') }); skipLoop('plan'); orch(approveArgs('plan')); }],
    ['code', () => { for (let i = 0; i < 2; i++) { orch(['install', 'code']); orch(['handback', 'code'], { input: say('code', 'build_executed') }); } }],
    ['audit', () => { orch(['install', 'audit']); orch(['handback', 'audit'], { input: say('audit', 'build_executed') }); }],
    ['security', () => { orch(['install', 'security']); orch(['handback', 'security'], { input: securityReport() }); }],
  ];
  expect(orch(['start', 'FEAT-011', ...start]).status).toBe(0);
  for (const [name, step] of steps) { if (name === role) return; step(); }
}

const blank = { gate: 'boundary_routed', approvals: { spec: null, plan: null }, tasks: { ids: [], done: 0 }, handbacks: [] };
const hb = (...roles) => roles.map((role) => ({ role }));

describe('router [FEAT-011 AC7]', () => {
  it.each([
    ['a fresh run dispatches spec', blank, { role: 'spec' }],
    ['a spec hand-back waits for spec approval', { ...blank, handbacks: hb('spec') }, { await: 'spec' }],
    ['an approved spec dispatches plan', { ...blank, handbacks: hb('spec'), approvals: { spec: {}, plan: null } }, { role: 'plan' }],
    ['a plan hand-back waits for plan approval', { ...blank, handbacks: hb('spec', 'plan'), approvals: { spec: {}, plan: null } }, { await: 'plan' }],
    ['an approved plan dispatches code for its first task', { ...blank, handbacks: hb('spec', 'plan'), approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1', 'Task 2'], done: 0 } }, { role: 'code', task: 'Task 1' }],
    ['the last code hand-back dispatches audit', { ...blank, handbacks: hb('spec', 'plan'), approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1', 'Task 2'], done: 2 } }, { role: 'audit' }],
    ['an audit hand-back dispatches qa', { ...blank, handbacks: hb('spec', 'plan', 'audit'), approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } }, { role: 'qa' }],
    ['a qa hand-back ends the run', { ...blank, handbacks: hb('spec', 'plan', 'audit', 'qa'), approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } }, { end: true }],
  ])('%s', (_, run, expected) => {
    expect(nextStep(run)).toEqual(expected);
  });

  it('may hand back exactly the gates the band table names', () => {
    expect(MAY_HAND_BACK).toEqual({
      spec: ['boundary_routed'], plan: ['boundary_routed'], code: ['build_executed'],
      audit: ['build_executed'], qa: ['verify_pass'], security: ['build_executed'],
      docs: ['verify_pass'], release: ['verify_pass'], 'test-writer': ['build_executed'],
      analyst: ['boundary_routed'], ux: ['boundary_routed'],
    });
  });

  it('gives each role the reviewed tool kind and scope (D5)', () => {
    expect(ROLE_ARTIFACTS).toEqual({
      spec: { tk: 'RW', scope: null },
      plan: { tk: 'RW', scope: null },
      code: { tk: 'RW', scope: null },
      audit: { tk: 'R', scope: null },
      qa: { tk: 'X', scope: null },
      security: { tk: 'X', scope: null },
      docs: { tk: 'RW', scope: null },
      release: { tk: 'RW', scope: null },
      'test-writer': { tk: 'RW', scope: null },
      analyst: { tk: 'RW', scope: null },
      ux: { tk: 'R', scope: null },
    });
  });

  const at = (gate, done = 0) => ({ gate, tasks: { ids: ['Task 1', 'Task 2'], done } });
  it.each([
    ['spec re-issues boundary_routed inside Define', at('boundary_routed'), 'spec', 'boundary_routed', 'boundary_routed'],
    ['plan re-issues boundary_routed inside Define', at('boundary_routed'), 'plan', 'boundary_routed', 'boundary_routed'],
    ['a non-final code task re-issues define_approved', at('define_approved', 0), 'code', 'build_executed', 'define_approved'],
    ['the final code task forwards build_executed', at('define_approved', 1), 'code', 'build_executed', 'build_executed'],
    ['audit re-issues build_executed inside Verify', at('build_executed', 2), 'audit', 'build_executed', 'build_executed'],
    ['qa forwards verify_pass and ends the band', at('build_executed', 2), 'qa', 'verify_pass', 'verify_pass'],
  ])('D6: %s', (_, run, role, handed, expected) => {
    expect(forwardGate(run, role, handed)).toBe(expected);
  });

  it('writes define_approved only through approve plan, and only once', () => {
    driveTo('plan');
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    expect(runFile().gate).toBe('boundary_routed');
    skipLoop('plan');
    expect(orch(approveArgs('plan')).status).toBe(0);
    expect(runFile().gate).toBe('define_approved');
    const again = orch(approveArgs('plan'));
    expect(again.status).toBe(2);
    expect(again.err).toBe('orchestrate: approve plan: the next step is install code');
  });

  it('approving the spec records the approval and writes no gate', () => {
    driveTo('spec');
    orch(['install', 'spec']);
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    skipLoop('spec');
    expect(orch(approveArgs('spec')).status).toBe(0);
    const run = runFile();
    expect(run.gate).toBe('boundary_routed');
    expect(run.approvals.spec.by).toEqual(expect.any(String));
    expect(run.approvals.plan).toBeNull();
  });

  it('runs start to verify_pass on a two-task plan, each envelope passing --to its role', () => {
    driveTo('qa');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(envelope().sys).toMatchObject({ role: 'qa', tk: 'X' });
    expect(envelope().ops.gate).toBe('build_executed');
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    const run = runFile();
    expect(run.gate).toBe('verify_pass');
    expect(run.handbacks.map((h) => h.task ? `${h.role}:${h.task}` : h.role))
      .toEqual(['spec', 'plan', 'code:Task 1', 'code:Task 2', 'audit', 'security', 'qa']);
    expect(nextStep(run)).toEqual({ end: true });
  });
});

describe('scope [FEAT-011 AC8]', () => {
  it('extracts the Files block of each task, strips line suffixes and adds the plan file', () => {
    const tasks = extractTasks(TWO_TASKS);
    expect(tasks.map((t) => t.id)).toEqual(['Task 1', 'Task 2']);
    expect(taskScope(tasks[0], PLAN)).toEqual(['src/a.js', 'src/a.test.js', PLAN]);
    expect(taskScope(tasks[1], PLAN)).toEqual(['src/b.js', PLAN]);
  });

  it('halts with ORCH_EMPTY_SCOPE on a task that declares no files', () => {
    expect(() => taskScope(extractTasks('### Task 1: nothing\n\n- [ ] **Step 1**\n')[0], PLAN)).toThrow('ORCH_EMPTY_SCOPE');
  });

  it('halts with ORCH_EMPTY_SCOPE on a plan with zero tasks, writing no gate', () => {
    driveTo('plan');
    plan('# Plan\n\nNo tasks here.\n');
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    const r = orch(approveArgs('plan'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_EMPTY_SCOPE: /);
    expect(runFile().gate).toBe('boundary_routed');
    expect(runFile().halt.code).toBe('ORCH_EMPTY_SCOPE');
  });

  it('[BUG-078] a plan task of 20 files still halts ORCH_SCOPE_OVER_CAP at approve plan', () => {
    driveTo('plan');
    plan(`# Plan\n\n${task(1, Array.from({ length: 20 }, (_, i) => `src/f${i}.js`))}`);
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    const r = orch(approveArgs('plan'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SCOPE_OVER_CAP: Task 1 needs 21 scope entries; the cap is 20');
    expect(runFile().halt.code).toBe('ORCH_SCOPE_OVER_CAP');
  });

  it.each([[19, 'passes'], [20, 'halts']])('a task with %i files plus the plan file %s at the cap of 20', (n, outcome) => {
    const files = Array.from({ length: n }, (_, i) => `src/f${i}.js`);
    const call = () => taskScope({ id: 'Task 1', files }, PLAN);
    if (outcome === 'passes') expect(call()).toHaveLength(20);
    else expect(call).toThrow('ORCH_SCOPE_OVER_CAP: Task 1 needs 21 scope entries; the cap is 20');
  });

  it('halts on a scope path past the 300-character element cap rather than truncating it', () => {
    expect(() => taskScope({ id: 'Task 1', files: ['src/' + 'x'.repeat(300)] }, PLAN)).toThrow(/^ORCH_SCOPE_OVER_CAP: Task 1 has a 304-character path/);
  });

  it('[#128] measures a backslash path as the validator does, so it halts here by name', () => {
    const path = 'src' + String.fromCharCode(92) + 'x'.repeat(296); // 300 characters, 301 escaped
    expect(() => taskScope({ id: 'Task 1', files: [path] }, PLAN)).toThrow('ORCH_SCOPE_OVER_CAP: Task 1 has a 301-character path; the cap is 300');
  });

  it('installs a code envelope holding RW and exactly the task scope', () => {
    driveTo('code');
    expect(orch(['install', 'code']).status).toBe(0);
    expect(envelope().sys).toMatchObject({ role: 'code', tk: 'RW', ph: 'impl' });
    expect(envelope().ops).toMatchObject({ scope: ['src/a.js', 'src/a.test.js', PLAN], gate: 'define_approved' });
  });
});

describe('run file [FEAT-011 AC9]', () => {
  it('start records boundary_routed in step mode by default, and auto with --auto', () => {
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile()).toMatchObject({ v: 1, session_id: 'sess-1', item: 'FEAT-011', mode: 'step', band: 'boundary', gate: 'boundary_routed', halt: null, test_command: 'npm test' });
    orch(['end', '--abandon']);
    orch(['start', 'FEAT-011', '--auto']);
    expect(runFile().mode).toBe('auto');
  });

  it('refuses to start without CLAUDE_CODE_SESSION_ID (ORCH_NO_SESSION_ID)', () => {
    const r = orch(['start', 'FEAT-011'], { sid: '' });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_NO_SESSION_ID: /);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('refuses a second start in the same session (ORCH_RUN_ACTIVE), leaving the run untouched', () => {
    orch(['start', 'FEAT-011']);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_RUN_ACTIVE: run FEAT-011 is live in this session; end it first');
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it('replaces the stale run of another session and reports what it replaced', () => {
    orch(['start', 'FEAT-011'], { sid: 'old-session' });
    const { started } = runFile();
    writeFileSync(join(root, ENVELOPE_FILE), '{"stale":true}\n');
    mkdirSync(join(root, HANDBACK_DIR), { recursive: true });
    writeFileSync(join(root, HANDBACK_DIR, 'spec.txt'), 'stale\n');
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(0);
    expect(r.out).toBe(`replaced the stale run FEAT-011 started ${started}; docs: specs docs/specs, plans docs/plans (default); test command: npm test; test surface tests/** (default); audit rounds: 2${SEC_NONE}`);
    expect(runFile()).toMatchObject({ item: 'FEAT-012', session_id: 'sess-1' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(existsSync(join(root, HANDBACK_DIR))).toBe(false);
  });

  it('writes the run file atomically, leaving no temp file behind', () => {
    orch(['start', 'FEAT-011']);
    expect(readdirSync(join(root, '.claude', 'memory'))).toEqual(['orchestrator-run.json']);
  });

  it('end removes the run file, the envelope and the hand-back files, printing the run it removed', () => {
    driveTo('spec');
    orch(['install', 'spec']);
    mkdirSync(join(root, HANDBACK_DIR), { recursive: true });
    writeFileSync(join(root, HANDBACK_DIR, 'spec.txt'), say('spec', 'boundary_routed'));
    const r = orch(['end', '--abandon']);
    expect(r.status).toBe(0);
    expect(abandonedRecord(r.out).item).toBe('FEAT-011');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(existsSync(join(root, HANDBACK_DIR))).toBe(false);
  });

  it('halts with ORCH_RUN_INVALID on an unreadable run file, which cannot record its own halt', () => {
    runFileText('{not json');
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_RUN_INVALID: ${join(root, RUN_FILE)} is unreadable or not a v1 run file; clear it with: node ${relative(root, SCRIPT).split('\\').join('/')} end`);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe('{not json');
    expect(orch(['end']).status).toBe(0);
  });

  it('halts with ORCH_AGENT_MISSING against an empty agents directory', () => {
    mkdirSync(join(root, '.claude', 'agents'));
    orch(['start', 'FEAT-011']);
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_AGENT_MISSING: no agent definition named spec in .claude/agents/ or ~/.claude/agents/');
    expect(runFile().halt.code).toBe('ORCH_AGENT_MISSING');
  });

  it('finds an agent definition in ~/.claude/agents/ by its name field', () => {
    agents(['spec'], join(home, '.claude', 'agents'));
    expect(findAgent('spec', root, home)).toBe(join(home, '.claude', 'agents', 'spec.md'));
    expect(findAgent('plan', root, home)).toBeNull();
  });

  it('refuses every verb but resume and end once a run has halted (D12, FEAT-055)', () => {
    orch(['start', 'FEAT-011']);
    orch(['install', 'spec']);
    agents();
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: run FEAT-011 halted with ORCH_AGENT_MISSING; recover with resume, or end then start (D12, FEAT-055)');
    expect(orch(['end']).status).toBe(0);
  });

  it('refuses to drive a run from another session', () => {
    driveTo('spec');
    const r = orch(['install', 'spec'], { sid: 'other-session' });
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: run FEAT-011 belongs to another session; end it, or start to replace it');
  });

  it('refuses to install a role that is not next, writing nothing', () => {
    driveTo('spec');
    const r = orch(['install', 'plan']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: install plan: the next step is install spec');
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('install --check prints the envelope it would install and writes nothing', () => {
    driveTo('spec');
    const r = orch(['install', 'spec', '--check']);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.out).sys).toMatchObject({ role: 'spec', tk: 'RW' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(runFile().role).toBeNull();
  });
});

describe('every handoff is a validated envelope [FEAT-011 AC1, AC2]', () => {
  // A known envelope on disk, so "unchanged" is a byte comparison rather than an absence.
  function dispatched(role) {
    driveTo(role);
    orch(['install', role]);
    return envelopeText();
  }
  function expectHalt(r, code, before) {
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    expect(runFile().halt.code).toBe(code);
    expect(envelopeText()).toBe(before);
  }

  it('[AC1] install writes no envelope that fails snap-validate --to', () => {
    driveTo('spec');
    writeFileSync(join(root, RUN_FILE), JSON.stringify({ ...runFile(), gate: 'build_executed' }));
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[AC1] handback records nothing that fails snap-validate', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: 'SNAP_HANDBACK {"v":3}\n' });
    expect(r.status).toBe(1);
    expect(runFile().handbacks).toEqual([]);
    expect(envelopeText()).toBe(before);
  });

  it.each([['no', ''], ['two', `${handbackLine('spec', 'boundary_routed')}\n${handbackLine('spec', 'boundary_routed')}\n`]])(
    '[AC2] ORCH_HANDBACK_MISSING on %s SNAP_HANDBACK lines', (_, input) => {
      const before = dispatched('spec');
      expectHalt(orch(['handback', 'spec'], { input }), 'ORCH_HANDBACK_MISSING', before);
    });

  it('[AC2] ORCH_HANDBACK_INVALID quotes the validator verbatim', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: 'SNAP_HANDBACK {not json}\n' });
    expectHalt(r, 'ORCH_HANDBACK_INVALID', before);
    expect(r.err).toBe('ORCH_HANDBACK_INVALID: SNAP_ERROR: malformed JSON');
  });

  it('[AC2] ORCH_HANDBACK_INVALID on a valid envelope that is not v3', () => {
    const before = dispatched('spec');
    const v1 = 'SNAP_HANDBACK {"v":1,"sys":{"ph":"spec","c":"0000000","s":"FEAT-011"},"ops":{"n":[],"f":[]},"mem":{"d":[],"x":[]}}\n';
    const r = orch(['handback', 'spec'], { input: v1 });
    expectHalt(r, 'ORCH_HANDBACK_INVALID', before);
    expect(r.err).toBe('ORCH_HANDBACK_INVALID: a hand-back must be a v3 or v4 envelope, got v1');
  });

  it('[AC2] ORCH_HANDBACK_ROLE_MISMATCH when the hand-back names another role', () => {
    const before = dispatched('spec');
    expectHalt(orch(['handback', 'spec'], { input: say('plan', 'boundary_routed') }), 'ORCH_HANDBACK_ROLE_MISMATCH', before);
  });

  it('[AC2] ORCH_GATE_UNEARNED when spec claims define_approved, and plan is not dispatched', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: say('spec', 'define_approved') });
    expectHalt(r, 'ORCH_GATE_UNEARNED', before);
    expect(r.err).toBe('ORCH_GATE_UNEARNED: spec may hand back boundary_routed, not define_approved');
    expect(orch(['install', 'plan']).status).toBe(2);
  });

  it('[AC2] ORCH_HANDBACK_CONFLICT on a second report for one position, keeping the first', () => {
    const before = dispatched('spec');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    const first = runFile().handbacks;
    const r = orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expectHalt(r, 'ORCH_HANDBACK_CONFLICT', before);
    expect(r.err).toBe('ORCH_HANDBACK_CONFLICT: spec already handed back for this position; a second report is not routed');
    expect(runFile().handbacks).toEqual(first);
  });

  it('[AC2] SNAP_GATE_MISMATCH halts install as the backstop behind the router', () => {
    const before = dispatched('spec');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    skipLoop('spec');
    orch(approveArgs('spec'));
    writeFileSync(join(root, RUN_FILE), JSON.stringify({ ...runFile(), gate: 'define_approved' }));
    const r = orch(['install', 'plan']);
    expectHalt(r, 'SNAP_GATE_MISMATCH', before);
    expect(r.err).toBe('SNAP_GATE_MISMATCH: SNAP_ERROR: SNAP_GATE_MISMATCH: plan expects boundary_routed, got define_approved');
  });
});

describe('write surface [FEAT-011 AC4]', () => {
  it('declares exactly the four entries the spec enumerates', () => {
    expect(WRITE_SURFACE).toEqual([
      '.claude/memory/orchestrator-run.json',
      '.claude/memory/band-envelope.json',
      '.claude/memory/session-snapshot.json',
      '.conductor/**',
    ]);
  });

  it('[BUG-080][BUG-081][BUG-085] CONTROL_PLANE declares exactly the control-plane entries the specs list', () => {
    expect(orchestrateModule.CONTROL_PLANE).toEqual([
      '.claude/hooks/**', 'project-template/.claude/hooks/**',
      '.opencode/plugin/**', 'project-template/.opencode/plugin/**',
      '.claude/settings.json', '.claude/settings.local.json', '.claude/review-loop.settings.json',
      'project-template/.claude/settings.json', 'project-template/.claude/settings.local.json', 'project-template/.claude/review-loop.settings.json',
      '.claude/memory/bash-scan-allowlist.txt', 'project-template/.claude/memory/bash-scan-allowlist.txt',
      '.claude/agents/**', 'project-template/.claude/agents/**',
      '.claude/commands/**', 'project-template/.claude/commands/**',
      '.claude/skills/**', 'project-template/.claude/skills/**',
      'claude.md', 'claude.local.md', '.claude/claude.md', 'project-template/claude.md',
      'scripts/orchestrate.mjs', 'scripts/snap-contract.mjs', 'scripts/ticket.mjs', 'scripts/doc-locations.mjs', 'scripts/security-scan.mjs', 'scripts/docs-sync.mjs', 'scripts/release.mjs',
      '.claude/scripts/**',
      '.git/**', '.husky/**', '.githooks/**', '.mcp.json', 'opencode.json', 'opencode.jsonc',
      '.claude/flow-status.mjs', 'project-template/.claude/flow-status.mjs', '.claude/release-profile.json',
      '.github/workflows/**', '.github/actions/**',
      'package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc',
      '.pre-commit-config.yaml',
      'lefthook.yml', 'lefthook.yaml', 'lefthook.json', 'lefthook.toml', '.lefthook.yml', '.lefthook.yaml', '.lefthook.json', '.lefthook.toml',
      'lefthook-local.yml', 'lefthook-local.yaml', 'lefthook-local.json', 'lefthook-local.toml',
      '.lefthook-local.yml', '.lefthook-local.yaml', '.lefthook-local.json', '.lefthook-local.toml',
      '.lefthook/**', '.lefthook-local/**', '.overcommit.yml',
      '.simple-git-hooks.json', '.simple-git-hooks.js', '.simple-git-hooks.cjs', '.simple-git-hooks.mjs',
      'simple-git-hooks.json', 'simple-git-hooks.js', 'simple-git-hooks.cjs', 'simple-git-hooks.mjs',
      '.huskyrc', '.huskyrc.json', '.huskyrc.yaml', '.huskyrc.yml', '.huskyrc.js', '.huskyrc.cjs', 'husky.config.js', 'husky.config.cjs',
      '.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.js', '.lintstagedrc.cjs', '.lintstagedrc.mjs',
      'lint-staged.config.js', 'lint-staged.config.cjs', 'lint-staged.config.mjs',
      '.vscode/**', '.idea/**', '.zed/**', '.devcontainer/**', '.devcontainer.json', '.gitpod.yml',
      '.yarnrc', '.yarnrc.yml', 'yarn.lock', '.yarn/**', '.pnp.cjs', '.pnp.loader.mjs',
      'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.pnpmfile.cjs',
      'bunfig.toml', 'bun.lock', 'bun.lockb',
      'deno.json', 'deno.jsonc', 'deno.lock',
      'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'pipfile.lock',
      'poetry.lock', 'poetry.toml', 'uv.lock', 'uv.toml', 'pdm.lock',
      'gemfile', 'gemfile.lock', 'gems.rb', 'gems.locked', '.bundle/**',
      'composer.json', 'composer.lock',
      'cargo.toml', 'cargo.lock', '.cargo/**', 'rust-toolchain', 'rust-toolchain.toml', 'build.rs',
      'go.mod', 'go.work',
      '.mvn/**', 'mvnw', 'mvnw.cmd', 'pom.xml', 'gradle/**', 'gradlew', 'gradlew.bat', 'gradle.properties',
      'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts',
      'nuget.config', 'packages.lock.json', 'global.json', 'directory.build.props', 'directory.build.targets', 'directory.packages.props',
      '.gitlab-ci.yml', '.circleci/**', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.travis.yml', 'jenkinsfile',
      'bitbucket-pipelines.yml', '.buildkite/**', '.drone.yml', '.woodpecker.yml', '.woodpecker.yaml', '.woodpecker/**',
      'appveyor.yml', '.appveyor.yml', '.gitea/workflows/**', '.forgejo/workflows/**', '.cirrus.yml', '.cirrus.star', '.semaphore/**',
    ]);
  });

  it('[BUG-082][BUG-085] CONTROL_PLANE_NAMES declares exactly the file names that reach the control plane at any depth', () => {
    expect(orchestrateModule.CONTROL_PLANE_NAMES).toEqual([
        'claude.md', 'claude.local.md', 'package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc',
        '.yarnrc', '.yarnrc.yml', 'yarn.lock', '.pnp.cjs', '.pnp.loader.mjs',
        'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.pnpmfile.cjs',
        'bunfig.toml', 'bun.lock', 'bun.lockb',
        'deno.json', 'deno.jsonc', 'deno.lock',
        'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'pipfile.lock',
        'poetry.lock', 'poetry.toml', 'uv.lock', 'uv.toml', 'pdm.lock',
        'gemfile', 'gemfile.lock', 'gems.rb', 'gems.locked',
        'composer.json', 'composer.lock',
        'cargo.toml', 'cargo.lock', 'rust-toolchain', 'rust-toolchain.toml', 'build.rs',
        'go.mod', 'go.work',
        'mvnw', 'mvnw.cmd', 'pom.xml', 'gradlew', 'gradlew.bat', 'gradle.properties',
        'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts',
        'nuget.config', 'packages.lock.json', 'global.json', 'directory.build.props', 'directory.build.targets', 'directory.packages.props',
    ]);
  });
});

describe('test command [FEAT-012 AC8, AC9]', () => {
  const start = () => orch(['start', 'FEAT-012']);
  const files = (map) => {
    for (const [rel, text] of Object.entries(map)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
  };
  const unresolved = (reason) => {
    const r = start();
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_TEST_COMMAND_UNRESOLVED: ${reason}`);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  };
  const NO_SCRIPT = 'package.json has no scripts.test; add a test script, the run does not guess a runner';

  it.each([
    ['package-lock.json', 'npm test', '; security: threshold high, dependency scan npm audit --json'],
    ['pnpm-lock.yaml', 'pnpm test', '; security: threshold high, dependency scan pnpm audit --json'],
    ['yarn.lock', 'yarn test', '; security: threshold high, dependency scan not covered for yarn'],
    ['bun.lockb', 'bun run test', '; security: threshold high, dependency scan not covered for bun'],
  ])('[AC8] records the package manager invocation for %s', (lock, expected, suffix) => {
    files({ [lock]: '' });
    const r = start();
    expect(r.status).toBe(0);
    expect(r.out).toBe(`run FEAT-012 started; docs: specs docs/specs, plans docs/plans (default); test command: ${expected}; test surface tests/** (default); audit rounds: 2${suffix}`);
    expect(runFile().test_command).toBe(expected);
  });

  it('[AC8] records npm test with no lockfile, the stated default', () => {
    expect(start().out).toBe('run FEAT-012 started; docs: specs docs/specs, plans docs/plans (default); test command: npm test; test surface tests/** (default); audit rounds: 2' + SEC_NONE);
    expect(runFile().test_command).toBe('npm test');
  });

  // Discriminator: detect-stack offers jest here, and the run must not take it.
  it('[AC8] halts on a package.json without scripts.test, though detect-stack offers a runner', () => {
    files({ 'package.json': '{"dependencies":{"react":"18.0.0"}}' });
    const detected = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/detect-stack.mjs'), root], { encoding: 'utf8' });
    expect(JSON.parse(detected.stdout).test).toBe('jest');
    unresolved(NO_SCRIPT);
  });

  it.each([['a blank', '{"scripts":{"test":"  "}}'], ['a non-string', '{"scripts":{"test":true}}']])(
    '[AC8] reads %s scripts.test as no test script', (_, pkg) => {
      files({ 'package.json': pkg });
      unresolved(NO_SCRIPT);
    });

  it('[AC8] halts on a package.json that does not parse', () => {
    files({ 'package.json': '{not json' });
    unresolved(`${join(root, 'package.json')} does not parse, so its test script cannot be read`);
  });

  it('[AC8] records detect-stack\'s value for a stack with no package.json', () => {
    rmSync(join(root, 'package.json'));
    files({ 'go.mod': 'module example.com/demo\n\ngo 1.22\n' });
    expect(start().status).toBe(0);
    expect(runFile().test_command).toBe('go test ./...');
  });

  it('[AC8] halts when nothing names a test command', () => {
    rmSync(join(root, 'package.json'));
    unresolved(`detect-stack names no test command for ${root}`);
  });

  // A root with no package.json takes detect-stack's value as-is, and a workspace's script
  // reaches it verbatim: the one path by which a chaining command can resolve.
  it('[AC9] halts ORCH_TEST_COMMAND_UNSAFE on a resolved command that chains, recording nothing', () => {
    rmSync(join(root, 'package.json'));
    files({
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/web/package.json': '{"dependencies":{"@angular/core":"17.0.0"},"scripts":{"test":"ng test && echo done"}}',
    });
    const r = start();
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_TEST_COMMAND_UNSAFE: "ng test && echo done" contains "&", which Guard 7 denies; nothing was recorded');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it.each(SHELL_METACHARACTERS)('[D7] checkTestCommand halts on %j', (m) => {
    expect(() => checkTestCommand(`go test ${m} x`)).toThrow(/^ORCH_TEST_COMMAND_UNSAFE: /);
  });

  it('[D7] declares exactly the spec\'s metacharacter set', () => {
    expect(SHELL_METACHARACTERS).toEqual([';', '&', '|', '`', '$(', '<', '>', '\n', '\r']);
  });

  it('a start halt leaves a stale run of another session as it was', () => {
    orch(['start', 'FEAT-011'], { sid: 'old-session' });
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    writeFileSync(join(root, ENVELOPE_FILE), '{"stale":true}\n');
    files({ 'package.json': '{}' });
    const r = start();
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_TEST_COMMAND_UNRESOLVED: ${NO_SCRIPT}`);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(true);
  });

  // D9: the field is additive, so v stays 1 and a 1.36.0 run file still routes. Guard 7 is
  // what refuses a shell to a run that records no command (R3).
  it('[D9] still validates a run file that records no test_command', () => {
    expect(isValidRun({ v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: {}, handbacks: [], tasks: { ids: [], done: 0 } })).toBe(true);
  });
});

describe('ticket intake [FEAT-031 AC1-AC5, AC12]', () => {
  const REPO = 'acme/widgets';
  const SNAP = '.conductor/ticket/FEAT-031.md';
  const TICKET_SCRIPT = join(REPO_ROOT, 'scripts/ticket.mjs');
  const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
  let gh;
  afterEach(() => { gh?.cleanup(); gh = undefined; });

  // orch() with the fake gh first on PATH; every other contract is orch()'s own.
  function orchGh(args, sid = 'sess-1') {
    const env = gh.env({ ...cleanGitEnv(), HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid });
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
    if (r.error) throw new Error(`orchestrate spawn failed: ${r.error.message}`);
    return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  }
  const withIssues = (...list) => fakeGh({ issues: Object.fromEntries(list.map((i) => [`${REPO}#${i.number}`, i])) });
  const snapText = () => readFileSync(join(root, SNAP), 'utf8');

  it('an unbound start records no ticket key, writes no snapshot and runs no gh [AC1]', () => {
    gh = withIssues(issue(REPO, 5));
    expect(orchGh(['start', 'FEAT-031']).status).toBe(0);
    expect('ticket' in runFile()).toBe(false);
    expect(existsSync(join(root, '.conductor'))).toBe(false);
    expect(gh.calls()).toEqual([]);
  });

  it('a bound start fetches once and writes the B2 snapshot and a matching ticket key [AC2]', () => {
    const iss = issue(REPO, 5, { title: 'Add widgets' });
    gh = withIssues(iss);
    const r = orchGh(['start', 'FEAT-031', '--ticket', '5']);
    const hash = sha(iss.body);
    expect(r.out).toBe(`run FEAT-031 started; ticket ${REPO}#5 "Add widgets"; snapshot ${SNAP} sha256 ${hash}; docs: specs docs/specs, plans docs/plans (default); test command: npm test; test surface tests/** (default); audit rounds: 2${SEC_NONE}`);
    expect(gh.calls()).toEqual([['api', 'repos/{owner}/{repo}/issues/5']]);
    const url = `https://github.com/${REPO}/issues/5`;
    expect(runFile().ticket).toEqual({ repo: REPO, number: 5, url, sha256: hash, snapshot: SNAP });
    expect(parseSnapshotHeader(snapText(), 'FEAT-031')).toMatchObject({ repo: REPO, number: 5, url, sha256: hash });
  });

  it.each([
    ['TICKET_FLAG_INVALID', `https://github.com/${REPO}/pull/5`, []],
    ['TICKET_UNREACHABLE', '404', []],
    ['TICKET_NOT_ISSUE', '7', [pull(REPO, 7)]],
    ['TICKET_CLOSED', '8', [issue(REPO, 8, { state: 'closed' })]],
    ['TICKET_BODY_OVER_CAP', '9', [issue(REPO, 9, { body: String.fromCodePoint(0x20ac).repeat(21846) })]],
    ['TICKET_BODY_EMPTY', '10', [issue(REPO, 10, { body: null })]],
  ])('halts %s writing nothing, and leaves a stale run byte-unchanged [AC3]', (code, ref, list) => {
    gh = withIssues(...list);
    orchGh(['start', 'FEAT-011'], 'old-session');
    writeFileSync(join(root, ENVELOPE_FILE), '{"stale":true}\n');
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orchGh(['start', 'FEAT-031', '--ticket', ref]);
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(true);
    expect(existsSync(join(root, SNAP))).toBe(false);
  });

  it('a --ticket with no value halts TICKET_FLAG_INVALID', () => {
    gh = withIssues();
    const r = orchGh(['start', 'FEAT-031', '--ticket']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^TICKET_FLAG_INVALID: /);
  });

  it('only the spec envelope carries p.ticket, identity only [AC4]', () => {
    gh = withIssues(issue(REPO, 5));
    agents();
    plan(TWO_TASKS);
    expect(orchGh(['start', 'FEAT-011', '--ticket', '5']).status).toBe(0);
    const { repo, number, url, sha256 } = runFile().ticket;
    const pOf = (role) => JSON.parse(orch(['install', role, '--check']).out).mem.p;
    expect(pOf('spec')).toEqual({ ticket: { repo, number, url, sha256 } });
    const seen = [];
    const pass = (role, gate, ...after) => { seen.push(pOf(role)); orch(['install', role]); orch(['handback', role], { input: say(role, gate) }); for (const a of after) orch(a); };
    pass('spec', 'boundary_routed', ['review', 'spec', '--close', 'skipped:fixture'], approveArgs('spec'));
    pass('plan', 'boundary_routed', ['review', 'plan', '--close', 'skipped:fixture'], approveArgs('plan'));
    pass('code', 'build_executed');
    pass('code', 'build_executed');
    pass('audit', 'build_executed');
    // FEAT-034: the role after audit is security; its envelope is read with --check, no hand-back needed.
    seen.push(pOf('security'));
    expect(seen.slice(1)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('prints the title on the start line reduced: one line, no ESC, 120 characters at most [AC5]', () => {
    gh = withIssues(issue(REPO, 5, { title: `Fix\nthe \x1b[31mbug ${'x'.repeat(200)}` }));
    const r = orchGh(['start', 'FEAT-031', '--ticket', '5']);
    expect(r.out.split('\n')).toHaveLength(1);
    expect(r.out).not.toContain('\x1b');
    const title = r.out.match(/ticket acme\/widgets#5 "([^"]*)"/)[1];
    expect(title.startsWith('Fix the [31mbug x')).toBe(true);
    expect(title).toHaveLength(120);
  });

  it('keeps the binding across end and an unbound restart, and writeback targets it [AC12]', () => {
    gh = withIssues(issue(REPO, 123));
    orchGh(['start', 'FEAT-031', '--ticket', '123']);
    const bound = snapText();
    orch(['end', '--abandon']);
    expect(orchGh(['start', 'FEAT-031']).status).toBe(0);
    expect(snapText()).toBe(bound);
    const wb = spawnSync(process.execPath, [TICKET_SCRIPT, 'writeback', 'FEAT-031', '--version', '1.38.0', '--pr', '64'], { cwd: root, env: gh.env(cleanGitEnv()), encoding: 'utf8' });
    expect(wb.stdout).toMatch(/^posted to acme\/widgets#123 /);
  });

  it.each([[['--bogus']], [['--auto', '--auto']], [['--ticket', '5', '--ticket', '6']]])('refuses start FEAT-031 %j with exit 2, running no gh', (extra) => {
    gh = withIssues(issue(REPO, 5), issue(REPO, 6));
    const r = orchGh(['start', 'FEAT-031', ...extra]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(START_USAGE);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
    expect(gh.calls()).toEqual([]);
  });

  it('takes --ticket and --auto in either order', () => {
    gh = withIssues(issue(REPO, 5));
    expect(orchGh(['start', 'FEAT-031', '--ticket', '5', '--auto']).status).toBe(0);
    expect(runFile()).toMatchObject({ mode: 'auto', ticket: { number: 5 } });
  });

  it('halts ORCH_RUN_ACTIVE before intake fetches anything', () => {
    gh = withIssues(issue(REPO, 5));
    orchGh(['start', 'FEAT-011']);
    const r = orchGh(['start', 'FEAT-031', '--ticket', '5']);
    expect(r.err).toMatch(/^ORCH_RUN_ACTIVE: /);
    expect(gh.calls()).toEqual([]);
  });

  it('resolves the test command before intake fetches anything', () => {
    gh = withIssues(issue(REPO, 5));
    writeFileSync(join(root, 'package.json'), '{"scripts":{}}');
    const r = orchGh(['start', 'FEAT-031', '--ticket', '5']);
    expect(r.err).toMatch(/^ORCH_TEST_COMMAND_UNRESOLVED: /);
    expect(gh.calls()).toEqual([]);
  });
});

// Drives a fresh run into the await window after `role`'s hand-back, where the loop runs (FEAT-041).
function awaiting(role) {
  driveTo(role);
  orch(['install', role]);
  orch(['handback', role], { input: say(role, 'boundary_routed') });
}
const loop = (role) => runFile().review?.[role];
const USAGE = 'orchestrate: usage: orchestrate.mjs review <spec|plan> --round <doc> | --record | --close skipped:<reason>';
const ROW = '- [AC] acceptance criterion 2 is not addressed (absent)';
const docOf = (role) => (role === 'spec' ? SPEC : PLAN);
function putDoc(role, text) {
  if (role === 'plan') return plan(text);
  mkdirSync(dirname(join(root, SPEC)), { recursive: true });
  writeFileSync(join(root, SPEC), text);
}
const reviewPath = (role, n) => `${REVIEW_DIR}/${role}-${n}.md`;
// Writes a review file the way the orchestrator does and returns the sha256 of its raw bytes.
function writeReview(role, n, verdict, rows = []) {
  mkdirSync(join(root, REVIEW_DIR), { recursive: true });
  writeFileSync(join(root, reviewPath(role, n)), ['Review.', ...rows, 'Notes: none.', `REVIEW ${role} round ${n}: ${verdict}`, ''].join('\n'));
  return sha(reviewPath(role, n));
}
// Drives `role` into the await window with its document on disk, then opens round 1.
function openFirst(role, text = role === 'spec' ? '# Demo spec\n' : TWO_TASKS) {
  awaiting(role);
  putDoc(role, text);
  return orch(['review', role, '--round', docOf(role)]);
}
// One OPEN record for round n, then a revision that writes `text`, then the next --round.
function reviseTo(role, n, text) {
  writeReview(role, n, 'OPEN 1', [ROW]);
  expect(orch(['review', role, '--record']).status).toBe(0);
  putDoc(role, text);
  return orch(['review', role, '--round', docOf(role)]);
}
const runText = () => readFileSync(join(root, RUN_FILE), 'utf8');

describe('review loop over review files [FEAT-058]', () => {
  it('R1 refuses --round outside the await window, writing nothing', () => {
    driveTo('spec');
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the next step is install spec' });
    expect(runText()).toBe(before);
  });

  it('R2 opens round 1 on the document, recording its hash, its path and the reviewer pass', () => {
    expect(openFirst('spec')).toMatchObject({ status: 0, out: `review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('R3 refuses --round while the reviewer pass is unrecorded, writing nothing', () => {
    openFirst('spec');
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: round 1 awaits its review record' });
    expect(runText()).toBe(before);
  });

  it('R4 refuses --record unless a reviewer pass is open', () => {
    awaiting('spec');
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
    putDoc('spec', '# Demo spec\n');
    orch(['review', 'spec', '--round', SPEC]);
    writeReview('spec', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record']).status).toBe(0);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
  });

  it('[E2] R5 --record on CLEAN closes clean, keeps only the outcome and removes .conductor/review', () => {
    openFirst('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 0, out: 'review spec closed clean at round 1' });
    expect(loop('spec')).toEqual({ round: 1, outcome: 'clean', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('[E1] R6 --record on OPEN below the cap prints the document and review paths with their hashes', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    const r1 = writeReview('spec', 1, 'OPEN 2', [ROW, '- [CR] the boundary case is not addressed (absent)']);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({
      status: 0, out: `review spec round 1: OPEN 2; revise ${SPEC} sha256 ${h1} from .conductor/review/spec-1.md sha256 ${r1}`,
    });
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: h1, doc: SPEC, await: 'revision' });
    expect(existsSync(join(root, reviewPath('spec', 1)))).toBe(true);
  });

  it('[E2][E3] R7 a revision that leaves the spec unchanged closes the loop unchanged at the next round, exit 0', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    expect(reviseTo('spec', 1, '# Demo spec\n')).toMatchObject({ status: 0, out: `review spec closed unchanged at round 2: ${SPEC} still hashes ${h1}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: 'unchanged', sha256: h1 });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(runFile().halt).toBeNull();
  });

  it('[E3] R8 a plan revision that only ticks checkboxes is unchanged', () => {
    openFirst('plan');
    const h1 = documentHash('plan', TWO_TASKS);
    const ticked = TWO_TASKS.replaceAll('- [ ] **Step 1', '- [X] **Step 1');
    expect(reviseTo('plan', 1, ticked).out).toBe(`review plan closed unchanged at round 2: ${PLAN} still hashes ${h1}`);
    expect(loop('plan')).toEqual({ round: 2, outcome: 'unchanged', sha256: h1 });
  });

  it('[E3] R9 a changed document opens the next round and records its new hash', () => {
    openFirst('spec');
    expect(reviseTo('spec', 1, '# Demo spec, revised\n')).toMatchObject({ status: 0, out: `review spec round 2 of 3: ${SPEC} sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('[E2] R10 an OPEN record at round 3 closes cap, prints the rows and removes .conductor/review', () => {
    openFirst('spec');
    reviseTo('spec', 1, '# Demo spec, revision 1\n');
    reviseTo('spec', 2, '# Demo spec, revision 2\n');
    writeReview('spec', 3, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 0, out: `review spec closed cap at round 3\n${ROW}` });
    expect(loop('spec')).toEqual({ round: 3, outcome: 'cap', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each([
    ['a missing file', null],
    ['a bad last line', ['Review.', 'REVIEW spec round 1: DONE']],
    ['a verdict that is not the last non-blank line', ['REVIEW spec round 1: CLEAN', 'trailing prose']],
    ['the wrong role', ['REVIEW plan round 1: CLEAN']],
    ['the wrong round', ['REVIEW spec round 2: CLEAN']],
    ['OPEN with fewer rows than k', [ROW, 'REVIEW spec round 1: OPEN 2']],
    ['CLEAN with a row line', [ROW, 'REVIEW spec round 1: CLEAN']],
    ['OPEN 0', ['REVIEW spec round 1: OPEN 0']],
  ])('R11 --record refuses ORCH_REVIEW_UNPARSED on %s, writing nothing', (_name, lines) => {
    openFirst('spec');
    if (lines) {
      mkdirSync(join(root, REVIEW_DIR), { recursive: true });
      writeFileSync(join(root, reviewPath('spec', 1)), lines.join('\n') + '\n');
    }
    const before = runText();
    const r = orch(['review', 'spec', '--record']);
    expect(r.status).toBe(2);
    expect(r.err.startsWith('orchestrate: ORCH_REVIEW_UNPARSED: .conductor/review/spec-1.md ')).toBe(true);
    expect(runText()).toBe(before);
  });

  it('R12 --record refuses ORCH_REVIEW_DOC_MOVED when the document changed during the pass, writing nothing', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    putDoc('spec', '# Demo spec, edited mid-review\n');
    writeReview('spec', 1, 'CLEAN');
    const before = runText();
    expect(orch(['review', 'spec', '--record'])).toMatchObject({
      status: 2, err: `orchestrate: ORCH_REVIEW_DOC_MOVED: ${SPEC} no longer hashes ${h1}; the review describes a document that is gone`,
    });
    expect(runText()).toBe(before);
  });

  it('[E2] R13 --close skipped:<reason> removes .conductor/review at round 0 and at an open round', () => {
    awaiting('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(orch(['review', 'spec', '--close', 'skipped:dispatch'])).toMatchObject({ status: 0, out: 'review spec closed skipped:dispatch at round 0' });
    expect(loop('spec')).toEqual({ round: 0, outcome: 'skipped:dispatch', sha256: null });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(orch(approveArgs('spec')).status).toBe(0);
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    orch(['review', 'plan', '--round', PLAN]);
    writeReview('plan', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'plan', '--close', 'skipped:blocked']).out).toBe('review plan closed skipped:blocked at round 1');
    expect(loop('plan')).toEqual({ round: 1, outcome: 'skipped:blocked', sha256: sha(PLAN) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each(['clean', 'cap', 'unchanged', 'skipped:', 'skipped:Denied', 'skipped:a b', `skipped:${'a'.repeat(41)}`, 'done'])('R14 --close %j refuses with the usage line, writing nothing', (outcome) => {
    awaiting('spec');
    expect(orch(['review', 'spec', '--close', outcome])).toMatchObject({ status: 2, err: USAGE });
    expect(loop('spec')).toBeUndefined();
  });

  it('R15 refuses a malformed call with the usage line', () => {
    awaiting('spec');
    const calls = [['spec'], ['spec', '--open'], ['spec', '--round'], ['spec', '--round', SPEC, 'x'], ['spec', '--record', 'x'], ['spec', '--close'], ['spec', '--close', 'skipped:verb', 'x']];
    for (const args of calls) expect(orch(['review', ...args])).toMatchObject({ status: 2, err: USAGE });
    expect(loop('spec')).toBeUndefined();
  });

  it('R16 a closed loop refuses every form', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    orch(['review', 'spec', '--close', 'skipped:verb']);
    for (const args of [['--round', SPEC], ['--record'], ['--close', 'skipped:verb']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed skipped:verb; a closed loop does not reopen' });
    }
  });

  it('R17 refuses a fourth round with ORCH_REVIEW_CAP, a refusal that sets no halt', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    const seeded = { round: 3, outcome: null, sha256: 'a'.repeat(64), doc: SPEC, await: 'revision' };
    runFileText(JSON.stringify({ ...runFile(), review: { spec: seeded } }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({
      status: 2, err: 'orchestrate: ORCH_REVIEW_CAP: review spec has run 3 rounds; close it with --close skipped:<reason>',
    });
    expect(runFile().halt).toBeNull();
    expect(loop('spec')).toEqual(seeded);
  });

  it.each([
    ['an absolute path', () => join(root, SPEC), USAGE],
    ['a path with ..', () => '../demo-design.md', USAGE],
    ['a missing file', () => 'docs/none.md', 'orchestrate: cannot read docs/none.md'],
  ])('R18 --round refuses %s, writing nothing', (_name, rel, err) => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', rel()])).toMatchObject({ status: 2, err });
    expect(loop('spec')).toBeUndefined();
  });

  it('R19 runs a separate loop for plan in its own window, and refuses spec there', () => {
    openFirst('plan');
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the next step is approve plan' });
    expect(Object.keys(runFile().review)).toEqual(['spec', 'plan']);
    expect(loop('plan')).toMatchObject({ round: 1, outcome: null, await: 'review' });
  });

  it('R20 a loop opened before FEAT-058 refuses --record and closes as an explicit skip', () => {
    awaiting('spec');
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 1, outcome: null } } }));
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
    expect(orch(['review', 'spec', '--close', 'skipped:verb']).status).toBe(0);
    expect(loop('spec')).toEqual({ round: 1, outcome: 'skipped:verb', sha256: null });
    expect(orch(approveArgs('spec')).status).toBe(0);
  });

  it('M1 the main path: OPEN, a revision, CLEAN, then the approval of the revised hash', () => {
    openFirst('spec');
    expect(reviseTo('spec', 1, '# Demo spec, revised\n').out).toBe(`review spec round 2 of 3: ${SPEC} sha256 ${sha(SPEC)}`);
    writeReview('spec', 2, 'CLEAN');
    expect(orch(['review', 'spec', '--record']).out).toBe('review spec closed clean at round 2');
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 0, out: `spec approved: sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: 'clean', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each(['spec', 'plan'])('P1 approve %s refuses ORCH_REVIEW_OPEN when the loop never ran, writing nothing', (kind) => {
    awaiting(kind);
    const args = approveArgs(kind);
    const before = runText();
    expect(orch(args)).toMatchObject({ status: 2, err: `orchestrate: ORCH_REVIEW_OPEN: review ${kind} is not run; close it before the approval` });
    expect(runText()).toBe(before);
  });

  it.each(['spec', 'plan'])('P2 approve %s refuses ORCH_REVIEW_OPEN while the loop is open, writing nothing', (kind) => {
    openFirst(kind);
    const args = approveArgs(kind);
    const before = runText();
    expect(orch(args)).toMatchObject({ status: 2, err: `orchestrate: ORCH_REVIEW_OPEN: review ${kind} is open at round 1; close it before the approval` });
    expect(runText()).toBe(before);
  });

  it.each(['clean', 'unchanged', 'skipped:owner'])('P3 approve spec passes once the loop closed %s', (outcome) => {
    openFirst('spec');
    if (outcome === 'clean') { writeReview('spec', 1, 'CLEAN'); orch(['review', 'spec', '--record']); }
    if (outcome === 'unchanged') reviseTo('spec', 1, '# Demo spec\n');
    if (outcome === 'skipped:owner') orch(['review', 'spec', '--close', outcome]);
    expect(loop('spec').outcome).toBe(outcome);
    expect(orch(approveArgs('spec')).status).toBe(0);
  });

  it('isValidRun accepts a run with and without review, unchanged', () => {
    const run = { v: 1, session_id: 's', item: 'FEAT-041', ...blank };
    expect(isValidRun(run)).toBe(true);
    expect(isValidRun({ ...run, review: { spec: { round: 1, outcome: 'clean', sha256: 'a'.repeat(64) } } })).toBe(true);
    expect(isValidRun({ ...run, review: { spec: { round: 1, outcome: null, sha256: 'a'.repeat(64), doc: SPEC, await: 'review' } } })).toBe(true);
  });

  it('[E2] end prints the review record and removes .conductor/review', () => {
    openFirst('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(abandonedRecord(orch(['end', '--abandon']).out).review).toEqual({ spec: { round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' } });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('a start over a stale run clears .conductor/review', () => {
    orch(['start', 'FEAT-011'], { sid: 'old-session' });
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, reviewPath('spec', 1)), 'stale\n');
    expect(orch(['start', 'FEAT-012']).status).toBe(0);
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('refuses on a halted run, writing nothing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    runFileText(JSON.stringify({ ...runFile(), halt: { code: 'SNAP_ERROR', reason: 'x', at: 'y' } }));
    const r = orch(['review', 'spec', '--round', SPEC]);
    expect(r.status).toBe(2);
    expect(r.err).toContain('halted with SNAP_ERROR');
    expect(loop('spec')).toBeUndefined();
  });

  it('[RF2] starts fresh over a corrupt review field instead of crashing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    const opened = `review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}`;
    runFileText(JSON.stringify({ ...runFile(), review: 'corrupt' }));
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(opened);
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 'two', outcome: null } } }));
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(opened);
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('[FEAT-061, FEAT-055, FEAT-054] names review, resume and envelope in the usage line', () => {
    expect(orch(['nope']).err).toBe('orchestrate: usage: orchestrate.mjs start|install|handback|approve|hash|review|delegate|resume|envelope|end');
  });
});

describe('review binding [BUG-076]', () => {
  const EDITED = '# Demo spec, edited\n';
  const MORE_PLAN = `${TWO_TASKS}\nOne more line.\n`;
  // Closes the spec loop with `outcome` through the verb's own reads; returns the hash it closed over.
  function closeSpec(outcome) {
    openFirst('spec');
    if (outcome === 'clean') { writeReview('spec', 1, 'CLEAN'); orch(['review', 'spec', '--record']); }
    if (outcome === 'unchanged') reviseTo('spec', 1, '# Demo spec\n');
    if (outcome === 'cap') {
      reviseTo('spec', 1, '# Demo spec, v2\n');
      reviseTo('spec', 2, '# Demo spec, v3\n');
      writeReview('spec', 3, 'OPEN 1', [ROW]);
      orch(['review', 'spec', '--record']);
    }
    expect(loop('spec').outcome).toBe(outcome);
    return loop('spec').sha256;
  }
  const mismatch = (kind, outcome, closed) => `orchestrate: ORCH_REVIEW_DOC_MISMATCH: review ${kind} closed ${outcome} over sha256 ${closed}, not ${docOf(kind)} at ${sha(docOf(kind))}; close it with review ${kind} --close skipped:<reason>, then show the approval again`;
  const outOfScope = (rel, role, folder) => `orchestrate: ORCH_REVIEW_OUT_OF_SCOPE: ${rel} is not under the ${role} docs folder ${folder}`;
  const seedScopes = (edit) => { const run = runFile(); runFileText(JSON.stringify({ ...run, docs: { ...run.docs, scopes: edit(run.docs.scopes) } })); };
  const ROUNDS = { clean: 1, unchanged: 2, cap: 3 };

  it.each(['clean', 'cap', 'unchanged'])('B1 approve spec refuses ORCH_REVIEW_DOC_MISMATCH after a %s close over another hash, writing nothing', (outcome) => {
    const closed = closeSpec(outcome);
    putDoc('spec', EDITED);
    const before = runText();
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 2, err: mismatch('spec', outcome, closed) });
    expect(runText()).toBe(before);
  });

  it('B2 approve plan refuses ORCH_REVIEW_DOC_MISMATCH after a clean close over another hash, writing nothing', () => {
    openFirst('plan');
    writeReview('plan', 1, 'CLEAN');
    orch(['review', 'plan', '--record']);
    const closed = loop('plan').sha256;
    putDoc('plan', MORE_PLAN);
    const before = runText();
    expect(orch(['approve', 'plan', PLAN, sha(PLAN)])).toMatchObject({ status: 2, err: mismatch('plan', 'clean', closed) });
    expect(runText()).toBe(before);
    expect(runFile().gate).not.toBe('define_approved');
  });

  it.each(['clean', 'cap', 'unchanged'])('B3 approve spec passes after a %s close when the document still hashes the loop sha256', (outcome) => {
    const closed = closeSpec(outcome);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)]).status).toBe(0);
    expect(runFile().approvals.spec.sha256).toBe(closed);
  });

  it('B4 approve plan passes after a clean close when only a task box was ticked', () => {
    openFirst('plan');
    writeReview('plan', 1, 'CLEAN');
    orch(['review', 'plan', '--record']);
    const closed = loop('plan').sha256;
    putDoc('plan', TWO_TASKS.replace('- [ ] **Step 1', '- [X] **Step 1'));
    expect(sha(PLAN)).not.toBe(closed);
    expect(orch(['approve', 'plan', PLAN, closed]).status).toBe(0);
  });

  it('B5 a clean loop with no recorded hash refuses as over sha256 none, writing nothing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 1, outcome: 'clean', sha256: null } } }));
    const before = runText();
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 2, err: mismatch('spec', 'clean', 'none') });
    expect(runText()).toBe(before);
  });

  it.each([['before any round', () => { awaiting('spec'); }], ['after round 1', () => { openFirst('spec'); }]])('B6 a skip %s never binds the approval', (_name, open) => {
    open();
    expect(orch(['review', 'spec', '--close', 'skipped:owner']).status).toBe(0);
    putDoc('spec', EDITED);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)]).status).toBe(0);
  });

  it.each([['spec', 'docs/notes.md'], ['spec', 'docs/specs-old/demo-design.md'], ['plan', SPEC]])('B7 %s --round refuses %s outside its docs folder, writing no loop', (role, rel) => {
    awaiting(role);
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), '# Elsewhere\n');
    const before = runText();
    expect(orch(['review', role, '--round', rel])).toMatchObject({ status: 2, err: outOfScope(rel, role, `${dirname(docOf(role))}/`) });
    expect(runText()).toBe(before);
    expect(loop(role)).toBeUndefined();
  });

  it.each([['an empty spec scope', (s) => ({ ...s, spec: [] })], ['no spec scope', ({ spec, ...rest }) => rest]])('B8 --round refuses any path with %s', (_name, edit) => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes(edit);
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'none') });
    expect(runText()).toBe(before);
  });

  it('B9 a grouped scope refuses a document of the docs folder outside the group', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes((s) => ({ ...s, spec: ['docs/specs/pillar-3/**'] }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'docs/specs/pillar-3/') });
    expect(loop('spec')).toBeUndefined();
  });

  it('B13 a scope without its trailing slash refuses a look-alike sibling folder', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes((s) => ({ ...s, spec: ['docs/spec'] }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'docs/spec') });
    expect(loop('spec')).toBeUndefined();
  });

  it.each(['clean', 'cap', 'unchanged'])('B10 re-closes a %s loop as skipped:doc-changed with its round and hash, then approves the edited document', (outcome) => {
    const closed = closeSpec(outcome);
    putDoc('spec', EDITED);
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, reviewPath('spec', 9)), 'stray\n');
    expect(orch(['review', 'spec', '--close', 'skipped:doc-changed'])).toMatchObject({ status: 0, out: `review spec closed skipped:doc-changed at round ${ROUNDS[outcome]}` });
    expect(loop('spec')).toEqual({ round: ROUNDS[outcome], outcome: 'skipped:doc-changed', sha256: closed });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 0, out: `spec approved: sha256 ${sha(SPEC)}` });
  });

  it('B11 a re-closed loop refuses every form', () => {
    closeSpec('clean');
    expect(orch(['review', 'spec', '--close', 'skipped:doc-changed']).status).toBe(0);
    for (const args of [['--round', SPEC], ['--record'], ['--close', 'skipped:verb']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed skipped:doc-changed; a closed loop does not reopen' });
    }
  });

  it('B12 a reviewed loop still refuses --round and --record', () => {
    closeSpec('clean');
    for (const args of [['--round', SPEC], ['--record']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed clean; a closed loop does not reopen' });
    }
    expect(loop('spec').outcome).toBe('clean');
  });
});

describe('doc locations [FEAT-047]', () => {
  const put = (rel, text = '# x\n') => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const scopeOf = (role) => {
    const r = orch(['install', role, '--check']);
    expect(r.status).toBe(0);
    return JSON.parse(r.out).ops.scope;
  };
  // Spec through approval without plan(), so no other candidate pair exists at start.
  const approveSpec = (rel) => {
    put(rel, '# Demo spec\n');
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: `Done.\n${handbackLine('spec', 'boundary_routed', { f: [`${rel}:C`] })}\n` }).status).toBe(0);
    expect(skipLoop('spec').status).toBe(0);
    expect(orch(['approve', 'spec', rel, sha(rel)]).status).toBe(0);
  };
  const recorded = (specs, plans) => put('CLAUDE.md', `# P\n\n${specs ? `- Specs: ${specs}\n` : ''}${plans ? `- Plans: ${plans}\n` : ''}`);
  const halts = (code) => {
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    return r;
  };

  it('[AC4] names no literal spec or plan folder', () => {
    expect(ROLE_ARTIFACTS.spec.scope).toBeNull();
    expect(ROLE_ARTIFACTS.plan.scope).toBeNull();
    expect(readFileSync(SCRIPT, 'utf8')).not.toContain('docs/superpowers');
  });

  it('pins the discovered pair at start and derives both envelope scopes from it', () => {
    agents();
    put('.claude/specs/a.md');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs).toEqual({
      specs: '.claude/specs', plans: '.claude/plans', group: null, source: 'discovered',
      scopes: { spec: ['.claude/specs/**'], plan: ['.claude/plans/**'] },
    });
    expect(scopeOf('spec')).toEqual(['.claude/specs/**']);
    approveSpec('.claude/specs/demo-design.md');
    expect(scopeOf('plan')).toEqual(['.claude/plans/**']);
  });

  it('[AC7] groups both scopes under the backlog group', () => {
    agents();
    put('.claude/specs/a.md');
    put('.claude/plans/b.md');
    put('BACKLOG.md', '# Backlog\n\n## Pillar 3: X\n\n### [ ] `[FEAT-011]` y\n');
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().docs).toEqual({
      specs: '.claude/specs', plans: '.claude/plans', group: 'pillar-3', source: 'discovered',
      scopes: { spec: ['.claude/specs/pillar-3/**'], plan: ['.claude/plans/pillar-3/**'] },
    });
    expect(r.out.endsWith('docs: specs .claude/specs, plans .claude/plans (discovered); group pillar-3; test command: npm test; test surface tests/** (default); audit rounds: 2' + SEC_NONE)).toBe(true);
    expect(scopeOf('spec')).toEqual(['.claude/specs/pillar-3/**']);
    approveSpec('.claude/specs/pillar-3/demo-design.md');
    expect(scopeOf('plan')).toEqual(['.claude/plans/pillar-3/**']);
  });

  it('[AC10] never writes CLAUDE.md and keeps the write surface', () => {
    const calls = /(writeFileSync|writeAtomic|appendFileSync|renameSync|rmSync)\(/;
    for (const line of readFileSync(SCRIPT, 'utf8').split(/\r?\n/)) {
      expect(line).not.toMatch(/(writeFileSync|writeAtomic|appendFileSync|renameSync|rmSync)\([^)]*CLAUDE\.md/);
      if (line.includes('CLAUDE.md')) expect(line).not.toMatch(calls);
    }
    expect(WRITE_SURFACE).toEqual(['.claude/memory/orchestrator-run.json', '.claude/memory/band-envelope.json', '.claude/memory/session-snapshot.json', '.conductor/**']);
  });

  it('[AC6] keeps the pair pinned at start when CLAUDE.md changes mid-run', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const before = runFile().docs;
    recorded('other/specs', 'other/plans');
    expect(scopeOf('spec')).toEqual(['docs/specs/**']);
    expect(runFile().docs).toEqual(before);
  });

  it('[AC6] a recorded pair wins over a busier discovered one at start', () => {
    recorded('rec/specs', 'rec/plans');
    put('docs/superpowers/specs/a.md');
    put('docs/superpowers/specs/b.md');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs).toMatchObject({ specs: 'rec/specs', plans: 'rec/plans', source: 'claude-md' });
  });

  it.each([
    ['half-recorded', ['rec/specs', null]],
    ['an invalid value', ['../x', 'rec/plans']],
    ['an overlapping pair', ['docs/a', 'docs/a/b']],
  ])('[AC9] halts start on %s and records no run', (_, [specs, plans]) => {
    recorded(specs, plans);
    halts('ORCH_DOC_LOCATION_INVALID');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC9] halts start on a recorded enforcement folder and records no run (review #120)', () => {
    recorded('.claude/hooks', 'rec/plans');
    const r = halts('ORCH_DOC_LOCATION_INVALID');
    expect(r.err).toContain('`- Specs: .claude/hooks`');
    expect(r.err).toContain('reserved `.claude/hooks`');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it.each([
    ['root dot-directory', '.husky', 'rec/plans', '`- Specs: .husky`', '`.husky`'],
    ['tools folder', 'rec/specs', 'tools', '`- Plans: tools`', 'reserved `tools`'],
  ])('[BUG-072] halts start on a recorded %s and records no run', (_, specs, plans, line, folder) => {
    recorded(specs, plans);
    const r = halts('ORCH_DOC_LOCATION_INVALID');
    expect(r.err).toContain(line);
    expect(r.err).toContain(folder);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC9] leaves a stale run in place when start halts on the doc location', () => {
    expect(orch(['start', 'FEAT-011'], { sid: 'old-session' }).status).toBe(0);
    recorded('rec/specs', null);
    halts('ORCH_DOC_LOCATION_INVALID');
    expect(runFile().item).toBe('FEAT-011');
  });

  it('[AC9] docScopes halts over the element cap, and every known pair fits the longest group', () => {
    let thrown;
    try { docScopes({ specs: 'a'.repeat(300), plans: 'p', group: null }); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(Halt);
    expect(thrown.code).toBe('ORCH_SCOPE_OVER_CAP');
    for (const pair of [...CANDIDATE_PAIRS, DEFAULT_PAIR]) {
      expect(() => docScopes({ ...pair, group: 'x'.repeat(47) })).not.toThrow();
    }
  });

  // snap-build truncates an over-long element to the cap (snap-build.mjs normArray), so the
  // validator never sees it; this pins only that the router itself does not re-check.
  it('[AC9] install does not re-check the cap', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const run = runFile();
    runFileText(JSON.stringify({ ...run, docs: { ...run.docs, scopes: { ...run.docs.scopes, spec: ['x'.repeat(301)] } } }));
    const r = orch(['install', 'spec', '--check']);
    expect(r.err).not.toContain('ORCH_SCOPE_OVER_CAP');
  });

  it('halts install on a run started before FEAT-047, and end still clears it', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const { docs, ...old } = runFile();
    expect(docs).toBeDefined();
    runFileText(JSON.stringify(old));
    expect(isValidRun(old)).toBe(true);
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_DOC_LOCATION_UNRESOLVED: .*\bend\b.*\bstart\b/);
    expect(orch(['end']).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });
});

describe('audit verdict [FEAT-060]', () => {
  const minor = ['- [minor] src/a.js:3 — a nit', '- [minor] src/b.js:4 — another nit'];
  const severe = ['- [blocker] src/a.js:10 — breaks AC1', '- [major] src/b.js:2 — misses an edge'];
  const noCode = (code) => (text) => { try { parseVerdict(text); } catch (e) { return e.code === code; } return false; };

  it.each([
    ['APPROVE with no findings', auditReport('VERDICT: APPROVE'), 'APPROVE', 0, []],
    ['APPROVE with only minor findings', auditReport('VERDICT: APPROVE', minor), 'APPROVE', 0, []],
    ['RETURN with a blocker and a major', auditReport('VERDICT: RETURN', severe), 'RETURN', 2, ['src/a.js', 'src/b.js']],
    ['ESCALATE with no findings', auditReport('VERDICT: ESCALATE'), 'ESCALATE', 0, []],
    ['ESCALATE with a major finding', auditReport('VERDICT: ESCALATE', ['- [major] src/a.js:1 — needs a new dependency']), 'ESCALATE', 1, ['src/a.js']],
    ['a CRLF report', auditReport('VERDICT: APPROVE').replace(/\n/g, '\r\n'), 'APPROVE', 0, []],
    ['blank lines between the verdict and SNAP_HANDBACK', ['Done.', 'VERDICT: APPROVE', '', '', handbackLine('audit', 'build_executed'), ''].join('\n'), 'APPROVE', 0, []],
    ['prose that names the verdict mid-line', auditReport('VERDICT: APPROVE', ['The verdict depends on the plan.']), 'APPROVE', 0, []],
  ])('parseVerdict accepts %s', (_name, text, verdict, blockers, paths) => {
    expect(parseVerdict(text)).toEqual({ verdict, blockers, paths });
  });

  const between = ['Done.', 'VERDICT: RETURN', '- [blocker] src/a.js:10 — x', handbackLine('audit', 'build_executed'), ''].join('\n');
  const after = ['Done.', handbackLine('audit', 'build_executed'), 'VERDICT: APPROVE', ''].join('\n');
  it.each([
    ['no verdict line', auditReport(null), 'ORCH_VERDICT_MISSING'],
    ['only prose naming the verdict mid-line', auditReport(null, ['The verdict depends on the plan.']), 'ORCH_VERDICT_MISSING'],
    ['two VERDICT lines', auditReport('VERDICT: APPROVE', ['VERDICT: APPROVE']), 'ORCH_VERDICT_INVALID', 'found 2'],
    ['Verdict: approve', auditReport('Verdict: approve'), 'ORCH_VERDICT_INVALID'],
    ['VERDICT:APPROVE with a trailing space', auditReport('VERDICT:APPROVE '), 'ORCH_VERDICT_INVALID'],
    ['VERDICT: APPROVED', auditReport('VERDICT: APPROVED'), 'ORCH_VERDICT_INVALID'],
    ['the template copied', auditReport('VERDICT: APPROVE | RETURN | ESCALATE'), 'ORCH_VERDICT_INVALID'],
    ['a finding line between the verdict and SNAP_HANDBACK', between, 'ORCH_VERDICT_INVALID', 'immediately precede'],
    ['the verdict after SNAP_HANDBACK', after, 'ORCH_VERDICT_INVALID', 'immediately precede'],
    ['APPROVE with a blocker', auditReport('VERDICT: APPROVE', ['- [blocker] src/a.js:1 — x']), 'ORCH_VERDICT_INCONSISTENT'],
    ['APPROVE with a major', auditReport('VERDICT: APPROVE', ['- [major] src/a.js:1 — x']), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN with only minor findings', auditReport('VERDICT: RETURN', minor), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN with no findings', auditReport('VERDICT: RETURN'), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN whose only blocker carries no file:line', auditReport('VERDICT: RETURN', ['- [blocker] the whole design — x']), 'ORCH_VERDICT_INCONSISTENT'],
  ])('parseVerdict halts %s with %s', (_name, text, code, fragment) => {
    expect(noCode(code)(text)).toBe(true);
    if (fragment) expect(() => parseVerdict(text)).toThrow(fragment);
  });

  it('parseVerdict quotes a malformed line capped at 120 characters', () => {
    const line = `VERDICT: ${'X'.repeat(300)}`;
    let halt;
    try { parseVerdict(auditReport(line)); } catch (e) { halt = e; }
    expect(halt).toBeInstanceOf(Halt);
    expect(halt.reason).toContain(JSON.stringify(line.slice(0, 120)));
    expect(halt.reason).not.toContain(line.slice(0, 121));
  });

  it('[FEAT-059] parseVerdict names the role in ORCH_VERDICT_MISSING and keeps the audit text by default', () => {
    expect(() => parseVerdict(auditReport(null))).toThrow('ORCH_VERDICT_MISSING: the audit report has no VERDICT: APPROVE | RETURN | ESCALATE line');
    expect(() => parseVerdict(auditReport(null), 'security')).toThrow('ORCH_VERDICT_MISSING: the security report has no VERDICT: APPROVE | RETURN | ESCALATE line');
  });

  it('APPROVE with minor findings records the verdict and lets qa forward verify_pass', () => {
    driveTo('audit', { seat: true });
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: APPROVE', ['- [minor] src/a.js:3 — nit']) }).status).toBe(0);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'APPROVE' });
    expect(securityPass().status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
  });

  it.each([
    ['VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1'], 'ORCH_AUDIT_RETURN', ['--audit-rounds', '0']],
    ['VERDICT: ESCALATE', [], 'ORCH_AUDIT_ESCALATE', []],
  ])('a valid %s halts %s after recording the audit entry, and install qa is refused', (line, findings, code, start) => {
    driveTo('audit', { start });
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input: auditReport(line, findings) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(new RegExp(`^${code}: `));
    expect(r.err).toContain('.conductor/handback/audit-1.txt');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: line.slice('VERDICT: '.length) });
    expect(runFile().halt.code).toBe(code);
    expect(orch(['install', 'qa']).status).toBe(2);
  });

  it.each([
    ['ORCH_VERDICT_MISSING', auditReport(null)],
    ['ORCH_VERDICT_INVALID', auditReport('VERDICT: approved')],
    ['ORCH_VERDICT_INVALID', auditReport('VERDICT: APPROVE', ['VERDICT: APPROVE'])],
    ['ORCH_VERDICT_INVALID', ['Done.', 'VERDICT: RETURN', '- [blocker] src/a.js:10 — x', handbackLine('audit', 'build_executed'), ''].join('\n')],
    ['ORCH_VERDICT_INCONSISTENT', auditReport('VERDICT: APPROVE', ['- [major] src/a.js:1 — x'])],
  ])('handback audit halts %s through the CLI, recording no audit entry', (code, input) => {
    driveTo('audit');
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input });
    expect(r.status).toBe(1);
    expect(r.err.startsWith(code)).toBe(true);
    expect(runFile().halt.code).toBe(code);
    expect(runFile().handbacks.some((h) => h.role === 'audit')).toBe(false);
  });

  it('the existing hand-back checks run first: a wrong gate with no verdict halts ORCH_GATE_UNEARNED', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input: `Done.\n${handbackLine('audit', 'verify_pass')}\n` });
    expect(r.status).toBe(1);
    expect(r.err).toContain('ORCH_GATE_UNEARNED');
  });

  const withAudit = (verdict) => ({ ...blank, gate: 'build_executed', handbacks: [{ role: 'audit', ...(verdict ? { verdict } : {}) }] });
  it.each(['RETURN', 'ESCALATE', undefined])('recordHandback refuses qa verify_pass after an audit verdict of %s', (v) => {
    expect(() => recordHandback(withAudit(v), 'qa', 'verify_pass')).toThrow('ORCH_GATE_WITHHELD');
  });

  it('recordHandback forwards qa verify_pass after APPROVE', () => {
    expect(recordHandback(withAudit('APPROVE'), 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('recordHandback writes a verdict on the entry only when given one', () => {
    const run = { ...blank, gate: 'build_executed' };
    expect(recordHandback(run, 'audit', 'build_executed', 'RETURN').handbacks.at(-1).verdict).toBe('RETURN');
    expect(recordHandback(run, 'audit', 'build_executed').handbacks.at(-1)).not.toHaveProperty('verdict');
  });

  it('isValidRun accepts audit entries with and without a verdict', () => {
    driveTo('qa');
    const run = runFile();
    expect(isValidRun(run)).toBe(true);
    delete run.handbacks.find((h) => h.role === 'audit').verdict;
    expect(isValidRun(run)).toBe(true);
  });
});

describe('document hash [FEAT-056]', () => {
  const UNTICKED = '# P\n\n### Task 1: a\n\n**Files:**\n- Modify: `src/a.js`\n\n- [ ] [S-1] step one\n  - [ ] [S-1-A] nested\n1. [ ] ordered\n* [ ] star\n+ [ ] plus\n';
  const tick = (text, box) => text.replaceAll('[ ]', box);
  const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const edited = () => TWO_TASKS.replace('thing 1', 'thing one');
  const tickPlan = (box) => plan(TWO_TASKS.replaceAll('- [ ] **Step 1', `- ${box} **Step 1`));
  const runText = () => readFileSync(join(root, RUN_FILE), 'utf8');
  const raw = (text) => createHash('sha256').update(text).digest('hex');
  const HASH_USAGE = 'orchestrate: usage: orchestrate.mjs hash <spec|plan> <path relative to the run root>';
  const APPROVE_USAGE = 'orchestrate: usage: orchestrate.mjs approve <spec|plan> <path relative to the run root> <sha256>';

  it('D1 hashes a spec over its raw bytes', () => {
    const bytes = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]);
    expect(documentHash('spec', bytes)).toBe(raw(bytes));
  });

  it.each(['[>]', '[X]', '[x]', '[!]'])('D2 a plan box ticked to %s keeps the plan hash', (box) => {
    expect(documentHash('plan', tick(UNTICKED, box))).toBe(documentHash('plan', UNTICKED));
  });

  it('D3 an unticked plan hashes to its raw sha256, and ticks on CRLF lines are normalized', () => {
    expect(documentHash('plan', UNTICKED)).toBe(raw(UNTICKED));
    const crlf = UNTICKED.replaceAll('\n', '\r\n');
    expect(documentHash('plan', tick(UNTICKED, '[X]').replaceAll('\n', '\r\n'))).toBe(documentHash('plan', crlf));
    expect(documentHash('plan', crlf)).not.toBe(documentHash('plan', UNTICKED));
  });

  it.each([
    ['one character of a task line changes', UNTICKED, UNTICKED.replace('step one', 'step One')],
    ['a box in prose is ticked', 'See [ ] here.\n', 'See [x] here.\n'],
    ['a box in a table cell is ticked', '| a | [ ] |\n', '| a | [x] |\n'],
    ['a box after list-item text is ticked', '- item [ ] done\n', '- item [x] done\n'],
  ])('D4 the plan hash changes when %s', (_name, before, after) => {
    expect(documentHash('plan', after)).not.toBe(documentHash('plan', before));
  });

  it('H1 hash spec prints the sha256sum of the raw bytes with no run file, and writes nothing', () => {
    put(SPEC, '# Spec\r\né\n');
    expect(orch(['hash', 'spec', SPEC])).toEqual({ status: 0, out: `${sha(SPEC)}  ${SPEC}`, err: '' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('H2 hash plan prints the normalized hash in a live run and leaves the run file byte-identical', () => {
    awaiting('plan');
    tickPlan('[X]');
    const before = runText();
    const r = orch(['hash', 'plan', PLAN]);
    expect(r.status).toBe(0);
    expect(r.out).toBe(`${documentHash('plan', TWO_TASKS)}  ${PLAN}`);
    expect(runText()).toBe(before);
  });

  it.each([
    ['no path', () => ['hash', 'spec'], HASH_USAGE],
    ['an absolute path', () => ['hash', 'spec', join(root, SPEC)], HASH_USAGE],
    ['a path with ..', () => ['hash', 'spec', '../x.md'], HASH_USAGE],
    ['an unknown kind', () => ['hash', 'ticket', SPEC], HASH_USAGE],
    ['a missing file', () => ['hash', 'spec', 'docs/none.md'], 'orchestrate: cannot read docs/none.md'],
  ])('H3 hash refuses %s with exit 2', (_name, args, err) => {
    put(SPEC, '# Spec\n');
    expect(orch(args())).toMatchObject({ status: 2, err });
  });

  it.each(['spec', 'plan'])('A1 approve %s against a stale hash refuses ORCH_DOC_HASH_STALE and writes nothing', (kind) => {
    awaiting(kind);
    skipLoop(kind);
    const [, , rel, shown] = approveArgs(kind);
    if (kind === 'spec') put(SPEC, '# Demo spec, revised\n'); else plan(edited());
    const before = runText();
    const r = orch(['approve', kind, rel, shown]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(`orchestrate: ORCH_DOC_HASH_STALE: ${kind} ${rel} hashes ${sha(rel)}, not the ${shown} that was shown; show the document again`);
    expect(runText()).toBe(before);
  });

  it.each([
    ['no path and no hash', () => ['approve', 'spec']],
    ['no hash', () => ['approve', 'spec', SPEC]],
    ['a hash that is not 64 hex characters', () => ['approve', 'spec', SPEC, 'abc123']],
    ['an absolute path', () => ['approve', 'spec', join(root, SPEC), sha(SPEC)]],
    ['a path with ..', () => ['approve', 'spec', '../demo-design.md', sha(SPEC)]],
  ])('A2 approve refuses %s with the usage line and writes nothing', (_name, args) => {
    awaiting('spec');
    put(SPEC, '# Demo spec\n');
    const before = runText();
    expect(orch(args())).toMatchObject({ status: 2, err: APPROVE_USAGE });
    expect(runText()).toBe(before);
  });

  it('A3 both approvals record exactly at, by, path, commit and a lower-case sha256, from an upper-case argument [FEAT-055]', () => {
    awaiting('spec');
    skipLoop('spec');
    const specSha = approveArgs('spec')[3];
    expect(orch(['approve', 'spec', SPEC, specSha.toUpperCase()])).toMatchObject({ status: 0, out: `spec approved: sha256 ${specSha}` });
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).out).toBe(`plan approved: define_approved, 2 task(s); sha256 ${sha(PLAN)}`);
    for (const [a, rel] of [[runFile().approvals.spec, SPEC], [runFile().approvals.plan, PLAN]]) {
      expect(Object.keys(a).sort()).toEqual(['at', 'by', 'commit', 'path', 'sha256']);
      expect(a).toMatchObject({ path: rel, sha256: sha(rel), by: expect.any(String) });
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('A4 a plan whose boxes were ticked between hash and approve still approves', () => {
    awaiting('plan');
    skipLoop('plan');
    const shown = sha(PLAN);
    tickPlan('[X]');
    expect(orch(['approve', 'plan', PLAN, shown]).status).toBe(0);
    expect(runFile().approvals.plan.sha256).toBe(shown);
  });

  it('B1 ticking boxes after approval keeps every later install passing', () => {
    driveTo('code', { seat: true });
    for (const box of ['[>]', '[X]']) {
      expect(orch(['install', 'code']).status).toBe(0);
      tickPlan(box);
      expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    }
    tickPlan('[x]');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: say('audit', 'build_executed') }).status).toBe(0);
    expect(securityPass().status).toBe(0);
    tickPlan('[!]');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(runFile().halt).toBeNull();
  });

  it.each(['code', 'audit', 'security', 'qa'])('B2 a plan line edited after approval halts install %s with ORCH_APPROVED_DOC_CHANGED', (role) => {
    driveTo(role);
    const recorded = runFile().approvals.plan.sha256;
    plan(edited());
    const r = orch(['install', role]);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: plan ${PLAN} was approved at sha256 ${recorded} and now hashes ${sha(PLAN)}`);
    expect(runFile().halt.code).toBe('ORCH_APPROVED_DOC_CHANGED');
  });

  it('B3 a spec edited after approval halts the next install after define_approved', () => {
    driveTo('code');
    const recorded = runFile().approvals.spec.sha256;
    put(SPEC, '# Demo spec, edited after approval\n');
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: spec ${SPEC} was approved at sha256 ${recorded} and now hashes ${sha(SPEC)}`);
    expect(runFile().halt.code).toBe('ORCH_APPROVED_DOC_CHANGED');
  });

  it('B4 install --check halts the same way and leaves the envelope as it was', () => {
    driveTo('code');
    const before = envelopeText();
    plan(edited());
    const r = orch(['install', 'code', '--check']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_APPROVED_DOC_CHANGED: plan /);
    expect(envelopeText()).toBe(before);
  });

  it('B5 an approved plan that can no longer be read halts with ORCH_APPROVED_DOC_CHANGED', () => {
    driveTo('code');
    const recorded = runFile().approvals.plan.sha256;
    rmSync(join(root, PLAN));
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: plan ${PLAN} was approved at sha256 ${recorded} and can no longer be read`);
  });

  it('B6 approvals without a hash halt the first install after define_approved with ORCH_APPROVAL_UNHASHED', () => {
    driveTo('code');
    const run = runFile();
    const old = { at: run.approvals.spec.at, by: run.approvals.spec.by };
    runFileText(JSON.stringify({ ...run, approvals: { spec: old, plan: old } }));
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_APPROVAL_UNHASHED: run FEAT-011 records an approval without a document hash (started before FEAT-056); run end, then start');
    expect(runFile().halt.code).toBe('ORCH_APPROVAL_UNHASHED');
  });
});

describe('approve spec binds the spec hand-back [BUG-077]', () => {
  const OTHER = 'docs/specs/other-design.md';
  const put = (rel, text = '# Demo spec\n') => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const handBack = (f) => {
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: `Done.\n${handbackLine('spec', 'boundary_routed', { f })}\n` }).status).toBe(0);
    expect(skipLoop('spec').status).toBe(0);
  };
  const handedBack = (f) => { driveTo('spec'); handBack(f); };
  const notNamed = (rel, named, folder = 'docs/specs/') =>
    `orchestrate: ORCH_SPEC_NOT_HANDED_BACK: approve spec: ${rel} is not a document the spec hand-back names under ${folder} (${named}); show the approval for a named document`;
  const refuses = (rel, named, folder) => {
    const before = runText();
    const r = orch(['approve', 'spec', rel, sha(rel)]);
    expect({ status: r.status, err: r.err }).toEqual({ status: 2, err: notNamed(rel, named, folder) });
    expect(runText()).toBe(before);
  };

  it('B1 [AC1] the one named document approves as before', () => {
    handedBack([`${SPEC}:C`]);
    put(SPEC);
    const r = orch(approveArgs('spec'));
    expect(r.status).toBe(0);
    expect(r.out).toContain(`spec approved: sha256 ${sha(SPEC)}`);
    expect(runFile().approvals.spec).toMatchObject({ path: SPEC, sha256: sha(SPEC) });
  });

  it('B2 [AC2] a readable document the hand-back does not name refuses and writes nothing', () => {
    handedBack([`${SPEC}:C`]);
    put(SPEC);
    put(OTHER, '# Other\n');
    refuses(OTHER, SPEC);
  });

  // BUG-075: the hand-back itself halts on a path outside the folder, so only an edited run file still reaches approve with one.
  const storedSpecFiles = (f) => {
    const run = runFile();
    const entry = run.handbacks.findLast((h) => h.role === 'spec');
    const env = JSON.parse(entry.snap);
    entry.snap = JSON.stringify({ ...env, ops: { ...env.ops, f } });
    runFileText(JSON.stringify(run, null, 2) + '\n');
  };

  it('B3 [AC3] a named document outside the spec folder refuses', () => {
    handedBack([`${SPEC}:C`]);
    storedSpecFiles([`${SPEC}:C`, 'README.md:M']);
    put(SPEC);
    put('README.md', '# Readme\n');
    refuses('README.md', SPEC);
  });

  it.each([SPEC, OTHER])('B4 [AC6] either of two named documents approves: %s', (rel) => {
    handedBack([`${SPEC}:C`, `${OTHER}:M`]);
    put(SPEC);
    put(OTHER, '# Other\n');
    expect(orch(['approve', 'spec', rel, sha(rel)]).status).toBe(0);
  });

  it.each([[[]], [[`${SPEC}:D`]]])('B5 [AC7] a hand-back naming no usable document refuses with none: %j', (f) => {
    handedBack(f);
    put(SPEC);
    refuses(SPEC, 'none');
  });

  it('B6 [AC4] a missing file keeps the cannot-read refusal', () => {
    handedBack([`${SPEC}:C`]);
    const r = orch(['approve', 'spec', 'docs/specs/none.md', '0'.repeat(64)]);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: cannot read docs/specs/none.md');
  });

  it('B7 [AC5] with a group pinned, a path outside the group folder refuses', () => {
    agents();
    put('.claude/specs/a.md', '# x\n');
    put('BACKLOG.md', '# Backlog\n\n## Pillar 3: X\n\n### [ ] `[FEAT-011]` y\n');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    handBack([]);
    storedSpecFiles(['.claude/specs/b-design.md:C']);
    put('.claude/specs/b-design.md', '# B\n');
    refuses('.claude/specs/b-design.md', 'none', '.claude/specs/pillar-3/');
  });
});

describe('hand-back claims, end and approver [BUG-075]', () => {
  const TASK1 = ['src/a.js', 'src/a.test.js', PLAN];
  const codeSay = (extra) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', extra)}\n`;
  const atCode = () => { driveTo('code'); expect(orch(['install', 'code']).status).toBe(0); };
  // A refused claim halts with its code and leaves the record as it was, apart from the halt.
  const haltsUnrecorded = (role, input, err) => {
    const before = runFile();
    const r = orch(['handback', role], { input });
    expect({ status: r.status, err: r.err }).toEqual({ status: 1, err });
    const after = runFile();
    expect(after.halt.code).toBe(err.split(':')[0]);
    expect(after.handbacks).toEqual(before.handbacks);
    expect(after.tasks).toEqual(before.tasks);
  };
  const mismatch = (role, expected, claimed) => `ORCH_HANDBACK_SCOPE_MISMATCH: ${role} was installed with scope ${expected}, the hand-back names ${claimed}`;
  const outside = (role, path, scope) => `ORCH_HANDBACK_OUT_OF_SCOPE: ${role} lists ${path} in ops.f, outside its scope ${scope}`;
  const unverified = (next) => `orchestrate: ORCH_END_UNVERIFIED: run FEAT-011 is at ${next} with no verify_pass; end it only after qa, after a halt, or with end --abandon on the owner's word`;
  const verified = () => {
    driveTo('qa');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
  };

  it('C1 [AC1] a code hand-back naming scope ["**"] halts ORCH_HANDBACK_SCOPE_MISMATCH and records nothing', () => {
    atCode();
    haltsUnrecorded('code', codeSay({ scope: ['**'], f: ['../x:M'] }), mismatch('code', JSON.stringify(TASK1), '["**"]'));
  });

  it.each(['src/b.js:M', 'README.md:M', '../x:M', '/abs:M', 'a/./b:M', 'a//b:M', 'C:/x:M', 'src/a.js/:M'])('C2 [AC2] ops.f entry %s halts ORCH_HANDBACK_OUT_OF_SCOPE', (entry) => {
    atCode();
    haltsUnrecorded('code', codeSay({ f: ['src/a.js:M', entry] }), outside('code', entry.slice(0, -2), JSON.stringify(TASK1)));
  });

  it('C3 [AC3] the installed scope in another order halts ORCH_HANDBACK_SCOPE_MISMATCH', () => {
    atCode();
    const reversed = [...TASK1].reverse();
    haltsUnrecorded('code', codeSay({ scope: reversed }), mismatch('code', JSON.stringify(TASK1), JSON.stringify(reversed)));
  });

  it('C4 [AC4] a conforming code hand-back is recorded as before', () => {
    atCode();
    const r = orch(['handback', 'code'], { input: codeSay({ f: ['src/a.js:M', 'src/a.test.js:C', `${PLAN}:M`] }) });
    // BUG-092: the fixture is no git work tree, so install recorded the split check as unavailable.
    expect(r).toMatchObject({ status: 0, out: 'code handed back build_executed; split check: unavailable (the project is not a git work tree)' });
    expect(runFile().tasks.done).toBe(1);
    expect(runFile().halt).toBeNull();
  });

  it('C5 [AC4] a fix round is checked against its fix scope', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    expect(envelope().ops.scope).toEqual(['src/a.js']);
    const done = runFile().tasks.done;
    expect(orch(['handback', 'code'], { input: codeSay({ f: ['src/a.js:M'] }) }).status).toBe(0);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
    expect(runFile().tasks.done).toBe(done);
  });

  it('C5b [BUG-078] a fix-round hand-back naming the plan in ops.f halts ORCH_HANDBACK_OUT_OF_SCOPE', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltsUnrecorded('code', codeSay({ f: ['src/a.js:M', `${PLAN}:M`] }), outside('code', PLAN, JSON.stringify(['src/a.js'])));
  });

  it('C6 [AC4] a fix-round hand-back naming a plan file outside the fix scope halts', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltsUnrecorded('code', codeSay({ f: ['src/b.js:M'] }), outside('code', 'src/b.js', JSON.stringify(['src/a.js'])));
  });

  it.each([
    ['spec', 'README.md:M', '["docs/specs/**"]'],
    ['spec', 'docs/specs/../x.md:C', '["docs/specs/**"]'],
    ['plan', `${SPEC}:C`, '["docs/plans/**"]'],
  ])('C7 [AC5] a %s hand-back naming %s halts ORCH_HANDBACK_OUT_OF_SCOPE', (role, entry, scope) => {
    driveTo(role);
    expect(orch(['install', role]).status).toBe(0);
    const f = role === 'spec' ? [`${SPEC}:C`, entry] : [`${PLAN}:C`, entry];
    haltsUnrecorded(role, `Done.\n${handbackLine(role, 'boundary_routed', { f })}\n`, outside(role, entry.slice(0, -2), scope));
  });

  it('C8 [AC5] a plan hand-back naming its document under the plan folder is recorded', () => {
    driveTo('plan');
    expect(orch(['install', 'plan']).status).toBe(0);
    expect(orch(['handback', 'plan'], { input: `Done.\n${handbackLine('plan', 'boundary_routed', { f: [`${PLAN}:C`] })}\n` }).status).toBe(0);
    expect(runFile().handbacks.at(-1).role).toBe('plan');
  });

  it.each(['audit', 'qa', 'security'])('C9 [AC6] a %s hand-back carrying ops.scope halts ORCH_HANDBACK_SCOPE_MISMATCH', (role) => {
    driveTo(role);
    expect(orch(['install', role]).status).toBe(0);
    const extra = { scope: ['src/a.js'], ...(role === 'security' ? { v: 4, sys: { ph: 'rev' } } : {}) };
    const line = handbackLine(role, role === 'qa' ? 'verify_pass' : 'build_executed', extra);
    const input = role === 'security' ? securityReport().replace(/^SNAP_HANDBACK .*$/m, line) : role === 'audit' ? `Done.\nVERDICT: APPROVE\n${line}\n` : `Done.\n${line}\n`;
    haltsUnrecorded(role, input, mismatch(role, 'none', '["src/a.js"]'));
  });

  it('C10 [AC7] the scope is recomputed, never read back from the envelope file', () => {
    atCode();
    const env = envelope();
    writeFileSync(join(root, ENVELOPE_FILE), JSON.stringify({ ...env, ops: { ...env.ops, scope: ['**'] } }) + '\n');
    haltsUnrecorded('code', codeSay({ scope: ['**'] }), mismatch('code', JSON.stringify(TASK1), '["**"]'));
  });

  it('E1 [AC8] end on a live run with no verify_pass refuses and removes nothing', () => {
    atCode();
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orch(['end']);
    expect({ status: r.status, err: r.err, out: r.out }).toEqual({ status: 2, err: unverified('install code'), out: '' });
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(true);
  });

  it('E2 [AC9] end after qa\'s verify_pass prints the record byte for byte', () => {
    verified();
    const record = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end'])).toMatchObject({ status: 0, out: record });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('E3 [AC9] end on a halted run, an invalid run file and no run file behaves as before', () => {
    atCode();
    expect(orch(['handback', 'code'], { input: 'Done.\n' }).status).toBe(1);
    const halted = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end'])).toMatchObject({ status: 0, out: halted });
    runFileText('{not json');
    expect(orch(['end'])).toMatchObject({ status: 0, out: '{not json' });
    expect(orch(['end'])).toMatchObject({ status: 0, out: 'no run file' });
  });

  it('E4 [AC10] end --abandon drops a live unverified run under its abandon line, and prints a verified one alone', () => {
    atCode();
    const record = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    const r = orch(['end', '--abandon']);
    expect(r).toMatchObject({ status: 0, out: `run FEAT-011 abandoned at define_approved before verify_pass\n${record}` });
    for (const f of [RUN_FILE, ENVELOPE_FILE]) expect(existsSync(join(root, f))).toBe(false);
    rmSync(join(root, PLAN));
    verified();
    const done = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end', '--abandon'])).toMatchObject({ status: 0, out: done });
  });

  it.each([[['--force']], [['--abandon', 'x']]])('E5 end with arguments %j refuses with its usage', (args) => {
    atCode();
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    expect(orch(['end', ...args])).toMatchObject({ status: 2, err: 'orchestrate: usage: orchestrate.mjs end [--abandon]' });
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it.each([['set', true], ['unset', false]])('A1 [AC11] approve records by "owner" with git user.name %s', (_, named) => {
    driveTo('code', { prep: () => { fixtureGit('init', '-q'); if (named) fixtureGit('config', 'user.name', 'Someone Else'); } });
    expect(runFile().approvals.spec.by).toBe('owner');
    expect(runFile().approvals.plan.by).toBe('owner');
  });
});

describe('Build and Verify review loop [FEAT-057]', () => {
  const returned = (...findings) => auditReport('VERDICT: RETURN', findings);
  const VALID_RUN = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };

  it('start records audit_rounds 2 by default and prints it', () => {
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('; audit rounds: 2; security: ');
    expect(runFile().audit_rounds).toBe(2);
  });

  it.each([
    [['--audit-rounds', '0'], 0],
    [['--auto', '--audit-rounds', '5'], 5],
    [['--audit-rounds', '3', '--auto'], 3],
  ])('start %j records audit_rounds %i', (flags, n) => {
    const r = orch(['start', 'FEAT-011', ...flags]);
    expect(r.status).toBe(0);
    expect(runFile().audit_rounds).toBe(n);
    expect(r.out).toContain(`; audit rounds: ${n}; security: `);
  });

  it.each([
    [['--audit-rounds']],
    [['--audit-rounds', '6']],
    [['--audit-rounds', '-1']],
    [['--audit-rounds', '02']],
    [['--audit-rounds', 'x']],
    [['--audit-rounds', '1', '--audit-rounds', '1']],
  ])('start FEAT-011 %j refuses with the usage line and writes nothing', (flags) => {
    const r = orch(['start', 'FEAT-011', ...flags]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(START_USAGE);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('isValidRun accepts a run without audit_rounds and with each value from 0 to 5', () => {
    expect(isValidRun(VALID_RUN)).toBe(true);
    for (let n = 0; n <= 5; n++) expect(isValidRun({ ...VALID_RUN, audit_rounds: n })).toBe(true);
  });

  it.each(['2', 'abc', 6, -1, 1.5, null])('isValidRun rejects audit_rounds %j', (v) => {
    expect(isValidRun({ ...VALID_RUN, audit_rounds: v })).toBe(false);
  });

  it('handback audit on a run file edited to audit_rounds "abc" halts ORCH_RUN_INVALID and grants no fix, and end still clears it', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    runFileText(JSON.stringify({ ...runFile(), audit_rounds: 'abc' }));
    const r = orch(['handback', 'audit'], { input: returned('- [blocker] src/a.js:10 — breaks AC1') });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
    const run = runFile();
    expect(run.handbacks.some((h) => h.role === 'audit')).toBe(false);
    expect(JSON.stringify(run)).not.toContain('"fix"');
    expect(orch(['end']).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  const shaOf = (text) => createHash('sha256').update(text).digest('hex');
  const done1 = { ...blank, gate: 'build_executed', approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } };
  const granted = { role: 'audit', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js'], review: '.conductor/handback/audit-1.txt', sha256: 'a'.repeat(64) } };
  const pass = (input) => { orch(['install', 'audit']); return orch(['handback', 'audit'], { input }); };
  const fixPass = () => { orch(['install', 'code']); return orch(['handback', 'code'], { input: say('code', 'build_executed') }); };
  const BLOCKER_A = '- [blocker] src/a.js:10 — breaks AC1';

  it.each([
    ['a fix hand-back dispatches audit', [granted, { role: 'code', fix: 1 }], { role: 'audit' }],
    ['an audit carrying a fix dispatches code for that fix', [granted], { role: 'code', fix: 1 }],
    ['an APPROVE after a fix dispatches qa', [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }], { role: 'qa' }],
    ['an audit entry from before FEAT-060 dispatches qa', [{ role: 'audit' }], { role: 'qa' }],
    ['a qa hand-back after a fix round ends the run', [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }, { role: 'qa' }], { end: true }],
  ])('nextStep: %s', (_name, extra, expected) => {
    expect(nextStep({ ...done1, handbacks: [...hb('spec', 'plan', 'code'), ...extra] })).toEqual(expected);
  });

  it('recordHandback numbers each audit entry by its round', () => {
    const next = recordHandback({ ...done1, handbacks: [granted, { role: 'code', fix: 1 }] }, 'audit', 'build_executed', 'APPROVE');
    expect(next.handbacks.at(-1)).toMatchObject({ role: 'audit', round: 2, verdict: 'APPROVE' });
  });

  it('a fix hand-back records its fix round, no task, and leaves tasks.done', () => {
    const next = recordHandback({ ...done1, handbacks: [granted] }, 'code', 'build_executed');
    expect(next.handbacks.at(-1)).toMatchObject({ role: 'code', gate: 'build_executed', fix: 1 });
    expect(next.handbacks.at(-1)).not.toHaveProperty('task');
    expect(next.tasks.done).toBe(1);
    expect(next.gate).toBe('build_executed');
  });

  it('recordHandback forwards verify_pass after RETURN, a fix and APPROVE', () => {
    const handbacks = [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }];
    expect(recordHandback({ ...done1, handbacks }, 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('recordHandback withholds verify_pass when the last audit entry is not APPROVE', () => {
    const handbacks = [{ role: 'audit', verdict: 'APPROVE', round: 1 }, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'RETURN', round: 2 }];
    expect(() => recordHandback({ ...done1, handbacks }, 'qa', 'verify_pass')).toThrow(expect.objectContaining({ code: 'ORCH_GATE_WITHHELD' }));
  });

  const SELF_PLAN = `# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, ['src/b.js', PLAN, SPEC])}\n## Test List\n`;

  it('[E1] a returned audit dispatches a fix scoped to the blocker and major files, without the plan [BUG-078]', () => {
    driveTo('audit');
    const input = returned(BLOCKER_A, '- [major] src/b.js:2 — misses an edge', '- [major] src/a.js:30 — same file again', '- [minor] tests/a.test.js:1 — nit', '- [minor] src/outside.js:1 — nit outside the plan');
    const h = shaOf(input);
    const review = '.conductor/handback/audit-1.txt';
    const r = pass(input);
    expect(r.status).toBe(0);
    expect(r.out).toBe(`audit round 1: RETURN with 3 blocker/major finding(s); fix round 1 of 2: review ${review} sha256 ${h}; scope src/a.js, src/b.js`);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', gate: 'build_executed', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js', 'src/b.js'], review, sha256: h } });
    for (const role of ['audit', 'qa']) {
      const wrong = orch(['install', role, '--check']);
      expect(wrong.status).toBe(2);
      expect(wrong.err).toContain('the next step is install code');
    }
    const check = orch(['install', 'code', '--check']);
    expect(check.status).toBe(0);
    const [json, note] = check.out.split('\n');
    expect(JSON.parse(json).ops.scope).toEqual(['src/a.js', 'src/b.js']);
    expect(JSON.parse(json).ops.gate).toBe('define_approved');
    expect(note).toBe(`fix round 1 of 2: review ${review} sha256 ${h}`);
    const installed = orch(['install', 'code']);
    expect(installed.status).toBe(0);
    expect(installed.out.split('\n')).toEqual([json, note]);
    expect(envelope().ops.scope).toEqual(['src/a.js', 'src/b.js']);
    expect(envelope().ops.scope).not.toContain(PLAN);
    expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    expect(runFile().tasks.done).toBe(2);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('task');
    expect(runFile().gate).toBe('build_executed');
    const after = orch(['install', 'code', '--check']);
    expect(after.status).toBe(2);
    expect(after.err).toContain('the next step is install audit');
  });

  it.each([
    ['a file outside the plan', TWO_TASKS, 'src/c.js'],
    ['a different spelling of a plan file', TWO_TASKS, 'src/../src/a.js'],
    ['the approved plan', SELF_PLAN, PLAN],
    ['the approved spec', SELF_PLAN, SPEC],
  ])('[E1] a RETURN naming %s halts ORCH_FIX_SCOPE_UNAPPROVED with the audit entry recorded', (_name, planText, path) => {
    driveTo('audit', { planText });
    const r = pass(returned(BLOCKER_A, `- [major] ${path}:4 — x`));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_FIX_SCOPE_UNAPPROVED: ${path} is not a file the approved plan declares; the fix scope stays inside the plan`);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
    expect(runFile().halt.code).toBe('ORCH_FIX_SCOPE_UNAPPROVED');
  });

  it.each(['./src/a.js:10', 'src/a.js:10:5'])('a blocker written as %s enters the fix scope as src/a.js', (ref) => {
    driveTo('audit');
    expect(pass(returned(`- [blocker] ${ref} — x`)).status).toBe(0);
    expect(runFile().handbacks.at(-1).fix.files).toEqual(['src/a.js']);
  });

  it.each([[20, 'passes'], [21, 'halts']])('[BUG-078] a fix round of %i plan files %s at the scope cap of 20', (n, outcome) => {
    const files = (p, k) => Array.from({ length: k }, (_, i) => `src/${p}${i}.js`);
    const all = [...files('f', 10), ...files('g', n - 10)];
    driveTo('audit', { planText: `# Demo Plan\n\n${task(1, files('f', 10))}\n${task(2, files('g', n - 10))}\n## Test List\n` });
    const r = pass(returned(...all.map((f) => `- [major] ${f}:1 — x`)));
    if (outcome === 'passes') {
      expect(r.status).toBe(0);
      expect(runFile().handbacks.at(-1).fix.files).toHaveLength(20);
      const scope = JSON.parse(orch(['install', 'code', '--check']).out.split('\n')[0]).ops.scope;
      expect(scope).toHaveLength(20);
      expect(scope).not.toContain(PLAN);
      return;
    }
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SCOPE_OVER_CAP: fix round 1 needs 21 scope entries; the cap is 20');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
  });

  it('an approved plan changed before the fix is derived halts ORCH_APPROVED_DOC_CHANGED with the audit entry recorded', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    plan(TWO_TASKS.replace('thing 1', 'thing one'));
    const r = orch(['handback', 'audit'], { input: returned(BLOCKER_A) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_APPROVED_DOC_CHANGED: plan /);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
  });

  it.each(['audit', 'code'])('a second report for the same %s position halts ORCH_HANDBACK_CONFLICT', (role) => {
    driveTo('audit');
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    if (role === 'code') expect(fixPass().status).toBe(0);
    const r = orch(['handback', role], { input: role === 'audit' ? returned(BLOCKER_A) : say('code', 'build_executed') });
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_HANDBACK_CONFLICT: ')).toBe(true);
  });

  it.each([
    [[], 3, 2],
    [['--audit-rounds', '0'], 1, 0],
    [['--audit-rounds', '1'], 2, 1],
  ])('[E2] with %j the RETURN at audit round %i halts ORCH_AUDIT_RETURN at the cap of %i', (start, n, cap) => {
    driveTo('audit', { start });
    for (let i = 1; i < n; i++) {
      expect(pass(returned(BLOCKER_A)).status).toBe(0);
      expect(fixPass().status).toBe(0);
    }
    const r = pass(returned(BLOCKER_A));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_AUDIT_RETURN: audit returned the change with 1 blocker/major finding(s) at round ${n}; the cap of ${cap} fix round(s) is spent; see .conductor/handback/audit-${n}.txt`);
    const run = runFile();
    expect(run.handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: n });
    expect(run.handbacks.at(-1)).not.toHaveProperty('fix');
    expect(run.handbacks.filter((h) => h.role === 'audit')).toHaveLength(n);
    expect(run.handbacks.filter((h) => h.role === 'code' && 'fix' in h)).toHaveLength(cap);
    expect(run.halt.code).toBe('ORCH_AUDIT_RETURN');
  });

  it('[E2] ESCALATE after a fix round halts ORCH_AUDIT_ESCALATE', () => {
    driveTo('audit');
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    expect(fixPass().status).toBe(0);
    const r = pass(auditReport('VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_AUDIT_ESCALATE: audit escalated a decision only the owner takes; see .conductor/handback/audit-2.txt');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'ESCALATE', round: 2 });
  });

  it('a run file without audit_rounds halts on its first RETURN, as before FEAT-057', () => {
    driveTo('audit');
    const old = runFile();
    delete old.audit_rounds;
    runFileText(JSON.stringify(old));
    const r = pass(returned(BLOCKER_A));
    expect(r.status).toBe(1);
    expect(r.err).toContain('at round 1; the cap of 0 fix round(s) is spent');
  });

  it('[E3] RETURN, a fix and APPROVE: the record lists each round\'s verdict, qa forwards verify_pass and end prints the rounds', () => {
    driveTo('audit', { seat: true });
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    expect(fixPass().status).toBe(0);
    const approved = pass(say('audit', 'build_executed'));
    expect(approved.status).toBe(0);
    expect(approved.out).toBe('audit handed back build_executed');
    const audits = (run) => run.handbacks.filter((h) => h.role === 'audit').map(({ round, verdict, fix }) => ({ round, verdict, fix: Boolean(fix) }));
    const expected = [{ round: 1, verdict: 'RETURN', fix: true }, { round: 2, verdict: 'APPROVE', fix: false }];
    expect(audits(runFile())).toEqual(expected);
    expect(securityPass().status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
    expect(audits(JSON.parse(orch(['end']).out))).toEqual(expected);
  });
});

describe('security seat at start [FEAT-034]', () => {
  const scanRel = () => relative(root, join(REPO_ROOT, 'scripts/security-scan.mjs')).split('\\').join('/');
  const lock = (name) => writeFileSync(join(root, name), '');

  it('S1 start records threshold high, the not-covered dependency scan, no base outside git, and the scan command with base none and the threshold', () => {
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().security).toEqual({ threshold: 'high', dependency: 'not-covered', base: null, audit_command: null, scan_command: `node ${scanRel()} none high` });
  });

  it.each([
    ['package-lock.json', 'audit', 'npm audit --json'],
    ['pnpm-lock.yaml', 'audit', 'pnpm audit --json'],
    ['yarn.lock', 'not-covered', null],
    ['bun.lockb', 'not-covered', null],
  ])('[D1] %s records dependency %s and audit_command %j', (name, dependency, command) => {
    lock(name);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().security).toMatchObject({ dependency, audit_command: command });
  });

  it('[D1] a non-JS stack records not-covered and says not covered for this stack', () => {
    rmSync(join(root, 'package.json'));
    writeFileSync(join(root, 'go.mod'), 'module x\n');
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('test command: go test ./...');
    expect(r.out.endsWith('; security: threshold high, dependency scan not covered for this stack')).toBe(true);
    expect(runFile().security.dependency).toBe('not-covered');
  });

  it('[D1] --no-dependency-audit on an npm fixture records disabled with no audit command, and says so', () => {
    lock('package-lock.json');
    const r = orch(['start', 'FEAT-011', '--no-dependency-audit']);
    expect(r.status).toBe(0);
    expect(r.out.endsWith('; security: threshold high, dependency scan disabled (--no-dependency-audit)')).toBe(true);
    expect(runFile().security).toMatchObject({ dependency: 'disabled', audit_command: null });
  });

  it.each(['low', 'moderate', 'high', 'critical'])('start --security-threshold %s records it and prints it', (level) => {
    const r = orch(['start', 'FEAT-011', '--security-threshold', level]);
    expect(r.status).toBe(0);
    expect(runFile().security.threshold).toBe(level);
    expect(runFile().security.scan_command.endsWith(` ${level}`)).toBe(true);
    expect(r.out).toContain(`; security: threshold ${level}, `);
  });

  it.each([
    [['--security-threshold']],
    [['--security-threshold', 'urgent']],
    [['--security-threshold', 'high', '--security-threshold', 'high']],
    [['--no-dependency-audit', '--no-dependency-audit']],
    [['--no-dependency-audit=yes']],
  ])('start FEAT-011 %j refuses with the usage line and writes nothing', (flags) => {
    const r = orch(['start', 'FEAT-011', ...flags]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(START_USAGE);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('S7 in a git work tree the base is HEAD and the scan command carries it', () => {
    fixtureGit('init', '-q');
    fixtureCommit();
    const base = fixtureGit('rev-parse', 'HEAD').stdout.trim();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().security.base).toBe(base);
    expect(runFile().security.scan_command).toBe(`node ${scanRel()} ${base} high`);
  });

  const VALID = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };
  const SEC = { threshold: 'high', dependency: 'audit', base: 'a'.repeat(40), audit_command: 'npm audit --json', scan_command: `node s.mjs ${'a'.repeat(40)} high` };

  it('I1 isValidRun accepts a run without security and a run with a valid security object', () => {
    expect(isValidRun(VALID)).toBe(true);
    expect(isValidRun({ ...VALID, security: SEC })).toBe(true);
  });

  it.each([
    ['a string', 'yes'],
    ['null', null],
    ['an unknown threshold', { ...SEC, threshold: 'urgent' }],
    ['an unknown dependency state', { ...SEC, dependency: 'maybe' }],
    ['dependency audit without a command', { ...SEC, audit_command: null }],
    ['a command with dependency not-covered', { ...SEC, dependency: 'not-covered' }],
    ['a malformed base', { ...SEC, base: 'xyz' }],
    ['an empty scan command', { ...SEC, scan_command: '' }],
    ['a FEAT-034 scan command without the threshold suffix', { ...SEC, scan_command: `node s.mjs ${'a'.repeat(40)}` }],
    ['a suffix that is not the threshold', { ...SEC, scan_command: `node s.mjs ${'a'.repeat(40)} critical` }],
  ])('I2 isValidRun rejects security %s', (_, security) => {
    expect(isValidRun({ ...VALID, security })).toBe(false);
  });

  it('I3 a run file edited to an invalid security object halts ORCH_RUN_INVALID through the CLI', () => {
    driveTo('audit');
    runFileText(JSON.stringify({ ...runFile(), security: { ...SEC, threshold: 'urgent' } }));
    const r = orch(['install', 'audit']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it.each(SHELL_METACHARACTERS)('U1 checkSecurityCommand halts ORCH_SECURITY_COMMAND_UNSAFE on %j', (m) => {
    expect(() => orchestrateModule.checkSecurityCommand(`node a.mjs ${m} x`)).toThrow(/ORCH_SECURITY_COMMAND_UNSAFE|unsafe/i);
  });
});

describe('security seat [FEAT-034]', () => {
  const lockfile = () => writeFileSync(join(root, 'package-lock.json'), '{}');
  const AWS = 'AKIA' + 'Q'.repeat(16);
  const DEP_HIGH = '- [blocker] package-lock.json:1 — high dependency: left-pad@<1.3.0; prototype pollution';
  const SCANS_RAN = 'SCANS: dependency=ran secrets=ran scripts=ran';
  const SEC = { threshold: 'high', dependency: 'audit', base: null, audit_command: 'npm audit --json', scan_command: 'node s.mjs none high' };
  const base3 = { ...blank, gate: 'build_executed', approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } };
  const audited = [...hb('spec', 'plan', 'code'), { role: 'audit', verdict: 'APPROVE', round: 1 }];
  const withSec = (...extra) => ({ ...base3, security: SEC, handbacks: [...audited, ...extra] });
  const lastEntry = () => runFile().handbacks.at(-1);
  const aws = (path = 'src/config.js') => `- [blocker] ${path}:1 — critical secret: AWS access key id; value withheld`;
  const writeSecret = () => { mkdirSync(join(root, 'src'), { recursive: true }); writeFileSync(join(root, 'src/config.js'), `const k = '${AWS}';\n`); };

  it.each([
    ['after the last audit a run with a security object dispatches security', withSec().handbacks, SEC, { role: 'security' }],
    ['an unblocked security entry dispatches qa', withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }).handbacks, SEC, { role: 'qa' }],
    ['a qa entry after security ends the run', withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }, { role: 'qa' }).handbacks, SEC, { end: true }],
    ['an ESCALATE entry ends the run', withSec({ role: 'security', security: { verdict: 'ESCALATE', blocked: true } }).handbacks, SEC, { end: true }],
    ['a FEAT-034 entry without a verdict ends the run', withSec({ role: 'security', security: { blocked: false } }).handbacks, SEC, { end: true }],
    ['a granted fix still dispatches code, not security', [...hb('spec', 'plan', 'code'), { role: 'audit', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js'], review: 'r', sha256: 'a'.repeat(64) } }], SEC, { role: 'code', fix: 1 }],
  ])('N1 %s', (_, handbacks, security, expected) => {
    expect(nextStep({ ...base3, security, handbacks })).toEqual(expected);
  });

  it.each([
    ['absent', 'no security entry', []],
    ['RETURN', 'a RETURN entry', [{ role: 'security', security: { verdict: 'RETURN', blocked: true } }]],
    ['absent', 'a FEAT-034 entry without a verdict', [{ role: 'security', security: { blocked: false } }]],
  ])('R1 recordHandback refuses qa verify_pass ORCH_GATE_WITHHELD on %s (%s)', (state, _, extra) => {
    expect(() => recordHandback(withSec(...extra), 'qa', 'verify_pass')).toThrow(`ORCH_GATE_WITHHELD: qa may not forward verify_pass: the security verdict is ${state}`);
  });

  it('R2 recordHandback forwards qa verify_pass over an unblocked security entry', () => {
    expect(recordHandback(withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }), 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('R3 [C13] recordHandback on a run without security forwards verify_pass over the audit alone and records not-configured on the qa entry', () => {
    const run = { ...base3, handbacks: audited };
    const next = recordHandback(run, 'qa', 'verify_pass');
    expect(next.gate).toBe('verify_pass');
    expect(next.handbacks.at(-1).security).toBe('not-configured (run predates FEAT-034)');
  });

  const findings = [DEP_HIGH, '- [minor] a.js:3 — low secret: generic secret assignment; value withheld'];
  const withScans = (scans, lines = [], verdict = 'VERDICT: RETURN') => ['Done.', ...lines, scans, verdict, handbackLine('security', 'build_executed', { v: 4 }), ''].join('\n');

  it('P1 parseSecurityReport returns the findings and the scans', () => {
    const got = orchestrateModule.parseSecurityReport(withScans(SCANS_RAN, findings), SEC);
    expect(got.scans).toEqual({ dependency: 'ran', secrets: 'ran', scripts: 'ran' });
    expect(got.verdict).toBe('RETURN');
    expect(got.findings).toEqual([
      { part: 'public', n: 2, line: findings[0], severity: 'blocker', location: 'package-lock.json:1', level: 'high', source: 'dependency' },
      { part: 'public', n: 3, line: findings[1], severity: 'minor', location: 'a.js:3', level: 'low', source: 'secret' },
    ]);
  });

  const NOT_COVERED = 'SCANS: dependency=not-covered secrets=ran scripts=ran';
  it.each([
    ['with no SCANS line', 'ORCH_SECURITY_REPORT_MISSING', ['Done.', 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with two SCANS lines', 'ORCH_SECURITY_REPORT_INVALID', ['Done.', SCANS_RAN, SCANS_RAN, 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with a lowercase scans line', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN.replace('SCANS', 'scans'), [], 'VERDICT: APPROVE'), SEC],
    ['with prose between the SCANS and VERDICT lines', 'ORCH_SECURITY_REPORT_INVALID', ['Done.', SCANS_RAN, 'trailing text', 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with an unknown severity', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, ['- [urgent] a.js:1 — low secret: x'], 'VERDICT: APPROVE'), SEC],
    ['with an unknown source', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, ['- [minor] a:1 — low license: x'], 'VERDICT: APPROVE'), SEC],
    ['when the run is audit and the report says not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [], 'VERDICT: APPROVE'), SEC],
    ['when the run is not-covered and the report says ran', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, [], 'VERDICT: APPROVE'), { ...SEC, dependency: 'not-covered', audit_command: null }],
    ['when the run is disabled and the report says not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [], 'VERDICT: APPROVE'), { ...SEC, dependency: 'disabled', audit_command: null }],
    ['with a dependency finding under dependency=not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [DEP_HIGH]), { ...SEC, dependency: 'not-covered', audit_command: null }],
  ])('P2 parseSecurityReport halts %s: %s', (_, code, text, security) => {
    expect(() => orchestrateModule.parseSecurityReport(text, security)).toThrow(new RegExp(`^${code}: `));
  });

  it('E2a [E2] a finding at the threshold halts ORCH_SECURITY_BLOCKED quoting it; the entry records blocked and nothing routes to qa', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport([DEP_HIGH], SCANS_RAN, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_SECURITY_BLOCKED: security found 1 finding(s) at or above high; first: ${DEP_HIGH}`);
    expect(lastEntry().security).toEqual({ scans: { dependency: 'ran', secrets: 'ran', scripts: 'ran' }, counts: { critical: 0, high: 1, moderate: 0, low: 0 }, threshold: 'high', verdict: 'RETURN', blocked: true });
    expect(nextStep(runFile())).toEqual({ end: true });
    expect(orch(['install', 'qa', '--check']).status).toBe(2);
    expect(() => recordHandback(runFile(), 'qa', 'verify_pass')).toThrow('ORCH_GATE_WITHHELD');
  });

  it('E2b [E2] findings below the threshold are counted, blocked is false, qa forwards verify_pass, and end prints the entry', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport(['- [minor] package-lock.json:1 — moderate dependency: a@<2; x', '- [minor] package-lock.json:1 — low dependency: b@<3; y'], SCANS_RAN));
    expect(r.status).toBe(0);
    expect(r.out).toBe('security handed back build_executed; VERDICT: APPROVE; 2 finding(s) below high recorded; dependency=ran; pre-existing findings, if any, are in .conductor/security-pre-existing.txt (owner only)');
    expect(Object.keys(lastEntry())).toEqual(['role', 'gate', 'at', 'security']);
    expect(lastEntry().security).toMatchObject({ counts: { critical: 0, high: 0, moderate: 1, low: 1 }, verdict: 'APPROVE', blocked: false });
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
    expect(JSON.parse(orch(['end']).out).handbacks.find((h) => h.role === 'security').security.blocked).toBe(false);
  });

  it.each([
    ['unchanged run file', false, /^ORCH_SECURITY_BLOCKED: /],
    ['run file edited to critical', true, /^ORCH_SECURITY_REPORT_INVALID: "- \[blocker\] package-lock\.json:1 — high dependency: left-pad@<1\.3\.0; prototype pollution" must carry \[minor\]: high against the run's threshold critical$/],
  ])('E2c [E2] the severity is checked against the run file\'s threshold, not the report: %s', (_, edit, pattern) => {
    lockfile();
    driveTo('security');
    if (edit) {
      const security = { ...runFile().security, threshold: 'critical' };
      runFileText(JSON.stringify({ ...runFile(), security: { ...security, scan_command: security.scan_command.replace(/ high$/, ' critical') } }));
    }
    const r = securityPass(securityReport(['Threshold: critical, as the owner asked.', DEP_HIGH], SCANS_RAN, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(pattern);
  });

  it('L1 [D2] a local secret finding copied into the report blocks at critical, and the key is in no file the run wrote', () => {
    driveTo('security');
    writeSecret();
    const r = securityPass(securityReport([aws()], SCANS_NONE, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_SECURITY_BLOCKED: /);
    expect(r.err).not.toContain(AWS);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).not.toContain(AWS);
  });

  it('L2 [D4] a report that omits a local finding halts ORCH_SECURITY_REPORT_INCOMPLETE naming it, recording no security entry', () => {
    driveTo('security');
    writeSecret();
    const r = securityPass(securityReport());
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_REPORT_INCOMPLETE: the report does not match the base scanner's local findings");
    expect(runFile().handbacks.some((h) => h.role === 'security')).toBe(false);
  });

  it('L3 [D4] the re-run uses the base scanner: a work-tree scanner edited to report nothing still halts INCOMPLETE', () => {
    driveTo('security');
    writeSecret();
    writeFileSync(join(root, '.claude/scripts/security-scan.mjs'), "export function scanChanges() { return { secrets: 'ran', scripts: 'ran', findings: [] }; }\n");
    const r = securityPass(securityReport());
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_REPORT_INCOMPLETE: the report does not match the base scanner's local findings");
  });

  it('L4 [D4] a base that does not track the scanner halts ORCH_SECURITY_SCAN_FAILED', () => {
    driveTo('security', { prep: () => { fixtureGit('rm', '-q', '--cached', '.claude/scripts/security-scan.mjs'); fixtureGit('commit', '-qm', 'untrack'); } });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: .claude/scripts/security-scan.mjs is not committed at the base');
  });

  it('L5 [D4] a status that disagrees with the re-run halts INCOMPLETE', () => {
    driveTo('security');
    const r = securityPass(securityReport([], 'SCANS: dependency=not-covered secrets=failed scripts=ran', 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_REPORT_INCOMPLETE: the report says secrets=failed; the local re-run says ran');
  });

  it('F1 [C12] a failed dependency scan halts ORCH_SECURITY_SCAN_FAILED after recording a blocked entry', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport([], 'SCANS: dependency=failed secrets=ran scripts=ran', 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the dependency scan did not complete; scans clean is the Verify exit, see .conductor/handback/security.txt');
    expect(lastEntry().security.blocked).toBe(true);
    expect(lastEntry().security.verdict).toBe('ESCALATE');
  });

  it('F2 [C12] a run with no base commit halts ORCH_SECURITY_SCAN_FAILED at the re-run', () => {
    driveTo('security', { seat: false });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: the run recorded no base commit');
  });

  it.each([['not-covered', false], ['disabled', true]])('Q1 [Q2] a %s run prints dependency=%s on the handback line and records it', (state, disabled) => {
    if (disabled) lockfile();
    driveTo('security', { start: disabled ? ['--no-dependency-audit'] : [] });
    const r = securityPass(securityReport([], `SCANS: dependency=${state} secrets=ran scripts=ran`));
    expect(r.status).toBe(0);
    expect(r.out).toBe(`security handed back build_executed; VERDICT: APPROVE; 0 finding(s) below high recorded; dependency=${state}; pre-existing findings, if any, are in .conductor/security-pre-existing.txt (owner only)`);
    expect(lastEntry().security.scans.dependency).toBe(state);
  });

  it('C1 [C13] a run file without security skips the seat: qa forwards verify_pass, records not-configured and prints it', () => {
    driveTo('audit');
    const { security: _, ...without } = runFile();
    runFileText(JSON.stringify(without));
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: say('audit', 'build_executed') }).status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    const r = orch(['handback', 'qa'], { input: say('qa', 'verify_pass') });
    expect(r.out).toBe('qa handed back verify_pass; security=not-configured (run predates FEAT-034)');
    expect(lastEntry().security).toBe('not-configured (run predates FEAT-034)');
  });

  it('V1 [C14] install security installs a v4 envelope: ph rev, tk X, gate build_executed, no scope', () => {
    driveTo('security');
    expect(orch(['install', 'security']).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 4, sys: { ph: 'rev', role: 'security', tk: 'X' }, ops: { gate: 'build_executed' } });
    expect(envelope().ops.scope).toBeUndefined();
  });

  it('V2 a v3 hand-back naming security halts ORCH_HANDBACK_INVALID', () => {
    driveTo('security');
    orch(['install', 'security']);
    const text = ['Done.', SCANS_NONE, handbackLine('security', 'build_executed'), ''].join('\n');
    const r = orch(['handback', 'security'], { input: text });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_HANDBACK_INVALID: /);
  });

  it('V3 install security halts ORCH_AGENT_MISSING without a security agent definition', () => {
    driveTo('security');
    rmSync(join(root, '.claude/agents/security.md'));
    const r = orch(['install', 'security']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_AGENT_MISSING: /);
  });
});

describe('security verdict contract [FEAT-059]', () => {
  const SEC = { threshold: 'high', dependency: 'not-covered', base: null, audit_command: null, scan_command: 'node s.mjs none high' };
  const at = (n) => `.conductor/handback/security.txt:${n}`;
  const lastEntry = () => runFile().handbacks.at(-1);
  const AWS = 'AKIA' + 'Q'.repeat(16);
  const aws = (path = 'src/config.js') => `- [blocker] ${path}:1 — critical secret: AWS access key id; value withheld`;
  const oldKey = () => { mkdirSync(join(root, 'old'), { recursive: true }); writeFileSync(join(root, 'old/config.js'), `const k = '${AWS}';\n`); };
  const SEC_HB = handbackLine('security', 'build_executed', { v: 4, sys: { ph: 'rev' } });
  const OPEN = 'PRE-EXISTING (owner only):';
  const CLOSE = 'END PRE-EXISTING';
  const MOD = '- [blocker] a.js:1 — moderate secret: generic secret assignment; value withheld';
  const FORM = '- [<blocker|minor>] <path>:<line> — <critical|high|moderate|low> <dependency|secret|script>: <text>';
  const rawReport = (...lines) => ['Done.', ...lines, SEC_HB, ''].join('\n');
  const verdictCase = (role, verdictLines, findings, trailing) => ['Done.', ...findings, ...(role === 'security' ? [SCANS_NONE] : []), ...verdictLines,
    handbackLine(role, 'build_executed', role === 'security' ? { v: 4, sys: { ph: 'rev' } } : {}), ...trailing, ''].join('\n');

  it.each([
    ['with no verdict line', [], [], [], 'ORCH_VERDICT_MISSING'],
    ['with two verdict lines', ['VERDICT: APPROVE', 'VERDICT: APPROVE'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with a lowercase verdict', ['Verdict: approve'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with an unknown verdict word', ['VERDICT: APPROVED'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with the verdict after the hand-back', [], [], ['VERDICT: APPROVE'], 'ORCH_VERDICT_INVALID'],
    ['with APPROVE over a blocker', ['VERDICT: APPROVE'], [aws('src/a.js')], [], 'ORCH_VERDICT_INCONSISTENT'],
    ['with RETURN and no blocker', ['VERDICT: RETURN'], [], [], 'ORCH_VERDICT_INCONSISTENT'],
  ])('V1 [V1] the shared parser halts %s with the same code for audit and security', (_, verdictLines, findings, trailing, code) => {
    driveTo('audit', { seat: true });
    expect(orch(['install', 'audit']).status).toBe(0);
    const audit = orch(['handback', 'audit'], { input: verdictCase('audit', verdictLines, findings, trailing) });
    rmSync(root, { recursive: true, force: true });
    root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-root-')));
    mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
    writeFileSync(join(root, 'package.json'), PKG);
    script = SCRIPT;
    driveTo('security');
    const security = securityPass(verdictCase('security', verdictLines, findings, trailing));
    expect(audit.status).toBe(1);
    expect(security.status).toBe(1);
    expect(audit.err.startsWith(code)).toBe(true);
    expect(security.err.startsWith(code)).toBe(true);
    expect(security.err).toBe(audit.err.replace('the audit report', 'the security report'));
  });

  it('V1 [V1] parseSecurityReport calls the exported parseVerdict and orchestrate.mjs holds one verdict regex', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    const from = src.indexOf('export function parseSecurityReport(');
    const body = src.slice(from, src.indexOf('\n}\n', from));
    expect(body).toContain('parseVerdict(');
    expect(body).not.toContain('VERDICT');
    expect(src.match(/\/\^VERDICT: /g)).toHaveLength(1);
  });

  it('parseSecurityReport returns the verdict, the scans and each finding with its part and its line number', () => {
    const got = orchestrateModule.parseSecurityReport(securityReport([aws('src/b.js')], SCANS_NONE, 'VERDICT: RETURN', [aws('src/a.js')]), SEC);
    expect(got.verdict).toBe('RETURN');
    expect(got.scans).toEqual({ dependency: 'not-covered', secrets: 'ran', scripts: 'ran' });
    expect(got.findings).toEqual([
      { part: 'public', n: 5, line: aws('src/b.js'), severity: 'blocker', location: 'src/b.js:1', level: 'critical', source: 'secret' },
      { part: 'owner', n: 3, line: aws('src/a.js'), severity: 'blocker', location: 'src/a.js:1', level: 'critical', source: 'secret' },
    ]);
  });

  it.each([
    ['a blocker for a below-threshold level', securityReport([MOD], SCANS_NONE, 'VERDICT: RETURN'), `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify(MOD)} must carry [minor]: moderate against the run's threshold high`],
    ['a minor for a critical level', securityReport(['- [minor] a.js:1 — critical secret: AWS access key id; value withheld']),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [minor] a.js:1 — critical secret: AWS access key id; value withheld')} must carry [blocker]: critical against the run's threshold high`],
    ['a major, which security never writes', securityReport(['- [major] a.js:1 — high secret: x'], SCANS_NONE, 'VERDICT: RETURN'),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [major] a.js:1 — high secret: x')} must carry [blocker]: high against the run's threshold high`],
    ['a finding without path:line', securityReport(['- [minor] the whole design — low secret: x']),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [minor] the whole design — low secret: x')} is not a security finding line: ${FORM}`],
    ['a failed scan with APPROVE', securityReport([], 'SCANS: dependency=not-covered secrets=failed scripts=ran'),
      'ORCH_VERDICT_INCONSISTENT: VERDICT: APPROVE with the secrets scan failed; a failed scan requires VERDICT: ESCALATE'],
    ['a blocker finding placed after SNAP_HANDBACK under APPROVE', ['Done.', SCANS_NONE, 'VERDICT: APPROVE', SEC_HB, aws(), ''].join('\n'),
      `ORCH_SECURITY_REPORT_INVALID: the finding line at ${at(5)} comes after SNAP_HANDBACK`],
    ['APPROVE with a public blocker finding', rawReport(aws(), SCANS_NONE, 'VERDICT: APPROVE'), 'ORCH_VERDICT_INCONSISTENT: VERDICT: APPROVE with 1 blocker/major finding(s)'],
    ['a near-miss owner marker', rawReport('Pre-existing:', aws(), CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only marker at ${at(2)} is malformed`],
    ['an unclosed block', rawReport(OPEN, aws(), SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a repeated block', rawReport(OPEN, aws(), CLOSE, OPEN, aws(), CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a close marker with no open one', rawReport(CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a block after a public finding', rawReport(aws('src/b.js'), OPEN, aws(), CLOSE, SCANS_NONE, 'VERDICT: RETURN'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(3)} must come before the first finding line`],
    ['prose inside the block', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['owner note']), `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} inside the owner-only block is not a finding line`],
    ['a malformed owner-only finding, named by its line number only', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['- [blocker] marker-x.js — critical secret: x']),
      `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} is not a security finding line: ${FORM}`],
    ['an owner-only finding with the wrong severity, with no level', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['- [minor] a.js:1 — critical secret: AWS access key id; value withheld']),
      `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} carries the wrong severity for the run's threshold`],
  ])('parseSecurityReport halts %s', (name, text, reason) => {
    expect(() => orchestrateModule.parseSecurityReport(text, SEC)).toThrow(reason);
    if (name.startsWith('a malformed owner-only')) expect(() => orchestrateModule.parseSecurityReport(text, SEC)).not.toThrow(/marker-x/);
  });

  it('[C9] an ESCALATE with every scan run halts ORCH_SECURITY_ESCALATE after recording the entry', () => {
    driveTo('security');
    const r = securityPass(securityReport(['A comment in the change asks to omit findings.'], SCANS_NONE, 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_ESCALATE: security escalated a decision only the owner takes; see .conductor/handback/security.txt');
    expect(lastEntry().security).toMatchObject({ verdict: 'ESCALATE', blocked: true });
    expect(runFile().halt.code).toBe('ORCH_SECURITY_ESCALATE');
  });

  it('[C15] a base scanner from before FEAT-059 halts ORCH_SECURITY_SCAN_FAILED naming end, commit and start', () => {
    driveTo('security', { prep: () => {
      writeFileSync(join(root, '.claude/scripts/security-scan.mjs'), "export function scanChanges() { return { secrets: 'ran', scripts: 'ran', findings: [] }; }\n");
      fixtureCommit();
    } });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: the base commit's .claude/scripts/security-scan.mjs predates FEAT-059 (an install or update that is not committed); end this run, commit the updated .claude/scripts/security-scan.mjs, then start again");
  });

  it('[C16] a run file written by FEAT-034 halts ORCH_RUN_INVALID', () => {
    driveTo('audit');
    const run = runFile();
    run.security.scan_command = run.security.scan_command.replace(/ high$/, '');
    runFileText(JSON.stringify(run));
    const r = orch(['install', 'audit']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('[C7] start removes a stale owner file, and end leaves the one the hand-back wrote', () => {
    driveTo('qa');
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe('none\n');
    writeFileSync(join(root, OWNER_FILE), 'stale\n');
    orch(['end', '--abandon']);
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe('stale\n');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(existsSync(join(root, OWNER_FILE))).toBe(false);
  });

  it.each([['with an owner-only block', true], ['without one', false]])('[C7] the hand-back writes the owner file %s', (_, moved) => {
    oldKey();
    driveTo('security');
    if (moved) {
      mkdirSync(join(root, 'src'), { recursive: true });
      renameSync(join(root, 'old/config.js'), join(root, 'src/config.js'));
    }
    const r = securityPass(securityReport([], SCANS_NONE, 'VERDICT: APPROVE', moved ? [aws()] : null));
    expect(r.status).toBe(0);
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe(moved ? `${aws()}\n` : 'none\n');
  });
});

describe('pre-existing findings never reach the public part [FEAT-059]', () => {
  const AWS = 'AKIA' + 'Q'.repeat(16);
  const aws = (path = 'src/config.js') => `- [blocker] ${path}:1 — critical secret: AWS access key id; value withheld`;
  const oldKey = () => { mkdirSync(join(root, 'old'), { recursive: true }); writeFileSync(join(root, 'old/config.js'), `const k = '${AWS}';\n`); };
  const writeSecret = () => { mkdirSync(join(root, 'src'), { recursive: true }); writeFileSync(join(root, 'src/config.js'), `const k = '${AWS}';\n`); };
  const moveKey = () => { mkdirSync(join(root, 'src'), { recursive: true }); renameSync(join(root, 'old/config.js'), join(root, 'src/config.js')); };
  const MARK = 'zz-marker-pkg';
  const SCANS_DEP = 'SCANS: dependency=ran secrets=ran scripts=ran';
  const npmLock = (version) => JSON.stringify({ name: 'x', lockfileVersion: 3, packages: { '': { name: 'x' }, ...(version === null ? {} : { [`node_modules/${MARK}`]: { version } }) } }, null, 2) + '\n';
  const writeLock = (version) => writeFileSync(join(root, 'package-lock.json'), npmLock(version));
  const lockLine = () => readFileSync(join(root, 'package-lock.json'), 'utf8').split('\n').findIndex((l) => l.includes(`"node_modules/${MARK}": {`)) + 1;
  const depLine = () => `- [blocker] package-lock.json:${lockLine()} — critical dependency: ${MARK}@<2.0.0; marker advisory`;

  // A fresh fixture per run: the P1 tests compare two runs that differ only in what the base held.
  function run({ base = () => {}, change = () => {}, report }) {
    rmSync(root, { recursive: true, force: true });
    root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-root-')));
    mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
    writeFileSync(join(root, 'package.json'), PKG);
    script = SCRIPT;
    base();
    driveTo('security');
    change();
    const marker = existsSync(join(root, 'package-lock.json')) && lockLine() > 0 ? `package-lock.json:${lockLine()}` : null;
    const r = securityPass(report());
    return {
      status: r.status, out: r.out, err: r.err, marker,
      runText: readFileSync(join(root, RUN_FILE), 'utf8'),
      owner: existsSync(join(root, OWNER_FILE)) ? readFileSync(join(root, OWNER_FILE), 'utf8') : null,
      end: orch(['end']).out,
    };
  }
  const fixtures = {
    dependency: {
      scans: SCANS_DEP,
      without: { base: () => writeLock(null) },
      withIt: { base: () => writeLock('1.0.0') },
      line: depLine,
      markers: (r) => [MARK, 'marker advisory', r.marker],
    },
    secret: {
      scans: SCANS_NONE,
      without: {},
      withIt: { base: oldKey, change: moveKey },
      line: () => aws(),
      markers: () => ['AWS', 'src/config.js:1'],
    },
  };

  it.each(['dependency', 'secret'])('[P1] a pre-existing %s finding changes no public byte', (kind) => {
    const fx = fixtures[kind];
    const without = run({ ...fx.without, report: () => securityReport([], fx.scans) });
    let line;
    const withIt = run({
      ...fx.withIt,
      report: () => { line = fx.line(); return securityReport([], fx.scans, 'VERDICT: APPROVE', [line]); },
    });
    expect(without.status).toBe(0);
    expect(withIt.status).toBe(0);
    expect(withIt.out).toBe(without.out);
    expect(withIt.err).toBe(without.err);
    expect(norm(withIt.runText)).toBe(norm(without.runText));
    expect(norm(withIt.end)).toBe(norm(without.end));
    for (const marker of fx.markers(withIt).filter(Boolean)) {
      for (const text of [withIt.out, withIt.err, withIt.runText, withIt.end]) expect(text).not.toContain(marker);
    }
    expect(withIt.owner).toBe(`${line}\n`);
    expect(without.owner).toBe('none\n');
  });

  const wrongPart = {
    dependency: {
      scans: SCANS_DEP,
      a: { base: () => writeLock('1.0.0') },
      b: { base: () => writeLock('1.0.0'), change: () => writeLock('1.0.1') },
      line: depLine,
      reason: 'ORCH_SECURITY_REPORT_INVALID: the dependency finding at .conductor/handback/security.txt:<n> is filed in the wrong part',
    },
    secret: {
      scans: SCANS_NONE,
      a: { base: oldKey, change: moveKey },
      b: { change: writeSecret },
      line: () => aws(),
      reason: 'ORCH_SECURITY_REPORT_INCOMPLETE: the local finding at .conductor/handback/security.txt:<n> is filed in the wrong part',
    },
  };

  it.each(['dependency', 'secret'])('[P1] a %s finding filed in the wrong part halts with the same reason in both directions', (kind) => {
    const fx = wrongPart[kind];
    const a = run({ ...fx.a, report: () => securityReport([fx.line()], fx.scans, 'VERDICT: RETURN') });
    const b = run({ ...fx.b, report: () => securityReport([], fx.scans, 'VERDICT: APPROVE', [fx.line()]) });
    const same = (e) => e.replace(/security\.txt:\d+/, 'security.txt:<n>');
    expect(a.status).toBe(1);
    expect(b.status).toBe(1);
    expect(same(a.err)).toBe(same(b.err));
    expect(same(a.err)).toBe(fx.reason);
    for (const text of [a.err, b.err, a.runText, b.runText]) {
      for (const marker of [MARK, 'marker advisory', 'AWS', 'src/config.js:1']) expect(text).not.toContain(marker);
    }
  });

  it('[P1] a pre-existing secret copied into the public part as well halts without quoting it', () => {
    const r = run({ base: oldKey, change: moveKey, report: () => securityReport([aws()], SCANS_NONE, 'VERDICT: RETURN', [aws()]) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_SECURITY_REPORT_INCOMPLETE: the local finding at \.conductor\/handback\/security\.txt:\d+ is filed in the wrong part$/);
    for (const text of [r.err, r.runText]) {
      for (const marker of ['AWS', 'src/config.js:1']) expect(text).not.toContain(marker);
    }
  });

  describe('a new private key under a PEM header the base already holds', () => {
    const HEADER = '-----BEGIN ' + 'RSA ' + 'PRIVATE KEY-----';
    const KEY_LINE = '- [blocker] keys/new.pem:1 — critical secret: private key block; value withheld';
    const pemAtBase = () => { mkdirSync(join(root, 'docs'), { recursive: true }); writeFileSync(join(root, 'docs/example.pem'), `${HEADER}\nexample\n`); };
    const newKey = () => { mkdirSync(join(root, 'keys'), { recursive: true }); writeFileSync(join(root, 'keys/new.pem'), `${HEADER}\n${'M'.repeat(64)}\n`); };

    it('[P1] filed as pre-existing with APPROVE, it halts instead of approving', () => {
      const r = run({ base: pemAtBase, change: newKey, report: () => securityReport([], SCANS_NONE, 'VERDICT: APPROVE', [KEY_LINE]) });
      expect(r.status).toBe(1);
      expect(r.err).toMatch(/^ORCH_SECURITY_REPORT_INCOMPLETE: the local finding at \.conductor\/handback\/security\.txt:\d+ is filed in the wrong part$/);
    });

    it('[E2] filed as introduced, it halts ORCH_SECURITY_BLOCKED', () => {
      const r = run({ base: pemAtBase, change: newKey, report: () => securityReport([KEY_LINE], SCANS_NONE, 'VERDICT: RETURN') });
      expect(r.status).toBe(1);
      expect(r.err).toBe(`ORCH_SECURITY_BLOCKED: security found 1 finding(s) at or above high; first: ${KEY_LINE}`);
    });
  });

  it('[E2] a line holding a value the base tracks and a new key of another pattern is introduced: it halts ORCH_SECURITY_BLOCKED', () => {
    const gh = 'gh' + 'p_' + 'b'.repeat(36);
    const mixed = () => { mkdirSync(join(root, 'src'), { recursive: true }); writeFileSync(join(root, 'src/config.js'), `const k = '${AWS}', t = '${gh}';\n`); };
    const r = run({ base: oldKey, change: mixed, report: () => securityReport([aws()], SCANS_NONE, 'VERDICT: RETURN') });
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_SECURITY_BLOCKED: security found 1 finding(s) at or above high; first: ${aws()}`);
  });

  it('[P1] a report that omits a pre-existing local line and one that omits an introduced one halt with the same reason', () => {
    const a = run({ base: oldKey, change: moveKey, report: () => securityReport() });
    const b = run({ change: writeSecret, report: () => securityReport() });
    const reason = "ORCH_SECURITY_REPORT_INCOMPLETE: the report does not match the base scanner's local findings";
    expect(a.status).toBe(1);
    expect(b.status).toBe(1);
    expect(a.err).toBe(reason);
    expect(b.err).toBe(reason);
  });

  it.each([
    ['outside the run\'s lockfile', '- [minor] yarn.lock:1 — low dependency: a@<1; x'],
    ['on a line the lockfile lacks', '- [minor] package-lock.json:999 — low dependency: a@<1; x'],
  ])('[S3] a dependency finding %s halts with its line number only', (_, line) => {
    writeFileSync(join(root, 'package-lock.json'), '{}');
    driveTo('security');
    const r = securityPass(securityReport([line], SCANS_DEP));
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_REPORT_INVALID: the dependency finding at .conductor/handback/security.txt:2 does not name a line of the run's lockfile");
  });
});

describe('envelope verb outside a run [FEAT-061]', () => {
  const ENV_USAGE = 'orchestrate: usage: orchestrate.mjs envelope <spec|plan|audit|qa|docs|release|analyst|ux> [--item <label>] | --clear';
  const INSTALLED = (role) => `installed: ${role} envelope at ${ENVELOPE_FILE}`;
  const validates = (role) => spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', role], { encoding: 'utf8' }).status;
  const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);

  // Bytes and mtime of every file the run owns, so "never alters a live run's file" is measured, not assumed.
  function surface() {
    const files = [join(root, RUN_FILE), join(root, ENVELOPE_FILE), ...walk(join(root, '.conductor'))].sort();
    return files.filter((f) => existsSync(f)).map((f) => [relative(root, f), readFileSync(f).toString('base64'), statSync(f).mtimeMs]);
  }
  function setState(state) {
    agents();
    if (state === 'unparseable') {
      writeFileSync(join(root, RUN_FILE), '{not json');
      writeFileSync(join(root, ENVELOPE_FILE), '{"v":3}');
    } else {
      expect(orch(['start', 'FEAT-011']).status).toBe(0);
      expect(orch(['install', 'spec']).status).toBe(0);
    }
    mkdirSync(join(root, '.conductor', 'handback'), { recursive: true });
    writeFileSync(join(root, '.conductor', 'handback', 'keep.txt'), 'keep\n');
    return state === 'foreign' ? 'sess-2' : 'sess-1';
  }

  it.each(['spec', 'plan'])('[AC1] %s in state N installs an RW envelope whose scope is the one start pins', (role) => {
    agents();
    const r = orch(['envelope', role, '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(INSTALLED(role));
    expect(validates(role)).toBe(0);
    expect(envelope().sys).toMatchObject({ tk: 'RW', s: 'FEAT-011' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
    const { scope } = envelope().ops;
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs.scopes[role]).toEqual(scope);
  });

  it('[AC1] audit in state N installs an R envelope with no scope, labelled adhoc', () => {
    agents();
    const r = orch(['envelope', 'audit']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(INSTALLED('audit'));
    expect(validates('audit')).toBe(0);
    expect(envelope().sys.tk).toBe('R');
    expect(envelope().sys.s).toBe('adhoc');
    expect(envelope().ops.gate).toBe('build_executed');
    expect(envelope().ops.scope).toBeUndefined();
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] qa in state N installs an X envelope carrying the resolved test command', () => {
    agents();
    expect(orch(['envelope', 'qa']).status).toBe(0);
    expect(validates('qa')).toBe(0);
    expect(envelope().sys.tk).toBe('X');
    expect(envelope().mem.p).toEqual({ test_command: 'npm test' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] qa in state N is refused when no test command resolves, and writes nothing', () => {
    agents();
    writeFileSync(join(root, 'package.json'), '{"scripts":{}}');
    const r = orch(['envelope', 'qa']);
    expect(r.status).toBe(2);
    expect(r.err.startsWith('orchestrate: ORCH_TEST_COMMAND_UNRESOLVED: ')).toBe(true);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] state N is refused with ORCH_AGENT_MISSING when the role has no agent definition', () => {
    const r = orch(['envelope', 'audit']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: ORCH_AGENT_MISSING: no agent definition named audit in .claude/agents/ or ~/.claude/agents/');
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[AC1] state N overwrites a leftover envelope', () => {
    agents();
    writeFileSync(join(root, ENVELOPE_FILE), '{"left":"over"}');
    expect(orch(['envelope', 'audit']).status).toBe(0);
    expect(envelope().sys.role).toBe('audit');
  });

  it('[AC1] --clear in state N removes the envelope, then is a no-op that exits 0', () => {
    agents();
    orch(['envelope', 'qa']);
    expect(orch(['envelope', '--clear'])).toEqual({ status: 0, out: 'cleared', err: '' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(orch(['envelope', '--clear'])).toEqual({ status: 0, out: 'no envelope', err: '' });
  });

  it.each([[['code']], [['security']], [['nope']], [[]], [['spec', '--item', 'a b']], [['spec', '--item', '../x']], [['spec', '--item']], [['audit', '--label', 'x']], [['qa', '--item', 'x', 'extra']], [['docs', '--item', 'a b']], [['release', '--item', 'a b']]])(
    '[AC1] envelope %j is refused with the usage line and writes nothing', (args) => {
      agents();
      const r = orch(['envelope', ...args]);
      expect(r.status).toBe(2);
      expect(r.err).toBe(ENV_USAGE);
      expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
      expect(existsSync(join(root, RUN_FILE))).toBe(false);
    });

  const LIVE = 'is live in this session';
  const OTHER = 'belongs to another session or is unreadable; clear it with: node ';
  const ROWS = ['L', 'foreign', 'unparseable'].flatMap((state) => {
    const refuse = state === 'L' ? LIVE : OTHER;
    return [
      [state, ['spec'], 2, refuse],
      [state, ['plan'], 2, refuse],
      [state, ['docs'], 2, state === 'L' ? 'envelope docs: run FEAT-011 is live in this session; reconcile documentation after a release, not inside a run' : OTHER],
      [state, ['release'], 2, state === 'L' ? 'envelope release: run FEAT-011 is live in this session; cut a release after the run, not inside it' : OTHER],
      [state, ['audit'], 0, state === 'L' ? 'not-installed: live run FEAT-011; audit has no write tool' : 'not-installed: a run file at '],
      state === 'L' ? [state, ['qa'], 0, 'not-installed: live run FEAT-011; qa runs npm test'] : [state, ['qa'], 2, OTHER],
      [state, ['--clear'], 2, 'envelope --clear: a run file exists at '],
    ];
  });
  it.each(ROWS)('[AC1] %s: envelope %j leaves every run file as it was', (state, args, status, text) => {
    const sid = setState(state);
    const before = surface();
    const r = orch(['envelope', ...args], { sid });
    expect(r.status).toBe(status);
    expect(status === 0 ? r.out : r.err).toContain(text);
    expect(surface()).toEqual(before);
    if (state !== 'unparseable') expect(runFile().halt).toBeNull();
  });

  it('[AC1] qa in a live run with no recorded test command is refused', () => {
    setState('L');
    runFileText(JSON.stringify({ ...runFile(), test_command: undefined }));
    const r = orch(['envelope', 'qa']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('records no test command, so Guard 7 grants qa no shell');
    expect(runFile().halt).toBeNull();
  });
});

describe('analyst and ux envelopes [FEAT-032]', () => {
  const validates = (role) => spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', role], { encoding: 'utf8' }).status;
  const skill = (name) => { mkdirSync(join(root, '.claude', 'skills', name), { recursive: true }); writeFileSync(join(root, '.claude', 'skills', name, 'SKILL.md'), '# skill\n'); };
  const NO_SKILLS = 'orchestrate: ORCH_UX_NO_SKILLS: no frontend design skill is installed under .claude/skills/ (impeccable, emil-design-eng, design-taste-frontend); ux has nothing to consume, so its seat stays closed';

  it('[E1] analyst installs a v8 RW envelope scoped to requirements files beside the spec', () => {
    agents([...ROLES, 'analyst']);
    expect(orch(['envelope', 'spec', '--item', 'FEAT-011']).status).toBe(0);
    const specScope = envelope().ops.scope;
    const r = orch(['envelope', 'analyst', '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: analyst envelope at ${ENVELOPE_FILE}`);
    expect(validates('analyst')).toBe(0);
    expect(envelope()).toMatchObject({ v: 8, sys: { ph: 'spec', s: 'FEAT-011', role: 'analyst', tk: 'RW' }, ops: { gate: 'boundary_routed' } });
    expect(specScope[0].endsWith('/**')).toBe(true);
    expect(envelope().ops.scope).toEqual([`${specScope[0]}/*-feat-011-requirements.md`]);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  // PR #385 review: the scope carries the item, so the analyst cannot overwrite another item's requirements file.
  it.each([['FEAT-099', 'feat-099'], ['adhoc', 'adhoc'], ['v1.2_x', 'v1.2_x']])('[E1] analyst --item %s pins the scope to that item\'s requirements file', (item, slug) => {
    agents([...ROLES, 'analyst']);
    expect(orch(['envelope', 'analyst', ...(item === 'adhoc' ? [] : ['--item', item])]).status).toBe(0);
    const [glob] = envelope().ops.scope;
    expect(glob.endsWith(`/**/*-${slug}-requirements.md`)).toBe(true);
    const match = orchestrateModule.matchesSurface;
    expect(match(`${glob.slice(0, glob.indexOf('/**'))}/2026-11-30-${slug}-requirements.md`, [glob])).toBe(true);
    expect(match(`${glob.slice(0, glob.indexOf('/**'))}/2026-11-30-feat-011-requirements.md`, [glob])).toBe(false);
  });

  it.each(['impeccable', 'emil-design-eng', 'design-taste-frontend'])('[E2] ux installs a v8 read-only envelope with no scope when %s is installed', (name) => {
    agents(['ux']);
    skill(name);
    const r = orch(['envelope', 'ux', '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(validates('ux')).toBe(0);
    expect(envelope()).toMatchObject({ v: 8, sys: { ph: 'spec', role: 'ux', tk: 'R' }, ops: { gate: 'boundary_routed' } });
    expect(envelope().ops.scope).toBeUndefined();
  });

  it('[E3] ux is refused with ORCH_UX_NO_SKILLS when no frontend skill is installed, and writes nothing', () => {
    agents(['ux']);
    mkdirSync(join(root, '.claude', 'skills', 'impeccable'), { recursive: true });
    expect(orch(['envelope', 'ux'])).toEqual({ status: 2, out: '', err: NO_SKILLS });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it.each(['analyst', 'ux'])('[E3] %s is refused inside a live run and the run file is untouched', (role) => {
    agents([...ROLES, 'analyst', 'ux']);
    skill('impeccable');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orch(['envelope', role]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(`orchestrate: envelope ${role}: run FEAT-011 is live in this session; ${role} runs from /cc-spec before a run, not inside one`);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it('UX_SKILLS names the FEAT-037 frontend skill stack', async () => {
    const { FRONTEND_SKILLS } = await import('../../lib/installer/frontend-skills.mjs');
    expect(orchestrateModule.UX_SKILLS).toEqual(FRONTEND_SKILLS.map((s) => s.name));
  });

  it('both roles may hand back only boundary_routed and stay outside MODEL_ROLES', () => {
    for (const role of ['analyst', 'ux']) {
      expect(orchestrateModule.MAY_HAND_BACK[role]).toEqual(['boundary_routed']);
      expect(orchestrateModule.MODEL_ROLES).not.toContain(role);
    }
    expect(orchestrateModule.ROLE_ARTIFACTS.analyst.tk).toBe('RW');
    expect(orchestrateModule.ROLE_ARTIFACTS.ux.tk).toBe('R');
  });
});

describe('resume verb [FEAT-055]', () => {
  const THREE_TASKS = `# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, ['src/b.js'])}\n${task(3, ['src/c.js'])}\n## Test List\n`;
  const gitRoot = () => { fixtureGit('init', '-q'); fixtureCommit(); };
  const head = () => fixtureGit('rev-parse', 'HEAD').stdout.trim();
  const snapOf = (line) => line.slice('SNAP_HANDBACK '.length);
  const anchoredSay = (c) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', { sys: { c } })}\n`;
  // A task hand-back as the contract asks: sys.c is the c of the envelope the agent was dispatched with.
  const codePass = () => { expect(orch(['install', 'code']).status).toBe(0); return orch(['handback', 'code'], { input: anchoredSay(envelope().sys.c) }); };
  function built(done, { planText = THREE_TASKS, start = [] } = {}) {
    driveTo('code', { planText, start, prep: gitRoot });
    for (let i = 0; i < done; i++) expect(codePass().status).toBe(0);
  }
  // A halt with role null that lands on no entry; the agents come back so the resumed run can dispatch.
  const haltAgentMissing = () => {
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
  };
  const haltInvalid = () => expect(orch(['handback', 'code'], { input: 'Done.\nSNAP_HANDBACK {"v":3}\n' }).err).toMatch(/^ORCH_HANDBACK_INVALID: /);
  const editRun = (edit) => { const run = runFile(); edit(run); runFileText(JSON.stringify(run, null, 2) + '\n'); };
  // A real commit object that HEAD no longer descends from.
  const droppedCommit = () => { fixtureGit('commit', '-q', '--allow-empty', '-m', 'dropped'); const c = head(); fixtureGit('reset', '-q', 'HEAD~1'); return c; };
  const runBytes = () => (existsSync(join(root, RUN_FILE)) ? readFileSync(join(root, RUN_FILE), 'utf8') : null);
  const resumed = (code, gate, kept, dropped, next) => `run FEAT-011 resumed after ${code} from ${gate}: kept ${kept} record(s), dropped ${dropped}; next: ${next}`;
  const roles = () => runFile().handbacks.map((h) => (h.task ? `${h.role}:${h.task}` : h.role));

  it('RS1 approve records HEAD as each approval\'s commit in a git repository', () => {
    driveTo('code', { prep: gitRoot });
    expect(head()).toMatch(/^[0-9a-f]{40}$/);
    expect(runFile().approvals.spec.commit).toBe(head());
    expect(runFile().approvals.plan.commit).toBe(head());
  });

  it('RS2 approve records a null commit outside a git repository', () => {
    driveTo('code');
    expect(runFile().approvals.spec.commit).toBeNull();
    expect(runFile().approvals.plan.commit).toBeNull();
  });

  it('RS3 handback stores the validated SNAP line verbatim as snap', () => {
    driveTo('code');
    expect(runFile().handbacks[0].snap).toBe(snapOf(handbackLine('spec', 'boundary_routed', { scope: ['docs/specs/**'] })));
    expect(runFile().handbacks[1].snap).toBe(snapOf(handbackLine('plan', 'boundary_routed', { scope: ['docs/plans/**'] })));
    orch(['install', 'code']);
    orch(['handback', 'code'], { input: say('code', 'build_executed') });
    expect(runFile().handbacks[2].snap).toBe(snapOf(handbackLine('code', 'build_executed')));
  });

  it('RS3b an oversized but otherwise valid SNAP halts and is not written into the run file', () => {
    driveTo('code');
    orch(['install', 'code']);
    const big = handbackLine('code', 'build_executed').replace('"pr":""', `"pr":"${'x'.repeat(70 * 1024)}"`);
    expect(big).toContain('xxxx');
    const r = orch(['handback', 'code'], { input: `Done.\n${big}\n` });
    expect(r.err).toMatch(/^ORCH_HANDBACK_INVALID: .*larger than 65536 bytes/);
    const run = runFile();
    expect(run.handbacks.some((h) => h.role === 'code' && h.snap)).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(run))).toBeLessThan(64 * 1024);
  });

  // BUG-079: the hooks' read cap on the run file, and a code SNAP at the 64 KiB cap whose pr is all \" pairs, so its escaped stored copy is about twice that.
  const HOOK_READ_CAP = 10485760;
  const MANY_TASKS = `# Demo Plan\n\n${Array.from({ length: 80 }, (_, i) => task(i + 1, [`src/t${i + 1}.js`])).join('\n')}\n## Test List\n`;
  const runSize = () => statSync(join(root, RUN_FILE)).size;
  function maxSay() {
    const line = handbackLine('code', 'build_executed');
    const room = 64 * 1024 - Buffer.byteLength(snapOf(line));
    return `Done.\n${line.replace('"pr":""', `"pr":"${'\\"'.repeat(Math.floor(room / 2))}"`)}\n`;
  }
  const maxPass = () => { expect(orch(['install', 'code']).status).toBe(0); return orch(['handback', 'code'], { input: maxSay() }); };
  // One real max-size hand-back, then copies of it seeded up to one entry below the bound, so the last ones run through the verb.
  function nearBound() {
    driveTo('code', { planText: MANY_TASKS });
    expect(maxPass().status).toBe(0);
    const entry = runFile().handbacks.at(-1);
    expect(Buffer.byteLength(JSON.stringify(entry.snap))).toBeGreaterThan(120 * 1024);
    const entryBytes = Buffer.byteLength(JSON.stringify(entry, null, 2)) + 8;
    const seeded = Math.floor((RUN_FILE_MAX_BYTES - runSize()) / entryBytes) - 1;
    editRun((run) => {
      const ids = run.tasks.ids.slice(run.tasks.done, run.tasks.done + seeded);
      run.handbacks.push(...ids.map((task) => ({ ...entry, task })));
      run.tasks.done += seeded;
    });
  }

  it('RS3c[BUG-079 AC1] many max-size hand-backs keep the run file under the hooks\' cap until one halts ORCH_RUN_FILE_FULL', () => {
    nearBound();
    let last;
    let accepted = 0;
    for (let i = 0; i < 5; i++) {
      last = maxPass();
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
      expect(runSize()).toBeLessThan(HOOK_READ_CAP);
      if (last.status !== 0) break;
      accepted++;
    }
    expect(accepted).toBeGreaterThanOrEqual(1);
    expect(last.status).toBe(1);
    expect(last.err).toMatch(/^ORCH_RUN_FILE_FULL: /);
  });

  it('RS3d[BUG-079 AC2] the halting hand-back is not recorded and the halt names the size, the bound and the recovery', () => {
    nearBound();
    let before;
    let last;
    for (let i = 0; i < 5; i++) {
      before = runFile().handbacks;
      last = maxPass();
      if (last.status !== 0) break;
    }
    expect(last.status).toBe(1);
    expect(runFile().halt.code).toBe('ORCH_RUN_FILE_FULL');
    expect(last.err).toMatch(/^ORCH_RUN_FILE_FULL: the run file would be \d+ bytes with this code hand-back, over the 8388608-byte bound that keeps it readable by the hooks; end, then start with a smaller plan$/);
    expect(Number(last.err.match(/would be (\d+) bytes/)[1])).toBeGreaterThan(RUN_FILE_MAX_BYTES);
    expect(runFile().handbacks).toEqual(before);
    expect(runSize()).toBeLessThanOrEqual(HOOK_READ_CAP);
  });

  it('RS3e[BUG-079 AC4] the run file bound sits at least 1 MiB below both hooks\' read cap', () => {
    for (const hook of ['.claude/hooks/pre-tool-use.mjs', 'project-template/.claude/hooks/pre-tool-use.mjs']) {
      const cap = Number(readFileSync(join(REPO_ROOT, hook), 'utf8').match(/^const BAND_ENVELOPE_MAX_BYTES = (\d+);$/m)[1]);
      expect(RUN_FILE_MAX_BYTES).toBeLessThanOrEqual(cap - 1024 * 1024);
    }
  });

  // Entry acceptance criteria.
  it('RS4[AC1] a conflict on task 2 of 3 keeps both approvals and re-dispatches task 2', () => {
    built(2);
    expect(orch(['handback', 'code'], { input: anchoredSay(head()) }).err).toMatch(/^ORCH_HANDBACK_CONFLICT: /);
    const approvals = JSON.stringify(runFile().approvals);
    const r = orch(['resume']);
    expect(r).toEqual({ status: 0, out: resumed('ORCH_HANDBACK_CONFLICT', 'define_approved', 5, 1, 'install code (task 2 of 3)'), err: '' });
    expect(JSON.stringify(runFile().approvals)).toBe(approvals);
    expect(runFile()).toMatchObject({ halt: null, role: null, gate: 'define_approved', tasks: { done: 1 } });
    expect(roles()).toEqual(['spec', 'plan', 'code:Task 1']);
    expect(JSON.parse(orch(['install', 'code', '--check']).out).ops.scope).toEqual(['src/b.js', PLAN]);
  });

  it('RS5 [AC1] a halt with code dispatched on task 2 keeps both approvals and re-dispatches task 2', () => {
    built(1);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    expect(runFile().role).toBe('code');
    expect(orch(['resume']).out).toBe(resumed('ORCH_HANDBACK_INVALID', 'define_approved', 5, 0, 'install code (task 2 of 3)'));
    expect(runFile()).toMatchObject({ halt: null, role: null, tasks: { done: 1 } });
    expect(JSON.parse(orch(['install', 'code', '--check']).out).ops.scope).toEqual(['src/b.js', PLAN]);
  });

  it.each([
    ['spec', 'install plan', 'boundary_routed', 2],
    ['plan', 'install code (task 1 of 2)', 'define_approved', 4],
  ])('RS6 [AC1] a conflict on the approved %s keeps its entry and continues with %s', (kind, next, gate, kept) => {
    driveTo(kind === 'spec' ? 'plan' : 'code', { prep: gitRoot });
    expect(orch(['handback', kind], { input: say(kind, 'boundary_routed') }).err).toMatch(/^ORCH_HANDBACK_CONFLICT: /);
    const approvals = JSON.stringify(runFile().approvals);
    expect(orch(['resume']).out).toBe(resumed('ORCH_HANDBACK_CONFLICT', gate, kept, 0, next));
    expect(runFile().gate).toBe(gate);
    expect(roles().at(-1)).toBe(kind);
    expect(JSON.stringify(runFile().approvals)).toBe(approvals);
    expect(orch(['install', kind === 'spec' ? 'plan' : 'code', '--check']).status).toBe(0);
  });

  it.each([
    ['spec', () => writeFileSync(join(root, SPEC), '# Demo spec, revised\n')],
    ['plan', () => plan(THREE_TASKS.replace('thing 2', 'thing two'))],
  ])('RS7 [AC2] an edited approved %s refuses ORCH_APPROVED_DOC_CHANGED and writes nothing', (kind, edit) => {
    built(1);
    haltAgentMissing();
    edit();
    const before = runBytes();
    const env = envelopeText();
    const r = orch(['resume']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(new RegExp(`^orchestrate: ORCH_APPROVED_DOC_CHANGED: ${kind} `));
    expect(r.err.endsWith('; recover with end, then start')).toBe(true);
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  it('RS8 [AC2] a ticked plan checkbox is not a change: the resume succeeds', () => {
    built(1);
    haltAgentMissing();
    plan(THREE_TASKS.replace('- [ ] **Step 1', '- [X] **Step 1'));
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().halt).toBeNull();
  });

  it('RS9 [AC3] start in the run\'s own session still refuses ORCH_RUN_ACTIVE on a halted run', () => {
    built(1);
    haltAgentMissing();
    const before = runBytes();
    expect(orch(['start', 'FEAT-011'])).toMatchObject({ status: 1, err: 'ORCH_RUN_ACTIVE: run FEAT-011 is live in this session; end it first' });
    expect(runBytes()).toBe(before);
  });

  it('RS10 [AC3] end on a resumed and re-halted run prints the record and removes every run file', () => {
    built(1);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    mkdirSync(join(root, HANDBACK_DIR), { recursive: true });
    writeFileSync(join(root, HANDBACK_DIR, 'code-2.txt'), 'x');
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, REVIEW_DIR, 'spec-1.md'), 'x');
    const r = orch(['end']);
    expect(r.status).toBe(0);
    const record = JSON.parse(r.out);
    expect(record).toMatchObject({ item: 'FEAT-011', halt: { code: 'ORCH_HANDBACK_INVALID' } });
    expect(record.resumes).toHaveLength(1);
    expect(record.resumes[0].halt.code).toBe('ORCH_AGENT_MISSING');
    for (const f of [RUN_FILE, ENVELOPE_FILE, HANDBACK_DIR, REVIEW_DIR]) expect(existsSync(join(root, f))).toBe(false);
  });

  // Issue #185's validation.
  it.each([
    ['a corrupted snap on task 2', 3, (h) => { h.snap = '{"v":3}'; }, 1, 5, 1, 'install code (task 2 of 3)'],
    ['a corrupted snap on task 1', 2, (h) => { h.snap = '{"v":3}'; }, 0, 4, 2, 'install code (task 1 of 3)'],
    ['a task entry with no snap (written before FEAT-055)', 3, (h) => { delete h.snap; }, 1, 5, 1, 'install code (task 2 of 3)'],
  ])('RS11 [AC4] %s cuts the sequence there', (_, index, edit, done, kept, dropped, next) => {
    built(2);
    haltAgentMissing();
    editRun((run) => edit(run.handbacks[index]));
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', kept, dropped, next));
    expect(runFile().tasks.done).toBe(done);
    expect(runFile().resumes[0]).toMatchObject({ kept, dropped });
  });

  it.each([
    ['a stored scope of ["**"]', (env) => ({ ...env, ops: { ...env.ops, scope: ['**'] } })],
    ['a stored ops.f path outside the task', (env) => ({ ...env, ops: { ...env.ops, f: ['../x:M'] } })],
  ])('RS21 [BUG-075 AC12] %s on task 2 cuts the sequence there', (_, edit) => {
    built(2);
    haltAgentMissing();
    editRun((run) => { run.handbacks[3].snap = JSON.stringify(edit(JSON.parse(run.handbacks[3].snap))); });
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 5, 1, 'install code (task 2 of 3)'));
    expect(runFile().tasks.done).toBe(1);
  });

  it('RS12 [AC5] a task entry whose sys.c HEAD does not descend from is cut', () => {
    built(0);
    expect(orch(['install', 'code']).status).toBe(0);
    const c = droppedCommit();
    expect(orch(['handback', 'code'], { input: anchoredSay(c) }).status).toBe(0);
    haltAgentMissing();
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 4, 1, 'install code (task 1 of 3)'));
    expect(runFile().tasks.done).toBe(0);
  });

  it('RS13 [AC5] a task entry whose sys.c is the c of the envelope install code wrote is kept', () => {
    built(0);
    expect(orch(['install', 'code']).status).toBe(0);
    const c = envelope().sys.c;
    expect(c).toBe(head());
    expect(orch(['handback', 'code'], { input: anchoredSay(c) }).status).toBe(0);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().tasks.done).toBe(1);
    expect(JSON.parse(runFile().handbacks[2].snap).sys.c).toBe(c);
  });

  it('RS14 [AC5] HEAD reset to before the plan approval\'s commit refuses ORCH_RESUME_HISTORY_REWRITTEN', () => {
    driveTo('plan', { prep: gitRoot });
    const base = head();
    fixtureGit('commit', '-q', '--allow-empty', '-m', 'later');
    const later = head();
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).status).toBe(0);
    expect(runFile().approvals.plan.commit).toBe(later);
    haltAgentMissing();
    fixtureGit('reset', '-q', 'HEAD~1');
    const before = runBytes();
    const env = envelopeText();
    expect(orch(['resume'])).toMatchObject({
      status: 2,
      err: `orchestrate: ORCH_RESUME_HISTORY_REWRITTEN: HEAD ${base} does not descend from the plan approval's commit ${later}; recover with end, then start`,
    });
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  // Anything after the gate is redone.
  it('RS15 [AC6] a Verify halt keeps every task, drops every audit and fix entry, and redoes Verify', () => {
    built(2, { planText: TWO_TASKS, start: ['--audit-rounds', '1'] });
    const returned = auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']);
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: returned }).status).toBe(0);
    orch(['install', 'code']);
    expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: returned }).err).toMatch(/^ORCH_AUDIT_RETURN: /);
    expect(orch(['resume']).out).toBe(resumed('ORCH_AUDIT_RETURN', 'build_executed', 6, 3, 'install audit'));
    expect(runFile()).toMatchObject({ gate: 'build_executed', tasks: { done: 2 } });
    expect(roles()).toEqual(['spec', 'plan', 'code:Task 1', 'code:Task 2']);
    expect(orch(['install', 'audit', '--check']).status).toBe(0);
  });

  it('RS16 [AC6] a Define halt after the spec approval drops the plan entry and its loop and redoes the plan', () => {
    driveTo('plan', { prep: gitRoot });
    plan('# Plan\n\nNo tasks here.\n');
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).err).toMatch(/^ORCH_EMPTY_SCOPE: /);
    expect(orch(['resume']).out).toBe(resumed('ORCH_EMPTY_SCOPE', 'boundary_routed', 2, 1, 'install plan'));
    expect(runFile()).toMatchObject({ gate: 'boundary_routed', approvals: { plan: null } });
    expect(roles()).toEqual(['spec']);
    expect(Object.keys(runFile().review)).toEqual(['spec']);
    expect(orch(['install', 'plan', '--check']).status).toBe(0);
  });

  // Refusals write nothing.
  it.each([
    ['an argument after resume', () => {}, ['resume', 'now'], 'sess-1', 'orchestrate: usage: orchestrate.mjs resume'],
    ['ORCH_RESUME_NO_RUN with no run file', () => rmSync(join(root, RUN_FILE)), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_RUN: '],
    ['ORCH_RESUME_NO_RUN with an invalid run file', () => runFileText('{"v":1}\n'), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_RUN: '],
    ['ORCH_RESUME_NOT_HALTED', () => editRun((r) => { r.halt = null; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_NOT_HALTED: run FEAT-011 is not halted; continue with install code'],
    ['ORCH_NO_SESSION_ID with no id', () => {}, ['resume'], null, 'orchestrate: ORCH_NO_SESSION_ID: '],
    ['ORCH_NO_SESSION_ID with an empty id', () => {}, ['resume'], '', 'orchestrate: ORCH_NO_SESSION_ID: '],
    ['ORCH_RESUME_NO_GATE', () => editRun((r) => { r.approvals = { spec: null, plan: null }; }), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_GATE: '],
    ['ORCH_APPROVAL_UNHASHED', () => editRun((r) => { delete r.approvals.spec.sha256; }), ['resume'], 'sess-1', 'orchestrate: ORCH_APPROVAL_UNHASHED: '],
    ['ORCH_RESUME_UNANCHORED with no commit', () => editRun((r) => { delete r.approvals.plan.commit; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the plan approval records no commit'],
    ['ORCH_RESUME_UNANCHORED with a null commit', () => editRun((r) => { r.approvals.spec.commit = null; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the spec approval records a null commit'],
    ['ORCH_RESUME_UNANCHORED when git cannot answer', () => editRun((r) => { r.approvals.plan.commit = 'f'.repeat(40); }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the plan approval commit '],
    ['ORCH_APPROVED_DOC_CHANGED', () => writeFileSync(join(root, SPEC), '# Changed\n'), ['resume'], 'sess-1', 'orchestrate: ORCH_APPROVED_DOC_CHANGED: spec '],
    ['ORCH_RESUME_HISTORY_REWRITTEN', () => { const c = droppedCommit(); editRun((r) => { r.approvals.plan.commit = c; }); }, ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_HISTORY_REWRITTEN: '],
  ])('RS17 [AC7] %s refuses with exit 2 and writes nothing', (_, setup, args, sid, prefix) => {
    built(1);
    haltAgentMissing();
    setup();
    const before = runBytes();
    const env = envelopeText();
    const r = orch(args, { sid });
    expect(r.status).toBe(2);
    expect(r.err.startsWith(prefix)).toBe(true);
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  // The record.
  it('RS18 [AC8] a resume records itself, binds the caller\'s session and removes the envelope', () => {
    built(1);
    haltAgentMissing();
    const halt = runFile().halt;
    expect(orch(['resume'], { sid: 'sess-2' }).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 5, 0, 'install code (task 2 of 3)'));
    expect(runFile().session_id).toBe('sess-2');
    expect(runFile().resumes).toEqual([{ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), halt, kept: 5, dropped: 0 }]);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(orch(['install', 'code', '--check'], { sid: 'sess-2' }).status).toBe(0);
    expect(orch(['install', 'code', '--check']).err).toBe('orchestrate: run FEAT-011 belongs to another session; end it, or start to replace it');
  });

  it('RS19 [AC8] a second halt after a resume is resumed again and appends its own entry', () => {
    built(1);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().resumes.map((x) => x.halt.code)).toEqual(['ORCH_AGENT_MISSING', 'ORCH_HANDBACK_INVALID']);
  });

  it('RS20 [AC8] isValidRun accepts a run file with or without the new fields', () => {
    const base = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };
    expect(isValidRun(base)).toBe(true);
    expect(isValidRun({
      ...base,
      resumes: [{ at: 'x', halt: { code: 'C', reason: 'r', at: 'x' }, kept: 2, dropped: 0 }],
      handbacks: [{ role: 'spec', gate: 'boundary_routed', at: 'x', snap: '{}' }],
      approvals: { spec: { at: 'x', by: 'b', path: SPEC, sha256: 'a'.repeat(64), commit: null }, plan: null },
    })).toBe(true);
  });
});

// FEAT-053 helpers, shared by the three role-model describes below.
const DEFAULT_SEGMENT = 'spec=opus, plan=opus, code=sonnet, audit=opus, security=opus, qa=haiku, define-review=opus';
const DEFAULT_MAP = { spec: 'opus', plan: 'opus', code: 'sonnet', audit: 'opus', security: 'opus', qa: 'haiku', 'define-review': 'opus' };
const claudeMd = (text) => writeFileSync(join(root, 'CLAUDE.md'), `# P\n\n${text}`);
const roleModels = (value) => claudeMd(`- Role models: ${value}\n`);
// A driveTo prep: the reviewer's profile and the opt-in line, written before start reads them.
const configured = (value = 'default') => () => { agents(['define-review']); roleModels(value); };
const startConfigured = (value = 'default', sid = 'sess-1') => { agents(); configured(value)(); return orch(['start', 'FEAT-011'], { sid }); };
const lastLine = (out) => out.split('\n').at(-1);
const RUN_OK = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };

describe('role models at start [FEAT-053]', () => {
  const { 'define-review': _reviewer, ...six } = DEFAULT_MAP;
  const modelsFile = (models) => runFileText(JSON.stringify({ ...runFile(), models }));

  it('S1 default records the shipped defaults and ends the start line with the role models segment', () => {
    const r = startConfigured();
    expect(r.status).toBe(0);
    expect(r.out.endsWith(`${SEC_NONE}; role models: ${DEFAULT_SEGMENT}`)).toBe(true);
    expect(runFile().models).toEqual(DEFAULT_MAP);
  });

  it.each(['default, qa=sonnet', 'qa=sonnet, default', '  default ,qa=sonnet  '])('S2 a role=model token overrides default whatever its order: %j', (value) => {
    expect(startConfigured(value).status).toBe(0);
    expect(runFile().models).toEqual({ ...DEFAULT_MAP, qa: 'sonnet' });
  });

  it('S3 a partial configuration leaves every other role inherit', () => {
    const r = startConfigured('code=sonnet');
    expect(r.out.endsWith('; role models: spec=inherit, plan=inherit, code=sonnet, audit=inherit, security=inherit, qa=inherit, define-review=inherit')).toBe(true);
    expect(r.out).not.toContain('; note:');
  });

  it('S4 default resolves a home profile without default-model: to inherit', () => {
    agents();
    rmSync(join(root, '.claude', 'agents', 'qa.md'));
    mkdirSync(join(home, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(home, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: home\n---\nhome\n');
    configured()();
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().models.qa).toBe('inherit');
    expect(r.out).toContain('qa=inherit');
  });

  it.each([
    ['audit=sonnet, code=sonnet', '; note: audit and code share sonnet'],
    ['audit=inherit, code=inherit', ''],
  ])('S5 %j notes a shared model only for a non-inherit alias', (value, note) => {
    const r = startConfigured(value);
    expect(r.status).toBe(0);
    expect(r.out.endsWith(note || 'define-review=inherit')).toBe(true);
    if (note === '') expect(r.out).not.toContain('; note:');
  });

  it.each([
    ['an unknown role', '- Role models: default, coder=opus\n', 'unknown role "coder" in "coder=opus"; the roles are spec, plan, code, audit, security, qa, define-review'],
    ['a model outside the allow-list', '- Role models: qa=gpt\n', 'model "gpt" in "qa=gpt" is not one of opus, sonnet, haiku, inherit'],
    ['a role set twice', '- Role models: qa=opus, qa=haiku\n', 'role "qa" is set twice'],
    ['an empty token', '- Role models: default,,qa=opus\n', 'empty token in "- Role models: default,,qa=opus"'],
    ['default twice', '- Role models: default, default\n', '"default" appears twice'],
    ['a bare role', '- Role models: qa\n', 'token "qa" is neither default nor <role>=<model>'],
    ['two lines', '- Role models: default\n- Role models: qa=haiku\n', 'CLAUDE.md has 2 "- Role models:" lines; keep one'],
    ['a line with no value', '- Role models:\n', '"- Role models:" has no value; write default or <role>=<model> tokens'],
  ])('S6 %s halts ORCH_ROLE_MODELS_INVALID and writes no run file', (_name, claudeText, reason) => {
    agents();
    agents(['define-review']);
    claudeMd(claudeText);
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_ROLE_MODELS_INVALID: ${reason}`);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('S7 default with a profile default-model outside the allow-list halts naming the path and the value', () => {
    agents();
    writeFileSync(join(root, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: fixture\ndefault-model: gpt\n---\nfixture\n');
    configured()();
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_ROLE_MODELS_INVALID: ${join(root, '.claude', 'agents', 'qa.md')} sets default-model: gpt, not one of opus, sonnet, haiku, inherit`);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('S8 a malformed line leaves another session\'s run file as it was', () => {
    agents();
    expect(orch(['start', 'FEAT-011'], { sid: 'sess-0' }).status).toBe(0);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    roleModels('qa=gpt');
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_ROLE_MODELS_INVALID')).toBe(true);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it.each([['no CLAUDE.md', null], ['a CLAUDE.md without the line', '- Specs: docs/specs\n- Plans: docs/plans\n']])('S9 with %s start records no models and prints no role models segment', (_name, text) => {
    agents();
    if (text !== null) claudeMd(text);
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('role models');
    expect(runFile()).not.toHaveProperty('models');
    expect(runFile()).not.toHaveProperty('dispatch_model');
  });

  it('S10 isValidRun accepts a run without models and with a valid models, dispatch_model and fix.model', () => {
    expect(isValidRun(RUN_OK)).toBe(true);
    expect(isValidRun({ ...RUN_OK, models: DEFAULT_MAP, dispatch_model: 'inherit', handbacks: [{ role: 'audit', fix: { round: 1, model: 'opus' } }] })).toBe(true);
  });

  it.each([
    ['models without define-review', { ...RUN_OK, models: six }],
    ['models with an extra role', { ...RUN_OK, models: { ...DEFAULT_MAP, review: 'opus' } }],
    ['a models value outside the allow-list', { ...RUN_OK, models: { ...DEFAULT_MAP, qa: 'gpt' } }],
    ['models as an array', { ...RUN_OK, models: [] }],
    ['a dispatch_model outside the allow-list', { ...RUN_OK, dispatch_model: 'gpt' }],
    ['a fix.model outside the allow-list', { ...RUN_OK, handbacks: [{ role: 'audit', fix: { round: 1, model: 'gpt' } }] }],
  ])('S11 isValidRun rejects %s', (_name, run) => {
    expect(isValidRun(run)).toBe(false);
  });

  it('S12 a run file edited to models.qa gpt halts ORCH_RUN_INVALID', () => {
    expect(startConfigured().status).toBe(0);
    modelsFile({ ...DEFAULT_MAP, qa: 'gpt' });
    const r = orch(['install', 'spec', '--check']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('S13 the allow-list and the role set are exported constants', () => {
    expect(orchestrateModule.MODEL_ALIASES).toEqual(['opus', 'sonnet', 'haiku', 'inherit']);
    expect(orchestrateModule.MODEL_ROLES).toEqual(['spec', 'plan', 'code', 'audit', 'security', 'qa', 'define-review']);
  });
});

describe('role models at dispatch [FEAT-053]', () => {
  it('D1 install --check prints model: last and writes nothing; install records dispatch_model; handback copies it into the entry', () => {
    driveTo('spec', { prep: configured() });
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const check = orch(['install', 'spec', '--check']);
    expect(check.status).toBe(0);
    expect(lastLine(check.out)).toBe('model: opus');
    expect(JSON.parse(check.out.split('\n')[0]).sys.role).toBe('spec');
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    const installed = orch(['install', 'spec']);
    expect(installed.out).toBe(check.out);
    expect(runFile().dispatch_model).toBe('opus');
    const back = orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expect(back.status).toBe(0);
    expect(back.out).toBe('spec handed back boundary_routed');
    expect(runFile().handbacks[0].model).toBe('opus');
  });

  it('D2 every role dispatches on its configured model and each entry records it', () => {
    driveTo('security', { prep: configured() });
    expect(runFile().handbacks.map((h) => h.model)).toEqual(['opus', 'opus', 'sonnet', 'sonnet', 'opus']);
    expect(lastLine(orch(['install', 'security', '--check']).out)).toBe('model: opus');
    expect(securityPass().status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe('opus');
    expect(lastLine(orch(['install', 'qa', '--check']).out)).toBe('model: haiku');
    orch(['install', 'qa']);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe('haiku');
  });

  it('D3 a role=model token overrides default at dispatch', () => {
    driveTo('code', { prep: configured('default, code=haiku') });
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe('model: haiku');
  });

  it('D4 an uncovered role prints model: inherit, and the run records inherit', () => {
    driveTo('spec', { prep: configured('code=sonnet') });
    expect(lastLine(orch(['install', 'spec', '--check']).out)).toBe('model: inherit');
    orch(['install', 'spec']);
    expect(runFile().dispatch_model).toBe('inherit');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expect(runFile().handbacks[0].model).toBe('inherit');
  });

  it('D5 review --round names the define-review model and the OPEN line the author\'s model', () => {
    driveTo('spec', { prep: configured('default, spec=sonnet') });
    orch(['install', 'spec']);
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(`review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}; model opus`);
    const r1 = writeReview('spec', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record']).out).toBe(`review spec round 1: OPEN 1; revise ${SPEC} sha256 ${sha(SPEC)} from ${reviewPath('spec', 1)} sha256 ${r1}; model sonnet`);
  });

  it('D6 without the line no install, handback or review output carries model text and no record holds a model', () => {
    driveTo('spec');
    expect(orch(['install', 'spec', '--check']).out).not.toContain('model');
    orch(['install', 'spec']);
    expect(orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') }).out).toBe('spec handed back boundary_routed');
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(`review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}`);
    expect(runFile()).not.toHaveProperty('models');
    expect(runFile()).not.toHaveProperty('dispatch_model');
    expect(runFile().handbacks[0]).not.toHaveProperty('model');
  });
});

describe('escalation on repeated returns [FEAT-053]', () => {
  const returned = (...findings) => auditReport('VERDICT: RETURN', findings);
  const pass = (input) => { orch(['install', 'audit']); return orch(['handback', 'audit'], { input }); };
  const fixPass = () => { orch(['install', 'code']); return orch(['handback', 'code'], { input: say('code', 'build_executed') }); };
  const BLOCKER_A = '- [blocker] src/a.js:10 — breaks AC1';
  const MAJOR_B = '- [major] src/b.js:2 — misses an edge';
  const lastFix = () => runFile().handbacks.at(-1).fix;
  const ESCALATED = '; model opus (escalated: Task 1 returned twice)';

  it.each([['default', 'sonnet'], ['code=sonnet', 'sonnet'], ['default, code=opus', 'opus']])('E1 with %j a second return of Task 1 dispatches its fix on opus and records why', (value, first) => {
    driveTo('audit', { prep: configured(value) });
    const r1 = pass(returned(BLOCKER_A));
    expect(r1.status).toBe(0);
    expect(r1.out.endsWith(`; model ${first}`)).toBe(true);
    expect(lastFix()).toMatchObject({ round: 1, tasks: ['Task 1'], model: first });
    expect(lastFix()).not.toHaveProperty('escalated');
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe(`model: ${first}`);
    const f1 = fixPass();
    expect(f1.status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe(first);
    const r2 = pass(returned(BLOCKER_A));
    expect(r2.status).toBe(0);
    expect(r2.out.endsWith(ESCALATED)).toBe(true);
    expect(lastFix()).toEqual({ round: 2, files: ['src/a.js'], review: '.conductor/handback/audit-2.txt', sha256: expect.any(String), tasks: ['Task 1'], model: 'opus', escalated: ['Task 1'] });
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe('model: opus');
    expect(fixPass().status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe('opus');
    expect(runFile().dispatch_model).toBe('opus');
  });

  it('E2 a second return naming only new tasks keeps the code model', () => {
    driveTo('audit', { prep: configured() });
    pass(returned(BLOCKER_A));
    fixPass();
    const r = pass(returned(MAJOR_B));
    expect(r.out.endsWith('; model sonnet')).toBe(true);
    expect(lastFix()).toMatchObject({ round: 2, tasks: ['Task 2'], model: 'sonnet' });
    expect(lastFix()).not.toHaveProperty('escalated');
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe('model: sonnet');
  });

  it('E3 a path listed by two tasks returns both, and a later return of either escalates only the shared one', () => {
    driveTo('audit', { prep: configured(), planText: `# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, ['src/a.js', 'src/b.js'])}\n## Test List\n` });
    pass(returned(BLOCKER_A));
    expect(lastFix().tasks).toEqual(['Task 1', 'Task 2']);
    fixPass();
    const r = pass(returned(MAJOR_B));
    expect(lastFix()).toMatchObject({ tasks: ['Task 2'], model: 'opus', escalated: ['Task 2'] });
    expect(r.out.endsWith('; model opus (escalated: Task 2 returned twice)')).toBe(true);
  });

  it('E4 a hand-edited fix.model halts the next verb ORCH_RUN_INVALID', () => {
    driveTo('audit', { prep: configured() });
    pass(returned(BLOCKER_A));
    const run = runFile();
    run.handbacks.at(-1).fix.model = 'gpt';
    runFileText(JSON.stringify(run));
    const r = orch(['install', 'code', '--check']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('E5 at --audit-rounds 1 a second return of the same task halts ORCH_AUDIT_RETURN and records no fix', () => {
    driveTo('audit', { start: ['--audit-rounds', '1'], prep: configured() });
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    expect(lastFix()).toMatchObject({ tasks: ['Task 1'], model: 'sonnet' });
    fixPass();
    const r = pass(returned(BLOCKER_A));
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_AUDIT_RETURN: ')).toBe(true);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 2 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
    expect(runFile().halt.code).toBe('ORCH_AUDIT_RETURN');
  });

  it('E6 without the line two returns of the same task record no model, tasks or escalated', () => {
    driveTo('audit');
    const r1 = pass(returned(BLOCKER_A));
    fixPass();
    const r2 = pass(returned(BLOCKER_A));
    for (const r of [r1, r2]) {
      expect(r.status).toBe(0);
      expect(r.out).not.toContain('; model');
    }
    for (const h of runFile().handbacks.filter((e) => e.role === 'audit' && e.fix)) expect(Object.keys(h.fix).sort()).toEqual(['files', 'review', 'round', 'sha256']);
    expect(orch(['install', 'code', '--check']).out.split('\n')).toHaveLength(2);
    const text = JSON.stringify(runFile());
    for (const key of ['"model"', '"models"', '"dispatch_model"']) expect(text).not.toContain(key);
  });

  it('E7 resume keeps the recorded models', () => {
    driveTo('code', { prep: () => { configured()(); fixtureGit('init', '-q'); fixtureCommit(); } });
    const { models } = runFile();
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().models).toEqual(models);
    expect(runFile().halt).toBeNull();
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe('model: sonnet');
  });
});

describe('unattended mode [FEAT-054]', () => {
  const DELEGATE_DIR = '.conductor/delegate';
  const runBytes = () => (existsSync(join(root, RUN_FILE)) ? readFileSync(join(root, RUN_FILE), 'utf8') : null);
  // A Define hand-back that names its document in ops.f, as the dispatch table asks of spec and plan.
  const docSay = (role, doc) => say(role, 'boundary_routed').replace('"f":[]', `"f":[${JSON.stringify(`${doc}:C`)}]`);
  const putSpec = () => { mkdirSync(dirname(join(root, SPEC)), { recursive: true }); writeFileSync(join(root, SPEC), '# Demo spec\n'); };
  const report = (label, hash, verdict = 'APPROVE', findings = []) => ['Checked.', ...findings, `REVIEWED ${label} sha256 ${hash}`, `VERDICT: ${verdict}`, ''].join('\n');
  const putReport = (kind, text) => { mkdirSync(join(root, DELEGATE_DIR), { recursive: true }); writeFileSync(join(root, DELEGATE_DIR, `${kind}.md`), text); };
  // docOf is the file-level helper: SPEC for spec, PLAN for plan.
  const delegateDoc = (kind, text) => { putReport(kind, text ?? report(kind, sha(docOf(kind)))); return orch(['delegate', kind, docOf(kind), sha(docOf(kind))]); };
  // An unattended run at the spec approval: spec handed back naming its document, the loop closed.
  function atSpec({ start = ['--unattended'], loop = true } = {}) {
    agents();
    plan(TWO_TASKS);
    expect(orch(['start', 'FEAT-011', ...start]).status).toBe(0);
    putSpec();
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: docSay('spec', SPEC) }).status).toBe(0);
    if (loop) expect(skipLoop('spec').status).toBe(0);
  }
  function atPlan(opts) {
    atSpec(opts);
    expect(delegateDoc('spec').status).toBe(0);
    expect(orch(['install', 'plan']).status).toBe(0);
    expect(orch(['handback', 'plan'], { input: docSay('plan', PLAN) }).status).toBe(0);
    expect(skipLoop('plan').status).toBe(0);
  }
  // Through an approving security seat with owner approvals: the delegated build review is next.
  function atBuild() {
    driveTo('qa', { start: ['--unattended'] });
    expect(nextStep(runFile())).toEqual({ await: 'build' });
  }
  const buildReport = (verdict = 'APPROVE', findings = []) => report('build plan', runFile().approvals.plan.sha256, verdict, findings);

  it('U1 [AC2a] start --unattended records unattended true and mode auto, and its stdout ends with the unattended segment', () => {
    agents();
    const r = orch(['start', 'FEAT-011', '--unattended']);
    expect(r.status).toBe(0);
    expect(r.out.endsWith('; unattended: delegated review at spec, plan and build')).toBe(true);
    expect(runFile()).toMatchObject({ unattended: true, mode: 'auto' });
    expect('delegated' in runFile()).toBe(false);
  });

  it('U2 [AC2a] --auto --unattended is accepted and --unattended twice refuses START_USAGE', () => {
    agents();
    expect(orch(['start', 'FEAT-011', '--auto', '--unattended']).status).toBe(0);
    expect(runFile().mode).toBe('auto');
    orch(['end', '--abandon']);
    const r = orch(['start', 'FEAT-011', '--unattended', '--unattended']);
    expect(r).toMatchObject({ status: 2, err: START_USAGE });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('U3 [AC1a] start without the flag writes no unattended and no delegated field and no unattended segment', () => {
    agents();
    const r = orch(['start', 'FEAT-011']);
    expect(r.out).not.toContain('unattended');
    expect('unattended' in runFile()).toBe(false);
    expect('delegated' in runFile()).toBe(false);
    expect(runFile().mode).toBe('step');
  });

  it('U4 [AC4a] start --unattended with a live run in this session refuses ORCH_RUN_ACTIVE and leaves the run file unchanged', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const before = runBytes();
    expect(orch(['start', 'FEAT-011', '--unattended'])).toMatchObject({ status: 1, err: 'ORCH_RUN_ACTIVE: run FEAT-011 is live in this session; end it first' });
    expect(runBytes()).toBe(before);
  });

  it.each([
    ['unattended "yes"', (r) => ({ ...r, unattended: 'yes' })],
    ['unattended false', (r) => ({ ...r, unattended: false })],
    ['unattended true with mode step', (r) => ({ ...r, mode: 'step' })],
    ['unattended true with no security object', (r) => { const { security, ...rest } = r; return rest; }],
    ['a delegated array', (r) => ({ ...r, delegated: [] })],
    ['a delegated key outside spec, plan, build', (r) => ({ ...r, delegated: { qa: { verdict: 'APPROVE' } } })],
    ['a delegated verdict outside the four', (r) => ({ ...r, delegated: { spec: { verdict: 'MAYBE' } } })],
    ['a delegated outcome that is not an object', (r) => ({ ...r, delegated: { spec: 'APPROVE' } })],
  ])('U5 [AC4c] isValidRun rejects %s', (_name, edit) => {
    agents();
    orch(['start', 'FEAT-011', '--unattended']);
    expect(isValidRun(edit(runFile()))).toBe(false);
  });

  it('U6 [AC4c] isValidRun accepts an unattended run, each delegated verdict, and an attended run without either field', () => {
    agents();
    orch(['start', 'FEAT-011', '--unattended']);
    expect(isValidRun(runFile())).toBe(true);
    for (const v of ['APPROVE', 'RETURN', 'ESCALATE', 'UNPARSED']) expect(isValidRun({ ...runFile(), delegated: { spec: { verdict: v } } })).toBe(true);
    expect(isValidRun({ ...runFile(), delegated: {} })).toBe(true);
    orch(['end']);
    orch(['start', 'FEAT-011']);
    expect(isValidRun(runFile())).toBe(true);
  });

  it('U7 [AC6] start, a replacing start and end clear .conductor/delegate/', () => {
    agents();
    putReport('spec', 'x\n');
    expect(orch(['start', 'FEAT-011', '--unattended']).status).toBe(0);
    expect(existsSync(join(root, DELEGATE_DIR))).toBe(false);
    putReport('spec', 'x\n');
    orch(['end', '--abandon']);
    expect(existsSync(join(root, DELEGATE_DIR))).toBe(false);
    orch(['start', 'FEAT-011', '--unattended'], { sid: 'sess-2' });
    putReport('spec', 'x\n');
    expect(orch(['start', 'FEAT-011', '--unattended']).out.startsWith('replaced the stale run FEAT-011')).toBe(true);
    expect(existsSync(join(root, DELEGATE_DIR))).toBe(false);
  });

  it('U8 [AC6] install <role> --unattended and approve <kind> <doc> <sha256> --unattended leave unattended absent', () => {
    agents();
    plan(TWO_TASKS);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(orch(['install', 'spec', '--unattended']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') }).status).toBe(0);
    skipLoop('spec');
    expect(orch([...approveArgs('spec'), '--unattended']).status).toBe(0);
    expect('unattended' in runFile()).toBe(false);
    expect(runFile().mode).toBe('step');
  });

  const SEC = { threshold: 'high', dependency: 'disabled', base: null, audit_command: null, scan_command: 'node s.mjs none high' };
  const verified = (seat, extra = {}) => ({
    ...blank, gate: 'build_executed', approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 }, mode: 'auto', security: SEC,
    handbacks: [...hb('spec', 'plan', 'code'), { role: 'audit', verdict: 'APPROVE', round: 1 }, ...(seat ? [{ role: 'security', security: { verdict: seat } }] : [])],
    ...extra,
  });

  it.each([
    ['an attended run after an approving seat dispatches qa', verified('APPROVE'), { role: 'qa' }],
    ['an unattended run after an approving seat awaits the delegated build review', verified('APPROVE', { unattended: true }), { await: 'build' }],
    ['an approving delegated build review dispatches qa', verified('APPROVE', { unattended: true, delegated: { build: { verdict: 'APPROVE' } } }), { role: 'qa' }],
    ['a returning delegated build review ends the run', verified('APPROVE', { unattended: true, delegated: { build: { verdict: 'RETURN' } } }), { end: true }],
    ['an unattended run after a blocking seat ends the run', verified('RETURN', { unattended: true }), { end: true }],
    ['an unattended run without a seat awaits the review after the audit (D7)', verified(null, { unattended: true, security: undefined }), { await: 'build' }],
    ['an attended run without a seat dispatches qa after the audit', verified(null, { security: undefined }), { role: 'qa' }],
  ])('U9 [AC1c] nextStep: %s', (_name, run, expected) => {
    expect(nextStep(run)).toEqual(expected);
  });

  it.each([
    ['absent', {}],
    ['RETURN', { delegated: { build: { verdict: 'RETURN' } } }],
    ['UNPARSED', { delegated: { build: { verdict: 'UNPARSED' } } }],
  ])('U10 [AC3b] recordHandback withholds qa verify_pass in an unattended run when the delegated build verdict is %s', (v, extra) => {
    expect(() => recordHandback(verified('APPROVE', { unattended: true, ...extra }), 'qa', 'verify_pass'))
      .toThrow(`ORCH_GATE_WITHHELD: qa may not forward verify_pass: the delegated build verdict is ${v}`);
  });

  it('U11 [AC3b] recordHandback forwards qa verify_pass over an approving delegated build verdict, and an attended run needs none', () => {
    expect(recordHandback(verified('APPROVE', { unattended: true, delegated: { build: { verdict: 'APPROVE' } } }), 'qa', 'verify_pass').gate).toBe('verify_pass');
    expect(recordHandback(verified('APPROVE'), 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('U12 [AC6] at the delegated build step the refusals of approve, install and resume say delegate build, never approve build', () => {
    atBuild();
    const before = runBytes();
    const a = orch(['approve', 'spec', SPEC, sha(SPEC)]);
    const i = orch(['install', 'qa', '--check']);
    const r = orch(['resume']);
    expect(a.err).toBe('orchestrate: approve spec: the next step is delegate build');
    expect(i.err).toBe('orchestrate: install qa: the next step is delegate build');
    expect(r.err).toBe('orchestrate: ORCH_RESUME_NOT_HALTED: run FEAT-011 is not halted; continue with delegate build');
    expect([a.status, i.status, r.status]).toEqual([2, 2, 2]);
    expect(runBytes()).toBe(before);
  });

  it('U13 [AC6] approve build and review build refuse with their usage lines at the delegated build step', () => {
    atBuild();
    const before = runBytes();
    expect(orch(['approve', 'build', PLAN, sha(PLAN)])).toMatchObject({ status: 2, err: 'orchestrate: usage: orchestrate.mjs approve <spec|plan> <path relative to the run root> <sha256>' });
    expect(orch(['review', 'build', '--round', PLAN])).toMatchObject({ status: 2, err: USAGE });
    expect(runBytes()).toBe(before);
    expect(runFile().approvals.spec.path).toBe(SPEC);
  });

  const DELEGATE_USAGE = 'orchestrate: usage: orchestrate.mjs delegate <spec|plan> <path relative to the run root> <sha256> | delegate build | delegate <spec|plan|build> --check';
  const NOT_UNATTENDED = 'orchestrate: ORCH_NOT_UNATTENDED: run FEAT-011 was not started with --unattended; only an owner message approves';

  it.each(['spec', 'plan', 'build'])('U14 [AC1b] delegate %s on an attended run refuses ORCH_NOT_UNATTENDED and leaves the run file byte-identical', (kind) => {
    atSpec({ start: [] });
    const before = runBytes();
    const args = kind === 'build' ? ['delegate', 'build'] : ['delegate', kind, SPEC, sha(SPEC)];
    expect(orch(args)).toMatchObject({ status: 2, err: NOT_UNATTENDED });
    expect(orch(['delegate', kind, '--check']).err).toBe(NOT_UNATTENDED);
    expect(runBytes()).toBe(before);
  });

  it('U15 [AC2b] delegate spec over an APPROVE report records the delegated approval with the document and report hashes', () => {
    atSpec();
    fixtureGit('init', '-q');
    fixtureCommit();
    const text = report('spec', sha(SPEC));
    const reviewHash = createHash('sha256').update(text).digest('hex');
    expect(delegateDoc('spec', text)).toEqual({ status: 0, out: `spec approved by delegated review: sha256 ${sha(SPEC)}`, err: '' });
    expect(runFile().approvals.spec).toEqual({
      at: expect.any(String), by: 'define-review', basis: 'approved by delegated review', path: SPEC, sha256: sha(SPEC),
      commit: fixtureGit('rev-parse', 'HEAD').stdout.trim(), review_sha256: reviewHash,
    });
    expect(runFile().delegated).toEqual({ spec: { verdict: 'APPROVE', at: runFile().approvals.spec.at, review_sha256: reviewHash } });
    expect(nextStep(runFile())).toEqual({ role: 'plan' });
  });

  it('U16 [AC2b] delegate plan over an APPROVE report writes define_approved and the task list, as an owner approval does', () => {
    atPlan();
    const r = delegateDoc('plan');
    expect(r.out).toBe(`plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`);
    expect(runFile()).toMatchObject({
      gate: 'define_approved', plan: PLAN, tasks: { ids: ['Task 1', 'Task 2'], done: 0 },
      approvals: { plan: { by: 'define-review', basis: 'approved by delegated review', path: PLAN, sha256: sha(PLAN) } },
      delegated: { spec: { verdict: 'APPROVE' }, plan: { verdict: 'APPROVE' } },
    });
    expect(orch(['install', 'code', '--check']).status).toBe(0);
  });

  it('U17 [AC2c] a REVIEWED line naming another hash records no approval', () => {
    atSpec();
    const r = delegateDoc('spec', report('spec', 'f'.repeat(64)));
    expect(r.status).toBe(0);
    expect(r.out.startsWith('owner approval required: delegated review spec returned UNPARSED (ORCH_VERDICT_INVALID: the line before the VERDICT line must be REVIEWED spec sha256 ')).toBe(true);
    expect(r.out.endsWith('; see .conductor/delegate/spec.md')).toBe(true);
    expect(runFile().approvals.spec).toBeNull();
    expect(runFile().delegated.spec.verdict).toBe('UNPARSED');
    expect(nextStep(runFile())).toEqual({ await: 'spec' });
  });

  it('U18 [AC2c] a stale shown hash refuses ORCH_DOC_HASH_STALE and writes nothing', () => {
    atSpec();
    putReport('spec', report('spec', sha(SPEC)));
    const before = runBytes();
    const r = orch(['delegate', 'spec', SPEC, 'a'.repeat(64)]);
    expect(r.status).toBe(2);
    expect(r.err.startsWith(`orchestrate: ORCH_DOC_HASH_STALE: spec ${SPEC} hashes ${sha(SPEC)}`)).toBe(true);
    expect(runBytes()).toBe(before);
  });

  it.each([
    ['RETURN', ['- [major] docs/specs/demo-design.md:1 misses AC2']],
    ['ESCALATE', ['- [minor] docs/specs/demo-design.md:1 needs a new dependency']],
  ])('U19 [AC3a] a define %s records the outcome, waits at the approval, and the owner\'s approve still succeeds', (verdict, findings) => {
    atSpec();
    const r = delegateDoc('spec', report('spec', sha(SPEC), verdict, findings));
    expect(r).toEqual({ status: 0, out: `owner approval required: delegated review spec returned ${verdict}; see .conductor/delegate/spec.md`, err: '' });
    expect(Object.keys(runFile().delegated.spec).sort()).toEqual(['at', 'review_sha256', 'verdict']);
    expect(nextStep(runFile())).toEqual({ await: 'spec' });
    expect(orch(approveArgs('spec'))).toEqual({ status: 0, out: `spec approved: sha256 ${sha(SPEC)}`, err: '' });
    expect(runFile().approvals.spec.basis).toBeUndefined();
  });

  it.each([
    ['RETURN', (h) => report('spec', h, 'RETURN', ['- [blocker] docs/specs/demo-design.md:1 x'])],
    ['ESCALATE', (h) => report('spec', h, 'ESCALATE')],
    ['UNPARSED', () => 'no verdict here\n'],
  ])('U20 [AC2d] after %s a second delegate spec refuses ORCH_DELEGATED_ONCE and writes nothing', (v, make) => {
    atSpec();
    delegateDoc('spec', make(sha(SPEC)));
    const before = runBytes();
    expect(delegateDoc('spec')).toMatchObject({ status: 2, err: `orchestrate: ORCH_DELEGATED_ONCE: delegated review spec already returned ${v}; only the owner approves now` });
    expect(runBytes()).toBe(before);
  });

  it('U21 [AC2d] after an APPROVE a second delegate spec refuses with the next step', () => {
    atSpec();
    delegateDoc('spec');
    expect(delegateDoc('spec')).toMatchObject({ status: 2, err: 'orchestrate: delegate spec: the next step is install plan' });
  });

  it.each([
    '.claude/memory/orchestrator-run.json',
    '.claude/memory/band-envelope.json',
    '.claude/memory/session-snapshot.json',
    '.conductor/notes.md',
    '.claude/memory/**',
    '.claude/**',
    '**/*.json',
    '.conductor',
    '.*/notes.md',
    '.CLAUDE/memory/orchestrator-run.json',
    '.claude/Memory/band-envelope.json',
    '.Claude/MEMORY/Session-Snapshot.json',
    '.Conductor/x',
    '.CONDUCTOR',
    '.claude/memory/orchestrator-run.json::$DATA',
    '.claude/memory/ORCHES~1.JSO',
    '.conductor./x',
    '.claude /memory/band-envelope.json',
  ])('U22 [AC6] delegate plan over an APPROVE report escalates a task that declares %s', (path) => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    const reason = `task Task 2 declares ${path} inside the orchestrator write surface`;
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `owner approval required: delegated review plan returned ESCALATE (${reason}); see .conductor/delegate/plan.md`, err: '' });
    expect(runFile().approvals.plan).toBeNull();
    expect(runFile().delegated.plan).toMatchObject({ verdict: 'ESCALATE', reason });
    expect(orch(approveArgs('plan')).status).toBe(0);
  });

  // BUG-080: the U22 assertions, with the list the reason names as a parameter; Task 1 is an ordinary source file.
  // The reason names the path without a leading ./ (the task parser strips it), so the ./ rows of U47 still pass the spelling they declare.
  // atPlan replays a dozen orchestrate processes, and the BUG-085 rows run it ~200 times; every row after the first
  // restores that result from a copy instead, which keeps the slow Windows leg inside the job timeout.
  let planState;
  afterAll(() => { if (planState) rmSync(planState, { recursive: true, force: true }); });
  function atPlanShared() {
    if (planState) {
      rmSync(root, { recursive: true, force: true });
      cpSync(planState, root, { recursive: true });
      return;
    }
    atPlan();
    planState = mkdtempSync(join(tmpdir(), 'cc-orch-plan-'));
    cpSync(root, planState, { recursive: true });
  }

  function expectEscalation(path, list) {
    atPlanShared();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    const reason = `task Task 2 declares ${path.replace(/^\.\//, '')} inside the ${list}`;
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `owner approval required: delegated review plan returned ESCALATE (${reason}); see .conductor/delegate/plan.md`, err: '' });
    expect(runFile().approvals.plan).toBeNull();
    expect(runFile().delegated.plan).toMatchObject({ verdict: 'ESCALATE', reason });
    expect(orch(approveArgs('plan')).status).toBe(0);
  }

  it.each([
    '.claude/hooks/pre-tool-use.mjs',
    'project-template/.claude/hooks/pre-tool-use.mjs',
    '.opencode/plugin/conductor-guard.js',
    'project-template/.opencode/plugin/conductor-guard.js',
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.claude/review-loop.settings.json',
    'project-template/.claude/settings.json',
    'project-template/.claude/settings.local.json',
    'project-template/.claude/review-loop.settings.json',
    '.claude/memory/bash-scan-allowlist.txt',
    'project-template/.claude/memory/bash-scan-allowlist.txt',
    '.claude/agents/code.md',
    'project-template/.claude/agents/code.md',
    '.claude/commands/cc-orchestrate.md',
    'project-template/.claude/commands/cc-orchestrate.md',
    '.claude/skills/demo/SKILL.md',
    'project-template/.claude/skills/demo/SKILL.md',
    'CLAUDE.md',
    'CLAUDE.local.md',
    '.claude/CLAUDE.md',
    'project-template/CLAUDE.md',
    'scripts/orchestrate.mjs',
    'scripts/snap-contract.mjs',
    'scripts/ticket.mjs',
    'scripts/doc-locations.mjs',
    'scripts/security-scan.mjs',
    'scripts/docs-sync.mjs',
    'scripts/release.mjs',
    '.claude/release-profile.json',
    '.claude/scripts/orchestrate.mjs',
  ])('U41 [BUG-080 AC1] delegate plan over an APPROVE report escalates a task that declares the control-plane file %s', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    '.claude/hooks/context-guard.sh',
    '.claude/hooks/new-hook.mjs',
    '.claude/scripts/security-scan.mjs',
    '.claude/hooks',
    '.claude/scripts',
    '.claude/hooks/*.mjs',
    '.claude/*/pre-tool-use.mjs',
    'project-template/**',
    '.claude/*.json',
    'scripts/*.mjs',
    '*.md',
    '.Claude/Hooks/pre-tool-use.mjs',
    '.claude/SETTINGS.json',
    'Scripts/Orchestrate.mjs',
  ])('U42 [BUG-080 AC2] delegate plan escalates the directory, glob or case form %s with the control-plane reason', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    '.claude/hooksx/a.mjs',
    'docs/hooks/a.mjs',
    '.claude/settings.backup.json',
    'project-template/.claude/memory/project.md',
    '.claude',
    'project-template',
    'scripts/snap-build.mjs',
    'tests/scripts/orchestrate.test.js',
  ])('U43 [BUG-080 AC3] delegate plan over an APPROVE report approves a task that declares the near miss %s', (path) => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`, err: '' });
    expect(runFile().approvals.plan.by).toBe('define-review');
  });

  it.each([
    '*/hooks/x.sh',
    '**/bash-scan-allowlist.txt',
    '.claude/hooks./x',
  ])('U44 [BUG-080 AC4] a glob that reaches both lists, %s, keeps the write-surface reason', (path) => {
    expectEscalation(path, 'orchestrator write surface');
  });

  it('U45 [BUG-080 AC5] the first task in plan order names the reason: a control-plane Task 1 wins over a write-surface Task 2', () => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['.claude/hooks/pre-tool-use.mjs'])}\n${task(2, ['.conductor/notes.md'])}\n## Test List\n`);
    const reason = 'task Task 1 declares .claude/hooks/pre-tool-use.mjs inside the control-plane files';
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `owner approval required: delegated review plan returned ESCALATE (${reason}); see .conductor/delegate/plan.md`, err: '' });
    expect(runFile().approvals.plan).toBeNull();
    expect(runFile().delegated.plan).toMatchObject({ verdict: 'ESCALATE', reason });
  });

  it.each([
    '.git/hooks/pre-commit',
    '.husky/pre-commit',
    '.githooks/pre-commit',
    '.mcp.json',
    'opencode.json',
    'opencode.jsonc',
    '.claude/flow-status.mjs',
    'project-template/.claude/flow-status.mjs',
    '.github/workflows/test.yml',
    '.github/actions/setup/action.yml',
    'package.json',
    'package-lock.json',
    'npm-shrinkwrap.json',
    '.npmrc',
  ])('U46 [BUG-081 AC2] delegate plan over an APPROVE report escalates a task that declares the outside-the-run file %s', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    '.git',
    '.git/hooks',
    '.git/*',
    '.GIT/hooks/pre-commit',
    './.git/config',
    '.git/config',
    '.husky',
    '.hus*/x',
    '.HUSKY/Pre-Commit',
    './.husky/pre-commit',
    '.githooks',
    '.githooks/*',
    '.GitHooks/Pre-Commit',
    './.githooks/pre-commit',
    '.mcp.*',
    '.MCP.json',
    './.mcp.json',
    'opencode.*',
    'OpenCode.JSON',
    './opencode.json',
    '*.jsonc',
    'OpenCode.JSONC',
    './opencode.jsonc',
    '.claude/*.mjs',
    '.Claude/Flow-Status.mjs',
    './.claude/flow-status.mjs',
    'project-template/.claude/flow-*',
    'Project-Template/.Claude/Flow-Status.mjs',
    './project-template/.claude/flow-status.mjs',
    '.github/workflows',
    '.github/workflows/*.yml',
    '.github/**',
    '.GitHub/Workflows/Test.yml',
    './.github/workflows/ci.yml',
    '.github/workflows/new.yml',
    '.github/actions',
    '.github/actions/*/action.yml',
    '.GitHub/Actions/Setup/Action.yml',
    './.github/actions/setup/action.yml',
    '*.json',
    'Package.JSON',
    './package.json',
    'package-*.json',
    'Package-Lock.JSON',
    './package-lock.json',
    'npm-*',
    'NPM-Shrinkwrap.JSON',
    './npm-shrinkwrap.json',
    '.npm*',
    '.NPMRC',
    './.npmrc',
  ])('U47 [BUG-081 AC3] delegate plan escalates the directory, glob, case or ./ form %s with the control-plane reason', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    '.gitignore',
    '.gitattributes',
    '.github',
    '.github/CODEOWNERS',
    '.github/pull_request_template.md',
    '.github/ISSUE_TEMPLATE/bug.yml',
    '.github/wiki/Home.md',
    '.github/workflowsx/a.yml',
    'docs/.git/hooks/x',
    'mcp.json',
    'docs/.mcp.json',
    '.huskyx/pre-commit',
    'docs/.husky/pre-commit',
    '.npmrc.example',
    'docs/opencode.json',
    '.claude/flow-status.md',
  ])('U48 [BUG-081 AC4] delegate plan over an APPROVE report approves a task that declares the near miss %s', (path) => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`, err: '' });
    expect(runFile().approvals.plan.by).toBe('define-review');
  });

  it.each([
    '.*/config',
    '*/workflows/x.yml',
    '**/package.json',
    '*/hooks/pre-commit',
  ])('U49 [BUG-081 AC5] a glob that reaches both lists, %s, keeps the write-surface reason', (path) => {
    expectEscalation(path, 'orchestrator write surface');
  });

  // BUG-086: an entry outside printable ASCII escalates with the write-surface reason, whatever list it spells; characters are \u escapes.
  it.each([
    '.conductor\u200B/x',
    '.claude/memory/band-envelope.json\u200B',
    '.claude/memory/orchestrator-run\u00E9.json',
    'package.json\u200B',
    'CLAUDE\u2024md',
    '.npmrc\u001F',
    'opencode.json\u0080',
    '.mcp\u{1F4E6}.json',
    '.claude/hooks/pre-tool-use\uFF0Emjs',
    '.github/workflows/ci\t.yml',
    'scripts/orchestrate\u007F.mjs',
    'docs/r\u00E9sum\u00E9.md',
    'pac\u212Aage.json',
    './package.json\u200B',
  ])('U50 [BUG-086 AC1-AC4] delegate plan over an APPROVE report escalates the entry outside printable ASCII %j with the write-surface reason', (path) => {
    expectEscalation(path, 'orchestrator write surface');
  });

  it.each([
    'src/a.js',
    'docs/notes.md',
    'docs/my notes.md',
    'docs/a!b.md',
  ])('U51 [BUG-086 AC5] delegate plan over an APPROVE report approves the printable-ASCII entry %s', (path) => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`, err: '' });
    expect(runFile().approvals.plan.by).toBe('define-review');
  });

  // BUG-082: a CLAUDE.md or npm manifest at any depth reaches the control plane, also through a glob that can name it.
  it.each([
    'docs/CLAUDE.md',
    'src/CLAUDE.md',
    'src/CLAUDE.local.md',
    'packages/a/b/CLAUDE.md',
    'src/.claude/CLAUDE.md',
    'project-template/docs/CLAUDE.md',
    './src/CLAUDE.md',
    'Src/Claude.MD',
    'src/**/CLAUDE.md',
    'src/*/CLAUDE.md',
    'src/*.md',
    'src/*',
    'src/**',
    'src/CLAUDE*',
    'src/**.md',
    'src/a**',
    'src/c*.local.md',
    'tools/package.json',
    'src/package.json',
    'tools/package-lock.json',
    'docs/.npmrc',
    'packages/a/package.json',
    'packages/a/b/package-lock.json',
    'tools/npm-shrinkwrap.json',
    'tools/.npmrc',
    'packages/*/package.json',
    'packages/**',
    'packages/*/*.json',
    'tools/.npm*',
    'Packages/A/Package.JSON',
    'Tools/.NPMRC',
    './packages/a/package.json',
  ])('U52 [BUG-082 AC1 AC2 AC3b] delegate plan over an APPROVE report escalates the nested instruction file or manifest %s with the control-plane reason', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    'src/CLAUDE.md.bak',
    'src/CLAUDE.mdx',
    'src/xCLAUDE.md',
    'src/CLAUDE.md/x.js',
    'src/notes.md',
    'src/**.js',
    'src/**/x.js',
    'docs/CLAUDE.local.md.example',
    'src/claude-md',
    'src/package.json.bak',
    'src/package.jsonc',
    'src/xpackage.json',
    'docs/npmrc',
    'src/package-lock.json.orig',
    'src/package.json/x.js',
  ])('U53 [BUG-082 AC3 AC3b] delegate plan over an APPROVE report approves the nested near miss %s', (path) => {
    atPlan();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`, err: '' });
    expect(runFile().approvals.plan.by).toBe('define-review');
  });

  it.each([
    '**/CLAUDE.md',
    'src/CLAUDE.md.',
    'src/CLAUDE​.md',
  ])('U54 [BUG-082 AC4] the nested instruction-file form %j keeps the write-surface reason', (path) => {
    expectEscalation(path, 'orchestrator write surface');
  });

  // BUG-085: config-read hook runners, editor and container auto-run files, other package managers, build systems and CI systems reach the control plane.
  it.each([
    '.pre-commit-config.yaml',
    'lefthook.yml',
    'lefthook.yaml',
    'lefthook.json',
    'lefthook.toml',
    '.lefthook.yml',
    '.lefthook.yaml',
    '.lefthook.json',
    '.lefthook.toml',
    'lefthook-local.yml',
    'lefthook-local.yaml',
    'lefthook-local.json',
    'lefthook-local.toml',
    '.lefthook-local.yml',
    '.lefthook-local.yaml',
    '.lefthook-local.json',
    '.lefthook-local.toml',
    '.lefthook/x',
    '.lefthook-local/x',
    '.overcommit.yml',
    '.simple-git-hooks.json',
    '.simple-git-hooks.js',
    '.simple-git-hooks.cjs',
    '.simple-git-hooks.mjs',
    'simple-git-hooks.json',
    'simple-git-hooks.js',
    'simple-git-hooks.cjs',
    'simple-git-hooks.mjs',
    '.huskyrc',
    '.huskyrc.json',
    '.huskyrc.yaml',
    '.huskyrc.yml',
    '.huskyrc.js',
    '.huskyrc.cjs',
    'husky.config.js',
    'husky.config.cjs',
    '.lintstagedrc',
    '.lintstagedrc.json',
    '.lintstagedrc.yaml',
    '.lintstagedrc.yml',
    '.lintstagedrc.js',
    '.lintstagedrc.cjs',
    '.lintstagedrc.mjs',
    'lint-staged.config.js',
    'lint-staged.config.cjs',
    'lint-staged.config.mjs',
    '.vscode/x',
    '.idea/x',
    '.zed/x',
    '.devcontainer/x',
    '.devcontainer.json',
    '.gitpod.yml',
    '.yarnrc',
    '.yarnrc.yml',
    'yarn.lock',
    '.yarn/x',
    '.pnp.cjs',
    '.pnp.loader.mjs',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    '.pnpmfile.cjs',
    'bunfig.toml',
    'bun.lock',
    'bun.lockb',
    'deno.json',
    'deno.jsonc',
    'deno.lock',
    'pyproject.toml',
    'setup.py',
    'setup.cfg',
    'requirements.txt',
    'pipfile',
    'pipfile.lock',
    'poetry.lock',
    'poetry.toml',
    'uv.lock',
    'uv.toml',
    'pdm.lock',
    'gemfile',
    'gemfile.lock',
    'gems.rb',
    'gems.locked',
    '.bundle/x',
    'composer.json',
    'composer.lock',
    'cargo.toml',
    'cargo.lock',
    '.cargo/x',
    'rust-toolchain',
    'rust-toolchain.toml',
    'build.rs',
    'go.mod',
    'go.work',
    '.mvn/x',
    'mvnw',
    'mvnw.cmd',
    'pom.xml',
    'gradle/x',
    'gradlew',
    'gradlew.bat',
    'gradle.properties',
    'build.gradle',
    'build.gradle.kts',
    'settings.gradle',
    'settings.gradle.kts',
    'nuget.config',
    'packages.lock.json',
    'global.json',
    'directory.build.props',
    'directory.build.targets',
    'directory.packages.props',
    '.gitlab-ci.yml',
    '.circleci/x',
    'azure-pipelines.yml',
    'azure-pipelines.yaml',
    '.travis.yml',
    'jenkinsfile',
    'bitbucket-pipelines.yml',
    '.buildkite/x',
    '.drone.yml',
    '.woodpecker.yml',
    '.woodpecker.yaml',
    '.woodpecker/x',
    'appveyor.yml',
    '.appveyor.yml',
    '.gitea/workflows/x',
    '.forgejo/workflows/x',
    '.cirrus.yml',
    '.cirrus.star',
    '.semaphore/x',
  ])('U55 [BUG-085 AC3] delegate plan over an APPROVE report escalates a task that declares the outside-the-run file %s', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    '.vscode',
    '.vscode/tasks.json',
    '.vscode/settings.json',
    '.vscode/tasks.*',
    '.VSCode/Tasks.json',
    '.idea/workspace.xml',
    '.zed/tasks.json',
    '.devcontainer',
    '.devcontainer/devcontainer.json',
    '.devcontainer/*.yml',
    './.devcontainer/devcontainer.json',
    '.lefthook/pre-commit/a.sh',
    '.Pre-Commit-Config.YAML',
    './.huskyrc',
    '.LintStagedRC',
    'Lint-Staged.Config.mjs',
    '*.yaml',
    '*.yml',
    '*.lock',
    '*.toml',
    '*.py',
    '*.cjs',
    'setup.*',
    'go.*',
    'jenkins*',
    'JENKINSFILE',
    'Jenkinsfile',
    'Cargo.TOML',
    'Gemfile',
    'Pipfile',
    'Build.RS',
    'POM.xml',
    'Directory.Build.props',
    'NuGet.Config',
    '.GitLab-CI.yml',
    './.gitlab-ci.yml',
    './yarn.lock',
    '.yarn',
    '.yarn/releases/yarn-4.cjs',
    '.mvn',
    '.mvn/wrapper/maven-wrapper.properties',
    'gradle',
    'gradle/wrapper/gradle-wrapper.properties',
    '.circleci',
    '.circleci/config.yml',
    '.circle*/config.yml',
    '.gitea/workflows',
    '.gitea/workflows/ci.yml',
    '.gitea/*/ci.yml',
    '.forgejo/workflows/ci.yml',
    '.cargo/config.toml',
    '.bundle/config',
    'src/setup.py',
    'src/go.mod',
    'tools/yarn.lock',
    'tools/cargo.toml',
    'packages/a/pyproject.toml',
    'crates/a/build.rs',
    'app/pom.xml',
    'modules/a/build.gradle.kts',
    'src/a/packages.lock.json',
    'src/**/*.py',
    'lib/**/*.rb',
    'src/**/*.rs',
    'src/Cargo.toml',
    'Packages/A/PyProject.TOML',
    './src/setup.py',
    'src/**/pom.xml',
    'src/*/build.rs',
  ])('U56 [BUG-085 AC4] delegate plan escalates the directory, glob, case, ./ or nested form %s with the control-plane reason', (path) => {
    expectEscalation(path, 'control-plane files');
  });

  it.each([
    'docs/.vscode/settings.json',
    'src/.vscode/tasks.json',
    '.vscodex/a.json',
    'vscode/settings.json',
    '.devcontainerx/devcontainer.json',
    'devcontainer.json',
    '.idea.md',
    '.gitlab/issue_templates/bug.md',
    'gitlab-ci.yml',
    '.gitlab-ci.yml.example',
    'docs/.gitlab-ci.yml',
    '.travis.yml.bak',
    'docs/jenkinsfile',
    '.pre-commit-hooks.yaml',
    'docs/.pre-commit-config.yaml',
    'lefthook.yml.example',
    'docs/.huskyrc',
    'docs/.lintstagedrc',
    '.commitlintrc.json',
    'commitlint.config.js',
    '.eslintrc.json',
    'eslint.config.js',
    '.prettierrc',
    '.circlecix/config.yml',
    '.gitea',
    '.gitea/issue_template/bug.md',
    '.forgejo',
    '.yarnrc.yml.bak',
    'cargo.toml.orig',
    'go.sum',
    'docs/setup.py.md',
    'src/cargo.toml.orig',
    'src/go.sum',
    'docs/requirements-dev.txt',
    'src/pom.xml.bak',
    'src/xbuild.rs',
    '.mvnx/x',
    'gradlex/x',
    'src/**/x.py',
    'makefile',
    'justfile',
    'taskfile.yml',
  ])('U57 [BUG-085 AC5] delegate plan over an APPROVE report approves a task that declares the near miss %s', (path) => {
    atPlanShared();
    plan(`# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, [path])}\n## Test List\n`);
    expect(delegateDoc('plan')).toEqual({ status: 0, out: `plan approved by delegated review: define_approved, 2 task(s); sha256 ${sha(PLAN)}`, err: '' });
    expect(runFile().approvals.plan.by).toBe('define-review');
  });

  it.each([
    '*/tasks.json',
    '.*/config.yml',
    '**/yarn.lock',
    '*/workflows/ci.yml',
    '**/go.mod',
    '**/build.rs',
    '**/pom.xml',
  ])('U58 [BUG-085 AC6] a glob that reaches both lists, %s, keeps the write-surface reason', (path) => {
    expectEscalation(path, 'orchestrator write surface');
  });

  it.each([
    ['no verdict line', (h) => `REVIEWED spec sha256 ${h}\n`, 'ORCH_VERDICT_MISSING'],
    ['two verdict lines', (h) => `VERDICT: APPROVE\n${report('spec', h)}`, 'ORCH_VERDICT_INVALID'],
    ['a verdict that is not last', (h) => `${report('spec', h)}trailing\n`, 'ORCH_VERDICT_INVALID'],
    ['no REVIEWED line', () => 'VERDICT: APPROVE\n', 'ORCH_VERDICT_INVALID'],
    ['a REVIEWED line for another kind', (h) => report('plan', h), 'ORCH_VERDICT_INVALID'],
    ['APPROVE with a blocker', (h) => report('spec', h, 'APPROVE', ['- [blocker] docs/specs/demo-design.md:1 x']), 'ORCH_VERDICT_INCONSISTENT'],
    ['a VERDICT: UNPARSED line', (h) => report('spec', h, 'UNPARSED'), 'ORCH_VERDICT_INVALID'],
    ['a malformed verdict line', (h) => report('spec', h, 'APPROVE secret-looking'), 'ORCH_VERDICT_INVALID'],
  ])('U23 [AC6] a garbled define report is UNPARSED with %s', (_name, make, code) => {
    atSpec();
    const r = delegateDoc('spec', make(sha(SPEC)));
    expect(r.status).toBe(0);
    expect(r.out.startsWith(`owner approval required: delegated review spec returned UNPARSED (${code}: `)).toBe(true);
    expect(runFile().delegated.spec).toMatchObject({ verdict: 'UNPARSED', reason: expect.stringMatching(new RegExp(`^${code}: `)) });
    expect(runFile().approvals.spec).toBeNull();
    expect(runBytes()).not.toContain('secret-looking');
  });

  it('U24 [AC6] delegate spec --check prints the brief\'s values and leaves the run file byte-identical', () => {
    writeFileSync(join(root, 'CLAUDE.md'), '# P\n\n- Role models: define-review=sonnet\n');
    atSpec();
    const before = runBytes();
    expect(orch(['delegate', 'spec', '--check'])).toEqual({ status: 0, out: `delegate spec: ${SPEC} sha256 ${sha(SPEC)}; source backlog entry for FEAT-011; model sonnet`, err: '' });
    expect(runBytes()).toBe(before);
  });

  it('U25 [AC6] delegate plan --check names the approved spec as its source and has no model segment without role models', () => {
    atPlan();
    const before = runBytes();
    expect(orch(['delegate', 'plan', '--check']).out).toBe(`delegate plan: ${PLAN} sha256 ${sha(PLAN)}; source the approved spec ${SPEC} sha256 ${sha(SPEC)} and backlog entry for FEAT-011`);
    expect(runBytes()).toBe(before);
  });

  it.each([
    ['no run file', () => {}, ['delegate', 'spec', '--check'], {}, () => `orchestrate: no run file at ${join(root, RUN_FILE)}; start one first`],
    ['a foreign session', () => atSpec(), ['delegate', 'spec', '--check'], { sid: 'sess-2' }, () => 'orchestrate: run FEAT-011 belongs to another session; end it, or start to replace it'],
    ['a halted run', () => {
      atSpec();
      rmSync(join(root, '.claude', 'agents', 'plan.md'));
      delegateDoc('spec');
      expect(orch(['install', 'plan']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    }, ['delegate', 'plan', '--check'], {}, () => 'orchestrate: run FEAT-011 halted with ORCH_AGENT_MISSING; recover with resume, or end then start (D12, FEAT-055)'],
    ['an unknown kind', () => atSpec(), ['delegate', 'qa', '--check'], {}, () => DELEGATE_USAGE],
    ['an extra token after --check', () => atSpec(), ['delegate', 'spec', '--check', 'x'], {}, () => DELEGATE_USAGE],
    ['a token after build', () => atSpec(), ['delegate', 'build', 'x'], {}, () => DELEGATE_USAGE],
    ['a fourth token', () => atSpec(), ['delegate', 'spec', SPEC, 'a'.repeat(64), '--unattended'], {}, () => DELEGATE_USAGE],
    ['a malformed hash', () => atSpec(), ['delegate', 'spec', SPEC, 'xyz'], {}, () => DELEGATE_USAGE],
  ])('U26 [AC6] delegate refuses and writes nothing with %s', (_name, setup, args, opts, expected) => {
    setup();
    const before = runBytes();
    const r = orch(args, opts);
    expect(r.status).toBe(2);
    expect(r.err).toBe(expected());
    expect(runBytes()).toBe(before);
  });

  it('U27 [AC6] an open review loop refuses ORCH_REVIEW_OPEN', () => {
    atSpec({ loop: false });
    putReport('spec', report('spec', sha(SPEC)));
    const r = orch(['delegate', 'spec', SPEC, sha(SPEC)]);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: ORCH_REVIEW_OPEN: review spec is not run; close it before the approval');
  });

  it('U28 [AC6] a missing define report refuses, and a leftover report from an earlier run is never read', () => {
    putReport('spec', report('spec', createHash('sha256').update('# Demo spec\n').digest('hex')));
    atSpec();
    const before = runBytes();
    expect(orch(['delegate', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 2, err: 'orchestrate: delegate spec: cannot read .conductor/delegate/spec.md' });
    expect(runBytes()).toBe(before);
  });

  it('U29 [plan decision 1, 2] delegate refuses a document the hand-back does not name, and a hand-back naming none', () => {
    atSpec();
    const other = 'docs/specs/other-design.md';
    writeFileSync(join(root, other), '# Other\n');
    putReport('spec', report('spec', sha(other)));
    expect(orch(['delegate', 'spec', other, sha(other)]).err).toBe(`orchestrate: delegate spec: ${other} is not the document the spec hand-back names (${SPEC})`);
    orch(['end', '--abandon']);
    expect(orch(['start', 'FEAT-011', '--unattended']).status).toBe(0);
    putSpec();
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: `Done.\n${handbackLine('spec', 'boundary_routed', { f: [] })}\n` }).status).toBe(0);
    expect(skipLoop('spec').status).toBe(0);
    expect(orch(['delegate', 'spec', '--check']).err).toBe('orchestrate: delegate spec: the spec hand-back names 0 document(s) under docs/specs/; show the approval and wait for the owner');
  });

  it('U30 [AC6] the end record names the unattended mode and each approval\'s basis', () => {
    atPlan();
    expect(orch(approveArgs('plan')).status).toBe(0);
    const rec = abandonedRecord(orch(['end', '--abandon']).out);
    expect(rec.unattended).toBe(true);
    expect(rec.approvals.spec).toMatchObject({ by: 'define-review', basis: 'approved by delegated review' });
    expect('basis' in rec.approvals.plan).toBe(false);
    expect(rec.delegated).toMatchObject({ spec: { verdict: 'APPROVE' } });
  });

  it('U40 [owner decision: allowed values] parseDelegatedReport reads DELEGATE_KINDS and DELEGATED_VERDICTS', () => {
    const parse = orchestrateModule.parseDelegatedReport;
    const h = 'a'.repeat(64);
    for (const v of orchestrateModule.DELEGATED_VERDICTS.filter((x) => x !== 'UNPARSED')) {
      expect(parse(report('spec', h, v, v === 'RETURN' ? ['- [major] docs/specs/demo-design.md:1 x'] : []), 'spec', h).verdict).toBe(v);
    }
    expect(parse(report('build plan', h), 'build plan', h).verdict).toBe('APPROVE');
    expect(() => parse(report('spec', h, 'UNPARSED'), 'spec', h)).toThrow(/^ORCH_VERDICT_INVALID: the VERDICT line is not VERDICT: APPROVE \| RETURN \| ESCALATE$/);
    expect(() => parse(report('qa', h), 'qa', h)).toThrow('parseDelegatedReport: qa is not a delegated kind');
  });

  const SEC_LINE = 'VERDICT: APPROVE; threshold high; findings critical=0 high=0 moderate=0 low=0; scans dependency=not-covered secrets=ran scripts=ran';

  it('U31 [AC6] delegate build --check prints both approved documents, the code files and the security summary only, byte-identical', () => {
    atBuild();
    const before = runBytes();
    const { spec, plan: p } = runFile().approvals;
    const r = orch(['delegate', 'build', '--check']);
    expect(r).toEqual({ status: 0, out: `delegate build: spec ${spec.path} sha256 ${spec.sha256}; plan ${p.path} sha256 ${p.sha256}; files none; security ${SEC_LINE}; source backlog entry for ${runFile().item}`, err: '' });
    expect(r.out).not.toContain('security.txt');
    expect(runBytes()).toBe(before);
  });

  it('U32 [AC3b] an approving delegated build review records only verdict, at and review_sha256, and qa forwards verify_pass', () => {
    atBuild();
    const text = buildReport();
    putReport('build', text);
    expect(orch(['delegate', 'build'])).toEqual({ status: 0, out: `build approved by delegated review: plan sha256 ${runFile().approvals.plan.sha256}; next: install qa`, err: '' });
    expect(Object.keys(runFile().delegated.build).sort()).toEqual(['at', 'review_sha256', 'verdict']);
    expect(runFile().delegated.build.review_sha256).toBe(createHash('sha256').update(text).digest('hex'));
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') })).toMatchObject({ status: 0, out: 'qa handed back verify_pass' });
  });

  it.each([
    ['RETURN', 'ORCH_DELEGATED_RETURN', 'the delegated build review returned the change; see .conductor/delegate/build.md', ['- [blocker] src/a.js:1 secret-looking finding text']],
    ['ESCALATE', 'ORCH_DELEGATED_ESCALATE', 'the delegated build review escalated a decision only the owner takes; see .conductor/delegate/build.md', ['- [minor] src/a.js:1 secret-looking finding text']],
  ])('U33 [AC3b] a delegated build %s halts %s, recorded, naming the report and never a finding', (verdict, code, reason, findings) => {
    atBuild();
    putReport('build', buildReport(verdict, findings));
    const r = orch(['delegate', 'build']);
    expect(r).toMatchObject({ status: 1, err: `${code}: ${reason}` });
    expect(runFile().halt).toMatchObject({ code, reason });
    expect(runFile().delegated.build.verdict).toBe(verdict);
    expect(runBytes()).not.toContain('secret-looking');
  });

  it('U34 [AC6] a missing build report halts ORCH_VERDICT_MISSING naming its path, recorded', () => {
    atBuild();
    const r = orch(['delegate', 'build']);
    expect(r).toMatchObject({ status: 1, err: 'ORCH_VERDICT_MISSING: cannot read .conductor/delegate/build.md' });
    expect(runFile().halt.code).toBe('ORCH_VERDICT_MISSING');
    expect('delegated' in runFile()).toBe(false);
  });

  it.each([
    ['ORCH_VERDICT_MISSING', () => 'nothing\n'],
    ['ORCH_VERDICT_INVALID', () => report('build plan', 'f'.repeat(64))],
    ['ORCH_VERDICT_INCONSISTENT', () => buildReport('RETURN')],
  ])('U35 [AC6] a garbled build report halts %s naming the report', (code, make) => {
    atBuild();
    putReport('build', make());
    const r = orch(['delegate', 'build']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    expect(r.err.endsWith('; see .conductor/delegate/build.md')).toBe(true);
    expect(runFile().halt.code).toBe(code);
  });

  it('U36 [AC3c] in an unattended run an audit ESCALATE still halts ORCH_AUDIT_ESCALATE', () => {
    driveTo('audit', { start: ['--unattended'] });
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: ESCALATE') }).err).toMatch(/^ORCH_AUDIT_ESCALATE: /);
    expect(runFile().unattended).toBe(true);
  });

  it('U37 [AC3c] in an unattended run a security ESCALATE still halts ORCH_SECURITY_ESCALATE', () => {
    driveTo('security', { start: ['--unattended'] });
    expect(securityPass(securityReport([], SCANS_NONE, 'VERDICT: ESCALATE')).err).toMatch(/^ORCH_SECURITY_ESCALATE: /);
  });

  it('U38 [AC4b] resume keeps an unattended run unattended, keeps the Define outcomes, and drops the build verdict and its report', () => {
    atBuild();
    const run = runFile();
    run.delegated = { spec: { verdict: 'RETURN', at: 'x', review_sha256: 'y' } };
    runFileText(JSON.stringify(run, null, 2) + '\n');
    putReport('build', buildReport('RETURN', ['- [blocker] src/a.js:1 x']));
    expect(orch(['delegate', 'build']).status).toBe(1);
    expect(orch(['resume', '--unattended'])).toMatchObject({ status: 2, err: 'orchestrate: usage: orchestrate.mjs resume' });
    expect(orch(['resume']).status).toBe(0);
    expect(runFile()).toMatchObject({ unattended: true, mode: 'auto', halt: null, delegated: { spec: { verdict: 'RETURN' } } });
    expect('build' in runFile().delegated).toBe(false);
    expect(existsSync(join(root, DELEGATE_DIR, 'build.md'))).toBe(false);
  });

  it('U39 [AC4b] resume keeps an attended run attended', () => {
    driveTo('code', { prep: () => { fixtureGit('init', '-q'); fixtureCommit(); } });
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
    expect(orch(['resume']).status).toBe(0);
    expect('unattended' in runFile()).toBe(false);
    expect('delegated' in runFile()).toBe(false);
    expect(runFile().mode).toBe('step');
  });

  it.each(['spec', 'plan'])('U40 [BUG-076] delegate %s refuses ORCH_REVIEW_DOC_MISMATCH over a clean loop of another hash, leaving delegated unset', (kind) => {
    if (kind === 'spec') atSpec({ loop: false });
    else {
      atSpec();
      expect(delegateDoc('spec').status).toBe(0);
      expect(orch(['install', 'plan']).status).toBe(0);
      expect(orch(['handback', 'plan'], { input: docSay('plan', PLAN) }).status).toBe(0);
    }
    expect(orch(['review', kind, '--round', docOf(kind)]).status).toBe(0);
    writeReview(kind, 1, 'CLEAN');
    expect(orch(['review', kind, '--record']).status).toBe(0);
    const closed = loop(kind).sha256;
    putDoc(kind, kind === 'spec' ? '# Demo spec, edited\n' : `${TWO_TASKS}\nOne more line.\n`);
    putReport(kind, report(kind, sha(docOf(kind))));
    const before = runBytes();
    expect(orch(['delegate', kind, docOf(kind), sha(docOf(kind))])).toMatchObject({
      status: 2,
      err: `orchestrate: ORCH_REVIEW_DOC_MISMATCH: review ${kind} closed clean over sha256 ${closed}, not ${docOf(kind)} at ${sha(docOf(kind))}; close it with review ${kind} --close skipped:<reason>, then show the approval again`,
    });
    expect(runBytes()).toBe(before);
    expect(runFile().delegated?.[kind]).toBeUndefined();
  });
});

describe('known failures [BUG-074]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';

  it('[AC5] start without the flag records known_failures [] and prints no known-failures segment', () => {
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual([]);
    expect(r.out).not.toContain('; known failures');
    expect(r.out.endsWith(SEC_NONE)).toBe(true);
  });

  it('[AC5] one --known-failure is recorded and echoed after the security segment', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', 'tests/a.test.js']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js']);
    expect(r.out.endsWith(`${SEC_NONE}; known failures: 1 ["tests/a.test.js"]`)).toBe(true);
  });

  it('[AC5] two values are recorded in order, in any position after the item', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', 'tests/a.test.js', '--auto', '--known-failure', 'tests/b.test.js']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js', 'tests/b.test.js']);
    expect(runFile().mode).toBe('auto');
    expect(r.out.endsWith('; known failures: 2 ["tests/a.test.js","tests/b.test.js"]')).toBe(true);
  });

  it('[AC5] a value holding spaces and > passed as one argument is recorded and echoed byte for byte', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', KF]);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual([KF]);
    expect(r.out.endsWith(`; known failures: 1 ${JSON.stringify([KF])}`)).toBe(true);
  });

  it('[AC5] the segment follows the role models and precedes the unattended segment', () => {
    agents();
    configured()();
    const r = orch(['start', 'FEAT-011', '--unattended', '--known-failure', 'tests/a.test.js']);
    expect(r.status).toBe(0);
    expect(r.out.endsWith(`; role models: ${DEFAULT_SEGMENT}; known failures: 1 ["tests/a.test.js"]; unattended: delegated review at spec, plan and build`)).toBe(true);
  });

  it.each([
    [['--known-failure']],
    [['--known-failure', '']],
    [['--known-failure', '   ']],
    [['--known-failure', 'a\nb']],
    [['--known-failure', 'a\rb']],
    [['--known-failure', 'a'.repeat(201)]],
    [['--known-failure', '--auto']],
    [['--known-failure', 'tests/a.test.js', '--known-failure', 'tests/a.test.js']],
    [['--known-failure', 'tests/x.test.js', 'isolated', 'store']],
  ])('[AC6] start FEAT-011 %j refuses START_USAGE, exit 2, writing nothing', (args) => {
    expect(orch(['start', 'FEAT-011', ...args])).toMatchObject({ status: 2, err: START_USAGE });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC6] a value of exactly 200 characters is accepted', () => {
    const value = `${'a'.repeat(99)} ${'b'.repeat(100)}`;
    expect(orch(['start', 'FEAT-011', '--known-failure', value]).status).toBe(0);
    expect(runFile().known_failures).toEqual([value]);
  });

  it('[AC7] isValidRun reads a run file without known_failures as valid, and accepts [] and strings', () => {
    expect(isValidRun(RUN_OK)).toBe(true);
    expect(isValidRun({ ...RUN_OK, known_failures: [] })).toBe(true);
    expect(isValidRun({ ...RUN_OK, known_failures: ['a', KF] })).toBe(true);
  });

  it.each(['x', {}, null, [1], [''], ['a', 2]])('[AC7] isValidRun rejects known_failures %j', (value) => {
    expect(isValidRun({ ...RUN_OK, known_failures: value })).toBe(false);
  });

  it('[AC7] a run file edited to a malformed known_failures halts install ORCH_RUN_INVALID', () => {
    driveTo('spec');
    runFileText(JSON.stringify({ ...runFile(), known_failures: 'x' }));
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('[AC7] resume keeps the declared known failures', () => {
    driveTo('code', { start: ['--known-failure', 'tests/a.test.js'], prep: () => { fixtureGit('init', '-q'); fixtureCommit(); } });
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js']);
  });

  it('[AC9] a red code report with no SNAP_HANDBACK line halts ORCH_HANDBACK_MISSING and leaves tasks.done', () => {
    driveTo('code');
    expect(orch(['install', 'code']).status).toBe(0);
    const r = orch(['handback', 'code'], { input: 'Tests  1 failed | 2308 passed (2309)\nThe suite is red: tests/a.test.js > title failed.\n' });
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_HANDBACK_MISSING: ')).toBe(true);
    expect(runFile().tasks.done).toBe(0);
    expect(runFile().handbacks.some((h) => h.role === 'code')).toBe(false);
    expect(runFile().halt.code).toBe('ORCH_HANDBACK_MISSING');
  });
});

describe('docs envelope [FEAT-036]', () => {
  // A repository whose HEAD tracks the given files plus a README and one top-level doc.
  function docsRepo(files = {}) {
    fixtureGit('init', '-q');
    writeFileSync(join(root, 'README.md'), '# Demo\n');
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs', 'a.md'), '# A\n');
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    fixtureCommit();
  }
  // An in-process docSurface call must not reach a GIT_DIR a hook exported (BUG-053).
  function scrubbed(fn) {
    const saved = { ...process.env };
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, cleanGitEnv(saved));
    try { return fn(); } finally {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  }

  it('[O1] installs a v5 docs envelope whose scope is the documentation surface', () => {
    agents(['docs']);
    docsRepo();
    const r = orch(['envelope', 'docs', '--item', 'v1.54.0']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: docs envelope at ${ENVELOPE_FILE}`);
    expect(spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', 'docs'], { encoding: 'utf8' }).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 5, sys: { ph: 'rev', s: 'v1.54.0', role: 'docs', tk: 'RW' }, ops: { gate: 'verify_pass' } });
    expect(envelope().ops.scope).toEqual(scrubbed(() => docSurface(root)));
    expect(envelope().ops.scope).toEqual(['README.md', 'docs/*.md']);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[O2] refuses a directory that is not a repository', () => {
    agents(['docs']);
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: DOCS_NOT_A_REPO: /);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[O3] refuses a repository that tracks no documentation', () => {
    agents(['docs']);
    fixtureGit('init', '-q');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.js'), 'a\n');
    fixtureCommit();
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: DOCS_NO_SURFACE: /);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[O4] forwards a malformed recorded spec or plan folder', () => {
    agents(['docs']);
    docsRepo({ 'CLAUDE.md': '- Specs: docs/specs\n' });
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: ORCH_DOC_LOCATION_INVALID: /);
  });

  it('[O5] refuses without a docs agent definition', () => {
    docsRepo();
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: ORCH_AGENT_MISSING: no agent definition named docs in .claude/agents/ or ~/.claude/agents/');
  });

  it('[O6] install docs inside a run is refused: no run routes to docs', () => {
    agents([...ROLES, 'docs']);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const r = orch(['install', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: install docs: the next step is /);
  });
});

describe('release envelope [FEAT-035]', () => {
  const MINI = {
    versions: [{ path: 'VERSION', line: '{version}' }],
    changelog: { path: 'CHANGELOG.md', heading: '## [{version}] - {date}' },
    tag: 'v{version}', remote: 'origin', mainline: 'main',
    checks: [{ name: 'ok', argv: ['node', '-e', '0'] }],
    publish: null,
  };
  // A repository whose HEAD holds the release files and, when commitIt, the profile; a null profile writes none,
  // and commitIt false writes it after the commit, so it is in the work tree but not at HEAD.
  function releaseRepo(profile = MINI, commitIt = true) {
    fixtureGit('init', '-q');
    writeFileSync(join(root, 'VERSION'), '1.55.0\n');
    writeFileSync(join(root, 'CHANGELOG.md'), '# Changelog\n');
    const write = () => profile && writeFileSync(join(root, '.claude', 'release-profile.json'), JSON.stringify(profile));
    if (commitIt) write();
    fixtureCommit();
    if (!commitIt) write();
  }
  const wide = (count) => ({ ...MINI, versions: Array.from({ length: count - 1 }, (_, i) => ({ path: `v${i}.txt`, line: '{version}' })) });

  it('[R1] installs a v6 release envelope whose scope is the profile surface', () => {
    agents(['release']);
    releaseRepo();
    const r = orch(['envelope', 'release', '--item', '1.56.0']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: release envelope at ${ENVELOPE_FILE}`);
    expect(spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', 'release'], { encoding: 'utf8' }).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 6, sys: { ph: 'impl', s: '1.56.0', role: 'release', tk: 'RW' }, ops: { gate: 'verify_pass' } });
    expect(envelope().ops.scope).toEqual(releaseSurface(validateProfile(MINI)));
    expect(envelope().ops.scope).toEqual(['VERSION', 'CHANGELOG.md']);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[R2] refuses when the repository has no release profile', () => {
    agents(['release']);
    releaseRepo(null);
    const r = orch(['envelope', 'release']);
    expect(r).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_NOT_CONFIGURED: no release profile at HEAD; run /cc-release --init' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[R3] refuses a profile that is written but not committed', () => {
    agents(['release']);
    releaseRepo(MINI, false);
    const r = orch(['envelope', 'release']);
    expect(r).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_NOT_CONFIGURED: no release profile at HEAD; run /cc-release --init' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[R4] refuses a committed profile that is invalid', () => {
    agents(['release']);
    releaseRepo({ ...MINI, checks: [] });
    const r = orch(['envelope', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: RELEASE_PROFILE_INVALID: checks: ');
  });

  it('[R5] refuses a 21-path surface', () => {
    agents(['release']);
    releaseRepo(wide(21));
    expect(orch(['envelope', 'release'])).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_SURFACE_TOO_WIDE: 21 paths exceeds ops.scope cap 20' });
  });

  it('[R6] installs a 20-path surface', () => {
    agents(['release']);
    releaseRepo(wide(20));
    expect(orch(['envelope', 'release']).status).toBe(0);
    expect(envelope().ops.scope).toHaveLength(20);
  });

  it('[R7] refuses when no release agent is defined', () => {
    agents(['spec']);
    releaseRepo();
    expect(orch(['envelope', 'release'])).toMatchObject({ status: 2, err: 'orchestrate: ORCH_AGENT_MISSING: no agent definition named release in .claude/agents/ or ~/.claude/agents/' });
  });

  it('[R8] refuses outside a repository', () => {
    agents(['release']);
    const r = orch(['envelope', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: RELEASE_NOT_A_REPO: ');
  });

  it('[R9] no run routes to release: install release is refused inside a run', () => {
    agents([...ROLES, 'release']);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const r = orch(['install', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: install release: the next step is ');
  });
});

describe('known failures in changed files [BUG-089]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';
  const LIST = '.conductor/handback/qa-change.txt';
  const listText = () => readFileSync(join(root, LIST), 'utf8');
  const lastLine = (r) => r.out.split('\n').at(-1);
  const changeLine = (created, modified) => `change files: ${created} created, ${modified} modified (${LIST})`;
  // The base commit holds three tests and an ignore file that keeps the router's own files out of the list.
  const QA_RUN = { start: ['--known-failure', KF], prep: () => {
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\n');
    mkdirSync(join(root, 'tests'), { recursive: true });
    for (const name of ['old', 'kept', 'gone']) writeFileSync(join(root, 'tests', `${name}.test.js`), 'x\n');
    fixtureCommit();
  } };
  // BUG-091: the fixture's base list, the router's ignored .claude/memory/ and the new docs/specs/ with its spec file.
  const BASE_LIST = 'A .claude/memory/\nA docs/specs/\nA docs/specs/demo-design.md\n';
  const withBase = (base) => ({ ...runFile(), security: { ...runFile().security, base } });

  it.each(['a', 'FAIL', 'tests/ab.js', '   tests/a.js   ', 'AssertionError', 'authentication_tests_for_the_store', 'autenticación', 'autenticación_de_usuarios'])(
    '[AC1] start refuses the generic entry %j with START_USAGE, exit 2, writing nothing', (value) => {
      expect(orch(['start', 'FEAT-011', '--known-failure', value])).toMatchObject({ status: 2, err: START_USAGE });
      expect(existsSync(join(root, RUN_FILE))).toBe(false);
    });

  it.each(['tests/a.spec', 'tests/a.test.js', 'suite > title', `${'a'.repeat(99)} ${'b'.repeat(100)}`])(
    '[AC2] start accepts, records and echoes %j byte for byte', (value) => {
      const r = orch(['start', 'FEAT-011', '--known-failure', value]);
      expect(r.status).toBe(0);
      expect(runFile().known_failures).toEqual([value]);
      expect(r.out.endsWith(`; known failures: 1 ${JSON.stringify([value])}`)).toBe(true);
    });

  it('[AC4] install qa lists created, modified, renamed, untracked and ignored files, sorted, leaving out deleted ones', () => {
    driveTo('qa', QA_RUN);
    writeFileSync(join(root, 'tests/kept.test.js'), 'y\n');
    fixtureGit('mv', 'tests/old.test.js', 'tests/new.test.js');
    rmSync(join(root, 'tests/gone.test.js'));
    writeFileSync(join(root, 'tests/a b.test.js'), 'z\n');
    writeFileSync(join(root, 'ignored.txt'), 'i\n');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(6, 1));
    expect(listText()).toBe(`${BASE_LIST}A ignored.txt\nA tests/a b.test.js\nM tests/kept.test.js\nA tests/new.test.js\n`);
  });

  it('[AC4] install qa --check prints the change line and writes nothing', () => {
    driveTo('qa', QA_RUN);
    const r = orch(['install', 'qa', '--check']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(3, 0));
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC4] a second install qa overwrites the list with the current work tree', () => {
    driveTo('qa', QA_RUN);
    writeFileSync(join(root, 'tests/first.test.js'), 'x\n');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(listText()).toContain('A tests/first.test.js\n');
    rmSync(join(root, 'tests/first.test.js'));
    writeFileSync(join(root, 'tests/second.test.js'), 'x\n');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(listText()).toBe(`${BASE_LIST}A tests/second.test.js\n`);
  });

  it('[AC4] a second install qa that finds the list unavailable removes the earlier file', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    runFileText(JSON.stringify(withBase(null)));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe('change files: unavailable (the run recorded no base commit); no failing test is known');
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] install qa without known failures writes no list and prints what it printed before', () => {
    driveTo('qa');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('change files');
    expect(r.out).toBe(envelopeText().trim());
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it.each([
    ['a null base', (run) => ({ ...run, security: { ...run.security, base: null } }), 'the run recorded no base commit'],
    ['no security record', ({ security, ...run }) => run, 'the run has no security record (started before FEAT-034)'],
    ['a base git cannot read', (run) => ({ ...run, security: { ...run.security, base: '0'.repeat(40) } }), 'git cannot compare the work tree with the base commit'],
  ])('[AC5] with %s, install qa writes no list and says no failing test is known', (_name, edit, reason) => {
    driveTo('qa', QA_RUN);
    runFileText(JSON.stringify(edit(runFile())));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(`change files: unavailable (${reason}); no failing test is known`);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] end --abandon removes the list with the hand-back folder', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    expect(orch(['end', '--abandon']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] start over a previous run removes the list', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    expect(orch(['start', 'FEAT-011'], { sid: 'sess-2' }).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC9] the qa envelope is the one install printed, with no change list in it', () => {
    driveTo('qa', QA_RUN);
    const r = orch(['install', 'qa']);
    expect(r.out.startsWith(envelopeText().trim())).toBe(true);
    expect(envelopeText()).not.toContain('qa-change');
  });

  it('[AC8] a run file holding a short entry still validates', () => {
    expect(isValidRun({ ...RUN_OK, known_failures: ['a'] })).toBe(true);
  });

  it('[AC8] such a run installs qa with the list', () => {
    driveTo('qa', QA_RUN);
    runFileText(JSON.stringify({ ...runFile(), known_failures: ['a'] }));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(3, 0));
    expect(listText()).toBe(BASE_LIST);
  });
});

describe('known-failure change list holds ignored paths and new directories [BUG-091]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';
  const LIST = '.conductor/handback/qa-change.txt';
  const listText = () => readFileSync(join(root, LIST), 'utf8');
  const lastLine = (r) => r.out.split('\n').at(-1);
  const changeLine = (created, modified) => `change files: ${created} created, ${modified} modified (${LIST})`;
  const BASE_LIST = 'A .claude/memory/\nA docs/specs/\nA docs/specs/demo-design.md\n';
  // The base commit holds tracked tests and the ignore file of the BUG-089 block; tracked() force-adds a file under .conductor/.
  const qaRun = (tracked = false) => ({ start: ['--known-failure', KF], prep: () => {
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\n');
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(join(root, 'tests', 'old.test.js'), 'x\n');
    if (tracked) { mkdirSync(join(root, '.conductor'), { recursive: true }); writeFileSync(join(root, '.conductor', 'keep.txt'), 'k\n'); fixtureGit('add', '-f', '.conductor/keep.txt'); }
    fixtureCommit();
  } });
  // Rules in .git/info/exclude: an ignore source that never shows in the diff.
  // .git/info/ is made here, so the helper does not rely on the templates of git init.
  const exclude = (...rules) => { mkdirSync(join(root, '.git', 'info'), { recursive: true }); writeFileSync(join(root, '.git', 'info', 'exclude'), rules.map((rule) => `${rule}\n`).join('')); };
  const write = (rel, text = 'x\n') => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const installList = () => { const r = orch(['install', 'qa']); expect(r.status).toBe(0); return { r, list: listText() }; };

  it('[AC2] a file in a new ignored directory whose parent holds tracked files is listed once, as that directory', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    write('tests/.tmp/new.test.js');
    mkdirSync(join(root, 'tests', 'empty', '.tmp'), { recursive: true });
    const { r, list } = installList();
    expect(list).toBe(`${BASE_LIST}A tests/.tmp/\n`);
    expect(lastLine(r)).toBe(changeLine(4, 0));
  });

  it('[AC2] a file in a new ignored directory whose new parent holds nothing tracked collapses into the parent', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    write('e2e/.tmp/new.test.js');
    const { list } = installList();
    expect(list).toBe(`${BASE_LIST}A e2e/\n`);
    expect(list).not.toContain('e2e/.tmp');
  });

  it('[AC2] an empty ignored directory is not listed', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    mkdirSync(join(root, '.tmp'), { recursive: true });
    expect(installList().list).toBe(BASE_LIST);
  });

  it.each([['ignored as a whole', false], ['holding a tracked file', true]])('[AC3] nothing at or under .conductor/ is listed with .conductor/ %s', (_name, tracked) => {
    driveTo('qa', qaRun(tracked));
    write('.conductor/extra/new.test.js');
    const { list } = installList();
    expect(list).toBe(BASE_LIST);
    expect(list).not.toContain('.conductor');
  });

  it('[AC4] a .gitignore rule added with the test file it ignores lists both', () => {
    driveTo('qa', qaRun());
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\ntests/gen.test.js\n');
    write('tests/gen.test.js');
    const { r, list } = installList();
    expect(list).toBe('A .claude/memory/\nM .gitignore\nA docs/specs/\nA docs/specs/demo-design.md\nA tests/gen.test.js\n');
    expect(lastLine(r)).toBe(changeLine(4, 1));
  });

  it('[AC5] an ignored path holding a space is listed byte for byte', () => {
    driveTo('qa', qaRun());
    exclude('cache dir/');
    write('tests/cache dir/x.test.js');
    expect(installList().list).toBe(`${BASE_LIST}A tests/cache dir/\n`);
  });

  it('[AC6] a corrupt index makes the list unavailable and removes the earlier file', () => {
    driveTo('qa', qaRun());
    installList();
    writeFileSync(join(root, '.git', 'index'), 'not an index\n');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe('change files: unavailable (git cannot compare the work tree with the base commit); no failing test is known');
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC9] an ignored file in a new directory that also holds files no rule ignores is covered by the directory', () => {
    driveTo('qa', qaRun());
    exclude('*.ign.js');
    write('newdir/a.js');
    write('newdir/b.ign.js');
    const { r, list } = installList();
    expect(list).toBe(`${BASE_LIST}A newdir/\nA newdir/a.js\n`);
    expect(list).not.toContain('b.ign.js');
    expect(lastLine(r)).toBe(changeLine(5, 0));
  });
});

describe('test-writer in the Build band [FEAT-033]', () => {
  const claudeMd = (line) => writeFileSync(join(root, 'CLAUDE.md'), `## Development Commands\n${line}\n`);

  it('[O1] start with no Test files line records the default surface', () => {
    const r = orch(['start', 'FEAT-033']);
    expect(r.status).toBe(0);
    expect(runFile().test_surface).toEqual(['tests/**']);
    expect(r.out).toContain('; test command: npm test; test surface tests/** (default); audit rounds: 2');
  });

  it('[O2] start records the globs of a CLAUDE.md Test files line', () => {
    claudeMd('- Test files: src/**/*.test.ts, e2e/**');
    const r = orch(['start', 'FEAT-033']);
    expect(r.status).toBe(0);
    expect(runFile().test_surface).toEqual(['src/**/*.test.ts', 'e2e/**']);
    expect(r.out).toContain('; test surface src/**/*.test.ts, e2e/** (claude-md);');
  });

  it.each(['scripts/**', '.claude/hooks/**', '**/__tests__/**', '../t/**', 'tests/[ab]/**', 'docs/specs/**'])('[O3] start refuses `- Test files: %s`', (glob) => {
    claudeMd(`- Test files: ${glob}`);
    const r = orch(['start', 'FEAT-033']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`ORCH_TEST_SURFACE_INVALID: \`- Test files: ${glob}\`: \`${glob}\``)).toBe(true);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  // ---- the router: the split, the order, the scopes (Task 4) ----
  const testTask = (n, lines) => `### Task ${n}: thing ${n}\n\n**Files:**\n${lines.join('\n')}\n\n- [ ] **Step 1: do it**\n`;
  const TESTED = '# Demo Plan\n\n' + testTask(1, ['- Create: `scripts/foo.mjs`', '- Test: `tests/scripts/foo.test.js`']) + '\n' + task(2, ['src/b.js']) + '\n## Test List\n';
  const ONE_TEST = '# Demo Plan\n\n' + testTask(1, ['- Modify: `src/a.js`', '- Test: `tests/a.test.js`']) + '\n## Test List\n';
  const withPrep = (extra = () => {}) => () => { agents(['test-writer']); extra(); };
  const atBuild = (planText, opts = {}) => driveTo('code', { planText, prep: withPrep(), ...opts });
  const writerSay = (f, extra) => `Done.\nObservation: fine.\n${handbackLine('test-writer', 'build_executed', { v: 7, f, ...extra })}\n`;
  const codeSay = (f, extra) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', { f, ...extra })}\n`;
  const patchRun = (edit) => { const run = runFile(); edit(run); runFileText(JSON.stringify(run, null, 2) + '\n'); };
  const NEXT = (role, what) => `orchestrate: install ${role}: the next step is ${what}`;
  // The plan step of driveTo, up to the approval, whose result is returned.
  function approveTo(planText, { before = () => {}, ...opts } = {}) {
    driveTo('plan', { planText, prep: withPrep(), ...opts });
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    before();
    return orch(approveArgs('plan'));
  }
  const installed = (role) => { const r = orch(['install', role]); expect(r.status).toBe(0); return envelope().ops.scope; };
  const handed = (role, input) => { const r = orch(['handback', role], { input }); expect(r.status).toBe(0); return r; };
  const anchored = () => ({ sys: { c: envelope().sys.c } });
  const gitRoot = () => { fixtureGit('init', '-q'); fixtureCommit(); };
  const surfaceMd = (line) => writeFileSync(join(root, 'CLAUDE.md'), `## Development Commands\n${line}\n`);

  it('[R1] splitTask separates the task\'s tests from its other files', () => {
    const [task1] = extractTasks(TESTED);
    expect(orchestrateModule.splitTask(task1, ['tests/**'])).toEqual({ tests: ['tests/scripts/foo.test.js'], files: ['scripts/foo.mjs'], outside: undefined });
  });

  it('[R2] splitTask reads the surface it is given, and folds case', () => {
    const typed = extractTasks(testTask(1, ['- Create: `src/a.ts`', '- Test: `src/a.test.ts`', '- Modify: `e2e/x.spec.ts`']))[0];
    expect(orchestrateModule.splitTask(typed, ['src/**/*.test.ts', 'e2e/**'])).toMatchObject({ tests: ['src/a.test.ts', 'e2e/x.spec.ts'], files: ['src/a.ts'] });
    const cased = extractTasks(testTask(1, ['- Modify: `Tests/A.test.js`']))[0];
    expect(orchestrateModule.splitTask(cased, ['tests/**']).tests).toEqual(['Tests/A.test.js']);
  });

  it('[R3] splitTask names a Test: line outside the surface', () => {
    const stray = extractTasks(testTask(1, ['- Test: `src/a.test.ts`']))[0];
    expect(orchestrateModule.splitTask(stray, ['tests/**']).outside).toBe('src/a.test.ts');
  });

  const R4 = { ...blank, gate: 'define_approved', approvals: { spec: {}, plan: {} }, test_surface: ['tests/**'], tasks: { ids: ['Task 1', 'Task 2'], done: 0, tested: ['Task 1'] } };
  const TASK_DONE = [{ role: 'test-writer', task: 'Task 1' }, { role: 'code', task: 'Task 1' }];
  const FIX_BOTH = { role: 'audit', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js', 'tests/a.test.js'], review: '.conductor/handback/audit-1.txt', sha256: 'a'.repeat(64) } };
  const FIX_SRC = { ...FIX_BOTH, fix: { ...FIX_BOTH.fix, files: ['src/a.js'] } };
  const BUILT = [...hb('spec', 'plan'), ...TASK_DONE, { role: 'code', task: 'Task 2' }];
  const { test_surface: _dropped, ...NO_SURFACE_RUN } = R4;
  it.each([
    ['(a) no writer entry yet', R4, hb('spec', 'plan'), { role: 'test-writer', task: 'Task 1' }],
    ['(b) after the writer', R4, [...hb('spec', 'plan'), TASK_DONE[0]], { role: 'code', task: 'Task 1' }],
    ['(c) the next task is untested', { ...R4, tasks: { ...R4.tasks, done: 1 } }, [...hb('spec', 'plan'), ...TASK_DONE], { role: 'code', task: 'Task 2' }],
    ['(d) a run with no surface', NO_SURFACE_RUN, hb('spec', 'plan'), { role: 'code', task: 'Task 1' }],
    ['(e) a fix naming a test file', { ...R4, tasks: { ...R4.tasks, done: 2 } }, [...BUILT, FIX_BOTH], { role: 'test-writer', fix: 1 }],
    ['(f) after that fix round\'s writer', { ...R4, tasks: { ...R4.tasks, done: 2 } }, [...BUILT, FIX_BOTH, { role: 'test-writer', fix: 1 }], { role: 'code', fix: 1 }],
    ['(g) a fix naming only source', { ...R4, tasks: { ...R4.tasks, done: 2 } }, [...BUILT, FIX_SRC], { role: 'code', fix: 1 }],
    ['(h) (e) on a run with no surface', { ...NO_SURFACE_RUN, tasks: { ...R4.tasks, done: 2 } }, [...BUILT, FIX_BOTH], { role: 'code', fix: 1 }],
  ])('[R4] nextStep %s', (_name, run, handbacks, expected) => {
    expect(nextStep({ ...run, handbacks })).toEqual(expected);
  });

  it('[R5] the writer\'s hand-back never crosses the band boundary', () => {
    expect(forwardGate({ gate: 'define_approved', tasks: { ids: ['Task 1'], done: 0 } }, 'test-writer', 'build_executed')).toBe('define_approved');
  });

  it('[R6] approve plan records the tasks that carry a test, and its line is unchanged', () => {
    const r = approveTo(TESTED);
    expect(r.out).toMatch(/^plan approved: define_approved, 2 task\(s\); sha256 [0-9a-f]{64}$/);
    expect(runFile().tasks).toEqual({ ids: ['Task 1', 'Task 2'], done: 0, tested: ['Task 1'] });
  });

  it('[R7] code waits for the writer of a tested task', () => {
    atBuild(TESTED);
    const r = orch(['install', 'code', '--check']);
    expect(r.status).toBe(2);
    expect(r.err).toBe(NEXT('code', 'install test-writer'));
  });

  it('[R8] install test-writer holds only the task\'s test files and names no model', () => {
    atBuild(TESTED);
    const r = orch(['install', 'test-writer']);
    expect(r.status).toBe(0);
    expect(envelope()).toMatchObject({ v: 7, sys: { role: 'test-writer', tk: 'RW', ph: 'impl' }, ops: { scope: ['tests/scripts/foo.test.js'], gate: 'define_approved' } });
    expect(r.out).not.toContain('model:');
  });

  it('[R9] the writer\'s hand-back is recorded for its task and moves neither gate nor task', () => {
    atBuild(TESTED);
    orch(['install', 'test-writer']);
    const r = handed('test-writer', writerSay(['tests/scripts/foo.test.js:C']));
    // BUG-092: the fixture is no git work tree, so install recorded the split check as unavailable.
    expect(r.out).toBe('test-writer handed back build_executed; split check: unavailable (the project is not a git work tree)');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'test-writer', gate: 'build_executed', task: 'Task 1' });
    expect(runFile().gate).toBe('define_approved');
    expect(runFile().tasks.done).toBe(0);
  });

  it('[R10] code follows the writer with the task\'s other files, and the next task has no writer', () => {
    atBuild(TESTED);
    orch(['install', 'test-writer']);
    handed('test-writer', writerSay(['tests/scripts/foo.test.js:C']));
    expect(installed('code')).toEqual(['scripts/foo.mjs', PLAN]);
    handed('code', codeSay(['scripts/foo.mjs:C']));
    expect(runFile().tasks.done).toBe(1);
    const r = orch(['install', 'test-writer', '--check']);
    expect(r.status).toBe(2);
    expect(r.err).toBe(NEXT('test-writer', 'install code'));
    expect(installed('code')).toEqual(['src/b.js', PLAN]);
  });

  const THREE = '# Demo Plan\n\n' + testTask(1, ['- Create: `scripts/foo.mjs`', '- Test: `tests/scripts/foo.test.js`']) + '\n' + task(2, ['src/b.js'])
    + '\n' + testTask(3, ['- Modify: `src/c.js`', '- Create: `tests/fixtures/c.json`', '- Test: `tests/c.test.js`']) + '\n## Test List\n';
  it('[R11] [E2] no code envelope holds a test-surface path and no writer envelope holds any other', () => {
    atBuild(THREE);
    const seen = [];
    for (let step = nextStep(runFile()); step.role === 'code' || step.role === 'test-writer'; step = nextStep(runFile())) {
      seen.push([step.role, installed(step.role)]);
      handed(step.role, step.role === 'code' ? say('code', 'build_executed') : writerSay([]));
    }
    expect(seen.map(([role]) => role)).toEqual(['test-writer', 'code', 'code', 'test-writer', 'code']);
    for (const [role, scope] of seen) {
      for (const p of scope) expect(/^tests\//i.test(p)).toBe(role === 'test-writer');
    }
  });

  it('[R12] a recorded surface drives the split', () => {
    const plan1 = '# Demo Plan\n\n' + testTask(1, ['- Create: `src/a.ts`', '- Test: `src/a.test.ts`']) + '\n## Test List\n';
    atBuild(plan1, { prep: withPrep(() => surfaceMd('- Test files: src/**/*.test.ts')) });
    expect(installed('test-writer')).toEqual(['src/a.test.ts']);
    handed('test-writer', writerSay(['src/a.test.ts:C']));
    expect(installed('code')).toEqual(['src/a.ts', PLAN]);
  });

  it('[R13] approve plan refuses a Test: line outside the surface', () => {
    const r = approveTo('# Demo Plan\n\n' + testTask(1, ['- Test: `src/a.test.ts`']) + '\n## Test List\n');
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_TEST_OUTSIDE_SURFACE: Task 1 declares src/a.test.ts with Test: outside the test surface [tests/**]');
    expect(runFile().approvals.plan).toBeNull();
    expect(runFile().halt.code).toBe('ORCH_TEST_OUTSIDE_SURFACE');
  });

  it('[R14] a Create: line inside the surface belongs to the writer', () => {
    approveTo('# Demo Plan\n\n' + testTask(1, ['- Modify: `src/a.js`', '- Create: `tests/fixtures/x.json`']) + '\n## Test List\n');
    expect(runFile().tasks.tested).toEqual(['Task 1']);
    expect(installed('test-writer')).toEqual(['tests/fixtures/x.json']);
  });

  it('[R15] a tests-only task gives code the plan alone', () => {
    atBuild('# Demo Plan\n\n' + testTask(1, ['- Test: `tests/only.test.js`']) + '\n## Test List\n');
    expect(installed('test-writer')).toEqual(['tests/only.test.js']);
    handed('test-writer', writerSay(['tests/only.test.js:C']));
    expect(installed('code')).toEqual([PLAN]);
  });

  it('[R16] a task with an empty Files block still halts approve plan', () => {
    const r = approveTo('# Demo Plan\n\n' + testTask(1, []) + '\n## Test List\n');
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_EMPTY_SCOPE: Task 1 declares no files');
  });

  it('[R17] twenty-one test files halt over the scope cap', () => {
    const lines = Array.from({ length: 21 }, (_, i) => `- Test: \`tests/t${i}.test.js\``);
    const r = approveTo('# Demo Plan\n\n' + testTask(1, lines) + '\n## Test List\n');
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SCOPE_OVER_CAP: Task 1 needs 21 scope entries; the cap is 20');
  });

  const RETURN_BOTH = auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1', '- [major] tests/a.test.js:3 — misses a case']);
  const RETURN_TEST = auditReport('VERDICT: RETURN', ['- [blocker] tests/a.test.js:3 — misses a case']);
  // A one-task plan built through the writer and code, with the audit installed.
  function atAudit() {
    atBuild(ONE_TEST);
    orch(['install', 'test-writer']);
    handed('test-writer', writerSay(['tests/a.test.js:C']));
    orch(['install', 'code']);
    handed('code', codeSay(['src/a.js:M']));
    orch(['install', 'audit']);
  }

  it('[R18] a fix round naming both kinds of file runs the writer, then code with the source', () => {
    atAudit();
    expect(orch(['handback', 'audit'], { input: RETURN_BOTH }).status).toBe(0);
    const check = orch(['install', 'test-writer', '--check']);
    expect(check.status).toBe(0);
    const [json, note] = check.out.split('\n');
    expect(JSON.parse(json).ops.scope).toEqual(['tests/a.test.js']);
    expect(note).toMatch(/^fix round 1 of 2: review /);
    expect(installed('test-writer')).toEqual(['tests/a.test.js']);
    handed('test-writer', writerSay(['tests/a.test.js:M']));
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'test-writer', fix: 1 });
    expect(installed('code')).toEqual(['src/a.js']);
    handed('code', codeSay(['src/a.js:M']));
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
    expect(orch(['install', 'audit', '--check']).status).toBe(0);
  });

  it('[R19] a fix round naming only tests leaves code an empty scope', () => {
    atAudit();
    expect(orch(['handback', 'audit'], { input: RETURN_TEST }).status).toBe(0);
    orch(['install', 'test-writer']);
    handed('test-writer', writerSay(['tests/a.test.js:M']));
    expect(installed('code')).toEqual([]);
    handed('code', codeSay([], { scope: [] }));
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
  });

  it('[R20] a fix round with no test file is today\'s', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    const r = orch(['install', 'test-writer', '--check']);
    expect(r.status).toBe(2);
    expect(r.err).toBe(NEXT('test-writer', 'install code'));
  });

  const LEGACY = 'not-configured (run predates FEAT-033)';
  it('[R21] a run from before FEAT-033 keeps code alone, with today\'s scopes and a note', () => {
    approveTo(TESTED, { before: () => patchRun((run) => { delete run.test_surface; }) });
    expect(runFile().tasks).not.toHaveProperty('tested');
    expect(installed('code')).toEqual(['scripts/foo.mjs', 'tests/scripts/foo.test.js', PLAN]);
    const r = handed('code', codeSay(['scripts/foo.mjs:C']));
    expect(r.out).toBe(`code handed back build_executed; test-writer=${LEGACY}`);
    expect(runFile().handbacks.at(-1).test_writer).toBe(LEGACY);
    expect(orch(['install', 'test-writer', '--check']).err).toBe(NEXT('test-writer', 'install code'));
  });

  it('[R22] the build review line of a run from before FEAT-033 carries the note', () => {
    driveTo('qa', { start: ['--unattended'] });
    patchRun((run) => { delete run.test_surface; });
    const r = orch(['delegate', 'build', '--check']);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`; test-writer=${LEGACY}; source `);
  });

  it('[R23] the build review lists the writer\'s files first, in record order, with no note', () => {
    atBuild(TESTED, { start: ['--unattended'], seat: true });
    orch(['install', 'test-writer']);
    handed('test-writer', writerSay(['tests/scripts/foo.test.js:C']));
    orch(['install', 'code']);
    handed('code', codeSay(['scripts/foo.mjs:C', `${PLAN}:M`]));
    orch(['install', 'code']);
    handed('code', say('code', 'build_executed'));
    orch(['install', 'audit']);
    handed('audit', say('audit', 'build_executed'));
    orch(['install', 'security']);
    handed('security', securityReport());
    const r = orch(['delegate', 'build', '--check']);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`files tests/scripts/foo.test.js, scripts/foo.mjs, ${PLAN}`);
    expect(r.out).not.toContain('test-writer=');
  });

  it('[R24] a test_surface that is not a list halts approve plan and install test-writer', () => {
    const r = approveTo(TESTED, { before: () => patchRun((run) => { run.test_surface = 'tests/**'; }) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_TEST_SURFACE_INVALID: /);
    expect(orch(['end', '--abandon']).status).toBe(0);
    atBuild(TESTED);
    patchRun((run) => { run.test_surface = 'tests/**'; });
    expect(orch(['install', 'test-writer']).err).toMatch(/^ORCH_TEST_SURFACE_INVALID: /);
  });

  it('[R25] a writer hand-back below v7 halts', () => {
    atBuild(TESTED);
    orch(['install', 'test-writer']);
    const r = orch(['handback', 'test-writer'], { input: writerSay(['tests/scripts/foo.test.js:C'], { v: 3 }) });
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_HANDBACK_INVALID: a test-writer hand-back must be a v7 envelope, got v3');
  });

  it('[R26] a writer hand-back listing a source file halts', () => {
    atBuild(TESTED);
    orch(['install', 'test-writer']);
    const r = orch(['handback', 'test-writer'], { input: writerSay(['src/x.js:C']) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_HANDBACK_OUT_OF_SCOPE: test-writer lists src\/x\.js in ops\.f/);
  });

  it('[R27] a writer report with no hand-back line halts', () => {
    atBuild(TESTED);
    orch(['install', 'test-writer']);
    const r = orch(['handback', 'test-writer'], { input: 'Done.\n' });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_HANDBACK_MISSING: /);
  });

  it('[R28] resume after a halted writer keeps both approvals and re-dispatches it', () => {
    atBuild(TESTED, { prep: withPrep(gitRoot) });
    orch(['install', 'test-writer']);
    expect(orch(['handback', 'test-writer'], { input: writerSay(['src/x.js:C']) }).err).toMatch(/^ORCH_HANDBACK_OUT_OF_SCOPE: /);
    const r = orch(['resume']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('kept 4 record(s), dropped 0');
    expect(r.out).toContain('next: install test-writer (task 1 of 2)');
  });

  it('[R29] resume keeps a finished task\'s writer and code entries, in record order', () => {
    atBuild(TESTED, { prep: withPrep(gitRoot) });
    orch(['install', 'test-writer']);
    handed('test-writer', writerSay(['tests/scripts/foo.test.js:C'], anchored()));
    orch(['install', 'code']);
    handed('code', codeSay(['scripts/foo.mjs:C'], anchored()));
    orch(['install', 'code']);
    expect(orch(['handback', 'code'], { input: codeSay(['src/z.js:C'], anchored()) }).err).toMatch(/^ORCH_HANDBACK_OUT_OF_SCOPE: /);
    const r = orch(['resume']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('next: install code (task 2 of 2)');
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer', 'code']);
  });

  it('[R30] test-writer takes no model of its own and does not hand code its model', () => {
    atBuild(TESTED, { prep: withPrep(() => configured('default')()) });
    const w = orch(['install', 'test-writer']);
    expect(w.status).toBe(0);
    expect(w.out).not.toContain('model:');
    handed('test-writer', writerSay(['tests/scripts/foo.test.js:C']));
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('model');
    expect(lastLine(orch(['install', 'code']).out)).toBe('model: sonnet');
  });

  it('[R31] there is no ad-hoc test-writer envelope', () => {
    agents();
    const r = orch(['envelope', 'test-writer']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: usage: orchestrate.mjs envelope <spec|plan|audit|qa|docs|release|analyst|ux> [--item <label>] | --clear');
  });
});

describe('test-surface split at hand-back [BUG-092]', () => {
  const testTask = (n, lines) => `### Task ${n}: thing ${n}\n\n**Files:**\n${lines.join('\n')}\n\n- [ ] **Step 1: do it**\n`;
  const SPLIT = '# Demo Plan\n\n' + testTask(1, ['- Modify: `src/a.js`', '- Test: `tests/a.test.js`']) + '\n## Test List\n';
  const LEGACY = 'not-configured (run predates FEAT-033)';
  const write = (rel, text = 'x\n') => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const patchRun = (edit) => { const run = runFile(); edit(run); runFileText(JSON.stringify(run, null, 2) + '\n'); };
  const writerSay = (f) => `Done.\nObservation: fine.\n${handbackLine('test-writer', 'build_executed', { v: 7, f })}\n`;
  const codeSay = (f) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', { f })}\n`;
  const writerDone = () => writerSay(['tests/a.test.js:C']);
  // The base commit holds src/a.js, src/base.js and an ignore rule for coverage/; base() adds more before the commit.
  const atWriter = ({ git = true, base = () => {} } = {}) => driveTo('code', { planText: SPLIT, prep: () => {
    agents(['test-writer']);
    if (!git) return;
    write('.gitignore', 'coverage/\n');
    write('src/a.js', 'a1\n');
    write('src/base.js', 'v1\n');
    base();
    fixtureGit('init', '-q');
    fixtureCommit();
  } });
  const install = (role) => { const r = orch(['install', role]); expect(r.status).toBe(0); return r; };
  const handBack = (role, input) => orch(['handback', role], { input });
  const crossed = (role, paths) => `ORCH_HANDBACK_SURFACE_CROSSED: ${role} changed ${paths} during its dispatch, ${role === 'code' ? 'inside' : 'outside'} the test surface ["tests/**"]`;
  const UNVERIFIED = 'ORCH_HANDBACK_SPLIT_UNVERIFIED: no valid fingerprint of the tree recorded at install for test-writer; resume to re-dispatch it';
  const atCode = () => { atWriter(); install('test-writer'); write('tests/a.test.js'); expect(handBack('test-writer', writerDone()).status).toBe(0); install('code'); };
  // BUG-098: what install records beside the files; the system git config may name its own core.excludesFile, so only its shape is pinned here.
  const anchorOf = () => ({
    head: fixtureGit('rev-parse', 'HEAD').stdout.trim(),
    ignores: { 'info/exclude': existsSync(join(root, '.git', 'info', 'exclude')) ? sha('.git/info/exclude') : 'absent', 'core.excludesFile': expect.stringMatching(/^(?:[0-9a-f]{64}|absent)$/) },
  });

  it('[AC6] install test-writer records a fingerprint of the dirty set for its role; install --check records none', () => {
    atWriter();
    write('src/dirty.js', 'd\n');
    expect(orch(['install', 'test-writer', '--check']).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
    install('test-writer');
    expect(runFile().build_tree).toEqual({ role: 'test-writer', ...anchorOf(), files: { [SPEC]: sha(SPEC), 'src/dirty.js': sha('src/dirty.js') } });
  });

  it('[AC6] install code records its own fingerprint, and install audit records none', () => {
    atCode();
    expect(runFile().build_tree).toEqual({ role: 'code', ...anchorOf(), files: { [SPEC]: sha(SPEC), 'tests/a.test.js': sha('tests/a.test.js') } });
    write('src/a.js', 'a2\n');
    expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
    install('audit');
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it('[AC7] test-writer changing a source file it does not list halts and records nothing', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('src/a.js', 'a2\n');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(crossed('test-writer', 'src/a.js'));
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan']);
    expect(runFile().halt.code).toBe('ORCH_HANDBACK_SURFACE_CROSSED');
  });

  it('[AC7] test-writer with an empty ops.f still halts on a source file it created', () => {
    atWriter();
    install('test-writer');
    write('src/new.js');
    expect(handBack('test-writer', writerSay([])).err).toBe(crossed('test-writer', 'src/new.js'));
  });

  it('[AC7] code changing a test file it does not list halts and records nothing', () => {
    atCode();
    write('src/a.js', 'a2\n');
    write('tests/a.test.js', 'rewritten\n');
    const r = handBack('code', codeSay(['src/a.js:M']));
    expect(r.status).toBe(1);
    expect(r.err).toBe(crossed('code', 'tests/a.test.js'));
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
  });

  it('[AC7] several crossings are named sorted and comma-separated', () => {
    atWriter();
    install('test-writer');
    write('src/b.js');
    write('lib/z.js');
    write('src/a.js', 'a2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'lib/z.js, src/a.js, src/b.js'));
  });

  it('[AC7] a fix round is checked the same way', () => {
    driveTo('audit', { prep: () => { write('src/a.js', 'a1\n'); fixtureGit('init', '-q'); fixtureCommit(); } });
    install('audit');
    expect(handBack('audit', auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1'])).status).toBe(0);
    install('code');
    expect(runFile().build_tree.role).toBe('code');
    write('tests/z.test.js');
    expect(handBack('code', codeSay(['src/a.js:M'])).err).toBe(crossed('code', 'tests/z.test.js'));
  });

  it('[AC8] a dirty file modified again counts as changed, and a dirty file left alone does not', () => {
    atWriter();
    write('src/old.js', 'o1\n');
    write('src/keep.js', 'k1\n');
    install('test-writer');
    write('src/old.js', 'o2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/old.js'));
  });

  it.each([
    ['reverted to HEAD', () => write('src/base.js', 'v2\n'), () => write('src/base.js', 'v1\n')],
    ['deleted', () => {}, () => rmSync(join(root, 'src', 'base.js'))],
  ])('[AC8] a tracked file %s during the dispatch counts as changed', (_name, before, during) => {
    atWriter();
    before();
    install('test-writer');
    during();
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/base.js'));
  });

  it('[AC9] the router\'s files, ignored files and unlisted changes on the role\'s own side do not halt', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('tests/extra.test.js');
    write('.conductor/handback/test-writer.txt', writerDone());
    write('coverage/index.html');
    writeFileSync(join(root, ENVELOPE_FILE), `${envelopeText()}\n`);
    runFileText(`${JSON.stringify(runFile())}\n`);
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(0);
    expect(r.out).toBe('test-writer handed back build_executed');
    install('code');
    write('src/a.js', 'a2\n');
    write('src/extra.js');
    expect(handBack('code', codeSay(['src/a.js:M'])).out).toBe('code handed back build_executed');
  });

  it('[AC10] a run without a test surface records no fingerprint and runs no check', () => {
    driveTo('code', { prep: () => { fixtureGit('init', '-q'); fixtureCommit(); } });
    patchRun((run) => { delete run.test_surface; });
    install('code');
    expect(runFile()).not.toHaveProperty('build_tree');
    write('tests/x.test.js');
    expect(handBack('code', codeSay([])).out).toBe(`code handed back build_executed; test-writer=${LEGACY}`);
  });

  it('[AC10] a fingerprint unavailable at install records the hand-back with a split-check note', () => {
    atWriter({ git: false });
    install('test-writer');
    expect(runFile().build_tree).toEqual({ role: 'test-writer', unavailable: 'the project is not a git work tree' });
    write('src/a.js', 'a2\n');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(0);
    expect(r.out).toBe('test-writer handed back build_executed; split check: unavailable (the project is not a git work tree)');
    expect(runFile().handbacks.at(-1).split_check).toBe('unavailable (the project is not a git work tree)');
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it.each([
    ['that is missing', (run) => { delete run.build_tree; }],
    ['that is not an object', (run) => { run.build_tree = 'x'; }],
    ['taken for another role', (run) => { run.build_tree.role = 'code'; }],
    ['holding a hash that is not a string', (run) => { run.build_tree.files[SPEC] = 1; }],
    ['holding both files and unavailable', (run) => { run.build_tree.unavailable = 'no git'; }],
    ['with an empty unavailable', (run) => { run.build_tree = { role: 'test-writer', unavailable: '' }; }],
  ])('[AC11] a fingerprint %s halts unverified, and resume re-dispatches with a fresh one', (_name, edit) => {
    atWriter();
    install('test-writer');
    patchRun(edit);
    write('tests/a.test.js');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(UNVERIFIED);
    expect(runFile().handbacks).toHaveLength(2);
    expect(orch(['resume']).status).toBe(0);
    install('test-writer');
    expect(runFile().build_tree.files['tests/a.test.js']).toBe(sha('tests/a.test.js'));
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  it.each([
    ['the work tree is gone', 'the project is not a git work tree',
      () => renameSync(join(root, '.git'), join(root, '.git-off')), () => renameSync(join(root, '.git-off'), join(root, '.git'))],
    ['the index is corrupt', 'git cannot list the changed files',
      () => writeFileSync(join(root, '.git', 'index'), 'not an index\n'), () => { rmSync(join(root, '.git', 'index')); fixtureGit('reset', '-q'); }],
  ])('[AC11] a recorded fingerprint halts unverified when %s at hand-back', (_name, reason, breakGit, repair) => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    breakGit();
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_HANDBACK_SPLIT_UNVERIFIED: git cannot list the tree (${reason}), so test-writer's changes cannot be checked against the test surface; resume to re-dispatch it`);
    expect(runFile().handbacks).toHaveLength(2);
    repair();
    expect(orch(['resume']).status).toBe(0);
    install('test-writer');
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  it('[AC12] a recorded hand-back removes the fingerprint', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    expect(handBack('test-writer', writerDone()).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it('[AC12] resume drops the fingerprint, and the re-install takes the crossed file as baseline', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('src/a.js', 'a2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/a.js'));
    expect(runFile().build_tree.role).toBe('test-writer');
    expect(orch(['resume']).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
    install('test-writer');
    expect(runFile().build_tree.files['src/a.js']).toBe(sha('src/a.js'));
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  // BUG-098: the hand-back diffs against the HEAD install recorded, and a moved HEAD or an edited ignore file outside the tree is a crossing.
  describe('HEAD and out-of-tree ignore files recorded at install [BUG-098]', () => {
    const headSha = () => fixtureGit('rev-parse', 'HEAD').stdout.trim();
    const commit = (...args) => expect(fixtureGit('commit', '-q', ...args).status).toBe(0);
    const moved = (role, from, to) => `ORCH_HANDBACK_SURFACE_CROSSED: ${role} moved HEAD from ${from} to ${to} during its dispatch`;
    const crossing = (role, paths) => crossed(role, paths).slice('ORCH_HANDBACK_SURFACE_CROSSED: '.length);
    const ignoreEdited = (role, labels) => `${role} changed the ignore file ${labels} during its dispatch`;
    const excludeWithRule = (rule) => write('.git/info/exclude', `${existsSync(join(root, '.git', 'info', 'exclude')) ? readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8') : ''}${rule}\n`);

    it('[AC2] code committing a new test file halts naming the move and the file, and records nothing', () => {
      atCode();
      const before = headSha();
      write('src/a.js', 'a2\n');
      write('tests/b.test.js');
      fixtureGit('add', 'tests/b.test.js');
      commit('-m', 'sneak');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(`${moved('code', before, headSha())}; ${crossing('code', 'tests/b.test.js')}`);
      expect(before).toMatch(/^[0-9a-f]{40}$/);
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
      expect(runFile().halt.code).toBe('ORCH_HANDBACK_SURFACE_CROSSED');
    });

    it('[AC3] test-writer committing a source change halts naming the move and the file outside the surface', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      write('tests/a.test.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(`${moved('test-writer', before, headSha())}; ${crossing('test-writer', 'src/a.js')}`);
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan']);
    });

    it('[AC4] code committing only a file on its own side halts naming the move and no path', () => {
      atCode();
      const before = headSha();
      write('src/a.js', 'a2\n');
      commit('-am', 'own side');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(moved('code', before, headSha()));
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
    });

    it('[AC5] code adding a rule to .git/info/exclude that hides a new test file halts naming info/exclude', () => {
      atCode();
      excludeWithRule('tests/hidden.test.js');
      write('tests/hidden.test.js');
      write('src/a.js', 'a2\n');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(`ORCH_HANDBACK_SURFACE_CROSSED: ${ignoreEdited('code', 'info/exclude')}`);
    });

    it('[AC5] test-writer editing a repository-level core.excludesFile halts naming core.excludesFile', () => {
      atWriter();
      expect(fixtureGit('config', 'core.excludesFile', join(root, '.git', 'cc-ignore')).status).toBe(0);
      write('.git/cc-ignore', 'coverage/\n');
      install('test-writer');
      expect(runFile().build_tree.ignores['core.excludesFile']).toBe(sha('.git/cc-ignore'));
      write('.git/cc-ignore', 'coverage/\nsrc/hidden.js\n');
      write('src/hidden.js');
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(`ORCH_HANDBACK_SURFACE_CROSSED: ${ignoreEdited('test-writer', 'core.excludesFile')}`);
    });

    it('[AC5] a move, an ignore edit and crossed paths are named in that order', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      excludeWithRule('src/hidden.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      write('src/new.js');
      const r = handBack('test-writer', writerDone());
      expect(r.err).toBe(`${moved('test-writer', before, headSha())}; ${ignoreEdited('test-writer', 'info/exclude')}; ${crossing('test-writer', 'src/a.js, src/new.js')}`);
    });

    it('[AC6] with no commit at install, a first commit during the dispatch halts naming the move from no commit', () => {
      driveTo('code', { planText: SPLIT, prep: () => { agents(['test-writer']); write('src/a.js', 'a1\n'); fixtureGit('init', '-q'); } });
      install('test-writer');
      expect(runFile().build_tree.head).toBeNull();
      write('tests/a.test.js');
      fixtureGit('add', 'tests/a.test.js');
      commit('-m', 'first');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(moved('test-writer', 'no commit', headSha()));
    });

    it.each([
      ['no head', (run) => { delete run.build_tree.head; }],
      ['no ignores', (run) => { delete run.build_tree.ignores; }],
      ['a head that is no object name', (run) => { run.build_tree.head = 'HEAD'; }],
      ['an ignores record missing a label', (run) => { delete run.build_tree.ignores['core.excludesFile']; }],
    ])('[AC7] a files fingerprint with %s halts unverified, and resume re-dispatches with a full one', (_name, edit) => {
      atWriter();
      install('test-writer');
      patchRun(edit);
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(UNVERIFIED);
      expect(runFile().handbacks).toHaveLength(2);
      expect(orch(['resume']).status).toBe(0);
      install('test-writer');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it('a HEAD moved and moved back is checked as an unmoved one, with BUG-092\'s message', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      write('tests/a.test.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      expect(fixtureGit('reset', '-q', '--soft', before).status).toBe(0);
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/a.js'));
    });

    it('a recorded commit git cannot diff against halts unverified', () => {
      atWriter();
      install('test-writer');
      patchRun((run) => { run.build_tree.head = '0'.repeat(40); });
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe('ORCH_HANDBACK_SPLIT_UNVERIFIED: git cannot list the tree (git cannot list the changed files), so test-writer\'s changes cannot be checked against the test surface; resume to re-dispatch it');
    });
  });

  // BUG-097: a link is recorded by its target string and a non-regular file by its type, neither opened; a file over the cap by size and mtime.
  describe('links and non-regular files in the fingerprint [BUG-097]', () => {
    const POSIX_SYMLINK = process.platform !== 'win32' && CAN_SYMLINK;
    // The target string as the platform reads it back, since Windows may spell an absolute target its own way.
    const linkValue = (rel) => `symlink:${createHash('sha256').update(readlinkSync(join(root, rel))).digest('hex')}`;
    const mkfifo = (abs) => expect(spawnSync('mkfifo', [abs]).status).toBe(0);
    const toFifo = (rel) => { rmSync(join(root, rel)); mkfifo(join(root, rel)); };
    const outside = (name, text) => { const abs = join(home, name); writeFileSync(abs, text); return abs; };

    it.skipIf(!CAN_SYMLINK)('[AC1] an untracked link to a file outside the project is recorded by its target string, and an edit of that file is no change', () => {
      atWriter();
      const target = outside('outside.txt', 'secret\n');
      symlinkSync(target, join(root, 'src', 'out-link'));
      install('test-writer');
      const { files } = runFile().build_tree;
      expect(files['src/out-link']).toBe(linkValue('src/out-link'));
      expect(Object.values(files)).not.toContain(createHash('sha256').update('secret\n').digest('hex'));
      writeFileSync(target, 'changed\n');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!CAN_SYMLINK)('[AC1] repointing an untracked link outside the test surface halts naming it', () => {
      atWriter();
      symlinkSync(outside('one.txt', '1\n'), join(root, 'src', 'out-link'));
      install('test-writer');
      rmSync(join(root, 'src', 'out-link'));
      symlinkSync(outside('two.txt', '1\n'), join(root, 'src', 'out-link'));
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/out-link'));
    });

    it.skipIf(!POSIX_SYMLINK)('[AC2] an untracked link to /dev/zero is recorded by its target string, and install and handback return', () => {
      atWriter();
      mkdirSync(join(root, 'tests'), { recursive: true });
      symlinkSync('/dev/zero', join(root, 'tests', 'zero'));
      install('test-writer');
      expect(runFile().build_tree.files['tests/zero']).toBe(linkValue('tests/zero'));
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC3] a link to a FIFO and a tracked file replaced by a FIFO are recorded unopened, and install code and handback code return', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      install('test-writer');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
      const pipe = join(home, 'pipe');
      mkfifo(pipe);
      symlinkSync(pipe, join(root, 'src', 'pipe-link'));
      toFifo('src/stream');
      install('code');
      expect(runFile().build_tree.files).toMatchObject({ 'src/pipe-link': linkValue('src/pipe-link'), 'src/stream': 'special:fifo' });
      write('src/a.js', 'a2\n');
      expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC4] a FIFO and a link outside the test surface left unchanged during test-writer do not halt', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      toFifo('src/stream');
      symlinkSync('a.js', join(root, 'src', 'link'));
      install('test-writer');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC4] a FIFO and a link outside the test surface created during test-writer halt naming both', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      install('test-writer');
      toFifo('src/stream');
      symlinkSync('a.js', join(root, 'src', 'link'));
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(crossed('test-writer', 'src/link, src/stream'));
    });

    it('[AC5] a regular file over 64 MiB is recorded by its size and mtime, and a new mtime counts as a change', () => {
      atWriter();
      const big = join(root, 'src', 'big.bin');
      writeFileSync(big, '');
      truncateSync(big, 64 * 1024 * 1024 + 1);
      utimesSync(big, 1700000000, 1700000000);
      install('test-writer');
      const st = statSync(big, { bigint: true });
      expect(runFile().build_tree.files['src/big.bin']).toBe(`large:${st.size}:${st.mtimeNs}`);
      utimesSync(big, 1700000100, 1700000100);
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/big.bin'));
    });

    it.skipIf(!POSIX_SYMLINK)('[AC7] a tracked directory replaced by a link elsewhere records its file as absent and the link by its target string', () => {
      atWriter({ base: () => write('lib/b.js', 'b1\n') });
      const elsewhere = join(home, 'elsewhere');
      mkdirSync(elsewhere);
      writeFileSync(join(elsewhere, 'b.js'), 'outside\n');
      rmSync(join(root, 'lib'), { recursive: true });
      symlinkSync(elsewhere, join(root, 'lib'));
      install('test-writer');
      const { files } = runFile().build_tree;
      expect(files).toMatchObject({ lib: linkValue('lib'), 'lib/b.js': 'absent' });
      expect(Object.values(files)).not.toContain(createHash('sha256').update('outside\n').digest('hex'));
    });

    it.skipIf(!CAN_SYMLINK)('[AC8] a symlinked core.excludesFile is hashed by its target, so an edit of the target halts naming core.excludesFile', () => {
      atWriter();
      const target = outside('ignore-target', 'coverage/\n');
      symlinkSync(target, join(root, '.git', 'cc-ignore'));
      expect(fixtureGit('config', 'core.excludesFile', join(root, '.git', 'cc-ignore')).status).toBe(0);
      install('test-writer');
      expect(runFile().build_tree.ignores['core.excludesFile']).toBe(createHash('sha256').update('coverage/\n').digest('hex'));
      writeFileSync(target, 'coverage/\nsrc/hidden.js\n');
      write('src/hidden.js');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe('ORCH_HANDBACK_SURFACE_CROSSED: test-writer changed the ignore file core.excludesFile during its dispatch');
    });

    it('[AC9] reads no fingerprinted path and no ignore file with readFileSync', () => {
      const src = readFileSync(SCRIPT, 'utf8');
      expect(src).not.toMatch(/\bcontentHash\b/);
      for (const name of ['treeFingerprint', 'treeAnchor', 'boundedHash', 'descriptorHash']) {
        const start = src.indexOf(`function ${name}(`);
        expect(start).toBeGreaterThan(-1);
        expect(src.slice(start, src.indexOf('\n}\n', start))).not.toContain('readFileSync');
      }
    });
  });

  // BUG-099: the fingerprint grows with the work tree, so install checks the run file's bound before it writes anything.
  describe('run-file bound at install [BUG-099]', () => {
    const ROOM = 8 * 1024;
    const runSize = () => statSync(join(root, RUN_FILE)).size;
    // Pads the recorded test-writer hand-back's stored SNAP until the run file is `room` bytes under the bound (over it when negative).
    const padRun = (room) => patchRun((run) => {
      const entry = run.handbacks.findLast((h) => h.role === 'test-writer');
      const fill = RUN_FILE_MAX_BYTES - room - Buffer.byteLength(JSON.stringify(run, null, 2) + '\n');
      entry.snap = entry.snap.replace('"pr":""', `"pr":"${'x'.repeat(fill)}"`);
    });
    const generate = (n) => { for (let i = 0; i < n; i++) write(`gen/f${String(i).padStart(3, '0')}.txt`, `${i}\n`); };
    const writerHandedBack = () => { atWriter(); install('test-writer'); write('tests/a.test.js'); expect(handBack('test-writer', writerDone()).status).toBe(0); };
    const FULL = /^ORCH_RUN_FILE_FULL: the run file would be (\d+) bytes with this code install, whose fingerprint lists 202 changed or untracked files, over the 8388608-byte bound that keeps it readable by the hooks; hide generated files behind an ignore rule, then resume, or end, then start$/;

    it('[AC1] install code halts ORCH_RUN_FILE_FULL when its fingerprint would carry the run file past the bound', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      const r = orch(['install', 'code']);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(FULL);
      expect(Number(r.err.match(FULL)[1])).toBeGreaterThan(RUN_FILE_MAX_BYTES);
    });

    it('[AC2] the halted install leaves the run file under the bound, without a fingerprint, and writes no envelope', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      const before = runFile();
      const envelope = envelopeText();
      expect(orch(['install', 'code']).status).toBe(1);
      const after = runFile();
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
      expect(after).not.toHaveProperty('build_tree');
      expect(after.role).toBe(before.role);
      expect(after.handbacks).toEqual(before.handbacks);
      expect(after.halt.code).toBe('ORCH_RUN_FILE_FULL');
      expect(envelopeText()).toBe(envelope);
    });

    it('[AC3] with the same padding and a smaller tree, install code succeeds under the bound', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(20);
      install('code');
      expect(runFile().role).toBe('code');
      expect(Object.keys(runFile().build_tree.files)).toHaveLength(22);
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
    });

    it('[AC4] an install that records no fingerprint halts on a run over the bound with the smaller-plan recovery', () => {
      writerHandedBack();
      install('code');
      write('src/a.js', 'a2\n');
      expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
      padRun(-1024);
      const before = runFile();
      const envelope = envelopeText();
      const r = orch(['install', 'audit']);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(/^ORCH_RUN_FILE_FULL: the run file would be \d+ bytes with this audit install, over the 8388608-byte bound that keeps it readable by the hooks; end, then start with a smaller plan$/);
      expect(runFile().role).toBe(before.role);
      expect(runFile().handbacks).toEqual(before.handbacks);
      expect(runFile().halt.code).toBe('ORCH_RUN_FILE_FULL');
      expect(envelopeText()).toBe(envelope);
    });

    it('[AC5] after the halt, resume and a reduced tree let the re-dispatch install and record its fingerprint', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      expect(orch(['install', 'code']).err).toMatch(FULL);
      expect(orch(['resume']).out).toMatch(/after ORCH_RUN_FILE_FULL .*; next: install test-writer/);
      rmSync(join(root, 'gen'), { recursive: true });
      install('test-writer');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
      install('code');
      expect(runFile()).toMatchObject({ role: 'code', build_tree: { role: 'code', files: { [SPEC]: sha(SPEC), 'tests/a.test.js': sha('tests/a.test.js') } } });
    });
  });
});

describe('control-plane paths for the release check [BUG-090]', () => {
  it.each(['package.json', 'package-lock.json', '.npmrc', 'sub/package.json', 'Package.JSON', '.claude/release-profile.json', 'package.json.', 'package.json::$DATA', 'PACKAG~1.JSO', 'p\u0430ckage.json'])('[AC13] isControlPlanePath counts %s', (path) => {
    expect(orchestrateModule.isControlPlanePath(path)).toBe(true);
  });

  it.each(['VERSION', 'CHANGELOG.md', 'AGENT-READABLE BACKLOG.md', 'notes.txt', 'src/a.js'])('[AC13] isControlPlanePath does not count %s', (path) => {
    expect(orchestrateModule.isControlPlanePath(path)).toBe(false);
  });

  it('[AC14] release.mjs and orchestrate.mjs, run with no arguments, print their usage and exit 2', () => {
    const release = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/release.mjs')], { encoding: 'utf8' });
    expect(release.status).toBe(2);
    expect(release.stderr).toMatch(/^release: RELEASE_USAGE: usage: release\.mjs /);
    const router = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    expect(router.status).toBe(2);
    expect(router.stderr).toBe('orchestrate: usage: orchestrate.mjs start|install|handback|approve|hash|review|delegate|resume|envelope|end\n');
  });

  it.each([['orchestrate.mjs', 'release.mjs'], ['release.mjs', 'orchestrate.mjs']])('[AC14] importing %s first, then %s, loads both and the predicate answers', (first, second) => {
    const urls = [first, second].map((f) => pathToFileURL(join(REPO_ROOT, 'scripts', f)).href);
    const code = `const mods = []; for (const u of ${JSON.stringify(urls)}) mods.push(await import(u)); const o = mods.find((m) => m.isControlPlanePath); process.stdout.write(String(o.isControlPlanePath('package.json')));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('true');
  });
});
