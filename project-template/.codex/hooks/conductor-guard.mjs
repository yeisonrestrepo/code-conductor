#!/usr/bin/env node
// code-conductor guard adapter for the Codex CLI, BUG-094.
// The .codex/hooks.json bootstrap finds the project root from wherever Codex started
// and calls main() here. The root comes from THIS file's location, so the guard that
// runs is always the one next to the hooks.json that was found, never a path resolved
// against the working directory (which failed open when Codex started in a subdirectory).
// The project's unchanged .claude/hooks/pre-tool-use.mjs gets the payload as received and
// its verdict passes through byte for byte. Fail closed: whenever the guard cannot give
// a trustworthy verdict, answer Claude's deny shape. Exits 0 on every path.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD_TIMEOUT_MS = 60000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs');
// FEAT-090: the shell scan sits beside this file. A missing or broken copy fails closed,
// for shell calls only (see withShellScan).
const SHELL_SCAN = join(dirname(fileURLToPath(import.meta.url)), 'shell-scan.mjs');
const shellScan = await import(pathToFileURL(SHELL_SCAN).href).catch((e) => ({ loadError: e }));

const denyJson = (reason) => JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
});

function runGuard(input) {
  return spawnSync(process.execPath, [GUARD], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
  });
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Returns what to print: '' for allow, the guard's own text, or a deny.
function outputFor(input) {
  try { JSON.parse(input); } catch (e) { return denyJson(`code-conductor guard could not read the Codex call: ${e.message}`); }
  const res = runGuard(input);
  const failed = `code-conductor guard could not run (${GUARD})`;
  if (res.error) return denyJson(`${failed}: ${res.error.message}`);
  if (res.signal) return denyJson(`${failed}: killed by ${res.signal}`);
  if (res.status !== 0) return denyJson(`${failed}: exit ${res.status}. ${(res.stderr || '').trim()}`.trim());
  if ((res.stdout || '').trim() === '') return '';
  let parsed;
  try { parsed = JSON.parse(res.stdout); } catch { parsed = undefined; }
  return isPlainObject(parsed) ? res.stdout : denyJson(`${failed}: output was not a JSON object`);
}

// ── FEAT-090 (#504): shell reads and PowerShell on Codex ──────────────────────
// Codex reads files only through the shell. Once the guard has allowed a shell call, the
// shell scan denies a PowerShell mass read itself, and each plain read of a named file is
// put to the same guard as a Read (Guards 1 and 4). A Read verdict is always a deny here,
// an ask included, because a Codex hook cannot ask.
const decides = (output) => {
  try { return Boolean(JSON.parse(output)?.hookSpecificOutput?.permissionDecision); } catch { return true; }
};

const reasonOf = (output) => {
  try { return String(JSON.parse(output).hookSpecificOutput.permissionDecisionReason || ''); } catch { return ''; }
};

// The path as the guard, running at ROOT, should see it: relative inside the project.
function guardPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path;
}

function readVerdict(payload, read) {
  const tool_input = { file_path: guardPath(read.path) };
  if (read.offset !== undefined) tool_input.offset = read.offset;
  if (read.limit !== undefined) tool_input.limit = read.limit;
  const output = outputFor(JSON.stringify({ ...payload, tool_name: 'Read', tool_input }));
  if (!output || !decides(output)) return '';
  return denyJson(shellScan.shellReadDenial(reasonOf(output), read));
}

function withShellScan(input, output) {
  if (output && decides(output)) return output;
  let payload;
  try { payload = JSON.parse(input); } catch { return output; }
  if (!isPlainObject(payload) || payload.tool_name !== 'Bash') return output;
  const command = isPlainObject(payload.tool_input) ? payload.tool_input.command : undefined;
  if (typeof command !== 'string' || command === '') return output;
  if (shellScan.loadError) return denyJson(`code-conductor shell scan could not load (${SHELL_SCAN}): ${shellScan.loadError.message}`);
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? resolve(ROOT, payload.cwd) : ROOT;
  const scan = shellScan.analyzeShell(command, { cwd, resolvePath: resolve, isAbsolute });
  if (scan.denial) return denyJson(scan.denial);
  for (const read of scan.reads) {
    const denial = readVerdict(payload, read);
    if (denial) return denial;
  }
  return output;
}

export function main() {
  let output;
  try {
    const input = readFileSync(0, 'utf8');
    output = withShellScan(input, outputFor(input));
  } catch (e) {
    output = denyJson(`code-conductor guard could not read the Codex call: ${e.message}`);
  }
  if (output) process.stdout.write(output);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
