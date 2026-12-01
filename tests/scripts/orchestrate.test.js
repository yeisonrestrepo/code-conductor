// orchestrate.mjs: router, run file, ticket intake, test command, the test-writer, escalation and pre-existing findings. The shared fixture is tests/helpers/orchestrate-fixture.js (FEAT-076).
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
import {
  DEFAULT_MAP, DEFAULT_SEGMENT, FIXTURE_MODELS, OWNER_FILE, PKG, PLAN, REPO_ROOT, ROLES, ROW, RUN_OK, SCANS_NONE, SCRIPT, SEC_NONE, SPEC, START_USAGE, TWO_TASKS, USAGE, abandonedRecord, agents, approveArgs, auditReport, awaiting, blank, claudeMd, configured, docOf, driveTo, envelope, envelopeText, fixtureCommit, fixtureGit, handbackLine, hb, home, installedRepo, installedScope, lastLine, loop, norm, openFirst, orch, plan, putDoc, resetRoot, reviewPath, reviseTo, roleModels, root, runFile, runFileText, runText, say, script, securityPass, securityReport, sha, skipLoop, startConfigured, task, writeReview,
} from '../helpers/orchestrate-fixture.js';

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
    resetRoot();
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
