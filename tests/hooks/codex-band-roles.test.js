import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// FEAT-089 (#505): what a Codex band agent may do through the installed adapter. The rows
// marked `it.fails` describe the contract #503 [BUG-120] delivers: the adapter maps
// `agent_type: conductor-<role>` to the role, so Guards 5, 6 and 7 act, and it asks the guard
// about readOnlyCall()'s Read, Grep or Glob instead of the shell call for a role without a
// shell. Today they pass through, so each `it.fails` passes; once #503 lands each one starts
// failing, and the fix is to turn it into a plain `it`. The plain rows hold before and after.
const TEMPLATE = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'project-template');

let dir;
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-roles-')));
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });
  mkdirSync(join(dir, '.codex', 'hooks'), { recursive: true });
  mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true });
  copyFileSync(join(TEMPLATE, '.claude', 'hooks', 'pre-tool-use.mjs'), join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'));
  for (const f of ['conductor-guard.mjs', 'conductor-read-only.mjs']) copyFileSync(join(TEMPLATE, '.codex', 'hooks', f), join(dir, '.codex', 'hooks', f));
  writeFileSync(join(dir, 'package.json'), '{}\n');
  writeFileSync(join(dir, 'node_modules', 'x', 'index.js'), '1\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function adapter(payload) {
  const env = { ...process.env, CC_FLOW_OFF: '1' };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG', 'CC_PROFILE']) delete env[k];
  const res = spawnSync(process.execPath, [join(dir, '.codex', 'hooks', 'conductor-guard.mjs')], {
    cwd: dir, input: JSON.stringify({ cwd: dir, session_id: 's-1', hook_event_name: 'PreToolUse', ...payload }), encoding: 'utf8', timeout: 60000, env,
  });
  expect(res.status).toBe(0);
  const out = res.stdout.trim();
  return out ? JSON.parse(out).hookSpecificOutput.permissionDecision : 'allow';
}
const shell = (command, agentType) => adapter({ tool_name: 'Bash', tool_input: { command }, ...(agentType ? { agent_type: agentType } : {}) });

describe('Codex band roles through the installed adapter', () => {
  it('a role without a shell may read a file in a bounded way', () => {
    expect(shell('cat package.json', 'conductor-audit')).toBe('allow');
    expect(shell("sed -n '1,1p' package.json", 'conductor-audit')).toBe('allow');
  });
  it('the main session keeps its shell', () => {
    expect(shell('node -e 1')).toBe('allow');
  });
  it('a host agent that is not a band role is not given a band role', () => {
    expect(shell('node -e 1', 'reviewer')).toBe('allow');
  });
  it.fails('needs #503: a role without a shell cannot run another command (Guard 7)', () => {
    expect(shell('node -e 1', 'conductor-audit')).toBe('deny');
  });
  it.fails('needs #503: a role without a shell cannot chain a read with a write (Guard 7)', () => {
    expect(shell('cat package.json; touch evil.js', 'conductor-audit')).toBe('deny');
  });
  it.fails('needs #503: a role without a write tool cannot patch a file (Guard 5)', () => {
    expect(adapter({ tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Add File: evil.js\n+x\n*** End Patch\n' }, agent_type: 'conductor-audit' })).toBe('deny');
  });
  it.fails('needs #503: a bounded read still meets Guard 4 once it is asked as a Read', () => {
    expect(shell('cat node_modules/x/index.js', 'conductor-audit')).toBe('deny');
  });
});
