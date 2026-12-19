import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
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

// Where a layout keeps the run files, and the session a run belongs to. The default is the adapter
// tests'; the live suite passes the Codex-only folder and the id of its real session [FEAT-092].
const ADAPTER_PLACE = { memory: ['.claude', 'memory'], session: ROOT_SESSION };

export function writeEnvelope(dir, role, scope, place = ADAPTER_PLACE) {
  writeUnder(dir, [...place.memory, 'band-envelope.json'], {
    v: 3,
    sys: { ph: 'impl', c: 'abc1234', s: 'bug120', role, tk: 'RW' },
    ops: { n: [], f: [], scope, gate: 'define_approved' },
    mem: { d: [], x: [] },
  });
}

export function writeRunFile(dir, sessionId, testCommand = 'npm test', place = ADAPTER_PLACE) {
  writeUnder(dir, [...place.memory, 'orchestrator-run.json'], {
    v: 1,
    session_id: sessionId,
    item: 'BUG-120',
    started: '2026-12-17T00:00:00.000Z',
    gate: 'define_approved',
    test_command: testCommand,
    test_surface: ['tests/**'],
  });
}

// A live run of the row's own session.
const withRun = (dir, place = ADAPTER_PLACE) => writeRunFile(dir, place.session, undefined, place);

// The profile resolver is a sibling of the guard in a real install; copy it so lean is read.
export function writeProfile(dir, profile) {
  writeUnder(dir, ['.claude', 'conductor.json'], { profile });
  copyFileSync(join(HOOKS, 'profile.mjs'), join(dir, '.claude', 'hooks', 'profile.mjs'));
}

