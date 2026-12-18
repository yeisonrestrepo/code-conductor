import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RUN_FILE, SHELL_METACHARACTERS } from '../../scripts/orchestrate.mjs';
import { ALLOWANCE_ROWS, READ_ROWS } from '../fixtures/codex-payloads.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK = join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs');
const ORCH = join(REPO_ROOT, 'scripts/orchestrate.mjs');

// FEAT-011's measured payload shape. A subagent carries agent_id and agent_type; the main
// session carries neither.
function bash(command, { cwd, sid = 'sess-1', agentType } = {}) {
  return {
    session_id: sid, transcript_path: '/tmp/t.jsonl', cwd, hook_event_name: 'PreToolUse',
    tool_name: 'Bash', tool_input: { command, description: 'run' }, tool_use_id: 'toolu_1',
    ...(agentType ? { agent_id: 'a7', agent_type: agentType } : {}),
  };
}

// CC_GUARD3_WARN and CLAUDE_PROJECT_DIR are cleared unless a test sets them, so a developer's shell cannot flip a verdict or point Guard 3 at another checkout's allowlist (BUG-061).
function fire(p, extraEnv = {}) {
  const env = { ...process.env };
  delete env.CC_GUARD3_WARN;
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(p), cwd: p.cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 15000 });
  if (r.error) throw new Error(`hook spawn failed: ${r.error.message}`);
  expect(r.status).toBe(0);
  return r.stdout.trim() === '' ? null : (JSON.parse(r.stdout).hookSpecificOutput ?? null);
}

