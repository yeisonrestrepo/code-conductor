// FEAT-048 slice 3: renders every cc-* Claude Code command into an Antigravity CLI workflow
// (.agents/workflows/cc-<x>.md), a Codex CLI skill (.agents/skills/cc-<x>/SKILL.md, with its own
// preamble and fixed substitutions since BUG-117) and,
// since slice 4, an OpenCode command (.opencode/command/cc-<x>.md). Since slice 6, every band
// agent also becomes an OpenCode subagent (.opencode/agent/conductor-<role>.md) and, since
// FEAT-089, a Codex agent (.codex/agents/conductor-<role>.toml).
// The rendered files are committed under project-template/ and a drift test re-renders
// them, so they are never hand-maintained copies.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SOURCE_DIRS = ['project-template/.claude/commands', 'global/commands'];

export const PREAMBLE = '> code-conductor: this command was written for Claude Code. Where it names a Claude Code tool (Read, Grep, Glob, Edit, Write, Bash, Skill, Agent), use your closest equivalent. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the command.';

// BUG-117: the Codex skill's own preamble. It names no Claude Code skill or agent; the
// substitutions below rewrite the steps that used one. Since FEAT-089 the band agents ship as
// Codex agents, and Codex tells its model to omit agent_type unless asked, so every dispatch asks.
export const CODEX_PREAMBLE = '> code-conductor: in this skill, Read, Grep and Glob mean reading and searching files with your shell; Edit and Write mean your file-editing tool; Bash means your shell. `$ARGUMENTS` and an `ARGUMENTS:` line mean the text the user gave with the skill. A step that dispatches a code-conductor agent names it as `conductor-<role>`: spawn that agent with `agent_type` set to exactly that name, and give it the brief the step describes as its message.';

// Commands that need a session id or Claude Code's session logs, which Codex does not provide.
export const CODEX_EXCLUDED = ['cc-orchestrate', 'cc-metrics'];

// Bundled skills the cc-* skills load, shipped to .agents/skills/ under the conductor- prefix.
export const CODEX_BUNDLED_SKILLS = ['critical-review', 'code-simplifier'];
export const BUNDLED_SKILL_DIR = 'skills';

export const AGENT_SOURCE_DIR = 'project-template/.claude/agents';

// The harness name of a band agent on OpenCode and Antigravity. The prefix keeps a render from
// overriding a built-in agent (OpenCode's `plan`) or a host's own `code` or `docs` agent
// (FEAT-048 slice 6). Both guard adapters strip it to find the role, and a test pins them to it.
export const AGENT_NAME_PREFIX = 'conductor-';
export const OPENCODE_AGENT_PREFIX = AGENT_NAME_PREFIX;

const OPENCODE_NOTE = 'A space was inserted after some exclamation marks and at signs, and between the arguments placeholder and an adjacent backtick, so OpenCode does not run or attach text; read the text as if the space were not there. A code-conductor agent this command names, such as audit, is the OpenCode subagent conductor-audit: add that prefix to the agent name you dispatch.';

export const AGENT_PREAMBLE = '> code-conductor: this agent was written for Claude Code. Where it names a Claude Code tool (Read, Grep, Glob, Edit, Write, Bash), use your closest equivalent.';

// Claude Code tool -> OpenCode permission key. A tool missing here throws, so a new tool in
// an agent's mask fails the drift test instead of being silently dropped.
const OPENCODE_PERMISSION = { Read: 'read', Grep: 'grep', Glob: 'glob', Write: 'edit', Edit: 'edit', Bash: 'bash' };
// OpenCode's allow also skips the user's approval prompt, which a Claude Code tool list never
// does, so the keys that act ask; the rest allow (BUG-105).
const OPENCODE_DECISION = { edit: 'ask', bash: 'ask' };

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