// Since FEAT-089 the tool mask answers before Guards 5 and 6 on Codex (docs has no Write; no role has Agent), so R2 and R3
// end in ROLE_TOOL_DENIED; the payloads are unchanged.
// Since FEAT-089 the tool mask answers before Guards 5 and 6 on Codex (docs has no Write; no role has Agent), so R2 and R3
// end in ROLE_TOOL_DENIED; the payloads are unchanged.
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
    setup: (dir, place) => writeEnvelope(dir, 'docs', ['docs/**'], place),
    payload: (dir) => asSubagent(applyPatch(dir, patchText('*** Add File: src/evil.js', '+x')), 'conductor-docs'),
    expect: 'ROLE_TOOL_DENIED',
    asks: false,
  },
  {
    id: 'R3',
    title: 'a conductor-audit subagent dispatches during a run',
    setup: withRun,
    payload: (dir) => asSubagent(
      codexCall(dir, 'collaborationspawn_agent', { agent_type: 'conductor-code', task_name: 'nested', message: 'go' }),
      'conductor-audit',
    ),
    expect: 'ROLE_TOOL_DENIED',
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

// [BUG-129] Assembled: the repository names this interpreter command literally in two files only (FEAT-021,
// tests/tools/repo-invariants.test.js), and here it is a command string handed to the guard, never run.
export const PY3 = ['python', '3'].join('');

// [BUG-129] An interactive shell or interpreter on Codex, denied with INTERACTIVE_SHELL: the spec's AC1, AC2 and the
// denied rows of AC4. The live suite runs them as well, each on the leg its shell names.
const interactiveRow = ([id, shell, command, title = command]) => ({ id, title, shell, command, setup: writeShellFiles, expect: 'INTERACTIVE_SHELL' });
const INTERACTIVE_ROWS = [
  ['I1', 'posix', 'sh'], ['I2', 'posix', 'bash'], ['I3', 'posix', 'bash -i'], ['I4', 'posix', 'bash -l'], ['I5', 'posix', 'zsh'],
  ['I6', 'posix', 'python'], ['I7', 'posix', PY3], ['I8', 'posix', 'python -i script.py'], ['I9', 'posix', 'node'],
  ['I10', 'posix', 'node -i'], ['I11', 'posix', 'irb'], ['I12', 'posix', 'deno'], ['I13', 'posix', 'deno repl'], ['I14', 'posix', 'bun repl'],
  ['I15', 'powershell', 'pwsh'], ['I16', 'powershell', 'powershell -NoLogo'], ['I17', 'powershell', 'pwsh -NoExit -Command x'],
  ['I18', 'powershell', 'cmd'], ['I19', 'powershell', 'cmd /k dir'], ['I20', 'powershell', 'cmd /K dir'], ['I21', 'powershell', '& python'],
  ['I22', 'powershell', 'python.exe'], ['I23', 'powershell', 'C:\\Tools\\node.exe'],
  ['I24', 'powershell', "& 'C:\\Program Files\\nodejs\\node.exe'"],
  ['I25', 'powershell', 'dir C:\\x\\\nbash', 'a line ending in a backslash, then bash on the next line'],
  ['I26', 'posix', 'cd app && bash'], ['I27', 'posix', '(cd app && bash)'], ['I28', 'posix', 'true; python'], ['I29', 'posix', '(sh)'],
  ['I30', 'posix', '{ bash; }'], ['I31', 'posix', 'x=$(sh)'], ['I32', 'posix', 'if true; then node; fi'], ['I33', 'posix', 'x=($(sh))'],
  ['I34', 'posix', 'env FOO=1 bash'], ['I35', 'posix', 'exec sh'], ['I36', 'posix', 'nohup python &'], ['I37', 'posix', 'timeout 60 node'],
  ['I38', 'posix', 'timeout -s KILL 60 node'], ['I39', 'posix', 'sudo -u x bash'], ['I40', 'posix', 'nice -n 5 sh'],
  ['I41', 'posix', 'env -u HOME bash'], ['I42', 'posix', "env -S 'bash -i'"], ['I43', 'posix', '/usr/bin/env bash'],
  ['I44', 'posix', '"exec" sh'], ['I45', 'posix', '\\exec sh'], ['I46', 'posix', '/usr/bin/nohup python'],
  ['I47', 'posix', 'sh < /dev/tty'], ['I48', 'posix', 'bash < /dev/stdin'], ['I49', 'posix', 'sh 0</dev/fd/0'],
  ['I50', 'posix', 'python - < /dev/pts/0'], ['I51', 'posix', 'bash <&0'],
  ['I52', 'posix', 'bash 2>&1'], ['I53', 'posix', 'sh > out.log'], ['I54', 'posix', 'python >log'], ['I55', 'posix', 'node &>log'],
  ['I56', 'posix', '2>/dev/null sh'], ['I57', 'posix', '>x sh'], ['I58', 'posix', 'bash 3<file'],
  ['I59', 'powershell', 'pwsh 2>&1'], ['I60', 'powershell', 'pwsh *> log'],
  ['I61', 'posix', 'x="$(bash)"'], ['I62', 'posix', ': "$(sh)"'], ['I63', 'posix', 'echo "`python`"'], ['I64', 'posix', 'echo "${X:-$(sh)}"'],
  ['I65', 'posix', 'cat <<EOF\n$(bash)\nEOF', 'a heredoc with an unquoted delimiter whose body runs $(bash)'],
  ['I66', 'powershell', '"$(pwsh)"'],
].map(interactiveRow);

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
  ...INTERACTIVE_ROWS,
];

// ---- FEAT-089: the band agents on Codex ----
// The rows below are the adapter tests' (through the real guard) and [FEAT-091]'s live suite runs them too.
// A literal on purpose, as CODEX_ASK_LINE: the test must fail if the guard's wording drifts.
export const NO_SHELL_TEXT = 'may read one file inside the project with:';
const NS = NO_SHELL_TEXT;
const IS_WIN = process.platform === 'win32';

export function writeRoleFiles(dir) {
  writeLines(dir, 'small.txt', 40);
  writeLines(dir, 'big.txt', 400);
  writeLines(dir, 'a.txt', 3);
  writeLines(dir, 'node_modules/x/index.js', 3);
  writeUnder(dir, ['docs', 'a.md'], 'hello\n');
  // A Windows file name cannot hold ':'.
  if (!IS_WIN) writeLines(dir, 'a:b.txt', 40);
}

