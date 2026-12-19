#!/usr/bin/env node
// PreToolUse front door. Contract: https://code.claude.com/docs/en/hooks (read 2026-09-25).
// Claude Code writes the payload to stdin as JSON; a decision is returned as
// hookSpecificOutput.permissionDecision and EVERY path exits 0. Nothing here exits 2:
// a deliberate denial must never be indistinguishable from a crashed script.
// Zero dependencies by design; node: builtins only.
import { closeSync, existsSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { posix, join, resolve, dirname, relative, isAbsolute, sep } from 'node:path';

// FEAT-084: the profile decides whether Guards 1 and 3 deny or ask. The import is dynamic
// because this file is also run alone, without its sibling (scripts/security-scan.mjs and the
// harness adapter suites copy it by itself): a missing resolver means strict, never a crash.
const { resolveProfile } = await import('./profile.mjs').catch(() => ({ resolveProfile: () => 'strict' }));

const LINE_LIMIT = 150;
const BINARY_SNIFF_BYTES = 8000;
const BLOCKED_COMPONENTS = new Set(['node_modules']);

// The Codex adapter, and only it, adds conductor_shell to the payload so the guards can run that
// shell's checks and name its bounded forms (FEAT-090). Any other value is treated as absent.
const CONDUCTOR_SHELLS = ['posix', 'powershell'];
const conductorShell = (payload) => (CONDUCTOR_SHELLS.includes(payload.conductor_shell) ? payload.conductor_shell : null);

let emitted = false;

function debug(msg) {
  if (process.env.CC_HOOK_DEBUG) process.stderr.write(`PRE_TOOL_USE: ${msg}\n`);
}

// `code` is the guard's own short reason token for the flow log (FEAT-044 D5), so the
// readers never parse the human-readable reason. It is non-enumerable on purpose: a
// decision's shape, and the hookSpecificOutput emit() spreads it into, stay exactly
// { permissionDecision, permissionDecisionReason }, and only the emitter reads it.
const makeDecision = (permissionDecision, reason, code) =>
  Object.defineProperty({ permissionDecision, permissionDecisionReason: reason }, 'code', { value: code });
const deny = (reason, code = null) => makeDecision('deny', reason, code);
const ask = (reason, code = null) => makeDecision('ask', reason, code);

// A budget guard (1 and 3) denies under strict and asks under lean, with the same reason.
// The boundary guards (2, 4, 5, 6, 7) never call this. The profile is read only when a
// budget guard is about to decide, so an allowed call costs no extra file read. The
// project root is found the way the boundary guards find theirs, so a session started in a
// subdirectory still reads the project's .claude/conductor.json.
const PROFILE_REL = ['.claude', 'conductor.json'];
const budgetDecision = (payload) => {
  const cwd = payloadCwd(payload);
  return resolveProfile(findRootHolding(cwd, PROFILE_REL) ?? cwd) === 'lean' ? ask : deny;
};

let warning = '';

// A warning decides nothing (FEAT-011): it rides the call's decision, or goes out alone
// once every guard has passed. systemMessage is the channel V3 measured reaching the user.
function warn(msg) {
  warning += (warning ? '\n' : '') + msg;
  return null;
}

function emit(decision) {
  if (emitted) return;
  emitted = true;
  process.stdout.write(JSON.stringify({
    ...(warning ? { systemMessage: warning } : {}),
    ...(decision ? { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } } : {}),
  }) + '\n');
}

