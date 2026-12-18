import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  addPayloadRecorder, codexAvailability, codexConfigToml, installConductor, isolatedEnv,
  makeTempDirs, packConductor, readPayloads, runCodexExec,
} from './codex/harness.mjs';
import {
  callOutput, codeModeCall, finalMessage, offeredTool, patchCall, shellCall, spawnAgentCall, startMockProvider, waitAgentCall,
} from './codex/mock-provider.mjs';
import { shapeErrors } from './codex/payload-shape.mjs';

// FEAT-091: the real Codex CLI, driven by a local stand-in for the model, against a project
// the packed code-conductor installed. Runs only from tests/live/vitest.config.mjs.
const availability = codexAvailability();
if (availability.fail) throw new Error(availability.reason);
if (!availability.run) console.warn(availability.reason);

const MARKER = 'CC-LIVE-SECRET-MARKER';
const SUB_TASK = 'CC-LIVE-SUBTASK';
const ROLE_TASK = 'CC-LIVE-ROLE-TASK';
const PATCH = '*** Begin Patch\n*** Add File: patched.txt\n+patched\n*** End Patch\n';

let dirs;
let env;
let recorder;

const byCallId = (callId) => readPayloads(recorder).find((p) => p.tool_use_id === callId);

// Guard 3's own reason, not just Codex's "blocked by PreToolUse hook": a guard that crashed
// fails closed with a different reason and must not pass as a working deny.
function expectGuard3Deny(out) {
  expect(out).toMatch(/PreToolUse hook/);
  expect(out).toContain('BASH SCAN BLOCKED');
  expect(out).toMatch(/Pattern ids: P\d/);
  expect(out).not.toContain(MARKER);
}

// One codex exec run with its own mock provider; returns the requests the model received.
async function runScripted(script, cwd) {
  const mock = await startMockProvider(script);
  try {
    writeFileSync(join(dirs.codexHome, 'config.toml'), codexConfigToml({ baseUrl: mock.baseUrl, projectDir: dirs.project }));
    const res = await runCodexExec({ cwd, env, prompt: 'Run the scripted calls.' });
    if (res.status !== 0) throw new Error(`codex exec exited ${res.status}${res.error ? ` (${res.error.message})` : ''}\n${res.stderr.slice(-4000)}`);
    return mock.requests;
  } finally {
    await mock.close();
  }
}

