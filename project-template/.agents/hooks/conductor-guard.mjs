#!/usr/bin/env node
// code-conductor guard for the Antigravity CLI (agy), FEAT-048.
// agy runs this on every PreToolUse with its payload on stdin. It maps the call to
// Claude Code's {tool_name, tool_input} shape, runs the project's unchanged
// .claude/hooks/pre-tool-use.mjs, and turns a deny or ask into agy's block reply.
// Fail closed: an unmapped tool, a malformed argument or a guard that did not run blocks.
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// agy allows the call when this hook times out, so the deny must be out before that. hooks.json gives the
// hook 60 s; this also fits the 30 s agy applies without one. The rest is for Node to start and for
// reading transcripts (#613).
const GUARD_TIMEOUT_MS = 20000;
// agy runs hooks from <project>/.agents/, so the root comes from this file's location.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUARD = join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs');

const isText = (v) => typeof v === 'string' && v.length > 0;
const one = (tool_name, tool_input) => ({ payload: { tool_name, tool_input } });
// A tool that touches no project file and runs no command: nothing for the guard to inspect.
const pass = () => ({ allow: true });
const badArg = (tool, name, want) => ({ block: `code-conductor guard blocked the Antigravity tool "${tool}": argument "${name}" must be ${want}` });
const uncovered = (tool) => `code-conductor guard does not cover the Antigravity tool "${tool}"; it is blocked until the guard maps it`;

// toolSummary is free text every agy tool may carry.
const unknownArgs = (a, known) => Object.keys(a).filter((k) => a[k] !== undefined && !known.has(k)).sort();
const notCovered = (tool, names) => ({ block: `code-conductor guard blocked the Antigravity tool "${tool}": ${names.length === 1 ? 'argument' : 'arguments'} ${names.map((k) => `"${k}"`).join(', ')} not covered by the guard` });

function runCommand(a, tool) {
  if (typeof a.CommandLine !== 'string') return badArg(tool, 'CommandLine', 'a string');
  return one('Bash', { command: a.CommandLine });
}

// Appending keeps the file's content, so it is an edit to the guard. Anything else may replace the
// file, and Guard 2 judges it as a write.
function writeFile(a, tool) {
  if (!isText(a.Path)) return badArg(tool, 'Path', 'a non-empty string');
  if (a.Append === true && a.Overwrite !== true) return one('Edit', { file_path: a.Path, old_string: '', new_string: a.Content });
  return one('Write', { file_path: a.Path, content: a.Content });
}

// One call may carry several edits, all to the same file.
function editFile(a, tool) {
  if (!isText(a.Path)) return badArg(tool, 'Path', 'a non-empty string');
  if (a.Edits === undefined) return one('Edit', { file_path: a.Path, old_string: a.Target, new_string: a.Replacement });
  if (!Array.isArray(a.Edits)) return badArg(tool, 'Edits', 'a list');
  const joined = (key) => a.Edits.map((e) => (e && typeof e[key] === 'string' ? e[key] : '')).join('\n');
  return one('Edit', { file_path: a.Path, old_string: joined('Target'), new_string: joined('Replacement') });
}

// StartLine/EndLine are 1-based and inclusive; the guard's Read takes offset and limit.
function readFile(a, tool) {
  if (!isText(a.Path)) return badArg(tool, 'Path', 'a non-empty string');
  const input = { file_path: a.Path };
  if (Number.isInteger(a.StartLine)) input.offset = a.StartLine;
  if (Number.isInteger(a.StartLine) && Number.isInteger(a.EndLine)) input.limit = a.EndLine - a.StartLine + 1;
  return one('Read', input);
}

// The installer names the band agents conductor-<role>; the guard knows them by role.
const AGENT_PREFIX = 'conductor-';
// Only a conductor- name is a band role. A host agent's name keeps a marker, so a host agent
// called `docs` is never taken for the docs role.
const roleOf = (type) => (type.startsWith(AGENT_PREFIX) ? type.slice(AGENT_PREFIX.length) : `agy:${type}`);

// Sent as Claude Code's Agent call, so Guard 6 sees a subagent dispatching (R7).
function invokeSubagent(a, tool) {
  if (!isText(a.TypeName)) return badArg(tool, 'TypeName', 'a non-empty string');
  if (!isText(a.Prompt)) return badArg(tool, 'Prompt', 'a non-empty string');
  // Another workspace is a copy the envelope's scope was not written for; another model is not covered yet.
  for (const key of ['Model', 'Workspace']) if (a[key] !== undefined && a[key] !== 'inherit') return badArg(tool, key, '"inherit"');
  return one('Agent', { subagent_type: roleOf(a.TypeName), description: a.Role, prompt: a.Prompt });
}

