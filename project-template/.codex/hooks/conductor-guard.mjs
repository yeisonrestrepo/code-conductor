#!/usr/bin/env node
// code-conductor guard adapter for the Codex CLI, BUG-094, BUG-120.
// The .codex/hooks.json bootstrap finds the project root from wherever Codex started
// and calls main() here. The root comes from THIS file's location, so the guard that
// runs is always the one next to the hooks.json that was found, never a path resolved
// against the working directory (which failed open when Codex started in a subdirectory).
// The adapter maps Codex's patch and collaboration tools and its subagents' names onto the
// payloads Claude Code sends, and runs the project's unchanged .claude/hooks/pre-tool-use.mjs
// once per payload. Codex can only run or block a call, so every `ask` is answered as a deny
// (BUG-120). Fail closed: whenever the guard cannot give a trustworthy verdict, answer Claude's
// deny shape. Exits 0 on every path.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD_TIMEOUT_MS = 60000;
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

// Copy of BAND_ROLES in .claude/hooks/pre-tool-use.mjs: the guard runs on import, so it
// cannot be imported. A test pins the two lists together.
const BAND_ROLES = ['spec', 'plan', 'code', 'audit', 'qa', 'security', 'docs', 'release', 'test-writer', 'analyst', 'ux'];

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
  return parsed.deny ? parsed : { payloads: parsed.files.flatMap(sectionPayloads) };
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

// A collaboration tool the guard does not map is denied for a band role and passes for the
// rest, so tools Codex adds later are not taken from the main session.
function unmappedCollab(call, caller) {
  if (BAND_ROLES.includes(caller.agentType)) {
    return { deny: `code-conductor on Codex: "${call.tool_name}" is a collaboration tool the guard does not map, and the band role ${caller.agentType} cannot call it` };
  }
  return one(call.tool_name, call.tool_input);
}

function mapCall(call, caller) {
  const tool = call.tool_name;
  const input = isPlainObject(call.tool_input) ? call.tool_input : {};
  if (tool === 'apply_patch') return patchCall(input, call.cwd);
  const { base, prefixed } = collabBase(typeof tool === 'string' ? tool : '');
  if (base === 'spawn_agent') return spawnCall(input);
  if (MESSAGE_TOOLS.includes(base)) return one('SendMessage', input);
  if (prefixed) return unmappedCollab(call, caller);
  return one(tool, call.tool_input);
}

function fullPayload(call, mapped, caller) {
  const payload = { ...call, ...mapped };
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

function blockedAnswer(verdict, payload, count) {
  if (verdict.decision === 'deny' && count === 1) return verdict.stdout;
  const reason = verdict.decision === 'ask' ? `${verdict.reason}\n${CODEX_ASK_LINE}` : verdict.reason;
  if (count === 1) return denyJson(reason);
  return denyJson(`code-conductor on Codex: the patch is blocked at ${payload.tool_input.file_path}:\n${reason}`);
}

// Returns what to print: '' for allow, the guard's own text, or a deny.
function outputFor(text) {
  const read = readCall(text);
  if (read.deny) return denyJson(read.deny);
  const caller = callerOf(read.call);
  if (caller.deny) return denyJson(caller.deny);
  const mapped = mapCall(read.call, caller);
  if (mapped.deny) return denyJson(mapped.deny);
  const payloads = mapped.payloads.map((p) => fullPayload(read.call, p, caller));
  let passed = '';
  for (const payload of payloads) {
    const verdict = judge(payload);
    if (verdict.fail) return verdict.fail;
    if (verdict.decision) return blockedAnswer(verdict, payload, payloads.length);
    passed = verdict.stdout;
  }
  return payloads.length === 1 ? passed : '';
}

export function main() {
  let output;
  try {
    output = outputFor(readFileSync(0, 'utf8'));
  } catch (e) {
    output = denyJson(`code-conductor guard could not read the Codex call: ${e.message}`);
  }
  if (output) process.stdout.write(output);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
