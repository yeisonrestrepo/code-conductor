import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASH } from '../helpers/bash.js';
import { findBash } from '../../project-template/.codex/hooks/conductor-context.mjs';

// FEAT-048 slice 5 (#97): Codex drops a prompt-submit reply that starts with `[`, so the
// adapter runs the project's unchanged context hooks and answers in JSON.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const PAYLOAD = JSON.stringify({
  session_id: 'probe-session-1', turn_id: 't1', cwd: 'x', hook_event_name: 'UserPromptSubmit', prompt: 'hi',
});

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cc-codex-ctx-'));
  mkdirSync(join(dir, '.codex', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  copyFileSync(join(TEMPLATE, '.codex', 'hooks', 'conductor-context.mjs'), join(dir, '.codex', 'hooks', 'conductor-context.mjs'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const shipHook = (name) => copyFileSync(join(TEMPLATE, '.claude', 'hooks', name), join(dir, '.claude', 'hooks', name));
const fakeHook = (name, body) => writeFileSync(join(dir, '.claude', 'hooks', name), `#!/usr/bin/env bash\n${body}\n`);
const run = (input = PAYLOAD) => spawnSync(process.execPath, [join(dir, '.codex', 'hooks', 'conductor-context.mjs')], {
  cwd: dir, input, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: dir, USERPROFILE: dir },
});
const contextOf = (res) => JSON.parse(res.stdout).hookSpecificOutput;

// #362: the win32 branch derives Git for Windows' bash from the exec path and must fall
// back to `bash` on any layout it does not recognise. Injected, so it runs on every OS.
describe('Codex context adapter: findBash', () => {
  const execPath = () => join('C:', 'Git', 'mingw64', 'libexec', 'git-core');
  const derived = resolve(execPath(), '../../../bin/bash.exe');

  it('uses the bash three levels above the git exec path on win32', () => {
    const seen = [];
    const exists = (p) => { seen.push(p); return true; };
    expect(findBash({ platform: 'win32', execPath, exists })).toBe(derived);
    expect(seen).toEqual([derived]);
  });
  it('falls back to bash on win32 when the derived path is absent', () => {
    expect(findBash({ platform: 'win32', execPath, exists: () => false })).toBe('bash');
  });
  it('falls back to bash on win32 when git gives no exec path', () => {
    const exists = () => { throw new Error('must not probe without an exec path'); };
    expect(findBash({ platform: 'win32', execPath: () => '', exists })).toBe('bash');
  });
  it('returns bash off win32 without asking git', () => {
    const execPath = () => { throw new Error('must not ask git off win32'); };
    expect(findBash({ platform: 'linux', execPath })).toBe('bash');
  });
});

describe.skipIf(!BASH)('Codex context adapter', () => {
  it('turns the shipped verbosity line into Codex JSON context', () => {
    shipHook('verbosity-remind.sh');
    shipHook('context-guard.sh');
    const res = run();
    expect(res.status).toBe(0);
    const out = contextOf(res);
    expect(out.hookEventName).toBe('UserPromptSubmit');
    expect(out.additionalContext).toMatch(/^\[VERBOSITY:MIN\]/);
  });
  it('joins both hooks\' output in order, each trimmed', () => {
    fakeHook('verbosity-remind.sh', 'printf "\\n[V] one\\n"');
    fakeHook('context-guard.sh', 'printf "two\\n"');
    expect(contextOf(run()).additionalContext).toBe('[V] one\ntwo');
  });
  it('passes the payload on stdin and the project root to the hooks', () => {
    fakeHook('verbosity-remind.sh', 'cat >/dev/null');
    fakeHook('context-guard.sh', 'grep -q probe-session-1 && printf "root=%s" "$(basename "$CC_PROJECT_ROOT")"');
    expect(contextOf(run()).additionalContext).toBe(`root=${dir.split(/[\\/]/).pop()}`);
  });
  it('skips a hook that exits non-zero and keeps the other', () => {
    fakeHook('verbosity-remind.sh', 'echo bad; exit 3');
    fakeHook('context-guard.sh', 'echo good');
    expect(contextOf(run()).additionalContext).toBe('good');
  });
  it('prints nothing when no hook gives output or the hooks are missing', () => {
    expect(run().stdout).toBe('');
    fakeHook('verbosity-remind.sh', 'true');
    const res = run();
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
  });
  it('prints nothing for stdin that is not JSON', () => {
    fakeHook('verbosity-remind.sh', 'echo text');
    const res = run('not json');
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
  });
});

// FEAT-087 (#507): Codex fires PostCompact after a compaction; the adapter runs the unchanged
// post-compact.sh so the turn counter starts again, and answers nothing.
const COMPACT = JSON.stringify({ session_id: 's', cwd: 'x', hook_event_name: 'PostCompact', trigger: 'auto' });
const turnCount = () => join(dir, '.claude', 'memory', 'turn-count.txt');

describe('Codex context adapter: PostCompact entry (FEAT-087)', () => {
  const hooks = JSON.parse(readFileSync(join(TEMPLATE, '.codex', 'hooks.json'), 'utf8')).hooks;
  it('ships one PostCompact entry with the context adapter bootstrap', () => {
    expect(hooks.PostCompact).toHaveLength(1);
    expect(hooks.PostCompact[0]).toEqual(hooks.UserPromptSubmit[0]);
    expect(hooks.PostCompact[0].hooks[0].command).toContain('conductor-context.mjs');
  });
});

describe.skipIf(!BASH)('Codex context adapter: PostCompact (FEAT-087)', () => {
  it('resets the turn counter with the shipped post-compact.sh and prints nothing', () => {
    shipHook('post-compact.sh');
    mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });
    writeFileSync(turnCount(), '42\n');
    const res = run(COMPACT);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    expect(readFileSync(turnCount(), 'utf8')).toBe('0\n');
  });
  it('runs neither context hook on PostCompact', () => {
    fakeHook('verbosity-remind.sh', 'echo v > "$CC_PROJECT_ROOT/ran-v"');
    fakeHook('context-guard.sh', 'echo g > "$CC_PROJECT_ROOT/ran-g"');
    fakeHook('post-compact.sh', 'echo c > "$CC_PROJECT_ROOT/ran-c"');
    expect(run(COMPACT).stdout).toBe('');
    expect(existsSync(join(dir, 'ran-v'))).toBe(false);
    expect(existsSync(join(dir, 'ran-g'))).toBe(false);
    expect(existsSync(join(dir, 'ran-c'))).toBe(true);
  });
  it('prints nothing and exits 0 when post-compact.sh is missing or fails', () => {
    expect(run(COMPACT).status).toBe(0);
    fakeHook('post-compact.sh', 'echo loud; exit 4');
    const res = run(COMPACT);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
  });
  it('still runs the context hooks on UserPromptSubmit', () => {
    fakeHook('post-compact.sh', 'echo c > "$CC_PROJECT_ROOT/ran-c"');
    fakeHook('context-guard.sh', 'echo good');
    expect(contextOf(run()).additionalContext).toBe('good');
    expect(existsSync(join(dir, 'ran-c'))).toBe(false);
  });
});