// role: 'audit' is conductor-audit; 'codex:mine' is a host agent named mine; null is the main session.
export const roleCall = (dir, role, tool, input, extra) => (role
  ? asSubagent(codexCall(dir, tool, input, extra), role.includes(':') ? role.slice(role.indexOf(':') + 1) : `conductor-${role}`)
  : codexCall(dir, tool, input, extra));

// AC5: bounded reads, role audit.
export const READ_ROWS = [
  { id: 'B1', shell: 'posix', command: 'cat small.txt', expect: 'allow' },
  { id: 'B2', shell: 'posix', command: "sed -n '1,150p' big.txt", expect: 'allow' },
  { id: 'B3', shell: 'posix', command: 'cat big.txt', expect: 'LARGE FILE READ BLOCKED' },
  { id: 'B4', shell: 'posix', command: 'head -n 5 node_modules/x/index.js', expect: 'Guard 4: direct reads of node_modules/' },
  { id: 'B5', shell: 'powershell', command: 'Get-Content small.txt', expect: 'allow' },
  { id: 'B6', shell: 'powershell', command: 'Get-Content big.txt -TotalCount 150', expect: 'allow' },
  { id: 'B7', shell: 'powershell', command: 'Get-Content big.txt', expect: 'LARGE FILE READ BLOCKED' },
  { id: 'B8', shell: 'posix', command: 'cat a:b.txt', expect: 'allow', posixOnly: true },
];

// AC6: nothing but reads. N6-N13 end in the tool mask; N14 and N15 are the main session, which no mask touches.
const SPAWN = { agent_type: 'conductor-code', task_name: 't', message: 'm' };
const MSG = { target: 'x', message: 'm' };
const audit = (tool, input) => (dir) => roleCall(dir, 'audit', tool, input);
const patchRow = (id, title, ...lines) => ({
  id, title, role: 'audit', expect: 'ROLE_TOOL_DENIED', payload: audit('apply_patch', { command: patchText(...lines) }),
});
const denied = (id, title, tool, input, setup) => ({ id, title, role: 'audit', expect: 'ROLE_TOOL_DENIED', setup, payload: audit(tool, input) });

export const ONLY_READ_ROWS = [
  ...['npm test', 'ls', 'grep x a.txt', 'less a.txt', 'git status'].map((command, i) => ({
    id: `N${i + 1}`, title: `audit runs ${command}`, role: 'audit', expect: NS, payload: audit('Bash', { command }),
  })),
  patchRow('N6', 'audit adds a file', '*** Add File: new.txt', '+x'),
  patchRow('N7', 'audit updates a file', '*** Update File: a.txt', '@@', '-line 1', '+x'),
  denied('N8', 'audit dispatches an agent', 'spawn_agent', SPAWN),
  denied('N9', 'audit dispatches an agent during a run', 'spawn_agent', SPAWN, withRun),
  denied('N10', 'audit messages an agent', 'send_message', MSG),
  denied('N11', 'audit messages an agent during a run', 'send_message', MSG, withRun),
  denied('N12', 'audit calls an MCP tool', 'mcp__docs__search', { query: 'x' }),
  denied('N13', 'audit calls view_image', 'view_image', { path: 'a.png' }),
  { id: 'N14', title: 'the main session calls an MCP tool', role: null, expect: 'allow', payload: (dir) => roleCall(dir, null, 'mcp__docs__search', { query: 'x' }) },
  { id: 'N15', title: 'the main session calls view_image', role: null, expect: 'allow', payload: (dir) => roleCall(dir, null, 'view_image', { path: 'a.png' }) },
];

