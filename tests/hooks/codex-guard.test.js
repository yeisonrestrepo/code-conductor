import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORPUS, DIALECT } from '../fixtures/guard3-corpus.js';
import {
  ROOT_SESSION, CODEX_ASK_LINE, ROWS, codexCall, asSubagent, applyPatch, patchText, writeRunFile,
} from '../fixtures/codex-payloads.js';

// BUG-094: the Codex hook must enforce the guard from any start directory and block when the
// guard cannot run. Every case runs the command shipped in the template hooks.json through a
// platform shell, the way Codex does, with the PreToolUse payload on stdin.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const HOOKS_JSON = join(TEMPLATE, '.codex', 'hooks.json');
const ADAPTER = join(TEMPLATE, '.codex', 'hooks', 'conductor-guard.mjs');
const GUARD = join(TEMPLATE, '.claude', 'hooks', 'pre-tool-use.mjs');
const IS_WINDOWS = process.platform === 'win32';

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

function runIn(shell, command, cwd, input, env = {}) {
  const [file, args, extra] = SHELLS[shell](command);
  return spawnSync(file, args, { cwd, input, encoding: 'utf8', timeout: 60000, env: codexEnv(env), ...extra });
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
  const res = spawnSync(process.execPath, [join(dir, '.claude', 'hooks', 'pre-tool-use.mjs')], {
    cwd: dir, input, encoding: 'utf8', timeout: 60000, env: codexEnv({ CLAUDE_PROJECT_DIR: dir }),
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
      expect(res.stdout).toBe(claudeStdout(shared, input));
      if (row.verdict === 'deny') expect(res.stdout).toMatch(/BASH SCAN BLOCKED/);
    });
  });
}

describe('Codex hook: shell matrix (BUG-094)', () => {
  const probe = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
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

const run = (dir, call, env = {}) => runIn(PLATFORM_SHELL, commandOf(dir), dir, JSON.stringify(call), env);
const decide = (dir, call, env) => decisionOf(run(dir, call, env));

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
  it.each(calls)('%s from conductor-audit is denied', (tool, input) => {
    const dir = scaffold();
    writeRunFile(dir, ROOT_SESSION);
    expectDenied(run(dir, asSubagent(codexCall(dir, tool, input), 'conductor-audit')), ['ORCH_NESTED_DISPATCH']);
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
  it("the adapter's band roles are the guard's", () => {
    const pick = (file) => /const BAND_ROLES = \[([^\]]*)\]/.exec(readFileSync(file, 'utf8'))?.[1];
    expect(pick(ADAPTER)).toBeTruthy();
    expect(pick(ADAPTER)).toBe(pick(GUARD));
  });
  it('the template hooks.json keeps PreToolUse matcher .*', () => {
    expect(JSON.parse(readFileSync(HOOKS_JSON, 'utf8')).hooks.PreToolUse[0].matcher).toBe('.*');
  });
});
