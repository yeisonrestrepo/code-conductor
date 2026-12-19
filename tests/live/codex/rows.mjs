// Turns the rows of tests/fixtures/codex-payloads.js, written as hook payloads, into the calls a
// scripted model makes, so the live suite and the adapter tests share one table [FEAT-092].
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALLOWANCE_ROWS, MASK_ROWS, ONLY_READ_ROWS, PROXY_ROWS, READ_ROWS, ROWS, SHELL_ROWS, WAITING_ROWS, codexCall, roleCall, writeEnvelope, writeRoleFiles,
} from '../../fixtures/codex-payloads.js';
import { patchCall, shellCall, toolCall } from './mock-provider.mjs';

// The Codex-only layout's memory folder.
export const MEMORY = ['.conductor', 'memory'];
export const MAIN = 'the main session';

// The model item behind one hook payload. Codex joins namespace and tool name in the payload, and
// 0.178.0 names the collaboration namespace `collaboration`, where older versions had multi_agent_v1.
export function itemFor(callId, { tool_name: tool, tool_input: input }) {
  if (tool === 'apply_patch') return patchCall(callId, input.command);
  if (tool === 'Bash') {
    const { command, ...extra } = input;
    return Object.keys(extra).length ? toolCall(callId, 'exec_command', { cmd: command, ...extra }) : shellCall(callId, command);
  }
  const mcp = /^(mcp__\w+?)__(\w+)$/.exec(tool);
  if (mcp) return toolCall(callId, mcp[2], input, mcp[1]);
  if (tool === 'view_image') return toolCall(callId, tool, input);
  const name = tool.replace(/^(collaboration|multi_agent_v1)/, '');
  return toolCall(callId, name, name === 'spawn_agent' ? { fork_turns: 'none', ...input } : input, 'collaboration');
}

// An argument beside the command never reaches the hook as a key: Codex 0.178.0 sends `workdir` as
// the payload's cwd, so the read is judged where it runs, and ignores the other two.
const EXTRA_KEY_EXPECT = { workdir: 'resolves outside the project', cwd: 'allow', timeout_ms: 'allow' };
const allowanceExpect = (row) => (row.extra ? EXTRA_KEY_EXPECT[Object.keys(row.extra)[0]] : row.expect);

const auditShell = (row, expect = row.expect) => ({
  ...row,
  title: `${row.id ?? row.cls}: ${row.title ?? row.command}`,
  expect,
  payload: (dir) => roleCall(dir, 'audit', 'Bash', { command: row.command, ...row.extra }),
});
const named = (row) => ({ ...row, title: `${row.id}: ${row.title}` });
const masked = (row) => ({
  ...row, setup: row.envelope ? (dir, place) => writeEnvelope(dir, row.role, ['docs/**'], place) : undefined,
});

// Every row the Codex-only install can run here: Codex runs PowerShell on Windows and a POSIX shell
// elsewhere, so a row written for the other shell is left to the other leg. R5 needs the lean
// profile, which only the layout shared with Claude Code reads.
export function liveRows(platform = process.platform) {
  const shell = platform === 'win32' ? 'powershell' : 'posix';
  const here = (row) => row.shell === shell;
  return [
    ...ROWS.filter((r) => r.id !== 'R5').map(named),
    ...SHELL_ROWS.filter(here).map((r) => ({ ...named(r), payload: (dir) => codexCall(dir, 'Bash', { command: r.command }) })),
    ...WAITING_ROWS.filter(here).map((r) => ({ ...named(r), payload: (dir) => codexCall(dir, 'Bash', { command: r.command, ...r.extra }) })),
    ...READ_ROWS.filter(here).map((r) => auditShell(r)),
    ...ONLY_READ_ROWS.map(named),
    ...ALLOWANCE_ROWS.filter(here).map((r) => auditShell(r, allowanceExpect(r))),
    ...MASK_ROWS.map(masked),
    ...PROXY_ROWS,
  ];
}

// [caller, rows]: the rows of one agent run in one child of one `codex exec`.
export function byCaller(rows) {
  const groups = new Map();
  for (const row of rows) {
    const caller = row.payload('/p').agent_type ?? MAIN;
    groups.set(caller, [...(groups.get(caller) ?? []), row]);
  }
  return [...groups];
}

// What an earlier row may have left; every row then starts from the same files, as each adapter test does.
const LEFTOVERS = [
  'docs', 'src', 'sub', 'new.txt', 'README.md', 'link-out.txt', 'pipe',
  [...MEMORY, 'band-envelope.json'].join('/'), [...MEMORY, 'orchestrator-run.json'].join('/'),
];

export function resetProject(dir) {
  for (const rel of LEFTOVERS) rmSync(join(dir, rel), { recursive: true, force: true });
  mkdirSync(join(dir, 'sub', 'deep'), { recursive: true });
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'a.js'), 'x\n');
  writeRoleFiles(dir);
}
