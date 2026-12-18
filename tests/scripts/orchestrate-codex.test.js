// FEAT-088: a run binds to Codex's session id, records the dependency scan as not covered with no network,
// and names the cause when a child process cannot start. The shared fixture is tests/helpers/orchestrate-fixture.js.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RUN_FILE } from '../../scripts/orchestrate.mjs';
import { REPO_ROOT, agents, configured, envelope, orch, root, runFile, say, script } from '../helpers/orchestrate-fixture.js';
import { applyPatch, asSubagent, codexCall, patchText } from '../fixtures/codex-payloads.js';

const SANDBOX = { CODEX_SANDBOX_NETWORK_DISABLED: '1' };
const startConfigured = (opts) => { agents(); configured()(); return orch(['start', 'FEAT-011'], opts); };

describe('session id on Codex [FEAT-088]', () => {
  it('start binds the run to CODEX_SESSION_ID when it is the only id', () => {
    const r = startConfigured({ sid: null, env: { CODEX_SESSION_ID: 'codex-1' } });
    expect(r.status).toBe(0);
    expect(runFile().session_id).toBe('codex-1');
  });

  it('[BUG-124] start refuses two different ids with exit 2 and writes nothing', () => {
    agents(); configured()();
    const before = readdirSync(root, { recursive: true }).sort();
    const r = orch(['start', 'FEAT-011'], { sid: 'sess-1', env: { CODEX_SESSION_ID: 'codex-1' } });
    expect(r.status).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toMatch(/^orchestrate: ORCH_SESSION_ID_CONFLICT: .*in Codex, unset CLAUDE_CODE_SESSION_ID; .*in Claude Code, unset CODEX_SESSION_ID\./);
    expect(readdirSync(root, { recursive: true }).sort()).toEqual(before);
  });

  it('[BUG-124] start leaves another session\'s run as it was when the two ids differ', () => {
    expect(startConfigured({ sid: 'old' }).status).toBe(0);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    expect(orch(['start', 'FEAT-012'], { sid: 'sess-1', env: { CODEX_SESSION_ID: 'codex-1' } }).status).toBe(2);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it.each([
    ['only the Claude Code id', 'sess-1', {}, 'sess-1'],
    ['equal ids', 'same', { CODEX_SESSION_ID: 'same' }, 'same'],
    ['an empty Codex id', 'sess-1', { CODEX_SESSION_ID: '' }, 'sess-1'],
    ['an empty Claude Code id', '', { CODEX_SESSION_ID: 'codex-1' }, 'codex-1'],
  ])('[BUG-124] start binds the run with %s', (_, sid, env, bound) => {
    const r = startConfigured({ sid, env });
    expect([r.status, r.err]).toEqual([0, '']);
    expect(runFile().session_id).toBe(bound);
  });

  it('with neither id, start still halts ORCH_NO_SESSION_ID with the same reason', () => {
    const r = startConfigured({ sid: null });
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_NO_SESSION_ID: CLAUDE_CODE_SESSION_ID is absent or empty, so Guard 6 could never bind this run');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });
});

describe('inside the Codex sandbox [FEAT-088]', () => {
  const codex = { sid: null, env: { CODEX_SESSION_ID: 'codex-1', ...SANDBOX } };
  const lock = () => writeFileSync(join(root, 'package-lock.json'), '');

  it('starts a run, installs a role and ends in the same Codex session', () => {
    expect(startConfigured(codex)).toMatchObject({ status: 0, err: '' });
    expect(orch(['install', 'spec'], codex).status).toBe(0);
    expect(envelope().sys.role).toBe('spec');
    expect(orch(['end', '--abandon'], codex).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('records the dependency scan as not covered, and says why', () => {
    lock();
    const r = startConfigured(codex);
    expect(r.status).toBe(0);
    expect(r.out).toContain('; security: threshold high, dependency scan not covered for no network access in the Codex sandbox');
    expect(runFile().security).toMatchObject({ dependency: 'not-covered', audit_command: null });
  });

  it('keeps the dependency scan when Codex runs start with network access', () => {
    lock();
    expect(startConfigured({ sid: null, env: { CODEX_SESSION_ID: 'codex-1' } }).out).toContain('dependency scan npm audit --json');
    expect(runFile().security).toMatchObject({ dependency: 'audit', audit_command: 'npm audit --json' });
  });

  it('keeps the dependency scan when the sandbox variable is set without a Codex session id', () => {
    lock();
    const r = startConfigured({ env: SANDBOX });
    expect(r.err).toBe('');
    expect(runFile().security).toMatchObject({ dependency: 'audit', audit_command: 'npm audit --json' });
  });

  it('names the cause when no temporary directory is writable', () => {
    const blocked = join(root, 'missing', 'tmp');
    const r = startConfigured({ env: { TMPDIR: blocked, TMP: blocked, TEMP: blocked } });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_TEST_COMMAND_UNRESOLVED: detect-stack returned no result for .*: ENOENT: .*cc-child-/);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });
});

// The hook payload carries the id Codex exports as CODEX_SESSION_ID, so a run the CLI starts is the one the guard enforces.
describe('a run started on Codex is enforced by the Codex guard [FEAT-088]', () => {
  const template = (...parts) => join(REPO_ROOT, 'project-template', ...parts);
  const layHooks = () => {
    for (const dir of ['.claude/hooks', '.codex/hooks']) {
      mkdirSync(join(root, dir), { recursive: true });
      cpSync(template(dir), join(root, dir), { recursive: true });
    }
  };
  const judge = (call) => {
    const r = spawnSync(process.execPath, [join(root, '.codex/hooks/conductor-guard.mjs')], { cwd: root, input: JSON.stringify(call), encoding: 'utf8', env: { ...process.env, CC_FLOW_OFF: '1' } });
    expect(r.status).toBe(0);
    return r.stdout.trim() === '' ? '' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  };
  const dispatch = { agent_type: 'conductor-spec', fork_turns: 'none', task_name: 'spec', message: 'brief' };

  it('allows the dispatch and the hand-back file, and denies a repository write and a nested dispatch', () => {
    layHooks();
    const probe = codexCall(root, 'spawn_agent', dispatch);
    expect(startConfigured({ sid: null, env: { CODEX_SESSION_ID: probe.session_id } }).status).toBe(0);
    expect(judge(probe)).toBe('');
    expect(judge(applyPatch(root, patchText('*** Add File: .conductor/handback/spec.txt', '+Done.')))).toBe('');
    expect(judge(applyPatch(root, patchText('*** Add File: src/x.js', '+1')))).toContain('ORCH_WRITE_DENIED');
    expect(judge(asSubagent(probe, 'mine'))).toContain('ORCH_NESTED_DISPATCH');
  });

  // The BUG-074 argument: a `>` and spaces that a nested `bash -c '...'` cuts, creating a file named `suite`.
  const START = "start FEAT-011 --known-failure 'tests/x.test.js > suite'";
  it('allows the two PowerShell forms the skill gives', () => {
    layHooks();
    for (const command of [`node .claude/scripts/orchestrate.mjs ${START}`, 'cmd /c "node .claude/scripts/orchestrate.mjs handback spec < .conductor/handback/spec.txt"']) {
      expect(judge(codexCall(root, 'Bash', { command }))).toBe('');
    }
  });

  it.skipIf(process.platform !== 'win32')('the PowerShell forms pass the exact value and the hand-back file, and create no file', () => {
    agents();
    configured()();
    const env = { ...process.env, CODEX_SESSION_ID: 'codex-1' };
    delete env.CLAUDE_CODE_SESSION_ID;
    const ps = (command) => spawnSync('powershell', ['-NoProfile', '-Command', command], { cwd: root, encoding: 'utf8', env });
    const rel = relative(root, script).split('\\').join('/');
    expect(ps(`node ${rel} ${START}`)).toMatchObject({ status: 0, stderr: '' });
    expect(runFile().known_failures).toEqual(['tests/x.test.js > suite']);
    expect(existsSync(join(root, 'suite'))).toBe(false);
    expect(ps(`node ${rel} install spec`).status).toBe(0);
    mkdirSync(join(root, '.conductor', 'handback'), { recursive: true });
    writeFileSync(join(root, '.conductor', 'handback', 'spec.txt'), say('spec', 'boundary_routed'));
    expect(ps(`cmd /c "node ${rel} handback spec < .conductor/handback/spec.txt"`)).toMatchObject({ status: 0 });
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec']);
  });
});
