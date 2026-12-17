#!/usr/bin/env node
// code-conductor guard adapter for the Codex CLI, BUG-094.
// The .codex/hooks.json bootstrap finds the project root from wherever Codex started
// and calls main() here. The root comes from THIS file's location, so the guard that
// runs is always the one next to the hooks.json that was found, never a path resolved
// against the working directory (which failed open when Codex started in a subdirectory).
// The project's unchanged .claude/hooks/pre-tool-use.mjs gets the call in the payload
// Claude Code sends (BUG-120): Codex's apply_patch, its collaboration tools and a
// subagent's agent_type are mapped to the names the guard knows, and every other call
// goes as received. Codex cannot ask, so an ask is answered as a deny. Fail closed:
// whenever the guard cannot give a trustworthy verdict, answer Claude's deny shape.
// Exits 0 on every path.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUARD_TIMEOUT_MS = 60000;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs');

const denyReply = (reason) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
});
const denyJson = (reason) => JSON.stringify(denyReply(reason));

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length > 0;
const realOr = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

// ── apply_patch (Guards 2 and 5) ───────────────────────────────────────────────
// The grammar is the OpenCode plugin's (FEAT-048); a test keeps MARKER identical to it.
// A patch path must stay inside the project. No `\`, no absolute form, and the resolved
// path must sit strictly below the project directory (the directory itself is refused).
// Containment is judged on the real path: the deepest existing ancestor is resolved, so a
// symlink or junction inside the project that points out of it is caught.
function confine(p, cwd) {
  if (p.includes('\\')) return { why: 'contains "\\"' };
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return { why: 'is absolute' };
  const root = realOr(ROOT);
  const real = realTarget(resolve(cwd, p));
  if (!real) return { why: 'has a link in its path that does not resolve' };
  if (!real.startsWith(root + sep)) return { why: 'resolves outside the project' };
  return { path: real };
}

// The real path of abs: its deepest existing ancestor resolved, plus the parts that do not
// exist yet. null when a part exists but cannot be resolved (a dangling link), so it fails closed.
function realTarget(abs) {
  for (let dir = abs; ; dir = dirname(dir)) {
    try { return join(realpathSync(dir), relative(dir, abs)); } catch {
      try { lstatSync(dir); return null; } catch { /* absent: try the parent */ }
    }
    if (dirname(dir) === dir) return null;
  }
}

// Exact, column-0 markers only. The path group admits no leading or trailing whitespace
// and cannot be empty, so every malformed marker fails the match and blocks the patch.
const MARKER = /^\*\*\* (?:(Begin Patch|End Patch|End of File)|(Add File|Update File|Delete File|Move to): (\S(?:.*\S)?))$/;

// Rust's str::trim, which Codex's parser uses, strips Unicode White_Space (U+0085 included);
// JS trim() does not strip U+0085 but does strip U+FEFF. Both sets count as leading space here.
const LEADING_SPACE = /^[\p{White_Space}\uFEFF]*/u;
const looksLikeMarker = (line) => line.replace(LEADING_SPACE, '').startsWith('***');
// Inside a file section only the hunk grammar is accepted: added, removed and context lines,
// @@ headers and empty lines. Anything else could be read as something else by Codex.
const HUNK_LINE = /^(?:[+\- ]|@@|$)/;

const patchDenied = (why) => ({ block: `code-conductor guard blocked "apply_patch": ${why}` });

// Returns { files: [{ kind, path, moveTo, added, removed }] } or { block }.
function parsePatch(text, cwd) {
  const files = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (looksLikeMarker(line)) {
      const m = MARKER.exec(line);
      if (!m) return patchDenied(`the patch has a \`***\` line that is not an exact marker: ${JSON.stringify(line)}`);
      if (m[1] === 'End Patch') cur = null;
      if (m[1]) continue;
      const where = confine(m[3], cwd);
      if (where.why) return patchDenied(`the patch path ${JSON.stringify(m[3])} ${where.why}`);
      if (m[2] === 'Move to') {
        if (!cur || cur.kind !== 'Update File' || cur.moveTo) return patchDenied('a "*** Move to:" must directly follow an "*** Update File:" section');
        cur.moveTo = where.path;
        continue;
      }
      cur = { kind: m[2], path: where.path, added: [], removed: [] };
      files.push(cur);
      continue;
    }
    if (!cur && line === '') continue;
    if (!cur) return patchDenied(`the patch has a line outside any file section: ${JSON.stringify(line)}`);
    if (!HUNK_LINE.test(line)) return patchDenied(`the patch has a line that is not part of a hunk: ${JSON.stringify(line)}`);
    if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return files.length ? { files } : patchDenied('the patch names no file');
}

// Add File is a Write, so Guard 2 sees an overwrite; Update and Delete are Edits. A move
// writes its target, so an existing target is an overwrite too.
function patchCalls(input, cwd) {
  if (!isText(input.command)) return patchDenied('argument "command" is missing or not a non-empty string');
  const parsed = parsePatch(input.command, cwd);
  if (parsed.block) return parsed;
  const calls = [];
  for (const f of parsed.files) {
    const added = f.added.join('\n');
    if (f.kind === 'Add File') calls.push(['Write', { file_path: f.path, content: added }]);
    else if (f.kind === 'Delete File') calls.push(['Edit', { file_path: f.path, old_string: '', new_string: '' }]);
    else calls.push(['Edit', { file_path: f.path, old_string: f.removed.join('\n'), new_string: added }]);
    if (f.moveTo) calls.push(['Write', { file_path: f.moveTo, content: added }]);
  }
  return { calls };
}