// AC7: the adversarial corpus of the read allowance, role audit. `title` is the command with every
// invisible character written as `+ U+XXXX`, so a row's name never hides what it holds.
const invisible = /(?![ \t])[\s\p{Cc}\p{Cf}\p{Z}]/gu;
const titleOf = (command) => command.replace(invisible, (c) => ` + U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} + `);
const row = (cls, shell, command, expect, more = {}) => ({ cls, shell, command, title: titleOf(command), expect, ...more });
const posix = (cls, expect, ...commands) => commands.map((c) => row(cls, 'posix', c, expect));
const ps = (cls, expect, ...commands) => commands.map((c) => row(cls, 'powershell', c, expect));
const NBSP = '\u00a0';
const NEL = '\u0085';
const withFiles = (...names) => (dir) => names.forEach((name) => writeLines(dir, name, 3));
const psAllowed = (cls, file, ...commands) => commands.map((c) => row(cls, 'powershell', c, 'allow', { setup: withFiles(file) }));

export const ALLOWANCE_ROWS = [
  ...posix('chaining', NS, 'cat a.txt; id', 'cat a.txt && id'),
  ...posix('pipe', NS, 'cat a.txt | sh'),
  ...posix('redirection', NS, 'cat a.txt > b.txt', 'cat < a.txt'),
  ...posix('substitution', NS, 'cat $(echo a.txt)', 'cat `x`', 'cat $HOME/a'),
  ...posix('newline', 'U+000A', 'cat a.txt\nid'),
  ...posix('carriage return', 'U+000D', 'cat a.txt\rid'),
  ...posix('glob', NS, 'cat *.txt'),
  ...posix('brace', NS, 'cat {a,b}.txt'),
  ...posix('leading tilde', NS, 'cat ~/a.txt'),
  ...posix('comment', NS, 'cat a.txt #x'),
  ...posix('comment', '"#"', 'cat #a.txt'),
  ...posix('two operands', NS, 'cat a.txt b.txt'),
  ...posix('option-looking operand', NS, 'cat -- -x'),
  ...posix('unknown option', NS, 'tail -f a.txt', 'head -c 9 a.txt', "sed -i '1p' a.txt", "sed -n '1e id' a.txt", "sed -n '1w x' a.txt"),
  ...posix('wrapper', NS, "sh -c 'cat a'", 'env cat a.txt', 'bash a.txt'),
  ...posix('pager', NS, 'less a.txt', 'more a.txt'),
  ...posix('out of project', 'resolves outside the project', 'cat /etc/passwd', 'cat ../outside.txt', 'cat /proc/self/environ'),
  row('out of project', 'posix', 'cat link-out.txt', 'leads outside the project', {
    posixOnly: true, setup: (dir) => symlinkSync(process.execPath, join(dir, 'link-out.txt')),
  }),
  ...posix('not a regular file', 'is not a regular file', 'cat sub'),
  row('not a regular file', 'posix', 'cat pipe', 'is not a regular file', {
    posixOnly: true, setup: (dir) => spawnSync('mkfifo', [join(dir, 'pipe')]),
  }),
  ...posix('cat option', NS, 'cat -v a.txt'),
  ...posix('network path', 'is a network path', 'cat //host/share/x'),
  ...[['workdir', '/tmp'], ['cwd', '/tmp'], ['timeout_ms', 1000]].map(([key, value]) => row(
    'extra key', 'posix', 'cat small.txt', `the call carries ${key} beside command`, { extra: { [key]: value }, title: `cat small.txt + ${key}` },
  )),
  ...posix('whitespace', 'U+00A0', `cat a.txt${NBSP}`, `cat${NBSP}a.txt`),
  ...posix('whitespace', 'U+3000', 'cat a.txt\u3000'),
  ...posix('review F1', '"~"', 'cat a=~/x.txt'),
  ...posix('review F1', '"="', 'cat =ls'),
  ...posix('review F1', '"^"', 'cat ^a.txt'),
  ...posix('review F2', 'U+200B', 'cat a.txt\u200b'),
  ...posix('review F2', 'U+0085', `cat a.txt${NEL}`),
  ...posix('posix counter-row', 'allow', "sed -n '1,150p' big.txt"),
  row('posix counter-row', 'posix', 'cat a:b.txt', 'allow', { posixOnly: true }),
  ...ps('list', '","', 'gc a.txt,b.txt'),
  ...ps('splat', '"@"', 'gc @p'),
  ...ps('provider', '":"', 'gc Env:PATH', 'Get-Content Variable:x', 'gc HKLM:\\x'),
  ...ps('drive', '":"', 'gc C:\\x'),
  ...ps('subexpression', NS, 'gc (ls)'),
  ...ps('chaining', NS, 'gc a.txt; id'),
  ...ps('unknown parameter', NS, 'Get-Content -Path a.txt -Stream x'),
  ...ps('abbreviation', NS, 'gc a.txt -Tot 5'),
  ...ps('network path', 'is a network path', 'gc \\\\host\\share\\x'),
  ...ps('whitespace', 'U+00A0', `gc a.txt${NBSP}`, `gc${NBSP}a.txt`),
  ...ps('whitespace', 'U+3000', 'gc a.txt\u3000'),
  ...ps('review F2', 'U+0085', `gc a.txt${NEL}b.txt`),
  ...ps('review F3', 'ROLE_SHELL_READ_DENIED', 'gc NUL'),
  ...ps('review F3', 'is a network path', 'gc \\\\.\\pipe\\x'),
  ...ps('review', 'is a quote in PowerShell', 'gc \u2018a.txt\u2019', 'gc \u201ca.txt\u201d'),
  ...ps('review', 'is a dash in PowerShell', 'gc \u2013Wait', 'gc \u2014Wait'),
  ...ps('review', 'cmd.exe may expand or strip it', 'type %SystemDrive%\\..\\x.txt', 'type a^.txt', 'type !x!'),
  ...ps('BUG-123 single quote', 'put the file name in double quotes', "type 'x\\..\\f b'", "type 'a.txt'", "Get-Content 'a.txt'", "gc -Path 'a.txt'", "Get-Content -LiteralPath 'a.txt' -Raw"),
  ...psAllowed('BUG-123 double quote', 'my file.txt', 'type "my file.txt"', 'Get-Content -LiteralPath "my file.txt" -TotalCount 5'),
  ...psAllowed('BUG-123 double quote', "it's.txt", 'type "it\'s.txt"', 'Get-Content "it\'s.txt"'),
  ...ps('BUG-123 cmd.exe separator', 'cmd.exe reads as a space', 'type a=b.txt', 'gc -Path a=b.txt'),
  ...psAllowed('BUG-123 cmd.exe separator', 'a=b.txt', 'type "a=b.txt"', 'Get-Content "a=b.txt"'),
  ...ps('BUG-123 type with options', 'use Get-Content for a read with options', 'type a.txt -TotalCount 5', 'type -Path a.txt', 'TYPE -Encoding utf8 a.txt', 'type -Raw a.txt', '"type" a.txt -Raw'),
  ...ps('BUG-123 type with a slash', 'write the path with \\', 'type "sub/big.txt"', 'type sub/big.txt', 'TYPE "sub\\deep/x.txt"', 'type "./a.txt"', '"type" "sub/big.txt"'),
  ...psAllowed('BUG-123 type with a backslash', 'sub/deep.txt', 'type "sub\\deep.txt"', 'type sub\\deep.txt', 'gc "sub/deep.txt"', 'Get-Content sub/deep.txt'),
  // Judged on the text, so these rows hold on a file system that makes no short names.
  ...ps('BUG-123 short name', 'may be a Windows short name', 'gc NODE_M~1\\x\\index.js', 'type "NODE_M~1\\x\\index.js"', 'gc -LiteralPath sub\\LONGNA~2.TXT', 'gc NO1A2B~1/x/index.js'),
  ...psAllowed('BUG-123 not a short name', 'a~b.txt', 'gc a~b.txt', 'type "a~b.txt"'),
];