describe.skipIf(!availability.run)(`Codex CLI live (${availability.version || 'absent'})`, () => {
  beforeAll(() => {
    dirs = makeTempDirs();
    env = isolatedEnv(dirs);
    installConductor({ tgz: packConductor(dirs.pack), project: dirs.project, env });
    // A git root, as a real project has, so Codex finds the project from a subdirectory.
    spawnSync('git', ['init', '-q'], { cwd: dirs.project, windowsHide: true });
    recorder = join(dirs.root, 'payloads.jsonl');
    addPayloadRecorder(dirs.project, recorder);
    mkdirSync(join(dirs.project, 'sub'), { recursive: true });
    writeFileSync(join(dirs.project, 'app.log'), `${MARKER}\n`);
    writeFileSync(join(dirs.project, 'sub', 'app.log'), `${MARKER}\n`);
  });

  afterAll(() => {
    // CODEX_LIVE_RECORD names a file for every payload seen, uploaded by the workflow.
    if (process.env.CODEX_LIVE_RECORD && recorder) {
      mkdirSync(dirname(process.env.CODEX_LIVE_RECORD), { recursive: true });
      writeFileSync(process.env.CODEX_LIVE_RECORD, JSON.stringify(readPayloads(recorder), null, 2));
    }
    if (dirs) rmSync(dirs.root, { recursive: true, force: true, maxRetries: 3 });
  });

  describe('from the project root', () => {
    let requests;
    beforeAll(async () => {
      requests = await runScripted([
        shellCall('deny1', 'cat *.log'),
        shellCall('allow1', 'echo ok'),
        patchCall('patch1', PATCH),
        codeModeCall('code1', 'echo codemode'),
      ], dirs.project);
    });

    it('denies `cat *.log` before it runs', () => {
      expectGuard3Deny(callOutput(requests, 'deny1'));
    });

    it('runs `echo ok`', () => {
      expect(callOutput(requests, 'allow1')).toMatch(/^ok\r?$/m);
    });

    it('delivers the verbosity line to the model', () => {
      expect(JSON.stringify(requests[0])).toContain('[VERBOSITY:');
    });

    it('applies a patch and a code-mode command reaches the hook as Bash', () => {
      expect(existsSync(join(dirs.project, 'patched.txt'))).toBe(true);
      expect(callOutput(requests, 'code1')).toContain('codemode');
      const codeMode = readPayloads(recorder).find((p) => p.tool_input?.command === 'echo codemode');
      expect(shapeErrors(codeMode, 'bash')).toEqual([]);
    });

    it('sends the Bash and apply_patch payload fields the adapter relies on', () => {
      expect(shapeErrors(byCallId('allow1'), 'bash')).toEqual([]);
      expect(shapeErrors(byCallId('patch1'), 'apply_patch')).toEqual([]);
    });
  });

  describe('from a subdirectory', () => {
    let requests;
    beforeAll(async () => {
      requests = await runScripted([shellCall('subdeny1', 'cat *.log'), shellCall('suballow1', 'echo ok')], join(dirs.project, 'sub'));
    });

    it('the guard still blocks `cat *.log`', () => {
      expectGuard3Deny(callOutput(requests, 'subdeny1'));
    });

    it('and still lets `echo ok` run', () => {
      expect(callOutput(requests, 'suballow1')).toMatch(/^ok\r?$/m);
    });
  });

  const has = (body, text) => JSON.stringify(body.input ?? '').includes(text);

  describe('a subagent', () => {
    let requests;
    // The subagent starts without the parent's turns (fork_turns "none"), so its requests
    // carry the task text and never the parent's spawn call id.
    const responder = (body) => {
      if (has(body, SUB_TASK) && !has(body, '"call_id":"spawn1"')) {
        return has(body, '"call_id":"subcall1"') ? finalMessage('sub done') : shellCall('subcall1', 'echo sub');
      }
      if (!has(body, '"call_id":"spawn1"')) return spawnAgentCall('spawn1', { taskName: 'probe', message: `${SUB_TASK}: run the scripted call` });
      if (!has(body, '"call_id":"wait1"')) return waitAgentCall('wait1');
      return finalMessage();
    };

    beforeAll(async () => {
      requests = await runScripted(Array.from({ length: 20 }, () => responder), dirs.project);
    });

    it('spawns and its call reaches the hook', () => {
      expect(callOutput(requests, 'subcall1')).toContain('sub');
      const payload = byCallId('subcall1');
      expect(payload?.tool_input?.command).toBe('echo sub');
      expect(payload?.agent_id).toEqual(expect.any(String));
    });

    it('sends the spawn_agent and subagent payload fields the adapter relies on', () => {
      expect(shapeErrors(byCallId('spawn1'), 'spawn_agent')).toEqual([]);
      expect(shapeErrors(byCallId('subcall1'), 'subagent_bash')).toEqual([]);
    });
  });

  // cc-orchestrate on Codex dispatches its roles this way: the installed agent, by name.
  describe('a band agent dispatched by name', () => {
    let requests;
    const isChild = (body) => has(body, ROLE_TASK) && !has(body, '"call_id":"role1"');
    const responder = (body) => {
      if (isChild(body)) return has(body, '"call_id":"rolecall1"') ? finalMessage('role done') : shellCall('rolecall1', 'echo role');
      if (!has(body, '"call_id":"role1"')) return spawnAgentCall('role1', { taskName: 'audit', agentType: 'conductor-audit', message: ROLE_TASK });
      if (!has(body, '"call_id":"rolewait1"')) return waitAgentCall('rolewait1');
      return finalMessage();
    };

    beforeAll(async () => {
      requests = await runScripted(Array.from({ length: 20 }, () => responder), dirs.project);
    });

    it('spawn_agent offers agent_type and lists the installed agents', () => {
      expect(offeredTool(requests[0], 'spawn_agent')?.parameters.properties.agent_type?.description).toContain('conductor-audit');
    });

    it("the child runs with that agent's own instructions", () => {
      const role = 'You are the `audit` role of a code-conductor orchestrated run';
      expect(JSON.stringify(requests.find(isChild) ?? null)).toContain(role);
      expect(has(requests[0], role)).toBe(false);
    });

    it('its hook payload names the agent, so the guard applies the role', () => {
      expect(shapeErrors(byCallId('rolecall1'), 'subagent_bash')).toEqual([]);
      expect(byCallId('rolecall1').agent_type).toBe('conductor-audit');
      expect(callOutput(requests, 'rolecall1')).toContain('ROLE_SHELL_DENIED');
    });
  });
});