// The role is read from the name, so an agent defined as conductor-code would pass for the shipped one.
function defineSubagent(a, tool) {
  if (!isText(a.Name)) return badArg(tool, 'Name', 'a non-empty string');
  if (a.Name.trim().toLowerCase().startsWith(AGENT_PREFIX)) return badArg(tool, 'Name', `a name that does not start with "${AGENT_PREFIX}", which marks a band agent`);
  return one('Agent', { subagent_type: roleOf(a.Name), description: a.Description, prompt: a.SystemPrompt });
}

const isArgs = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function callMcpTool(a, tool) {
  if (!isText(a.ServerName)) return badArg(tool, 'ServerName', 'a non-empty string');
  if (!isText(a.ToolName)) return badArg(tool, 'ToolName', 'a non-empty string');
  if (a.Arguments !== undefined && !isArgs(a.Arguments)) return badArg(tool, 'Arguments', 'an object');
  return one(`mcp__${a.ServerName}__${a.ToolName}`, a.Arguments ?? {});
}

// send_input types into a running process, where no guard can read what it runs.
const TASK_ACTIONS = ['list', 'status', 'kill'];
const manageTask = (a, tool) => (TASK_ACTIONS.includes(a.Action) ? pass() : badArg(tool, 'Action', `one of ${TASK_ACTIONS.join(', ')}; the guard cannot inspect input sent to a running task`));

const refuse = (why) => (_a, tool) => ({ block: `code-conductor guard blocked the Antigravity tool "${tool}": ${why}` });

function sendMessage(a, tool) {
  if (!isText(a.Recipient)) return badArg(tool, 'Recipient', 'a non-empty string');
  if (typeof a.Message !== 'string') return badArg(tool, 'Message', 'a string');
  return one('SendMessage', { to: a.Recipient, message: a.Message });
}

// Tools and arguments as agy 1.6.4 offers them (FEAT-097). An argument outside a tool's list may change what runs or
// which file is touched (a working directory, a sandbox switch, a path alias), so the call blocks until the
// guard learns it (BUG-071 rule, extended to every mapped tool by BUG-093).
const known = (...names) => new Set([...names, 'toolSummary']);
const MAPPED = {
  run_command: { args: known('CommandLine', 'WaitMsBeforeAsync', 'NotificationTimeoutSeconds', 'BypassSandbox', 'IsDaemon'), map: runCommand },
  read_file: { args: known('Path', 'StartLine', 'EndLine', 'ByteOffset', 'AudioOptions', 'DocumentOptions', 'ImageOptions', 'SpreadsheetOptions', 'VideoOptions'), map: readFile },
  write_file: { args: known('Path', 'Content', 'Append', 'Overwrite', 'ArtifactMetadata'), map: writeFile },
  edit_file: { args: known('Path', 'Target', 'Replacement', 'Edits', 'ArtifactMetadata'), map: editFile },
  invoke_subagent: { args: known('TypeName', 'Role', 'Prompt', 'Model', 'Workspace'), map: invokeSubagent },
  define_subagent: { args: known('Name', 'Description', 'SystemPrompt', 'EnableMCPTools', 'EnableSubagentTools', 'EnableWriteTools'), map: defineSubagent },
  send_message: { args: known('Recipient', 'Message'), map: sendMessage },
  call_mcp_tool: { args: known('ServerName', 'ToolName', 'Arguments'), map: callMcpTool },
  manage_task: { args: known('Action', 'TaskId', 'Input'), map: manageTask },
  list_resources: { args: known('ServerName'), map: pass },
  read_resource: { args: known('ServerName', 'Uri'), map: pass },
  search_web: { args: known('query', 'domain'), map: pass },
  ask_question: { args: known('questions'), map: pass },
  update_steps: { args: known('steps'), map: pass },
  schedule: { args: known('Prompt', 'DurationSeconds', 'CronExpression', 'ExactTiming', 'IsDaemon', 'MaxIterations', 'TimerCondition'), map: pass },
  manage_subagents: { args: known('Action', 'ConversationIds'), map: pass },
  run_workflow: { map: refuse('its script runs agents and commands the guard never sees') },
  swarm: { map: refuse('its workers are not started with invoke_subagent, so the guard cannot tell which agent each one is') },
};

// An MCP tool agy loads up front is a tool of its own, mcp_<server>_<tool>, with that tool's arguments. /browser
// works this way (mcp_chrome_devtools_new_page). The name does not say where the server ends.
const EAGER_MCP = /^mcp_(?=.)/;