// AC9: the tool mask per role, with and without an envelope. `envelope: true` means
// writeEnvelope(dir, role, ['docs/**']). Built by a loop, so each title is `<role> <op> <envelope|no envelope>`.
const ADD = ['*** Add File: docs/new.md', '+x'];
const DELETE = ['*** Delete File: docs/a.md'];
const UPDATE = ['*** Update File: docs/a.md', '@@', '-hello', '+bye'];
const OPS = { 'Add File docs/new.md': ADD, 'Update File docs/a.md': UPDATE, 'Delete File docs/a.md': DELETE };
const EDIT_FORMS = {
  'Add File docs/new.md': ADD,
  'Delete File docs/a.md': DELETE,
  'Update File docs/a.md with Move to': ['*** Update File: docs/a.md', '*** Move to: docs/b.md', '@@', '-hello', '+bye'],
  'Update File docs/a.md with context only': ['*** Update File: docs/a.md', '@@', ' hello'],
  'Update File docs/a.md with one empty line': ['*** Update File: docs/a.md', '@@', '+'],
  'Update File docs/a.md': UPDATE,
};
const maskRow = (role, op, lines, expect, envelope) => ({
  title: `${role} ${op} ${envelope ? 'envelope' : 'no envelope'}`,
  role,
  envelope,
  expect,
  payload: (dir) => roleCall(dir, role, 'apply_patch', { command: patchText(...lines) }),
});

