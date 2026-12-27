// FEAT-097 (#596): every tool agy 1.6.4 offers, through the real adapter and the real guard, for
// the main conversation and for a band agent.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '../../project-template');
const MAIN = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';
const BRIEF = 'Item: FEAT-1';
const SEARCH = 'code-conductor_search';

const made = [];
let project;

const memory = (dir, name, value) => writeFileSync(join(dir, '.claude', 'memory', name), JSON.stringify(value));
const liveRun = (dir) => memory(dir, 'orchestrator-run.json', {
  v: 1, session_id: MAIN, item: 'FEAT-1', started: '2026-12-27T00:00:00.000Z', gate: 'define_approved', test_command: 'npm test', test_surface: ['tests/**'],
});
const envelope = (dir, role, scope) => memory(dir, 'band-envelope.json', {
  v: 3, sys: { ph: 'impl', c: 'abc1234', s: 'feat1', role, tk: 'RW' }, ops: { n: [], f: [], scope, gate: 'define_approved' }, mem: { d: [], x: [] },
});

function transcript(dir, id, step) {
  const logs = join(dir, 'brain', id, '.system_generated', 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, 'transcript_full.jsonl'), step.map((s) => `${JSON.stringify(s)}\n`).join(''));
}

// A project whose main conversation dispatched one subagent of the given type.
function scaffold(type = 'conductor-code') {
  const dir = mkdtempSync(join(tmpdir(), 'cc-agy-tools-'));
  made.push(dir);
  for (const sub of [['.claude', 'hooks'], ['.claude', 'memory'], ['.agents', 'hooks'], ['src']]) mkdirSync(join(dir, ...sub), { recursive: true });
  copyFileSync(join(TEMPLATE, '.claude', 'hooks', 'pre-tool-use.mjs'), join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'));
  copyFileSync(join(TEMPLATE, '.agents', 'hooks', 'conductor-guard.mjs'), join(dir, '.agents', 'hooks', 'conductor-guard.mjs'));
  writeFileSync(join(dir, 'src', 'old.txt'), 'one\n');
  transcript(dir, MAIN, [
    { source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' },
    { source: 'MODEL', type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'invoke_subagent', args: { Prompt: BRIEF, Role: 'r', TypeName: type } }] },
  ]);
  transcript(dir, CHILD, [{
    source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
    content: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-27T00:00:00Z sender=${MAIN} priority=MESSAGE_PRIORITY_HIGH content=${BRIEF}\n</SYSTEM_MESSAGE>`,
  }]);
  return dir;
}

// The deny reason, or '' when the call is allowed.
function call(dir, id, name, args) {
  const transcriptPath = join(dir, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
  const input = JSON.stringify({ cwd: dir, hookEventName: 'PreToolUse', conversationId: id, transcriptPath, toolCall: { id: 'c', name, args } });
  const res = spawnSync(process.execPath, ['hooks/conductor-guard.mjs'], { cwd: join(dir, '.agents'), input, encoding: 'utf8', timeout: 60000 });
  expect(res.status).toBe(0);
  if (!res.stdout.trim()) return '';
  const reply = JSON.parse(res.stdout);
  expect(reply.decision).toBe('deny');
  return reply.reason;
}
const main = (name, args) => call(project, MAIN, name, args);
const band = (name, args) => call(project, CHILD, name, args);

beforeAll(() => { project = scaffold(); });
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

describe('Antigravity tools: allowed in the main conversation, closed to a band agent', () => {
  const rows = [
    ['call_mcp_tool', { ServerName: 'probe', ToolName: 'shout', Arguments: { text: 'hi' }, toolSummary: 's' }],
    ['mcp_chrome_devtools_new_page', { url: 'https://example.com', toolSummary: 's' }],
    ['list_resources', { ServerName: 'probe' }],
    ['read_resource', { ServerName: 'probe', Uri: 'x://y' }],
    ['search_web', { query: 'q', domain: 'example.com' }],
    ['ask_question', { questions: [] }],
    ['update_steps', { steps: [{ status: 'pending', title: 't' }] }],
    ['schedule', { Prompt: 'x', DurationSeconds: 1 }],
    ['schedule', { Prompt: 'x', CronExpression: '* * * * *', ExactTiming: true, IsDaemon: false, MaxIterations: 1 }],
    ['manage_subagents', { Action: 'kill', ConversationIds: [CHILD] }],
  ];
  it.each(rows)('%s %j', (name, args) => {
    expect(main(name, args)).toBe('');
    expect(band(name, args)).toBe(`code-conductor guard blocked the Antigravity tool "${name}": band agent code may use only its own tools and the ${SEARCH} server's grep and glob`);
  });
  it('blocks each of them with an argument it does not know, except an MCP tool\'s own arguments', () => {
    expect(main('schedule', { Prompt: 'x', Command: 'rm -rf .' })).toMatch(/"schedule": argument "Command" not covered/);
    expect(main('call_mcp_tool', { ServerName: 'a', ToolName: 'b', Cwd: '/' })).toMatch(/argument "Cwd" not covered/);
  });
});

