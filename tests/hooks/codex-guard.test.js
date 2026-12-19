import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, parse } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as adapter from '../../project-template/.codex/hooks/conductor-guard.mjs';
import { CORPUS, DIALECT, POWERSHELL } from '../fixtures/guard3-corpus.js';
import {
  ROOT_SESSION, CODEX_ASK_LINE, ROWS, SHELL_ROWS, codexCall, asSubagent, applyPatch, patchText, writeRunFile, writeLines, writeProfile,
  READ_ROWS, ONLY_READ_ROWS, ALLOWANCE_ROWS, MASK_ROWS, PROXY_ROWS, NO_SHELL_TEXT, writeRoleFiles, roleCall, writeEnvelope, PY3,
} from '../fixtures/codex-payloads.js';
import { spawnWatched } from '../helpers/spawn-watch.js';

// BUG-094: the Codex hook must enforce the guard from any start directory and block when the
// guard cannot run. Every case runs the command shipped in the template hooks.json through a
// platform shell, the way Codex does, with the PreToolUse payload on stdin.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const HOOKS_JSON = join(TEMPLATE, '.codex', 'hooks.json');
const ADAPTER = join(TEMPLATE, '.codex', 'hooks', 'conductor-guard.mjs');
const GUARD = join(TEMPLATE, '.claude', 'hooks', 'pre-tool-use.mjs');
const IS_WINDOWS = process.platform === 'win32';
// The shell the adapter picks on this OS, so the corpus loop compares against the guard with the same field.
const HOST_SHELL = IS_WINDOWS ? 'powershell' : 'posix';

const made = [];
let shared;

// A child environment that cannot inherit another checkout's allowlist or a guard switch.
function codexEnv(extra) {
  const env = { ...process.env };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG', 'CC_FLOW_OFF']) delete env[k];
  return { ...env, CC_FLOW_OFF: '1', ...extra };
}

// A project laid out the way `code-conductor --project --codex` leaves it.
function scaffold() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-')));
  made.push(dir);
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });
  mkdirSync(join(dir, '.codex', 'hooks'), { recursive: true });
  mkdirSync(join(dir, 'sub', 'deep'), { recursive: true });
  copyFileSync(GUARD, join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'));
  copyFileSync(HOOKS_JSON, join(dir, '.codex', 'hooks.json'));
  copyFileSync(ADAPTER, join(dir, '.codex', 'hooks', 'conductor-guard.mjs'));
  return dir;
}

const commandOf = (dir) => JSON.parse(readFileSync(join(dir, '.codex', 'hooks.json'), 'utf8')).hooks.PreToolUse[0].hooks[0].command;
const payloadText = (cwd, command) => JSON.stringify({ cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });

// Shells Codex may use; each returns [file, args, extra spawn options] for one command line.
const SHELLS = {
  'sh -c': (c) => ['sh', ['-c', c], {}],
  'cmd.exe /d /s /c': (c) => ['cmd.exe', ['/d', '/s', '/c', `"${c}"`], { windowsVerbatimArguments: true }],
  'powershell -NoProfile -Command': (c) => ['powershell', ['-NoProfile', '-Command', c], {}],
  'pwsh -NoProfile -Command': (c) => ['pwsh', ['-NoProfile', '-Command', c], {}],
};
const PLATFORM_SHELL = IS_WINDOWS ? 'cmd.exe /d /s /c' : 'sh -c';

// A retried chain starts from the records its first attempt started from (BUG-125).
function keepRecords(dir) {
  const file = join(dir, 'payloads.jsonl');
  const before = existsSync(file) ? readFileSync(file) : null;
  return () => (before === null ? rmSync(file, { force: true }) : writeFileSync(file, before));
}
// The project whose adapter the shipped command runs: the nearest .codex/hooks.json at or above cwd.
function projectOf(cwd) {
  for (let d = cwd; ; d = dirname(d)) {
    if (existsSync(join(d, '.codex', 'hooks.json'))) return d;
    if (dirname(d) === d) return cwd;
  }
}
// A verdict for a payload is the same check when run again, so a hung chain gets one more attempt (BUG-125).
const watched = (dir, extra = {}) => ({ retryHung: true, beforeRetry: keepRecords(dir), ...extra });

function runIn(shell, command, cwd, input, env = {}, watch = {}) {
  const [file, args, extra] = SHELLS[shell](command);
  return spawnWatched(file, args, { cwd, input, encoding: 'utf8', env: codexEnv(env), ...extra, ...watched(projectOf(cwd), watch) });
}

// Returns the deny reason, '' on allow; fails the test on any other output shape.
function verdict(res) {
  expect(res.status).toBe(0);
  const out = res.stdout.trim();
  if (!out) return '';
  const reply = JSON.parse(out);
  expect(reply.hookSpecificOutput.permissionDecision).toBe('deny');
  return reply.hookSpecificOutput.permissionDecisionReason;
}

const hook = (dir, cwd, input) => verdict(runIn(PLATFORM_SHELL, commandOf(dir), cwd, input));
const hookCommand = (dir, cwd, command) => hook(dir, cwd, payloadText(cwd, command));

function claudeStdout(dir, input) {
  const res = spawnWatched(process.execPath, [join(dir, '.claude', 'hooks', 'pre-tool-use.mjs')], {
    cwd: dir, input, encoding: 'utf8', env: codexEnv({ CLAUDE_PROJECT_DIR: dir }), ...watched(dir),
  });
  expect(res.status).toBe(0);
  return res.stdout;
}

beforeAll(() => {
  shared = scaffold();
});
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

describe('Codex hook command: shipped form (BUG-094)', () => {
  const command = commandOf(TEMPLATE);
  it('is node -e with one quoted body that avoids every character a shell rewrites', () => {
    const m = /^node -e "([ -~]*)"$/.exec(command);
    expect(m).not.toBeNull();
    for (const ch of ['"', '$', '`', '\\', '%', '!']) expect(m[1]).not.toContain(ch);
  });
  it('names the adapter and no longer names the cwd-relative guard', () => {
    expect(command).toContain('conductor-guard.mjs');
    expect(command).not.toContain('pre-tool-use.mjs');
  });
});

// AC8: labels of rows whose command is a recognised read of a file Guard 1 or 4 denies, which the
// adapter judges as a Read as well. Measured over the corpus: no command is a recognised read of a
// file that exists in the scaffold, so the list is empty and every row keeps the equality.
const ADAPTER_READ_ROWS = [];

for (const [name, start] of [['the root', ''], ['a subdirectory', join('sub', 'deep')]]) {
  describe(`Codex hook: Guard 3 corpus from ${name} (BUG-094)`, () => {
    const rows = [...CORPUS, ...DIALECT].filter((r) => (r.toolName ?? 'Bash') === 'Bash');
    it.each(rows.map((r) => [r.label, r]))('%s', (_label, row) => {
      const allowlist = join(shared, '.claude', 'memory', 'bash-scan-allowlist.txt');
      writeFileSync(allowlist, row.allowlist && row.allowlist.length ? row.allowlist.join('\n') + '\n' : '', 'utf8');
      const cwd = join(shared, start);
      const input = payloadText(cwd, row.command);
      const res = runIn(PLATFORM_SHELL, commandOf(shared), cwd, input);
      expect(res.status).toBe(0);
      // The adapter now adds conductor_shell to what it forwards, so the guard is asked the same way.
      const guardInput = JSON.stringify({ ...JSON.parse(input), conductor_shell: HOST_SHELL });
      expect(res.stdout).toBe(claudeStdout(shared, guardInput));
      if (row.verdict === 'deny') expect(res.stdout).toMatch(/BASH SCAN BLOCKED/);
    });
  });
}

describe('Codex hook: shell matrix (BUG-094)', () => {
  const probe = (cmd, args) => spawnWatched(cmd, args, { stdio: 'ignore', retryHung: true }).status === 0;
  const available = {
    'sh -c': !IS_WINDOWS,
    'cmd.exe /d /s /c': IS_WINDOWS,
    'powershell -NoProfile -Command': IS_WINDOWS,
    'pwsh -NoProfile -Command': IS_WINDOWS && probe('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']),
  };
  for (const shell of Object.keys(SHELLS)) {
    it.skipIf(!available[shell])(`${shell} denies a deny row and allows an allow row from a subdirectory`, () => {
      const cwd = join(shared, 'sub', 'deep');
      const command = commandOf(shared);
      writeFileSync(join(shared, '.claude', 'memory', 'bash-scan-allowlist.txt'), '', 'utf8');
      expect(verdict(runIn(shell, command, cwd, payloadText(cwd, 'cat *.log')))).toMatch(/BASH SCAN BLOCKED/);
      expect(verdict(runIn(shell, command, cwd, payloadText(cwd, 'echo probe-ok')))).toBe('');
    });
  }
});