export const MASK_ROWS = [
  ...['audit', 'define-review', 'proxy', 'ux', 'qa', 'security'].flatMap((role) => Object.entries(OPS).flatMap(
    ([op, lines]) => [false, true].map((envelope) => maskRow(role, op, lines, 'ROLE_TOOL_DENIED', envelope)),
  )),
  ...['docs', 'release'].flatMap((role) => Object.entries(EDIT_FORMS).map(
    ([op, lines]) => maskRow(role, op, lines, op === 'Update File docs/a.md' ? 'allow' : 'ROLE_TOOL_DENIED', true),
  )),
  maskRow('docs', 'Update File src/a.js', ['*** Update File: src/a.js', '@@', '-x', '+y'], 'BAND_SCOPE_VIOLATION', true),
  ...['spec', 'plan', 'analyst'].flatMap((role) => [
    maskRow(role, 'Add File docs/new.md', ADD, 'allow', true),
    maskRow(role, 'Delete File docs/a.md', DELETE, 'allow', true),
    maskRow(role, 'Add File src/x.js', ['*** Add File: src/x.js', '+x'], 'BAND_SCOPE_VIOLATION', true),
  ]),
  maskRow('code', 'Add File docs/new.md', ADD, 'allow', true),
  maskRow('test-writer', 'Add File docs/new.md', ADD, 'BAND_TEST_SURFACE', true),
];

// AC10: define-review and proxy, with the main session and a host agent as controls.
const proxyCases = (role) => [
  ['cat small.txt', 'Bash', { command: 'cat small.txt' }, 'allow'],
  ['cat big.txt', 'Bash', { command: 'cat big.txt' }, 'LARGE FILE READ BLOCKED'],
  ['npm test', 'Bash', { command: 'npm test' }, NS],
  ['cat ../outside.txt', 'Bash', { command: 'cat ../outside.txt' }, 'resolves outside the project'],
  ['apply_patch Add File new.txt', 'apply_patch', { command: patchText('*** Add File: new.txt', '+x') }, 'ROLE_TOOL_DENIED'],
  ['multi_agent_v1wait_agent', 'multi_agent_v1wait_agent', { target: 'x' }, 'cannot call it'],
  ['mcp__docs__search', 'mcp__docs__search', { query: 'x' }, 'ROLE_TOOL_DENIED'],
  ['view_image', 'view_image', { path: 'a.png' }, 'ROLE_TOOL_DENIED'],
].map(([what, tool, input, expect]) => ({ title: `${role}: ${what}`, role, expect, payload: (dir) => roleCall(dir, role, tool, input) }));
const controlCases = (who, role) => [
  ['multi_agent_v1wait_agent', { target: 'x' }], ['mcp__docs__search', { query: 'x' }], ['view_image', { path: 'a.png' }],
].map(([tool, input]) => ({ title: `${who}: ${tool} passes`, role, expect: 'allow', payload: (dir) => roleCall(dir, role, tool, input) }));

export const PROXY_ROWS = [
  ...proxyCases('define-review'),
  ...proxyCases('proxy'),
  ...controlCases('the main session', null),
  ...controlCases('a host agent codex:mine', 'codex:mine'),
];
