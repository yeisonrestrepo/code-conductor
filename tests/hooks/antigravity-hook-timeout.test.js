import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand, fixtureTranscript } from '../fixtures/antigravity-payloads.js';

// Issue #613: agy allows the call when a project hook times out, exits non-zero or prints nothing,
// so the adapter must print its deny before agy gives up on it.
const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '../../project-template');
const SOURCE = readFileSync(join(TEMPLATE, '.agents', 'hooks', 'conductor-guard.mjs'), 'utf8');
const LIMIT = /^const GUARD_TIMEOUT_MS = (\d+);$/m;
// agy 1.6.4 hooks.md: "timeout: Execution timeout in seconds. Defaults to 30".
const AGY_DEFAULT_MS = 30000;
// Node start-up and transcript reading on a loaded machine happen outside the adapter's limit.
const MARGIN_MS = 10000;

const made = [];
function scaffold({ adapter = SOURCE, guard }) {
  const dir = mkdtempSync(join(tmpdir(), 'cc-agy-timeout-'));
  made.push(dir);
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.agents', 'hooks'), { recursive: true });
  writeFileSync(join(dir, '.agents', 'hooks', 'conductor-guard.mjs'), adapter);
  writeFileSync(join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'), guard);
  mkdirSync(dirname(fixtureTranscript(dir)), { recursive: true });
  writeFileSync(fixtureTranscript(dir), `${JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' })}\n`);
  return dir;
}
const ask = (script, dir) =>
  spawnSync(process.execPath, [script], { cwd: join(dir, '.agents'), input: JSON.stringify(runCommand(dir, { CommandLine: 'echo hi' })), encoding: 'utf8', timeout: 60000 });

afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

describe('Antigravity adapter: answers before agy gives up (#613)', () => {
  const limitMs = Number(LIMIT.exec(SOURCE)[1]);
  const { hooks } = JSON.parse(readFileSync(join(TEMPLATE, '.agents', 'hooks.json'), 'utf8'));

  it('gives the guard entry a timeout longer than the adapter limit, with margin', () => {
    const [handler] = hooks.PreToolUse[0].hooks;
    expect(handler.command).toBe('node hooks/conductor-guard.mjs');
    expect(handler.timeout * 1000).toBeGreaterThanOrEqual(limitMs + AGY_DEFAULT_MS);
  });
  it('stays under the default agy applies when hooks.json carries no timeout, with margin', () => {
    expect(limitMs).toBeLessThanOrEqual(AGY_DEFAULT_MS - MARGIN_MS);
  });
  it('gives the context entry the same margin: its hooks may take 25 s, or a guard run', () => {
    expect(hooks.PreInvocation[0].timeout * 1000).toBeGreaterThanOrEqual(limitMs + AGY_DEFAULT_MS);
  });
  it('denies when the guard is slower than the limit', () => {
    const adapter = SOURCE.replace(LIMIT, 'const GUARD_TIMEOUT_MS = 1000;');
    const dir = scaffold({ adapter, guard: 'setTimeout(() => {}, 45000);\n' });
    const res = ask('hooks/conductor-guard.mjs', dir);
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ decision: 'deny', reason: expect.stringMatching(/could not run .*ETIMEDOUT/) });
  });
  // On Windows the hook's working directory keeps the junction in its path, while import.meta.url does not.
  it('still judges the call when the project is reached through a link', () => {
    const dir = scaffold({ guard: "process.stdout.write('not json');\n" });
    const link = `${dir}-link`;
    made.unshift(link);
    symlinkSync(dir, link, 'junction');
    const res = ask(join(link, '.agents', 'hooks', 'conductor-guard.mjs'), dir);
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout || '{}').decision).toBe('deny');
  });
});