// FEAT-048 slice 4: OpenCode runs every !`...` in a command template in the shell and attaches
// every @path, both outside any tool call, so the guard plugin never sees them. $ARGUMENTS is
// substituted before that pass, so an argument ending in `!` next to a backtick would form one,
// and one ending in a bare ` @` would join the next character into an @path (BUG-101).
function neutralizeForOpencode(body) {
  return body
    .replace(/!`/g, '! `')
    .replace(/\$ARGUMENTS(?=[^\s,])/g, '$ARGUMENTS ')
    .replace(/`\$ARGUMENTS/g, '` $ARGUMENTS')
    .replace(/(?<![\w`])@(?=[^\s`,])/g, '@ ');
}

export const OPENCODE_PREAMBLE = `${neutralizeForOpencode(PREAMBLE)} ${OPENCODE_NOTE}`;

// FEAT-048 slice 9: agy 1.5.18 loads custom subagents only from a plugin, and loads a plugin
// found at <project>/.agents/plugins/<name>/ with no install step.
export const ANTIGRAVITY_PLUGIN_DIR = '.agents/plugins/code-conductor';

const ANTIGRAVITY_NOTE = 'A code-conductor agent this command names, such as audit, is the Antigravity subagent conductor-audit: dispatch it with invoke_subagent and that TypeName.';

export const WORKFLOW_PREAMBLE = `${PREAMBLE} ${ANTIGRAVITY_NOTE}`;

export const ANTIGRAVITY_AGENT_PREAMBLE = '> code-conductor: this agent was written for Claude Code. Where it names a Claude Code tool, use your Antigravity tool: read_file for Read, Grep and Glob, write_file for Write, edit_file for Edit, run_command for Bash.';

// Claude Code tool -> agy tool. agy has no grep or glob tool, and a Claude Code name fails the
// subagent at start ("tool not found in registry"), so a tool missing here throws.
const ANTIGRAVITY_TOOL = { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Write: 'write_file', Edit: 'edit_file', Bash: 'run_command' };

function readField(name, frontmatter, key) {
  const line = frontmatter.split('\n').find((l) => l.startsWith(`${key}:`));
  if (!line) throw new Error(`${name}: missing frontmatter ${key}`);
  const raw = line.slice(key.length + 1).trim();
  const value = raw.startsWith('"') ? JSON.parse(raw) : raw;
  if (!value) throw new Error(`${name}: missing frontmatter ${key}`);
  return value;
}

// Some sources carry a UTF-8 BOM; it is not content and would hide the frontmatter.
function normalizeSource(text) {
  return text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
}

function splitSource(name, text) {
  const source = normalizeSource(text);
  const match = FRONTMATTER.exec(source);
  if (!match) throw new Error(`${name}: missing frontmatter description`);
  return { frontmatter: match[1], body: source.slice(match[0].length) };
}

// Maps an agent's Claude Code tools through a harness table, in order, without duplicates.
function mapTools(name, toolsCsv, table, missing) {
  const mapped = [];
  for (const tool of toolsCsv.split(',').map((t) => t.trim()).filter(Boolean)) {
    const value = table[tool];
    if (!value) throw new Error(`${name}: tool "${tool}" has no ${missing}`);
    if (!mapped.includes(value)) mapped.push(value);
  }
  return mapped;
}

// "*": deny comes first, so every tool the source does not list is denied (measured on 1.19.6).
function opencodePermission(name, toolsCsv) {
  const keys = mapTools(name, toolsCsv, OPENCODE_PERMISSION, 'OpenCode permission mapping');
  return ['  "*": deny', ...keys.map((k) => `  ${k}: ${OPENCODE_DECISION[k] ?? 'allow'}`)].join('\n');
}

export function renderAgent(name, text) {
  const { frontmatter, body } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  const permission = opencodePermission(name, readField(name, frontmatter, 'tools'));
  return `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\npermission:\n${permission}\n---\n\n${AGENT_PREAMBLE}\n\n${body.replace(/^\n+/, '')}`;
}

// No model line: the band profiles set none, and agy takes a tier name, never a Claude model.
export function renderAntigravityAgent(name, text) {
  const { frontmatter, body } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  const tools = mapTools(name, readField(name, frontmatter, 'tools'), ANTIGRAVITY_TOOL, 'Antigravity tool mapping');
  return `---\nname: ${AGENT_NAME_PREFIX}${name}\ndescription: ${JSON.stringify(description)}\ntools: [${tools.join(', ')}]\n---\n\n${ANTIGRAVITY_AGENT_PREAMBLE}\n\n${body.replace(/^\n+/, '')}`;
}

// FEAT-089: a band agent as a Codex project agent, .codex/agents/conductor-<role>.toml. Codex
// lets such a file set neither a sandbox nor a tool list, so the guards are the only limit on a
// role; the preamble tells the role what they allow. No model line: the role inherits the
// session's model, since the Claude model names in the sources do not exist on Codex.
export const CODEX_AGENT_DIR = '.codex/agents';

// Keep in step with READ_ONLY_FORMS in project-template/.codex/hooks/conductor-read-only.mjs;
// a test checks that the guard's grammar accepts every form named here.
export const CODEX_READ_FORMS = ['cat <file>', 'head -n <N> <file>', "sed -n '<A>,<B>p' <file>", 'grep [-rniwlcFE] <pattern> <path>', 'rg [-niwlcF] <pattern> <path>', 'rg --files [<path>]', 'ls [-la] [<path>]'];

const CODEX_AGENT_HEAD = '> code-conductor: this agent was written for Claude Code and runs here as a Codex agent.';
const CODEX_READS_WITH_SHELL = 'Read, Grep and Glob mean reading and searching files with your shell. Bash means your shell, for only the commands this text allows; the guard denies any other.';
const CODEX_READS_WITHOUT_SHELL = `You have no shell. Read, Grep and Glob mean one read-only command at a time, in one of these forms only: ${CODEX_READ_FORMS.map((f) => `\`${f}\``).join(', ')}. Paths are relative to the project root; quote a word only with single quotes. No pipe, redirection, \`;\`, \`&&\`, \`$(\`, backtick or other command: the guard denies anything else.`;
const CODEX_EDITS = 'Edit and Write mean your file-editing tool, apply_patch.';