describe('Antigravity tools: MCP', () => {
  it('lets a band agent call the search server\'s two tools and nothing else on it', () => {
    expect(band('call_mcp_tool', { ServerName: SEARCH, ToolName: 'grep', Arguments: { pattern: 'x' } })).toBe('');
    expect(band('call_mcp_tool', { ServerName: SEARCH, ToolName: 'glob', Arguments: { pattern: '*' } })).toBe('');
    expect(band('call_mcp_tool', { ServerName: SEARCH, ToolName: 'write', Arguments: {} })).toMatch(/band agent code may use only/);
    expect(band('call_mcp_tool', { ServerName: `${SEARCH}2`, ToolName: 'grep', Arguments: {} })).toMatch(/band agent code may use only/);
  });
  it('blocks a call that names no server or tool, or whose arguments are not an object', () => {
    expect(main('call_mcp_tool', { ToolName: 'b' })).toMatch(/argument "ServerName" must be/);
    expect(main('call_mcp_tool', { ServerName: 'a', ToolName: '' })).toMatch(/argument "ToolName" must be/);
    expect(main('call_mcp_tool', { ServerName: 'a', ToolName: 'b', Arguments: ['x'] })).toMatch(/argument "Arguments" must be an object/);
  });
  it('gives the guard the mcp__ name, so a project guard can match it', async () => {
    const { mapToolCall } = await import('../../project-template/.agents/hooks/conductor-guard.mjs');
    expect(mapToolCall({ name: 'call_mcp_tool', args: { ServerName: 'probe', ToolName: 'shout', Arguments: { text: 'hi' } } }).payload)
      .toEqual({ tool_name: 'mcp__probe__shout', tool_input: { text: 'hi' } });
    expect(mapToolCall({ name: 'mcp_chrome_devtools_new_page', args: { url: 'u' } }).payload)
      .toEqual({ tool_name: 'mcp__chrome_devtools_new_page', tool_input: { url: 'u' } });
  });
});

describe('Antigravity tools: write_file and edit_file as agy 1.6.4 calls them', () => {
  const old = (dir = project) => join(dir, 'src', 'old.txt');
  it('lets an append to an existing file through, and blocks an overwrite (Guard 2)', () => {
    expect(main('write_file', { Path: old(), Content: 'two\n', Append: true })).toBe('');
    expect(main('write_file', { Path: old(), Content: 'two\n', Overwrite: true })).toMatch(/FILE ALREADY EXISTS/);
    expect(main('write_file', { Path: old(), Content: 'two\n', Append: true, Overwrite: true })).toMatch(/FILE ALREADY EXISTS/);
    expect(main('write_file', { Path: old(), Content: 'two\n', Append: 'true' })).toMatch(/FILE ALREADY EXISTS/);
    expect(main('write_file', { Path: join(project, 'src', 'new.txt'), Content: 'x', Overwrite: true })).toBe('');
  });
  it('lets several edits in one call through, and blocks Edits that is not a list', () => {
    expect(main('edit_file', { Path: old(), Edits: [{ Target: 'one', Replacement: 'two' }, { Target: 'a', Replacement: 'b' }] })).toBe('');
    expect(main('edit_file', { Path: old(), Edits: 'one' })).toMatch(/argument "Edits" must be a list/);
    expect(main('edit_file', { Edits: [] })).toMatch(/argument "Path" must be/);
  });
  it('holds an append and an Edits call to the envelope\'s scope (Guard 5)', () => {
    const dir = scaffold();
    envelope(dir, 'code', ['src/**']);
    expect(call(dir, CHILD, 'write_file', { Path: old(dir), Content: 'x', Append: true })).toBe('');
    expect(call(dir, CHILD, 'edit_file', { Path: old(dir), Edits: [{ Target: 'one', Replacement: 'two' }] })).toBe('');
    expect(call(dir, CHILD, 'write_file', { Path: join(dir, 'out.txt'), Content: 'x', Append: true })).toMatch(/BAND_SCOPE_VIOLATION/);
    expect(call(dir, CHILD, 'edit_file', { Path: join(dir, 'out.txt'), Edits: [{ Target: 'a', Replacement: 'b' }] })).toMatch(/BAND_SCOPE_VIOLATION/);
  });
  it('blocks both for the main conversation during a run (Guard 6)', () => {
    const dir = scaffold();
    liveRun(dir);
    expect(call(dir, MAIN, 'write_file', { Path: old(dir), Content: 'x', Append: true })).toMatch(/ORCH_WRITE_DENIED/);
    expect(call(dir, MAIN, 'edit_file', { Path: old(dir), Edits: [{ Target: 'a', Replacement: 'b' }] })).toMatch(/ORCH_WRITE_DENIED/);
  });
});