// ── Collaboration tools (Guard 6) and identity (Guards 5, 6, 7) ───────────────────
// Codex joins a tool's namespace and name (collaborationspawn_agent); the model catalogue
// decides which multi-agent version runs, so each name is matched with or without a namespace.
const COLLAB_TOOLS = {
  spawn_agent: 'Agent',
  send_message: 'SendMessage',
  followup_task: 'SendMessage',
  send_input: 'SendMessage',
  resume_agent: 'SendMessage',
};
// Any namespace counts, not only collaboration: multi_agent__spawn_agent is spawn_agent.
const bareName = (name) => Object.keys(COLLAB_TOOLS).find((bare) => name === bare || name.endsWith(bare));
// A tool name that sounds like multi-agent work but is not one the adapter knows.
const COLLAB_VERBS = /collab|agent|spawn|followup|send_input|send_message/i;

// The installer names the band agents conductor-<role>; the guard knows them by role. Any
// other name is namespaced, so a host agent named after a role is never taken for it (BUG-108).
const AGENT_PREFIX = 'conductor-';
const roleOf = (agent) => (agent.startsWith(AGENT_PREFIX) && agent.length > AGENT_PREFIX.length ? agent.slice(AGENT_PREFIX.length) : `codex:${agent}`);

function collabCall(name, input) {
  const bare = bareName(name);
  const tool = bare && COLLAB_TOOLS[bare];
  if (tool === 'Agent') {
    const subagent = isText(input.agent_type) ? roleOf(input.agent_type) : undefined;
    return ['Agent', { ...input, subagent_type: subagent, description: input.task_name, prompt: input.message }];
  }
  return tool ? [tool, { ...input }] : null;
}

// Returns { calls: [[tool_name, tool_input], ...] }, { block }, or { asIs: true }.
function mapCall(payload, isBandRole) {
  const name = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  const input = isPlainObject(payload.tool_input) ? payload.tool_input : {};
  if (name === 'apply_patch') return patchCalls(input, typeof payload.cwd === 'string' ? realOr(payload.cwd) : realOr(ROOT));
  const collab = collabCall(name, input);
  if (collab) return { calls: [collab] };
  if (COLLAB_VERBS.test(name) && isBandRole) {
    return { block: `code-conductor guard blocked "${name}": a band role may not use a collaboration tool the guard does not know` };
  }
  return { asIs: true };
}

// ── Running the guard ─────────────────────────────────────────────────────────────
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

const ASK_NOTE = '\n\nCodex cannot ask, so code-conductor denies this call instead of asking.';

// One guard run: { text } to print as is ('' allows), or { reply } when it was rewritten.
function judge(input) {
  const res = runGuard(input);
  const failed = `code-conductor guard could not run (${GUARD})`;
  if (res.error) return { reply: denyReply(`${failed}: ${res.error.message}`) };
  if (res.signal) return { reply: denyReply(`${failed}: killed by ${res.signal}`) };
  if (res.status !== 0) return { reply: denyReply(`${failed}: exit ${res.status}. ${(res.stderr || '').trim()}`.trim()) };
  if ((res.stdout || '').trim() === '') return { text: '' };
  let parsed;
  try { parsed = JSON.parse(res.stdout); } catch { parsed = undefined; }
  if (!isPlainObject(parsed)) return { reply: denyReply(`${failed}: output was not a JSON object`) };
  const hso = parsed.hookSpecificOutput;
  if (!isPlainObject(hso) || hso.permissionDecision !== 'ask') return { text: res.stdout, parsed };
  const reason = `${hso.permissionDecisionReason || 'the code-conductor guard asked'}${ASK_NOTE}`;
  return { reply: { ...parsed, hookSpecificOutput: { ...hso, permissionDecision: 'deny', permissionDecisionReason: reason } } };
}

const outputOf = (v) => (v.reply ? JSON.stringify(v.reply) : v.text);
const decisionOf = (v) => (v.reply ?? v.parsed)?.hookSpecificOutput?.permissionDecision;

// One guard run per call; the first deny decides. Warnings of passing calls are joined.
function judgeAll(payload, calls) {
  const warnings = [];
  for (const [tool_name, tool_input] of calls) {
    const v = judge(JSON.stringify({ ...payload, tool_name, tool_input }));
    if (calls.length === 1 || decisionOf(v) === 'deny') return outputOf(v);
    const msg = (v.reply ?? v.parsed)?.systemMessage;
    if (typeof msg === 'string' && msg) warnings.push(msg);
  }
  return warnings.length ? JSON.stringify({ systemMessage: warnings.join('\n') }) : '';
}

// Returns what to print: '' for allow, the guard's own text, or a deny.
function outputFor(input) {
  let payload;
  try { payload = JSON.parse(input); } catch (e) { return denyJson(`code-conductor guard could not read the Codex call: ${e.message}`); }
  if (!isPlainObject(payload)) return outputOf(judge(input));
  const hasAgent = payload.agent_type !== undefined && payload.agent_type !== null;
  if (hasAgent && !isText(payload.agent_type)) return denyJson('code-conductor guard could not identify the Codex subagent that made this call (agent_type is not a non-empty string), so the call is blocked');
  const who = hasAgent ? { agent_type: roleOf(payload.agent_type) } : {};
  const mapped = mapCall(payload, hasAgent && !who.agent_type.startsWith('codex:'));
  if (mapped.block) return denyJson(mapped.block);
  const sent = { ...payload, ...who };
  if (mapped.asIs) return outputOf(judge(hasAgent ? JSON.stringify(sent) : input));
  return judgeAll(sent, mapped.calls);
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