export function codexAgentPreamble(tools) {
  const parts = [CODEX_AGENT_HEAD, tools.includes('Bash') ? CODEX_READS_WITH_SHELL : CODEX_READS_WITHOUT_SHELL];
  if (tools.includes('Write') || tools.includes('Edit')) parts.push(CODEX_EDITS);
  return parts.join(' ');
}

// TOML: the description as a basic string (JSON escapes are valid TOML ones) and the body as
// a multi-line literal string, which processes no escape and so needs only `'''` kept out.
// A literal string allows no control character but tab and newline (a CRLF is already LF here,
// so any CR left is a lone one), and TOML's \u escape takes no surrogate, so a lone surrogate
// is refused in either field rather than written as a file Codex cannot parse.
const TOML_LITERAL_FORBIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

export function renderCodexAgent(name, text) {
  const { frontmatter, body } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  if (LONE_SURROGATE.test(description)) throw new Error(`${name}: the description contains a lone surrogate, which TOML cannot hold`);
  const tools = mapTools(name, readField(name, frontmatter, 'tools'), { Read: 'Read', Grep: 'Grep', Glob: 'Glob', Write: 'Write', Edit: 'Edit', Bash: 'Bash' }, 'Codex mapping');
  const instructions = `${codexAgentPreamble(tools)}\n\n${body.replace(/^\n+/, '')}`;
  if (instructions.includes("'''")) throw new Error(`${name}: the body contains ''', which a TOML literal string cannot hold`);
  if (TOML_LITERAL_FORBIDDEN.test(instructions)) throw new Error(`${name}: the body contains a control character, which a TOML literal string cannot hold`);
  if (LONE_SURROGATE.test(instructions)) throw new Error(`${name}: the body contains a lone surrogate, which TOML cannot hold`);
  return `name = ${JSON.stringify(`${AGENT_NAME_PREFIX}${name}`)}\ndescription = ${JSON.stringify(description)}\ndeveloper_instructions = '''\n${instructions}'''\n`;
}