describe('Antigravity tools: new arguments on the tools the guard already knew', () => {
  it('reads with the media options, and still judges a long file by its size (Guard 1)', () => {
    writeFileSync(join(project, 'long.txt'), 'x\n'.repeat(400));
    expect(main('read_file', { Path: join(project, 'src', 'old.txt'), ImageOptions: {}, DocumentOptions: {} })).toBe('');
    expect(main('read_file', { Path: join(project, 'long.txt'), ByteOffset: 10 })).toMatch(/LARGE FILE/);
  });
  it('runs a command with a notification timeout, and still scans it (Guard 3)', () => {
    expect(main('run_command', { CommandLine: 'echo ok', WaitMsBeforeAsync: 1, NotificationTimeoutSeconds: 5 })).toBe('');
    expect(main('run_command', { CommandLine: 'cat *.log', WaitMsBeforeAsync: 1, NotificationTimeoutSeconds: 5 })).toMatch(/BASH SCAN BLOCKED/);
  });
  it('dispatches with the default model and workspace only', () => {
    const args = { TypeName: 'conductor-qa', Role: 'r', Prompt: 'p' };
    expect(main('invoke_subagent', { ...args, Model: 'inherit', Workspace: 'inherit' })).toBe('');
    expect(main('invoke_subagent', { ...args, Model: 'pro' })).toMatch(/argument "Model" must be "inherit"/);
    expect(main('invoke_subagent', { ...args, Workspace: 'branch' })).toMatch(/argument "Workspace" must be "inherit"/);
  });
});

describe('Antigravity tools: define_subagent, tasks and what stays blocked', () => {
  const peek = { Name: 'peek', Description: 'd', SystemPrompt: 'Reply ok', EnableWriteTools: true };
  it('lets the main conversation define an agent, but not under a band agent\'s name', () => {
    expect(main('define_subagent', peek)).toBe('');
    expect(main('define_subagent', { ...peek, Name: 'conductor-code' })).toMatch(/argument "Name" must be a name that does not start with "conductor-"/);
    expect(main('define_subagent', { ...peek, Name: ' Conductor-code' })).toMatch(/argument "Name" must be a name/);
    expect(main('define_subagent', { ...peek, Name: '' })).toMatch(/argument "Name" must be a non-empty string/);
  });
  it('keeps a band agent, and any subagent during a run, from defining one', () => {
    expect(band('define_subagent', peek)).toMatch(/band agent code may only report to its parent/);
    const dir = scaffold('peek');
    liveRun(dir);
    expect(call(dir, CHILD, 'define_subagent', peek)).toMatch(/ORCH_NESTED_DISPATCH/);
  });
  it('holds an agent the user defined to Guard 6 during a run', () => {
    const dir = scaffold('peek');
    liveRun(dir);
    expect(call(dir, CHILD, 'edit_file', { Path: join(dir, 'src', 'old.txt'), Target: 'a', Replacement: 'b' })).toMatch(/ORCH_WRITE_DENIED/);
  });
  it('lists, checks and stops tasks, but never types into one', () => {
    for (const run of [main, band]) {
      for (const Action of ['list', 'status', 'kill']) expect(run('manage_task', { Action, TaskId: 't' })).toBe('');
      expect(run('manage_task', { Action: 'send_input', TaskId: 't', Input: 'cat *.log' })).toMatch(/cannot inspect input sent to a running task/);
      expect(run('manage_task', {})).toMatch(/argument "Action" must be one of list, status, kill/);
    }
  });
  it('blocks run_workflow and swarm, each with its reason', () => {
    expect(main('run_workflow', { Script: 'x' })).toMatch(/"run_workflow": its script runs agents and commands the guard never sees/);
    expect(main('swarm', { action: 'start' })).toMatch(/"swarm": its workers are not started with invoke_subagent/);
  });
  it('still blocks a tool nobody measured, and a name that only looks like MCP', () => {
    for (const name of ['generate_image', 'mcp_', 'mcp', 'constructor']) expect(main(name, {})).toMatch(/does not cover the Antigravity tool/);
  });
});
