import { afterEach, describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_NAME_PREFIX, AGENT_PREAMBLE, AGENT_SOURCE_DIR, ANTIGRAVITY_AGENT_PREAMBLE, ANTIGRAVITY_PLUGIN_DIR, CODEX_AGENT_DIR, CODEX_BUNDLED_SKILLS, CODEX_EXCLUDED, CODEX_READ_FORMS, CODEX_PREAMBLE, CODEX_SUBSTITUTIONS, OPENCODE_PREAMBLE, PREAMBLE, SOURCE_DIRS, renderAgent, renderAll, renderAntigravityAgent, renderBundledSkill, renderCodexAgent, renderCodexSkill, renderCommand, staleRenders } from '../../lib/installer/harness-commands.mjs';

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
    for (const [text, preamble] of [[workflow, PREAMBLE], [skill, CODEX_PREAMBLE]]) {
      expect(text.split(preamble)).toHaveLength(2);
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

// BUG-117: the Codex skill has its own preamble and a fixed list of substitutions.
const normalized = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const sourceOf = (name) => {
  const dir = SOURCE_DIRS.find((d) => readdirSync(join(ROOT, d)).includes(`${name}.md`));
  return dir ? readFileSync(join(ROOT, dir, `${name}.md`), 'utf8') : null;
};

describe('renderCodexSkill (BUG-117)', () => {
  it('keeps the frontmatter and carries the Codex preamble once, and the old one not at all', () => {
    const text = renderCodexSkill('cc-hi', SOURCE);
    expect(frontmatter(text)).toBe('---\nname: cc-hi\ndescription: "(Conductor) Say hi. Use when the user asks for /cc-hi or cc-hi."');
    expect(text.split(CODEX_PREAMBLE)).toHaveLength(2);
    expect(text).not.toContain(PREAMBLE);
  });
  it('keeps the body of a name with no table entry unchanged', () => {
    expect(renderCodexSkill('cc-hi', SOURCE).endsWith(`${CODEX_PREAMBLE}\n\n\nSay hi to $ARGUMENTS.\n`)).toBe(true);
  });
  it('renders a CRLF or BOM source like its LF form', () => {
    expect(renderCodexSkill('cc-hi', SOURCE.replace(/\n/g, '\r\n'))).toBe(renderCodexSkill('cc-hi', SOURCE));
    expect(renderCodexSkill('cc-hi', `\uFEFF${SOURCE}`)).toBe(renderCodexSkill('cc-hi', SOURCE));
  });
  it('rewrites the Claude Code mention in the cc-resume description', () => {
    const description = frontmatter(renderCodexSkill('cc-resume', sourceOf('cc-resume')));
    expect(description).toContain('in a fresh session');
    expect(description).not.toContain('Claude Code');
  });
  it.each(Object.entries(CODEX_SUBSTITUTIONS))('%s: its source exists, it ships on Codex and each substitution matches once', (name, list) => {
    const source = sourceOf(name);
    expect(source).not.toBeNull();
    expect(CODEX_EXCLUDED).not.toContain(name);
    for (const [from] of list) expect(normalized(source).split(from).length - 1).toBe(1);
  });
  it('throws naming the command and the entry when a substitution matches nowhere or twice', () => {
    const [from] = CODEX_SUBSTITUTIONS['cc-stack'][0];
    const source = normalized(sourceOf('cc-stack'));
    expect(() => renderCodexSkill('cc-stack', source.replace(from, ''))).toThrow('cc-stack: Codex substitution 1 matched 0 times, expected 1');
    expect(() => renderCodexSkill('cc-stack', `${source}${from}`)).toThrow('cc-stack: Codex substitution 1 matched 2 times, expected 1');
  });
  it('keeps the closing backtick of the cc-stack announcement', () => {
    const rendered = renderCodexSkill('cc-stack', sourceOf('cc-stack'));
    expect(rendered).toContain('re-run /cc-stack.`');
    expect(rendered.split('`').length % 2).toBe(1);
  });
  it('has a preamble that names no Claude Code skill, agent or origin', () => {
    for (const token of ['Claude Code', 'written for', 'Skill(', 'Agent(']) expect(CODEX_PREAMBLE).not.toContain(token);
  });
});

describe('renderBundledSkill (BUG-117)', () => {
  const BUNDLED = '---\nname: critical-review\ndescription: "Review it."\ntype: skill\n---\n\n# Body\n\ntext\n';
  it('prefixes the name, keeps the description, drops the type line and keeps the body', () => {
    const text = renderBundledSkill('skills/critical-review/SKILL.md', BUNDLED);
    expect(frontmatter(text)).toBe('---\nname: conductor-critical-review\ndescription: "Review it."');
    expect(text).not.toContain('type:');
    expect(text.split('\n---\n\n')[1]).toBe('# Body\n\ntext\n');
  });
  it('throws naming the file when the name or the description is missing', () => {
    expect(() => renderBundledSkill('skills/x/SKILL.md', '---\ndescription: d\n---\nbody\n')).toThrow('skills/x/SKILL.md: missing frontmatter name');
    expect(() => renderBundledSkill('skills/x/SKILL.md', '---\nname: x\n---\nbody\n')).toThrow('skills/x/SKILL.md: missing frontmatter description');
  });
});

describe('staleRenders: Codex skills (BUG-117)', () => {
  let root;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('reports a leftover cc-orchestrate and an unknown conductor-* skill, never a host skill', () => {
    root = mkdtempSync(join(tmpdir(), 'cc-stale-'));
    for (const d of ['cc-orchestrate', 'conductor-old', 'conductor-critical-review', 'mine']) {
      mkdirSync(join(root, 'project-template/.agents/skills', d), { recursive: true });
    }
    const rendered = new Map([['.agents/skills/conductor-critical-review/SKILL.md', 'x']]);
    expect(staleRenders(root, rendered).sort()).toEqual(['.agents/skills/cc-orchestrate', '.agents/skills/conductor-old']);
  });
});

describe('rendered files stay in sync with the sources (drift)', () => {
  const rendered = renderAll(ROOT);
  it('renders one workflow, one skill and one OpenCode command per cc-* source, and one OpenCode agent and one Antigravity plugin agent per band agent', () => {
    const sources = SOURCE_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => /^cc-.*\.md$/.test(f)));
    const agents = readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md'));
    expect(agents.length).toBeGreaterThan(0);
    expect(rendered.size).toBe(sources.length * 2 + (sources.length - CODEX_EXCLUDED.length) + CODEX_BUNDLED_SKILLS.length + agents.length * 3);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/command/'))).toHaveLength(sources.length);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/agent/')).sort())
      .toEqual(agents.map((f) => `.opencode/agent/conductor-${f}`).sort());
    expect([...rendered.keys()].filter((k) => k.startsWith(`${ANTIGRAVITY_PLUGIN_DIR}/agents/`)).sort())
      .toEqual(agents.map((f) => `${ANTIGRAVITY_PLUGIN_DIR}/agents/conductor-${f}`).sort());
    expect([...rendered.keys()].filter((k) => k.startsWith(`${CODEX_AGENT_DIR}/`)).sort())
      .toEqual(agents.map((f) => `${CODEX_AGENT_DIR}/conductor-${f.slice(0, -3)}.toml`).sort());
  });
  const codexSkillDirs = () => [
    ...SOURCE_DIRS.flatMap((d) => readdirSync(join(ROOT, d))).filter((f) => /^cc-.*\.md$/.test(f)).map((f) => f.slice(0, -3)).filter((n) => !CODEX_EXCLUDED.includes(n)),
    ...CODEX_BUNDLED_SKILLS.map((n) => `${AGENT_NAME_PREFIX}${n}`),
  ].sort();
  it('renders the cc-* skills minus the excluded ones, plus the bundled skills, under .agents/skills/', () => {
    const keys = [...rendered.keys()].filter((k) => k.startsWith('.agents/skills/')).map((k) => k.split('/')[2]).sort();
    expect(keys).toEqual(codexSkillDirs());
    expect(readdirSync(join(ROOT, 'project-template/.agents/skills')).sort()).toEqual(codexSkillDirs());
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

// BUG-117: what ships to Codex names nothing the Codex install lacks.
describe('committed Codex skills (BUG-117)', () => {
  const skillsDir = join(ROOT, 'project-template/.agents/skills');
  const dirs = readdirSync(skillsDir);
  const files = dirs.map((d) => [`${d}/SKILL.md`]);
  const read = (rel) => readFileSync(join(skillsDir, rel), 'utf8');
  it.each(files)('%s says nothing about Claude Code and names no excluded command', (rel) => {
    for (const token of ['Claude Code', 'written for', 'cc-orchestrate', 'cc-metrics']) expect(read(rel)).not.toContain(token);
  });
  const forbidden = ['Skill(', 'Agent(', 'subagent_type', 'CLAUDE_CODE_', '`Explore`', '~/.claude/skills', 'brainstorming', 'writing-plans', 'subagent-driven-development', 'Superpowers skill', 'orchestrate.mjs" start', 'band agents are not installed for Codex'];
  it.each(files)('%s names no tool, skill, agent or variable the Codex install lacks', (rel) => {
    const text = read(rel);
    for (const token of forbidden) expect(text).not.toContain(token);
    for (const [, name] of text.matchAll(/the `([^`]+)` skill/g)) expect(dirs).toContain(name);
  });
  // FEAT-089: the dispatch names the Codex agent and its agent_type explicitly, because Codex
  // tells its model to omit agent_type unless asked.
  const ROLES = [['analyst', 'cc-spec'], ['ux', 'cc-spec'], ['spec', 'cc-spec'], ['plan', 'cc-plan'], ['audit', 'cc-review'], ['qa', 'cc-test'], ['docs', 'cc-docs'], ['release', 'cc-release']];
  it.each(ROLES)('%s: %s dispatches conductor-%s with its agent_type named', (role, skill) => {
    const text = read(`${skill}/SKILL.md`);
    expect(text).toContain(`the Codex agent \`conductor-${role}\` (spawn it with \`agent_type\` set to \`conductor-${role}\`)`);
    expect(text).not.toContain(`${role} not dispatched: band agents`);
  });
  it.each(ROLES)('%s: the agent %s dispatches ships as a Codex agent', (role) => {
    expect(readdirSync(join(ROOT, 'project-template', CODEX_AGENT_DIR))).toContain(`conductor-${role}.toml`);
  });
});

// FEAT-089 (#505): band agents become Codex project agents in .codex/agents/.
describe('renderCodexAgent', () => {
  // A minimal TOML reader for the three keys the render writes, so the shape is checked as TOML.
  const parseToml = (text) => {
    const m = /^name = ("(?:[^"\\]|\\.)*")\ndescription = ("(?:[^"\\]|\\.)*")\ndeveloper_instructions = '''\n([\s\S]*)'''\n$/.exec(text);
    return m ? { name: JSON.parse(m[1]), description: JSON.parse(m[2]), developer_instructions: m[3] } : null;
  };
  it('names the agent conductor-<role>, keeps the description and puts the body after the preamble', () => {
    const toml = parseToml(renderCodexAgent('audit', AGENT('Read, Grep, Glob')));
    expect(toml.name).toBe('conductor-audit');
    expect(toml.description).toBe('Review it.');
    expect(toml.developer_instructions.endsWith('\n\nYou are audit.\n')).toBe(true);
  });
  it('sets no model, sandbox or tool key, and drops the Claude Code-only keys', () => {
    const text = renderCodexAgent('proxy', AGENT('Read').replace('default-model: opus', 'model: haiku'));
    expect(text).not.toMatch(/^(model|sandbox_mode|tools|default-model|omitClaudeMd)\b/m);
    expect(text).not.toContain('haiku');
  });
  it('tells a role without a shell the read-only forms, and no edit tool unless it has one', () => {
    const text = renderCodexAgent('audit', AGENT('Read, Grep, Glob'));
    expect(text).toContain('You have no shell.');
    for (const form of CODEX_READ_FORMS) expect(text).toContain(`\`${form}\``);
    expect(text).not.toContain('apply_patch');
    expect(renderCodexAgent('docs', AGENT('Read, Grep, Glob, Edit'))).toContain('apply_patch');
  });
  it('tells a role with a shell that Bash is its shell, not the read-only list', () => {
    const text = renderCodexAgent('qa', AGENT('Read, Grep, Glob, Bash'));
    expect(text).toContain('Bash means your shell');
    expect(text).not.toContain('You have no shell.');
  });
  it('keeps a description with quotes and backslashes parseable', () => {
    const text = renderCodexAgent('audit', '---\ndescription: "Say \\"hi\\" C:\\\\x"\ntools: Read\n---\n\nbody\n');
    expect(parseToml(text).description).toBe('Say "hi" C:\\x');
  });
  it("throws when the body holds ''', which a TOML literal string cannot", () => {
    expect(() => renderCodexAgent('odd', `${AGENT('Read')}x '''\n`)).toThrow("odd: the body contains '''");
  });
  it.each([['NUL', '\u0000'], ['BEL', '\u0007'], ['ESC', '\u001b'], ['DEL', '\u007f'], ['lone CR', 'a\rb'], ['form feed', '\f']])('throws when the body holds a %s, which a TOML literal string cannot', (_, ch) => {
    expect(() => renderCodexAgent('odd', `${AGENT('Read')}x${ch}y\n`)).toThrow('odd: the body contains a control character');
  });
  it('keeps a tab and newlines in the body', () => {
    expect(renderCodexAgent('ok', `${AGENT('Read')}a\tb\n\nc\n`)).toContain('a\tb\n\nc\n');
  });
  it.each([['high', '\ud800'], ['low', '\udc00']])('throws on a lone %s surrogate in the description or the body', (_, ch) => {
    expect(() => renderCodexAgent('odd', `---\ndescription: "x${ch}"\ntools: Read\n---\n\nbody\n`)).toThrow('odd: the description contains a lone surrogate');
    expect(() => renderCodexAgent('odd', `${AGENT('Read')}x${ch}\n`)).toThrow('odd: the body contains a lone surrogate');
  });
  it('keeps a surrogate pair (an emoji) in the description and the body', () => {
    expect(() => renderCodexAgent('ok', `---\ndescription: "x \ud83d\ude00"\ntools: Read\n---\n\n\ud83d\ude00\n`)).not.toThrow();
  });
  it('throws naming the agent and the tool when a tool has no Codex mapping', () => {
    expect(() => renderCodexAgent('odd', AGENT('Read, WebFetch'))).toThrow('odd: tool "WebFetch" has no Codex mapping');
  });
  it('renders a CRLF source like its LF form', () => {
    expect(renderCodexAgent('audit', AGENT('Read').replace(/\n/g, '\r\n'))).toBe(renderCodexAgent('audit', AGENT('Read')));
  });
  it('every committed Codex agent parses and is named after its file', () => {
    const dir = join(ROOT, 'project-template', CODEX_AGENT_DIR);
    const files = readdirSync(dir);
    expect(files.length).toBe(readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).length);
    for (const f of files) expect(parseToml(readFileSync(join(dir, f), 'utf8'))?.name, f).toBe(f.slice(0, -5));
  });
});

// The forms the preamble names must be ones the read-only grammar accepts, or a role would be
// told to run a command the guard then denies.
describe('CODEX_READ_FORMS', () => {
  it('matches the grammar shipped beside the Codex guard', async () => {
    const { READ_ONLY_FORMS } = await import('../../project-template/.codex/hooks/conductor-read-only.mjs');
    expect(CODEX_READ_FORMS).toEqual(READ_ONLY_FORMS);
  });
});
