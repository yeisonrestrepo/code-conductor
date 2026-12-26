import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORPUS, DIALECT } from '../fixtures/guard3-corpus.js';
import { runCommand, readFile, writeFile, editFile, fixtureTranscript } from '../fixtures/antigravity-payloads.js';

// FEAT-048 slice 2 (#97): the Antigravity adapter wraps the shipped pre-tool-use.mjs.
// Every call runs it the way agy does: `node hooks/conductor-guard.mjs` from <project>/.agents
// with the PreToolUse payload on stdin.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const ADAPTER = join(TEMPLATE, '.agents', 'hooks', 'conductor-guard.mjs');
const GUARD = join(TEMPLATE, '.claude', 'hooks', 'pre-tool-use.mjs');

let project;
const made = [];

// A project laid out the way `code-conductor --project --antigravity` leaves it.
function scaffold() {
  const dir = mkdtempSync(join(tmpdir(), 'cc-agy-'));
  made.push(dir);
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });
  mkdirSync(join(dir, '.agents', 'hooks'), { recursive: true });
  copyFileSync(GUARD, join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'));
  copyFileSync(ADAPTER, join(dir, '.agents', 'hooks', 'conductor-guard.mjs'));
  mkdirSync(dirname(fixtureTranscript(dir)), { recursive: true });
  writeFileSync(fixtureTranscript(dir), `${JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' })}\n`);
  return dir;
}

// Returns the deny reason, '' on allow; fails the test on any other output shape.
function hook(dir, event) {
  const input = typeof event === 'string' ? event : JSON.stringify(event);
  const res = spawnSync(process.execPath, ['hooks/conductor-guard.mjs'], { cwd: join(dir, '.agents'), input, encoding: 'utf8', timeout: 60000 });
  expect(res.status).toBe(0);
  const out = res.stdout.trim();
  if (!out) return '';
  const reply = JSON.parse(out);
  expect(reply.decision).toBe('deny');
  return reply.reason;
}

beforeAll(() => {
  project = scaffold();
});
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

describe('Antigravity adapter: Guard 3 corpus through run_command', () => {
  const rows = [...CORPUS, ...DIALECT].filter((r) => (r.toolName ?? 'Bash') === 'Bash');
  it.each(rows.map((r) => [r.label, r]))('%s', (_label, row) => {
    const file = join(project, '.claude', 'memory', 'bash-scan-allowlist.txt');
    writeFileSync(file, row.allowlist && row.allowlist.length ? row.allowlist.join('\n') + '\n' : '', 'utf8');
    const reason = hook(project, runCommand(project, { CommandLine: row.command }));
    if (row.verdict === 'deny') expect(reason).toMatch(/BASH SCAN BLOCKED/);
    else expect(reason).toBe('');
  });
});

describe('Antigravity adapter: recorded calls', () => {
  it('lets echo through with no output', () => {
    expect(hook(project, runCommand(project, { CommandLine: 'echo probe-ok' }))).toBe('');
  });
  it('blocks an unbounded read of a long file and allows a line range (Guard 1)', () => {
    writeFileSync(join(project, 'big.txt'), 'line\n'.repeat(400));
    expect(hook(project, readFile(project, 'big.txt'))).toMatch(/Guard 1/);
    expect(hook(project, readFile(project, 'big.txt', { StartLine: 10, EndLine: 20 }))).toBe('');
  });
  it('passes a recorded read_file carrying toolSummary to the guard (BUG-093)', () => {
    writeFileSync(join(project, 'big.txt'), 'line\n'.repeat(400));
    expect(hook(project, readFile(project, 'big.txt', { toolSummary: 'read a file' }))).toMatch(/Guard 1/);
    expect(hook(project, readFile(project, 'big.txt', { StartLine: 10, EndLine: 20, toolSummary: 'read a file' }))).toBe('');
  });
  it('blocks a read under node_modules (Guard 4)', () => {
    expect(hook(project, readFile(project, join('node_modules', 'x', 'index.js')))).toMatch(/^Guard 4:/);
  });
  it('lets a new-file write and an edit through', () => {
    expect(hook(project, writeFile(project, 'fresh.txt'))).toBe('');
    writeFileSync(join(project, 'note.txt'), 'hello\n');
    expect(hook(project, editFile(project, 'note.txt'))).toBe('');
  });
});

