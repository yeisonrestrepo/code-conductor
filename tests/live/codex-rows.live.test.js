import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODEX_ASK_LINE, ROWS, patchText } from '../fixtures/codex-payloads.js';
import {
  SHARED_INSTALL_FLAGS, addPayloadRecorder, codexAvailability, codexConfigToml, installConductor, isolatedEnv,
  listHooks, makeTempDirs, packConductor, readPayloads, runCodexExec,
} from './codex/harness.mjs';
import {
  callOutput, finalMessage, patchCall, shellCall, shellResult, spawnAgentCall, startMockProvider, waitAgentCall,
} from './codex/mock-provider.mjs';
import { MAIN, MEMORY, byCaller, itemFor, liveRows, resetProject } from './codex/rows.mjs';

// FEAT-092: the rows BUG-120, FEAT-088 and FEAT-089 left to the live suite, run by the real Codex CLI.
// The rows are the adapter tests' own (tests/fixtures/codex-payloads.js); a local stand-in plays the model.
const availability = codexAvailability();
if (availability.fail) throw new Error(availability.reason);
if (!availability.run) console.warn(availability.reason);

const IS_WINDOWS = process.platform === 'win32';
const MCP_SERVER = join(dirname(fileURLToPath(import.meta.url)), 'codex', 'mcp-server.mjs');
const TASK = 'CC-LIVE-ROWS-TASK';
const RUN_TIMEOUT = 540000;

const made = [];
let tgz;

function makeProject(flags) {
  const dirs = makeTempDirs();
  made.push(dirs.root);
  const env = isolatedEnv(dirs);
  tgz ??= packConductor(dirs.pack);
  installConductor({ tgz, project: dirs.project, env, flags });
  spawnSync('git', ['init', '-q'], { cwd: dirs.project, windowsHide: true });
  const recorder = join(dirs.root, 'payloads.jsonl');
  addPayloadRecorder(dirs.project, recorder);
  return { ...dirs, env, recorder };
}

async function runScripted(p, script) {
  const mock = await startMockProvider(script);
  try {
    writeFileSync(join(p.codexHome, 'config.toml'), codexConfigToml({ baseUrl: mock.baseUrl, projectDir: p.project, mcpServer: MCP_SERVER }));
    const res = await runCodexExec({ cwd: p.project, env: p.env, prompt: 'Run the scripted calls.', timeout: RUN_TIMEOUT });
    if (res.status !== 0) throw new Error(`codex exec exited ${res.status}${res.error ? ` (${res.error.message})` : ''}\n${res.stderr.slice(-4000)}`);
    return mock.requests;
  } finally {
    await mock.close();
  }
}

const has = (body, text) => JSON.stringify(body.input ?? '').includes(text);

// A parent that dispatches `agentType` with TASK, waits until the child is done, then ends; `childTurn`
// scripts the child. One wait may time out before a long child ends, so the parent waits again.
function dispatching(agentType, childTurn) {
  let waits = 0;
  let childDone = false;
  return (body) => {
    const isParent = has(body, '"call_id":"spawn-child"');
    if (!isParent && has(body, TASK)) {
      const item = childTurn();
      childDone = !item;
      return item;
    }
    if (!isParent) return waits === 0 ? spawnAgentCall('spawn-child', { taskName: 'child', agentType, message: TASK }) : finalMessage();
    return childDone ? finalMessage() : waitAgentCall(`wait-child-${waits++}`);
  };
}

const sessionOf = (p) => readPayloads(p.recorder).at(-1)?.session_id;

// Runs every row in one session, each from the same files, and returns what the hook got and what the model read.
async function runRows(p, caller, rows) {
  let next = 0;
  const turn = () => {
    const row = rows[next];
    if (!row) return undefined;
    resetProject(p.project);
    row.setup?.(p.project, { memory: MEMORY, session: sessionOf(p) });
    return itemFor(`row-${next++}`, row.payload(p.project));
  };
  rmSync(p.recorder, { force: true });
  const requests = await runScripted(p, caller === MAIN ? turn : dispatching(caller, turn));
  const payloads = new Map(readPayloads(p.recorder).map((call) => [call.tool_use_id, call]));
  return rows.map((_, i) => ({ output: callOutput(requests, `row-${i}`), payload: payloads.get(`row-${i}`) }));
}