// `wc -l` counts newline characters and the 150-line threshold was calibrated against
// it, so count the same way rather than splitting (which would report one line more).
function countLines(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

function isRegularFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

// The platform sends `file_path` for Read/Write/Edit. The bash original read `path`,
// which no tool sends, which is why Guard 2 never fired even where the wiring worked;
// both are accepted so an MCP-provided create_file/write_file keeps working.
function targetPath(input) {
  const raw = input.file_path ?? input.path;
  return typeof raw === 'string' ? raw.trim() : '';
}

function stamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Guard 4: reads of node_modules/ (BUG-017; FEAT-021 narrowed it to this one component; BUG-126 adds the real path of
// a possible 8.3 short name). Runs before Guard 1 for
// Read: a forbidden path is forbidden whatever its size, and deciding here spares a stat
// and a full file read on a path that is about to be denied anyway.
function guard4BlockedRead(input, payload) {
  const path = targetPath(input);
  if (!path) return null; // Case A: nothing to verify
  const parts = componentsOf(path);
  if (isFlowEventsPath(parts)) return deny(FLOW_EVENTS_DENIAL, 'FLOW_EVENTS_READ');
  if (!hasBlockedComponent(parts) && !resolvesIntoBlocked(path, payload)) return null;
  return deny(g4Reason(path, conductorShell(payload), payload[ROLE_READ_TOKEN]), 'NODE_MODULES');
}

const componentsOf = (path) => posix.normalize(path.replace(/\\/g, '/')).split('/').filter(p => p && p !== '.');
const hasBlockedComponent = (parts) => parts.some(p => BLOCKED_COMPONENTS.has(p.toLowerCase()));

// Windows gives every long name an 8.3 alias (NODE_M~1) that opens the same folder, and only the OS maps it back,
// so a path that could hold one is judged again on its real path (BUG-126). Any other path never touches the disk.
const SHORT_NAME = /~[0-9]/;
// \\?\C:\… and \\.\C:\… open the same file as C:\… on Windows; every other \\ or // path may reach the network.
const LOCAL_LONG_PREFIX = /^(?:\\\\|\/\/)[?.][\\/](?=[A-Za-z]:[\\/])/;
const NOT_LOCAL = /^(?:\\\\|\/\/)/;

function resolvesIntoBlocked(path, payload) {
  if (!path.split(/[\\/]/).some(c => SHORT_NAME.test(c))) return false;
  const local = process.platform === 'win32' ? path.replace(LOCAL_LONG_PREFIX, '') : path;
  if (NOT_LOCAL.test(local)) return false;
  const base = typeof payload.cwd === 'string' && isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  let real;
  try { real = realpathSync.native(resolve(base, local)); } catch { return false; }
  return hasBlockedComponent(componentsOf(real));
}

// Without the field the sentence names Glob, as before. With it, a form that works in that shell.
const G4_EXISTENCE = { posix: (q) => `ls ${q}`, powershell: (q) => `Test-Path ${q}` };

// The file name as a conductor role wrote it, set by the read allowance for the powershell shell only. A role may
// run nothing but that allowance's reads, so its denials name no other command (BUG-123). A Symbol, so no JSON
// payload can carry it.
const ROLE_READ_TOKEN = Symbol('role read token');

function g4Reason(path, shell, roleToken) {
  const base = 'Guard 4: direct reads of node_modules/ are forbidden.';
  if (!shell) return `${base} Use Glob for existence checks.`;
  if (roleToken) return `${base} A role has no command that looks inside it; read a file outside node_modules/.`;
  return `${base} Check existence with ${G4_EXISTENCE[shell](shellQuote(shell, path))}, without reading the file.`;
}

// The path inside a denial is quoted for the shell, so a path with a space is still one
// argument when the model copies the form.
const shellQuote = (shell, p) => `'${p.replace(/'/g, shell === 'powershell' ? "''" : "'\\''")}'`;

// FEAT-044 D8: the agent must not pull its own audit log into context. The status line and
// /cc-flow read it from Node, never through the Read tool, so they are unaffected.
const FLOW_EVENTS_DENIAL =
  'Guard 4: .claude/.flow-events.jsonl is the hook\'s own flow log and is not read into context. Run /cc-flow for a summary.';

function isFlowEventsPath(parts) {
  const [dir, file] = parts.slice(-2).map(p => p.toLowerCase());
  // The .tmp is rotation's snapshot of the same lines, alive for one write and rename.
  return dir === '.claude' && (file === '.flow-events.jsonl' || file === '.flow-events.jsonl.tmp');
}

// git's binary heuristic (buffer_is_binary): a NUL in the first 8,000 bytes. A binary has
// no lines, and Claude Code renders an image Read rather than reading it as text (#93).
// UTF-16 text is full of NULs but is read as text, so a UTF-16 BOM rules binary out. Its
// newline is still a single 0x0A byte, so the UTF-8 line count stays right.
function isBinary(buffer) {
  if (hasUtf16Bom(buffer)) return false;
  return buffer.subarray(0, BINARY_SNIFF_BYTES).indexOf(0) !== -1;
}

function hasUtf16Bom(buffer) {
  const [a, b] = buffer;
  return (a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff);
}

// Guard 1: a large-file Read with no limit. A path that cannot be stat'd has no size to
// exceed the threshold, so it allows.
function guard1LargeRead(input, payload) {
  const shell = conductorShell(payload);
  if (isBoundedRead(input, shell)) return null;
  const path = targetPath(input);
  if (!path || (shell && isSkillFile(path)) || !isRegularFile(path)) return null;
  let buffer;
  try { buffer = readFileSync(path); }
  catch (e) { debug(`guard 1 could not read ${path}: ${e.message}`); return null; }
  if (isBinary(buffer)) return null;
  const lines = countLines(buffer.toString('utf8'));
  if (lines <= LINE_LIMIT) return null;
  return budgetDecision(payload)(g1Reason(path, lines, shell, payload[ROLE_READ_TOKEN]), 'LARGE_FILE_READ');
}

// Claude Code's Read passes on any limit. A shell read carries its whole range as the limit,
// so with the field only a limit of LINE_LIMIT or fewer counts: sed -n '1,400p' is a whole read.
const isBoundedRead = (input, shell) => (shell
  ? typeof input.limit === 'number' && input.limit <= LINE_LIMIT
  : input.limit !== undefined);

// On Codex the model loads a skill by reading its SKILL.md whole, and shipped skills run past
// the limit. Exact names, case included, so a lower-case skill.md is not exempt (FEAT-090).
function isSkillFile(path) {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] === 'SKILL.md' && parts.slice(0, -1).includes('skills');
}

const G1_BOUNDED = {
  posix: (q) => `sed -n '1,${LINE_LIMIT}p' ${q} or head -n ${LINE_LIMIT} ${q}. grep -n <pattern> ${q} for targeted content.`,
  powershell: (q) => `Get-Content ${q} -TotalCount ${LINE_LIMIT}, or Get-Content ${q} | Select-Object -Skip <start> -First ${LINE_LIMIT}. ` +
    `Select-String -Pattern <pattern> -Path ${q} for targeted content.`,
};

// The token already passed the allowance, so in double quotes it passes again; it can hold no double quote itself.
const roleBounded = (token) => `Get-Content "${token}" -TotalCount ${LINE_LIMIT} for its start, or Get-Content "${token}" -Tail ${LINE_LIMIT} for its end.`;

function g1Reason(path, lines, shell, roleToken) {
  const head = `Guard 1: LARGE FILE READ BLOCKED. File: ${path}. Lines: ${lines} `;
  if (!shell) {
    return `${head}(>${LINE_LIMIT}, no limit specified). Follow the orchestrator lookup chain: ` +
      '1. Check .claude/memory/project.md  2. Use Grep/Glob for pattern searches  ' +
      '3. Read with explicit offset + limit.';
  }
  return `${head}(>${LINE_LIMIT}, no limit of ${LINE_LIMIT} lines or fewer). Read at most ${LINE_LIMIT} lines at a time: ` +
    (roleToken ? roleBounded(roleToken) : G1_BOUNDED[shell](shellQuote(shell, path)));
}

// Guard 2: writing over a file that already exists. "ask" rather than "deny" because the
// bash original printed a three-option prompt, and the contract's "ask" is that prompt in
// the platform's own vocabulary. Not registered for Edit: a targeted edit is the action
// this guard recommends, so gating it would contradict its own text.
function guard2DuplicateWrite(input) {
  const path = targetPath(input);
  if (!path || !isRegularFile(path)) return null;
  let lines = '?';
  try { lines = countLines(readFileSync(path, 'utf8')); } catch { /* keep '?' */ }
  let modified = 'unknown';
  try { modified = stamp(statSync(path).mtimeMs); } catch { /* keep 'unknown' */ }
  return ask(
    'FILE ALREADY EXISTS\n' +
    `   Path:          ${path}\n` +
    `   Lines:         ${lines}\n` +
    `   Last modified: ${modified}\n\n` +
    '   Choose an action:\n' +
    '   1. Edit the existing file instead of overwriting\n' +
    '   2. Confirm you want to overwrite (re-issue the command)\n' +
    '   3. Cancel',
    'FILE_EXISTS'
  );
}

// ── Guard 5 constants ─────────────────────────────────────────────────────────
// Copies of scripts/snap-contract.mjs values (ARCH-010 D7). This file is mirrored to two
// locations and the contract sits at a different relative path from each, so no import is
// correct in both; tests/hooks/guard5.test.js pins every copy to the contract instead.
const BAND_ROLES = ['spec', 'plan', 'code', 'audit', 'qa', 'security', 'docs', 'release', 'test-writer', 'analyst', 'ux'];
const BAND_TOOL_KINDS = ['R', 'RW', 'X'];
const BAND_WRITE_TOOLS = ['Write', 'Edit', 'create_file', 'write_file'];
const BAND_ENVELOPE_MAX_BYTES = 10485760;
const BAND_ENVELOPE_REL = ['.claude', 'memory', 'band-envelope.json'];

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const payloadCwd = (payload) => (typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd());

// The band root is the nearest ancestor of cwd holding the envelope; the scope globs
// anchor there too, so discovery and anchoring are one rule (owner ruling, Case F).
// Guard 6 finds its run root by the same walk.
function findRootHolding(start, rel) {
  let dir = resolve(start);
  while (!existsSync(join(dir, ...rel))) {
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return dir;
}

// Only what Guard 5 itself reads is checked. Anything less is Case C, not a guess.
function readEnvelope(path) {
  let env;
  try {
    if (statSync(path).size > BAND_ENVELOPE_MAX_BYTES) return null;
    env = JSON.parse(readFileSync(path, 'utf8'));
  } catch { return null; }
  // FEAT-034, FEAT-036, FEAT-035, FEAT-033, FEAT-032: security exists from v4, docs from v5, release from v6, test-writer from v7, analyst and ux only at v8; snap-validate already bound each role to its version.
  if (!isPlainObject(env) || ![3, 4, 5, 6, 7, 8].includes(env.v) || !isPlainObject(env.sys) || !isPlainObject(env.ops)) return null;
  if (!BAND_ROLES.includes(env.sys.role) || !BAND_TOOL_KINDS.includes(env.sys.tk)) return null;
  const scope = env.ops.scope;
  if (env.sys.tk === 'RW' && !(Array.isArray(scope) && scope.every((g) => typeof g === 'string'))) return null;
  return env;
}

// `**/` spans zero or more directories, a trailing `**` any depth, `*` one segment.
function globToRegExp(glob) {
  const body = glob.split(/(\*\*\/|\*\*|\*)/).map((part) => {
    if (part === '**/') return '(?:.*/)?';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${body}$`);
}

// Guard 5: a role agent writing outside its band envelope's declared scope (ARCH-010).
// The main session carries no agent_type and is never subject to it (Case A); with no
// envelope there is nothing to verify (Case B). Cases C-G are the spec's table.
function guard5BandScope(input, payload) {
  const role = payload.agent_type;
  if (!BAND_ROLES.includes(role)) return null;
  const cwd = payloadCwd(payload);
  const root = findRootHolding(cwd, BAND_ENVELOPE_REL);
  if (!root) return null;
  const file = join(root, ...BAND_ENVELOPE_REL);
  const env = readEnvelope(file);
  if (!env) return deny(`Guard 5: BAND_ENVELOPE_INVALID: ${file} is unreadable or not a valid v3 band envelope.`, 'BAND_ENVELOPE_INVALID');
  if (env.sys.role !== role) return deny(`Guard 5: BAND_ROLE_MISMATCH: agent ${role} is not the envelope's role ${env.sys.role}.`, 'BAND_ROLE_MISMATCH');
  if (env.sys.tk !== 'RW') return deny(`Guard 5: BAND_READ_ONLY: role ${role} holds tk ${env.sys.tk}, not RW.`, 'BAND_READ_ONLY');
  const target = targetPath(input);
  const rel = relative(root, resolve(cwd, target)).split(sep).join('/');
  const inside = target !== '' && rel !== '' && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel);
  const surfaceDenial = testSurfaceDenial(role, rel, inside, target, payload);
  if (surfaceDenial) return surfaceDenial;
  if (inside && env.ops.scope.some((g) => globToRegExp(g).test(rel))) return null;
  return deny(`Guard 5: BAND_SCOPE_VIOLATION: ${target || '<no path>'} is outside the declared scope [${env.ops.scope.join(', ')}]`, 'BAND_SCOPE_VIOLATION');
}

// ── Guard 6 constants ─────────────────────────────────────────────────────────
// Copies of scripts/orchestrate.mjs values (FEAT-011 AC4), carried for Guard 5's reason:
// no import resolves from both install locations. tests/hooks/guard6.test.js pins them.
const ORCH_RUN_REL = ['.claude', 'memory', 'orchestrator-run.json'];
const ORCH_WRITE_SURFACE = ['.claude/memory/orchestrator-run.json', '.claude/memory/band-envelope.json', '.claude/memory/session-snapshot.json', '.conductor/**'];
const ORCH_DISPATCH_TOOLS = ['Agent', 'SendMessage'];

// Only what Guard 6 itself reads is checked: an object with a session to bind to.
function readRunFile(path) {
  try {
    if (statSync(path).size > BAND_ENVELOPE_MAX_BYTES) return null;
    const run = JSON.parse(readFileSync(path, 'utf8'));
    return isPlainObject(run) && typeof run.session_id === 'string' && run.session_id !== '' ? run : null;
  } catch { return null; }
}

// The deployed copy first, then source (FEAT-011 D11).
const orchEnd = (root) => `node ${existsSync(join(root, '.claude', 'scripts', 'orchestrate.mjs')) ? '.claude/scripts' : 'scripts'}/orchestrate.mjs end`;

// BUG-102: the run root when its run file is present but unreadable, else null. Such a file may
// hide a live run, so the role checks fail closed; the main session only warns, so a crashed
// run never locks it out of orchestrate.mjs end.
function unreadableRunRoot(payload) {
  const root = findRootHolding(payloadCwd(payload), ORCH_RUN_REL);
  return root && !readRunFile(join(root, ...ORCH_RUN_REL)) ? root : null;
}

// R7: on claude 2.1.287 a subagent can dispatch and message agents (FEAT-011 V1), so a role
// could reach the envelope through a helper in two hops. During a live run only the main
// session, which carries no agent_type, dispatches. Silent outside a live run: no warning.
// An unreadable run file denies too (BUG-102).
function guard6NestedDispatch(payload) {
  if (payload.agent_type == null) return null;
  const root = findRootHolding(payloadCwd(payload), ORCH_RUN_REL);
  if (!root) return null;
  const run = readRunFile(join(root, ...ORCH_RUN_REL));
  if (!run) return deny(`Guard 6: ORCH_NESTED_DISPATCH: ${payload.tool_name} from agent ${payload.agent_type} is denied while .claude/memory/orchestrator-run.json is unreadable or not a valid run file; clear it with: ${orchEnd(root)}`, 'ORCH_NESTED_DISPATCH');
  if (payload.session_id !== run.session_id) return null;
  return deny(`Guard 6: ORCH_NESTED_DISPATCH: ${payload.tool_name} from agent ${payload.agent_type} is denied while run ${run.item} is live; only the orchestrator dispatches or messages agents during a run.`, 'ORCH_NESTED_DISPATCH');
}

// Guard 6: while a run is live in this session, nothing but a band role writes outside the
// orchestrator's write surface (FEAT-011 D3). Identity cannot mark the main session, so the
// run's session_id is the key. Another session's run is stale: warned about, never enforced,
// so a crashed run cannot lock a later session out. R7 precedes the role skip, because a
// role's dispatch is exactly what it closes.
function guard6OrchestratorRun(input, payload) {
  if (ORCH_DISPATCH_TOOLS.includes(payload.tool_name)) return guard6NestedDispatch(payload);
  if (BAND_ROLES.includes(payload.agent_type)) return null;
  const cwd = payloadCwd(payload);
  const root = findRootHolding(cwd, ORCH_RUN_REL);
  if (!root) return null;
  const file = join(root, ...ORCH_RUN_REL);
  const run = readRunFile(file);
  if (!run) return warn(`Guard 6: ORCH_RUN_INVALID: ${file} is unreadable or not a valid run file, so writes are not restricted. Clear it with: ${orchEnd(root)}`);
  if (payload.session_id !== run.session_id) {
    return warn(`Guard 6: ORCH_RUN_STALE: run ${run.item} (started ${run.started}) belongs to another session, so writes are not restricted. Clear it with: ${orchEnd(root)}`);
  }
  const target = targetPath(input);
  const rel = relative(root, resolve(cwd, target)).split(sep).join('/');
  if (target !== '' && ORCH_WRITE_SURFACE.some((g) => globToRegExp(g).test(rel))) return null;
  return deny(`Guard 6: ORCH_WRITE_DENIED: ${target || '<no path>'} is outside the orchestrator's write surface while run ${run.item} is live; repository writes during a run go through a band role (Guard 5).`, 'ORCH_WRITE_DENIED');
}

// ── Guard 7 constants ─────────────────────────────────────────────────────────
// A copy of scripts/orchestrate.mjs SHELL_METACHARACTERS (FEAT-012 D10), carried for Guard
// 5's reason: no import resolves from both install locations. tests/hooks/guard7.test.js pins it.
const ROLE_SHELL_METACHARACTERS = [';', '&', '|', '`', '$(', '<', '>', '\n', '\r'];
const ROLE_SHELL_ROLES = ['code', 'qa', 'security', 'test-writer'];

// R3: the live run of this session, or null. The run root is found by Guard 5's walk and the
// file read by Guard 6's reader.
function liveRunOf(payload) {
  const root = findRootHolding(payloadCwd(payload), ORCH_RUN_REL);
  if (!root) return null;
  const run = readRunFile(join(root, ...ORCH_RUN_REL));
  return run && payload.session_id === run.session_id ? run : null;
}

const nonEmptyString = (x) => typeof x === 'string' && x !== '';

// FEAT-033: the run's test surface splits Build by path, whatever the envelope's scope lists.
// Case-folded, so `Tests/a.test.js` on a case-insensitive file system is a test file too.
const isSurfaceList = (x) => Array.isArray(x) && x.length > 0 && x.every(nonEmptyString);
const inTestSurface = (rel, surface) => surface.some((g) => globToRegExp(g.toLowerCase()).test(rel.toLowerCase()));

function testSurfaceDenial(role, rel, inside, target, payload) {
  if (role !== 'code' && role !== 'test-writer') return null;
  const unreadable = unreadableRunRoot(payload);
  if (unreadable) return deny(`Guard 5: BAND_TEST_SURFACE: the test surface cannot be read: .claude/memory/orchestrator-run.json is unreadable or not a valid run file. Clear it with: ${orchEnd(unreadable)}`, 'BAND_TEST_SURFACE');
  const surface = liveRunOf(payload)?.test_surface;
  if (surface === undefined) {
    return role === 'code' ? null : deny('Guard 5: BAND_TEST_SURFACE: test-writer has no recorded test surface', 'BAND_TEST_SURFACE');
  }
  if (!isSurfaceList(surface)) return deny('Guard 5: BAND_TEST_SURFACE: the test_surface of .claude/memory/orchestrator-run.json is not a list of globs', 'BAND_TEST_SURFACE');
  const hit = inside && inTestSurface(rel, surface);
  if (role === 'code' && hit) return deny(`Guard 5: BAND_TEST_SURFACE: code may not write ${rel}; files in the test surface [${surface.join(', ')}] are the test-writer's`, 'BAND_TEST_SURFACE');
  if (role === 'test-writer' && !hit) return deny(`Guard 5: BAND_TEST_SURFACE: test-writer may write only in the test surface [${surface.join(', ')}], not ${inside ? rel : target || '<no path>'}`, 'BAND_TEST_SURFACE');
  return null;
}

// FEAT-034: the two commands start fixed; the test command is not among them.
// FEAT-082: a build dispatch whose install recorded a per-task command runs exactly that one,
// in place of the run's full command; qa always keeps the full recorded suite.
function allowedCommands(role, run) {
  if (role !== 'security') {
    const scoped = (role === 'code' || role === 'test-writer') && run.role === role && nonEmptyString(run.dispatch_test_command);
    if (scoped) return [run.dispatch_test_command];
    return nonEmptyString(run.test_command) ? [run.test_command] : null;
  }
  if (!isPlainObject(run.security) || !nonEmptyString(run.security.scan_command)) return null;
  return [run.security.audit_command, run.security.scan_command].filter(nonEmptyString);
}

// FEAT-061 D1: outside every run, qa's one command is the one a phase command put in its envelope.
// Any run file, even a foreign or unreadable one, withholds it, so a broken run's leftover envelope grants nothing.
function envelopeCommand(role, payload) {
  const cwd = payloadCwd(payload);
  if (role !== 'qa' || findRootHolding(cwd, ORCH_RUN_REL)) return null;
  const root = findRootHolding(cwd, BAND_ENVELOPE_REL);
  const env = root ? readEnvelope(join(root, ...BAND_ENVELOPE_REL)) : null;
  const command = env?.sys.role === 'qa' && isPlainObject(env.mem) ? env.mem.p?.test_command : undefined;
  return nonEmptyString(command) ? [command] : null;
}

const unresolvedReason = (role) => (role === 'security'
  ? 'no live run in this session records the security commands, so security has no shell.'
  : `no live run in this session records a test command, so ${role} has no shell.`);

// R1-R5, the first match decides. The match is exact: a prefix allowlist is walked around by
// chaining, which is the T-003 vector.
function roleShellDecision(role, input, payload) {
  if (!ROLE_SHELL_ROLES.includes(role)) return deny(`Guard 7: ROLE_SHELL_DENIED: ${role} has no shell.`, 'ROLE_SHELL_DENIED');
  const command = typeof input.command === 'string' ? input.command : '';
  const found = ROLE_SHELL_METACHARACTERS.find((m) => command.includes(m));
  if (found !== undefined) return deny(`Guard 7: ROLE_SHELL_CHAINING: the command contains ${JSON.stringify(found)}; a role runs one command, never a chain.`, 'ROLE_SHELL_CHAINING');
  const run = liveRunOf(payload);
  const allowed = run ? allowedCommands(role, run) : envelopeCommand(role, payload);
  if (!allowed) return deny(`Guard 7: ROLE_SHELL_UNRESOLVED: ${unresolvedReason(role)}`, 'ROLE_SHELL_UNRESOLVED');
  if (allowed.includes(command)) return null;
  const which = role === 'security' ? `allowed commands are ${allowed.join(', ')}` : `allowed command is ${allowed[0]}`;
  return deny(`Guard 7: ROLE_SHELL_NOT_ALLOWED: ${which}`, 'ROLE_SHELL_NOT_ALLOWED');
}

// FEAT-089: each conductor role's Claude Code tools: line. On Codex an agent file cannot limit its own tools,
// so the guard enforces this list there. tests/hooks/guard7.test.js pins it to project-template/.claude/agents/.
const CONDUCTOR_ROLE_TOOLS = {
  'analyst': ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
  'audit': ['Read', 'Grep', 'Glob'],
  'code': ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
  'define-review': ['Read', 'Grep', 'Glob'],
  'docs': ['Read', 'Grep', 'Glob', 'Edit'],
  'plan': ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
  'proxy': ['Read', 'Grep', 'Glob'],
  'qa': ['Read', 'Grep', 'Glob', 'Bash'],
  'release': ['Read', 'Grep', 'Glob', 'Edit'],
  'security': ['Read', 'Grep', 'Glob', 'Bash'],
  'spec': ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
  'test-writer': ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'],
  'ux': ['Read', 'Grep', 'Glob'],
};

// The one test for "a conductor role on Codex". Object.hasOwn keeps __proto__ or constructor from passing as a role.
const codexRole = (payload) => (conductorShell(payload) && typeof payload.agent_type === 'string'
  && Object.hasOwn(CONDUCTOR_ROLE_TOOLS, payload.agent_type) ? payload.agent_type : null);

// ── Read allowance grammar (FEAT-089): a copy of shellRead in .codex/hooks/conductor-guard.mjs, narrowed: no less or more, cat takes no option but -n. Self-contained, so a test can load it alone. ──
const AR_NOT_PLAIN = { posix: /[;&|<>\n\r`$(){}*?[\\]/, powershell: /[;&|<>\n\r`$(){}*?[]/ };
const AR_TOKEN = /\s*(?:'([^']*)'|"([^"]*)"|([^\s'"]+))(?=\s|$)/y;
const AR_COUNT = /^[1-9][0-9]*$/;
// PowerShell's argument mode parses a bare word shaped like a number literal as that number. Windows PowerShell 5.1
// still opens the file of the literal name; PowerShell 7 is not measured, so a role quotes it. The union of both
// versions' literal forms (BUG-122). The adapter's copy has no such rule: it restricts, so it must see the read.
const AR_PS_NUMBER = /^[+-]?(?:0x[0-9a-f]+|0b[01]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)(?:[dlnsuy]|u[lsy]|lu)?(?:[kmgtp]b)?$/i;

// `bare` says per word whether it was written unquoted; only PowerShell's file operand cares.
function arTokens(command, shell) {
  const text = command.trim();
  if (text === '' || AR_NOT_PLAIN[shell].test(text)) return null;
  const re = new RegExp(AR_TOKEN.source, 'y');
  const tokens = [];
  const bare = [];
  while (re.lastIndex < text.length) {
    const m = re.exec(text);
    if (!m) return null;
    const token = m[1] ?? m[2] ?? m[3];
    if (token === '' || token.startsWith('~')) return null;
    tokens.push(token);
    bare.push(m[3] !== undefined);
  }
  return { tokens, bare };
}

const arIsOperand = (t) => t !== undefined && !t.startsWith('-');

function arCountOption(opts) {
  if (opts.length === 2) return opts[0] === '-n' && AR_COUNT.test(opts[1]) ? Number(opts[1]) : null;
  const m = opts.length === 1 ? /^(?:-n|-|--lines=)([1-9][0-9]*)$/.exec(opts[0]) : null;
  return m ? Number(m[1]) : null;
}

function arHeadTail(rest) {
  const file = rest[rest.length - 1];
  if (!arIsOperand(file)) return null;
  const opts = rest.slice(0, -1);
  const limit = opts.length === 0 ? 10 : arCountOption(opts);
  return limit === null ? null : { token: file, limit };
}

// Only a closed range: an open end would be counted as the whole file by Guard 1.
function arSed(tokens) {
  const [, flag, script, file] = tokens;
  const m = /^([1-9][0-9]*)(?:,([1-9][0-9]*))?p$/.exec(script ?? '');
  if (tokens.length !== 4 || flag !== '-n' || !m || !arIsOperand(file)) return null;
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  return to < from ? null : { token: file, offset: from, limit: to - from + 1 };
}

// A permission, so cat takes no option but -n, and the pagers (input preprocessors, LESSOPEN) are out.
function arPosix(tokens) {
  const [name, ...rest] = tokens;
  if (name === 'sed') return arSed(tokens);
  if (name === 'head' || name === 'tail') return arHeadTail(rest);
  const file = rest[rest.length - 1];
  if (name !== 'cat' || !arIsOperand(file)) return null;
  const opts = rest.slice(0, -1);
  return opts.length === 0 || (opts.length === 1 && opts[0] === '-n') ? { token: file } : null;
}

const AR_PS_READERS = ['get-content', 'gc', 'cat', 'type'];
const AR_PS_LIMITS = ['-totalcount', '-head', '-first', '-tail', '-last'];

function arSetOnce(read, key, value) {
  if (read[key] !== undefined) return false;
  read[key] = value;
  return true;
}

// A bare file operand shaped like a number is a miss: a role must quote it (BUG-122).
const arPsFile = (read, token, bare) => !(bare && AR_PS_NUMBER.test(token)) && arSetOnce(read, 'token', token);

// Tokens consumed by one parameter or positional, or null when it is not a form we recognise.
function arPsStep(read, tokens, bare, i) {
  const token = tokens[i];
  const next = tokens[i + 1];
  if (!token.startsWith('-')) return arPsFile(read, token, bare[i]) ? 1 : null;
  const name = token.toLowerCase();
  if (name === '-raw') return 1;
  if (name === '-encoding') return next === undefined ? null : 2;
  if (name === '-path' || name === '-literalpath') return arIsOperand(next) && arPsFile(read, next, bare[i + 1]) ? 2 : null;
  if (AR_PS_LIMITS.includes(name)) return AR_COUNT.test(next ?? '') && arSetOnce(read, 'limit', Number(next)) ? 2 : null;
  return null;
}

// Parameter abbreviations are not recognised: a miss is a denial here.
function arPs(tokens, bare) {
  if (!AR_PS_READERS.includes(tokens[0].toLowerCase())) return null;
  const read = {};
  for (let i = 1; i < tokens.length;) {
    const used = arPsStep(read, tokens, bare, i);
    if (used === null) return null;
    i += used;
  }
  return read.token === undefined ? null : read;
}

function allowanceGrammar(command, shell) {
  const lexed = arTokens(command, shell);
  if (!lexed) return null;
  return shell === 'powershell' ? arPs(lexed.tokens, lexed.bare) : arPosix(lexed.tokens);
}
// ── end of the read allowance grammar ──

// FEAT-089: on Codex a shell call is the only way to read a file, so a role may make one plain read of one
// project file. Everything the grammar does not recognise as a read keeps the answer it had before.
const NOT_A_READ = Symbol('not a read');
const READ_TAIL = 'a file over 150 lines 150 lines at a time';
const READ_FORMS = {
  posix: `cat <file>, cat -n <file>, head [-n N] <file>, tail [-n N] <file> or sed -n 'A,Bp' <file>, alone, with no pipe, redirection or other command; ${READ_TAIL}`,
  powershell: `Get-Content <file> (or gc, cat), with -TotalCount, -Head, -First, -Tail or -Last N, -Raw or -Encoding <name>, or type <file> with no option and with \\ instead of / in its path, alone, with no pipe or other command, quoting only with double quotes; a file name PowerShell reads as a number, such as 0x10 or 1kb, goes in double quotes; ${READ_TAIL}`,
};

const noShellDenial = (role, shell) => deny(`Guard 7: ROLE_SHELL_DENIED: ${role} has no shell. On Codex, ${role} may read one file inside the project with: ${READ_FORMS[shell]}.`, 'ROLE_SHELL_DENIED');
const readDenied = (why) => deny(`Guard 7: ROLE_SHELL_READ_DENIED: ${why}`, 'ROLE_SHELL_READ_DENIED');

// Why each character is refused. `=` only at the start of a word: --lines=20 stays a plain option.
const READ_CHAR_RULES = {
  posix: [
    [/#/, 'starts a comment'],
    [/~/, 'a Unix shell may expand to a home directory'],
    [/\^/, 'a Unix shell may read as a pattern'],
    [/(?:^|[ \t])(=)/, "a Unix shell may expand to a command's path"],
  ],
  powershell: [
    // Windows may run the command through cmd.exe (BUG-123), where only double quotes quote. Inside them both
    // characters are plain letters to both shells.
    [/^(?:[^"']|"[^"]*")*(')/, 'cmd.exe does not treat as a quote; put the file name in double quotes'],
    [/^(?:[^"=]|"[^"]*")*(=)/, 'cmd.exe reads as a space; put the file name in double quotes'],
    [/#/, 'starts a comment'],
    [/,/, 'makes a list of paths in PowerShell'],
    [/@/, 'splats a variable in PowerShell'],
    [/:/, 'names a drive or provider in PowerShell'],
    // PowerShell's tokenizer reads these as quotes and dashes, which the grammar sees as plain letters (review F4).
    [/[\u2018-\u201e]/, 'is a quote in PowerShell'],
    [/[\u2013-\u2015]/, 'is a dash in PowerShell'],
    // Windows may run the command through cmd.exe, which expands %VAR% and !VAR! and strips ^.
    [/[%^!]/, 'cmd.exe may expand or strip it'],
    // NODE_M~1 is node_modules to Windows, and Guard 4 compares names. Judged on the text, so it holds on every disk.
    [/~[0-9]/, 'may be a Windows short name; write the full name'],
  ],
};

function readCharDenial(command, shell) {
  for (const [re, why] of READ_CHAR_RULES[shell]) {
    const m = re.exec(command);
    if (m) return readDenied(`the command holds "${m[1] ?? m[0]}", which ${why}.`);
  }
  return null;
}

// Runs only on a command the grammar took as a read, so its tokens are known to be valid.
function psReadDenial(command) {
  const { tokens } = arTokens(command, 'powershell');
  if (tokens[0].toLowerCase() !== 'type') return null;
  if (tokens.length > 2) {
    return readDenied('cmd.exe opens every word after type as a file; use Get-Content for a read with options.');
  }
  // Even in double quotes: type "sub/a.txt" opens a.txt in the current directory.
  if (tokens[1].includes('/')) {
    return readDenied('cmd.exe drops a directory that ends in / after type; write the path with \\.');
  }
  return null;
}

function readKeysDenial(input) {
  const extra = Object.keys(input).filter((k) => k !== 'command');
  return extra.length ? readDenied(`the call carries ${extra.join(', ')} beside command; a read takes no other setting.`) : null;
}

const insideOf = (base, p) => {
  const rel = relative(base, p);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

// Lexical step: no filesystem access outside the project root itself, so a network path never reaches the OS.
function lexicalTarget(token, payload, shell) {
  const root = process.env.CLAUDE_PROJECT_DIR;
  if (typeof payload.cwd !== 'string' || !isAbsolute(payload.cwd)) return { denied: readDenied("the call's cwd is missing or not an absolute path.") };
  if (!root || !isAbsolute(root)) return { denied: readDenied('the project root is unknown.') };
  if (/^(?:\\\\|\/\/)/.test(token)) return { denied: readDenied(`${token} is a network path.`) };
  const abs = resolve(payload.cwd, shell === 'powershell' ? token.replace(/\\/g, '/') : token);
  let realRoot;
  try { realRoot = realpathSync(root); } catch { return { denied: readDenied('the project root cannot be resolved.') }; }
  if (!insideOf(root, abs) && !insideOf(realRoot, abs)) return { denied: readDenied(`${token} resolves outside the project.`) };
  return { abs, realRoot };
}

// Real step: the inside check runs before the stat, so nothing outside the project is stat'd.
function realTarget(token, abs, realRoot) {
  let real;
  try { real = realpathSync(abs); } catch { return { denied: readDenied(`${token} does not exist.`) }; }
  if (!insideOf(realRoot, real)) return { denied: readDenied(`${token} leads outside the project.`) };
  let regular = false;
  try { regular = statSync(real).isFile(); } catch { regular = false; }
  return regular ? { real } : { denied: readDenied(`${token} is not a regular file.`) };
}

// Guard 4 sees the given and the real path, so a link into node_modules is denied too; Guard 1 reads the real file.
function readGuards(payload, abs, real, range, roleToken) {
  const built = { ...payload, [ROLE_READ_TOKEN]: roleToken, tool_name: 'Read', tool_input: { file_path: real, ...range } };
  return guard4BlockedRead({ ...built.tool_input, file_path: abs }, built)
    ?? guard4BlockedRead(built.tool_input, built)
    ?? guard1LargeRead(built.tool_input, built);
}

const codePointOf = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

function allowanceRead(input, payload, shell) {
  const { command } = input;
  if (typeof command !== 'string') return NOT_A_READ;
  // The copied grammar splits on \s, the shell on its own blanks: only the space and the tab are allowed.
  const odd = /(?![ \t])[\s\p{Cc}\p{Cf}\p{Z}]/u.exec(command);
  if (odd) return readDenied(`the command holds ${codePointOf(odd[0])}; a read separates its words with spaces and tabs only.`);
  const read = allowanceGrammar(command, shell);
  if (read === null) return NOT_A_READ;
  const ps = shell === 'powershell';
  const refused = readCharDenial(command, shell) ?? (ps ? psReadDenial(command) : null) ?? readKeysDenial(input);
  if (refused) return refused;
  const { token, ...range } = read;
  const lexical = lexicalTarget(token, payload, shell);
  if (lexical.denied) return lexical.denied;
  const real = realTarget(token, lexical.abs, lexical.realRoot);
  return real.denied ?? readGuards(payload, lexical.abs, real.real, range, ps ? token : undefined);
}

// A recorded command (a shell role's) is judged exactly as before; a chain keeps its chaining reason; only a call
// that is neither gets the allowance.
function codexShellDecision(role, input, payload) {
  const shell = conductorShell(payload);
  const today = ROLE_SHELL_ROLES.includes(role) ? roleShellDecision(role, input, payload) : noShellDenial(role, shell);
  if (today === null) return null;
  const read = allowanceRead(input, payload, shell);
  return read === NOT_A_READ ? today : read;
}

// Guard 7: a band role's Bash (FEAT-012). The tool mask is the authority and this is the layer
// beneath it: in FEAT-011's T-003 a declined Write was completed through Bash, so a prompt is
// not enough. Fail-closed: a throw denies here, where CC_HOOK_ALLOW cannot reach it.
// On Codex (FEAT-089) every conductor role is covered, with the read allowance above.
function guard7RoleShell(input, payload) {
  const role = payload.agent_type;
  const codex = codexRole(payload) !== null;
  if (!codex && !BAND_ROLES.includes(role)) return null;
  try { return codex ? codexShellDecision(role, input, payload) : roleShellDecision(role, input, payload); }
  catch (e) { return deny(`Guard 7: ROLE_SHELL_UNRESOLVED: the guard could not decide (${e && e.message}), so the call is denied.`, 'ROLE_SHELL_UNRESOLVED'); }
}

// FEAT-089: the tool mask on Codex. Deny by default: only the six names the adapter produces map to a tool.
const MASK_NEEDS = { Read: ['Read'], Write: ['Write'], Edit: ['Edit', 'Write'], Agent: ['Agent'], SendMessage: ['Agent'] };
const MASK_ACTS = { Read: 'read a file', Write: 'create a file', Edit: 'edit a file', Agent: 'dispatch an agent', SendMessage: 'message an agent' };
const maskDenied = (why) => deny(`Guard 7: ROLE_TOOL_DENIED: ${why}`, 'ROLE_TOOL_DENIED');

function maskDecision(role, name, input) {
  const tools = CONDUCTOR_ROLE_TOOLS[role];
  if (!Object.hasOwn(MASK_NEEDS, name)) return maskDenied(`${role} may not call ${JSON.stringify(name)} on Codex: it maps to no tool in its list (${tools.join(', ')}).`);
  // The adapter maps Delete File to an Edit with both strings empty; deleting undoes a creation, so it needs Write.
  const deleting = name === 'Edit' && input.old_string === '' && input.new_string === '';
  const needs = deleting ? ['Write'] : MASK_NEEDS[name];
  if (needs.some((t) => tools.includes(t))) return null;
  return maskDenied(`${role} may not ${deleting ? 'delete a file' : MASK_ACTS[name]} on Codex: its tool list (${tools.join(', ')}) has no ${needs.join(' or ')}.`);
}

function guard7ToolMask(input, payload) {
  const role = codexRole(payload);
  if (role === null || payload.tool_name === 'Bash') return null;
  try { return maskDecision(role, payload.tool_name, input); }
  catch (e) { return maskDenied(`the guard could not decide (${e && e.message}), so the call is denied.`); }
}

// ── Guard 3 constants ─────────────────────────────────────────────────────────
// POSIX ERE fragments from tests/fixtures/guard3-reference.sh, translated class by
// class. [[:space:]] in the C locale is EXACTLY [ \t\n\r\f\v]; JavaScript \s also
// matches U+00A0, U+2028, U+2029 and U+FEFF, so using it here would widen every
// check below and make the port disagree with its own authority. No \s \S \w \W \d
// \D appears anywhere in this block, and a test asserts that.
const SP = '[ \\t\\n\\r\\f\\v]';
const NSP = '[^ \\t\\n\\r\\f\\v]';
const G3_POS = '(^|[|;{([!&]|`|&&|\\|\\||;;|\\$\\(|<\\(|>\\(|(then|else|elif|do)' + SP + '|!' + SP + ')' + SP + '*';
const G3_MOD = '((env|exec|time|nohup|coproc|command|builtin)(' + SP + '+' + NSP + '+)*' + SP + '+)?';
const G3_PATH = '([A-Za-z0-9_./@%-]*/)?';
const G3_READERS = '(cat|less|more|head|tail|sed|awk|grep|egrep|fgrep|mapfile|readarray)';
const G3_SHELLS = '(sh|bash|dash|zsh|ksh|fish)';
const G3_MAX_LEN = 8192;
const G3_ALLOWLIST_REL = ['.claude', 'memory', 'bash-scan-allowlist.txt'];

const reFind = new RegExp(G3_POS + G3_MOD + G3_PATH + 'find(' + SP + '|$)');
const reCat = new RegExp(G3_POS + G3_MOD + G3_PATH + 'cat(' + SP + '|$)');
const rePager = new RegExp(G3_POS + G3_MOD + G3_PATH + '(less|more|head|tail|sed|awk)(' + SP + '|$)');
const reReader = new RegExp(G3_POS + G3_MOD + G3_PATH + G3_READERS + '(' + SP + '|$)');

// bash's `read -ra` splits on IFS (space, tab, newline), which is NARROWER than
// [[:space:]]. The token walks in P3 and P6 use this, everything else uses SP.
const IFS_SPLIT = /[ \t\n]+/;

// Join line continuations. A line ending in an ODD number of backslashes continues;
// an even number does not. bash's here-string appends a trailing newline, so a
// non-continued line always contributes one, including the last: the preprocessed
// string normally ends in a separator and every ([[:space:]]|$) anchor depends on it.
function g3JoinContinuations(input) {
  let result = '';
  for (const raw of input.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    let bs = 0;
    while (bs < line.length && line[line.length - 1 - bs] === '\\') bs += 1;
    if (bs % 2 === 1) result += line.slice(0, -1) + ' ';
    else result += line + '\n';
  }
  return result;
}

// The six-state scanner, in two modes. "strip" removes unquoted comments and
// reports malformed input (a state other than UNQUOTED or HEREDOC at end of input,
// meaning an unclosed quote). "glob" reports whether an unquoted glob character
// appears, and treats malformed input as a glob, which is the authority's
// fail-closed choice. HEREDOC blanks a heredoc body, added under [BUG-047].
// Under conductor_shell "powershell" the backtick is the escape, "\" is a literal and "$'" opens no special
// string, so a call's shell picks the reading; strip and mask must agree on where strings end. [BUG-128]
// Strip and mask also return spans at the input's offsets: the inside of each double-quoted string, and each heredoc's
// body with its terminator line, with whether the shell expands a substitution there. Only [BUG-129] reads them.
function g3Scan(mode, input, shell) {
  const emit = mode === 'strip' || mode === 'mask';
  const ps = shell === 'powershell';
  const esc = ps ? '`' : '\\';
  let state = 'UNQUOTED';
  let result = '';
  let i = 0;
  let hdPending = null;   // delimiter recorded at the introducer
  let hdDelim = null;     // delimiter in force while state === 'HEREDOC'
  let hdDash = false;
  let hdQuoted = false;   // [BUG-129] step 2b reads which heredoc bodies the shell expands
  let spanStart = 0;
  const spans = [];
  const len = input.length;
  while (i < len) {
    const ch = input[i];
    const two = input.slice(i, i + 2);
    if (state === 'UNQUOTED') {
      if (!ps && two === "$'") { if (emit) result += two; i += 2; state = 'ANSI_C_QUOTED'; }
      else if (!ps && two === '$"') { if (emit) result += two; i += 2; state = 'LOCALE_QUOTED'; spanStart = i; }
      else if (ch === esc) { if (emit) result += input.slice(i, i + 2); i += 2; }
      else if (ch === "'") { if (emit) result += ch; i += 1; state = 'SINGLE_QUOTED'; }
      else if (ch === '"') { if (emit) result += ch; i += 1; state = 'DOUBLE_QUOTED'; spanStart = i; }
      else if (two === '<<' && input[i + 2] !== '<') {
        // Heredoc introducer. `<<<` is a HERE-STRING, not a heredoc, and excluding it
        // is load-bearing: `cat <<< [x]` denies P4 today and must keep denying. The
        // body does not begin until after this line's newline, so the delimiter is
        // recorded and the rest of the line keeps being scanned as command text.
        let j = i + 2;
        hdDash = input[j] === '-';
        if (hdDash) j += 1;
        while (input[j] === ' ' || input[j] === '\t') j += 1;
        const q = (input[j] === "'" || input[j] === '"') ? input[j] : '';
        if (q) j += 1;
        let w = '';
        while (j < len && /[A-Za-z0-9_.-]/.test(input[j])) { w += input[j]; j += 1; }
        if (q && input[j] === q) j += 1;
        if (w) {
          // Delimiter quoting is recorded and then IGNORED: this scanner performs no
          // expansion, so <<'EOF' and <<EOF are the same to it. [BUG-047]
          hdPending = w;
          hdQuoted = q !== '';
          if (emit) result += input.slice(i, j);
          i = j;
        } else {
          if (emit) result += ch;
          i += 1;
        }
      }
      else if (ch === '#' && mode === 'strip') { while (i < len && input[i] !== '\n') i += 1; }
      else {
        if (mode === 'glob' && (ch === '*' || ch === '?' || ch === '{' || ch === '[')) return { glob: true };
        if (emit) result += ch;
        i += 1;
        if (ch === '\n' && hdPending !== null) { hdDelim = hdPending; hdPending = null; state = 'HEREDOC'; spanStart = i; }
      }
    } else if (state === 'HEREDOC') {
      // One line at a time. Every non-newline body character is blanked to 'x',
      // length-preserved because the P4 and P7 walks slice by match LENGTH.
      //
      // Newlines stay VERBATIM here, unlike quoted regions which mask them. Quoted
      // masking stops a newline inside a string becoming a command-position anchor;
      // here the opposite is needed, because the newline after the terminator must
      // survive or a command following the heredoc loses its command position and a
      // real dump stops denying. Body newlines are harmless: everything around them
      // is 'x'. [BUG-047]
      let eol = input.indexOf('\n', i);
      if (eol === -1) eol = len;
      const line = input.slice(i, eol);
      const cmp = hdDash ? line.replace(/^\t+/, '') : line;
      // Only a line EQUAL to the delimiter terminates. A substring would end the state
      // early and expose the rest of the body to the patterns.
      //
      // THE TERMINATOR IS EMITTED VERBATIM, and that is load-bearing. guard3BashScan
      // runs this scanner TWICE, building the mask from strip's output, so the
      // transformation has to be IDEMPOTENT. A blanked terminator is unfindable on the
      // second pass: the scanner re-enters HEREDOC at the same introducer, never
      // terminates, and blanks every command after the heredoc. The symptom is a
      // genuine dump following a heredoc silently ceasing to deny. Body lines carry no
      // such requirement, because nothing downstream needs to find them again.
      if (cmp === hdDelim) {
        spans.push({ start: spanStart, end: eol, heredoc: true, expands: !hdQuoted });
        if (emit) result += line;
        state = 'UNQUOTED'; hdDelim = null; hdDash = false;
      } else if (emit) {
        result += 'x'.repeat(line.length);
      }
      i = eol;
      if (i < len) { if (emit) result += '\n'; i += 1; }
    } else if (state === 'SINGLE_QUOTED') {
      // Backslash is literal here and ANY quote exits: there is no escape mechanism.
      if (mode === 'strip') result += ch;
      else if (mode === 'mask') result += ch === "'" ? ch : 'x';
      if (ch === "'") state = 'UNQUOTED';
      i += 1;
    } else if (state === 'DOUBLE_QUOTED' || state === 'LOCALE_QUOTED') {
      if (ch === esc) { if (mode === 'strip') result += input.slice(i, i + 2); else if (mode === 'mask') result += 'xx'; i += 2; }
      else if (ch === '"') { spans.push({ start: spanStart, end: i, heredoc: false, expands: true }); if (emit) result += ch; i += 1; state = 'UNQUOTED'; }
      else { if (mode === 'strip') result += ch; else if (mode === 'mask') result += 'x'; i += 1; }
    } else {
      if (ch === '\\') { if (mode === 'strip') result += input.slice(i, i + 2); else if (mode === 'mask') result += 'xx'; i += 2; }
      else if (ch === "'") { if (emit) result += ch; i += 1; state = 'UNQUOTED'; }
      else { if (mode === 'strip') result += ch; else if (mode === 'mask') result += 'x'; i += 1; }
    }
  }
  // HEREDOC is deliberately exempt from the fail-closed check, and the exemption must
  // not be "normalised" away. The rule exists because an unbalanced quote leaves
  // AMBIGUITY about where command text resumes, and the scanner refuses to guess. An
  // unterminated heredoc leaves no ambiguity: everything to end of input is body and
  // there is no "after", so there is nothing unread to protect. Bash agrees, measured:
  // on GNU bash 3.2.57, the interpreter the authority runs under, a script ending
  // mid-heredoc delivers the body and exits 0 with NO warning; newer bash also warns
  // and still proceeds. Fail-closed here would deny every draft of a file write whose
  // delimiter line has not arrived yet, which is [BUG-047]'s own defect in a new
  // state. The departure is correct BECAUSE the rule's premise does not apply.
  if (state !== 'UNQUOTED' && state !== 'HEREDOC') return emit ? { result, malformed: true } : { glob: true };
  if (state === 'HEREDOC') spans.push({ start: spanStart, end: len, heredoc: true, expands: !hdQuoted });
  return emit ? { result, malformed: false, spans } : { glob: false };
}

// Each check returns true when it FIRES (the authority's shell functions returned 1).
//
// The walk's contract, corrected in both subjects under [BUG-041]: `after` is the
// text that FOLLOWS the match, sliced from `m.index + m[0].length`. The original form
// sliced by the match LENGTH from position 0, so for a match at index N it shaved N
// bytes of real command off the front and re-scanned, walking leftward until the cut
// landed inside a quoted region; g3Scan's fail-closed clause then reported a glob that
// was never in the command. It cost 24 of the 47 denials measured in one session. The
// authority carries the same correction, recorded as its third sanctioned exception,
// so the corpus still arbitrates both subjects rather than one.

function g3P1FindDepth(s) {
  if (!reFind.test(s)) return false;
  const m = new RegExp('-(-)?maxdepth[= \\t\\n\\r\\f\\v]+(\\+?)([0-9]+)').exec(s);
  // Depth 0 lists strictly less than depth 1, so denying it was an accident of the
  // original `!== '1'` comparison, not policy. [#454]
  if (m) return m[3] !== '1' && m[3] !== '0';
  return true;
}

function g3P2FindExec(s) {
  if (!reFind.test(s)) return false;
  if (!new RegExp('-(exec|execdir|ok|okdir)' + SP).test(s)) return false;
  return new RegExp('-(exec|execdir|ok|okdir)' + SP + '+(' + G3_READERS + '|' + G3_SHELLS + ')(' + SP + '|$)').test(s);
}

function g3P3Xargs(s) {
  if (!new RegExp(G3_POS + G3_MOD + 'xargs(' + SP + '|$)').test(s)) return false;
  const at = s.indexOf('xargs');
  const after = at === -1 ? '' : s.slice(at + 'xargs'.length);
  const toks = after.split(IFS_SPLIT).filter(Boolean);
  const optRe = /^(-I|--replace|-n|--max-args|-P|--max-procs|-s|--max-chars|-a|--arg-file|-d|--delimiter|-E|--eof)$/;
  const utilRe = new RegExp('^(' + G3_READERS + '|' + G3_SHELLS + ')$');
  let i = 0;
  while (i < toks.length) {
    const t = toks[i];
    if (optRe.test(t)) {
      if (i + 1 < toks.length && !/^-[A-Za-z]/.test(toks[i + 1])) i += 2;
      else i += 1;
    } else if (t.startsWith('-')) {
      i += 1;
    } else {
      return utilRe.test(t);
    }
  }
  return false;
}

// [BUG-115] A glob belongs to a pager or cat only when it is in the simple command
// the reader heads. The input is the mask, so a quoted separator is already x. A
// separator inside a parenthesis opened after the reader, as in <(a | b), is part of
// the reader's arguments; a ) at depth 0 closes a group opened before the reader.
function g3CmdSegment(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth > 0 && g3IsCaseWord(s, i)) return s;
    else if (depth === 0 && g3IsSeparator(s, i)) return s.slice(0, i);
  }
  return s;
}

// A case pattern's ) has no matching (, so it would drop the depth to 0 inside the
// parenthesis; the scan then runs to the end of the command, as before the cut.
function g3IsCaseWord(s, i) {
  return s.startsWith('case', i) && !/[A-Za-z0-9_$]/.test(s[i - 1] ?? ' ') && /[ \t\n\r\f\v]/.test(s[i + 4] ?? '');
}

// The & and | of a redirection (2>&1, <&, &>, >|) belong to the command they redirect.
function g3IsSeparator(s, i) {
  const c = s[i];
  if (c === ';') return true;
  if (c === '|') return s[i - 1] !== '>';
  if (c === '&') return s[i - 1] !== '>' && s[i - 1] !== '<' && s[i + 1] !== '>';
  return false;
}

// [BUG-130] P4 and P7 judge the reader the shell really runs. g3BareReaders returns the mask, same length, with
// what may stand before a command written as spaces (if, an assignment, a redirection, a wrapper such as nice
// with its options) and a quoted or escaped name written plain, so the walks below need no new pattern.
// Per wrapper: the short options that take a value, and how many operands come before the command.
const G3_WRAPPERS = {
  sudo: ['CDghpRrTtUu', 0], doas: ['Cu', 0], nice: ['n', 0], ionice: ['cnpP', 0], chrt: ['DPT', 1], taskset: ['', 1],
  timeout: ['ks', 1], gtimeout: ['ks', 1], stdbuf: ['ioe', 0], setsid: ['', 0], busybox: ['', 0], winpty: ['', 0],
};
// Their long options that take the next word as a value. By name, because others take none (--foreground).
const G3_LONG_VALUED = {
  sudo: ['user', 'group', 'other-user', 'host', 'prompt', 'chdir', 'chroot', 'close-from', 'role', 'type', 'command-timeout'],
  nice: ['adjustment'], ionice: ['class', 'classdata', 'pid', 'pgid', 'uid'], chrt: ['sched-runtime', 'sched-deadline', 'sched-period'],
  timeout: ['signal', 'kill-after'], gtimeout: ['signal', 'kill-after'], stdbuf: ['input', 'output', 'error'],
};
// The words G3_MOD already knows: they are read past, not blanked, so every verdict they give today stays.
const G3_KNOWN_MODS = ['env', 'exec', 'time', 'nohup', 'coproc', 'command', 'builtin'];
const reG3Start = new RegExp('[|;{([!&`]|(then|else|elif|do)' + SP, 'g');
const reG3Assign = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
const reG3Redirect = /(&>>|&>|[0-9]*(>>|>&|>\||<&|<>|>|<))/y;
const reG3Blank = /[ \t\n\r\f\v]*/y;

function g3SkipBlank(s, i) {
  reG3Blank.lastIndex = i;
  reG3Blank.exec(s);
  return reG3Blank.lastIndex;
}

// The end of the word at i. A substitution is part of its word; any other separator ends it.
function g3WordEnd(s, i) {
  for (let depth = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '(' && (depth > 0 || s[i - 1] === '$')) depth++;
    else if (c === ')' && depth > 0) depth--;
    else if (depth === 0 && /[ \t\n\r\f\v;|&()<>`]/.test(c)) return i;
  }
  return s.length;
}

const g3Plain = (word) => word.replace(/\$(?=['"])/g, '').replace(/['"\\]/g, '');

// Whether the option takes the next word. A long option may be shortened, as getopt allows.
function g3TakesValue(option, wrapper) {
  if (/^-[A-Za-z]+$/.test(option)) return G3_WRAPPERS[wrapper][0].includes(option[option.length - 1]);
  return /^--[a-z-]+$/.test(option) && (G3_LONG_VALUED[wrapper] ?? []).some((name) => name.startsWith(option.slice(2)));
}

// The index after a wrapper's options and operands.
function g3WrapperEnd(s, i, wrapper) {
  let left = G3_WRAPPERS[wrapper][1];
  for (;;) {
    const end = g3WordEnd(s, i);
    const word = s.slice(i, end);
    const option = /^-./.test(word);
    if (!option && left === 0) return i;
    if (!option) left -= 1;
    i = g3SkipBlank(s, end);
    if (option && g3TakesValue(word, wrapper)) i = g3SkipBlank(s, g3WordEnd(s, i));
    if (i >= s.length) return i;
  }
}

// One thing that may stand before the command at i: the index after it, and whether it is blanked; or null.
function g3PrefixAt(s, pre, i) {
  reG3Redirect.lastIndex = i;
  if (reG3Redirect.test(s)) {
    const from = g3SkipBlank(s, reG3Redirect.lastIndex);
    const end = g3WordEnd(s, from);
    return end === from ? null : { next: g3SkipBlank(s, end), blank: true };
  }
  const end = g3WordEnd(s, i);
  const next = g3SkipBlank(s, end);
  if (end === i || next === end) return null;
  if (reG3Assign.test(s.slice(i, end)) || s.slice(i, end) === 'if') return { next, blank: true };
  const name = g3Plain(pre.slice(i, end)).split('/').pop();
  if (G3_KNOWN_MODS.includes(name)) return { next, blank: false };
  return Object.hasOwn(G3_WRAPPERS, name) ? { next: g3WrapperEnd(s, next, name), blank: true } : null;
}

function g3BareReaders(masked, pre) {
  let out = masked;
  const write = (from, to, text) => { out = out.slice(0, from) + text.padEnd(to - from) + out.slice(to); };
  // The & and | of a redirection start no command.
  const starts = [...masked.matchAll(reG3Start)].filter((m) => !/[&|]/.test(m[0]) || g3IsSeparator(masked, m.index));
  for (const start of [0, ...starts.map((m) => m.index + m[0].length)]) {
    let i = g3SkipBlank(masked, start);
    for (let step = g3PrefixAt(masked, pre, i); step && step.next > i; step = g3PrefixAt(masked, pre, i)) {
      if (step.blank) write(i, step.next, '');
      i = step.next;
    }
    const end = g3WordEnd(masked, i);
    const word = pre.slice(i, end);
    const plain = g3Plain(word);
    if (plain !== word && /^[A-Za-z0-9_.\/@%-]+$/.test(plain)) write(i, end, plain);
  }
  return out;
}

function g3GlobWalk(s, re) {
  let rest = s;
  for (;;) {
    const m = re.exec(rest);
    if (!m) return false;
    const after = rest.slice(m.index + m[0].length);
    if (g3Scan('glob', g3CmdSegment(after)).glob) return true;
    rest = after;
    if (rest === '') return false;
  }
}

function g3P4CatGlob(s) { return g3GlobWalk(s, reCat); }
function g3P7PagerGlob(s) { return g3GlobWalk(s, rePager); }

function g3P5CmdSubst(s) {
  const m = reReader.exec(s);
  if (!m) return false;
  const at = s.indexOf(m[0]);
  const after = at === -1 ? '' : s.slice(at + m[0].length);
  if (/^"?\$\(([^)]+)\)"?(\/[A-Za-z0-9_./@%-]+)"?$/.test(after)) return false;
  if (/\$\(/.test(after)) return true;
  if (after.includes('`')) return true;
  return false;
}

const G3_MATCHALL = '(\\.\\*|\\.|\\.\\+|\\^|"")';
const stripQuotes = (v) => v.replace(/'/g, '').replace(/"/g, '');

function g3GrepHasMatchAll(s) {
  const whole = new RegExp('^' + G3_MATCHALL + '$');
  const eRe = new RegExp(SP + '-e' + SP + '+(' + NSP + '+)');
  let rest = s;
  for (;;) {
    const m = eRe.exec(rest);
    if (!m) break;
    if (whole.test(stripQuotes(m[1]))) return true;
    const at = rest.indexOf(m[0]);
    rest = at === -1 ? '' : rest.slice(at + m[0].length);
  }
  const rm = new RegExp('--regexp[= \\t\\n\\r\\f\\v]+(' + NSP + '+)').exec(s);
  if (rm && whole.test(stripQuotes(rm[1]))) return true;
  let seenCmd = false;
  let pat = '';
  for (const tok of s.split(IFS_SPLIT).filter(Boolean)) {
    if (/^(git|grep|egrep|fgrep|-r|-R|--recursive|-[a-zA-Z]+)$/.test(tok)) { seenCmd = true; continue; }
    if (!seenCmd) continue;
    if (tok.includes('(') || tok.includes(')')) continue;
    if (/^-/.test(tok)) continue;
    if (/^(\/|\.\/|\.\.\/|~\/)/.test(tok)) continue;
    if (tok.includes('/') && !/[*+?[\](){}^$|\\]/.test(tok)) continue;
    pat = stripQuotes(tok);
    break;
  }
  if (pat === '') return true;
  return whole.test(pat);
}

function g3P6GrepMatchAll(s) {
  if (new RegExp(SP + '-F(' + SP + '|$)').test(s)) return false;
  if (new RegExp(SP + '--fixed-strings(' + SP + '|$)').test(s)) return false;
  if (new RegExp(G3_POS + G3_MOD + '(grep|egrep|fgrep)(' + SP + '|$)').test(s)) {
    if (!new RegExp(SP + '(-r|-R|--recursive)(' + SP + '|$)').test(s)) return false;
    if (g3GrepHasMatchAll(s)) return true;
  }
  if (new RegExp(G3_POS + 'git' + SP + '+grep(' + SP + '|$)').test(s)) {
    if (g3GrepHasMatchAll(s)) return true;
  }
  return false;
}

function g3P8LsRecursive(s) {
  if (!new RegExp(G3_POS + G3_MOD + G3_PATH + 'ls(' + SP + '|$)').test(s)) return false;
  if (new RegExp(SP + '--recursive(' + SP + '|$)').test(s)) return true;
  if (new RegExp(SP + '-R(' + SP + '|$)').test(s)) return true;
  if (new RegExp(SP + '-[a-zA-Z]*R[a-zA-Z]*(' + SP + '|$)').test(s)) return true;
  return false;
}

function g3P9ShellLoop(s) {
  return new RegExp(G3_POS + '(for|while|until)' + SP).test(s);
}

function g3P10SlurpBuiltins(s) {
  return new RegExp(G3_POS + '(mapfile|readarray)(' + SP + '|$)').test(s);
}

function g3P11DynamicExec(s) {
  if (new RegExp(G3_POS + '(eval|source)(' + SP + '|$)').test(s)) return true;
  if (new RegExp(G3_POS + '\\.' + SP).test(s)) return true;
  if (new RegExp(G3_POS + '\\.$').test(s)) return true;
  return false;
}

function g3P12Alias(s) {
  if (!new RegExp(G3_POS + 'alias' + SP).test(s)) return false;
  const m = new RegExp('alias' + SP + '+[A-Za-z_][A-Za-z_0-9]*=(.+)').exec(s);
  if (!m) return false;
  let val = m[1];
  val = val.replace(/^'/, '').replace(/'$/, '').replace(/^"/, '').replace(/"$/, '');
  if (new RegExp('^(' + G3_READERS + '|eval|source|\\.)' + SP).test(val)) return true;
  if (new RegExp('^(' + G3_READERS + '|eval|source|\\.)$').test(val)) return true;
  return false;
}

function g3Obfuscation(s) {
  if (/^\$"/.test(s)) return true;
  if (new RegExp(G3_POS + '(\\\\.)+(' + SP + '|$)').test(s)) return true;
  if (new RegExp(G3_POS + "[a-zA-Z]'[a-zA-Z]+'[a-zA-Z]").test(s)) return true;
  return false;
}

// ── Guard 3, PowerShell checks (FEAT-090) ────────────────────────────────────
// Codex on Windows runs PowerShell, whose readers and listers the Unix patterns do not know.
// They run only when the call says conductor_shell "powershell". The reference cannot judge
// them, so their authority is the POWERSHELL corpus in tests/fixtures/guard3-corpus.js. Each
// check reads the mask for structure (quoted text is x) and the stripped string, same length,
// for argument text, so a quoted wildcard stays visible. All matching is case-insensitive.
const PS_POS = '(^|[;|({]|&&|\\$\\(|&' + SP + ')' + SP + '*';
const PS_READERS = '(get-content|gc|cat|type)';
const PS_LISTERS = '(get-childitem|gci|ls|dir)';
// A name must end at a boundary, so gcc, gcloud, typeperf, lsof and dirname are neither.
const PS_END = '(?=' + SP + '|$|[;|)}(])';
const PS_PIPE = '(?<!\\|)\\|(?!\\|)' + SP + '*';
const PS_TO_READER = new RegExp(PS_PIPE + PS_READERS + PS_END, 'i');
const PS_FOREACH = new RegExp(PS_PIPE + '(foreach-object|foreach|%)(' + SP + '+-process)?' + SP + '*\\{', 'gi');
const PS_SUBEXPR = new RegExp('\\$?\\(' + SP + '*(get-childitem|gci|ls|dir|resolve-path)' + PS_END, 'i');
// An option before -Command may carry one value, a word that does not start with a dash.
const PS_NESTED = new RegExp(
  PS_POS + '(powershell|pwsh)(\\.exe)?(' + SP + '+-' + NSP + '*(' + SP + '+[^- \\t\\n\\r\\f\\v]' + NSP + '*)?)*?' +
  SP + '+-c(o(m(m(a(n(d)?)?)?)?)?)?(' + SP + '+|$)', 'i');

// End offsets of every name in command position.
function psNameAt(masked, names) {
  const re = new RegExp(PS_POS + names + PS_END, 'gi');
  return [...masked.matchAll(re)].map((m) => m.index + m[0].length);
}

// A reader's arguments end at the first unquoted | ; ) } or &&, where another command starts.
function psArgsEnd(masked, from) {
  const stop = masked.slice(from).search(/[|;)}]|&&/);
  return stop === -1 ? masked.length : from + stop;
}

function psArgs(pre, masked, from) {
  const tokens = [];
  for (const m of masked.slice(from, psArgsEnd(masked, from)).matchAll(new RegExp(NSP + '+', 'g'))) {
    tokens.push(pre.slice(from + m.index, from + m.index + m[0].length));
  }
  return tokens;
}

// PS1: a reader with a wildcard, quoted or not, since PowerShell expands -Path wildcards inside
// quotes. -LiteralPath takes its value as written.
function g3PsReaderWildcard(pre, masked) {
  return psNameAt(masked, PS_READERS).some((from) => {
    const tokens = psArgs(pre, masked, from);
    return tokens.some((t, i) => /[*?]/.test(t) && (tokens[i - 1] ?? '').toLowerCase() !== '-literalpath');
  });
}

// The pipeline a lister starts: it ends at ; && || at depth 0, or where the group it sits in closes.
function psPipeline(masked, from) {
  let depth = 0;
  for (let i = from; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{' || ch === '(') depth++;
    else if (ch === '}' || ch === ')') depth--;
    if (depth < 0) return masked.slice(from, i);
    const pair = masked.slice(i, i + 2);
    if (depth === 0 && (ch === ';' || pair === '&&' || pair === '||')) return masked.slice(from, i);
  }
  return masked.slice(from);
}

function psBlockBody(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{' || text[i] === '(') depth++;
    else if (text[i] === '}' || text[i] === ')') depth--;
    if (depth === 0) return text.slice(open, i);
  }
  return text.slice(open);
}

// A reader anywhere in a ForEach-Object block counts, not only as its first command.
function psForEachReads(pipeline) {
  return [...pipeline.matchAll(PS_FOREACH)].some((m) => {
    const body = psBlockBody(pipeline, m.index + m[0].length - 1);
    return psNameAt(body, PS_READERS).length > 0;
  });
}

// PS2: a listing piped into a reader, directly or through ForEach-Object. A listing alone stays allowed.
function g3PsListingPiped(pre, masked) {
  return psNameAt(masked, PS_LISTERS).some((from) => {
    const pipeline = psPipeline(masked, from);
    return PS_TO_READER.test(pipeline) || psForEachReads(pipeline);
  });
}

// PS3: a reader over a ( ) or $( ) that lists. A subexpression that lists nothing is not matched.
function g3PsComputedListing(pre, masked) {
  return psNameAt(masked, PS_READERS).some((from) => PS_SUBEXPR.test(masked.slice(from, psArgsEnd(masked, from))));
}

// PS4: PowerShell inside PowerShell. The rest of the line, one quote pair removed, goes through
// PS1 to PS3 again. An inner string that does not close is scanned unmasked, never skipped.
function g3PsNested(pre, masked) {
  const m = PS_NESTED.exec(masked);
  if (!m) return false;
  let inner = pre.slice(m.index + m[0].length).trim();
  if (inner.length > 1 && /^['"]/.test(inner) && inner.endsWith(inner[0])) inner = inner.slice(1, -1);
  const scan = g3Scan('mask', inner, 'powershell');
  const innerMasked = scan.malformed ? inner : scan.result.split('\n').join(';');
  return G3_PS_CHECKS.slice(0, 3).some(({ check }) => check(inner, innerMasked));
}

const G3_PS_CHECKS = [
  { id: 'PS1', check: g3PsReaderWildcard },
  { id: 'PS2', check: g3PsListingPiped },
  { id: 'PS3', check: g3PsComputedListing },
  { id: 'PS4', check: g3PsNested },
];

const g3PsIds = (pre, masked) => G3_PS_CHECKS.filter(({ check }) => check(pre, masked)).map(({ id }) => id);

// All thirteen in one place, in the authority's order. A reviewer reads this table,
// not the call sites.
const G3_CHECKS = [
  { id: 'P1', check: g3P1FindDepth },
  { id: 'P2', check: g3P2FindExec },
  { id: 'P3', check: g3P3Xargs },
  { id: 'P4', check: g3P4CatGlob },
  { id: 'P5', check: g3P5CmdSubst },
  { id: 'P6', check: g3P6GrepMatchAll },
  { id: 'P7', check: g3P7PagerGlob },
  { id: 'P8', check: g3P8LsRecursive },
  { id: 'P9', check: g3P9ShellLoop },
  { id: 'P10', check: g3P10SlurpBuiltins },
  { id: 'P11', check: g3P11DynamicExec },
  { id: 'P12', check: g3P12Alias },
  { id: 'OBF', check: g3Obfuscation },
];

// Operator policy, read fresh on every invocation so a change applies without a
// session restart. Absent means an empty list, which is policy, not a fault.
// Present-but-unreadable means an empty list PLUS a debug line, because that is a
// fault worth seeing, and neither condition may throw: a permissions problem on a
// policy file must never escalate into denying every tool call in the session.
// The root is CLAUDE_PROJECT_DIR because the session's cwd drifts; cwd is only the
// fallback for a launcher that does not set it (BUG-061).
function g3ReadAllowlist() {
  let raw;
  try {
    raw = readFileSync(join(process.env.CLAUDE_PROJECT_DIR || process.cwd(), ...G3_ALLOWLIST_REL), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') debug(`guard 3 allowlist unreadable: ${e.message}`);
    return [];
  }
  return raw.split('\n')
    .map(l => l.trim())
    .filter(l => l !== '' && !l.startsWith('#'));
}

// Entries match LITERALLY. The authority interpolates them raw into an ERE, so its
// entry file.ts also matches fileXts; that leak is fixed here and the divergence is
// asserted by the corpus EXCEPTIONS row. Escaping also keeps an entry from adding a
// capture group, which would shift the suffix index below.
const g3EscapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const G3_BD = '(^|[ \\t\\n\\r\\f\\v|;()])';
const G3_AD = '([ \\t\\n\\r\\f\\v|;()]|$)';
// The suffix a directory entry may cover: bare, and inside quotes the same class plus a
// space, because a space inside quotes is part of the path. Nothing wider: inside double
// quotes $( ) still executes, and the BUG-043 mask hides quoted text from every pattern
// check, so a quoted suffix admitting $ would let the allowlist cover a substitution
// alone. [BUG-045]
const G3_SUFFIX = '([A-Za-z0-9_./@%*?-]*)';
const G3_QSUFFIX = '([A-Za-z0-9_./@%*? -]*)';

// A path is covered bare or as ONE whole quoted token, opened right after a boundary and
// closed right before one. A quote mid-word is never a boundary, so a quote that splits a
// path cannot end the match before a ../ the traversal check must see. [BUG-045]
function g3EntryForms(e, dir) {
  if (!dir) return [e, `"${e}"`, `'${e}'`];
  return [e + G3_SUFFIX, `"${e}${G3_QSUFFIX}"`, `'${e}${G3_QSUFFIX}'`];
}

function g3AllowlistCovers(s, entries) {
  if (entries.length === 0) return false;
  for (const entry of entries) {
    const dir = entry.endsWith('/');
    for (const form of g3EntryForms(g3EscapeRe(entry), dir)) {
      const m = new RegExp(G3_BD + form + G3_AD).exec(s);
      if (!m) continue;
      // G3_BD contributes group 1, so the suffix is group 2, matching the
      // authority's BASH_REMATCH[2]. A suffix that walks up the tree is not
      // covered: an allowlist entry must not become a path-traversal gift.
      if (dir && /(^|\/)\.\.(\/|$)/.test(m[2])) break;
      return true;
    }
  }
  return false;
}

// bash's $( ) strips ALL trailing newlines from a command substitution, and the
// authority captures both preprocessing stages that way. The joiner appends a newline
// per line INCLUDING the last, so without this chomp the port's preprocessed string
// ends in a spurious ';' and every ([ \t\n\r\f\v]|$) end anchor silently fails:
// `ls -laR` stops matching P8, `alias c='cat'` stops matching P12, `git grep '.*'`
// stops matching P6 and `ls | xargs cat` stops matching P3.
const g3Chomp = (s) => s.replace(/\n+$/, '');

// CC_GUARD3_WARN converts THIS guard's denial into an ask carrying the identical
// reason, so a developer who hits a false positive mid-task sees the pattern ids and
// keeps working instead of filing an uninstall. It is documented as triage, not as
// configuration: the allowlist is the sanctioned permanent exception. It has no
// relationship to CC_HOOK_ALLOW, whose scope stays the two pre-verdict conditions.
// The three alternatives are the only remedy every denial shares, so they are the
// message's constant part.
const G3_ALTERNATIVES =
  'Authorized alternatives: 1. Grep for targeted content search with file and pattern scope. ' +
  '2. Glob for path listing without file content. 3. Read with an explicit offset and limit.';

// With conductor_shell the alternatives are that shell's bounded forms, each one allowed by this
// guard in that shell, so a host without Grep, Glob and Read can follow the denial.
const G3_SHELL_ALTERNATIVES = {
  posix: 'Bounded alternatives in this shell: 1. grep -n <pattern> <file> for targeted content. ' +
    "2. git ls-files '<glob>' or ls <dir> for a path listing. " +
    "3. sed -n '<start>,<end>p' <file> or head -n <count> <file>, at most 150 lines.",
  powershell: 'Bounded alternatives in this shell: 1. Select-String -Pattern <pattern> -Path <file> for targeted content. ' +
    "2. Get-ChildItem <dir> -Name for one directory's listing. " +
    '3. Get-Content <file> -TotalCount <count>, or Get-Content <file> | Select-Object -Skip <start> -First <count>, at most 150 lines.',
};
const g3Alternatives = (payload) => G3_SHELL_ALTERNATIVES[conductorShell(payload)] ?? G3_ALTERNATIVES;

// Per-pattern remedies, appended only for the ids that matched. Each sentence names
// the accepted form of the denied command plus Bash fallbacks THIS guard allows, so
// the denial alone is enough to succeed on the next attempt even on a host that does
// not expose the Grep and Glob tools. Only patterns with a mechanical accepted form
// get an entry; the rest rely on the constant alternatives above. [#454]
const G3_REMEDIES = {
  P1: "P1: find passes only with -maxdepth 0 or -maxdepth 1. Bash fallbacks this guard " +
    "accepts: git ls-files '<glob>' for a path listing, ls <dir> for one directory, and " +
    'grep -rn <pattern> <dir> with a real pattern and a bounded directory.',
  P8: 'P8: ls passes without -R or --recursive, one directory per call.',
};

// The allowlist sentence rides ONLY on a pattern denial. g3AllowlistCovers runs at the end
// of guard3BashScan; the length and malformed denials return before it, so on those two the
// allowlist cannot lift the block and naming it would promise a remedy that provably does
// not apply. It is worded as operator policy because the agent reading it mid-denial is
// instructed never to bypass this hook: it may propose an entry, never self-serve one.
// Uptake staying at zero is that instruction working, not a discoverability failure.
// [BUG-044]
const G3_OPERATOR_POLICY =
  'A permanent exception is operator policy, not a self-serve step: entries live in ' +
  '.claude/memory/bash-scan-allowlist.txt, are reviewed in git, and an agent may propose ' +
  'one but must not add it to clear its own denial.';

function g3Blocked(payload, detail, code, { allowlistApplies = false } = {}) {
  const decide = process.env.CC_GUARD3_WARN ? ask : budgetDecision(payload);
  const policy = allowlistApplies ? ` ${G3_OPERATOR_POLICY}` : '';
  return decide(`BASH SCAN BLOCKED. ${detail} ${g3Alternatives(payload)}${policy}`, code);
}

// Guard 3: the bash command scanner, ported from tests/fixtures/guard3-reference.sh.
// That file remains the behavioral authority and both are driven by one shared corpus.
function guard3BashScan(input, payload) {
  const command = typeof input.command === 'string' ? input.command : '';
  if (command === '') return null;
  if (command.length > G3_MAX_LEN) {
    return g3Blocked(payload, `The command string exceeds the maximum scan length (${G3_MAX_LEN} chars).`, 'MAX_LENGTH');
  }
  const shell = conductorShell(payload);
  const scan = g3Scan('strip', g3Chomp(g3JoinContinuations(command)), shell);
  if (scan.malformed) {
    return g3Blocked(payload, 'Malformed shell syntax (unclosed quote), blocked as a precaution.', 'MALFORMED');
  }
  // Real newlines become semicolons so a multi-line script reads as a command
  // sequence to every position-anchored pattern above.
  //
  // The mask is built from the STRIPPED string and BEFORE the newline join, so a
  // newline inside a quoted region can never become a command-position anchor.
  // Exactly two checks read quoted content BY DESIGN: P6 reads the grep pattern and
  // P12 reads the alias value. Everything else reads code and gets the mask. The
  // allowlist reads the unmasked string. [BUG-043].
  const chomped = g3Chomp(scan.result);
  const pre = chomped.split('\n').join(';');
  const masked = g3Scan('mask', chomped, shell).result.split('\n').join(';');
  const bare = g3BareReaders(masked, pre);
  const UNMASKED_CHECKS = new Set(['P6', 'P12']);
  const BARE_CHECKS = new Set(['P4', 'P7']);
  const ids = [];
  // The copy without prefixes only adds denials: a blanked prefix can hold a substitution, as in A=$(cat *.ts) true.
  for (const { id, check } of G3_CHECKS) if (check(UNMASKED_CHECKS.has(id) ? pre : masked) || (BARE_CHECKS.has(id) && check(bare))) ids.push(id);
  if (shell === 'powershell') ids.push(...g3PsIds(pre, masked));
  if (ids.length === 0) return null;
  if (g3AllowlistCovers(pre, g3ReadAllowlist())) return null;
  return g3PatternDenial(payload, ids);
}

function g3PatternDenial(payload, ids) {
  const remedies = ids.map(id => G3_REMEDIES[id]).filter(Boolean);
  const detail = [`The command triggered a mass content-dump pattern. Pattern ids: ${ids.join(' ')}.`, ...remedies].join(' ');
  return g3Blocked(payload, detail, ids.join(' '), { allowlistApplies: true });
}

// ── Guard 3 on Codex: interactive shells and interpreters (BUG-129) ─────────────
// Codex sends text typed into a running command (its write_stdin tool) to no hook, so a shell or
// interpreter that would take its commands from later input runs them where no guard looks. The
// check reads the command on Guard 3's mask, so quoted text and heredoc bodies are never commands.
const INTERACTIVE_REMEDY = "Pass a script or an inline command (for example bash script.sh, bash -c '…', " +
  'python -m pytest), or give it its input in the same command with a pipe, a file or a heredoc.';

function guard3InteractiveShell(input, payload) {
  const shell = conductorShell(payload);
  const command = input.command;
  if (!shell || typeof command !== 'string' || command.length > G3_MAX_LEN) return null;
  const name = interactiveName(shell === 'posix' ? g3JoinContinuations(command) : command, shell);
  if (!name) return null;
  return deny(`Guard 3: INTERACTIVE_SHELL: ${name} would read its commands from later input, which no guard ` +
    `sees on Codex. ${INTERACTIVE_REMEDY}`, 'INTERACTIVE_SHELL');
}

// The first interpreter that would read later input, or ''. A substitution the shell still runs inside
// double quotes or an unquoted-delimiter heredoc is judged as a command of its own (spec D8).
function interactiveName(text, shell) {
  const scan = g3Scan('mask', text, shell);
  // An unclosed quote is Guard 3's MALFORMED denial to give; an uneven mask has no offsets to share.
  if (scan.malformed || scan.result.length !== text.length) return '';
  for (const segment of shellSegments(text, scan.result, shell, scan.spans)) {
    const name = segment.skip ? '' : segmentInterpreter(segment, shell);
    if (name) return name;
  }
  for (const body of expandingBodies(text, scan.spans, shell)) {
    const name = interactiveName(body, shell);
    if (name) return name;
  }
  return '';
}

// ── Step 2: simple commands, read on the mask at the original's offsets ──
const SEG_BLANKS = ' \t\r';
const POSIX_REDIRECTS = ['<<<', '<<-', '&>>', '<<', '<>', '<&', '>>', '>|', '>&', '&>', '<', '>'];
const POWERSHELL_REDIRECTS = ['>>', '>&', '>', '<'];
const REDIRECT_FD = { posix: /^([0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})$/, powershell: /^[0-9*]$/ };
const CASE_PATTERN_SEPS = new Set([';;', ';&', ';;&']);
const ARRAY_OPEN = /^[A-Za-z_][A-Za-z0-9_]*\+?=$/;

// A heredoc's body and terminator line are text, never commands, quoted delimiter or not.
function shellSegments(text, mask, shell, spans) {
  const heredocs = new Map(spans.filter((s) => s.heredoc).map((s) => [s.start, s.end]));
  const st = { text, mask, shell, esc: shell === 'powershell' ? '`' : '\\', i: 0, out: [], heredocs };
  readList(st, '', false, 0);
  return st.out;
}

const newSegment = (piped, depth) => ({ words: [], redirs: [], piped, skip: false, depth });

function readList(st, closer, piped, depth) {
  const ctx = { seg: newSegment(piped, depth), ws: -1, redir: null, sep: '', pipeline: [], depth };
  let closed = false;
  while (st.i < st.mask.length && !closed) {
    if (st.heredocs.has(st.i)) { st.i = st.heredocs.get(st.i); continue; }
    const ch = st.mask[st.i];
    if (ch === st.esc) { readEscape(st, ctx); continue; }
    if (ch === closer) { closed = true; break; }
    if (ch === ')') { closePattern(st, ctx); continue; }
    if (startsComment(st, ctx)) { skipComment(st); continue; }
    if (readRedirect(st, ctx) || readSeparator(st, ctx) || readOpener(st, ctx)) continue;
    if (SEG_BLANKS.includes(ch)) { endWord(st, ctx); st.i += 1; continue; }
    if (ctx.ws === -1) ctx.ws = st.i;
    st.i += ch === "'" || ch === '"' ? quotedLength(st.mask, st.i) : 1;
  }
  endSegment(st, ctx, false);
  if (closed) st.i += 1;
}

// The mask keeps every quote mark and turns what is between into x, so a region ends at the next same mark.
function quotedLength(mask, i) {
  const end = mask.indexOf(mask[i], i + 1);
  return end === -1 ? mask.length - i : end + 1 - i;
}

// A PowerShell backtick before a newline continues the line; any other escape keeps two characters in the word.
function readEscape(st, ctx) {
  if (st.shell === 'powershell' && st.mask[st.i + 1] === '\n') { endWord(st, ctx); st.i += 2; return; }
  if (ctx.ws === -1) ctx.ws = st.i;
  st.i += 2;
}

function startsComment(st, ctx) {
  if (ctx.ws !== -1) return false;
  return st.mask[st.i] === '#' || (st.shell === 'powershell' && st.mask.startsWith('<#', st.i));
}

function skipComment(st) {
  const block = st.mask.startsWith('<#', st.i);
  const end = block ? st.mask.indexOf('#>', st.i + 2) : st.mask.indexOf('\n', st.i);
  if (end === -1) st.i = st.mask.length;
  else st.i = block ? end + 2 : end;
}

function readSeparator(st, ctx) {
  const { mask, i } = st;
  const sep = [';;&', ';;', ';&', '&&', '||', '|&', ';', '|', '&', '\n'].find((s) => mask.startsWith(s, i));
  if (!sep) return false;
  const piped = sep === '|' || sep === '|&';
  endSegment(st, ctx, piped);
  st.i += sep.length;
  if (!piped) { ctx.pipeline = []; ctx.sep = sep; }
  return true;
}

// Spec 2a: a redirection is never a word. A descriptor counts only when it is the whole word before the operator.
function readRedirect(st, ctx) {
  const { mask, i, shell } = st;
  if (shell === 'posix' && (mask.startsWith('<(', i) || mask.startsWith('>(', i))) return false;
  const op = (shell === 'powershell' ? POWERSHELL_REDIRECTS : POSIX_REDIRECTS).find((o) => mask.startsWith(o, i));
  if (!op) return false;
  const before = ctx.ws === -1 ? '' : mask.slice(ctx.ws, i);
  const fd = REDIRECT_FD[shell].test(before) ? before : '';
  if (fd) ctx.ws = -1;
  else endWord(st, ctx);
  if (ctx.redir) ctx.seg.redirs.push(ctx.redir);
  ctx.redir = { fd, op, target: '' };
  st.i += op.length;
  return true;
}

function readOpener(st, ctx) {
  const { mask, i, shell } = st;
  const sub = mask.startsWith('$(', i) || (shell === 'posix' && (mask.startsWith('<(', i) || mask.startsWith('>(', i)));
  if (sub || (shell === 'posix' && mask[i] === '`')) {
    if (ctx.ws === -1) ctx.ws = i;
    st.i += sub ? 2 : 1;
    readList(st, sub ? ')' : '`', false, ctx.depth + 1);
    return true;
  }
  if (mask[i] !== '(') return false;
  readParen(st, ctx);
  return true;
}

// Spec 2c: an array's words and a function's name are not commands; a case pattern opened by "(" is not either.
function readParen(st, ctx) {
  const before = ctx.ws === -1 ? '' : st.mask.slice(ctx.ws, st.i);
  if (ARRAY_OPEN.test(before)) { st.i += 1; readArray(st, ctx); return; }
  if (definesFunction(st, ctx)) {
    endWord(st, ctx);
    ctx.seg.skip = true;
    st.i = st.mask.indexOf(')', st.i) + 1;
    return endSegment(st, ctx, false);
  }
  const pattern = opensPattern(ctx);
  const atStart = ctx.ws === -1 && ctx.seg.words.length === 0;
  const from = st.out.length;
  st.i += 1;
  readList(st, ')', atStart && ctx.seg.piped, ctx.depth + 1);
  if (!pattern) return;
  for (const seg of st.out.slice(from)) if (seg.depth === ctx.depth + 1) seg.skip = true;
  ctx.seg.skip = true;
  endSegment(st, ctx, false);
}

function readArray(st, ctx) {
  while (st.i < st.mask.length && st.mask[st.i] !== ')') {
    const ch = st.mask[st.i];
    if (ch === st.esc) st.i += 2;
    else if (ch === "'" || ch === '"') st.i += quotedLength(st.mask, st.i);
    else if (!readOpener(st, ctx)) st.i += 1;
  }
  st.i += 1;
}

function definesFunction(st, ctx) {
  const named = ctx.ws === -1 ? ctx.seg.words.length === 1 : ctx.seg.words.length === 0;
  return named && /^\([ \t]*\)/.test(st.mask.slice(st.i));
}

function opensPattern(ctx) {
  if (ctx.ws !== -1) return false;
  const w = ctx.seg.words.map((x) => x.masked);
  if (w.length === 0) return CASE_PATTERN_SEPS.has(ctx.sep);
  return w.length === 3 && w[0] === 'case' && w[2] === 'in';
}

// A ")" no "(" opened closes a case pattern: the words since the last command separator are its alternatives.
function closePattern(st, ctx) {
  endWord(st, ctx);
  for (const seg of [...ctx.pipeline, ctx.seg]) seg.skip = true;
  st.i += 1;
  endSegment(st, ctx, false);
  ctx.pipeline = [];
}

function endWord(st, ctx) {
  if (ctx.ws === -1) return;
  const word = { raw: st.text.slice(ctx.ws, st.i), masked: st.mask.slice(ctx.ws, st.i) };
  ctx.ws = -1;
  if (ctx.redir) { ctx.redir.target = unquotedWord(word.raw, st.shell); ctx.seg.redirs.push(ctx.redir); ctx.redir = null; return; }
  if (word.masked === '{' || word.masked === '}') return endSegment(st, ctx, false);
  ctx.seg.words.push(word);
}

// An empty segment hands its pipe on: in `echo ls | { sh; }` the group's first command reads the pipe.
function endSegment(st, ctx, piped) {
  endWord(st, ctx);
  if (ctx.redir) { ctx.seg.redirs.push(ctx.redir); ctx.redir = null; }
  const seg = ctx.seg;
  const empty = seg.words.length === 0 && seg.redirs.length === 0;
  if (!empty) { st.out.push(seg); ctx.pipeline.push(seg); }
  ctx.seg = newSegment(piped || (empty && seg.piped), ctx.depth);
}

// ── Step 2b: substitutions inside double quotes and unquoted-delimiter heredocs ──
function expandingBodies(text, spans, shell) {
  const esc = shell === 'powershell' ? '`' : '\\';
  const bodies = [];
  for (const { start, end } of spans.filter((s) => s.expands)) {
    for (let i = start; i < end; i += 1) {
      if (text[i] === esc) { i += 1; continue; }
      const open = text.startsWith('$(', i) ? 2 : shell === 'posix' && text[i] === '`' ? 1 : 0;
      if (!open) continue;
      const close = substitutionEnd(text, i + open, open === 2 ? ')' : '`', esc);
      if (close === -1) continue;
      bodies.push(text.slice(i + open, close));
      i = close;
    }
  }
  return bodies;
}

function substitutionEnd(text, from, closer, esc) {
  let depth = 0;
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") { if (ch === "'") quote = ''; continue; }
    if (ch === esc) { i += 1; continue; }
    if (closer === '`') { if (ch === '`') return i; continue; }
    if (quote === '"') { if (ch === '"') quote = ''; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') { if (depth === 0) return i; depth -= 1; }
  }
  return -1;
}

// ── Steps 3 to 5: the command word, its family's grammar, its own input ──
// `time` is read as a wrapper, so its -p is skipped too.
const RESERVED_LEADS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!']);
const ASSIGNMENT_WORD = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const SUDO_VALUES = ['-u', '--user', '-g', '--group', '-C', '--close-from', '-D', '--chdir', '-R', '--chroot',
  '-T', '--command-timeout', '-U', '--other-user', '-p', '--prompt', '-r', '--role', '-t', '--type'];
const SHELL_WRAPPERS = {
  env: { values: ['-u', '--unset', '-C', '--chdir'], assignments: true },
  exec: { values: ['-a'] },
  command: { values: [], printers: ['-v', '-V'] },
  builtin: { values: [] },
  nohup: { values: [] },
  time: { values: [] },
  nice: { values: ['-n', '--adjustment'] },
  timeout: { values: ['-s', '--signal', '-k', '--kill-after'], operand: true },
  sudo: { values: SUDO_VALUES },
};

function segmentInterpreter(segment, shell) {
  const found = commandWord(segment.words, shell);
  const family = found && interpreterFamily(found.name);
  if (!family) return '';
  const args = found.args.map((w) => unquotedWord(w.raw, shell));
  if (!opensInterpreter(family, args)) return '';
  return hasOwnInput(segment, shell) ? '' : found.name;
}

function commandWord(words, shell) {
  let rest = words;
  while (rest.length > 0) {
    const [first] = rest;
    const lead = RESERVED_LEADS.has(first.masked) || (shell === 'powershell' && first.masked === '.');
    if (lead || ASSIGNMENT_WORD.test(first.masked)) { rest = rest.slice(1); continue; }
    const name = commandName(first.raw, shell);
    if (!Object.hasOwn(SHELL_WRAPPERS, name)) return { name, args: rest.slice(1) };
    rest = afterWrapper(rest.slice(1), SHELL_WRAPPERS[name], shell);
    if (!rest) return null;
  }
  return null;
}

// The words after a wrapper's own options and operands; null when the wrapper only prints (`command -v`).
function afterWrapper(words, wrapper, shell) {
  let rest = words;
  while (rest.length > 0) {
    const opt = unquotedWord(rest[0].raw, shell);
    if (opt === '--') return wrapperOperands(rest.slice(1), wrapper);
    if (!opt.startsWith('-')) break;
    if (wrapper.printers?.includes(opt)) return null;
    const split = splitString(opt, rest[1], shell);
    if (wrapper.assignments && split) { rest = [...split.words, ...rest.slice(split.used)]; continue; }
    rest = rest.slice(wrapper.values.includes(opt) ? 2 : 1);
  }
  return wrapperOperands(rest, wrapper);
}

function wrapperOperands(words, wrapper) {
  let rest = words;
  if (wrapper.assignments) while (rest.length > 0 && ASSIGNMENT_WORD.test(rest[0].masked)) rest = rest.slice(1);
  return wrapper.operand ? rest.slice(1) : rest;
}

// env -S: the value, after quote removal, is split at blanks and its words stand in front of the rest.
function splitString(opt, next, shell) {
  let value = null;
  let used = 1;
  if (opt === '-S' || opt === '--split-string') { value = next ? unquotedWord(next.raw, shell) : ''; used = 2; }
  else if (opt.startsWith('--split-string=')) value = opt.slice('--split-string='.length);
  else if (/^-S./.test(opt)) value = opt.slice(2);
  if (value === null) return null;
  const words = value.split(/[ \t]+/).filter(Boolean).map((w) => ({ raw: w, masked: w }));
  return { words, used };
}

// Quotes and the call's own shell escape removed: `\` under posix, the backtick under powershell.
function unquotedWord(raw, shell) {
  const esc = shell === 'powershell' ? '`' : '\\';
  let out = '';
  let quote = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote === "'") { if (ch === "'") quote = ''; else out += ch; continue; }
    if (ch === esc && i + 1 < raw.length) { out += raw[i + 1]; i += 1; continue; }
    if (quote === '"') { if (ch === '"') quote = ''; else out += ch; continue; }
    if (ch === "'" || ch === '"') quote = ch;
    else if (!(shell === 'posix' && ch === '$' && (raw[i + 1] === "'" || raw[i + 1] === '"'))) out += ch;
  }
  return out;
}

function commandName(raw, shell) {
  const base = unquotedWord(raw, shell).split(/[\\/]/).pop().toLowerCase();
  return base.endsWith('.exe') ? base.slice(0, -4) : base;
}

// Step 5: a pipe into it, or (posix) an input redirect on descriptor 0 that does not hand the terminal back.
const TERMINAL_INPUT = /^(\/dev\/(tty|stdin|fd\/0|pts\/.*)|\/proc\/self\/fd\/0)$/;
function hasOwnInput(segment, shell) {
  if (segment.piped) return true;
  if (shell === 'powershell') return false;
  return segment.redirs.some(({ fd, op, target }) => {
    if (fd !== '' && fd !== '0') return false;
    if (op === '<&') return target === '-';
    if (op === '<<' || op === '<<-' || op === '<<<') return true;
    return (op === '<' || op === '<>') && !TERMINAL_INPUT.test(target);
  });
}

// ── The families (spec step 5 table) ──
const POSIX_SHELL_NAMES = ['sh', 'bash', 'dash', 'zsh', 'ksh', 'mksh', 'ash', 'fish', 'csh', 'tcsh'];
// python with no suffix, 2, 3 or 3.N, written as a pattern: the repository names that interpreter command
// literally in two files only (FEAT-021, tests/tools/repo-invariants.test.js).
const PYTHON_NAME = /^(python([23]|3\.[0-9]+)?|py|pypy3?|ipython)$/;
const INFO_OPTIONS = ['-v', '--version', '-h', '--help'];
const INLINE_VALUE_LETTERS = { perl: '0CdDiImMVx', ruby: '0CEFiIKrTWx', lua: '' };

const posixShellFamily = (name) => ({
  isOption: (a) => a.length > 1 && /^[-+]/.test(a),
  command: (a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a) || ['--command', '--version', '--help'].includes(a) || a.startsWith('--command='),
  stay: (a) => /^-[A-Za-z]*[is][A-Za-z]*$/.test(a) || a === '--interactive' ||
    (name === 'fish' && (a === '-C' || a === '--init-command' || a.startsWith('--init-command='))),
  takesValue: (a) => ['--rcfile', '--init-file'].includes(a) || /^[-+][A-Za-z]*[oO]$/.test(a),
  stayYieldsToCommand: true,
});

const pythonFamily = (name) => ({
  isOption: (a) => a.length > 1 && a.startsWith('-'),
  command: (a) => /^-[cm]/.test(a) || ['-V', '-VV', '--version', '-h', '--help'].includes(a) ||
    (name === 'py' && ['-0', '-0p', '--list', '--list-paths'].includes(a)),
  stay: (a) => a === '-i',
  takesValue: (a) => ['-W', '-X', '--check-hash-based-pycs'].includes(a),
});

const NODE_VALUES = ['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file'];
const nodeFamily = () => ({
  isOption: (a) => a.length > 1 && a.startsWith('-'),
  command: (a) => ['-e', '--eval', '-p', '--print', '--test', '--run', ...INFO_OPTIONS].includes(a) ||
    /^--(eval|print|run)=/.test(a) || /^-[a-z]*[ep][a-z]*$/.test(a),
  stay: (a) => a === '-i' || a === '--interactive',
  takesValue: (a) => NODE_VALUES.includes(a),
});

const replFamily = (noOperandOpens, info) => ({
  isOption: (a) => a.startsWith('-'),
  command: (a) => info.includes(a),
  stay: () => false,
  takesValue: () => false,
  operandOpens: (s) => s === 'repl',
  noOperandOpens,
});

function inlineCode(a, name) {
  if (!/^-[^-]/.test(a)) return false;
  for (const ch of a.slice(1)) {
    if (ch === 'e' || (name === 'perl' && ch === 'E')) return true;
    if (INLINE_VALUE_LETTERS[name].includes(ch)) return false;
  }
  return false;
}

const inlineFamily = (name) => ({
  isOption: (a) => a.length > 1 && a.startsWith('-'),
  command: (a) => INFO_OPTIONS.includes(a) || (name === 'perl' && a.startsWith('-V')) || inlineCode(a, name),
  stay: (a) => name === 'lua' && a === '-i',
  takesValue: () => false,
});

const phpFamily = () => ({
  isOption: (a) => a.length > 1 && a.startsWith('-'),
  command: (a) => ['-r', '-m', '-i', '--ini', ...INFO_OPTIONS].includes(a),
  stay: (a) => a === '-a',
  takesValue: () => false,
});

const irbFamily = () => ({
  isOption: (a) => a.startsWith('-'),
  command: (a) => ['-v', '--version', '--help'].includes(a),
  stay: () => false,
  takesValue: () => false,
  operandOpens: () => true,
});

const cmdFamily = () => ({
  isOption: (a) => a.startsWith('/'),
  command: (a) => /^\/c/i.test(a) || a === '/?',
  stay: (a) => /^\/k/i.test(a),
  takesValue: () => false,
});

// PowerShell takes a parameter by any unambiguous prefix, case-insensitively.
const PWSH_VALUES = ['executionpolicy', 'workingdirectory', 'windowstyle', 'inputformat', 'outputformat',
  'configurationname', 'configurationfile', 'settingsfile', 'custompipename'];
const PWSH_VALUE_ALIASES = ['ep', 'ex', 'wd', 'w', 'if', 'of', 'o'];
const pwshParam = (a) => (/^-[A-Za-z]/.test(a) ? a.slice(1).toLowerCase() : '');
const pwshPrefix = (p, full, min) => p.length >= min && full.startsWith(p);
const pwshRuns = (p) => p === 'c' || pwshPrefix(p, 'command', 3) || p === 'f' || pwshPrefix(p, 'file', 2) ||
  p === 'e' || p === 'ec' || pwshPrefix(p, 'encodedcommand', 2);
const pwshFamily = () => ({
  isOption: (a) => a.startsWith('-') || a === '/?',
  command: (a, next) => a === '/?' || a === '-?' || pwshPrefix(pwshParam(a), 'version', 1) ||
    pwshPrefix(pwshParam(a), 'help', 1) || (pwshRuns(pwshParam(a)) && next !== '-'),
  stay: (a, next) => pwshPrefix(pwshParam(a), 'noexit', 3) || (pwshRuns(pwshParam(a)) && next === '-'),
  takesValue: (a) => pwshRuns(pwshParam(a)) || PWSH_VALUE_ALIASES.includes(pwshParam(a)) ||
    PWSH_VALUES.some((full) => pwshPrefix(pwshParam(a), full, 3)),
});

function interpreterFamily(name) {
  if (POSIX_SHELL_NAMES.includes(name)) return posixShellFamily(name);
  if (PYTHON_NAME.test(name)) return pythonFamily(name);
  if (name === 'node' || name === 'nodejs') return nodeFamily();
  if (name === 'deno') return replFamily(true, ['--version', '-V', '--help', '-h']);
  if (name === 'bun') return replFamily(false, []);
  if (name === 'perl' || name === 'ruby' || name === 'lua') return inlineFamily(name);
  if (name === 'php') return phpFamily();
  if (name === 'irb') return irbFamily();
  if (name === 'pwsh' || name === 'powershell') return pwshFamily();
  if (name === 'cmd') return cmdFamily();
  return null;
}

// Options are read up to the first command or info option, the first operand, or `--`.
function opensInterpreter(family, args) {
  let stay = false;
  let ran = false;
  let operand = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') { operand = args[i + 1] ?? null; break; }
    if (!family.isOption(a)) { operand = a; break; }
    if (family.command(a, args[i + 1])) { ran = true; break; }
    if (family.stay(a, args[i + 1])) stay = true;
    if (family.takesValue(a)) i += 1;
  }
  if (stay && !(ran && family.stayYieldsToCommand)) return true;
  if (ran) return false;
  if (operand === null) return family.noOperandOpens ?? true;
  return (family.operandOpens ?? ((s) => s === '-'))(operand);
}

const DISPATCH = {
  Read: [guard4BlockedRead, guard1LargeRead],
  Write: [guard2DuplicateWrite],
  create_file: [guard2DuplicateWrite],
  write_file: [guard2DuplicateWrite],
  Edit: [],
  Bash: [guard3BashScan],
};
// Guards 5 and 6 run first on every write-family tool, in that order: a scope deny
// outranks Guard 2's ask, and Guard 6 steps aside for the band roles Guard 5 governs.
for (const tool of BAND_WRITE_TOOLS) DISPATCH[tool].unshift(guard5BandScope, guard6OrchestratorRun);
// R7 sees dispatch only where settings.json routes it: the matcher names Agent and SendMessage.
for (const tool of ORCH_DISPATCH_TOOLS) DISPATCH[tool] = [guard6OrchestratorRun];
// Guard 7 runs before Guard 3 on Bash: under CC_GUARD3_WARN Guard 3 asks instead of denying,
// and an ask must never outrank a role's shell deny.
DISPATCH.Bash.unshift(guard7RoleShell);

// FEAT-089: for a conductor role on Codex the mask runs first, for every tool, so a tool with no guard of its own
// (an MCP tool, view_image) is denied too. Without the field the table is read exactly as before.
// BUG-129: a Bash call from Codex also gets the interactive-shell check, after Guard 7 and before Guard 3's scan.
// Only there, so the other harnesses' table, and the guards their flow events list as passed, stay as they were.
const CODEX_BASH = [guard7RoleShell, guard3InteractiveShell, guard3BashScan];
function guardsFor(name, payload) {
  const table = name === 'Bash' && conductorShell(payload) ? CODEX_BASH : DISPATCH[name];
  if (!codexRole(payload)) return table;
  return [guard7ToolMask, ...(Object.hasOwn(DISPATCH, name) ? table : [])];
}

// ── Flow events (FEAT-044) ────────────────────────────────────────────────────
// The guard numbers the flow log records. flow-status.mjs carries the same numbers in its
// lane table, and tests/installer/flow-status.test.js fails when the two drift.
const GUARD_NUMBER = new Map([
  [guard1LargeRead, 1], [guard2DuplicateWrite, 2], [guard3BashScan, 3], [guard3InteractiveShell, 3], [guard4BlockedRead, 4],
  [guard5BandScope, 5], [guard6OrchestratorRun, 6], [guard7RoleShell, 7], [guard7ToolMask, 7],
]);
// About 500 events at the capped line length (D7). Size rather than a line count, because
// counting lines would read the whole file on every tool call.
const FLOW_MAX_BYTES = 160 * 1024;
const FLOW_KEEP_LINES = 250;
// A lock older than this belongs to a hook that died mid-rotation; without the cutoff the
// file would grow forever.
const FLOW_LOCK_STALE_MS = 10000;
const SHELL_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SHELL_SUBSTITUTION = /\$\(|\$\{|`/;

// Full command text is never written: commands carry inline tokens often enough. Leading
// VAR=value words are skipped so `TOKEN=sk-... curl` records `curl`, never the token (D5).
// Words are found on Guard 3's mask, where quoted text is all 'x', so `P='a b' psql` is two
// words, not three. An unclosed quote or a substitution makes the word boundary a guess, and
// a wrong guess records a secret fragment, so either one records nothing. So does an array
// assignment: `K=(a b)` spans words, and the word after `K=(a` is a value, not the command.
function flowCommandWord(command) {
  const { result, malformed } = g3Scan('mask', command);
  if (malformed) return '';
  // The mask keeps an unquoted escape as written; folding it in keeps `a\ b` one word.
  // [^] is any character, newline included, without the shorthands this block forbids.
  const mask = result.replace(/\\[^]/g, 'xx');
  for (const m of mask.matchAll(/[^ \t\n]+/g)) {
    const word = command.slice(m.index, m.index + m[0].length);
    // Tested on the original, because the mask turns a quoted `"$(…)"` into x's, and quotes
    // nested inside it shift the word boundaries (review round 2 of PR #89).
    if (SHELL_SUBSTITUTION.test(word)) return '';
    if (m[0].includes('=(')) return '';
    if (!SHELL_ASSIGNMENT.test(m[0])) return word;
  }
  return '';
}

function flowTarget(name, input, cwd) {
  if (name === 'Bash') return flowCommandWord(typeof input.command === 'string' ? input.command : '');
  if (ORCH_DISPATCH_TOOLS.includes(name)) return String(input.subagent_type ?? input.to ?? '');
  const path = targetPath(input);
  return (isAbsolute(path) ? relative(cwd, path) : path).split(sep).join('/');
}

function flowEvent(payload, input, decision, passed, guard) {
  return {
    ts: Date.now(),
    tool: payload.tool_name,
    verdict: decision ? decision.permissionDecision : 'allow',
    guard: decision ? guard : null,
    code: decision && decision.code ? String(decision.code).slice(0, 80) : null,
    target: flowTarget(payload.tool_name, input, payload.cwd).slice(0, 200),
    agent: BAND_ROLES.includes(payload.agent_type) ? payload.agent_type : null,
    passed,
  };
}

function takeFlowLock(lock) {
  try { return openSync(lock, 'wx'); } catch { /* held or stale: decided below */ }
  try {
    if (Date.now() - statSync(lock).mtimeMs < FLOW_LOCK_STALE_MS) return null;
    unlinkSync(lock);
    return openSync(lock, 'wx');
  } catch { return null; }
}

function isJsonLine(line) {
  try { JSON.parse(line); return true; } catch { return false; }
}

// Also the repair path: unparseable lines are dropped, so one torn write cannot blind the
// readers for good. The lock exists because an unlocked rename fails with EPERM on Windows
// under parallel hooks (spec M8). No trailing newline: the next append brings its own.
function rotateFlowEvents(path) {
  const lock = join(dirname(path), '.flow-events.lock');
  const fd = takeFlowLock(lock);
  if (fd === null) return;
  const tmp = `${path}.tmp`;
  try {
    const keep = readFileSync(path, 'utf8').split('\n').filter((l) => l && isJsonLine(l)).slice(-FLOW_KEEP_LINES);
    writeFileSync(tmp, keep.join('\n'));
    renameSync(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* never written */ }
    debug(`flow rotate: ${e.message}`);
  } finally {
    closeSync(fd);
    try { unlinkSync(lock); } catch { /* already gone */ }
  }
}

// A rotation's rename that lands while another hook opens the file can fail that open with
// EPERM on Windows (#130): measured at 1 open in about 75,000 against a renaming process,
// with no lock involved. The window is that one instant, so the open is tried again. Only
// the open: a write that failed is never repeated, so no event can land twice.
const FLOW_OPEN_TRIES = 3;

function openFlowEvents(path) {
  for (let tries = 1; ; tries++) {
    try { return openSync(path, 'a'); } catch (e) {
      if (e.code !== 'EPERM' || tries >= FLOW_OPEN_TRIES) throw e;
    }
  }
}

function appendFlowLine(path, text) {
  const fd = openFlowEvents(path);
  try { writeSync(fd, text); } finally { closeSync(fd); }
}


// Runs after emit(), so it can never delay, change or suppress a decision, and its own
// catch keeps a full disk from reaching the fail-closed catch around main() (spec, Error
// cases). It never creates a directory: with no .claude/ the append throws ENOENT, which the
// catch swallows, so a missing directory costs no separate existence check per call.
function recordFlowEvent(payload, input, decision, passed, guard) {
  try {
    if (process.env.CC_FLOW_OFF === '1' || typeof payload.cwd !== 'string' || !payload.cwd) return;
    const path = join(payload.cwd, '.claude', '.flow-events.jsonl');
    const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
    if (size > FLOW_MAX_BYTES) rotateFlowEvents(path);
    // The newline LEADS the line: one O_APPEND write per event (spec M7: no torn line under
    // parallel appends) can only ever end a line, so a tail torn by a crash or a hand edit is
    // fenced off by the next event instead of fused with it, and no per-call read of the last
    // byte is needed. Readers skip blank lines; rotation drops the torn one.
    appendFlowLine(path, `\n${JSON.stringify(flowEvent(payload, input, decision, passed, guard))}`);
  } catch (e) { debug(`flow event: ${e.message}`); }
}

// Case B. Unparseable input is not "nothing to verify", it is "the verifier could not
// run", which is the condition that fails closed. CC_HOOK_ALLOW bypasses THIS denial only;
// it does not suppress, alter or bypass any guard's decision on input that parses.
function unreadable(why) {
  process.stderr.write(
    `pre-tool-use: ${why}; no guard could inspect this call. ` +
    'Set CC_HOOK_ALLOW=1 to allow calls whose payload this hook cannot read.\n'
  );
  if (process.env.CC_HOOK_ALLOW) return;
  emit(deny(
    `Pre-tool-use hook: ${why}, so no guard could inspect this call. ` +
    'Unreadable input fails closed. Set CC_HOOK_ALLOW=1 to override.'
  ));
}

function main() {
  let raw = '';
  try { raw = readFileSync(0, 'utf8'); }
  catch (e) { debug(`stdin read failed: ${e.message}`); }

  let payload;
  try { payload = JSON.parse(raw); }
  catch { return unreadable('stdin did not parse as JSON'); }

  // Parsed, so not Case B. Anything the table cannot route on is unfamiliar-but-valid,
  // and fail-closed is scoped to unparseable input, never to an additive payload change.
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    debug('payload is not a JSON object; allowing');
    return;
  }
  const name = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  const rawInput = payload.tool_input;
  const input = (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) ? rawInput : {};
  const guards = guardsFor(name, payload);
  if (!guards) { debug(`no guard registered for tool_name "${name}"; allowing`); return; }
  const passed = [];
  for (const guard of guards) {
    const decision = guard(input, payload);
    if (decision) {
      emit(decision);
      recordFlowEvent(payload, input, decision, passed, GUARD_NUMBER.get(guard));
      return;
    }
    passed.push(GUARD_NUMBER.get(guard));
  }
  if (warning) emit(null);
  recordFlowEvent(payload, input, null, passed, null);
}

try { main(); } catch (e) { unreadable(`the hook threw (${e && e.message})`); }