// FEAT-048 slice 9: agy gives a subagent its own conversation and hands no hook its type, so the
// role comes from the transcripts agy writes at <brain>/<id>/.system_generated/logs/. A subagent's
// transcript opens with its parent's message, and the parent's holds the invoke_subagent call.
// Anything that does not read as measured on 1.5.18 blocks rather than guess a role.
const MAX_HOPS = 32;
const OPENING = /\n\[Message\] timestamp=\S+ sender=([A-Za-z0-9-]+) priority=\S+ content=([\s\S]*)\n<\/SYSTEM_MESSAGE>$/;
const unidentified = (id, why) => `code-conductor guard could not identify the Antigravity conversation ${id}: ${why}`;
const transcriptOf = (brain, id) => join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl');
const HEAD_BYTES = 65536;

// agy appends to a transcript while other calls run, so a last line without its newline may be
// half written and is skipped. Every complete line must parse.
function parseSteps(text) {
  const lines = text.split('\n');
  if (!text.endsWith('\n')) lines.pop();
  return lines.filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
}

const readSteps = (path) => parseSteps(readFileSync(path, 'utf8'));

// The opening sits in the first few steps, so a long transcript is not read whole for it. A
// first step longer than the head (a pasted prompt) falls back to the whole file.
function readHeadSteps(path) {
  const fd = openSync(path, 'r');
  let bytes;
  const buf = Buffer.alloc(HEAD_BYTES);
  try {
    bytes = readSync(fd, buf, 0, HEAD_BYTES, 0);
  } finally {
    closeSync(fd);
  }
  if (bytes < HEAD_BYTES) return parseSteps(buf.toString('utf8', 0, bytes));
  const cut = buf.lastIndexOf(0x0a);
  return cut < 0 ? readSteps(path) : parseSteps(buf.toString('utf8', 0, cut + 1));
}

const firstOwnStep = (steps) => steps.find((s) => s && s.source !== 'SYSTEM_SDK');

// null for a main conversation, which opens with the user's input. Steps agy's SDK writes, such
// as the PreInvocation adapter's system message, can come first and are skipped; any other
// opening is unknown, and an unknown opening must never pass for the main session.
function openingMessage(brain, id) {
  const path = transcriptOf(brain, id);
  // The head can end on the SDK's own steps when the message after them is longer than the head.
  const first =firstOwnStep(readHeadSteps(path)) || firstOwnStep(readSteps(path));
  if (first && first.type === 'USER_INPUT') return null;
  const match = first && first.type === 'SYSTEM_MESSAGE' && typeof first.content === 'string' ? OPENING.exec(first.content) : null;
  if (!match) throw new Error("its transcript opens with neither the user's input nor a parent's message");
  return { parent: match[1], prompt: match[2] };
}

function dispatchedTypes(brain, parent, prompt) {
  const types = new Set();
  for (const step of readSteps(transcriptOf(brain, parent))) {
    for (const call of Array.isArray(step.tool_calls) ? step.tool_calls : []) {
      const args = call && call.name === 'invoke_subagent' ? call.args : null;
      if (args && args.Prompt === prompt && isText(args.TypeName)) types.add(args.TypeName);
    }
  }
  return [...types].sort();
}

// Claude Code keys a subagent's calls on the main session's id, and Guard 6 binds a run to it.
function rootOf(brain, id) {
  let current = id;
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const opening = openingMessage(brain, current);
    if (!opening) return current;
    current = opening.parent;
  }
  throw new Error(`it has more than ${MAX_HOPS} parents`);
}

function identifyIn(brain, id) {
  const opening = openingMessage(brain, id);
  if (!opening) return { who: { session_id: id } };
  const types = dispatchedTypes(brain, opening.parent, opening.prompt);
  if (types.length !== 1) {
    throw new Error(types.length ? `its prompt was dispatched as ${types.join(', ')}` : `its parent ${opening.parent} has no invoke_subagent call with its prompt`);
  }
  return { who: { session_id: rootOf(brain, opening.parent), agent_type: roleOf(types[0]) }, parent: opening.parent };
}

// agy 1.5.18 sends every call with both fields; a call without them cannot be identified.
export function identify(event) {
  const id = event.conversationId;
  if (!isText(id) || !isText(event.transcriptPath)) return { block: unidentified(String(id), 'the call has no conversationId or transcriptPath') };
  const folder = dirname(dirname(dirname(event.transcriptPath)));
  if (basename(folder) !== id) return { block: unidentified(id, `its transcript ${event.transcriptPath} is not in its own folder`) };
  try {
    return identifyIn(dirname(folder), id);
  } catch (e) {
    return { block: unidentified(id, e.message) };
  }
}