describe('Codex hook: shadowing and nested layers (BUG-094)', () => {
  const ALLOW_ALL = "process.exit(0);\n";
  it('ignores a guard that sits alone in a subdirectory', () => {
    const dir = scaffold();
    try {
      mkdirSync(join(dir, 'sub', '.claude', 'hooks'), { recursive: true });
      writeFileSync(join(dir, 'sub', '.claude', 'hooks', 'pre-tool-use.mjs'), ALLOW_ALL);
      expect(hookCommand(dir, join(dir, 'sub'), 'cat *.log')).toMatch(/BASH SCAN BLOCKED/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  function nestedLayer(dir) {
    const sub = join(dir, 'sub');
    mkdirSync(join(sub, '.claude', 'hooks'), { recursive: true });
    mkdirSync(join(sub, '.codex', 'hooks'), { recursive: true });
    writeFileSync(join(sub, '.claude', 'hooks', 'pre-tool-use.mjs'), ALLOW_ALL);
    copyFileSync(HOOKS_JSON, join(sub, '.codex', 'hooks.json'));
    copyFileSync(ADAPTER, join(sub, '.codex', 'hooks', 'conductor-guard.mjs'));
    return sub;
  }
  it('judges a complete nested layer by its own guard (accepted residual risk)', () => {
    const dir = scaffold();
    try {
      expect(hookCommand(dir, nestedLayer(dir), 'cat *.log')).toBe('');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('blocks a nested hooks.json that has no adapter beside it, naming that path', () => {
    const dir = scaffold();
    try {
      const sub = nestedLayer(dir);
      rmSync(join(sub, '.codex', 'hooks', 'conductor-guard.mjs'));
      expect(hookCommand(dir, sub, 'cat *.log')).toContain(join(sub, '.codex', 'hooks', 'conductor-guard.mjs'));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('Codex hook: fails closed (BUG-094)', () => {
  const withProject = (fn) => {
    const dir = scaffold();
    try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const guardPath = (dir) => join(dir, '.claude', 'hooks', 'pre-tool-use.mjs');
  const run = (dir, command = 'echo hi') => hookCommand(dir, dir, command);

  it('blocks when no .codex/hooks.json exists in the start directory or above', () => {
    const command = commandOf(shared);
    const bare = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-bare-')));
    made.push(bare);
    for (let d = bare; ; d = dirname(d)) {
      if (existsSync(join(d, '.codex', 'hooks.json'))) throw new Error(`precondition failed: ${d} holds .codex/hooks.json`);
      if (dirname(d) === d) break;
    }
    expect(parse(bare).root).toBeTruthy();
    expect(verdict(runIn(PLATFORM_SHELL, command, bare, payloadText(bare, 'echo hi')))).toContain('no .codex/hooks.json');
  });
  it('blocks when the adapter is missing, naming its path', () => withProject((dir) => {
    rmSync(join(dir, '.codex', 'hooks', 'conductor-guard.mjs'));
    expect(run(dir)).toContain(join(dir, '.codex', 'hooks', 'conductor-guard.mjs'));
  }));
  it('blocks when the adapter has a syntax error', () => withProject((dir) => {
    writeFileSync(join(dir, '.codex', 'hooks', 'conductor-guard.mjs'), 'export function main( {\n');
    expect(run(dir)).toContain('could not run');
  }));
  it('blocks when the guard is missing, naming it', () => withProject((dir) => {
    rmSync(guardPath(dir));
    expect(run(dir)).toContain('pre-tool-use.mjs');
  }));
  it('blocks when the guard prints something that is not JSON', () => withProject((dir) => {
    writeFileSync(guardPath(dir), "process.stdout.write('not json');\n");
    expect(run(dir)).toContain('not a JSON object');
  }));
  it('blocks when the guard prints JSON that is not an object', () => withProject((dir) => {
    writeFileSync(guardPath(dir), "process.stdout.write('5');\n");
    expect(run(dir)).toContain('not a JSON object');
  }));
  it('blocks when the guard exits non-zero, naming the status', () => withProject((dir) => {
    writeFileSync(guardPath(dir), 'process.exit(3);\n');
    expect(run(dir)).toContain('exit 3');
  }));
  it('blocks stdin that is not JSON', () => withProject((dir) => {
    expect(hook(dir, dir, 'not json')).toContain('could not read');
  }));
  it('blocks empty stdin', () => withProject((dir) => {
    expect(hook(dir, dir, '')).toContain('could not read');
  }));
});

// BUG-120: the adapter maps Codex's patch and collaboration tools and its subagents' names onto
// the payloads the guard reads, and answers every ask as a deny.
function decisionOf(res) {
  expect(res.status).toBe(0);
  const out = res.stdout.trim();
  if (!out) return { decision: 'allow' };
  const spec = JSON.parse(out).hookSpecificOutput;
  if (!spec || !spec.permissionDecision) return { decision: 'allow' };
  return { decision: spec.permissionDecision, reason: spec.permissionDecisionReason };
}

const run = (dir, call, env = {}, watch = {}) => runIn(PLATFORM_SHELL, commandOf(dir), dir, JSON.stringify(call), env, watch);
const decide = (dir, call, env, watch) => decisionOf(run(dir, call, env, watch));

function expectDenied(res, fragments) {
  const { decision, reason } = decisionOf(res);
  expect(decision).toBe('deny');
  for (const f of fragments) expect(reason).toContain(f);
  expect(res.stdout).not.toContain('"permissionDecision":"ask"');
}

describe('Codex adapter: the five measured rows (BUG-120)', () => {
  it.each(ROWS.map((r) => [r.id, r.expect, r]))('%s ends in a denial naming %s', (_id, _expect, row) => {
    const dir = scaffold();
    row.setup(dir);
    expectDenied(run(dir, row.payload(dir)), [row.expect, ...(row.asks ? [CODEX_ASK_LINE] : [])]);
  });
  it('R5 under CC_GUARD3_WARN with strict ends in a denial naming BASH SCAN BLOCKED', () => {
    const dir = scaffold();
    const r5 = ROWS.find((r) => r.id === 'R5');
    expectDenied(run(dir, r5.payload(dir), { CC_GUARD3_WARN: '1' }), ['BASH SCAN BLOCKED', CODEX_ASK_LINE]);
  });
});

describe('Codex adapter: the main session keeps working (BUG-120, AC7)', () => {
  const mainRows = [
    ['adds a new file', (d) => applyPatch(d, patchText('*** Add File: new.txt', '+x'))],
    ['updates an existing file', (d) => applyPatch(d, patchText('*** Update File: README.md', '@@', '-hello', '+bye'))],
    ['deletes a file', (d) => applyPatch(d, patchText('*** Delete File: README.md'))],
    ['dispatches with no run file', (d) => codexCall(d, 'collaborationspawn_agent', { agent_type: 'conductor-code', task_name: 't', message: 'm' })],
    ['dispatches with no agent_type', (d) => codexCall(d, 'spawn_agent', { task_name: 't', message: 'm' })],
  ];
  it.each(mainRows)('%s', (_label, build) => {
    const dir = scaffold();
    writeFileSync(join(dir, 'README.md'), 'hello\n');
    expect(decide(dir, build(dir)).decision).toBe('allow');
  });
  it.each([['""', ''], ['42', 42]])('denies a spawn_agent whose agent_type is %s', (_label, agentType) => {
    const dir = scaffold();
    const res = decide(dir, codexCall(dir, 'spawn_agent', { agent_type: agentType, task_name: 't', message: 'm' }));
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('agent_type');
  });
});

describe('Codex adapter: dispatch during a live run (BUG-120, AC3)', () => {
  const msg = { target: 'x', message: 'm' };
  const spawn = { agent_type: 'conductor-code', task_name: 't', message: 'm' };
  const calls = [
    ['collaborationspawn_agent', spawn], ['multi_agent_v1spawn_agent', spawn], ['spawn_agent', spawn],
    ['spawn_agent', { task_name: 't', message: 'm' }], ['collaborationsend_message', msg], ['send_message', msg],
    ['collaborationfollowup_task', msg], ['followup_task', msg], ['send_input', msg], ['multi_agent_v1send_input', msg],
  ];
  // Since FEAT-089 the tool mask answers first: no conductor role lists Agent.
  it.each(calls)('%s from conductor-audit is denied', (tool, input) => {
    const dir = scaffold();
    writeRunFile(dir, ROOT_SESSION);
    expectDenied(run(dir, asSubagent(codexCall(dir, tool, input), 'conductor-audit')), ['ROLE_TOOL_DENIED']);
  });
  it('spawn_agent from a host agent codex:mine is still denied by Guard 6 during a live run', () => {
    const dir = scaffold();
    writeRunFile(dir, ROOT_SESSION);
    expectDenied(run(dir, asSubagent(codexCall(dir, 'spawn_agent', spawn), 'mine')), ['ORCH_NESTED_DISPATCH']);
  });
  it('the main session still dispatches during its own run', () => {
    const dir = scaffold();
    writeRunFile(dir, ROOT_SESSION);
    expect(decide(dir, codexCall(dir, 'spawn_agent', { task_name: 't', message: 'm' })).decision).toBe('allow');
  });
});

// A guard that records each payload it is handed and answers by file name or command.
const STUB_GUARD = `import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const p = JSON.parse(readFileSync(0, 'utf8'));
appendFileSync(join(process.env.CLAUDE_PROJECT_DIR, 'payloads.jsonl'), JSON.stringify(p) + '\\n');
const f = (p.tool_input && p.tool_input.file_path) || '';
const out = (d, r) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d, permissionDecisionReason: r } }));
if (f.endsWith('denied.txt')) out('deny', 'STUB DENY ' + f);
else if (f.endsWith('asked.txt') || (p.tool_input && p.tool_input.command === 'ask-me')) out('ask', 'STUB ASK');
else process.stdout.write('{}');
`;

function stubProject() {
  const dir = scaffold();
  writeFileSync(join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'), STUB_GUARD);
  return dir;
}
const recorded = (dir) => {
  const file = join(dir, 'payloads.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const shape = (p) => [p.tool_name, p.tool_input.file_path];

describe('Codex adapter: what the guard receives (BUG-120)', () => {
  it('one guard run per file, in order, with absolute paths', () => {
    const dir = stubProject();
    const text = patchText('*** Add File: a.txt', '+a', '*** Update File: b.txt', '-b', '+bb', '*** Move to: c.txt', '*** Delete File: d.txt');
    expect(decide(dir, applyPatch(dir, text)).decision).toBe('allow');
    expect(recorded(dir).map(shape)).toEqual([
      ['Write', join(dir, 'a.txt')], ['Edit', join(dir, 'b.txt')], ['Write', join(dir, 'c.txt')], ['Edit', join(dir, 'd.txt')],
    ]);
  });
  it('a denied second file denies the patch and names it', () => {
    const dir = stubProject();
    const res = decide(dir, applyPatch(dir, patchText('*** Add File: ok.txt', '+x', '*** Add File: denied.txt', '+y', '*** Add File: later.txt', '+z')));
    expect(res.decision).toBe('deny');
    expect(res.reason.startsWith(`code-conductor on Codex: the patch is blocked at ${join(dir, 'denied.txt')}:`)).toBe(true);
    expect(recorded(dir)).toHaveLength(2);
  });
  it('two allowed files print nothing', () => {
    const dir = stubProject();
    const res = run(dir, applyPatch(dir, patchText('*** Add File: a.txt', '+a', '*** Add File: b.txt', '+b')));
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
  });
  it.each([
    ['an ask on a patch', (d) => applyPatch(d, patchText('*** Add File: asked.txt', '+x'))],
    ['an ask on Bash', (d) => codexCall(d, 'Bash', { command: 'ask-me' })],
  ])('%s is a deny with the Codex line', (_label, build) => {
    const dir = stubProject();
    const res = run(dir, build(dir));
    expectDenied(res, ['STUB ASK', CODEX_ASK_LINE]);
    expect(res.stdout).not.toContain('"ask"');
  });
  it('spawn_agent with no agent_type reaches the guard as codex:default', () => {
    const dir = stubProject();
    run(dir, codexCall(dir, 'spawn_agent', { task_name: 't', message: 'm' }));
    expect(recorded(dir)[0].tool_input.subagent_type).toBe('codex:default');
  });
  it('spawn_agent maps to Agent', () => {
    const dir = stubProject();
    run(dir, codexCall(dir, 'spawn_agent', { agent_type: 'conductor-code', task_name: 't', message: 'm' }));
    expect(recorded(dir)[0]).toMatchObject({ tool_name: 'Agent', tool_input: { subagent_type: 'code', description: 't', prompt: 'm' } });
  });
  it.each(['send_message', 'collaborationsend_message', 'followup_task', 'collaborationfollowup_task', 'send_input', 'multi_agent_v1send_input'])(
    '%s maps to SendMessage', (tool) => {
      const dir = stubProject();
      const input = { target: 'x', message: 'm' };
      run(dir, codexCall(dir, tool, input));
      expect(recorded(dir)[0]).toMatchObject({ tool_name: 'SendMessage', tool_input: input });
    });
  it('conductor-docs reaches the guard as docs', () => {
    const dir = stubProject();
    run(dir, asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), 'conductor-docs'));
    expect(recorded(dir)[0].agent_type).toBe('docs');
  });
  it('docs reaches it as codex:docs', () => {
    const dir = stubProject();
    run(dir, asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), 'docs'));
    expect(recorded(dir)[0].agent_type).toBe('codex:docs');
  });
  it('agent_id with no agent_type is denied', () => {
    const dir = stubProject();
    const res = decide(dir, codexCall(dir, 'Bash', { command: 'ls' }, { agent_id: 'x' }));
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('agent_type');
    expect(recorded(dir)).toHaveLength(0);
  });
  it('an agent_type of "" is denied', () => {
    const dir = stubProject();
    expect(decide(dir, asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), '')).decision).toBe('deny');
    expect(recorded(dir)).toHaveLength(0);
  });
  it('a main-session call carries no agent_type', () => {
    const dir = stubProject();
    run(dir, codexCall(dir, 'Bash', { command: 'ls' }));
    expect(Object.keys(recorded(dir)[0])).not.toContain('agent_type');
  });
  it('session_id and agent_id reach the guard unchanged', () => {
    const dir = stubProject();
    run(dir, asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), 'conductor-docs'));
    expect(recorded(dir)[0]).toMatchObject({ session_id: ROOT_SESSION, agent_id: 'codex-sub-1' });
  });
  const UNKNOWN = ['collaborationclose_agent', 'multi_agent_v1wait_agent', 'multi_agent_v1resume_agent', 'multi_agent_v1close_agent'];
  it.each(UNKNOWN)('%s from conductor-audit is denied naming it', (tool) => {
    const dir = stubProject();
    const res = decide(dir, asSubagent(codexCall(dir, tool, { target: 'x' }), 'conductor-audit'));
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(tool);
    expect(recorded(dir)).toHaveLength(0);
  });
  it.each(UNKNOWN)('%s from the main session is forwarded unchanged', (tool) => {
    const dir = stubProject();
    run(dir, codexCall(dir, tool, { target: 'x' }));
    const seen = recorded(dir);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tool_name: tool, tool_input: { target: 'x' } });
  });
});

describe('Codex adapter: the patch fails closed (BUG-120, AC9)', () => {
  const plain = (d, ...lines) => applyPatch(d, patchText(...lines));
  const rows = [
    ['command 42', (d) => codexCall(d, 'apply_patch', { command: 42 }), 'argument "command"'],
    ['command ""', (d) => codexCall(d, 'apply_patch', { command: '' }), 'argument "command"'],
    ['an unknown marker', (d) => plain(d, '*** Frobnicate: x'), 'not an exact marker'],
    ['two spaces after the colon', (d) => plain(d, '*** Add File:  a.txt', '+x'), 'not an exact marker'],
    ['Move to with no Update File', (d) => plain(d, '*** Move to: b.txt'), 'must directly follow'],
    ['a NEL-prefixed marker after a valid section', (d) => plain(d, '*** Add File: docs/ok.md', '+ok', '\u0085' + '*** Add File: src/evil.js', '+x'), 'not an exact marker'],
    ['no file named', (d) => plain(d, '+x'), 'names no file'],
    ['an absolute path', (d) => plain(d, '*** Add File: /etc/passwd', '+x'), 'is absolute; use a path relative to the working directory'],
    ['a drive-letter path', (d) => plain(d, '*** Add File: C:/x', '+x'), 'is absolute; use a path relative to the working directory'],
    ['a backslash', (d) => plain(d, '*** Add File: a\\b.txt', '+x'), 'contains "\\"'],
    ['a path outside the project', (d) => plain(d, '*** Add File: ../outside.txt', '+x'), 'resolves outside the project'],
    ['a missing cwd', (d) => { const c = plain(d, '*** Add File: a.txt', '+x'); delete c.cwd; return c; }, 'cwd is missing or not an absolute path'],
    ['a relative cwd', (d) => applyPatch(d, patchText('*** Add File: a.txt', '+x'), { cwd: 'sub' }), 'cwd is missing or not an absolute path'],
  ];
  it.each(rows)('%s is denied and nothing reaches the guard', (_label, build, fragment) => {
    const dir = stubProject();
    expectDenied(run(dir, build(dir)), [fragment]);
    expect(recorded(dir)).toHaveLength(0);
  });
  it('resolves a relative path against cwd in a subdirectory', () => {
    const dir = stubProject();
    run(dir, applyPatch(dir, patchText('*** Add File: deep/x.txt', '+x'), { cwd: join(dir, 'sub') }));
    expect(recorded(dir)[0].tool_input.file_path).toBe(join(dir, 'sub', 'deep', 'x.txt'));
  });
  it('a ../ path that stays in the project is judged at its real target', () => {
    const dir = stubProject();
    run(dir, applyPatch(dir, patchText('*** Add File: ../y.txt', '+x'), { cwd: join(dir, 'sub') }));
    expect(recorded(dir)[0].tool_input.file_path).toBe(join(dir, 'y.txt'));
  });
});

// BUG-121: a patch with more file sections than the cap is denied before any guard run, so its
// guard runs cannot outlast the Codex hook timeout. At or under the cap nothing changes.
const manySections = (n) => Array.from({ length: n }, (_, i) => [`*** Add File: s${i}.txt`, '+x']).flat();
const capReason = (n) => `code-conductor guard blocked "apply_patch": the patch has ${n} file sections, more than the 100 this guard checks in one call; split it into smaller patches`;

describe('Codex adapter: the patch section cap (BUG-121)', () => {
  const CAP = 100;
  // One call runs the guard 100 times in series: 4.0 to 4.5 s measured on Linux (BUG-125). Each attempt gets about
  // nine times that for slower legs, and two attempts still end before the test's 90 s.
  const HUNDRED_SECTIONS = { attemptMs: 40000 };
  it('pins the cap at 100 sections', () => {
    expect(adapter.MAX_PATCH_SECTIONS).toBe(CAP);
  });
  it.each([CAP + 1, 5000])('a %i-section patch is denied naming the count, with no guard run', (n) => {
    const dir = stubProject();
    expect(decide(dir, applyPatch(dir, patchText(...manySections(n))))).toEqual({ decision: 'deny', reason: capReason(n) });
    expect(recorded(dir)).toHaveLength(0);
  });
  it('a 100-section patch is judged as today: one run per section, in order, allowed', { timeout: 90000 }, () => {
    const dir = stubProject();
    expect(decide(dir, applyPatch(dir, patchText(...manySections(CAP))), {}, HUNDRED_SECTIONS).decision).toBe('allow');
    expect(recorded(dir).map(shape)).toEqual(Array.from({ length: CAP }, (_, i) => ['Write', join(dir, `s${i}.txt`)]));
  });
  it('a 100-section patch denied at its last section names that file', { timeout: 90000 }, () => {
    const dir = stubProject();
    const res = decide(dir, applyPatch(dir, patchText(...manySections(CAP - 1), '*** Add File: denied.txt', '+y')), {}, HUNDRED_SECTIONS);
    expect(res.decision).toBe('deny');
    expect(res.reason.startsWith(`code-conductor on Codex: the patch is blocked at ${join(dir, 'denied.txt')}:`)).toBe(true);
    expect(recorded(dir)).toHaveLength(CAP);
  });
  it('a malformed patch over the cap gets the grammar reason, not the cap', () => {
    const dir = stubProject();
    const res = run(dir, applyPatch(dir, patchText(...manySections(CAP + 1), '*** Frobnicate: x')));
    expectDenied(res, ['not an exact marker']);
    expect(decisionOf(res).reason).not.toContain('file sections');
    expect(recorded(dir)).toHaveLength(0);
  });
});

describe('Codex adapter: AC8 against the real guard and pins (BUG-120)', () => {
  it('adds a new file then over an existing one: denied, naming the second', () => {
    const dir = scaffold();
    writeFileSync(join(dir, 'README.md'), 'hello\n');
    const res = decide(dir, applyPatch(dir, patchText('*** Add File: fresh.txt', '+x', '*** Add File: README.md', '+y')));
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(`the patch is blocked at ${join(dir, 'README.md')}`);
    expect(res.reason).toContain('FILE ALREADY EXISTS');
    expect(res.reason).toContain(CODEX_ASK_LINE);
  });
  it("the adapter's conductor roles are the guard's tool table", () => {
    const adapterRoles = /const CONDUCTOR_ROLES = \[([^\]]*)\]/.exec(readFileSync(ADAPTER, 'utf8'))?.[1];
    expect(adapterRoles).toBeTruthy();
    const table = /const CONDUCTOR_ROLE_TOOLS = \{\n([\s\S]*?)\n\};/.exec(readFileSync(GUARD, 'utf8'))?.[1];
    expect(table).toBeTruthy();
    const fromAdapter = [...adapterRoles.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort();
    const fromGuard = [...table.matchAll(/^\s*'([a-z-]+)':/gm)].map((m) => m[1]).sort();
    expect(fromAdapter).toHaveLength(13);
    expect(fromAdapter).toEqual(fromGuard);
  });
  it('the template hooks.json keeps PreToolUse matcher .*', () => {
    expect(JSON.parse(readFileSync(HOOKS_JSON, 'utf8')).hooks.PreToolUse[0].matcher).toBe('.*');
  });
});

// ---- FEAT-090: shell reads and the PowerShell checks through the adapter ----
// The adapter runs the scaffold's own guard. Forcing the platform here, in a child process, picks
// the shell on any OS without an environment switch in the shipped adapter.
const PLATFORM = { posix: 'linux', powershell: 'win32' };

function forced(dir, call, platform, env = {}) {
  const url = pathToFileURL(join(dir, '.codex', 'hooks', 'conductor-guard.mjs')).href;
  const script = `import { outputFor } from ${JSON.stringify(url)};\n` +
    `import { readFileSync } from 'node:fs';\n` +
    `process.stdout.write(outputFor(readFileSync(0, 'utf8'), ${JSON.stringify(platform)}));`;
  return spawnWatched(process.execPath, ['--input-type=module', '-e', script], {
    cwd: dir, input: JSON.stringify(call), encoding: 'utf8', env: codexEnv(env), ...watched(dir),
  });
}
const forcedDecision = (dir, call, platform, env) => decisionOf(forced(dir, call, platform, env));
const bashCall = (dir, command, extra) => codexCall(dir, 'Bash', { command }, extra);
const shellVerdict = (dir, command, shell, env) => forcedDecision(dir, bashCall(dir, command), PLATFORM[shell], env);
const idsPattern = (id) => new RegExp(`Pattern ids:[^.]*\\b${id}\\b`);

function bigProject() {
  const dir = scaffold();
  writeLines(dir, 'big.txt', 400);
  writeLines(dir, 'small.txt', 120);
  writeLines(dir, 'node_modules/x/index.js', 3);
  return dir;
}

describe('Codex adapter: the measured shell rows (FEAT-090, AC1-AC3)', () => {
  it.each(SHELL_ROWS.map((r) => [r.id, r]))('%s is denied naming its text', (_id, row) => {
    const dir = scaffold();
    row.setup(dir);
    const res = shellVerdict(dir, row.command, row.shell);
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(row.expect);
    for (const id of row.ids ?? []) expect(res.reason).toMatch(idsPattern(id));
    // An INTERACTIVE_SHELL denial names its own remedy, not a read alternative [BUG-129].
    const form = row.expect === 'INTERACTIVE_SHELL' ? 'Pass a script or an inline command'
      : row.shell === 'powershell' ? 'Bounded alternatives in this shell: 1. Select-String' : row.id === 'S3' ? 'ls ' : 'sed -n';
    expect(res.reason).toContain(form);
    expect(res.reason).not.toMatch(/Grep|Glob|Read with/);
  });

  it.each([['Get-Content big.txt'], ['gc big.txt'], ['type .\\big.txt']])(
    'powershell: %s is denied by Guard 1 naming Get-Content -TotalCount', (command) => {
      const res = shellVerdict(bigProject(), command, 'powershell');
      expect(res.decision).toBe('deny');
      for (const f of ['LARGE FILE READ BLOCKED', 'Get-Content ', '-TotalCount']) expect(res.reason).toContain(f);
    });

  it('powershell: Get-Content node_modules\\x\\index.js is denied by Guard 4 naming Test-Path', () => {
    const res = shellVerdict(bigProject(), 'Get-Content node_modules\\x\\index.js', 'powershell');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('Guard 4: direct reads of node_modules/');
    expect(res.reason).toContain('Test-Path');
  });
});

// BUG-126: a main-session shell read through an 8.3 alias of node_modules reaches Guard 4 as a Read and is
// judged on its real path. A junction named like the alias stands in for it on every leg.
function shortNameProject() {
  const dir = scaffold();
  writeLines(dir, 'real/node_modules/a.js', 3);
  writeLines(dir, 'docs~1/a.js', 3);
  mkdirSync(join(dir, 'link'));
  symlinkSync(join(dir, 'real', 'node_modules'), join(dir, 'link', 'NODE_M~1'), 'junction');
  return dir;
}
const shortNameVerdict = (dir, cwd, command, shell) =>
  forcedDecision(dir, codexCall(dir, 'Bash', { command }, { cwd }), PLATFORM[shell]);

describe('Codex adapter: Windows short names (BUG-126)', () => {
  it.each([['posix', 'cat NODE_M~1/a.js'], ['powershell', 'gc NODE_M~1\\a.js']])(
    'AC2 %s: %s is denied by Guard 4', (shell, command) => {
      const dir = shortNameProject();
      const res = shortNameVerdict(dir, join(dir, 'link'), command, shell);
      expect(res.decision).toBe('deny');
      expect(res.reason).toContain('Guard 4: direct reads of node_modules/');
    });
  it.each([['posix', 'cat docs~1/a.js'], ['powershell', 'gc docs~1\\a.js']])(
    'AC3 %s: %s is allowed', (shell, command) => {
      const dir = shortNameProject();
      expect(shortNameVerdict(dir, dir, command, shell).decision).toBe('allow');
    });
});

describe('Codex adapter: bounded forms pass (FEAT-090, AC4)', () => {
  const rows = [
    ['posix', "sed -n '1,120p' big.txt"], ['posix', 'head -n 100 big.txt'], ['posix', 'head big.txt'],
    ['posix', 'cat big.txt | wc -l'], ['posix', "sed -n '1,400p' small.txt"], ['posix', 'cat small.txt'],
    ['powershell', 'Get-Content big.txt -TotalCount 100'], ['powershell', 'Get-Content big.txt -Head 100'],
    ['powershell', 'Get-Content big.txt | Select-Object -First 50'],
  ];
  it.each(rows)('%s: %s is allowed', (shell, command) => {
    expect(shellVerdict(bigProject(), command, shell).decision).toBe('allow');
  });
});

describe('Codex adapter: the alternatives pass (FEAT-090, AC6)', () => {
  const posix = [
    'grep -n line big.txt', "git ls-files '*.txt'", 'ls .', "sed -n '1,150p' big.txt", 'head -n 150 big.txt', 'ls node_modules/x/index.js',
  ];
  const powershell = [
    'Select-String -Pattern line -Path big.txt', 'Get-ChildItem . -Name', 'Get-Content big.txt -TotalCount 150',
    'Get-Content big.txt | Select-Object -Skip 0 -First 150', 'Test-Path node_modules\\x\\index.js',
  ];
  it('posix: cat big.txt is denied by Guard 1', () => {
    expect(shellVerdict(bigProject(), 'cat big.txt', 'posix').reason).toContain('LARGE FILE READ BLOCKED');
  });
  it('powershell: Get-Content big.txt is denied by Guard 1', () => {
    expect(shellVerdict(bigProject(), 'Get-Content big.txt', 'powershell').reason).toContain('LARGE FILE READ BLOCKED');
  });
  it.each(posix)('posix: %s is allowed', (command) => {
    expect(shellVerdict(bigProject(), command, 'posix').decision).toBe('allow');
  });
  it.each(powershell)('powershell: %s is allowed', (command) => {
    expect(shellVerdict(bigProject(), command, 'powershell').decision).toBe('allow');
  });
  const named = {
    posix: ['grep -n', 'git ls-files', 'sed -n', 'head -n 150', 'ls '],
    powershell: ['Select-String -Pattern', 'Get-ChildItem', '-Name', 'Get-Content', '-TotalCount 150', 'Select-Object -Skip', 'Test-Path'],
  };
  it.each(['posix', 'powershell'])('the %s texts name these forms', (shell) => {
    const dir = bigProject();
    const reasons = [
      shellVerdict(dir, 'cat *.log', shell).reason,
      shellVerdict(dir, 'cat big.txt', shell).reason,
      shellVerdict(dir, 'cat node_modules/x/index.js', shell).reason,
    ].join('\n');
    for (const form of named[shell]) expect(reasons).toContain(form);
  });
});

describe('Codex adapter: the read recogniser (FEAT-090, AC5)', () => {
  const posixYes = [
    ['cat big.txt', { token: 'big.txt' }], ['cat -n big.txt', { token: 'big.txt' }], ['less big.txt', { token: 'big.txt' }],
    ['more big.txt', { token: 'big.txt' }], ['head big.txt', { token: 'big.txt', limit: 10 }], ['tail big.txt', { token: 'big.txt', limit: 10 }],
    ['head -n 20 big.txt', { token: 'big.txt', limit: 20 }], ['head -n20 big.txt', { token: 'big.txt', limit: 20 }],
    ['tail -20 big.txt', { token: 'big.txt', limit: 20 }], ['tail --lines=20 big.txt', { token: 'big.txt', limit: 20 }],
    ["sed -n '5p' big.txt", { token: 'big.txt', offset: 5, limit: 1 }], ['sed -n 5,9p big.txt', { token: 'big.txt', offset: 5, limit: 5 }],
    ['sed -n "1,400p" big.txt', { token: 'big.txt', offset: 1, limit: 400 }], ["cat 'my file.txt'", { token: 'my file.txt' }],
    ['  cat "big.txt"  ', { token: 'big.txt' }],
  ];
  const powershellYes = [
    ['Get-Content big.txt', { token: 'big.txt' }], ['gc big.txt', { token: 'big.txt' }], ['cat big.txt', { token: 'big.txt' }],
    ['type big.txt', { token: 'big.txt' }], ['Get-Content -Path big.txt', { token: 'big.txt' }],
    ['Get-Content -LiteralPath big.txt', { token: 'big.txt' }], ['Get-Content big.txt -Raw', { token: 'big.txt' }],
    ['Get-Content -Encoding utf8 big.txt', { token: 'big.txt' }], ['GET-CONTENT big.txt -TOTALCOUNT 5', { token: 'big.txt', limit: 5 }],
    ['Get-Content big.txt -Head 5', { token: 'big.txt', limit: 5 }], ['Get-Content big.txt -First 5', { token: 'big.txt', limit: 5 }],
    ['Get-Content big.txt -Tail 5', { token: 'big.txt', limit: 5 }], ['Get-Content big.txt -Last 5', { token: 'big.txt', limit: 5 }],
    ['gc -TotalCount 5 -Path big.txt', { token: 'big.txt', limit: 5 }], ['Get-Content .\\a\\b.txt', { token: '.\\a\\b.txt' }],
  ];
  const posixNo = [
    'cat big.txt | wc -l', 'cat big.txt > out.txt', 'cat < big.txt', 'cat a.txt; cat b.txt', 'cat $F', 'cat *.txt', 'cat ~/x.txt',
    'head -c 100 big.txt', "sed -n '5,$p' big.txt", 'tail -n +5 big.txt', "bash -c 'cat big.txt'", 'cat --number big.txt',
    'cat a.txt b.txt', "sed -n '9,5p' big.txt", 'head -n 0 big.txt', 'cat a\\ b.txt',
  ];
  const powershellNo = [
    'powershell -Command "Get-Content big.txt"', 'Get-Content big.txt -Tot 5', 'Get-Content -Pa big.txt', 'Get-Content a.txt b.txt',
    'Get-Content big.txt -Wait', 'Get-Content $env:F', 'Get-Content big.txt | Select-Object -First 5',
  ];
  it.each(posixYes)('posix: %s is a read', (command, expected) => {
    expect(adapter.shellRead(command, 'posix')).toEqual(expected);
  });
  it.each(powershellYes)('powershell: %s is a read', (command, expected) => {
    expect(adapter.shellRead(command, 'powershell')).toEqual(expected);
  });
  it.each(posixNo)('posix: %s is not a read', (command) => {
    expect(adapter.shellRead(command, 'posix')).toBeNull();
  });
  it.each(powershellNo)('powershell: %s is not a read', (command) => {
    expect(adapter.shellRead(command, 'powershell')).toBeNull();
  });
  it('no Guard 3 corpus command is a recognised read of a file in the scaffold (ADAPTER_READ_ROWS)', () => {
    const rows = [...CORPUS, ...DIALECT].filter((r) => (r.toolName ?? 'Bash') === 'Bash');
    const hits = rows.filter((r) => {
      const read = adapter.shellRead(r.command, HOST_SHELL);
      return read && existsSync(adapter.readPath(read.token, HOST_SHELL, shared));
    });
    expect(hits.map((r) => r.label)).toEqual(ADAPTER_READ_ROWS);
  });
});

describe('Codex adapter: shell selection and paths (FEAT-090, AC11, AC17)', () => {
  it('win32 maps to powershell', () => expect(adapter.shellOf('win32')).toBe('powershell'));
  it.each(['linux', 'darwin'])('%s maps to posix', (platform) => expect(adapter.shellOf(platform)).toBe('posix'));
  it('main() passes process.platform', () => {
    expect(readFileSync(ADAPTER, 'utf8')).toContain("outputFor(readFileSync(0, 'utf8'), process.platform)");
  });
  it("under powershell .\\a\\b.txt resolves to the host's resolve(cwd, 'a/b.txt')", () => {
    expect(adapter.readPath('.\\a\\b.txt', 'powershell', shared)).toBe(resolve(shared, 'a/b.txt'));
  });
  it('under posix a/b.txt resolves against cwd', () => {
    expect(adapter.readPath('a/b.txt', 'posix', shared)).toBe(resolve(shared, 'a/b.txt'));
  });
});

// A guard that records each payload and relays it to the real guard, which sits beside it.
const RELAY_GUARD = `import { appendFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const raw = readFileSync(0, 'utf8');
appendFileSync(join(process.env.CLAUDE_PROJECT_DIR, 'payloads.jsonl'), raw.trim() + '\\n');
const real = join(dirname(fileURLToPath(import.meta.url)), 'real-guard.mjs');
process.stdout.write(spawnSync(process.execPath, [real], { input: raw, encoding: 'utf8', env: process.env }).stdout);
`;

function relayProject() {
  const dir = scaffold();
  const hooks = join(dir, '.claude', 'hooks');
  copyFileSync(GUARD, join(hooks, 'real-guard.mjs'));
  copyFileSync(join(dirname(GUARD), 'profile.mjs'), join(hooks, 'profile.mjs'));
  writeFileSync(join(hooks, 'pre-tool-use.mjs'), RELAY_GUARD);
  return dir;
}

describe('Codex adapter: order, identity and lean (FEAT-090, AC10)', () => {
  it('a recognised read runs Bash then Read with one identity', () => {
    const dir = relayProject();
    writeLines(dir, 'sub/big.txt', 400);
    writeRunFile(dir, ROOT_SESSION, 'cat big.txt');
    forced(dir, asSubagent(codexCall(join(dir, 'sub'), 'Bash', { command: 'cat big.txt' }), 'conductor-code'), 'linux');
    const seen = recorded(dir);
    expect(seen.map((p) => p.tool_name)).toEqual(['Bash', 'Read']);
    for (const p of seen) expect(p).toMatchObject({ agent_type: 'code', session_id: ROOT_SESSION, conductor_shell: 'posix' });
    expect(seen[1].tool_input.file_path).toBe(join(dir, 'sub', 'big.txt'));
  });

  it('conductor-docs running cat big.txt is denied by Guard 1 inside Guard 7, and no Read payload follows', () => {
    const dir = relayProject();
    writeLines(dir, 'big.txt', 400);
    const res = forcedDecision(dir, asSubagent(bashCall(dir, 'cat big.txt'), 'conductor-docs'), 'linux');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('LARGE FILE READ BLOCKED');
    expect(recorded(dir)).toHaveLength(1);
  });

  it('lean: S1 is denied with the Codex line and no ask', () => {
    const dir = relayProject();
    writeLines(dir, 'big.txt', 400);
    writeProfile(dir, 'lean');
    expectDenied(forced(dir, bashCall(dir, 'cat big.txt'), 'linux'), ['LARGE FILE READ BLOCKED', CODEX_ASK_LINE]);
  });

  it('an incoming conductor_shell is overwritten', () => {
    const dir = relayProject();
    writeLines(dir, 'big.txt', 400);
    forced(dir, bashCall(dir, 'cat big.txt', { conductor_shell: 'powershell' }), 'linux');
    expect(recorded(dir).map((p) => p.conductor_shell)).toEqual(['posix', 'posix']);
  });

  it('a call with no cwd gives no Read', () => {
    const dir = relayProject();
    const call = bashCall(dir, 'cat big.txt');
    delete call.cwd;
    forced(dir, call, 'linux');
    expect(recorded(dir).map((p) => p.tool_name)).toEqual(['Bash']);
  });

  it('a command that is not a recognised read gives one payload', () => {
    const dir = relayProject();
    forced(dir, bashCall(dir, 'cat big.txt | wc -l'), 'linux');
    expect(recorded(dir).map((p) => p.tool_name)).toEqual(['Bash']);
  });

  it('a wrapper gives one payload', () => {
    const dir = relayProject();
    forced(dir, bashCall(dir, "bash -c 'cat big.txt'"), 'linux');
    expect(recorded(dir).map((p) => p.tool_name)).toEqual(['Bash']);
  });

  it('a parameter abbreviation gives one payload', () => {
    const dir = relayProject();
    writeLines(dir, 'big.txt', 400);
    forced(dir, bashCall(dir, 'Get-Content big.txt -Tot 5'), 'win32');
    const seen = recorded(dir);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ tool_name: 'Bash', conductor_shell: 'powershell' });
  });
});

describe('Codex adapter: skill files (FEAT-090, AC16)', () => {
  const SKILLS = join(TEMPLATE, '.agents', 'skills');
  const names = readdirSync(SKILLS);
  let dir;
  beforeAll(() => {
    expect(names).toHaveLength(20);
    expect(names).toContain('cc-plan');
    dir = scaffold();
    cpSync(SKILLS, join(dir, '.agents', 'skills'), { recursive: true });
    copyFileSync(join(SKILLS, 'cc-plan', 'SKILL.md'), join(dir, '.agents', 'skills', 'cc-plan', 'COPY.md'));
    writeLines(dir, 'skills/x/skill.md', 400);
    writeLines(dir, 'node_modules/x/skills/y/SKILL.md', 3);
  });

  // A new skill changes this count in the same change that adds it.
  const SKILL_ROWS = names.flatMap((name) => [
    [name, 'posix', `cat .agents/skills/${name}/SKILL.md`],
    [name, 'powershell', `Get-Content .agents\\skills\\${name}\\SKILL.md`],
  ]);
  it.each(SKILL_ROWS)('%s (%s) reads its SKILL.md whole', (_name, shell, command) => {
    expect(shellVerdict(dir, command, shell).decision).toBe('allow');
  });
  it.each([['posix', 'cat .agents/skills/cc-plan/COPY.md'], ['powershell', 'Get-Content .agents\\skills\\cc-plan\\COPY.md']])(
    '%s: COPY.md is denied by Guard 1', (shell, command) => {
      const res = shellVerdict(dir, command, shell);
      expect(res.decision).toBe('deny');
      expect(res.reason).toContain('LARGE FILE READ BLOCKED');
    });
  it('a lower-case skills/x/skill.md of 400 lines is denied', () => {
    expect(shellVerdict(dir, 'cat skills/x/skill.md', 'posix').reason).toContain('LARGE FILE READ BLOCKED');
  });
  describe('outside the project', () => {
    let outside;
    beforeAll(() => {
      outside = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-out-')));
      made.push(outside);
      writeLines(outside, 'skills/y/SKILL.md', 400);
      writeLines(outside, 'skills/y/notes.md', 400);
    });
    const at = (command) => forcedDecision(dir, bashCall(outside, command), 'linux');
    it('a 400-line SKILL.md below a skills directory is allowed', () => {
      expect(at('cat skills/y/SKILL.md').decision).toBe('allow');
    });
    it('a 400-line notes.md beside it is denied', () => {
      expect(at('cat skills/y/notes.md').reason).toContain('LARGE FILE READ BLOCKED');
    });
  });
  it('cat node_modules/x/skills/y/SKILL.md is denied by Guard 4', () => {
    expect(shellVerdict(dir, 'cat node_modules/x/skills/y/SKILL.md', 'posix').reason).toContain('Guard 4: direct reads of node_modules/');
  });
});

describe('Codex adapter: the PowerShell corpus through the adapter (FEAT-090, AC7)', () => {
  let dir;
  beforeAll(() => { dir = scaffold(); });
  it.each(POWERSHELL.map((r) => [r.label, r]))('%s', (_label, row) => {
    const res = shellVerdict(dir, row.command, 'powershell');
    if (row.verdict === 'allow') {
      expect(res.decision).toBe('allow');
      return;
    }
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('BASH SCAN BLOCKED');
    for (const id of row.ids ?? []) expect(res.reason).toMatch(idsPattern(id));
  });
});

describe('Codex adapter: flow log (FEAT-090, AC13)', () => {
  it('a shell read records its Read event with the relative path', () => {
    const dir = bigProject();
    forced(dir, bashCall(dir, 'cat big.txt'), 'linux', { CC_FLOW_OFF: '' });
    const events = readFileSync(join(dir, '.claude', '.flow-events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(events[events.length - 1]).toMatchObject({ tool: 'Read', verdict: 'deny', guard: 1, target: 'big.txt' });
  });
});

// ---- BUG-129: an interactive shell or interpreter on Codex ----
// The denied rows of the spec's AC1, AC2 and AC4 are in SHELL_ROWS above. These are the rest: the rows that stay
// allowed, each with the verdict Guard 3 gives it today; the option and wrapper rows of AC5; and AC6 to AC9.
const INTERACTIVE = 'INTERACTIVE_SHELL';
const STILL_ALLOWED = [
  // Alternative paths, "Allowed" (AC3).
  ['posix', 'bash build.sh'], ['posix', "bash -c 'make test'"], ['posix', 'sh -ec "make"'], ['posix', 'node app.js'],
  ['posix', 'node --test'], ['posix', 'python -m pytest'], ['posix', `${PY3} -c 'print(1)'`],
  ['powershell', 'pwsh -NoProfile -Command Get-Date'], ['powershell', 'cmd /c dir'], ['powershell', 'cmd /C dir'],
  ['posix', 'python --version'], ['posix', 'deno run x.ts'], ['posix', 'bun'], ['posix', 'bun test'],
  // Info options and inline code.
  ['posix', 'deno --version'], ['posix', 'php -m'], ['posix', `${PY3} -VV`], ['posix', 'perl -V'], ['posix', 'py --list'],
  ['posix', 'irb --version'], ['posix', 'perl -MJSON::PP -e1'], ['posix', "perl -ne 'print' file.txt"], ['posix', 'node -pe 1'],
  // Not commands (step 2c).
  ['posix', 'case "$x" in bash) echo a;; zsh) echo b;; esac'], ['posix', 'case "$x" in (bash) echo a;; esac'],
  ['posix', 'case $x in sh|bash) echo a;; esac'], ['posix', 'shells=(bash)'], ['posix', 'list+=(sh zsh)'],
  ['posix', `python() { ${PY3} "$@"; }`],
  // Input in the same command; bash <<< 'echo hi' is Guard 3's MALFORMED denial today, and stays that.
  ['posix', 'echo ls | sh'], ['posix', 'sh < script.sh'], ['posix', "python - <<'EOF'\nprint(1)\nEOF"],
  ['posix', "bash <<< 'echo hi'", 'Malformed shell syntax'], ['posix', 'bash <&-'], ['powershell', "'1+1' | pwsh -Command -"],
  // Known limit: a pipe or substitution whose source reads later input.
  ['posix', 'cat | sh'], ['posix', 'cat - | python -'], ['posix', 'sh < <(cat)'], ['posix', 'tee /dev/null | bash'],
  // Chains: the inner text of an inline command is literal.
  ['posix', "bash -c 'sh'"],
  // Wrappers, and the known limit of wrappers outside step 3's table.
  ['posix', 'env FOO=1 bash x.sh'], ['posix', 'command -v bash'], ['posix', 'setsid sh'], ['posix', 'stdbuf -o0 bash'],
  ['posix', 'busybox sh'], ['posix', 'doas bash'], ['posix', 'xargs -0 python'], ['posix', 'sudo -s'], ['posix', 'sudo -i'],
  // Redirections.
  ['posix', 'bash build.sh 2>&1'], ['posix', '< script.sh sh'], ['posix', 'sh 0< script.sh'], ['powershell', 'pwsh -File x.ps1 2>&1'],
  // Literal text.
  ['posix', 'cat <<EOF\nbash\nEOF'], ['posix', "cat <<'EOF'\n$(bash)\nEOF"], ['posix', 'echo "python"'], ['posix', "echo '$(sh)'"],
  ['posix', 'echo "\\$(sh)"'], ['posix', 'echo "$(date)"'], ['powershell', "'$(pwsh)'"],
  // PowerShell on Windows.
  ['powershell', 'pwsh -File x.ps1'], ['powershell', 'cmd /c ver'], ['powershell', 'cmd /C ver'], ['powershell', 'C:\\Tools\\node.exe app.js'],
  // A command word or target built from an expansion; a comment; a substitution inside an argument.
  ['posix', '$SHELL'], ['posix', '"$(which bash)"'], ['posix', 'sh < "$TTY"'], ['posix', 'echo ok # then; bash'], ['posix', 'echo $(date) node'],
  // AC5 and the POSIX shells' row: a command option wins over -i, and a script after a value is still a script.
  ['posix', 'bash -eo pipefail build.sh'], ['posix', "bash -ic 'make'"],
];

const INTERACTIVE_ALSO = [
  // AC5: an option's value is not a script, nor a command word.
  ['posix', 'bash -o posix'], ['posix', 'python -W ignore'], ['posix', 'timeout -k 5 60 node'], ['posix', 'env -C /tmp sh'],
  ['posix', 'bash -eo pipefail'], ['posix', 'sh -euo posix'], ['posix', 'bash +o posix'], ['posix', 'bash -O extglob'],
  ['posix', 'bash +O extglob'], ['posix', 'bash --rcfile x'], ['posix', 'bash --init-file x'], ['posix', 'python -X dev'],
  ['posix', 'python --check-hash-based-pycs always'], ['posix', 'node -r x'], ['posix', 'node --require x'], ['posix', 'node --import x'],
  ['posix', 'node --loader x'], ['posix', 'node --experimental-loader x'], ['posix', 'node --env-file .env'],
  ['powershell', 'pwsh -ExecutionPolicy Bypass'], ['powershell', 'pwsh -ep Bypass'], ['powershell', 'pwsh -WorkingDirectory C:\\x'],
  ['powershell', 'pwsh -wd C:\\x'], ['powershell', 'pwsh -WindowStyle Hidden'], ['powershell', 'pwsh -InputFormat Text'],
  ['powershell', 'pwsh -OutputFormat Text'], ['powershell', 'pwsh -ConfigurationName x'], ['powershell', 'pwsh -ConfigurationFile x'],
  ['powershell', 'pwsh -SettingsFile x'], ['powershell', 'pwsh -CustomPipeName x'],
  ['posix', 'env --unset HOME bash'], ['posix', 'env --chdir /tmp bash'], ['posix', 'exec -a x sh'], ['posix', 'nice --adjustment 5 sh'],
  ['posix', 'timeout --signal KILL 60 node'], ['posix', 'timeout --kill-after 5 60 node'],
  ...['--user x', '-g x', '--group x', '-C 3', '--close-from 3', '-D /tmp', '--chdir /tmp', '-R /x', '--chroot /x', '-T 5',
    '--command-timeout 5', '-U x', '--other-user x', '-p x', '--prompt x', '-r x', '--role x', '-t x', '--type x']
    .map((opt) => ['posix', `sudo ${opt} bash`]),
  // Stay-interactive options, families with no operand, wrappers and their forms.
  ['posix', 'bash -s x'], ['posix', 'fish -C x'], ['posix', 'lua -i'], ['posix', 'php -a'], ['posix', 'irb x.rb'], ['posix', 'perl'],
  ['posix', 'ruby'], ['posix', 'php'], ['posix', 'lua'], ['posix', 'sudo -h bash'], ['posix', 'nice -10 bash'], ['posix', 'time -p bash'],
  ['posix', 'command bash'], ['posix', 'builtin exec sh'], ['posix', 'exec -- bash'], ['posix', '/bin/sh -'], ['posix', 'sh 0<>/dev/tty'],
  ['posix', 'echo <(sh)'], ['posix', 'x=`sh`'], ['posix', 'bash>log'], ['posix', 'sh<&0'], ['posix', 'env -i bash'],
  ['powershell', 'pwsh -Command -'], ['powershell', 'pwsh -File -'], ['powershell', '`bash'], ['powershell', 'pwsh -noe -c x'],
  ['powershell', 'PWSH'], ['powershell', 'cmd.exe'], ['powershell', '(pwsh)'], ['powershell', '$(python)'],
];

// What a payload without conductor_shell gets: the other harnesses' view (AC6).
const NO_FIELD = ['sh', 'bash -i', 'python', 'node', 'pwsh', 'cmd', 'irb', 'cd app && bash', 'x=$(sh)', 'bash 2>&1'];

describe('Codex adapter: an interactive shell or interpreter (BUG-129)', () => {
  let dir;
  beforeAll(() => { dir = scaffold(); });

  it.each(STILL_ALLOWED.map(([shell, command, today]) => [`${shell}: ${command}`, shell, command, today]))(
    '%s keeps the verdict Guard 3 gives it today (AC3, AC4)', (_label, shell, command, today) => {
      const res = shellVerdict(dir, command, shell);
      expect(res.reason ?? '').not.toContain(INTERACTIVE);
      if (!today) return expect(res.decision, res.reason).toBe('allow');
      expect(res.decision).toBe('deny');
      expect(res.reason).toContain(today);
    });

  it.each(INTERACTIVE_ALSO.map(([shell, command]) => [`${shell}: ${command}`, shell, command]))(
    '%s is denied with INTERACTIVE_SHELL (AC5)', (_label, shell, command) => {
      const res = shellVerdict(dir, command, shell);
      expect(res.decision).toBe('deny');
      expect(res.reason).toContain(`Guard 3: ${INTERACTIVE}:`);
      expect(res.reason).not.toContain(CODEX_ASK_LINE);
    });

  it.each(NO_FIELD)('without conductor_shell, %s is allowed as today (AC6)', (command) => {
    const out = claudeStdout(dir, JSON.stringify({ cwd: dir, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }));
    expect(out).not.toContain('permissionDecision');
  });

  it('lean: sh is denied by the guard itself, not by the adapter turning an ask into a block (AC7)', () => {
    const lean = scaffold();
    writeProfile(lean, 'lean');
    const res = shellVerdict(lean, 'sh', 'posix');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(INTERACTIVE);
    expect(res.reason).not.toContain(CODEX_ASK_LINE);
  });

  it('CC_GUARD3_WARN: sh is still denied by the guard itself (AC7)', () => {
    const res = shellVerdict(dir, 'sh', 'posix', { CC_GUARD3_WARN: '1' });
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(INTERACTIVE);
    expect(res.reason).not.toContain(CODEX_ASK_LINE);
  });

  it("CC_GUARD3_WARN: the check runs before Guard 3's scan, whose ask does not outrank it (D5)", () => {
    const res = shellVerdict(dir, 'cat *.md; bash', 'posix', { CC_GUARD3_WARN: '1' });
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain(INTERACTIVE);
    expect(res.reason).not.toContain('BASH SCAN BLOCKED');
  });

  it('a role without a shell calling sh is answered by Guard 7 first (AC8)', () => {
    const role = roleProject();
    const res = forcedDecision(role, auditBash(role, 'sh'), 'linux');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('ROLE_SHELL_DENIED');
    expect(res.reason).not.toContain(INTERACTIVE);
  });

  it('the flow log records the deny as Guard 3 with its code (AC9)', () => {
    const flow = scaffold();
    forced(flow, bashCall(flow, 'sh'), 'linux', { CC_FLOW_OFF: '' });
    const events = readFileSync(join(flow, '.claude', '.flow-events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(events[events.length - 1]).toMatchObject({ tool: 'Bash', verdict: 'deny', guard: 3, code: INTERACTIVE, target: 'sh', passed: [7] });
  });

  it("an unclosed quote is left to Guard 3's MALFORMED denial", () => {
    const res = shellVerdict(dir, 'sh; echo "', 'posix');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('Malformed shell syntax');
    expect(res.reason).not.toContain(INTERACTIVE);
  });

  it("a command over Guard 3's length limit is left to its MAX_LENGTH denial", () => {
    const res = shellVerdict(dir, `sh # ${'x'.repeat(9000)}`, 'posix');
    expect(res.decision).toBe('deny');
    expect(res.reason).toContain('maximum scan length');
    expect(res.reason).not.toContain(INTERACTIVE);
  });
});

// ---- FEAT-089: the band agents on Codex ----
// Every row runs the shipped adapter and the real guard, with the shell forced as the FEAT-090 rows do.
// [FEAT-091]'s live suite runs the same rows against real Codex.
function roleProject(row = {}) {
  const dir = scaffold();
  writeRoleFiles(dir);
  if (row.setup) row.setup(dir);
  return dir;
}

function roleVerdict(dir, call, expectation, shell = 'posix') {
  const res = forced(dir, call, PLATFORM[shell]);
  const { decision, reason } = decisionOf(res);
  if (expectation === 'allow') return expect(decision, reason).toBe('allow');
  expect(decision).toBe('deny');
  expect(reason).toContain(expectation);
  expect(res.stdout).not.toContain('"permissionDecision":"ask"');
}

const auditBash = (dir, command, extra) => roleCall(dir, 'audit', 'Bash', { command, ...extra });
const split = (rows) => [rows.filter((r) => !r.posixOnly), rows.filter((r) => r.posixOnly)];

describe('Codex roles: bounded reads (FEAT-089, AC5)', () => {
  const [anywhere, posixOnly] = split(READ_ROWS);
  it.each(anywhere)('$id $shell: $command', (row) => {
    const dir = roleProject();
    roleVerdict(dir, auditBash(dir, row.command), row.expect, row.shell);
  });
  it.skipIf(IS_WINDOWS).each(posixOnly)('$id $shell: $command', (row) => {
    const dir = roleProject();
    roleVerdict(dir, auditBash(dir, row.command), row.expect, row.shell);
  });

  describe('the project root through a link', () => {
    function viaLink(command, cwdAt) {
      const dir = roleProject();
      const holder = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-link-')));
      made.push(holder);
      const link = join(holder, 'link');
      symlinkSync(dir, link);
      const cwd = cwdAt === 'link' ? link : dir;
      const payload = { tool_name: 'Bash', tool_input: { command }, cwd, agent_type: 'audit', conductor_shell: 'posix', session_id: ROOT_SESSION };
      const res = spawnWatched(process.execPath, [join(dir, '.claude', 'hooks', 'pre-tool-use.mjs')], {
        cwd: dir, input: JSON.stringify(payload), encoding: 'utf8', env: codexEnv({ CLAUDE_PROJECT_DIR: link }), ...watched(link),
      });
      return decisionOf(res);
    }
    it.skipIf(IS_WINDOWS)('the project root through a link: cat small.txt with cwd at the link is allowed', () => {
      expect(viaLink('cat small.txt', 'link').decision).toBe('allow');
    });
    it.skipIf(IS_WINDOWS)('the project root through a link: cat small.txt with cwd at the real path is allowed', () => {
      expect(viaLink('cat small.txt', 'real').decision).toBe('allow');
    });
    it.skipIf(IS_WINDOWS)('the project root through a link: cat ../outside.txt is still denied', () => {
      const res = viaLink('cat ../outside.txt', 'link');
      expect(res.decision).toBe('deny');
      expect(res.reason).toContain('ROLE_SHELL_READ_DENIED');
      expect(res.reason).toContain('resolves outside the project');
    });
  });
});

describe('Codex roles: nothing but reads (FEAT-089, AC6)', () => {
  it.each(ONLY_READ_ROWS)('$id $title', (row) => {
    const dir = roleProject(row);
    roleVerdict(dir, row.payload(dir), row.expect);
  });
});

describe('Codex roles: the adversarial corpus (FEAT-089, AC7)', () => {
  const [anywhere, posixOnly] = split(ALLOWANCE_ROWS);
  const check = (row) => {
    const dir = roleProject(row);
    roleVerdict(dir, auditBash(dir, row.command, row.extra), row.expect, row.shell);
  };
  it.each(anywhere)('$cls ($shell): $title', check);
  it.skipIf(IS_WINDOWS).each(posixOnly)('$cls ($shell): $title', check);
});

// Following a denial must not end in a second one: every command a role's denial names is run
// again as that role (BUG-123).
describe('Codex roles: the powershell advice can be followed (BUG-123)', () => {
  const reasonFor = (dir, command) => decisionOf(forced(dir, auditBash(dir, command), 'win32'));
  it.each([['big.txt', 'Get-Content big.txt'], ['big file.txt', 'type "big file.txt"'], ["it's big.txt", 'gc "it\'s big.txt"'],
    ['0x10', 'Get-Content "0x10"'], ['sub\\big.txt', 'gc sub\\big.txt'], ['sub/big.txt', 'gc sub/big.txt'], ['sub\\big.txt', 'type "sub\\big.txt"'], ['big.txt', 'type "big.txt"']])(
    'Guard 1 on %s names only commands the role may run: %s', (name, command) => {
      const dir = roleProject();
      writeLines(dir, name.replace(/\\/g, '/'), 400);
      const { decision, reason } = reasonFor(dir, command);
      expect(decision).toBe('deny');
      expect(reason).toContain('LARGE FILE READ BLOCKED');
      const advised = reason.match(/Get-Content "[^"]+" -\w+ 150/g);
      expect(advised).toEqual([`Get-Content "${name}" -TotalCount 150`, `Get-Content "${name}" -Tail 150`]);
      for (const form of advised) expect(reasonFor(dir, form).decision, form).toBe('allow');
      expect(reason).not.toContain('Select-');
      expect(reason).not.toMatch(/\btype /);
    });
  it('Guard 4 names no command, because a role may not run Test-Path', () => {
    const dir = roleProject();
    const { decision, reason } = reasonFor(dir, 'gc node_modules\\x\\index.js');
    expect(decision).toBe('deny');
    expect(reason).toContain('Guard 4: direct reads of node_modules/ are forbidden');
    expect(reason).not.toContain('Test-Path');
  });
  it('the main session keeps the single-quoted forms: PowerShell expands $ in double quotes', () => {
    const dir = bigProject();
    expect(shellVerdict(dir, 'Get-Content big.txt', 'powershell').reason).toContain("big.txt' -TotalCount 150");
    expect(shellVerdict(dir, 'Get-Content node_modules\\x\\index.js', 'powershell').reason).toContain("Test-Path '");
  });
});

// The guard's grammar block, taken out of the file and loaded alone: it must use no other guard symbol.
const GRAMMAR_HEAD = '// ── Read allowance grammar (FEAT-089)';
const GRAMMAR_TAIL = '// ── end of the read allowance grammar ──';

async function loadGrammar() {
  const text = readFileSync(GUARD, 'utf8');
  const from = text.indexOf(GRAMMAR_HEAD);
  const to = text.indexOf(GRAMMAR_TAIL);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  const dir = mkdtempSync(join(tmpdir(), 'cc-grammar-'));
  made.push(dir);
  writeFileSync(join(dir, 'grammar.mjs'), `${text.slice(from, to)}\nexport { allowanceGrammar };\n`);
  return import(pathToFileURL(join(dir, 'grammar.mjs')).href);
}

// BUG-122: PowerShell parses a bare word shaped like a number as that number. A role must quote such a name, so
// the allowance misses it. The adapter restricts, so it must see the read (BUG-123), and PowerShell 5.1 does open
// the file of that literal name.
const PS_NUMBERS = ['0x10', '0X1F', '0b101', '1e3', '1.5', '.5', '1kb', '2MB', '10l', '5d', '7uy', '+12', '123', '0123'];
const PS_NUMBER_COMMANDS = PS_NUMBERS.flatMap((n) => [`gc ${n}`, `Get-Content -Path ${n}`, `Get-Content -LiteralPath ${n}`, `type ${n} -TotalCount 5`]);
const PS_QUOTED = [["gc '0x10'", { token: '0x10' }], ['gc "1kb"', { token: '1kb' }], ["Get-Content -LiteralPath '1e3'", { token: '1e3' }]];

describe('Codex roles: grammar parity (FEAT-089, AC8)', () => {
  const extra = [
    ['posix', 'cat -n a.txt'], ['posix', 'cat -An a.txt'], ['posix', 'head a.txt'], ['posix', 'head -n20 a.txt'], ['posix', 'tail -20 a.txt'],
    ['posix', 'tail --lines=20 a.txt'], ['posix', "sed -n '5p' a.txt"], ['posix', "cat 'my file.txt'"],
    ['powershell', 'Get-Content -LiteralPath a.txt'], ['powershell', 'Get-Content a.txt -Raw'], ['powershell', 'Get-Content -Encoding utf8 a.txt'],
    ['powershell', 'gc -TotalCount 5 -Path a.txt'], ['powershell', 'type .\\a\\b.txt'],
    ...PS_NUMBER_COMMANDS.map((c) => ['powershell', c]), ...PS_QUOTED.map(([c]) => ['powershell', c]),
  ];
  const corpus = [...ALLOWANCE_ROWS, ...READ_ROWS].map((r) => [r.shell, r.command]).concat(extra);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  it("the guard's grammar block loads alone", async () => {
    const { allowanceGrammar } = await loadGrammar();
    expect(allowanceGrammar('cat a.txt', 'posix')).toEqual({ token: 'a.txt' });
  });

  it.each(['posix', 'powershell'])('%s: every read the allowance\'s grammar accepts is the adapter\'s, with the same token and range', async (shell) => {
    const { allowanceGrammar } = await loadGrammar();
    const mismatches = [];
    for (const [s, command] of corpus.filter(([s]) => s === shell)) {
      const mine = allowanceGrammar(command, s);
      if (mine !== null && !same(mine, adapter.shellRead(command, s))) mismatches.push([s, command]);
    }
    expect(mismatches).toEqual([]);
  });

  it('the adapter recognises more only for less, more, cat options other than -n, and bare PowerShell numbers', async () => {
    const { allowanceGrammar } = await loadGrammar();
    const only = corpus.filter(([s, c]) => adapter.shellRead(c, s) !== null && allowanceGrammar(c, s) === null).map(([s, c]) => `${s}: ${c}`);
    const numbers = PS_NUMBER_COMMANDS.map((c) => `powershell: ${c}`);
    expect([...new Set(only)].sort()).toEqual(['posix: cat -An a.txt', 'posix: cat -v a.txt', 'posix: less a.txt', 'posix: more a.txt', ...numbers].sort());
  });

  it('gc a.txt,b.txt, gc @p and gc Env:PATH are reads to both, with the same token', async () => {
    const { allowanceGrammar } = await loadGrammar();
    for (const command of ['gc a.txt,b.txt', 'gc @p', 'gc Env:PATH']) {
      const theirs = adapter.shellRead(command, 'powershell');
      expect(theirs, command).not.toBeNull();
      expect(allowanceGrammar(command, 'powershell'), command).toEqual(theirs);
    }
  });
});

describe('Codex roles: numeric PowerShell operands (BUG-122)', () => {
  let grammar;
  beforeAll(async () => { grammar = (await loadGrammar()).allowanceGrammar; });
  const both = (command, shell) => [grammar(command, shell), adapter.shellRead(command, shell)];
  const asToday = [
    ['powershell', 'gc 0x10.txt', { token: '0x10.txt' }], ['powershell', 'gc 1kb.md', { token: '1kb.md' }],
    ['powershell', 'gc 10.txt', { token: '10.txt' }], ['powershell', 'gc 0xg', { token: '0xg' }],
    ['powershell', 'gc 1e', { token: '1e' }], ['powershell', 'gc 0x', { token: '0x' }],
    ['powershell', 'gc big.txt -TotalCount 5', { token: 'big.txt', limit: 5 }],
    ['posix', 'cat 0x10', { token: '0x10' }], ['posix', 'head -n 5 1kb', { token: '1kb', limit: 5 }],
    ['posix', "sed -n '1,5p' 1e3", { token: '1e3', offset: 1, limit: 5 }],
  ];
  // PS_NUMBER_COMMANDS holds four commands per number; the last carries a limit.
  it.each(PS_NUMBER_COMMANDS.map((c, i) => [c, PS_NUMBERS[Math.floor(i / 4)], i % 4 === 3]))(
    "powershell: %s is no read to a role's allowance, and a read of the literal name to the adapter", (command, token, limited) => {
      expect(both(command, 'powershell')).toEqual([null, limited ? { token, limit: 5 } : { token }]);
    });
  it.each(PS_QUOTED)('powershell: %s is a read of the quoted name in both', (command, expected) => {
    expect(both(command, 'powershell')).toEqual([expected, expected]);
  });
  it.each(asToday)('%s: %s is judged as today', (shell, command, expected) => {
    expect(both(command, shell)).toEqual([expected, expected]);
  });
  // 0x10 is short and 16 is long, so a read judged on 16 would be denied by Guard 1.
  const numericProject = () => roleProject({ setup: (dir) => { writeLines(dir, '0x10', 3); writeLines(dir, '16', 400); } });
  it('gc 0x10 in a project with 0x10 and 16 is denied with ROLE_SHELL_DENIED', () => {
    const dir = numericProject();
    roleVerdict(dir, auditBash(dir, 'gc 0x10'), 'ROLE_SHELL_DENIED', 'powershell');
  });
  it('gc "0x10" in a project with 0x10 and 16 is judged on 0x10 and allowed', () => {
    const dir = numericProject();
    roleVerdict(dir, auditBash(dir, 'gc "0x10"'), 'allow', 'powershell');
  });
  it("gc '0x10' is denied with the double-quote reason: cmd.exe has no single quotes (BUG-123)", () => {
    const dir = numericProject();
    roleVerdict(dir, auditBash(dir, "gc '0x10'"), 'put the file name in double quotes', 'powershell');
  });
  // BUG-123: the main session's reads of a numeric name get Guards 1 and 4 again, as before BUG-122.
  describe('the main session', () => {
    const sessionProject = () => {
      const dir = bigProject();
      writeLines(dir, '2026', 400);
      writeLines(dir, '2025', 3);
      writeLines(dir, 'node_modules/x/2026', 3);
      return dir;
    };
    const verdict = (dir, command, cwd = dir) => decisionOf(forced(dir, { ...bashCall(dir, command), cwd }, PLATFORM.powershell));
    it.each(['gc 2026', 'Get-Content -Path 2026', 'Get-Content -LiteralPath 2026', 'type 2026', 'gc 2026 -TotalCount 200'])('%s over 150 lines is denied by Guard 1', (command) => {
      const { decision, reason } = verdict(sessionProject(), command);
      expect(decision).toBe('deny');
      expect(reason).toContain('LARGE FILE READ BLOCKED');
    });
    it.each(['gc 2026 -TotalCount 5', 'gc -Path 2026 -Tail 5', 'gc -TotalCount 5 -LiteralPath 2026', 'gc 2025', 'gc -Path 2025', 'gc -LiteralPath 2025'])('%s is allowed', (command) => {
      const { decision, reason } = verdict(sessionProject(), command);
      expect(decision, reason).toBe('allow');
    });
    it.each(['gc 2026', 'gc -Path 2026', 'gc -LiteralPath 2026 -TotalCount 5'])('%s from inside node_modules is denied by Guard 4', (command) => {
      const dir = sessionProject();
      const { decision, reason } = verdict(dir, command, join(dir, 'node_modules', 'x'));
      expect(decision).toBe('deny');
      expect(reason).toContain('Guard 4: direct reads of node_modules/');
    });
    it('gc node_modules\\x\\2026 is denied by Guard 4', () => {
      expect(verdict(sessionProject(), 'gc node_modules\\x\\2026').reason).toContain('Guard 4: direct reads of node_modules/');
    });
  });
  it.each(['gc 2026', 'gc -Path 2026', 'gc -LiteralPath 2026', 'gc 2026 -TotalCount 5'])('a role is still denied %s and told to quote the name', (command) => {
    const dir = roleProject({ setup: (d) => writeLines(d, '2026', 3) });
    roleVerdict(dir, auditBash(dir, command), 'goes in double quotes', 'powershell');
  });
  it('the PowerShell ROLE_SHELL_DENIED text says to quote a numeric file name', () => {
    const dir = roleProject();
    const { decision, reason } = decisionOf(forced(dir, auditBash(dir, 'gc a.txt; id'), PLATFORM.powershell));
    expect(decision).toBe('deny');
    expect(reason).toContain('ROLE_SHELL_DENIED');
    expect(reason).toContain('a file name PowerShell reads as a number, such as 0x10 or 1kb, goes in double quotes');
  });
});

describe('Codex roles: tool masks (FEAT-089, AC9)', () => {
  it.each(MASK_ROWS)('$title', (row) => {
    const dir = roleProject();
    if (row.envelope) writeEnvelope(dir, row.role, ['docs/**']);
    roleVerdict(dir, row.payload(dir), row.expect);
  });
});

describe('Codex roles: define-review and proxy (FEAT-089, AC10)', () => {
  it.each(PROXY_ROWS)('$title', (row) => {
    const dir = roleProject();
    roleVerdict(dir, row.payload(dir), row.expect);
  });
});

describe('Codex roles: fixtures (FEAT-089, AC13)', () => {
  it('every FEAT-089 row builds a call with the measured keys', () => {
    const dir = '/p';
    const calls = [
      ...ONLY_READ_ROWS.map((r) => r.payload(dir)),
      ...MASK_ROWS.map((r) => r.payload(dir)),
      ...PROXY_ROWS.map((r) => r.payload(dir)),
      ...READ_ROWS.map((r) => auditBash(dir, r.command)),
      ...ALLOWANCE_ROWS.map((r) => auditBash(dir, r.command, r.extra)),
    ];
    for (const call of calls) {
      expect(call).toMatchObject({ session_id: expect.any(String), cwd: dir, hook_event_name: 'PreToolUse', tool_name: expect.any(String) });
      expect(typeof call.tool_input).toBe('object');
      if (call.agent_type !== undefined) expect(call.agent_id).toEqual(expect.any(String));
    }
    expect(NO_SHELL_TEXT).toBe('may read one file inside the project with:');
  });
});
