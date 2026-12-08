// FEAT-082: per-task scoped test commands. The approved plan may scope one task's suite with a
// `**Test command:** `<command>`` line: approve plan validates and records it, install prints it and
// records it for exactly that dispatch, Guard 7 allowlists it in place of the full suite, qa and fix
// rounds keep the run's full command, and a plan without the line keeps today's behavior.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILE, extractTasks } from '../../scripts/orchestrate.mjs';
import {
  PLAN, REPO_ROOT, agents, auditReport, awaiting, driveTo, orch, putDoc, root, runFile, runFileText, say, sha, step, task,
} from '../helpers/orchestrate-fixture.js';

// A scoped command may only narrow the run's own command (PR #451 review), 'npm test' in this fixture.
const CMD = 'npm test -- tests/a.test.js';
const scopedTask = (n, files, command) => `### Task ${n}: thing ${n}\n\n**Files:**\n${files.map((f) => `- ${f.startsWith('tests/') ? 'Test' : 'Modify'}: \`${f}\``).join('\n')}\n\n**Test command:** \`${command}\`\n\n- [ ] **Step 1: do it**\n`;
const SCOPED_PLAN = `# Demo Plan\n\n${scopedTask(1, ['src/a.js'], CMD)}\n${task(2, ['src/b.js'])}\n## Test List\n`;
const TESTED_SCOPED_PLAN = `# Demo Plan\n\n${scopedTask(1, ['src/a.js', 'tests/a.test.js'], CMD)}\n${task(2, ['src/b.js'])}\n## Test List\n`;

describe('extractTasks reads the Test command line [FEAT-082]', () => {
  it('parses the backticked command of a task and leaves the other tasks without one', () => {
    const tasks = extractTasks(SCOPED_PLAN);
    expect(tasks.map((t) => t.testCommand)).toEqual([CMD, undefined]);
    expect(tasks[0].files).toEqual(['src/a.js']);
  });

  it('ignores a Test command line outside any task', () => {
    const tasks = extractTasks(`# Plan\n\n**Test command:** \`${CMD}\`\n\n${task(1, ['src/a.js'])}`);
    expect(tasks[0].testCommand).toBeUndefined();
  });

  it('ignores a Test command line whose command is not in backticks', () => {
    const tasks = extractTasks(`# Plan\n\n### Task 1: t\n\n**Files:**\n- Modify: \`src/a.js\`\n\n**Test command:** ${CMD}\n`);
    expect(tasks[0].testCommand).toBeUndefined();
  });
});

