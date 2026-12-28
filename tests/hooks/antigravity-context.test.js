import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASH } from '../helpers/bash.js';

// FEAT-048 slice 8 (#97): agy 1.5.18 has no UserPromptSubmit in hooks.json, so the adapter
// runs on PreInvocation, once per user turn (invocationNum 0), and answers with injectSteps.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const payload = (over = {}) => JSON.stringify({
  conversationId: 'bac371ba-39be-4b07-b886-f8974a78b06e', hookEventName: 'PreInvocation',
  invocationNum: 0, initialNumSteps: 1, lastUserInput: 'hola probe-prompt', cwd: 'x', workspacePaths: ['x'], ...over,
});

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cc-agy-ctx-'));
  mkdirSync(join(dir, '.agents', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  copyFileSync(join(TEMPLATE, '.agents', 'hooks', 'conductor-context.mjs'), join(dir, '.agents', 'hooks', 'conductor-context.mjs'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const shipHook = (name) => copyFileSync(join(TEMPLATE, '.claude', 'hooks', name), join(dir, '.claude', 'hooks', name));
const fakeHook = (name, body) => writeFileSync(join(dir, '.claude', 'hooks', name), `#!/usr/bin/env bash\n${body}\n`);
// agy runs the handler from .agents/, as it runs the guard.
const run = (input = payload(), script = 'hooks/conductor-context.mjs') => spawnSync(process.execPath, [script], {
  cwd: join(dir, '.agents'), input, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: dir, USERPROFILE: dir },
});
const injected = (res) => JSON.parse(res.stdout).injectSteps;

describe.skipIf(!BASH)('Antigravity context adapter', () => {
  it('turns the shipped verbosity line into one injected system message', () => {
    shipHook('verbosity-remind.sh');
    shipHook('context-guard.sh');
    const res = run();
    expect(res.status).toBe(0);
    const steps = injected(res);
    expect(steps).toHaveLength(1);
    expect(steps[0].systemMessage.systemMessage).toMatch(/^\[VERBOSITY:MIN\]/);
  });
  it('joins both hooks\' output in order, each trimmed', () => {
    fakeHook('verbosity-remind.sh', 'printf "\\n[V] one\\n"');
    fakeHook('context-guard.sh', 'printf "two\\n"');
    expect(injected(run())[0].systemMessage.systemMessage).toBe('[V] one\ntwo');
  });
  // On Windows the hook's working directory keeps the junction in its path, while import.meta.url does not (#613).
  it('still injects when the project is reached through a link', () => {
    fakeHook('verbosity-remind.sh', 'echo linked');
    const link = `${dir}-link`;
    symlinkSync(dir, link, 'junction');
    try {
      const res = run(payload(), join(link, '.agents', 'hooks', 'conductor-context.mjs'));
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('linked');
    } finally {
      unlinkSync(link);
    }
  });
  it('hands the hooks the Claude Code payload and the project root', () => {
    fakeHook('verbosity-remind.sh', 'cat >/dev/null');
    fakeHook('context-guard.sh', [
      'in=$(cat)',
      'case "$in" in *\'"session_id":"bac371ba-39be-4b07-b886-f8974a78b06e"\'*) ;; *) exit 1;; esac',
      'case "$in" in *\'"hook_event_name":"UserPromptSubmit"\'*) ;; *) exit 1;; esac',
      'case "$in" in *\'"prompt":"hola probe-prompt"\'*) ;; *) exit 1;; esac',
      'printf "root=%s cwd=%s" "$(basename "$CC_PROJECT_ROOT")" "$(basename "$PWD")"',
    ].join('\n'));
    const name = dir.split(/[\\/]/).pop();
    expect(injected(run())[0].systemMessage.systemMessage).toBe(`root=${name} cwd=${name}`);
  });
  it('runs nothing on a tool round, so the turn count stays one per prompt', () => {
    fakeHook('verbosity-remind.sh', 'touch "$CC_PROJECT_ROOT/ran"; echo v');
    fakeHook('context-guard.sh', 'touch "$CC_PROJECT_ROOT/ran"; echo c');
    const res = run(payload({ invocationNum: 1 }));
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    expect(existsSync(join(dir, 'ran'))).toBe(false);
  });
  it('skips a hook that exits non-zero and keeps the other', () => {
    fakeHook('verbosity-remind.sh', 'echo bad; exit 3');
    fakeHook('context-guard.sh', 'echo good');
    expect(injected(run())[0].systemMessage.systemMessage).toBe('good');
  });
  it('prints nothing when no hook gives output or the hooks are missing', () => {
    expect(run().stdout).toBe('');
    fakeHook('verbosity-remind.sh', 'true');
    const res = run();
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
  });
  it('prints nothing for stdin that is not JSON, or has no invocationNum', () => {
    fakeHook('verbosity-remind.sh', 'echo text');
    for (const input of ['not json', JSON.stringify({ conversationId: 'c' })]) {
      const res = run(input);
      expect(res.status).toBe(0);
      expect(res.stdout).toBe('');
    }
  });
});
