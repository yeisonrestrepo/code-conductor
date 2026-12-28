import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_SOURCE_DIR, ANTIGRAVITY_AGENT_PREAMBLE, ANTIGRAVITY_AGENT_SUBSTITUTIONS, ANTIGRAVITY_PLUGIN_DIR, ANTIGRAVITY_SUBSTITUTIONS, CODEX_BUNDLED_SKILLS, SOURCE_DIRS, WORKFLOW_PREAMBLE, renderAll, renderAntigravityAgent, renderWorkflow } from '../../lib/installer/harness-commands.mjs';

// FEAT-095 (#598): what ships to agy names agy's own tools, agents and skills.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(ROOT, 'project-template');
const committed = (dir, prefix) => readdirSync(join(TEMPLATE, dir)).filter((f) => f.startsWith(prefix)).map((f) => `${dir}/${f}`);
const WORKFLOWS = committed('.agents/workflows', 'cc-');
const AGENTS = committed(`${ANTIGRAVITY_PLUGIN_DIR}/agents`, 'conductor-');
const read = (rel) => readFileSync(join(TEMPLATE, rel), 'utf8').replace(/\r\n/g, '\n');
const sourceOf = (dir, name) => readFileSync(join(ROOT, dir, `${name}.md`), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const commandSource = (name) => sourceOf(SOURCE_DIRS.find((d) => readdirSync(join(ROOT, d)).includes(`${name}.md`)), name);

const SUPERPOWERS = ['brainstorming', 'dispatching-parallel-agents', 'executing-plans', 'finishing-a-development-branch', 'receiving-code-review', 'requesting-code-review', 'subagent-driven-development', 'systematic-debugging', 'test-driven-development', 'using-git-worktrees', 'using-superpowers', 'verification-before-completion', 'writing-plans', 'writing-skills'];
// A one-word skill name, such as verbosity, is also an ordinary word, so only the hyphenated ones are looked for.
const OWN_SKILLS = readdirSync(join(ROOT, 'skills')).filter((n) => n.includes('-'));
const WORDS = 'Read|Write|Edit|Bash|Agent|Skill|Explore';
const LEFTOVERS = [
  // Names that are not English words: wrong anywhere.
  /\b(?:Grep|Glob|MultiEdit|NotebookEdit|TodoWrite|WebFetch|WebSearch|AskUserQuestion|ExitPlanMode|EnterPlanMode|SendMessage|ToolSearch|SubagentHandback)\b/g,
  // Names that are also words: in code, before "tool", "call" or "result", or capitalized inside a sentence.
  new RegExp(`\`(?:${WORDS}|Task)\``, 'g'),
  new RegExp(`\\b(?:${WORDS}|Task)(?: tool\\b| calls?\\b| results?\\b| no-match|\\()`, 'g'),
  new RegExp(`(?<=[a-z0-9,;)\`] )(?:${WORDS})\\b`, 'g'),
  // Claude Code's argument names.
  /\b(?:subagent_type|old_string|new_string|head_limit|output_mode|file_path)\b|`(?:offset|limit)\b/g,
  new RegExp(`(?<!conductor-)\\b(?:${[...SUPERPOWERS, ...OWN_SKILLS].join('|')})\\b`, 'g'),
  /\bClaude\b|\bSuperpowers\b|CLAUDE_CODE_|~\/\.claude\/(?:skills|agents|commands)/g,
];
// Exact phrases that are not tool names: titles, a shell's name, and the product whose logs cc-metrics reads.
const ALLOWED = ['Resume Read', 'Destructive Read Invariant', 'Spec Read Budget', 'Files Requiring Full Read', 'Git Bash', 'the sessions Claude Code ran in this project'];

function leftovers(text) {
  const clean = ALLOWED.reduce((t, phrase) => t.replaceAll(phrase, ''), text);
  return LEFTOVERS.flatMap((re) => [...clean.matchAll(re)].map((m) => `${m[0]} <- ${clean.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\n/g, ' ')}`));
}

describe('no Claude Code-only name reaches agy [FEAT-095]', () => {
  it('looks at every workflow and agent', () => {
    expect(WORKFLOWS).toHaveLength(SOURCE_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => /^cc-.*\.md$/.test(f))).length);
    expect(AGENTS).toHaveLength(readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).length);
  });
  it.each([...WORKFLOWS, ...AGENTS, ...CODEX_BUNDLED_SKILLS.map((n) => `.agents/skills/conductor-${n}/SKILL.md`)])('%s names none', (rel) => {
    expect(leftovers(read(rel))).toEqual([]);
  });
  // Every source with an entry holds a name the check must see, so a check that went blind fails here.
  it.each(Object.keys(ANTIGRAVITY_SUBSTITUTIONS))('the check fails on the source of %s', (name) => {
    expect(leftovers(commandSource(name))).not.toEqual([]);
  });
  it.each([...Object.keys(ANTIGRAVITY_AGENT_SUBSTITUTIONS), 'audit', 'code', 'proxy', 'qa', 'security'])('the check fails on the source of the %s agent', (name) => {
    expect(leftovers(sourceOf(AGENT_SOURCE_DIR, name).split('\n---\n')[1])).not.toEqual([]);
  });
  it.each([
    'find it with Grep', 'use the Write tool', 'in one Edit.', 'Use `Edit` to', 'then Read that entry', 'Begin every Bash call', 'Skill({ skill: "x" })', 'Agent({ prompt })',
    'an `Explore` sub-agent', 'the writing-plans format', 'critical-review Phase 1', '~/.claude/skills/x', 'with `limit: 60`', 'no SendMessage', 'written for Claude Code',
  ])('the check catches %j', (text) => expect(leftovers(text)).not.toEqual([]));
  it.each(['Read the file.', '- Write nothing.', 'plan. Edit only', 'Task 0 begins', 'conductor-critical-review', 'Unix / Git Bash', 'at any offset'])('the check lets %j pass', (text) => expect(leftovers(text)).toEqual([]));
});

describe('agy renders [FEAT-095]', () => {
  it.each(Object.entries(ANTIGRAVITY_SUBSTITUTIONS))('%s: each substitution throws when its text is gone or repeated', (name, list) => {
    const source = commandSource(name);
    for (const [from] of list) {
      expect(source.split(from)).toHaveLength(2);
      expect(() => renderWorkflow(name, source.replace(from, () => 'gone'))).toThrow(`${name}: Antigravity substitution`);
      expect(() => renderWorkflow(name, `${source}\n${from}\n`)).toThrow('matched 2 times, expected 1');
    }
  });
  it.each(Object.entries(ANTIGRAVITY_AGENT_SUBSTITUTIONS))('agent %s: each substitution throws when its text is gone or repeated', (name, list) => {
    const source = sourceOf(AGENT_SOURCE_DIR, name);
    for (const [from] of list) {
      expect(() => renderAntigravityAgent(name, source.replace(from, () => 'gone'))).toThrow(`${name}: Antigravity agent substitution`);
      expect(() => renderAntigravityAgent(name, `${source}\n${from}\n`)).toThrow('matched 2 times, expected 1');
    }
  });
  it('rewrites a tool name in the body and never in the frontmatter', () => {
    const text = renderWorkflow('cc-hi', '---\ndescription: "Grep it"\n---\n\nRead it. Run `Grep` or Glob, use the Read tool, one `Edit` with `old_string`, never Read, Grep or Glob.\n');
    expect(text.startsWith('---\ndescription: "Grep it"\n---\n')).toBe(true);
    expect(text.endsWith('\nRead it. Run `grep` or `glob`, use `read_file`, one `edit_file` with `Target`, never `read_file`, `grep` or `glob`.\n')).toBe(true);
  });
  const DISPATCHES = [
    ['analyst', 'cc-spec'], ['ux', 'cc-spec'], ['spec', 'cc-spec'], ['plan', 'cc-plan'],
    ['audit', 'cc-review'], ['qa', 'cc-test'], ['docs', 'cc-docs'], ['release', 'cc-release'],
  ];
  it.each(DISPATCHES)('%s: %s dispatches the plugin agent and keeps the envelope steps', (role, name) => {
    const text = read(`.agents/workflows/${name}.md`);
    expect(text).toContain(`\`TypeName\` set to \`conductor-${role}\``);
    expect(text).toContain(`orchestrate.mjs" envelope ${role}`);
    expect(text).toContain('orchestrate.mjs" envelope --clear');
  });
  it('every TypeName names an agent the plugin ships', () => {
    const names = WORKFLOWS.flatMap((rel) => [...read(rel).matchAll(/`TypeName` set to `([^`]+)`/g)].map((m) => m[1]));
    expect(names).toContain('conductor-<role>');
    for (const name of names.filter((n) => n !== 'conductor-<role>')) expect(AGENTS).toContain(`${ANTIGRAVITY_PLUGIN_DIR}/agents/${name}.md`);
  });
  it('every skill a workflow or agent loads is one an agy install ships', () => {
    const loaded = [...WORKFLOWS, ...AGENTS].flatMap((rel) => [...read(rel).matchAll(/the `([^`]+)` skill|\.agents\/skills\/([^/\s]+)\/SKILL\.md/g)].map((m) => m[1] ?? m[2]));
    expect(new Set(loaded)).toEqual(new Set(CODEX_BUNDLED_SKILLS.map((n) => `conductor-${n}`)));
  });
  it('the preambles name the agy tools and no Claude Code one', () => {
    for (const preamble of [WORKFLOW_PREAMBLE, ANTIGRAVITY_AGENT_PREAMBLE]) {
      for (const tool of ['read_file', 'write_file', 'edit_file', 'run_command', 'call_mcp_tool']) expect(preamble).toContain(tool);
      expect(leftovers(preamble)).toEqual([]);
    }
  });
  // The search server skips a plan git ignores, and "no match" is what ends the plan.
  it('cc-implement never reads an empty search as a finished plan without a second look', () => {
    const text = read('.agents/workflows/cc-implement.md');
    expect(text).toContain("git grep --no-index -nE '\\[ \\] \\[T-[0-9]{3}' -- <plan file>");
    expect(text).not.toMatch(/advance offset|offset = 0|offset > 0/);
  });
  it('cc-metrics says whose sessions it counts', () => {
    expect(read('.agents/workflows/cc-metrics.md')).toContain('the sessions Claude Code ran in this project');
  });
  it('keeps agy tool names out of the OpenCode and Codex renders', () => {
    for (const [rel, text] of renderAll(ROOT)) {
      if (rel.startsWith('.agents/workflows/') || rel.startsWith(ANTIGRAVITY_PLUGIN_DIR)) continue;
      expect(text, rel).not.toMatch(/invoke_subagent|call_mcp_tool|read_file/);
    }
  });
});