describe('approve plan records the scoped commands [FEAT-082]', () => {
  it('records each task\'s command under tasks.test_commands', () => {
    driveTo('code', { planText: SCOPED_PLAN });
    expect(runFile().tasks).toMatchObject({ ids: ['Task 1', 'Task 2'], done: 0, test_commands: { 'Task 1': CMD } });
    expect(runFile().tasks.test_commands['Task 2']).toBeUndefined();
  });

  it('records no test_commands field for a plan without the line (backward compatible)', () => {
    driveTo('code');
    expect(runFile().tasks.test_commands).toBeUndefined();
  });

  it('records a command equal to the run\'s own command', () => {
    driveTo('code', { planText: `# Demo Plan\n\n${scopedTask(1, ['src/a.js'], 'npm test')}\n## Test List\n` });
    expect(runFile().tasks.test_commands).toEqual({ 'Task 1': 'npm test' });
  });

  const narrowHalt = (command, refused) => `task Task 1: ${JSON.stringify(command)} does not narrow the run's test command "npm test" with test file paths inside the test surface; nothing was ${refused}`;

  it.each([
    ['a chained command', 'npm test && rm -rf x'],
    ['another runner', 'npx vitest run tests/a.test.js'],
    ['a look-alike that extends the runner word, not its arguments', 'npm tests'],
    ['a runner option after the base', 'npm test --node-options=x'],
    ['a runner option behind --', 'npm test -- --require x'],
    ['an =-bearing token', 'npm test tests/a=b.test.js'],
    ['a .. path segment', 'npm test tests/../scripts/orchestrate.mjs'],
    ['a path outside the test surface', 'npm test src/a.js'],
    ['a bare -- with no path', 'npm test --'],
  ])('halts ORCH_TEST_COMMAND_UNSAFE on %s, approving nothing', (_name, command) => {
    awaiting('plan');
    const unsafe = `# Demo Plan\n\n${scopedTask(1, ['src/a.js'], command)}\n## Test List\n`;
    putDoc('plan', unsafe);
    expect(orch(['review', 'plan', '--close', 'skipped:fixture']).status).toBe(0);
    const r = orch(['approve', 'plan', PLAN, sha(PLAN)]);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_TEST_COMMAND_UNSAFE: ${narrowHalt(command, 'approved')}`);
    const run = runFile();
    expect(run.gate).not.toBe('define_approved');
    expect(run.approvals.plan).toBeNull();
    expect(run.tasks.test_commands).toBeUndefined();
    expect(run.halt.code).toBe('ORCH_TEST_COMMAND_UNSAFE');
  });
});

describe('install scopes exactly that dispatch [FEAT-082]', () => {
  it('prints the scoped command for the task and records it as dispatch_test_command', () => {
    driveTo('code', { planText: SCOPED_PLAN });
    const check = orch(['install', 'code', '--check']);
    expect(check.status).toBe(0);
    expect(check.out).toContain(`\ntest command: ${CMD}`);
    expect(runFile().dispatch_test_command).toBeUndefined();
    const r = orch(['install', 'code']);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`\ntest command: ${CMD}`);
    expect(runFile().dispatch_test_command).toBe(CMD);
  });

  it('prints the scoped command for the task\'s test-writer dispatch too', () => {
    driveTo('code', { planText: TESTED_SCOPED_PLAN });
    agents(['test-writer']);
    const r = orch(['install', 'test-writer']);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`\ntest command: ${CMD}`);
    expect(runFile()).toMatchObject({ role: 'test-writer', dispatch_test_command: CMD });
  });

  it('strips the record at the next dispatch: a task without the line keeps the full suite', () => {
    driveTo('code', { planText: SCOPED_PLAN });
    step(['install', 'code']);
    step(['handback', 'code'], { input: say('code', 'build_executed') });
    const r = orch(['install', 'code']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('test command:');
    expect(runFile().dispatch_test_command).toBeUndefined();
  });

  it('prints no scoped command on a plan without the line (backward compatible)', () => {
    driveTo('code');
    const r = orch(['install', 'code']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('test command:');
    expect(runFile().dispatch_test_command).toBeUndefined();
  });

  it('a fix round keeps the full suite, scoped task or not', () => {
    driveTo('audit', { planText: SCOPED_PLAN });
    step(['install', 'audit']);
    const returned = orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) });
    expect(returned.status).toBe(0);
    expect(returned.out).toContain('fix round 1');
    const r = orch(['install', 'code']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('fix round 1');
    expect(r.out).not.toContain('test command:');
    expect(runFile().dispatch_test_command).toBeUndefined();
  });

  it.each([
    ['into a chain', 'npm test -- tests/a.test.js; rm -rf x'],
    ['into another runner', 'npx vitest run tests/a.test.js'],
    ['into a runner option after the base', 'npm test --node-options=x'],
    ['into a runner option behind --', 'npm test -- --require x'],
    ['into an =-bearing token', 'npm test tests/a=b.test.js'],
    ['into a .. path segment', 'npm test tests/../scripts/orchestrate.mjs'],
    ['into a path outside the test surface', 'npm test src/a.js'],
  ])('halts ORCH_TEST_COMMAND_UNSAFE when the run file\'s recorded command was tampered %s', (_name, command) => {
    driveTo('code', { planText: SCOPED_PLAN });
    const run = runFile();
    runFileText(JSON.stringify({ ...run, tasks: { ...run.tasks, test_commands: { 'Task 1': command } } }));
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_TEST_COMMAND_UNSAFE: task Task 1: ${JSON.stringify(command)} does not narrow the run's test command "npm test" with test file paths inside the test surface; nothing was installed`);
  });

  it('qa is installed without any scoped command: the full recorded suite stands', () => {
    driveTo('qa', { planText: SCOPED_PLAN });
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('test command:');
    const run = runFile();
    expect(run.dispatch_test_command).toBeUndefined();
    expect(run.test_command).toBe('npm test');
  });
});

