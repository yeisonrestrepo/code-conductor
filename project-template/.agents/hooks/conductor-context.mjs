#!/usr/bin/env node
// code-conductor context adapter for the Antigravity CLI, FEAT-048 slice 8.
// agy 1.5.18 runs no UserPromptSubmit hook from hooks.json, so this runs on PreInvocation,
// which fires before every model call. Only the first call of a user turn (invocationNum 0)
// runs the project's unchanged context hooks, so context-guard.sh counts prompts, not tool
// rounds. After a tool round it injects the guard's warning about that round, if there is one
// (FEAT-098). The reply is one injected system message. Fail open: these hooks are advisory, so
// a missing hook, bash or timeout adds nothing and never blocks the turn.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_TIMEOUT_MS = 10000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOKS = ['verbosity-remind.sh', 'context-guard.sh'];

// On Windows the `bash` on PATH may be the WSL launcher, which cannot run a native path
// (BUG-062); Git for Windows' bash, found as the test suite finds it, can.
function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  const gitBash = git.status === 0 ? resolve(git.stdout.trim(), '../../../bin/bash.exe') : null;
  return gitBash && existsSync(gitBash) ? gitBash : 'bash';
}

function runHook(bash, name, input) {
  const rel = `.claude/hooks/${name}`;
  if (!existsSync(join(ROOT, rel))) return '';
  const res = spawnSync(bash, [rel], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    timeout: HOOK_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env, CC_PROJECT_ROOT: ROOT, CLAUDE_PROJECT_DIR: ROOT },
  });
  return res.status === 0 ? (res.stdout || '').trim() : '';
}

// The Claude Code UserPromptSubmit payload the shell hooks read, or null when this call is
// not the first of a user turn.
function promptPayload(input) {
  let event;
  try { event = JSON.parse(input); } catch { return null; }
  if (!event || event.invocationNum !== 0) return null;
  return JSON.stringify({
    session_id: typeof event.conversationId === 'string' ? event.conversationId : '',
    cwd: ROOT,
    hook_event_name: 'UserPromptSubmit',
    prompt: typeof event.lastUserInput === 'string' ? event.lastUserInput : '',
  });
}

export function contextFor(input) {
  const payload = promptPayload(input);
  if (!payload) return '';
  const bash = findBash();
  return HOOKS.map((name) => runHook(bash, name, payload)).filter(Boolean).join('\n');
}

// Loaded only here, so a project without the guard adapter keeps the context hooks.
async function guardWarning(input) {
  const event = JSON.parse(input);
  if (!event || !(event.invocationNum > 0)) return '';
  const { warningFor } = await import('./conductor-guard.mjs');
  return warningFor(event);
}

export async function main() {
  let context = '';
  try {
    const input = readFileSync(0, 'utf8');
    context = contextFor(input) || await guardWarning(input);
  } catch { context = ''; }
  if (!context) return;
  process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
}

// Real paths on both sides: in a project opened through a link or junction the two differ as written (#613).
const isMain = () => Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isMain()) await main();
