#!/usr/bin/env node
// code-conductor context adapter for the Codex CLI, FEAT-048 slice 5.
// Codex reads a UserPromptSubmit reply that starts with `[` as JSON and drops it, which is
// how verbosity-remind.sh's line begins, so this runs the project's unchanged context hooks
// and answers in the JSON shape measured to land as developer context. The root comes from
// THIS file's location (the BUG-094 bootstrap finds it). Fail open: these hooks are advisory,
// so a missing hook, bash or timeout adds nothing and never blocks the prompt.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HOOK_TIMEOUT_MS = 10000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOKS = ['verbosity-remind.sh', 'context-guard.sh'];
// FEAT-087: Codex fires PostCompact after a compaction; the unchanged Claude Code hook resets the
// turn counter. Codex's handling of PostCompact output is not measured, so nothing is printed.
const COMPACT_HOOK = 'post-compact.sh';

// On Windows the `bash` on PATH may be the WSL launcher, which cannot run a native path
// (BUG-062). Git for Windows keeps bash.exe three levels above its exec path
// (<root>/mingw64/libexec/git-core), as tests/helpers/bash-probe.js assumes. Any other
// layout falls back to `bash`, and a bash that cannot run the hooks only costs the context.
function gitExecPath() {
  const git = spawnSync('git', ['--exec-path'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  return git.status === 0 ? git.stdout.trim() : '';
}

// The parameters exist so a test can drive the win32 branch from any platform.
export function findBash({ platform = process.platform, execPath = gitExecPath, exists = existsSync } = {}) {
  if (platform !== 'win32') return 'bash';
  const gitRoot = execPath();
  const gitBash = gitRoot ? resolve(gitRoot, '../../../bin/bash.exe') : null;
  return gitBash && exists(gitBash) ? gitBash : 'bash';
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

export function contextFor(input) {
  try { JSON.parse(input); } catch { return ''; }
  const bash = findBash();
  return HOOKS.map((name) => runHook(bash, name, input)).filter(Boolean).join('\n');
}

function eventOf(input) {
  try { return JSON.parse(input)?.hook_event_name; } catch { return undefined; }
}

export function main() {
  let input = '';
  try { input = readFileSync(0, 'utf8'); } catch { return; }
  if (eventOf(input) === 'PostCompact') {
    try { runHook(findBash(), COMPACT_HOOK, input); } catch { /* advisory: fail open */ }
    return;
  }
  let context = '';
  try { context = contextFor(input); } catch { context = ''; }
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } }));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
