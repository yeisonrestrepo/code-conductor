import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_NAME_PREFIX, AGENT_PREAMBLE, AGENT_SOURCE_DIR, ANTIGRAVITY_AGENT_PREAMBLE, ANTIGRAVITY_PLUGIN_DIR, OPENCODE_PREAMBLE, PREAMBLE, SOURCE_DIRS, renderAgent, renderAll, renderAntigravityAgent, renderCommand, staleRenders } from '../../lib/installer/harness-commands.mjs';

// FEAT-048 slice 3 (#97): agy workflows and Codex skills are rendered from the cc-* sources.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE = '---\ndescription: "(Conductor) Say hi"\n---\n\nSay hi to $ARGUMENTS.\n';
const frontmatter = (text) => text.split('\n---\n')[0];

describe('renderCommand', () => {
  it('writes a workflow with the source description', () => {
    const { workflow } = renderCommand('cc-hi', SOURCE);
    expect(frontmatter(workflow)).toBe('---\ndescription: "(Conductor) Say hi"');
  });
  it('writes a skill named after the command that says when to use it, with a period between the sentences (BUG-112)', () => {
    const { skill } = renderCommand('cc-hi', SOURCE);
    expect(frontmatter(skill)).toBe('---\nname: cc-hi\ndescription: "(Conductor) Say hi. Use when the user asks for /cc-hi or cc-hi."');
  });
  it('does not double a period the source description already has (BUG-112)', () => {
    const { skill } = renderCommand('cc-hi', '---\ndescription: "(Conductor) Say hi."\n---\n\nbody\n');
    expect(frontmatter(skill)).toBe('---\nname: cc-hi\ndescription: "(Conductor) Say hi. Use when the user asks for /cc-hi or cc-hi."');
  });
  it('adds the preamble once and keeps the source body unchanged', () => {
    const { workflow, skill } = renderCommand('cc-hi', SOURCE);
    for (const text of [workflow, skill]) {
      expect(text.split(PREAMBLE)).toHaveLength(2);
      expect(text.endsWith('\nSay hi to $ARGUMENTS.\n')).toBe(true);
    }
  });
  it('renders a CRLF source like its LF form', () => {
    expect(renderCommand('cc-hi', SOURCE.replace(/\n/g, '\r\n'))).toEqual(renderCommand('cc-hi', SOURCE));
  });
  it('renders a source with a UTF-8 BOM like one without', () => {
    expect(renderCommand('cc-hi', `﻿${SOURCE}`)).toEqual(renderCommand('cc-hi', SOURCE));
  });
  it('throws naming the file when the description is missing', () => {
    expect(() => renderCommand('cc-bad', '---\nmodel: x\n---\nbody\n')).toThrow('cc-bad: missing frontmatter description');
    expect(() => renderCommand('cc-bad', 'no frontmatter\n')).toThrow('cc-bad: missing frontmatter description');
  });
  it('keeps a description with a double quote parseable', () => {
    const { workflow } = renderCommand('cc-q', '---\ndescription: "Say \\"hi\\""\n---\nbody\n');
    const line = workflow.split('\n')[1];
    expect(JSON.parse(line.slice('description: '.length))).toBe('Say "hi"');
  });
});

// FEAT-048 slice 4 (#97): OpenCode runs `!`cmd`` and attaches `@path` from a command template
// outside any tool call, so the guard plugin never sees them. Regexes copied from OpenCode
// v1.19.6 (packages/opencode/src/config/markdown.ts, session/prompt.ts).
const OC_SHELL = /!`([^`]+)`/g;
const OC_FILE = /(?<![\w`])@(\.?[^\s`,.]*(?:\.[^\s`,.]+)*)/g;
const OC_PLACEHOLDER = /\$(\d+)/g;
const opencodeActs = (text) => [
  ...[...text.matchAll(OC_SHELL)].map((m) => `shell ${m[1]}`),
  ...[...text.matchAll(OC_FILE)].filter((m) => m[1]).map((m) => `file ${m[1]}`),
  ...(text.match(OC_PLACEHOLDER) ?? []).map((m) => `placeholder ${m}`),
];

