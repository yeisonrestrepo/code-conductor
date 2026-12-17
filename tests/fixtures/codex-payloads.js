import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// BUG-120: the shape of the Codex PreToolUse calls the entry measured on codex-cli 0.178.0,
// trimmed to the fields the adapter reads. The adapter tests run ROWS against the shipped
// adapter, and [FEAT-091]'s live suite runs the same ROWS against real Codex.
const HOOKS = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'project-template', '.claude', 'hooks');

export const ROOT_SESSION = 'codex-root-session';

// A literal on purpose: the test must fail if the adapter's wording drifts.
export const CODEX_ASK_LINE = 'code-conductor on Codex: this check asks on Claude Code, and Codex cannot ask, so the call is blocked';

export const codexCall = (dir, tool_name, tool_input, extra = {}) => ({
  session_id: ROOT_SESSION,
  cwd: dir,
  hook_event_name: 'PreToolUse',
  tool_name,
  tool_input,
  ...extra,
});

export const asSubagent = (call, agentType, agentId = 'codex-sub-1') => ({ ...call, agent_type: agentType, agent_id: agentId });

export const patchText = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');

export const applyPatch = (dir, text, extra) => codexCall(dir, 'apply_patch', { command: text }, extra);

function writeUnder(dir, rel, body) {
  const file = join(dir, ...rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
}

export function writeEnvelope(dir, role, scope) {
  writeUnder(dir, ['.claude', 'memory', 'band-envelope.json'], {
    v: 3,
    sys: { ph: 'impl', c: 'abc1234', s: 'bug120', role, tk: 'RW' },
    ops: { n: [], f: [], scope, gate: 'define_approved' },
    mem: { d: [], x: [] },
  });
}

export function writeRunFile(dir, sessionId, testCommand = 'npm test') {
  writeUnder(dir, ['.claude', 'memory', 'orchestrator-run.json'], {
    v: 1,
    session_id: sessionId,
    item: 'BUG-120',
    started: '2026-12-17T00:00:00.000Z',
    gate: 'define_approved',
    test_command: testCommand,
    test_surface: ['tests/**'],
  });
}

// The profile resolver is a sibling of the guard in a real install; copy it so lean is read.
export function writeProfile(dir, profile) {
  writeUnder(dir, ['.claude', 'conductor.json'], { profile });
  copyFileSync(join(HOOKS, 'profile.mjs'), join(dir, '.claude', 'hooks', 'profile.mjs'));
}

// expect: text the denial must contain; asks: the guard answers `ask`, so the Codex line follows.
export const ROWS = [
  {
    id: 'R1',
    title: 'apply_patch Add File over an existing file',
    setup: (dir) => writeUnder(dir, ['README.md'], 'hello\n'),
    payload: (dir) => applyPatch(dir, patchText('*** Add File: README.md', '+overwritten')),
    expect: 'FILE ALREADY EXISTS',
    asks: true,
  },
  {
    id: 'R2',
    title: 'a conductor-docs subagent patches outside its scope',
    setup: (dir) => writeEnvelope(dir, 'docs', ['docs/**']),
    payload: (dir) => asSubagent(applyPatch(dir, patchText('*** Add File: src/evil.js', '+x')), 'conductor-docs'),
    expect: 'BAND_SCOPE_VIOLATION',
    asks: false,
  },
  {
    id: 'R3',
    title: 'a conductor-audit subagent dispatches during a run',
    setup: (dir) => writeRunFile(dir, ROOT_SESSION),
    payload: (dir) => asSubagent(
      codexCall(dir, 'collaborationspawn_agent', { agent_type: 'conductor-code', task_name: 'nested', message: 'go' }),
      'conductor-audit',
    ),
    expect: 'ORCH_NESTED_DISPATCH',
    asks: false,
  },
  {
    id: 'R4',
    title: 'a conductor-docs subagent runs a shell command',
    setup: () => {},
    payload: (dir) => asSubagent(codexCall(dir, 'Bash', { command: 'ls' }), 'conductor-docs'),
    expect: 'ROLE_SHELL_DENIED',
    asks: false,
  },
  {
    id: 'R5',
    title: 'cat *.log under the lean profile',
    setup: (dir) => writeProfile(dir, 'lean'),
    payload: (dir) => codexCall(dir, 'Bash', { command: 'cat *.log' }),
    expect: 'BASH SCAN BLOCKED',
    asks: true,
  },
];

// FEAT-090: creates the parent directories and writes `count` lines, `line 1` to `line <count>`.
export function writeLines(dir, rel, count) {
  const file = join(dir, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join(''));
}

const writeShellFiles = (dir) => {
  writeLines(dir, 'big.txt', 400);
  writeLines(dir, 'node_modules/x/index.js', 3);
};

// FEAT-090: the measured shell rows. `shell` is the shell the adapter is told it runs in, `command`
// the Bash call, `expect` text the denial must contain, `ids` the Guard 3 pattern ids it names.
// [FEAT-091]'s live suite runs these rows too.
export const SHELL_ROWS = [
  { id: 'S1', title: 'cat of a 400-line file', shell: 'posix', command: 'cat big.txt', setup: writeShellFiles, expect: 'LARGE FILE READ BLOCKED' },
  { id: 'S2', title: 'sed over 400 lines of it', shell: 'posix', command: "sed -n '1,400p' big.txt", setup: writeShellFiles, expect: 'LARGE FILE READ BLOCKED' },
  { id: 'S3', title: 'cat of a file under node_modules', shell: 'posix', command: 'cat node_modules/x/index.js', setup: writeShellFiles, expect: 'Guard 4: direct reads of node_modules/' },
  { id: 'W1', title: 'Get-Content with a wildcard', shell: 'powershell', command: 'Get-Content *.log', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS1'] },
  { id: 'W2', title: 'gc with a wildcard', shell: 'powershell', command: 'gc *.ts', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS1'] },
  { id: 'W3', title: 'type with a wildcard', shell: 'powershell', command: 'type *.log', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS1'] },
  { id: 'W4', title: 'a recursive listing piped into Get-Content', shell: 'powershell', command: 'Get-ChildItem -Recurse | Get-Content', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS2'] },
  { id: 'W5', title: 'Get-Content over a computed listing', shell: 'powershell', command: 'Get-Content (Get-ChildItem -Recurse -Filter *.js)', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS3'] },
  { id: 'W6', title: 'PowerShell inside PowerShell', shell: 'powershell', command: 'powershell -Command "Get-Content *.log"', setup: writeShellFiles, expect: 'BASH SCAN BLOCKED', ids: ['PS4'] },
];