describe('Antigravity adapter: fails closed', () => {
  it('blocks an unknown tool, naming it', () => {
    const event = { cwd: project, hookEventName: 'PreToolUse', toolCall: { name: 'browser_open', args: {} } };
    expect(hook(project, event)).toBe('code-conductor guard does not cover the Antigravity tool "browser_open"; it is blocked until the guard maps it');
  });
  it('blocks run_command with an argument it does not know, naming it', () => {
    expect(hook(project, runCommand(project, { CommandLine: 'echo hi', Cwd: 'sub' }))).toMatch(/"Cwd"/);
  });
  it('blocks read_file with an argument it does not know, naming it (BUG-093)', () => {
    writeFileSync(join(project, 'small.txt'), 'hello\n');
    const reason = hook(project, readFile(project, 'small.txt', { Paths: [join(project, 'small.txt')] }));
    expect(reason).toBe('code-conductor guard blocked the Antigravity tool "read_file": argument "Paths" not covered by the guard');
  });
  it('blocks write_file with an argument it does not know, naming it (BUG-093)', () => {
    const args = { Path: join(project, 'fresh-append.txt'), Content: 'hello\n', toolSummary: 'write a file', Append: true };
    const event = { cwd: project, hookEventName: 'PreToolUse', toolCall: { name: 'write_file', args } };
    expect(hook(project, event)).toBe('code-conductor guard blocked the Antigravity tool "write_file": argument "Append" not covered by the guard');
  });
  it('blocks edit_file with an argument it does not know, naming it (BUG-093)', () => {
    writeFileSync(join(project, 'note-edit.txt'), 'hello\n');
    const args = { Path: join(project, 'note-edit.txt'), Target: 'hello', Replacement: 'bye', toolSummary: 'edit a file', AllowMultiple: true };
    const event = { cwd: project, hookEventName: 'PreToolUse', toolCall: { name: 'edit_file', args } };
    expect(hook(project, event)).toBe('code-conductor guard blocked the Antigravity tool "edit_file": argument "AllowMultiple" not covered by the guard');
  });
  it('names every unknown argument, sorted, with the plural wording (BUG-093)', () => {
    writeFileSync(join(project, 'note-edit.txt'), 'hello\n');
    const args = { Path: join(project, 'note-edit.txt'), Target: 'hello', Replacement: 'bye', toolSummary: 'edit a file', Paths: ['x'], AllowMultiple: true };
    const event = { cwd: project, hookEventName: 'PreToolUse', toolCall: { name: 'edit_file', args } };
    expect(hook(project, event)).toBe('code-conductor guard blocked the Antigravity tool "edit_file": arguments "AllowMultiple", "Paths" not covered by the guard');
  });
  it('blocks run_command whose CommandLine is not a string', () => {
    expect(hook(project, runCommand(project, { CommandLine: 5 }))).toMatch(/"CommandLine"/);
  });
  it('blocks a payload with no toolCall', () => {
    expect(hook(project, { cwd: project, hookEventName: 'PreToolUse' })).toMatch(/no toolCall/);
  });
  it('blocks stdin that is not JSON', () => {
    expect(hook(project, 'not json')).toMatch(/could not read/);
  });
  it('blocks when the guard file is missing, naming its path', () => {
    const dir = scaffold();
    rmSync(join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'));
    expect(hook(dir, runCommand(dir, { CommandLine: 'echo hi' }))).toMatch(/could not run .*pre-tool-use\.mjs/);
  });
  it('blocks when the guard prints something that is not JSON', () => {
    const dir = scaffold();
    writeFileSync(join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'), "process.stdout.write('not json');\n");
    expect(hook(dir, runCommand(dir, { CommandLine: 'echo hi' }))).toMatch(/output was not JSON/);
  });
});

// FEAT-048 slice 9 (#97): band agents run as agy subagents. Shapes recorded on agy 1.5.18:
// a subagent's own calls carry its conversationId and transcriptPath; its transcript opens
// with the parent's message, and the parent's transcript holds the invoke_subagent call.
const MAIN = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';
const GRANDCHILD = '33333333-3333-4333-8333-333333333333';
const BRIEF = 'Item: FEAT-1\nScope: src/**\nSay `hi` & <done>';

const userInput = { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\nhi\n</USER_REQUEST>' };
const sentBy = (from, prompt) => ({
  step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE',
  content: `The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-11-30T19:10:13Z sender=${from} priority=MESSAGE_PRIORITY_HIGH content=${prompt}\n</SYSTEM_MESSAGE>`,
});
// Our own PreInvocation adapter's system message, which agy writes before a subagent's first
// message (measured live on 1.5.18): a guard that read only line one took the subagent for
// the main session.
const injected = {
  step_index: 0, source: 'SYSTEM_SDK', type: 'SYSTEM_MESSAGE',
  content: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\nThe following system message was injected by a PreInvocation hook:\n[VERBOSITY:MIN] One sentence.\n</SYSTEM_MESSAGE>',
};
const dispatched = (...calls) => ({
  step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE',
  tool_calls: calls.map(([TypeName, Prompt]) => ({ name: 'invoke_subagent', args: { Prompt, Role: 'Band role', TypeName } })),
});

function transcript(brain, id, steps) {
  const dir = join(brain, id, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'transcript_full.jsonl'), steps.map((s) => JSON.stringify(s)).join('\n') + '\n');
  return join(dir, 'transcript_full.jsonl');
}
const from = (event, id, path) => ({ ...event, conversationId: id, transcriptPath: path });
const invoke = (dir, args) => ({ cwd: dir, hookEventName: 'PreToolUse', toolCall: { id: 'call_inv', name: 'invoke_subagent', args: { Prompt: BRIEF, Role: 'Band role', TypeName: 'conductor-code', ...args } } });
const message = (dir, args) => ({ cwd: dir, hookEventName: 'PreToolUse', toolCall: { id: 'call_msg', name: 'send_message', args: { Message: 'done', ...args } } });
const liveRun = (dir, sessionId) => writeFileSync(join(dir, '.claude', 'memory', 'orchestrator-run.json'), JSON.stringify({
  v: 1, session_id: sessionId, item: 'FEAT-1', started: '2026-11-30T00:00:00.000Z', gate: 'define_approved', test_command: 'npm test', test_surface: ['tests/**'],
}));
const envelope = (dir, role, scope) => writeFileSync(join(dir, '.claude', 'memory', 'band-envelope.json'), JSON.stringify({
  v: 3, sys: { ph: 'impl', c: 'abc1234', s: 'feat1', role, tk: 'RW' }, ops: { n: [], f: [], scope, gate: 'define_approved' }, mem: { d: [], x: [] },
}));

// A main session that dispatched conductor-code, which dispatched conductor-qa.
function family() {
  const dir = scaffold();
  const brain = join(dir, 'brain');
  const paths = {
    main: transcript(brain, MAIN, [userInput, injected, dispatched(['conductor-code', BRIEF])]),
    child: transcript(brain, CHILD, [injected, sentBy(MAIN, BRIEF), dispatched(['conductor-qa', 'Run the suite.'])]),
    grandchild: transcript(brain, GRANDCHILD, [sentBy(CHILD, 'Run the suite.')]),
  };
  return { dir, brain, paths };
}

describe('Antigravity adapter: invoke_subagent and send_message (FEAT-048 slice 9)', () => {
  it('lets the main session dispatch a band agent', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(invoke(dir), MAIN, paths.main))).toBe('');
  });
  it('blocks invoke_subagent with an argument it does not know, naming it', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(invoke(dir, { Background: true }), MAIN, paths.main))).toMatch(/"invoke_subagent": argument "Background" not covered/);
  });
  it('blocks invoke_subagent with no TypeName', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(invoke(dir, { TypeName: '' }), MAIN, paths.main))).toMatch(/argument "TypeName" must be a non-empty string/);
  });
  it('lets a subagent report to its parent, even while a run is live', () => {
    const { dir, paths } = family();
    liveRun(dir, MAIN);
    expect(hook(dir, from(message(dir, { Recipient: MAIN }), CHILD, paths.child))).toBe('');
  });
  // Guard 6 R7 fires only during a run, so the adapter blocks a band agent's dispatch itself, run or no run.
  it('blocks a band agent dispatching or messaging anyone but its parent while a run is live [FEAT-099]', () => {
    const { dir, paths } = family();
    liveRun(dir, MAIN);
    expect(hook(dir, from(invoke(dir), CHILD, paths.child))).toMatch(/"invoke_subagent": band agent code may only report/);
    expect(hook(dir, from(message(dir, { Recipient: MAIN }), GRANDCHILD, paths.grandchild))).toMatch(/"send_message": band agent qa may only report/);
  });
  it('blocks a band agent messaging anyone but its parent, with no run live', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(message(dir, { Recipient: MAIN }), GRANDCHILD, paths.grandchild))).toMatch(/"send_message": band agent qa may only report to its parent/);
  });
  it('blocks a band agent dispatching a non-band agent, with no run live', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(invoke(dir, { TypeName: 'self' }), CHILD, paths.child))).toMatch(/"invoke_subagent": band agent code may only report to its parent/);
  });
  it('blocks a band agent dispatching another band agent, with no run live', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(invoke(dir), CHILD, paths.child))).toMatch(/"invoke_subagent": band agent code may only report/);
  });
  it('sends a host agent\'s message to anyone else through Guard 6 R7, keyed on the root session', () => {
    const { dir, brain } = family();
    transcript(brain, MAIN, [userInput, injected, dispatched(['self', BRIEF])]);
    const child = transcript(brain, CHILD, [injected, sentBy(MAIN, BRIEF)]);
    liveRun(dir, MAIN);
    expect(hook(dir, from(message(dir, { Recipient: 'someone-else' }), CHILD, child))).toMatch(/ORCH_NESTED_DISPATCH: SendMessage from agent agy:self/);
  });
  it('blocks send_message with an argument it does not know, naming it', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(message(dir, { Recipient: MAIN, Priority: 'high' }), CHILD, paths.child))).toMatch(/"send_message": argument "Priority" not covered/);
  });
  // readHeadSteps reads only the first 64 KiB of a transcript; these pin its two edges.
  it('identifies a subagent whose parent prompt is longer than the transcript head', () => {
    const { dir, brain } = family();
    const long = BRIEF + 'x'.repeat(70000);
    transcript(brain, MAIN, [userInput, injected, dispatched(['conductor-code', long])]);
    const child = transcript(brain, CHILD, [injected, sentBy(MAIN, long)]);
    envelope(dir, 'code', ['src/**']);
    expect(hook(dir, from(writeFile(dir, 'outside.txt'), CHILD, child))).toMatch(/BAND_SCOPE_VIOLATION/);
  });
  it('identifies a subagent whose short opening sits in a transcript longer than the head', () => {
    const { dir, brain } = family();
    const padding = Array.from({ length: 80 }, (_, i) => ({ step_index: i + 2, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'y'.repeat(1000) }));
    const child = transcript(brain, CHILD, [injected, sentBy(MAIN, BRIEF), ...padding]);
    expect(readFileSync(child).length).toBeGreaterThan(65536);
    envelope(dir, 'code', ['src/**']);
    expect(hook(dir, from(writeFile(dir, 'outside.txt'), CHILD, child))).toMatch(/BAND_SCOPE_VIOLATION/);
  });
});