describe('renderCommand: OpenCode command', () => {
  it('writes the source description as frontmatter', () => {
    expect(frontmatter(renderCommand('cc-hi', SOURCE).opencode)).toBe('---\ndescription: "(Conductor) Say hi"');
  });
  it('adds the OpenCode preamble once and keeps a plain body unchanged', () => {
    const { opencode } = renderCommand('cc-hi', SOURCE);
    expect(opencode.split(OPENCODE_PREAMBLE)).toHaveLength(2);
    expect(opencode.endsWith('\nSay hi to $ARGUMENTS .\n')).toBe(true);
  });
  it('spaces $ARGUMENTS from a following quote or period so a bare @ cannot join it (BUG-101)', () => {
    const { opencode } = renderCommand('cc-x', '---\ndescription: d\n---\n"$ARGUMENTS" and \'$ARGUMENTS\' and $ARGUMENTS. and $ARGUMENTS, and $ARGUMENTS\n');
    expect(opencode.endsWith('\n"$ARGUMENTS " and \'$ARGUMENTS \' and $ARGUMENTS . and $ARGUMENTS, and $ARGUMENTS\n')).toBe(true);
    expect(opencodeActs(opencode.replaceAll('$ARGUMENTS', 'fix the form @'))).toEqual([]);
  });
  it('spaces out a shell trigger so OpenCode does not run it', () => {
    const { opencode } = renderCommand('cc-x', '---\ndescription: d\n---\nstate (`X` or `!`): then `run`\n');
    expect(opencode.endsWith('\nstate (`X` or `! `): then `run`\n')).toBe(true);
    expect(opencodeActs(opencode)).toEqual([]);
  });
  it('spaces out an attachable @name and leaves an e-mail-like or code-span @ alone', () => {
    const { opencode } = renderCommand('cc-x', '---\ndescription: d\n---\nsee @docs and {@code x} and `@keep` and a@b\n');
    expect(opencode.endsWith('\nsee @ docs and {@ code x} and `@keep` and a@b\n')).toBe(true);
    expect(opencodeActs(opencode)).toEqual([]);
  });
  it('spaces out a dot-led @name, which OpenCode also attaches', () => {
    const { opencode } = renderCommand('cc-x', '---\ndescription: d\n---\nread @.env and @.\n');
    expect(opencode.endsWith('\nread @ .env and @ .\n')).toBe(true);
    expect(opencodeActs(opencode)).toEqual([]);
  });
  it('separates $ARGUMENTS from an adjacent backtick, preamble included', () => {
    const { opencode } = renderCommand('cc-x', '---\ndescription: d\n---\nrun `$ARGUMENTS` now\n');
    expect(opencode.endsWith('\nrun ` $ARGUMENTS ` now\n')).toBe(true);
    expect(opencode).not.toMatch(/`\$ARGUMENTS|\$ARGUMENTS`/);
  });
});

