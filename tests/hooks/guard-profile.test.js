// FEAT-084: the guards and hooks follow the conductor profile. strict is today's
// behaviour; lean turns Guard 1 and Guard 3 denials into asks and defaults verbosity to
// INFO. Guards 2, 4, 5, 6 and 7 protect a boundary, not a budget, so their output is
// byte-identical under both profiles.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASH } from '../helpers/bash.js';
import { resolveProfile } from '../../project-template/.claude/hooks/profile.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK = join(ROOT, 'project-template/.claude/hooks/pre-tool-use.mjs');
const VERBOSITY_HOOK = join(ROOT, 'project-template/.claude/hooks/verbosity-remind.sh');

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cc-profile-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const baseEnv = () => {
  const env = { ...process.env };
  for (const k of ['CC_PROFILE', 'CC_GUARD3_WARN', 'CC_HOOK_ALLOW', 'CLAUDE_PROJECT_DIR', 'CC_FLOW_OFF']) delete env[k];
  return { ...env, CC_FLOW_OFF: '1' };
};

const put = (rel, text) => {
  const path = join(dir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const setFileProfile = (profile) => put('.claude/conductor.json', JSON.stringify({ profile }));

function runHook(payload, env = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: dir, input: JSON.stringify({ cwd: dir, ...payload }), encoding: 'utf8',
    env: { ...baseEnv(), CLAUDE_PROJECT_DIR: dir, ...env }, timeout: 15000,
  });
  expect(r.status).toBe(0);
  return { stdout: r.stdout, decision: r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput ?? null : null };
}

const bigFile = () => put('big.txt', 'x\n'.repeat(200));

describe('resolveProfile', () => {
  it('defaults to strict with no env and no file', () => {
    expect(resolveProfile(dir, {})).toBe('strict');
  });
  it('reads the profile field of .claude/conductor.json', () => {
    setFileProfile('lean');
    expect(resolveProfile(dir, {})).toBe('lean');
  });
  it('lets CC_PROFILE win over the file', () => {
    setFileProfile('lean');
    expect(resolveProfile(dir, { CC_PROFILE: 'strict' })).toBe('strict');
  });
  it.each([['bad json', '{nope'], ['unknown value', '{"profile":"loose"}'], ['null', 'null']])('resolves %s to strict', (_, text) => {
    put('.claude/conductor.json', text);
    expect(resolveProfile(dir, {})).toBe('strict');
  });
  it('ignores an unknown CC_PROFILE', () => {
    setFileProfile('lean');
    expect(resolveProfile(dir, { CC_PROFILE: 'loose' })).toBe('lean');
  });
  it('ships as a byte-identical mirrored pair', () => {
    const read = (rel) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
    expect(read('.claude/hooks/profile.mjs')).toBe(read('project-template/.claude/hooks/profile.mjs'));
  });
});

describe('Guard 1 follows the profile', () => {
  const read = (path) => ({ tool_name: 'Read', tool_input: { file_path: path } });

  it('denies a large read with no limit under strict', () => {
    const r = runHook(read(bigFile()));
    expect(r.decision.permissionDecision).toBe('deny');
    expect(r.decision.permissionDecisionReason).toMatch(/^Guard 1: LARGE FILE READ BLOCKED/);
  });

  it('asks with the identical reason under lean from CC_PROFILE', () => {
    const path = bigFile();
    const strict = runHook(read(path));
    const lean = runHook(read(path), { CC_PROFILE: 'lean' });
    expect(lean.decision.permissionDecision).toBe('ask');
    expect(lean.decision.permissionDecisionReason).toBe(strict.decision.permissionDecisionReason);
  });

  it('asks under lean from .claude/conductor.json in the payload cwd', () => {
    setFileProfile('lean');
    expect(runHook(read(bigFile())).decision.permissionDecision).toBe('ask');
  });

  it('lets CC_PROFILE=strict override a lean file', () => {
    setFileProfile('lean');
    expect(runHook(read(bigFile()), { CC_PROFILE: 'strict' }).decision.permissionDecision).toBe('deny');
  });

  it('finds the project conductor.json from a session started in a subdirectory', () => {
    setFileProfile('lean');
    const sub = join(dir, 'packages', 'app');
    mkdirSync(sub, { recursive: true });
    expect(runHook({ ...read(bigFile()), cwd: sub }).decision.permissionDecision).toBe('ask');
  });

  it('still allows a read with a limit under lean', () => {
    const r = runHook({ tool_name: 'Read', tool_input: { file_path: bigFile(), limit: 50 } }, { CC_PROFILE: 'lean' });
    expect(r.decision).toBeNull();
  });
});

describe('Guard 3 follows the profile', () => {
  const bash = { tool_name: 'Bash', tool_input: { command: 'cat src/*.js' } };

  it('denies under strict and asks with the identical reason under lean', () => {
    const strict = runHook(bash);
    const lean = runHook(bash, { CC_PROFILE: 'lean' });
    expect(strict.decision.permissionDecision).toBe('deny');
    expect(lean.decision.permissionDecision).toBe('ask');
    expect(lean.decision.permissionDecisionReason).toBe(strict.decision.permissionDecisionReason);
  });

  it('asks under a lean file exactly as CC_GUARD3_WARN does under strict', () => {
    const warned = runHook(bash, { CC_GUARD3_WARN: '1' });
    setFileProfile('lean');
    expect(runHook(bash).stdout).toBe(warned.stdout);
  });

  it('asks on the length and malformed denials too', () => {
    for (const command of ['echo "unclosed', `echo ${'a'.repeat(9000)}`]) {
      expect(runHook({ tool_name: 'Bash', tool_input: { command } }, { CC_PROFILE: 'lean' }).decision.permissionDecision).toBe('ask');
    }
  });
});