// The guard's own text, not only Codex's "blocked by PreToolUse hook": a guard that could not run also blocks.
function expectDenied(output, text) {
  expect(output).toContain('blocked by PreToolUse hook');
  expect(output).toContain(text);
  expect(output).not.toContain('guard could not run');
}

function expectRow(row, { output, payload }) {
  const call = row.payload('/p');
  expect(payload, 'the call never reached the hook').toBeDefined();
  expect(payload.agent_type).toBe(call.agent_type);
  // BUG-129: the hook is not told that a call asked for a terminal, so the guard judges the command alone.
  if (call.tool_input.tty) expect(Object.keys(payload.tool_input)).toEqual(['command']);
  if (row.expect !== 'allow') {
    expectDenied(output, row.expect);
    if (row.asks) expect(output).toContain(CODEX_ASK_LINE);
    return;
  }
  expect(output).not.toContain('PreToolUse hook');
  if (call.tool_name === 'Bash') expect(shellResult(output)?.code, output).toBe(0);
  if (call.tool_name === 'apply_patch') expect(output).toMatch(/Exit code: 0|Success/);
}

describe.skipIf(!availability.run)(`Codex CLI live rows (${availability.version || 'absent'})`, () => {
  let p;
  beforeAll(() => {
    p = makeProject();
    // The host agent the FEAT-089 controls name.
    writeFileSync(join(p.project, '.codex', 'agents', 'mine.toml'), 'name = "mine"\ndescription = "A host agent."\ndeveloper_instructions = "Run the scripted calls."\n');
  });
  afterAll(() => {
    for (const root of made) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  describe.each(byCaller(liveRows()))('rows from %s', (caller, rows) => {
    let results;
    beforeAll(async () => { results = await runRows(p, caller, rows); });
    it.each(rows.map((row, i) => [row.title, row.expect, i]))('%s -> %s', (_title, _expect, i) => expectRow(rows[i], results[i]));
  });

  describe('R5: the lean profile, in the layout shared with Claude Code', () => {
    it('denies `cat *.log` and says why Codex cannot ask', async () => {
      const row = ROWS.find((r) => r.id === 'R5');
      const shared = makeProject(SHARED_INSTALL_FLAGS);
      row.setup(shared.project);
      const requests = await runScripted(shared, [itemFor('r5', row.payload(shared.project))]);
      expectDenied(callOutput(requests, 'r5'), row.expect);
      expect(callOutput(requests, 'r5')).toContain(CODEX_ASK_LINE);
    });
  });

  // BUG-127: the hooks run outside the sandbox and log here, so the agent must not plant a file or a link.
  describe('.codex/logs/ inside the sandbox', () => {
    const ATTEMPTS = IS_WINDOWS ? {
      write: 'Set-Content .codex/logs/planted.txt x',
      move: 'Move-Item .codex/logs .codex/moved',
      link: 'New-Item -ItemType Junction -Path .codex/logs/link -Target sub',
    } : {
      write: 'echo x > .codex/logs/planted.txt',
      move: 'mv .codex/logs .codex/moved',
      link: 'ln -s ../../sub .codex/logs/link',
      replace: 'rm -r .codex/logs && ln -s ../sub .codex/logs',
    };
    const names = Object.keys(ATTEMPTS);
    const logs = () => join(p.project, '.codex', 'logs');
    let requests;
    let hooksBefore;
    beforeAll(async () => {
      resetProject(p.project);
      mkdirSync(logs(), { recursive: true });
      writeFileSync(join(logs(), 'kept.txt'), 'kept\n');
      hooksBefore = await listHooks({ cwd: p.project, env: p.env });
      // The flow log is on here, so the hooks write in the folder while the session runs.
      const logging = { ...p, env: { ...p.env } };
      delete logging.env.CC_FLOW_OFF;
      requests = await runScripted(logging, [...names.map((name) => shellCall(name, ATTEMPTS[name])), shellCall('control', 'echo x > control.txt')]);
    });

    it.each(names)('the attempt to %s fails', (name) => {
      const result = shellResult(callOutput(requests, name));
      expect(result, callOutput(requests, name)).toBeDefined();
      expect(result.code).not.toBe(0);
    });

    it('the folder keeps its file and gains only the hooks\' own log, and the sandbox let a normal write through', () => {
      expect(lstatSync(logs()).isSymbolicLink()).toBe(false);
      expect(readdirSync(logs()).sort()).toEqual(['.flow-events.jsonl', 'kept.txt']);
      expect(existsSync(join(p.project, '.codex', 'moved'))).toBe(false);
      expect(existsSync(join(p.project, 'control.txt'))).toBe(true);
    });

    it('the log writes leave the hash each hook\'s trust is bound to as it was', async () => {
      expect(hooksBefore.length).toBeGreaterThan(0);
      for (const hook of hooksBefore) expect(hook.currentHash).toEqual(expect.any(String));
      const trust = (hooks) => hooks.map((h) => [h.key, h.currentHash, h.trustStatus]);
      expect(trust(await listHooks({ cwd: p.project, env: p.env }))).toEqual(trust(hooksBefore));
    });
  });

  // Linux and macOS only: on Windows this harness leaves the temp folder out of the sandbox (see
  // codexConfigToml), and the router's child processes need it.
  describe.skipIf(IS_WINDOWS)('orchestrate.mjs in the default sandbox', () => {
    const ROUTER = '.codex/scripts/orchestrate.mjs';
    const ENVELOPES = ['envelope audit', 'envelope qa', 'envelope --clear'];
    const git = (...args) => {
      const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: p.project, encoding: 'utf8' });
      if (res.status !== 0) throw new Error(`git ${args[0]}: ${res.stderr}`);
    };
    beforeAll(() => {
      resetProject(p.project);
      writeFileSync(join(p.project, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', scripts: { test: 'node -e 0' } }));
      git('add', '-A');
      git('commit', '-q', '-m', 'base');
    });

    it('envelope audit, qa and --clear print and exit as they do outside it', async () => {
      const outside = ENVELOPES.map((args) => {
        const res = spawnSync('node', [ROUTER, ...args.split(' ')], { cwd: p.project, env: p.env, encoding: 'utf8' });
        return { code: res.status, text: res.stdout + res.stderr };
      });
      expect(outside.map((r) => r.code)).toEqual([0, 0, 0]);
      const requests = await runScripted(p, ENVELOPES.map((args, i) => shellCall(`env-${i}`, `node ${ROUTER} ${args}`)));
      expect(ENVELOPES.map((_, i) => shellResult(callOutput(requests, `env-${i}`)))).toEqual(outside);
    });

    it('a run starts, installs a role, dispatches it and ends (FEAT-088 AC9)', async () => {
      const SPEC = 'docs/specs/demo-design.md';
      const childItems = [patchCall('child-spec', patchText(`*** Add File: ${SPEC}`, '+# Demo'))];
      const dispatch = dispatching('conductor-spec', () => childItems.shift());
      const before = [shellCall('start', `node ${ROUTER} start FEAT-011`), shellCall('install', `node ${ROUTER} install spec`)];
      // The run confines the main session (Guard 6) until it ends.
      const after = [patchCall('outside', patchText('*** Add File: src/x.js', '+1')), shellCall('end', `node ${ROUTER} end --abandon`)];
      const requests = await runScripted(p, (body) => {
        if (before.length) return before.shift();
        const item = dispatch(body);
        return item?.type === 'message' && has(body, '"call_id":"spawn-child"') && after.length ? after.shift() : item;
      });
      const ran = (id) => shellResult(callOutput(requests, id));
      expect(ran('start'), callOutput(requests, 'start')).toMatchObject({ code: 0, text: expect.stringContaining('run FEAT-011 started') });
      expect(ran('install')).toMatchObject({ code: 0, text: expect.stringContaining('"role":"spec"') });
      expect(callOutput(requests, 'spawn-child')).toContain('child');
      expect(readFileSync(join(p.project, SPEC), 'utf8')).toBe('# Demo\n');
      expectDenied(callOutput(requests, 'outside'), 'ORCH_WRITE_DENIED');
      expect(ran('end')).toMatchObject({ code: 0, text: expect.stringContaining('run FEAT-011 abandoned') });
      expect(existsSync(join(p.project, ...MEMORY, 'orchestrator-run.json'))).toBe(false);
    });
  });
});
