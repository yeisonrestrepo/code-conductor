#!/usr/bin/env node
// code-conductor guard adapter for the Codex CLI, BUG-094, BUG-120, BUG-121, BUG-122.
// The .codex/hooks.json bootstrap finds the project root from wherever Codex started
// and calls main() here. The root comes from THIS file's location, so the guard that
// runs is always the one next to the hooks.json that was found, never a path resolved
// against the working directory (which failed open when Codex started in a subdirectory).
// The adapter maps Codex's patch and collaboration tools and its subagents' names onto the
// payloads Claude Code sends, and runs the project's unchanged .claude/hooks/pre-tool-use.mjs
// once per payload. Codex can only run or block a call, so every `ask` is answered as a deny
// (BUG-120). Codex has no read tool, so a plain shell read of one file is also judged as a Read,
// and every payload names its shell so the guard can run that shell's checks and texts (FEAT-090).
// Since FEAT-089 the band agents run on Codex, and the guard holds each conductor-<role> to its tool list.
// Fail closed: whenever the guard cannot give a trustworthy verdict, answer Claude's
// deny shape. Exits 0 on every path.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD_TIMEOUT_MS = 60000;
// Bounds the guard runs of one apply_patch call (at most two per section, a `Move to` adds the second),
// so an oversized patch is denied instead of outlasting the Codex hook timeout.
export const MAX_PATCH_SECTIONS = 100;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs');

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
const isText = (v) => typeof v === 'string' && v.length > 0;
const one = (tool_name, tool_input) => ({ payloads: [{ tool_name, tool_input }] });

// Codex cannot ask; the line tells the model a re-issue will not pass.
export const CODEX_ASK_LINE = 'code-conductor on Codex: this check asks on Claude Code, and Codex cannot ask, so the call is blocked';

// The keys of CONDUCTOR_ROLE_TOOLS in .claude/hooks/pre-tool-use.mjs, copied because the guard runs on
// import and cannot be imported. A test pins the two together.
const CONDUCTOR_ROLES = ['analyst', 'audit', 'code', 'define-review', 'docs', 'plan', 'proxy', 'qa', 'release', 'security', 'spec', 'test-writer', 'ux'];

// The installer names the band agents conductor-<role>; the guard knows them by role. Any
// other name is namespaced, so a host agent named after a role is never taken for it.
const AGENT_PREFIX = 'conductor-';
const agentName = (name) => (name.startsWith(AGENT_PREFIX) && name.length > AGENT_PREFIX.length ? name.slice(AGENT_PREFIX.length) : `codex:${name}`);

function readCall(text) {
  let call;
  try { call = JSON.parse(text); } catch (e) { return { deny: `code-conductor guard could not read the Codex call: ${e.message}` }; }
  if (!isPlainObject(call)) return { deny: 'code-conductor guard could not read the Codex call: it is not a JSON object' };
  return { call };
}

// A call is a subagent's when it carries agent_type or agent_id; null counts as absent, as
// the guard reads agent_type == null as the main session.
function callerOf(call) {
  const { agent_type: type, agent_id: id } = call;
  if (type == null && id == null) return {};
  if (isText(type)) return { agentType: agentName(type) };
  return { deny: 'code-conductor on Codex: the call names no agent_type the guard can attribute to a role, so it is blocked' };
}

// ---- apply_patch: a copy of the OpenCode plugin's strict grammar (conductor-guard.js) ----
const blocked = (why) => ({ deny: `code-conductor guard blocked "apply_patch": ${why}` });
const tooManySections = (n) => blocked(`the patch has ${n} file sections, more than the ${MAX_PATCH_SECTIONS} this guard checks in one call; split it into smaller patches`);
const realpathOr = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

// A patch path is relative to the call's cwd and must land strictly below the project root.
// Absolute paths are refused even inside the project, so the grammar stays strict.
function confine(p, cwd) {
  if (p.includes('\\')) return { why: 'contains "\\"' };
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || isAbsolute(p)) {
    return { why: `is absolute; use a path relative to the working directory (${cwd})` };
  }
  const root = realpathOr(ROOT) + sep;
  if (!resolve(realpathOr(cwd), p).startsWith(root)) return { why: 'resolves outside the project' };
  return { path: resolve(cwd, p) };
}

// Exact, column-0 markers only. The path group admits no leading or trailing whitespace
// and cannot be empty, so every malformed marker fails the match and blocks the patch.
const MARKER = /^\*\*\* (?:(Begin Patch|End Patch|End of File)|(Add File|Update File|Delete File|Move to): (\S(?:.*\S)?))$/;