// Guard 7 reads the run file the way the hook ships, in both install locations.
const HOOKS = [
  ['.claude/hooks/pre-tool-use.mjs', join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs')],
  ['project-template/.claude/hooks/pre-tool-use.mjs', join(REPO_ROOT, 'project-template/.claude/hooks/pre-tool-use.mjs')],
];

function fire(hook, command, agentType) {
  const payload = {
    session_id: 'sess-1', transcript_path: '/tmp/t.jsonl', cwd: root, hook_event_name: 'PreToolUse',
    tool_name: 'Bash', tool_input: { command, description: 'run' }, tool_use_id: 'toolu_1',
    agent_id: 'a7', agent_type: agentType,
  };
  const env = { ...process.env };
  delete env.CC_GUARD3_WARN;
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(payload), cwd: root, env, encoding: 'utf8', timeout: 15000 });
  if (r.error) throw new Error(`hook spawn failed: ${r.error.message}`);
  expect(r.status).toBe(0);
  return r.stdout.trim() === '' ? null : (JSON.parse(r.stdout).hookSpecificOutput ?? null);
}

const guardRun = (fields = {}) => writeFileSync(join(root, RUN_FILE), JSON.stringify({
  v: 1, session_id: 'sess-1', item: 'FEAT-082', started: '2026-12-07T12:00:00.000Z', gate: 'define_approved', test_command: 'npm test', ...fields,
}));
const denied = (reason) => ({ hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason });
const notAllowed = (command) => denied(`Guard 7: ROLE_SHELL_NOT_ALLOWED: allowed command is ${command}`);

describe.each(HOOKS)('Guard 7 allowlists the recorded scoped command for its dispatch [FEAT-082] (%s)', (_rel, hook) => {
  it.each(['code', 'test-writer'])('allows %s exactly the dispatch_test_command of its own dispatch', (role) => {
    guardRun({ role, dispatch_test_command: CMD });
    expect(fire(hook, CMD, role)).toBeNull();
  });

  it('denies the full suite during a scoped dispatch, naming the scoped command', () => {
    guardRun({ role: 'code', dispatch_test_command: CMD });
    expect(fire(hook, 'npm test', 'code')).toEqual(notAllowed(CMD));
  });

  it('denies a chained variant of the scoped command as chaining', () => {
    guardRun({ role: 'code', dispatch_test_command: CMD });
    expect(fire(hook, `${CMD} && x`, 'code')).toEqual(denied('Guard 7: ROLE_SHELL_CHAINING: the command contains "&"; a role runs one command, never a chain.'));
  });

  it('qa always runs the full recorded suite, a leftover scoped record notwithstanding', () => {
    guardRun({ role: 'qa', dispatch_test_command: CMD });
    expect(fire(hook, 'npm test', 'qa')).toBeNull();
    expect(fire(hook, CMD, 'qa')).toEqual(notAllowed('npm test'));
  });

  it('a scoped record of another role\'s dispatch grants nothing: the full suite stands', () => {
    guardRun({ role: 'test-writer', dispatch_test_command: CMD });
    expect(fire(hook, CMD, 'code')).toEqual(notAllowed('npm test'));
    expect(fire(hook, 'npm test', 'code')).toBeNull();
  });

  it('without a scoped record the full suite stands, as before FEAT-082', () => {
    guardRun({ role: 'code' });
    expect(fire(hook, 'npm test', 'code')).toBeNull();
    expect(fire(hook, CMD, 'code')).toEqual(notAllowed('npm test'));
  });
});