describe('rendered files stay in sync with the sources (drift)', () => {
  const rendered = renderAll(ROOT);
  it('renders one workflow, one skill and one OpenCode command per cc-* source, and one OpenCode agent and one Antigravity plugin agent per band agent', () => {
    const sources = SOURCE_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => /^cc-.*\.md$/.test(f)));
    const agents = readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md'));
    expect(agents.length).toBeGreaterThan(0);
    expect(rendered.size).toBe(sources.length * 3 + agents.length * 2);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/command/'))).toHaveLength(sources.length);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/agent/')).sort())
      .toEqual(agents.map((f) => `.opencode/agent/conductor-${f}`).sort());
    expect([...rendered.keys()].filter((k) => k.startsWith(`${ANTIGRAVITY_PLUGIN_DIR}/agents/`)).sort())
      .toEqual(agents.map((f) => `${ANTIGRAVITY_PLUGIN_DIR}/agents/conductor-${f}`).sort());
  });
  it('every Antigravity workflow maps the agent names it may dispatch to their plugin names (FEAT-048 slice 9)', () => {
    for (const [rel, text] of rendered) {
      if (rel.startsWith('.agents/workflows/')) expect(text).toContain('is the Antigravity subagent conductor-audit');
    }
  });
  it('ships a plugin manifest beside the rendered plugin agents', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'project-template', ANTIGRAVITY_PLUGIN_DIR, 'plugin.json'), 'utf8'));
    expect(manifest.name).toBe('code-conductor');
  });
  // Commands only: OpenCode does not template an agent prompt. Measured on 1.19.6, an agent
  // body's !`...` did not run and its @file was not attached (FEAT-048 slice 6).
  const commands = [...rendered.keys()].filter((k) => k.startsWith('.opencode/command/'));
  it.each(commands.map((k) => [k]))('%s gives OpenCode nothing to run, attach or substitute', (rel) => {
    expect(opencodeActs(readFileSync(join(ROOT, 'project-template', rel), 'utf8'))).toEqual([]);
  });
  // OpenCode substitutes $ARGUMENTS before its shell pass, so a backtick next to it plus an
  // ordinary argument ending in `!` would form a trigger the user never typed. A bare ` @` at
  // the end would join the character after $ARGUMENTS into an @path (BUG-101).
  it.each(commands.flatMap((k) => [[k, 'add login!'], [k, 'mail me@'], [k, 'fix the form @']]))('%s gives OpenCode nothing to run or attach after substituting %j', (rel, args) => {
    const text = readFileSync(join(ROOT, 'project-template', rel), 'utf8').replaceAll('$ARGUMENTS', args);
    expect(opencodeActs(text)).toEqual([]);
  });
  it.each([...rendered.keys()].map((k) => [k]))('%s matches its committed copy (run: node lib/installer/harness-commands.mjs --write)', (rel) => {
    expect(readFileSync(join(ROOT, 'project-template', rel), 'utf8')).toBe(rendered.get(rel));
  });
  it('leaves no stale cc-* render behind', () => {
    expect(staleRenders(ROOT, rendered)).toEqual([]);
  });
  it('every OpenCode command maps the agent names it may dispatch to their OpenCode names', () => {
    for (const [rel, text] of rendered) {
      if (rel.startsWith('.opencode/command/')) expect(text).toContain('is the OpenCode subagent conductor-audit');
    }
  });
});

// FEAT-048 slice 6 (#97): band agents become OpenCode subagents. "*": deny first, so every
// tool the source does not list (task, webfetch, todowrite...) is denied, measured on 1.19.6.
const AGENT = (tools) => `---\nname: audit\ndescription: Review it.\ntools: ${tools}\ndefault-model: opus\nomitClaudeMd: true\n---\n\nYou are audit.\n`;
const agentFrontmatter = (text) => text.split('\n---\n')[0];

