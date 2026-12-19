import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODEX_EXEC_ARGS, INSTALL_FLAGS, SHARED_INSTALL_FLAGS, addPayloadRecorder, codexAvailability, codexConfigToml, isolatedEnv, readPayloads,
} from '../live/codex/harness.mjs';
import {
  FINAL_TEXT, callOutput, nextItem, offeredTool, patchCall, shellCall, shellResult, spawnAgentCall, sseFor, startMockProvider,
} from '../live/codex/mock-provider.mjs';
import { RELIED_ON, shapeErrors } from '../live/codex/payload-shape.mjs';
import { MAIN, MEMORY, byCaller, itemFor, liveRows, resetProject } from '../live/codex/rows.mjs';
import {
  ALLOWANCE_ROWS, MASK_ROWS, ONLY_READ_ROWS, PROXY_ROWS, READ_ROWS, ROWS, SHELL_ROWS, WAITING_ROWS, codexCall, patchText,
} from '../fixtures/codex-payloads.js';

// FEAT-091: the parts of the live Codex suite that need no Codex binary, so they run in
// `npm test` on every leg while the live suite itself runs only from its own workflow.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const made = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-live-unit-'));
  made.push(dir);
  return dir;
};
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const parseSse = (text) => text.trim().split('\n\n').map((block) => {
  const [event, data] = block.split('\n');
  return { event: event.replace('event: ', ''), data: JSON.parse(data.replace('data: ', '')) };
});

describe('mock provider [FEAT-091]', () => {
  it('streams created, one output item and completed with a usage object', () => {
    const events = parseSse(sseFor(shellCall('c1', 'echo ok'), 'resp_1'));
    expect(events.map((e) => e.event)).toEqual(['response.created', 'response.output_item.done', 'response.completed']);
    expect(events.every((e) => e.event === e.data.type)).toBe(true);
    expect(events[1].data.item).toMatchObject({ type: 'function_call', name: 'exec_command', call_id: 'c1' });
    expect(JSON.parse(events[1].data.item.arguments)).toEqual({ cmd: 'echo ok' });
    expect(events[2].data.response.usage).toHaveProperty('total_tokens', 0);
  });

  it('builds the patch and spawn items Codex 0.178.0 accepts', () => {
    expect(patchCall('p1', 'PATCH')).toMatchObject({ type: 'custom_tool_call', name: 'apply_patch', input: 'PATCH' });
    const spawn = spawnAgentCall('s1', { taskName: 't', message: 'm' });
    expect(spawn).toMatchObject({ type: 'function_call', namespace: 'collaboration', name: 'spawn_agent' });
    expect(JSON.parse(spawn.arguments)).toEqual({ task_name: 't', fork_turns: 'none', message: 'm' });
    expect(JSON.parse(spawnAgentCall('s1', { taskName: 't', message: 'm', agentType: 'conductor-audit' }).arguments).agent_type).toBe('conductor-audit');
  });

  it('finds an offered tool at the top level or nested in an input item', () => {
    const spawn = { type: 'function', name: 'spawn_agent' };
    expect(offeredTool({ tools: [spawn] }, 'spawn_agent')).toBe(spawn);
    expect(offeredTool({ input: [{ type: 'message' }, { tools: [{ type: 'namespace', name: 'collaboration', tools: [spawn] }] }] }, 'spawn_agent')).toBe(spawn);
    expect(offeredTool({ input: 'text' }, 'spawn_agent')).toBeUndefined();
  });

  it('ends the run with a final message once the script is exhausted', () => {
    const item = shellCall('c1', 'x');
    expect(nextItem([item], {}, 0)).toBe(item);
    expect(nextItem([item], {}, 1).content[0].text).toBe(FINAL_TEXT);
    expect(nextItem([() => undefined], {}, 0).type).toBe('message');
    expect(nextItem([(body) => shellCall(body.id, 'y')], { id: 'k' }, 0).call_id).toBe('k');
  });

  it('a script that is a function answers every turn [FEAT-092]', () => {
    const script = (body, index) => (index < 2 ? shellCall(`c${index}`, 'x') : undefined);
    expect(nextItem(script, {}, 1).call_id).toBe('c1');
    expect(nextItem(script, {}, 2).content[0].text).toBe(FINAL_TEXT);
  });

  it('reads the exit code and the text of a finished command, and nothing from a denial [FEAT-092]', () => {
    const done = 'Chunk ID: a1\nWall time: 0.1 seconds\nProcess exited with code 1\nOriginal token count: 3\nOutput:\none\ntwo\n';
    expect(shellResult(done)).toEqual({ code: 1, text: 'one\ntwo\n' });
    expect(shellResult('Command blocked by PreToolUse hook: no')).toBeUndefined();
    expect(shellResult(undefined)).toBeUndefined();
  });

  it('serves the script over HTTP and records every request body', async () => {
    const mock = await startMockProvider([shellCall('c1', 'echo ok')]);
    try {
      const post = (body) => fetch(`${mock.baseUrl}/responses`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.text());
      const first = parseSse(await post({ input: [] }));
      const second = parseSse(await post({ input: [{ type: 'function_call_output', call_id: 'c1', output: 'ok' }] }));
      expect(first[1].data.item.call_id).toBe('c1');
      expect(second[1].data.item.type).toBe('message');
      expect(mock.requests).toHaveLength(2);
      expect(callOutput(mock.requests, 'c1')).toBe('ok');
      expect(callOutput(mock.requests, 'missing')).toBeUndefined();
      expect((await fetch(`${mock.baseUrl}/models`)).status).toBe(404);
    } finally {
      await mock.close();
    }
  });

  it('reads a structured custom tool output as JSON text', () => {
    const requests = [{ input: [{ type: 'custom_tool_call_output', call_id: 'x', output: [{ type: 'input_text', text: 'hi' }] }] }];
    expect(callOutput(requests, 'x')).toContain('"hi"');
  });
});