// Each entry replaces a step the Codex install cannot run, and a miss throws so a source edit cannot ship it.
export const CODEX_SUBSTITUTIONS = {
  'cc-debug': [
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`subagent-driven-development` delegates investigation to sub-agents (grep + git log — no inline file reads). `critical-review` Phase 2 RESILIENCE check then runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.",
      "Before doing anything else, investigate in a sub-agent, if your harness offers one, or in this session, with grep and git log and no inline file reads. Then load the `conductor-critical-review` skill: its Phase 2 RESILIENCE check runs on the proposed fix before it is applied — confirm the fix doesn't introduce a silent failure or new boundary condition. The fix must pass Phase 3 self-correction before being committed. End with `[VALIDATION]`.",
    ],
  ],
  'cc-plan': [
    // FEAT-089: Codex sets no session id, so no run is ever live in a Codex session.
    [
      " If the verb's stderr says the run `is live in this session`, stop: that run's Define band writes this document; continue with `/cc-orchestrate`, or end the run. On any other non-zero exit or first line,",
      " On a non-zero exit or any other first line,",
    ],
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"writing-plans\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`writing-plans` structures the format and sequencing strategy. `critical-review` Phase 1 then runs the Pre-Flight Analysis on the implementation approach — surface failure points and boundary conditions before committing to an ordered step list. Do not generate steps until both have completed.",
      "Before doing anything else, structure the plan's format and sequencing strategy in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis on the implementation approach — surface failure points and boundary conditions before committing to an ordered step list. Do not generate steps until both have completed.",
    ],
  ],
  'cc-refactor': [
    [
      "Invoke both skills before doing anything else:\n\n```\nSkill({ skill: \"code-simplifier\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\n```\n\n`code-simplifier` defines the refactoring rules to apply. `subagent-driven-development` governs how to delegate each step to sub-agents — one per change, keeping the main context clean.",
      "Before doing anything else, load the `conductor-code-simplifier` skill: it defines the refactoring rules to apply. Make each change as its own step, one change at a time, in a sub-agent, if your harness offers one, or in this session, keeping the main context clean.",
    ],
  ],
  'cc-resume': [
    [
      "in a fresh Claude Code session",
      "in a fresh session",
    ],
  ],
  'cc-review': [
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`subagent-driven-development` spawns one `Explore` sub-agent per review layer (Critical / Important / Suggestions) — each returns findings, the main context aggregates only. `critical-review` then runs Phases 2–4: Adversarial Review (RESILIENCE / EFFICIENCY / FRICTION checks), Self-Correction Loop for any weakness found, and the mandatory `[VALIDATION]` section at the end.",
      "Before doing anything else, review each layer (Critical / Important / Suggestions) in a sub-agent, if your harness offers one, or in this session — each returns findings, the main context aggregates only. Then load the `conductor-critical-review` skill: it runs Phases 2–4: Adversarial Review (RESILIENCE / EFFICIENCY / FRICTION checks), Self-Correction Loop for any weakness found, and the mandatory `[VALIDATION]` section at the end.",
    ],
  ],
  'cc-spec': [
    // FEAT-089: Codex sets no session id, so no run is ever live in a Codex session.
    [
      " If the verb's stderr says the run `is live in this session`, stop: that run's Define band writes this document; continue with `/cc-orchestrate`, or end the run. On any other non-zero exit or first line,",
      " On a non-zero exit or any other first line,",
    ],
    [
      "Before doing anything else, invoke both skills in order:\n\n```\nSkill({ skill: \"brainstorming\", args: \"$ARGUMENTS\" })\nSkill({ skill: \"critical-review\" })\n```\n\n`brainstorming` explores the problem space and surfaces unknowns. `critical-review` Phase 1 then runs the Pre-Flight Analysis (Happy Path / Failure Points / Boundary Conditions) on the proposed solution before the spec is written. Do not write the spec until both have completed.",
      "Before doing anything else, explore the problem space and surface unknowns in this session. Then load the `conductor-critical-review` skill: its Phase 1 runs the Pre-Flight Analysis (Happy Path / Failure Points / Boundary Conditions) on the proposed solution before the spec is written. Do not write the spec until both have completed.",
    ],
  ],
  'cc-stack': [
    [
      " /cc-orchestrate start halts ORCH_DOC_LOCATION_INVALID until then.",
      "",
    ],
  ],
  'cc-test': [
    [
      "Before doing anything else, invoke the `subagent-driven-development` Superpowers skill:\n\n```\nSkill({ skill: \"subagent-driven-development\", args: \"$ARGUMENTS\" })\n```\n\nDelegate coverage analysis to an `Explore` sub-agent. Delegate each test file to a separate sub-agent. The main context receives summaries and final file paths only.",
      "Before doing anything else, run the coverage analysis in a sub-agent, if your harness offers one, or in this session. Write each test file in a separate sub-agent, if your harness offers one, or in this session. The main context receives summaries and final file paths only.",
    ],
  ],
};

// FEAT-089: a Claude Code dispatch becomes the Codex agent of the same role, named explicitly.
const CLAUDE_DISPATCH = /`Agent\(\{ subagent_type: "([a-z-]+)", description: "[^"`]*", prompt \}\)`/g;
const codexDispatch = (_, role) => `the Codex agent \`${AGENT_NAME_PREFIX}${role}\` (spawn it with \`agent_type\` set to \`${AGENT_NAME_PREFIX}${role}\`)`;

function applyCodexSubstitutions(name, text) {
  let result = text;
  (CODEX_SUBSTITUTIONS[name] ?? []).forEach(([from, to], index) => {
    const count = result.split(from).length - 1;
    if (count !== 1) throw new Error(`${name}: Codex substitution ${index + 1} matched ${count} times, expected 1`);
    result = result.replace(from, () => to);
  });
  return result.replace(CLAUDE_DISPATCH, codexDispatch);
}

function skillSentence(description) {
  return description.endsWith('.') ? description : `${description}.`;
}

export function renderCodexSkill(name, text) {
  const { frontmatter, body } = splitSource(name, applyCodexSubstitutions(name, normalizeSource(text)));
  const skillDescription = `${skillSentence(readField(name, frontmatter, 'description'))} Use when the user asks for /${name} or ${name}.`;
  return `---\nname: ${name}\ndescription: ${JSON.stringify(skillDescription)}\n---\n\n${CODEX_PREAMBLE}\n\n${body}`;
}