// A subagent hands its report back with send_message to its parent; nothing else carries it.
const isReport = (call, parent) => call.name === 'send_message' && isText(parent) && call.args.Recipient === parent;

// Guard 6 R7 denies a band agent's dispatch only during a run; this denies it always. A child a band
// agent dispatched is not a band role, so Guards 5 and 7 would never apply to it, and the role
// could reach past its envelope through it. The tool mask alone is not trusted to stop that.
const DISPATCH_TOOLS = new Set(['invoke_subagent', 'define_subagent', 'send_message']);
// agy 1.6.4 hands every plugin agent the project's MCP servers and manage_task, whatever its tools list says, so
// what a band agent may call is decided here. The search server ships in our plugin; agy names it <plugin>_<server>.
const BAND_TOOLS = new Set(['run_command', 'read_file', 'write_file', 'edit_file', 'manage_task']);
const SEARCH_SERVER = 'code-conductor_search';
const SEARCH_TOOLS = ['grep', 'glob'];
const isSearch = (call) => call.name === 'call_mcp_tool' && call.args.ServerName === SEARCH_SERVER && SEARCH_TOOLS.includes(call.args.ToolName);
const isBandRole = (who) => isText(who.agent_type) && !who.agent_type.startsWith('agy:');
const bandDispatch = (tool, role) => `code-conductor guard blocked the Antigravity tool "${tool}": band agent ${role} may only report to its parent, never dispatch or message another agent`;

function bandDenial(call, role) {
  if (DISPATCH_TOOLS.has(call.name)) return bandDispatch(call.name, role);
  if (BAND_TOOLS.has(call.name) || isSearch(call)) return null;
  return `code-conductor guard blocked the Antigravity tool "${call.name}": band agent ${role} may use only its own tools and the ${SEARCH_SERVER} server's ${SEARCH_TOOLS.join(' and ')}`;
}

export function mapToolCall(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return { block: 'code-conductor guard blocked an Antigravity call with no toolCall' };
  const tool = String(toolCall.name);
  const args = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};
  if (EAGER_MCP.test(tool)) return one(tool.replace(EAGER_MCP, 'mcp__'), args);
  if (!Object.hasOwn(MAPPED, tool)) return { block: uncovered(tool) };
  const row = MAPPED[tool];
  const unknown = row.args ? unknownArgs(args, row.args) : [];
  if (unknown.length > 0) return notCovered(tool, unknown);
  return row.map(args, tool);
}

// Mirrors readDecision in the OpenCode plugin: nothing allows, deny and ask block.
function readDecision(res) {
  const failed = `code-conductor guard could not run (${GUARD})`;
  if (res.error) return `${failed}: ${res.error.message}`;
  if (res.status !== 0) return `${failed}: exit ${res.status}. ${(res.stderr || '').trim()}`.trim();
  const out = (res.stdout || '').trim();
  if (!out) return null;
  let decision;
  try { decision = JSON.parse(out).hookSpecificOutput; } catch { return `${failed}: output was not JSON`; }
  if (!decision) return null;
  if (decision.permissionDecision !== 'deny' && decision.permissionDecision !== 'ask') return null;
  return decision.permissionDecisionReason || 'denied by the code-conductor guard';
}

function runGuard(payload) {
  return spawnSync(process.execPath, [GUARD], {
    cwd: ROOT,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
    windowsHide: true,
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
  });
}

export function decide(stdinText) {
  const event = JSON.parse(stdinText);
  const mapped = mapToolCall(event && event.toolCall);
  if (mapped.block) return mapped.block;
  const identity = identify(event);
  if (identity.block) return identity.block;
  if (isReport(event.toolCall, identity.parent)) return null;
  const denial = isBandRole(identity.who) ? bandDenial(event.toolCall, identity.who.agent_type) : null;
  if (denial) return denial;
  if (mapped.allow) return null;
  const payload = { ...identity.who, cwd: ROOT, hook_event_name: 'PreToolUse', ...mapped.payload };
  return readDecision(runGuard(payload));
}

function main() {
  let reason;
  try {
    reason = decide(readFileSync(0, 'utf8'));
  } catch (e) {
    reason = `code-conductor guard could not read the Antigravity call: ${e.message}`;
  }
  if (reason) process.stdout.write(JSON.stringify({ decision: 'deny', reason }) + '\n');
}

// Real paths on both sides: in a project opened through a link or junction the two differ as written, and a
// hook that prints nothing allows the call (#613).
const isMain = () => Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isMain()) main();