describe('renderAgent', () => {
  it('renders a read-only agent as a subagent that denies everything but read, grep and glob', () => {
    expect(agentFrontmatter(renderAgent('audit', AGENT('Read, Grep, Glob')))).toBe(
      '---\ndescription: "Review it."\nmode: subagent\npermission:\n  "*": deny\n  read: allow\n  grep: allow\n  glob: allow',
    );
  });
  it('grants edit for Write or Edit and bash for Bash, asking before edit and bash (BUG-105)', () => {
    const fm = agentFrontmatter(renderAgent('code', AGENT('Read, Grep, Glob, Write, Edit, Bash')));
    expect(fm.split('\n').slice(4)).toEqual(['  "*": deny', '  read: allow', '  grep: allow', '  glob: allow', '  edit: ask', '  bash: ask']);
  });
  // allow would skip OpenCode's approval prompt, which a Claude Code tool list never does.
  it('no committed OpenCode agent allows bash or edit without asking (BUG-105)', () => {
    const agents = readdirSync(join(ROOT, 'project-template', '.opencode', 'agent')).filter((f) => f.endsWith('.md'));
    expect(agents.length).toBeGreaterThan(0);
    for (const f of agents) {
      const text = readFileSync(join(ROOT, 'project-template', '.opencode', 'agent', f), 'utf8');
      expect(text, f).not.toMatch(/^\s+(bash|edit): allow$/m);
    }
  });
  it('drops the Claude Code-only keys and keeps the body after the preamble', () => {
    const text = renderAgent('audit', AGENT('Read'));
    expect(text).not.toMatch(/^(name|tools|default-model|omitClaudeMd):/m);
    expect(text.split(AGENT_PREAMBLE)).toHaveLength(2);
    expect(text.endsWith('\n\nYou are audit.\n')).toBe(true);
  });
  it('throws naming the agent and the tool when a tool has no OpenCode mapping', () => {
    expect(() => renderAgent('odd', AGENT('Read, WebFetch'))).toThrow('odd: tool "WebFetch" has no OpenCode permission mapping');
  });
  it('throws when the agent lists no tools', () => {
    expect(() => renderAgent('odd', '---\ndescription: d\n---\nbody\n')).toThrow('odd: missing frontmatter tools');
  });
  it('renders a CRLF source like its LF form', () => {
    expect(renderAgent('audit', AGENT('Read').replace(/\n/g, '\r\n'))).toBe(renderAgent('audit', AGENT('Read')));
  });
});

// FEAT-048 slice 9 (#97): band agents become agents of a project plugin agy loads from
// .agents/plugins/. agy 1.5.18 takes a YAML list of its own tool names and has no grep or glob.
describe('renderAntigravityAgent', () => {
  it('names the agent conductor-<role> and maps the read-only tools to read_file', () => {
    expect(agentFrontmatter(renderAntigravityAgent('audit', AGENT('Read, Grep, Glob')))).toBe(
      '---\nname: conductor-audit\ndescription: "Review it."\ntools: [read_file]',
    );
  });
  it('maps Write, Edit and Bash to write_file, edit_file and run_command', () => {
    expect(agentFrontmatter(renderAntigravityAgent('code', AGENT('Read, Grep, Glob, Write, Edit, Bash'))).split('\n')[3])
      .toBe('tools: [read_file, write_file, edit_file, run_command]');
  });
  it('drops the Claude Code-only keys and keeps the body after the preamble', () => {
    const text = renderAntigravityAgent('audit', AGENT('Read'));
    expect(text).not.toMatch(/^(default-model|omitClaudeMd|model):/m);
    expect(text.split(ANTIGRAVITY_AGENT_PREAMBLE)).toHaveLength(2);
    expect(text.endsWith('\n\nYou are audit.\n')).toBe(true);
  });
  it('names agents with the prefix the Antigravity guard strips to find the role', () => {
    const guard = readFileSync(join(ROOT, 'project-template', '.agents', 'hooks', 'conductor-guard.mjs'), 'utf8');
    expect(guard).toContain(`const AGENT_PREFIX = '${AGENT_NAME_PREFIX}';`);
    expect(agentFrontmatter(renderAntigravityAgent('qa', AGENT('Read'))).split('\n')[1]).toBe(`name: ${AGENT_NAME_PREFIX}qa`);
  });
  it('throws naming the agent and the tool when a tool has no Antigravity mapping', () => {
    expect(() => renderAntigravityAgent('odd', AGENT('Read, WebFetch'))).toThrow('odd: tool "WebFetch" has no Antigravity tool mapping');
  });
  it('renders a CRLF source like its LF form', () => {
    expect(renderAntigravityAgent('audit', AGENT('Read').replace(/\n/g, '\r\n'))).toBe(renderAntigravityAgent('audit', AGENT('Read')));
  });
});