describe('live harness [FEAT-091]', () => {
  it('skips locally and fails in CI when codex is absent', () => {
    expect(codexAvailability({}, () => 'codex-cli 9.9.9')).toEqual({ run: true, version: 'codex-cli 9.9.9' });
    expect(codexAvailability({}, () => '')).toMatchObject({ run: false, fail: false });
    expect(codexAvailability({ CI: 'true' }, () => '')).toMatchObject({ run: false, fail: true });
  });

  it('probes the binary CODEX_BIN names', () => {
    const seen = [];
    codexAvailability({ CODEX_BIN: '/opt/codex' }, (bin) => { seen.push(bin); return 'v'; });
    expect(seen).toEqual(['/opt/codex']);
  });

  it('writes a config for the mock provider that trusts only the test project', () => {
    const toml = codexConfigToml({ baseUrl: 'http://127.0.0.1:9/v1', projectDir: 'C:\\tmp\\p "q"', platform: 'linux' });
    expect(toml).toContain('model_provider = "mock"');
    expect(toml).toContain('approval_policy = "never"');
    expect(toml).toContain('sandbox_mode = "workspace-write"');
    expect(toml).toContain('base_url = "http://127.0.0.1:9/v1"');
    expect(toml).toContain('wire_api = "responses"');
    expect(toml).toContain('[projects."C:\\\\tmp\\\\p \\"q\\""]');
    expect(toml).not.toContain('[windows]');
  });

  it('chooses the unelevated sandbox on Windows', () => {
    expect(codexConfigToml({ baseUrl: 'u', projectDir: 'p', platform: 'win32' })).toMatch(/\[windows\]\nsandbox = "unelevated"/);
    const win = codexConfigToml({ baseUrl: 'u', projectDir: 'p', platform: 'win32' });
    expect(win).toMatch(/\[sandbox_workspace_write\]\nexclude_tmpdir_env_var = true\nexclude_slash_tmp = true/);
    expect(codexConfigToml({ baseUrl: 'u', projectDir: 'p', platform: 'linux' })).not.toContain('sandbox_workspace_write');
  });

  it('adds the stand-in MCP server only when a test names one [FEAT-092]', () => {
    const base = { baseUrl: 'u', projectDir: 'p', platform: 'linux' };
    expect(codexConfigToml(base)).not.toContain('mcp_servers');
    expect(codexConfigToml({ ...base, mcpServer: 'C:\\t\\mcp.mjs' })).toContain('[mcp_servers.docs]\ncommand = "node"\nargs = ["C:\\\\t\\\\mcp.mjs"]');
  });

  it('isolates HOME and CODEX_HOME and drops keys and guard switches', () => {
    const env = isolatedEnv({ home: '/h', codexHome: '/c' }, { OPENAI_API_KEY: 'k', CODEX_API_KEY: 'k', CC_HOOK_ALLOW: '1', CC_PROFILE: 'lean', CLAUDE_CODE_SESSION_ID: 's', CODEX_SESSION_ID: 's', PATH: '/bin' });
    expect(env).toMatchObject({ HOME: '/h', USERPROFILE: '/h', CODEX_HOME: '/c', CC_FLOW_OFF: '1', PATH: '/bin' });
    for (const k of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CC_HOOK_ALLOW', 'CC_PROFILE', 'CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID']) expect(env).not.toHaveProperty(k);
  });

  it('installs with flags the CLI on main accepts', () => {
    const usage = readFileSync(join(REPO_ROOT, 'bin', 'code-conductor.mjs'), 'utf8').match(/const USAGE = `([^`]*)`/)[1];
    for (const flag of SHARED_INSTALL_FLAGS) expect(usage).toContain(flag);
    expect(INSTALL_FLAGS).toContain('--codex');
  });

  it('bypasses hook trust and reads the prompt from stdin', () => {
    expect(CODEX_EXEC_ARGS).toEqual(['exec', '--skip-git-repo-check', '--dangerously-bypass-hook-trust', '-']);
  });

  it('puts a payload recorder ahead of the guard that a shell can run', () => {
    const project = tempDir();
    mkdirSync(join(project, '.codex'));
    writeFileSync(join(project, '.codex', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: 'guard' }] }] } }));
    const out = join(project, 'payloads.jsonl');
    addPayloadRecorder(project, out);
    const pre = JSON.parse(readFileSync(join(project, '.codex', 'hooks.json'), 'utf8')).hooks.PreToolUse;
    expect(pre).toHaveLength(2);
    expect(pre[1].hooks[0].command).toBe('guard');
    const payload = { tool_name: 'Bash', tool_input: { command: 'echo "hi"' } };
    for (let i = 0; i < 2; i++) {
      const res = spawnSync(pre[0].hooks[0].command, { shell: true, input: JSON.stringify(payload), encoding: 'utf8' });
      expect(res.status, res.stderr).toBe(0);
    }
    expect(readPayloads(out)).toEqual([payload, payload]);
    expect(readPayloads(join(project, 'absent.jsonl'))).toEqual([]);
  });
});

describe('payload shape [FEAT-091]', () => {
  const base = { session_id: 's', cwd: '/p', hook_event_name: 'PreToolUse', tool_use_id: 'c1' };

  it('accepts the payloads codex-cli 0.178.0 sent', () => {
    expect(shapeErrors({ ...base, tool_name: 'Bash', tool_input: { command: 'echo ok' } }, 'bash')).toEqual([]);
    expect(shapeErrors({ ...base, tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch' } }, 'apply_patch')).toEqual([]);
    expect(shapeErrors({ ...base, tool_name: 'collaborationspawn_agent', tool_input: { task_name: 't', fork_turns: 'none', message: 'm' } }, 'spawn_agent')).toEqual([]);
    expect(shapeErrors({ ...base, agent_id: 'a', agent_type: 'default', tool_name: 'Bash', tool_input: { command: 'echo sub' } }, 'subagent_bash')).toEqual([]);
  });

  it('names a renamed, retyped or missing field', () => {
    expect(shapeErrors({ ...base, tool_name: 'shell', tool_input: { command: 'x' } }, 'bash')).toEqual(['bash: tool_name is "shell", expected "Bash"']);
    expect(shapeErrors({ ...base, tool_name: 'Bash', tool_input: { command: ['x'] } }, 'bash')).toEqual(['bash: tool_input.command is array, expected string']);
    expect(shapeErrors({ ...base, tool_name: 'Bash', tool_input: null }, 'bash')).toEqual(['bash: tool_input is null, expected object', 'bash: tool_input.command is undefined, expected string']);
    expect(shapeErrors({ ...base, tool_name: 'Bash', tool_input: { command: 'x' } }, 'subagent_bash')).toHaveLength(2);
  });

  it('fails on a payload that never arrived and on an unknown kind', () => {
    expect(shapeErrors(undefined, 'bash').length).toBe(Object.keys(RELIED_ON.bash).length);
    expect(shapeErrors({}, 'nope')).toEqual(['unknown payload kind "nope"']);
  });
});

describe('fixture rows as live calls [FEAT-092]', () => {
  const args = (item) => JSON.parse(item.arguments);
  const call = (tool, input) => itemFor('c1', codexCall('/p', tool, input));

  it('turns each payload kind into the item that produces it', () => {
    expect(call('Bash', { command: 'ls' })).toEqual(shellCall('c1', 'ls'));
    expect(args(call('Bash', { command: 'ls', workdir: '/tmp' }))).toEqual({ cmd: 'ls', workdir: '/tmp' });
    expect(call('apply_patch', { command: patchText('*** Add File: a', '+x') })).toMatchObject({ type: 'custom_tool_call', input: expect.stringContaining('*** Add File: a') });
    expect(call('mcp__docs__search', { query: 'x' })).toMatchObject({ namespace: 'mcp__docs', name: 'search' });
    expect(call('view_image', { path: 'a.png' })).toMatchObject({ name: 'view_image' });
    expect(call('view_image', { path: 'a.png' })).not.toHaveProperty('namespace');
    for (const tool of ['collaborationspawn_agent', 'spawn_agent']) {
      expect(call(tool, { agent_type: 'x' })).toMatchObject({ namespace: 'collaboration', name: 'spawn_agent' });
      expect(args(call(tool, { agent_type: 'x' }))).toEqual({ agent_type: 'x', fork_turns: 'none' });
    }
    expect(call('multi_agent_v1wait_agent', { target: 'x' })).toMatchObject({ namespace: 'collaboration', name: 'wait_agent' });
  });

  it('every fixture row runs on one leg at least; only R5 is left to its own test', () => {
    const shelled = SHELL_ROWS.length + WAITING_ROWS.length + READ_ROWS.length + ALLOWANCE_ROWS.length;
    const both = ROWS.length - 1 + ONLY_READ_ROWS.length + MASK_ROWS.length + PROXY_ROWS.length;
    const linux = liveRows('linux');
    const windows = liveRows('win32');
    expect(linux.length + windows.length).toBe(shelled + 2 * both);
    expect(linux.length).toBeGreaterThan(both);
    expect(windows.length).toBeGreaterThan(both);
    expect([...linux, ...windows].filter((r) => r.title.startsWith('R5'))).toEqual([]);
  });

  it('names every row and groups it under the agent that makes the call', () => {
    for (const rows of [liveRows('linux'), liveRows('win32')]) {
      expect(rows.every((r) => r.title && r.expect)).toBe(true);
      const groups = byCaller(rows);
      expect(groups.flatMap(([, list]) => list)).toHaveLength(rows.length);
      expect(groups.map(([caller]) => caller)).toEqual(expect.arrayContaining([MAIN, 'conductor-audit', 'conductor-proxy', 'mine']));
      for (const [caller, list] of groups) for (const r of list) expect(r.payload('/p').agent_type ?? MAIN).toBe(caller);
    }
  });

  it('writes a run file or an envelope in the folder and for the session it is given', () => {
    const dir = tempDir();
    const place = { memory: MEMORY, session: 'live-1' };
    const read = (name) => JSON.parse(readFileSync(join(dir, ...MEMORY, name), 'utf8'));
    const rows = liveRows('linux');
    rows.find((r) => r.title.startsWith('N9')).setup(dir, place);
    expect(read('orchestrator-run.json').session_id).toBe('live-1');
    rows.find((r) => r.title === 'docs Add File docs/new.md envelope').setup(dir, place);
    expect(read('band-envelope.json').sys.role).toBe('docs');
    expect(existsSync(join(dir, '.claude'))).toBe(false);
    resetProject(dir);
    expect(existsSync(join(dir, ...MEMORY, 'orchestrator-run.json'))).toBe(false);
    expect(existsSync(join(dir, ...MEMORY, 'band-envelope.json'))).toBe(false);
    expect(readFileSync(join(dir, 'docs', 'a.md'), 'utf8')).toBe('hello\n');
  });
});

describe('codex-live workflow [FEAT-091]', () => {
  const yml = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'codex-live.yml'), 'utf8').replace(/\r\n/g, '\n');

  it('needs no secret and only reads the repository', () => {
    expect(yml).not.toMatch(/secrets\./);
    expect(yml).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(yml).not.toMatch(/pull_request_target/);
  });

  it('pins the Codex version and installs it outside package.json', () => {
    expect(yml).toMatch(/^ {2}CODEX_PINNED: '\d+\.\d+\.\d+'$/m);
    expect(yml).toContain('npm install -g "@openai/codex@$CODEX_VERSION"');
    expect(JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).dependencies ?? {}).toEqual({});
  });

  it('runs on Codex-surface pull requests, weekly and by hand, on Ubuntu and Windows', () => {
    expect(yml).toMatch(/pull_request:\n {4}branches: \[main\]\n {4}paths:/);
    expect(yml).toContain("- 'project-template/.codex/**'");
    expect(yml).toContain("- 'tests/live/**'");
    // FEAT-092: what the Codex install ships or is rendered from, and the rows the suite runs.
    for (const path of ['scripts/**', 'project-template/.claude/agents/**', 'project-template/.claude/commands/**', 'tests/fixtures/codex-payloads.js']) {
      expect(yml).toContain(`- '${path}'`);
    }
    expect(yml).toMatch(/schedule:\n {4}- cron: '[^']+'/);
    expect(yml).toContain('workflow_dispatch:');
    expect(yml).toContain('os: [ubuntu-latest, windows-latest]');
  });

  it('cancels a superseded run on the same ref', () => {
    expect(yml).toMatch(/^concurrency:\n {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true$/m);
  });

  it('never interpolates the dispatch input into a shell line', () => {
    const runLines = yml.split('\n').filter((l) => !/^\s*(REQUESTED|EVENT|CODEX_LIVE_RECORD):/.test(l));
    expect(runLines.filter((l) => l.includes('inputs.'))).toEqual([]);
  });

  it('runs the live config, which npm test leaves out', async () => {
    expect(yml).toContain('npx vitest run --config tests/live/vitest.config.mjs');
    const live = (await import('../live/vitest.config.mjs')).default;
    expect(live.test.include).toEqual(['tests/live/**/*.live.test.js']);
    const root = (await import('../../vitest.config.js')).default;
    const def = root.test.projects.find((p) => p.test.name === 'default');
    expect(def.test.exclude).toContain('tests/live/**');
  });
});