// A bundled skill keeps its body; only the name gains the prefix and the type line goes.
export function renderBundledSkill(file, text) {
  const { frontmatter, body } = splitSource(file, text);
  const name = readField(file, frontmatter, 'name');
  const description = readField(file, frontmatter, 'description');
  return `---\nname: ${AGENT_NAME_PREFIX}${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.replace(/^\n+/, '')}`;
}

// JSON string quoting is valid YAML double-quoted scalar syntax, so any description stays parseable.
export function renderCommand(name, text) {
  const { frontmatter, body: sourceBody } = splitSource(name, text);
  const description = readField(name, frontmatter, 'description');
  const header = `---\ndescription: ${JSON.stringify(description)}\n---\n`;
  return {
    workflow: `${header}\n${WORKFLOW_PREAMBLE}\n\n${sourceBody}`,
    skill: renderCodexSkill(name, text),
    opencode: `${header}\n${OPENCODE_PREAMBLE}\n\n${neutralizeForOpencode(sourceBody)}`,
  };
}

export function renderAll(repoRoot) {
  const out = new Map();
  for (const dir of SOURCE_DIRS) {
    for (const file of readdirSync(join(repoRoot, dir)).filter((f) => /^cc-.*\.md$/.test(f)).sort()) {
      const name = file.slice(0, -3);
      const { workflow, skill, opencode } = renderCommand(name, readFileSync(join(repoRoot, dir, file), 'utf8'));
      out.set(`.agents/workflows/${name}.md`, workflow);
      if (!CODEX_EXCLUDED.includes(name)) out.set(`.agents/skills/${name}/SKILL.md`, skill);
      out.set(`.opencode/command/${name}.md`, opencode);
    }
  }
  for (const skill of CODEX_BUNDLED_SKILLS) {
    const file = `${BUNDLED_SKILL_DIR}/${skill}/SKILL.md`;
    out.set(`.agents/skills/${AGENT_NAME_PREFIX}${skill}/SKILL.md`, renderBundledSkill(file, readFileSync(join(repoRoot, file), 'utf8')));
  }
  for (const file of readdirSync(join(repoRoot, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).sort()) {
    const name = file.slice(0, -3);
    const source = readFileSync(join(repoRoot, AGENT_SOURCE_DIR, file), 'utf8');
    out.set(`.opencode/agent/${OPENCODE_AGENT_PREFIX}${name}.md`, renderAgent(name, source));
    out.set(`${ANTIGRAVITY_PLUGIN_DIR}/agents/${AGENT_NAME_PREFIX}${name}.md`, renderAntigravityAgent(name, source));
    out.set(`${CODEX_AGENT_DIR}/${AGENT_NAME_PREFIX}${name}.toml`, renderCodexAgent(name, source));
  }
  return out;
}

// cc-* renders present under project-template/ that renderAll no longer produces.
export function staleRenders(repoRoot, rendered) {
  const template = join(repoRoot, 'project-template');
  const stale = [];
  const renderDirs = [['.agents/workflows', 'cc-'], ['.opencode/command', 'cc-'], ['.opencode/agent', OPENCODE_AGENT_PREFIX], [`${ANTIGRAVITY_PLUGIN_DIR}/agents`, AGENT_NAME_PREFIX], [CODEX_AGENT_DIR, AGENT_NAME_PREFIX]];
  for (const [dir, prefix] of renderDirs) {
    const abs = join(template, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs)) if (f.startsWith(prefix) && !rendered.has(`${dir}/${f}`)) stale.push(`${dir}/${f}`);
  }
  const skills = join(template, '.agents', 'skills');
  if (existsSync(skills)) {
    for (const d of readdirSync(skills)) if ((d.startsWith('cc-') || d.startsWith(AGENT_NAME_PREFIX)) && !rendered.has(`.agents/skills/${d}/SKILL.md`)) stale.push(`.agents/skills/${d}`);
  }
  return stale;
}

function writeAll(repoRoot) {
  const rendered = renderAll(repoRoot);
  for (const rel of staleRenders(repoRoot, rendered)) rmSync(join(repoRoot, 'project-template', rel), { recursive: true, force: true });
  for (const [rel, text] of rendered) {
    const target = join(repoRoot, 'project-template', rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return rendered.size;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv[2] !== '--write') {
    process.stderr.write('usage: node lib/installer/harness-commands.mjs --write\n');
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  process.stdout.write(`rendered ${writeAll(root)} files\n`);
}