describe('Guards 2, 4, 5, 6 and 7 do not follow the profile', () => {
  const profiles = [
    ['CC_PROFILE=lean', () => ({ CC_PROFILE: 'lean' })],
    ['conductor.json lean', () => { setFileProfile('lean'); return {}; }],
  ];

  const cases = {
    'Guard 2 (overwrite asks)': () => ({ tool_name: 'Write', tool_input: { file_path: put('exists.txt', 'a\n'), content: 'b' } }),
    'Guard 4 (node_modules denies)': () => ({ tool_name: 'Read', tool_input: { file_path: join(dir, 'node_modules', 'pkg', 'index.js') } }),
    'Guard 5 (band scope denies)': () => {
      put('.claude/memory/band-envelope.json', JSON.stringify({ v: 3, sys: { role: 'spec', tk: 'RW' }, ops: { scope: ['docs/**'] } }));
      return { tool_name: 'Write', agent_type: 'spec', tool_input: { file_path: join(dir, 'src', 'a.js'), content: 'x' } };
    },
    'Guard 6 (live run denies a write)': () => {
      put('.claude/memory/orchestrator-run.json', JSON.stringify({ session_id: 's1', item: 'FEAT-000', started: 'now' }));
      return { tool_name: 'Write', session_id: 's1', tool_input: { file_path: join(dir, 'src', 'a.js'), content: 'x' } };
    },
    'Guard 7 (role shell denies before Guard 3 could ask)': () => ({ tool_name: 'Bash', agent_type: 'audit', tool_input: { command: 'cat src/*.js' } }),
  };

  for (const [name, payload] of Object.entries(cases)) {
    it.each(profiles)(`${name}: identical under strict and %s`, (_, lean) => {
      const p = payload();
      const strict = runHook(p);
      expect(strict.decision).not.toBeNull();
      const env = lean();
      expect(runHook(p, env).stdout).toBe(strict.stdout);
    });
  }

  it('Guard 7 keeps its deny under lean, never the Guard 3 ask', () => {
    const r = runHook({ tool_name: 'Bash', agent_type: 'audit', tool_input: { command: 'cat src/*.js' } }, { CC_PROFILE: 'lean' });
    expect(r.decision.permissionDecision).toBe('deny');
    expect(r.decision.permissionDecisionReason).toMatch(/^Guard 7/);
  });
});

describe('the front door without profile.mjs beside it', () => {
  // scripts/security-scan.mjs and the harness adapter suites copy pre-tool-use.mjs alone;
  // a missing resolver must mean strict, never a crashed hook.
  it('behaves as strict', () => {
    const lone = join(dir, 'lone');
    mkdirSync(lone);
    writeFileSync(join(lone, 'hook.mjs'), readFileSync(HOOK));
    const r = spawnSync(process.execPath, [join(lone, 'hook.mjs')], {
      cwd: dir, input: JSON.stringify({ cwd: dir, tool_name: 'Read', tool_input: { file_path: bigFile() } }),
      encoding: 'utf8', env: { ...baseEnv(), CC_PROFILE: 'lean' },
    });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });
});

describe.skipIf(BASH === null)('verbosity-remind follows the profile', () => {
  function runVerbosity({ level, env = {}, project = dir } = {}) {
    const home = join(dir, 'home');
    mkdirSync(join(home, '.claude', 'memory'), { recursive: true });
    writeFileSync(join(home, '.claude', 'memory', 'verbosity.md'), level ? `VERBOSITY: ${level}\n` : '# no level\n');
    const r = spawnSync(BASH, [VERBOSITY_HOOK], {
      cwd: project, encoding: 'utf8', timeout: 10000,
      env: { ...baseEnv(), HOME: home, CC_VERBOSITY_SKIP: '0', ...env },
    });
    return r.stdout;
  }

  it('falls back to MIN under strict when no level is set', () => {
    expect(runVerbosity({ env: { CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:MIN]');
  });

  it('falls back to INFO under CC_PROFILE=lean when no level is set', () => {
    expect(runVerbosity({ env: { CC_PROFILE: 'lean', CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:INFO]');
  });

  it('falls back to INFO when the project conductor.json says lean', () => {
    setFileProfile('lean');
    expect(runVerbosity({ env: { CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:INFO]');
  });

  it('reads conductor.json from the working directory when CLAUDE_PROJECT_DIR is unset', () => {
    setFileProfile('lean');
    expect(runVerbosity()).toContain('[VERBOSITY:INFO]');
  });

  it('lets CC_PROFILE=strict override a lean file', () => {
    setFileProfile('lean');
    expect(runVerbosity({ env: { CC_PROFILE: 'strict', CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:MIN]');
  });

  it('ignores a nested profile key when the top-level one is strict', () => {
    put('.claude/conductor.json', JSON.stringify({ profile: 'strict', eval: { profile: 'lean' } }));
    expect(runVerbosity({ env: { CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:MIN]');
  });

  it('reads "Lean" as lean, as the resolver does', () => {
    setFileProfile('Lean');
    expect(runVerbosity({ env: { CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:INFO]');
  });

  it('finds the project conductor.json from a subdirectory', () => {
    setFileProfile('lean');
    const sub = join(dir, 'packages', 'app');
    mkdirSync(sub, { recursive: true });
    expect(runVerbosity({ project: sub })).toContain('[VERBOSITY:INFO]');
  });

  it('keeps an explicit level under lean', () => {
    expect(runVerbosity({ level: 'MIN', env: { CC_PROFILE: 'lean', CLAUDE_PROJECT_DIR: dir } })).toContain('[VERBOSITY:MIN]');
  });
});