// The hook runs main() at its last line, so a copy with main cut is what can be imported.
async function loadHook() {
  const text = readFileSync(HOOK, 'utf8').replace(/try \{ main\(\); \}.*$/s, 'export { DISPATCH, ROLE_SHELL_METACHARACTERS, guard7RoleShell };\n');
  const dir = mkdtempSync(join(tmpdir(), 'cc-guard7-hook-'));
  try {
    writeFileSync(join(dir, 'hook.mjs'), text);
    return await import(pathToFileURL(join(dir, 'hook.mjs')).href);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// FEAT-089: the same cut, exporting the names a test asks for.
async function loadGuardWith(names) {
  const text = readFileSync(HOOK, 'utf8').replace(/try \{ main\(\); \}.*$/s, `export { ${names.join(', ')} };\n`);
  const dir = mkdtempSync(join(tmpdir(), 'cc-guard7-hook-'));
  try {
    writeFileSync(join(dir, 'hook.mjs'), text);
    return await import(pathToFileURL(join(dir, 'hook.mjs')).href);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

let root;
beforeEach(() => {
  // realpath: the macOS tmpdir is a symlink, and the guards compare paths without resolving links.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-guard7-')));
  mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const runFile = (fields = {}) => writeFileSync(join(root, RUN_FILE), JSON.stringify({
  v: 1, session_id: 'sess-1', item: 'FEAT-012', started: '2026-10-02T12:00:00.000Z', gate: 'boundary_routed', test_command: 'npm test', ...fields,
}));
const as = (agentType, command, opts = {}) => fire(bash(command, { cwd: root, agentType, ...opts }));
const denied = (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason });
const chaining = (m) => denied(`Guard 7: ROLE_SHELL_CHAINING: the command contains ${JSON.stringify(m)}; a role runs one command, never a chain.`);
const NOT_ALLOWED = denied('Guard 7: ROLE_SHELL_NOT_ALLOWED: allowed command is npm test');
const PKG = '{"scripts":{"test":"vitest run"}}';

describe('Guard 7: a band role runs the recorded test command or nothing [FEAT-012]', () => {
  it.each(['spec', 'plan', 'audit'])('[R1] denies %s any shell, the test command included', (role) => {
    runFile();
    expect(as(role, 'npm test')).toEqual(denied(`Guard 7: ROLE_SHELL_DENIED: ${role} has no shell.`));
  });

  it.each([['no run file', false], ['a live run', true]])('[FEAT-036] denies docs any shell with %s', (_label, live) => {
    if (live) runFile();
    expect(as('docs', 'npm test')).toEqual(denied('Guard 7: ROLE_SHELL_DENIED: docs has no shell.'));
  });

  it.each([['no run file', false], ['a live run', true]])('[FEAT-035] denies release any shell with %s', (_label, live) => {
    if (live) runFile();
    expect(as('release', 'node tools/version-gate.mjs')).toEqual(denied('Guard 7: ROLE_SHELL_DENIED: release has no shell.'));
  });

  it.each([['analyst', false], ['analyst', true], ['ux', false], ['ux', true]])('[FEAT-032 E2] denies %s any shell (live run: %s)', (role, live) => {
    if (live) runFile();
    expect(as(role, 'npm test')).toEqual(denied(`Guard 7: ROLE_SHELL_DENIED: ${role} has no shell.`));
  });

  it('[FEAT-033 W1] allows test-writer exactly the live run\'s test command', () => {
    runFile();
    expect(as('test-writer', 'npm test')).toBeNull();
  });

  it('[FEAT-033 W2] denies test-writer any other command', () => {
    runFile();
    expect(as('test-writer', 'npm run build')).toEqual(NOT_ALLOWED);
  });

  it('[FEAT-033 W3] denies test-writer a chained command', () => {
    runFile();
    expect(as('test-writer', 'npm test; rm -rf x')).toEqual(chaining(';'));
  });

  it.each([['no run file', null], ['a run of another session', 'other']])('[FEAT-033] denies test-writer a shell with %s', (_label, sid) => {
    if (sid) runFile({ session_id: sid });
    expect(as('test-writer', 'npm test')).toEqual(denied('Guard 7: ROLE_SHELL_UNRESOLVED: no live run in this session records a test command, so test-writer has no shell.'));
  });

  it('[FEAT-033] gives test-writer no envelope fallback when no run file exists', () => {
    writeFileSync(join(root, '.claude', 'memory', 'band-envelope.json'), JSON.stringify({
      v: 7, sys: { ph: 'impl', c: 'abc1234', s: 'FEAT-033', role: 'test-writer', tk: 'RW' },
      ops: { n: [], f: [], scope: ['tests/a.test.js'], gate: 'define_approved' }, mem: { d: [], x: [], p: { test_command: 'npm test' } },
    }));
    expect(as('test-writer', 'npm test')).toEqual(denied('Guard 7: ROLE_SHELL_UNRESOLVED: no live run in this session records a test command, so test-writer has no shell.'));
  });

  it.each(SHELL_METACHARACTERS)('[R2] denies a command carrying %j', (m) => {
    runFile();
    expect(as('code', `npm test ${m} x`)).toEqual(chaining(m));
  });

  it('[R2] precedes R4: the recorded command plus `&& x` is chaining, not a near miss', () => {
    runFile();
    expect(as('qa', 'npm test && x')).toEqual(chaining('&'));
  });

  it.each([
    ['no run file', null],
    ['an unparseable run file', '{not json'],
    ['a run file with no test_command', { test_command: undefined }],
    ['a run file with an empty test_command', { test_command: '' }],
    ['a run of another session, which is stale (P12)', { session_id: 'sess-2' }],
  ])('[R3] denies code the shell with %s', (_, state) => {
    if (typeof state === 'string') writeFileSync(join(root, RUN_FILE), state);
    else if (state) runFile(state);
    expect(as('code', 'npm test')).toEqual(denied('Guard 7: ROLE_SHELL_UNRESOLVED: no live run in this session records a test command, so code has no shell.'));
  });

  it('[R3] finds the run file by the ancestor walk from a subdirectory', () => {
    runFile();
    mkdirSync(join(root, 'sub'));
    expect(fire(bash('npm test', { cwd: join(root, 'sub'), agentType: 'qa' }))).toBeNull();
  });

  it.each(['npm test --watch', 'npm test ', ' npm test', 'ls'])('[R4] denies %j, naming the allowed command', (command) => {
    runFile();
    expect(as('qa', command)).toEqual(NOT_ALLOWED);
  });

  it.each(['code', 'qa'])('[R5] allows %s the recorded command, byte for byte', (role) => {
    runFile();
    expect(as(role, 'npm test')).toBeNull();
  });

  it('fails closed: a throw inside the guard denies', async () => {
    const { guard7RoleShell } = await loadHook();
    const input = { get command() { throw new Error('boom'); } };
    expect(guard7RoleShell(input, { agent_type: 'code', cwd: root, session_id: 'sess-1' })).toEqual({
      permissionDecision: 'deny', permissionDecisionReason: 'Guard 7: ROLE_SHELL_UNRESOLVED: the guard could not decide (boom), so the call is denied.',
    });
  });

  it.each([['the main session', undefined], ['a non-role agent', 'Explore']])('decides nothing for %s, whatever the command', (_, agentType) => {
    runFile();
    expect(as(agentType, 'echo a; echo b')).toBeNull();
  });

  it('registers Guard 7 before Guard 3 on Bash', async () => {
    const { DISPATCH } = await loadHook();
    expect(DISPATCH.Bash.map((g) => g.name)).toEqual(['guard7RoleShell', 'guard3BashScan']);
  });

  // Discriminator: under CC_GUARD3_WARN Guard 3 asks, so Guard 3 first would hand qa an ask.
  it('outranks Guard 3 under CC_GUARD3_WARN, so a role never gets an ask where Guard 7 denies', () => {
    runFile();
    expect(fire(bash('cat *.md', { cwd: root }), { CC_GUARD3_WARN: '1' }).permissionDecision).toBe('ask');
    expect(fire(bash('cat *.md', { cwd: root, agentType: 'qa' }), { CC_GUARD3_WARN: '1' })).toEqual(NOT_ALLOWED);
  });

  it('[AC7] carries the metacharacter set equal to scripts/orchestrate.mjs', async () => {
    const { ROLE_SHELL_METACHARACTERS } = await loadHook();
    expect(ROLE_SHELL_METACHARACTERS).toEqual(SHELL_METACHARACTERS);
  });

  it.each([
    ['npm, by package-lock.json', { 'package.json': PKG, 'package-lock.json': '' }, 'npm test'],
    ['pnpm', { 'package.json': PKG, 'pnpm-lock.yaml': '' }, 'pnpm test'],
    ['yarn', { 'package.json': PKG, 'yarn.lock': '' }, 'yarn test'],
    ['bun', { 'package.json': PKG, 'bun.lockb': '' }, 'bun run test'],
    ['npm, the default with no lockfile', { 'package.json': PKG }, 'npm test'],
    ['go, by detect-stack', { 'go.mod': 'module example.com/demo\n\ngo 1.22\n' }, 'go test ./...'],
  ])('[AC10] the command start records for %s passes Guard 7 as qa', (_, files, expected) => {
    for (const [rel, text] of Object.entries(files)) writeFileSync(join(root, rel), text);
    const r = spawnSync(process.execPath, [ORCH, 'start', 'FEAT-012'], { cwd: root, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'sess-1' }, encoding: 'utf8', timeout: 30000 });
    expect(r.status).toBe(0);
    const recorded = JSON.parse(readFileSync(join(root, RUN_FILE), 'utf8')).test_command;
    expect(recorded).toBe(expected);
    expect(as('qa', recorded)).toBeNull();
  });

  it('[AC11] code cannot run a general shell command', () => {
    runFile();
    expect(as('code', 'curl https://example.com')).toEqual(NOT_ALLOWED);
  });

  it('[AC11] qa cannot edit a code file: Guard 5 denies its write under a tk X envelope', () => {
    writeFileSync(join(root, '.claude', 'memory', 'band-envelope.json'), JSON.stringify({
      v: 3, sys: { ph: 'rev', c: 'abc1234', s: 'FEAT-012', role: 'qa', tk: 'X' },
      ops: { n: [], f: [], gate: 'build_executed' }, mem: { d: [], x: [] },
    }));
    const edit = { ...bash('', { cwd: root, agentType: 'qa' }), tool_name: 'Edit', tool_input: { file_path: join(root, 'src', 'a.js'), old_string: 'a', new_string: 'b' } };
    expect(fire(edit)).toEqual(denied('Guard 5: BAND_READ_ONLY: role qa holds tk X, not RW.'));
  });
});

describe('Guard 7: the security role runs its two recorded commands [FEAT-034]', () => {
  const SCAN = 'node .claude/scripts/security-scan.mjs ' + 'a'.repeat(40) + ' high';
  const secRun = (security = {}) => runFile({ security: { threshold: 'high', dependency: 'audit', base: 'a'.repeat(40), audit_command: 'npm audit --json', scan_command: SCAN, ...security } });
  const SEC_NOT_ALLOWED = denied(`Guard 7: ROLE_SHELL_NOT_ALLOWED: allowed commands are npm audit --json, ${SCAN}`);

  it('[E3] security may run its recorded audit command and its scan command', () => {
    secRun();
    expect(as('security', 'npm audit --json')).toBeNull();
    expect(as('security', SCAN)).toBeNull();
  });

  it.each([
    ['npm audit fix'],
    ['npm audit --json --fix'],
    ['npm test'],
    ['node .claude/scripts/security-scan.mjs ' + 'b'.repeat(40) + ' high'],
    ['curl https://example.com'],
  ])('[E3] security is denied %j', (command) => {
    secRun();
    expect(as('security', command)).toEqual(SEC_NOT_ALLOWED);
  });

  it('[E3] a chained security command is ROLE_SHELL_CHAINING', () => {
    secRun();
    expect(as('security', 'npm audit --json && x')).toEqual(chaining('&'));
  });

  it('a run without a usable security object leaves security ROLE_SHELL_UNRESOLVED', () => {
    runFile();
    expect(as('security', 'npm audit --json')).toEqual(denied('Guard 7: ROLE_SHELL_UNRESOLVED: no live run in this session records the security commands, so security has no shell.'));
  });

  it('[D1] after start --no-dependency-audit on an npm fixture, security may run only the scan command', () => {
    writeFileSync(join(root, 'package.json'), PKG);
    writeFileSync(join(root, 'package-lock.json'), '{}');
    const r = spawnSync(process.execPath, [ORCH, 'start', 'FEAT-012', '--no-dependency-audit'], { cwd: root, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'sess-1' }, encoding: 'utf8', timeout: 30000 });
    expect(r.status).toBe(0);
    const scan = JSON.parse(readFileSync(join(root, RUN_FILE), 'utf8')).security.scan_command;
    expect(as('security', 'npm audit --json')).toEqual(denied(`Guard 7: ROLE_SHELL_NOT_ALLOWED: allowed commands are ${scan}`));
    expect(as('security', scan)).toBeNull();
  });

  it('code and qa keep exactly the test command: the security commands are denied to them', () => {
    secRun();
    expect(as('qa', 'npm audit --json')).toEqual(NOT_ALLOWED);
  });
});

describe('Guard 7: qa outside any run runs its envelope\'s command [FEAT-061]', () => {
  const ENV = join('.claude', 'memory', 'band-envelope.json');
  const envelopeOf = (role, p) => writeFileSync(join(root, ENV), JSON.stringify({
    v: 3, sys: { ph: 'rev', c: '0000000', s: 'adhoc', role, tk: 'X' }, ops: { n: [], f: [], gate: 'build_executed' },
    mem: { d: [], x: [], ...(p === undefined ? {} : { p }) }, pr: '',
  }));
  const UNRESOLVED_QA = denied('Guard 7: ROLE_SHELL_UNRESOLVED: no live run in this session records a test command, so qa has no shell.');

  it('[D1] allows qa the envelope\'s test command when no run file exists', () => {
    envelopeOf('qa', { test_command: 'npm test' });
    expect(as('qa', 'npm test')).toBeNull();
  });

  it('[D1] denies any other command with ROLE_SHELL_NOT_ALLOWED, naming the envelope\'s command', () => {
    envelopeOf('qa', { test_command: 'npm test' });
    expect(as('qa', 'npm test --watch')).toEqual(NOT_ALLOWED);
  });

  it('[D1] still checks chaining first', () => {
    envelopeOf('qa', { test_command: 'npm test' });
    expect(as('qa', 'npm test; x')).toEqual(chaining(';'));
  });

  it.each([
    ['a run file of another session', () => { envelopeOf('qa', { test_command: 'npm test' }); runFile({ session_id: 'sess-2' }); }],
    ['a run file that exists but is unreadable', () => { envelopeOf('qa', { test_command: 'npm test' }); writeFileSync(join(root, RUN_FILE), '{not json'); }],
    ['an envelope of another role', () => envelopeOf('code', { test_command: 'npm test' })],
    ['no p in the envelope', () => envelopeOf('qa')],
    ['an empty test_command', () => envelopeOf('qa', { test_command: '' })],
    ['a test_command that is not a string', () => envelopeOf('qa', { test_command: 42 })],
    ['an unreadable envelope', () => writeFileSync(join(root, ENV), '{x')],
  ])('[D1] leaves qa ROLE_SHELL_UNRESOLVED with %s', (_, setup) => {
    setup();
    expect(as('qa', 'npm test')).toEqual(UNRESOLVED_QA);
  });

  it.each([
    ['code', 'no live run in this session records a test command, so code has no shell.'],
    ['security', 'no live run in this session records the security commands, so security has no shell.'],
  ])('[D1] gives %s no fallback from an envelope naming it', (role, reason) => {
    envelopeOf(role, { test_command: 'npm test' });
    expect(as(role, 'npm test')).toEqual(denied(`Guard 7: ROLE_SHELL_UNRESOLVED: ${reason}`));
  });

  it('[D1] finds the envelope by the ancestor walk from a subdirectory', () => {
    envelopeOf('qa', { test_command: 'npm test' });
    mkdirSync(join(root, 'sub'));
    expect(fire(bash('npm test', { cwd: join(root, 'sub'), agentType: 'qa' }))).toBeNull();
  });

  it('[D1] the envelope the envelope verb installs passes Guard 7 as qa', () => {
    writeFileSync(join(root, 'package.json'), PKG);
    mkdirSync(join(root, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(root, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: fixture\n---\nfixture\n');
    const r = spawnSync(process.execPath, [ORCH, 'envelope', 'qa'], { cwd: root, env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'sess-1' }, encoding: 'utf8', timeout: 30000 });
    expect(r.status).toBe(0);
    expect(as('qa', 'npm test')).toBeNull();
  });
});

describe('Guard 7 on Codex (FEAT-089)', () => {
  const AGENTS = join(REPO_ROOT, 'project-template', '.claude', 'agents');
  const corpus = [...ALLOWANCE_ROWS, ...READ_ROWS];

  it.each(['analyst', 'audit', 'docs', 'plan', 'release', 'spec', 'ux'])(
    "[AC11] without conductor_shell, %s is denied every allowance command with today's reason",
    async (role) => {
      const { guard7RoleShell } = await loadHook();
      const want = { permissionDecision: 'deny', permissionDecisionReason: `Guard 7: ROLE_SHELL_DENIED: ${role} has no shell.` };
      for (const row of corpus) {
        const got = guard7RoleShell({ command: row.command, ...row.extra }, { agent_type: role, cwd: root, session_id: 'sess-1' });
        expect(got, row.command).toEqual(want);
      }
    },
  );

  it.each([['"cmd"', 'cmd'], ['42', 42], ['"POSIX"', 'POSIX']])('[AC11] a conductor_shell of %s is judged as without it', (_label, value) => {
    writeFileSync(join(root, 'small.txt'), 'x\n');
    const call = { ...bash('cat small.txt', { cwd: root, agentType: 'audit' }), conductor_shell: value };
    expect(fire(call)).toEqual(denied('Guard 7: ROLE_SHELL_DENIED: audit has no shell.'));
  });

  it('[AC11] without the field no mask runs: Write, mcp__docs__search and view_image from audit keep today\'s verdicts', () => {
    const call = (tool_name, tool_input) => ({ session_id: 'sess-1', cwd: root, hook_event_name: 'PreToolUse', tool_name, tool_input, agent_id: 'a7', agent_type: 'audit' });
    expect(fire(call('Write', { file_path: join(root, 'x.txt'), content: 'x' }))).toBeNull();
    expect(fire(call('mcp__docs__search', { query: 'x' }))).toBeNull();
    expect(fire(call('view_image', { path: 'a.png' }))).toBeNull();
  });

  it('[AC12] the guard\'s tool table holds each source\'s tools: line, for the 13 roles and no other', () => {
    const sources = Object.fromEntries(readdirSync(AGENTS).filter((f) => f.endsWith('.md')).map((f) => {
      const line = /^tools: (.*)$/m.exec(readFileSync(join(AGENTS, f), 'utf8'))[1];
      return [f.replace(/\.md$/, ''), line.split(', ')];
    }));
    const block = /const CONDUCTOR_ROLE_TOOLS = \{\n([\s\S]*?)\n\};/.exec(readFileSync(HOOK, 'utf8'))[1];
    const table = Object.fromEntries(block.split('\n').map((l) => {
      const m = /^\s*'([a-z-]+)': \[((?:'[A-Za-z]+'(?:, )?)*)\],$/.exec(l);
      return [m[1], [...m[2].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1])];
    }));
    expect(Object.keys(sources)).toHaveLength(13);
    expect(table).toEqual(sources);
  });

  it('[FEAT-089] the mask runs first for a conductor role on Codex, and the table is read as before without the field', async () => {
    const { guardsFor, DISPATCH } = await loadGuardWith(['guardsFor', 'DISPATCH']);
    const names = (list) => list.map((g) => g.name);
    const codex = { agent_type: 'audit', conductor_shell: 'posix' };
    expect(names(guardsFor('Write', codex))).toEqual(['guard7ToolMask', 'guard5BandScope', 'guard6OrchestratorRun', 'guard2DuplicateWrite']);
    expect(names(guardsFor('mcp__docs__search', codex))).toEqual(['guard7ToolMask']);
    expect(names(guardsFor('constructor', codex))).toEqual(['guard7ToolMask']);
    expect(guardsFor('Write', {})).toBe(DISPATCH.Write);
    expect(guardsFor('mcp__docs__search', {})).toBeUndefined();
  });

  it('[FEAT-089] a throw inside the Codex shell checks denies', async () => {
    const { guard7RoleShell } = await loadHook();
    const input = { get command() { throw new Error('boom'); } };
    expect(guard7RoleShell(input, { agent_type: 'audit', conductor_shell: 'posix', cwd: root })).toEqual({
      permissionDecision: 'deny',
      permissionDecisionReason: 'Guard 7: ROLE_SHELL_UNRESOLVED: the guard could not decide (boom), so the call is denied.',
    });
  });

  it('[FEAT-089] a throw inside the tool mask denies', async () => {
    const { guard7ToolMask } = await loadGuardWith(['guard7ToolMask']);
    const input = { get old_string() { throw new Error('boom'); } };
    expect(guard7ToolMask(input, { tool_name: 'Edit', agent_type: 'audit', conductor_shell: 'posix' })).toEqual({
      permissionDecision: 'deny',
      permissionDecisionReason: 'Guard 7: ROLE_TOOL_DENIED: the guard could not decide (boom), so the call is denied.',
    });
  });
});