function readMarker(line, cwd, cur) {
  const m = MARKER.exec(line);
  if (!m) return blocked(`the patch has a \`***\` line that is not an exact marker: ${JSON.stringify(line)}`);
  if (m[1]) return {};
  const where = confine(m[3], cwd);
  if (where.why) return blocked(`the patch path ${JSON.stringify(m[3])} ${where.why}`);
  if (m[2] !== 'Move to') return { section: { kind: m[2], path: where.path, added: [], removed: [] } };
  if (!cur || cur.kind !== 'Update File' || cur.moveTo) return blocked('a "*** Move to:" must directly follow an "*** Update File:" section');
  cur.moveTo = where.path;
  return {};
}

function parseSections(text, cwd) {
  const files = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    // Unicode whitespace (NEL included) before `***` must reach the strict marker check: Codex's parser trims it.
    if (!/^\p{White_Space}*\*\*\*/u.test(line)) {
      if (line.startsWith('+') && cur) cur.added.push(line.slice(1));
      else if (line.startsWith('-') && cur) cur.removed.push(line.slice(1));
      continue;
    }
    const step = readMarker(line, cwd, cur);
    if (step.deny) return step;
    if (step.section) { cur = step.section; files.push(cur); }
  }
  return files.length ? { files } : blocked('the patch names no file');
}

function sectionPayloads(f) {
  const added = f.added.join('\n');
  const out = [];
  if (f.kind === 'Add File') out.push({ tool_name: 'Write', tool_input: { file_path: f.path, content: added } });
  else if (f.kind === 'Delete File') out.push({ tool_name: 'Edit', tool_input: { file_path: f.path, old_string: '', new_string: '' } });
  else out.push({ tool_name: 'Edit', tool_input: { file_path: f.path, old_string: f.removed.join('\n'), new_string: added } });
  // A move writes the target, so Guard 2 sees an existing target as an overwrite.
  if (f.moveTo) out.push({ tool_name: 'Write', tool_input: { file_path: f.moveTo, content: added } });
  return out;
}

function patchCall(input, cwd) {
  if (!isText(input.command)) return blocked('argument "command" is missing or not a non-empty string');
  if (!isText(cwd) || !isAbsolute(cwd)) return blocked("the call's cwd is missing or not an absolute path, so the patch paths cannot be resolved");
  const parsed = parseSections(input.command, cwd);
  if (parsed.deny) return parsed;
  if (parsed.files.length > MAX_PATCH_SECTIONS) return tooManySections(parsed.files.length);
  return { payloads: parsed.files.flatMap(sectionPayloads), patch: true };
}

// ---- collaboration tools ----
const COLLAB_PREFIXES = ['collaboration', 'multi_agent_v1'];
const MESSAGE_TOOLS = ['send_message', 'followup_task', 'send_input'];

function collabBase(toolName) {
  const prefix = COLLAB_PREFIXES.find((p) => toolName.startsWith(p));
  return prefix ? { base: toolName.slice(prefix.length), prefixed: true } : { base: toolName, prefixed: false };
}

// spawn_agent without an agent_type is a valid Codex call: the default agent.
function spawnCall(input) {
  const type = input.agent_type;
  if (type != null && !isText(type)) return { deny: "code-conductor on Codex: spawn_agent's agent_type must be a non-empty string" };
  const subagent_type = type == null ? 'codex:default' : agentName(type);
  return one('Agent', { subagent_type, description: input.task_name, prompt: input.message });
}

// A collaboration tool the guard does not map is denied for a conductor role and passes for the
// rest, so tools Codex adds later are not taken from the main session.
function unmappedCollab(call, caller) {
  if (CONDUCTOR_ROLES.includes(caller.agentType)) {
    return { deny: `code-conductor on Codex: "${call.tool_name}" is a collaboration tool the guard does not map, and the conductor role ${caller.agentType} cannot call it` };
  }
  return one(call.tool_name, call.tool_input);
}

// ---- shell reads (FEAT-090) ----
// Windows means PowerShell; everything else is taken as a Unix shell. Read in one place and passed
// down, so a test can force either shell on any OS.
export const shellOf = (platform) => (platform === 'win32' ? 'powershell' : 'posix');