describe('Antigravity adapter: subagent identity (FEAT-048 slice 9)', () => {
  it('keys the main session on its own conversation for Guard 6', () => {
    const { dir, paths } = family();
    liveRun(dir, MAIN);
    expect(hook(dir, from(writeFile(dir, 'fresh.txt'), MAIN, paths.main))).toMatch(/^Guard 6:/);
    liveRun(dir, 'another-session');
    expect(hook(dir, from(writeFile(dir, 'fresh.txt'), MAIN, paths.main))).toBe('');
  });
  it('gives a subagent its role, so Guard 5 holds it to the envelope scope', () => {
    const { dir, paths } = family();
    envelope(dir, 'code', ['src/**']);
    expect(hook(dir, from(writeFile(dir, 'outside.txt'), CHILD, paths.child))).toMatch(/BAND_SCOPE_VIOLATION/);
    mkdirSync(join(dir, 'src'), { recursive: true });
    expect(hook(dir, from(writeFile(dir, join('src', 'a.js')), CHILD, paths.child))).toBe('');
  });
  it('names the role it found when the envelope belongs to another role', () => {
    const { dir, paths } = family();
    envelope(dir, 'qa', ['src/**']);
    expect(hook(dir, from(writeFile(dir, join('src', 'a.js')), CHILD, paths.child))).toMatch(/BAND_ROLE_MISMATCH: agent code/);
  });
  it('blocks a subagent whose prompt two different agents were dispatched with', () => {
    const { dir, brain } = family();
    transcript(brain, MAIN, [userInput, dispatched(['conductor-code', BRIEF], ['conductor-qa', BRIEF])]);
    const child = join(brain, CHILD, '.system_generated', 'logs', 'transcript_full.jsonl');
    expect(hook(dir, from(writeFile(dir, 'x.txt'), CHILD, child))).toMatch(/could not identify .*2222.*conductor-code, conductor-qa/);
  });
  it('blocks a call with no conversationId, which agy always sends', () => {
    const { dir } = family();
    const { conversationId, transcriptPath, ...bare } = writeFile(dir, 'x.txt');
    expect(hook(dir, bare)).toMatch(/could not identify .*no conversationId/);
  });
  it('still identifies a subagent while agy is appending a step to a transcript', () => {
    const { dir, paths } = family();
    envelope(dir, 'code', ['src/**']);
    for (const p of [paths.main, paths.child]) writeFileSync(p, `${readFileSync(p, 'utf8')}{"step_index":9,"source":"MODEL","type":"PLANN`);
    expect(hook(dir, from(writeFile(dir, 'outside.txt'), CHILD, paths.child))).toMatch(/BAND_SCOPE_VIOLATION/);
  });
  it('gives a host agent without the conductor- prefix no band role', () => {
    const { dir, brain } = family();
    transcript(brain, MAIN, [userInput, dispatched(['docs', BRIEF])]);
    liveRun(dir, MAIN);
    const child = join(brain, CHILD, '.system_generated', 'logs', 'transcript_full.jsonl');
    expect(hook(dir, from(writeFile(dir, 'fresh.txt'), CHILD, child))).toMatch(/^Guard 6:/);
  });
  it('blocks a conversation that opens with neither the user\'s input nor a parent\'s message', () => {
    const { dir, brain } = family();
    const odd = transcript(brain, CHILD, [injected, { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: 'hi' }]);
    expect(hook(dir, from(writeFile(dir, 'x.txt'), CHILD, odd))).toMatch(/could not identify .*opens with neither/);
  });
  it('blocks a subagent its parent has no matching dispatch for', () => {
    const { dir, brain } = family();
    const orphan = transcript(brain, CHILD, [sentBy(MAIN, 'never dispatched')]);
    expect(hook(dir, from(writeFile(dir, 'x.txt'), CHILD, orphan))).toMatch(/could not identify .*no invoke_subagent/);
  });
  it('blocks when the transcript is missing', () => {
    const { dir, brain } = family();
    const missing = join(brain, 'nobody', '.system_generated', 'logs', 'transcript_full.jsonl');
    expect(hook(dir, from(writeFile(dir, 'x.txt'), 'nobody', missing))).toMatch(/could not identify .*nobody/);
  });
  it('blocks when the transcript is not in the conversation\'s own folder', () => {
    const { dir, paths } = family();
    expect(hook(dir, from(writeFile(dir, 'x.txt'), CHILD, paths.main))).toMatch(/could not identify .*not in its own folder/);
  });
});

// [BUG-129] The interactive-shell check runs only for a payload carrying conductor_shell, which only the Codex adapter adds.
describe('Antigravity adapter: an interactive shell or interpreter is allowed as before (BUG-129, AC6)', () => {
  const commands = ['sh', 'bash -i', 'python', 'node', 'pwsh', 'cmd', 'irb', 'cd app && bash', 'x=$(sh)', 'bash 2>&1'];
  it.each(commands)('%s', (command) => {
    expect(hook(project, runCommand(project, { CommandLine: command }))).toBe('');
  });
});