// Characters that make a command more than one plain read. Checked over the whole text, quoted
// parts included, so every doubtful case is a miss: a miss falls back to Guard 3 alone.
const NOT_PLAIN = { posix: /[;&|<>\n\r`$(){}*?[\\]/, powershell: /[;&|<>\n\r`$(){}*?[]/ };
const TOKEN = /\s*(?:'([^']*)'|"([^"]*)"|([^\s'"]+))(?=\s|$)/y;
const COUNT = /^[1-9][0-9]*$/;
// PowerShell's argument mode reads a bare word shaped like a number literal as that number, so `gc 0x10`
// opens the file 16. The union of the literal forms of Windows PowerShell 5.1 and PowerShell 7 (BUG-122).
const PS_NUMBER = /^[+-]?(?:0x[0-9a-f]+|0b[01]+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?)(?:[dlnsuy]|u[lsy]|lu)?(?:[kmgtp]b)?$/i;

// `bare` says per word whether it was written unquoted; only PowerShell's file operand cares.
export function shellTokens(command, shell) {
  const text = command.trim();
  if (text === '' || NOT_PLAIN[shell].test(text)) return null;
  const re = new RegExp(TOKEN.source, 'y');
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

const isOperand = (t) => t !== undefined && !t.startsWith('-');

function countOption(opts) {
  if (opts.length === 2) return opts[0] === '-n' && COUNT.test(opts[1]) ? Number(opts[1]) : null;
  const m = opts.length === 1 ? /^(?:-n|-|--lines=)([1-9][0-9]*)$/.exec(opts[0]) : null;
  return m ? Number(m[1]) : null;
}

function headTailRead(rest) {
  const file = rest[rest.length - 1];
  if (!isOperand(file)) return null;
  const opts = rest.slice(0, -1);
  const limit = opts.length === 0 ? 10 : countOption(opts);
  return limit === null ? null : { token: file, limit };
}

// Only a closed range: an open end would be counted as the whole file by Guard 1.
function sedRead(tokens) {
  const [, flag, script, file] = tokens;
  const m = /^([1-9][0-9]*)(?:,([1-9][0-9]*))?p$/.exec(script ?? '');
  if (tokens.length !== 4 || flag !== '-n' || !m || !isOperand(file)) return null;
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  return to < from ? null : { token: file, offset: from, limit: to - from + 1 };
}

export function posixRead(tokens) {
  const [name, ...rest] = tokens;
  if (name === 'sed') return sedRead(tokens);
  if (name === 'head' || name === 'tail') return headTailRead(rest);
  const file = rest[rest.length - 1];
  if (!isOperand(file)) return null;
  if (name === 'cat') return rest.slice(0, -1).every((o) => /^-[A-Za-z]+$/.test(o)) ? { token: file } : null;
  return (name === 'less' || name === 'more') && rest.length === 1 ? { token: file } : null;
}

const PS_READER_NAMES = ['get-content', 'gc', 'cat', 'type'];
const PS_LIMIT_PARAMS = ['-totalcount', '-head', '-first', '-tail', '-last'];

function setOnce(read, key, value) {
  if (read[key] !== undefined) return false;
  read[key] = value;
  return true;
}

// A bare file operand shaped like a number is a number to PowerShell and opens another file (BUG-122).
const psFile = (read, token, bare) => !(bare && PS_NUMBER.test(token)) && setOnce(read, 'token', token);

// Tokens consumed by one parameter or positional, or null when it is not a form we recognise.
function psStep(read, tokens, bare, i) {
  const token = tokens[i];
  const next = tokens[i + 1];
  if (!token.startsWith('-')) return psFile(read, token, bare[i]) ? 1 : null;
  const name = token.toLowerCase();
  if (name === '-raw') return 1;
  if (name === '-encoding') return next === undefined ? null : 2;
  if (name === '-path' || name === '-literalpath') return isOperand(next) && psFile(read, next, bare[i + 1]) ? 2 : null;
  if (PS_LIMIT_PARAMS.includes(name)) return COUNT.test(next ?? '') && setOnce(read, 'limit', Number(next)) ? 2 : null;
  return null;
}

// Parameter abbreviations are not recognised: the entry prefers a miss to a wrong guess.
export function psRead(tokens, bare) {
  if (!PS_READER_NAMES.includes(tokens[0].toLowerCase())) return null;
  const read = {};
  for (let i = 1; i < tokens.length;) {
    const used = psStep(read, tokens, bare, i);
    if (used === null) return null;
    i += used;
  }
  return read.token === undefined ? null : read;
}

export function shellRead(command, shell) {
  const lexed = shellTokens(command, shell);
  if (!lexed) return null;
  return shell === 'powershell' ? psRead(lexed.tokens, lexed.bare) : posixRead(lexed.tokens);
}

// Tokenizing follows the shell, resolving follows the host, so a forced shell still finds the
// file the test built with the host's join.
export const readPath = (token, shell, cwd) => resolve(cwd, shell === 'powershell' ? token.replace(/\\/g, '/') : token);

// The Bash payload goes first, so Guard 7 still denies a role without a shell before anything
// else; the Read follows. A call with no usable cwd cannot be attributed to a file: a miss.
function shellCall(call, shell) {
  const bash = { tool_name: call.tool_name, tool_input: call.tool_input };
  const input = call.tool_input;
  if (!isPlainObject(input) || typeof input.command !== 'string') return { payloads: [bash] };
  if (!isText(call.cwd) || !isAbsolute(call.cwd)) return { payloads: [bash] };
  const read = shellRead(input.command, shell);
  if (!read) return { payloads: [bash] };
  const { token, ...range } = read;
  const tool_input = { file_path: readPath(token, shell, call.cwd), ...range };
  return { payloads: [bash, { tool_name: 'Read', tool_input }] };
}

function mapCall(call, caller, shell) {
  const tool = call.tool_name;
  const input = isPlainObject(call.tool_input) ? call.tool_input : {};
  if (tool === 'apply_patch') return patchCall(input, call.cwd);
  if (tool === 'Bash') return shellCall(call, shell);
  const { base, prefixed } = collabBase(typeof tool === 'string' ? tool : '');
  if (base === 'spawn_agent') return spawnCall(input);
  if (MESSAGE_TOOLS.includes(base)) return one('SendMessage', input);
  if (prefixed) return unmappedCollab(call, caller);
  return one(tool, call.tool_input);
}

// conductor_shell is always the adapter's own: a value the call carried is overwritten.
function fullPayload(call, mapped, caller, shell) {
  const payload = { ...call, ...mapped, conductor_shell: shell };
  if (caller.agentType === undefined) delete payload.agent_type;
  else payload.agent_type = caller.agentType;
  return payload;
}

// One guard run. Returns { fail } (a deny JSON), { decision, reason, stdout } for a deny or
// an ask, or { stdout } when the call passes.
function judge(payload) {
  const res = runGuard(JSON.stringify(payload));
  const failed = `code-conductor guard could not run (${GUARD})`;
  if (res.error) return { fail: denyJson(`${failed}: ${res.error.message}`) };
  if (res.signal) return { fail: denyJson(`${failed}: killed by ${res.signal}`) };
  if (res.status !== 0) return { fail: denyJson(`${failed}: exit ${res.status}. ${(res.stderr || '').trim()}`.trim()) };
  if ((res.stdout || '').trim() === '') return { stdout: '' };
  let parsed;
  try { parsed = JSON.parse(res.stdout); } catch { parsed = undefined; }
  if (!isPlainObject(parsed)) return { fail: denyJson(`${failed}: output was not a JSON object`) };
  const out = parsed.hookSpecificOutput || {};
  if (out.permissionDecision !== 'deny' && out.permissionDecision !== 'ask') return { stdout: res.stdout };
  return { decision: out.permissionDecision, reason: String(out.permissionDecisionReason ?? ''), stdout: res.stdout };
}

// A shell denial is the guard's own text; only a multi-file patch says which file blocked it.
function blockedAnswer(verdict, payload, prefixed) {
  if (verdict.decision === 'deny' && !prefixed) return verdict.stdout;
  const reason = verdict.decision === 'ask' ? `${verdict.reason}\n${CODEX_ASK_LINE}` : verdict.reason;
  if (!prefixed) return denyJson(reason);
  return denyJson(`code-conductor on Codex: the patch is blocked at ${payload.tool_input.file_path}:\n${reason}`);
}

// Returns what to print: '' for allow, the guard's own text, or a deny.
export function outputFor(text, platform) {
  const read = readCall(text);
  if (read.deny) return denyJson(read.deny);
  const caller = callerOf(read.call);
  if (caller.deny) return denyJson(caller.deny);
  const shell = shellOf(platform);
  const mapped = mapCall(read.call, caller, shell);
  if (mapped.deny) return denyJson(mapped.deny);
  const payloads = mapped.payloads.map((p) => fullPayload(read.call, p, caller, shell));
  const prefixed = Boolean(mapped.patch) && payloads.length > 1;
  let first = '';
  for (const [i, payload] of payloads.entries()) {
    const verdict = judge(payload);
    if (verdict.fail) return verdict.fail;
    if (verdict.decision) return blockedAnswer(verdict, payload, prefixed);
    if (i === 0) first = verdict.stdout;
  }
  return prefixed ? '' : first;
}

export function main() {
  let output;
  try {
    output = outputFor(readFileSync(0, 'utf8'), process.platform);
  } catch (e) {
    output = denyJson(`code-conductor guard could not read the Codex call: ${e.message}`);
  }
  if (output) process.stdout.write(output);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
