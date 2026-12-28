import { afterEach, describe, it, expect } from 'vitest';
import { toCodexPaths } from '../../lib/installer/codex-runtime.mjs';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as harness from '../../lib/installer/harness-commands.mjs';
import { AGENT_NAME_PREFIX, AGENT_PREAMBLE, AGENT_SOURCE_DIR, ANTIGRAVITY_AGENT_PREAMBLE, ANTIGRAVITY_MODEL_TIERS, ANTIGRAVITY_PLUGIN_DIR, ANTIGRAVITY_SEARCH_SERVER, CODEX_BUNDLED_SKILLS, CODEX_EXCLUDED, CODEX_PREAMBLE, CODEX_SUBSTITUTIONS, OPENCODE_PREAMBLE, PREAMBLE, SOURCE_DIRS, WORKFLOW_PREAMBLE, renderAgent, renderAll, renderAntigravityAgent, renderBundledSkill, renderCodexSkill, renderCommand, staleRenders } from '../../lib/installer/harness-commands.mjs';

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
    for (const [text, preamble] of [[workflow, WORKFLOW_PREAMBLE], [skill, CODEX_PREAMBLE]]) {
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
    const [from] = CODEX_SUBSTITUTIONS['cc-resume'][0];
    const source = normalized(sourceOf('cc-resume'));
    expect(() => renderCodexSkill('cc-resume', source.replace(from, ''))).toThrow('cc-resume: Codex substitution 1 matched 0 times, expected 1');
    expect(() => renderCodexSkill('cc-resume', `${source}${from}`)).toThrow('cc-resume: Codex substitution 1 matched 2 times, expected 1');
  });
  it('keeps the closing backtick of the cc-stack announcement', () => {
    const rendered = renderCodexSkill('cc-stack', sourceOf('cc-stack'));
    expect(rendered).toContain('/cc-orchestrate start halts ORCH_DOC_LOCATION_INVALID until then.`');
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
  it('reports a leftover cc-metrics and an unknown conductor-* skill, never a host skill', () => {
    root = mkdtempSync(join(tmpdir(), 'cc-stale-'));
    for (const d of ['cc-metrics', 'conductor-old', 'conductor-critical-review', 'mine']) {
      mkdirSync(join(root, 'project-template/.agents/skills', d), { recursive: true });
    }
    const rendered = new Map([['.agents/skills/conductor-critical-review/SKILL.md', 'x']]);
    expect(staleRenders(root, rendered).sort()).toEqual(['.agents/skills/cc-metrics', '.agents/skills/conductor-old']);
  });
});

describe('staleRenders: Codex agents (FEAT-089, AC2)', () => {
  let root;
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('staleRenders reports a conductor-*.toml under .codex/agents/ that no source produces, never a host file', () => {
    root = mkdtempSync(join(tmpdir(), 'cc-stale-'));
    mkdirSync(join(root, 'project-template/.codex/agents'), { recursive: true });
    for (const f of ['conductor-old.toml', 'conductor-audit.toml', 'mine.toml']) writeFileSync(join(root, 'project-template/.codex/agents', f), 'x');
    const rendered = new Map([['.codex/agents/conductor-audit.toml', 'x']]);
    expect(staleRenders(root, rendered)).toEqual(['.codex/agents/conductor-old.toml']);
  });
});

describe('rendered files stay in sync with the sources (drift)', () => {
  const rendered = renderAll(ROOT);
  it('renders one workflow, one skill and one OpenCode command per cc-* source, and one OpenCode agent, one Antigravity plugin agent and one Codex agent per band agent', () => {
    const sources = SOURCE_DIRS.flatMap((d) => readdirSync(join(ROOT, d)).filter((f) => /^cc-.*\.md$/.test(f)));
    const agents = readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md'));
    expect(agents.length).toBeGreaterThan(0);
    expect(rendered.size).toBe(sources.length * 2 + (sources.length - CODEX_EXCLUDED.length) + CODEX_BUNDLED_SKILLS.length + agents.length * 3);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/command/'))).toHaveLength(sources.length);
    expect([...rendered.keys()].filter((k) => k.startsWith('.opencode/agent/')).sort())
      .toEqual(agents.map((f) => `.opencode/agent/conductor-${f}`).sort());
    expect([...rendered.keys()].filter((k) => k.startsWith(`${ANTIGRAVITY_PLUGIN_DIR}/agents/`)).sort())
      .toEqual(agents.map((f) => `${ANTIGRAVITY_PLUGIN_DIR}/agents/conductor-${f}`).sort());
    expect([...rendered.keys()].filter((k) => k.startsWith('.codex/agents/')).sort())
      .toEqual(agents.map((f) => `.codex/agents/conductor-${f.replace(/\.md$/, '.toml')}`).sort());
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
  it('only the agy cc-orchestrate workflow says how a run works on Antigravity [FEAT-099]', () => {
    const withNotes = [...rendered].filter(([, text]) => text.includes('## On Antigravity CLI')).map(([rel]) => rel);
    expect(withNotes).toEqual(['.agents/workflows/cc-orchestrate.md']);
    const text = rendered.get(withNotes[0]);
    expect(text).toContain('The run binds to this agy conversation (`ANTIGRAVITY_ROOT_CONVERSATION_ID`). Run every verb in the conversation that started it.');
    expect(text).toContain('Pass no model on a dispatch');
    expect(text).toContain('`antigravity.roleModels` in `.claude/conductor.json`');
    expect(text).not.toContain("agy's default model");
    expect(text).toContain('cmd /c "node .claude/scripts/orchestrate.mjs handback <role> < <that file>"');
    expect(text).not.toContain('CODEX_SESSION_ID');
    expect(text.split('## Resolve the script (D11)')).toHaveLength(2);
  });
  it.each(readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).sort())('.codex/agents/conductor-%s matches its committed copy', (file) => {
    const rel = `.codex/agents/conductor-${file.replace(/\.md$/, '.toml')}`;
    expect(readFileSync(join(ROOT, 'project-template', rel), 'utf8')).toBe(rendered.get(rel));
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
// .agents/plugins/. agy takes a YAML list of its own tool names and has no grep or glob; the plugin's search server has.
const modelLines = (text) => agentFrontmatter(text).split('\n').filter((l) => l.startsWith('model:'));
describe('renderAntigravityAgent', () => {
  it('names the agent conductor-<role> and maps the read-only tools to read_file', () => {
    expect(agentFrontmatter(renderAntigravityAgent('audit', AGENT('Read, Grep, Glob')))).toBe(
      '---\nname: conductor-audit\ndescription: "Review it."\ntools: [read_file]\nmodel: pro',
    );
  });
  it('maps Write, Edit and Bash to write_file, edit_file and run_command', () => {
    expect(agentFrontmatter(renderAntigravityAgent('code', AGENT('Read, Grep, Glob, Write, Edit, Bash'))).split('\n')[3])
      .toBe('tools: [read_file, write_file, edit_file, run_command]');
  });
  it('drops the Claude Code-only keys and keeps the body after the preamble', () => {
    const text = renderAntigravityAgent('audit', AGENT('Read'));
    expect(text).not.toMatch(/^(default-model|omitClaudeMd):/m);
    expect(text.split(ANTIGRAVITY_AGENT_PREAMBLE)).toHaveLength(2);
    expect(text.endsWith('\n\nYou are audit.\n')).toBe(true);
  });
  // agy 1.6.4 takes only these values in an agent file; it skips an agent with any other, a full model id included.
  it.each([['haiku', 'flash'], ['sonnet', 'pro'], ['opus', 'pro'], ['inherit', 'inherit']])('renders default-model %s as the tier %s [FEAT-096]', (alias, tier) => {
    expect(modelLines(renderAntigravityAgent('audit', AGENT('Read').replace('opus', alias)))).toEqual([`model: ${tier}`]);
    expect(ANTIGRAVITY_MODEL_TIERS).toContain(tier);
  });
  it('prefers model over default-model, and inherits without either [FEAT-096]', () => {
    expect(modelLines(renderAntigravityAgent('proxy', AGENT('Read').replace('default-model: opus', 'default-model: opus\nmodel: haiku')))).toEqual(['model: flash']);
    expect(modelLines(renderAntigravityAgent('audit', AGENT('Read').replace('default-model: opus\n', '')))).toEqual(['model: inherit']);
  });
  it.each(['gpt', 'claude-opus-5-5', 'constructor'])('throws naming the agent when the model %s has no Antigravity tier [FEAT-096]', (alias) => {
    expect(() => renderAntigravityAgent('odd', AGENT('Read').replace('opus', alias))).toThrow(`odd: model "${alias}" has no Antigravity model tier`);
  });
  it('gives every shipped agent the tier of its Claude Code model [FEAT-096]', () => {
    const tiers = { flash: [], pro: [], inherit: [] };
    for (const [rel, text] of renderAll(ROOT)) {
      if (!rel.startsWith(`${ANTIGRAVITY_PLUGIN_DIR}/agents/`)) continue;
      const lines = modelLines(text);
      expect(lines, rel).toHaveLength(1);
      tiers[lines[0].slice('model: '.length)].push(rel.split('/conductor-')[1].slice(0, -3));
    }
    expect(tiers).toEqual({
      flash: ['proxy', 'qa'],
      pro: ['analyst', 'audit', 'code', 'define-review', 'plan', 'security', 'spec', 'test-writer', 'ux'],
      inherit: ['docs', 'release'],
    });
  });
  it('names agents with the prefix the Antigravity guard strips to find the role', () => {
    const guard = readFileSync(join(ROOT, 'project-template', '.agents', 'hooks', 'conductor-guard.mjs'), 'utf8');
    expect(guard).toContain(`const AGENT_PREFIX = '${AGENT_NAME_PREFIX}';`);
    expect(agentFrontmatter(renderAntigravityAgent('qa', AGENT('Read'))).split('\n')[1]).toBe(`name: ${AGENT_NAME_PREFIX}qa`);
  });
  it('names the search server under the name the Antigravity guard lets a band agent call [FEAT-097]', () => {
    const plugin = join(ROOT, 'project-template', '.agents', 'plugins', 'code-conductor');
    const [server] = Object.keys(JSON.parse(readFileSync(join(plugin, 'mcp_config.json'), 'utf8')).mcpServers);
    const { name } = JSON.parse(readFileSync(join(plugin, 'plugin.json'), 'utf8'));
    expect(ANTIGRAVITY_SEARCH_SERVER).toBe(`${name}_${server}`);
    const guard = readFileSync(join(ROOT, 'project-template', '.agents', 'hooks', 'conductor-guard.mjs'), 'utf8');
    expect(guard).toContain(`const SEARCH_SERVER = '${ANTIGRAVITY_SEARCH_SERVER}';`);
    expect(ANTIGRAVITY_AGENT_PREAMBLE).toContain(`ServerName ${ANTIGRAVITY_SEARCH_SERVER} and ToolName grep or glob`);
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
    for (const token of ['Claude Code', 'written for', ...CODEX_EXCLUDED]) expect(read(rel)).not.toContain(token);
  });
  // FEAT-087: cc-metrics ships again and runs the reader in its Codex mode.
  it('ships cc-metrics running the reader with --codex and naming Codex\'s session files (FEAT-087)', () => {
    const text = read('cc-metrics/SKILL.md');
    expect(text).toContain('node "$M" --codex \'$ARGUMENTS\'');
    expect(text).toContain('$CODEX_HOME/sessions');
    expect(text).not.toContain('main checkout');
    expect(CODEX_EXCLUDED).toEqual([]);
  });
  const forbidden = ['Skill(', 'Agent(', 'subagent_type', 'CLAUDE_CODE_', '`Explore`', '~/.claude/skills', 'brainstorming', 'writing-plans', 'subagent-driven-development', 'Superpowers skill', '`Agent`', 'SendMessage', 'SubagentHandback'];
  it.each(files)('%s names no tool, skill, agent or variable the Codex install lacks', (rel) => {
    const text = read(rel);
    for (const token of forbidden) expect(text).not.toContain(token);
    for (const [, name] of text.matchAll(/the `([^`]+)` skill/g)) expect(dirs).toContain(name);
  });
  const DISPATCHES = [
    ['analyst', 'cc-spec'], ['ux', 'cc-spec'], ['spec', 'cc-spec'], ['plan', 'cc-plan'],
    ['audit', 'cc-review'], ['qa', 'cc-test'], ['docs', 'cc-docs'], ['release', 'cc-release'],
  ];
  it.each(DISPATCHES)('%s: %s dispatches conductor-%s with spawn_agent and fork_turns "none", and keeps the envelope steps', (role, skill) => {
    const text = read(`${skill}/SKILL.md`);
    expect(text).toContain(`\`agent_type\` set to \`"conductor-${role}"\``);
    expect(text).toContain('`fork_turns` set to `"none"`');
    expect(text).toContain('`spawn_agent`');
    expect(text).toContain(`orchestrate.mjs" envelope ${role}`);
    expect(text).toContain('orchestrate.mjs" envelope --clear');
    const names = [...text.matchAll(/`task_name` set to `"([^"]*)"`/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^[a-z0-9_]+$/);
  });
  it.each(['cc-spec', 'cc-plan', 'cc-review', 'cc-test', 'cc-docs', 'cc-release'])('%s has no not-dispatched line for Codex and no Agent({', (skill) => {
    const text = read(`${skill}/SKILL.md`);
    expect(text).not.toContain('not dispatched: band agents are not installed for Codex');
    expect(text).not.toContain('Agent({');
  });
  it('cc-orchestrate dispatches every role through spawn_agent, confined and with no model (FEAT-088)', () => {
    const text = read('cc-orchestrate/SKILL.md');
    expect(text).toContain('`agent_type` set to `"conductor-<role>"`, `fork_turns` set to `"none"`');
    expect(text).toContain('never do the role\'s work in this session');
    expect(text).toContain('Pass no model');
    expect(text).not.toContain("call's `model` parameter");
    expect(text).toContain('node "$S/orchestrate.mjs" start $ARGUMENTS');
  });
  it('cc-orchestrate says which steps need approval and what the sandbox leaves uncovered (FEAT-088)', () => {
    const text = read('cc-orchestrate/SKILL.md');
    for (const phrase of ['## On Codex', '`.git` is read-only in the default sandbox', 'If approvals are off or it is refused', 'not covered for no network access in the Codex sandbox']) expect(text).toContain(phrase);
  });
  it('cc-orchestrate gives PowerShell forms with no nested shell, and stops on two different session ids (FEAT-088, #538)', () => {
    const text = read('cc-orchestrate/SKILL.md');
    expect(text).not.toMatch(/bash -c '/);
    expect(text).toContain("`--known-failure 'tests/x.test.js > suite'`");
    expect(text).toContain('`cmd /c "node .claude/scripts/orchestrate.mjs handback <role> < <that file>"`');
    expect(text).toContain('On `ORCH_SESSION_ID_CONFLICT`, report it and stop.');
    expect(text).not.toContain('two-id warning');
    expect(text).toContain('or holds a space and ends in `\\`, which gains a stray `"`');
  });
  it.each(['cc-spec', 'cc-plan'])('%s stops on a run live in this session, which Codex can now have (FEAT-088)', (skill) => {
    expect(read(`${skill}/SKILL.md`)).toContain('continue with `/cc-orchestrate`, or end the run.');
  });
  it('the Codex preamble no longer says the agents are not installed', () => {
    expect(CODEX_PREAMBLE).not.toContain('not installed');
    expect(CODEX_PREAMBLE).not.toContain('Agent(');
  });
});

describe('renderCodexAgent (FEAT-089, AC1)', () => {
  const rendered = renderAll(ROOT);
  const sources = readdirSync(join(ROOT, AGENT_SOURCE_DIR)).filter((f) => f.endsWith('.md')).sort();
  const roleOf = (file) => file.replace(/\.md$/, '');
  const tomlOf = (role) => rendered.get(`.codex/agents/conductor-${role}.toml`);
  const body = (src) => src.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^\n+/, '');
  const substituted = (role, text) => (harness.CODEX_AGENT_SUBSTITUTIONS[role] ?? []).reduce((t, [from, to]) => t.replace(from, () => to), text);

  it('renderAll returns one conductor-<role>.toml per agent source under .codex/agents/', () => {
    expect(sources).toHaveLength(13);
    expect([...rendered.keys()].filter((k) => k.startsWith('.codex/agents/')).sort()).toEqual(sources.map((f) => `.codex/agents/conductor-${roleOf(f)}.toml`).sort());
  });
  it.each(sources)('%s has exactly name, description and developer_instructions, in that order, and no model, sandbox or approval key', (file) => {
    const role = roleOf(file);
    const text = tomlOf(role);
    expect([...text.matchAll(/^(\w+) = /gm)].map((m) => m[1])).toEqual(['name', 'description', 'developer_instructions']);
    expect(text).toContain(`name = "conductor-${role}"\n`);
    expect(text).not.toMatch(/^\s*(model|sandbox|approval)\w*\s*=/m);
  });
  it.each(sources)('%s names no Claude model, fast model, CLAUDE.md or ~/.claude/', (file) => {
    const text = tomlOf(roleOf(file));
    for (const token of ['haiku', 'opus', 'sonnet', 'fast model', 'CLAUDE.md', '~/.claude/']) expect(text).not.toContain(token);
  });
  it('conductor-proxy.toml holds the two proxy substitutions', () => {
    expect(tomlOf('proxy')).toContain('Reads one raw developer request in its own context,');
    expect(tomlOf('proxy')).toContain("You run in your own context, on the session's model, so the core model reads only clean, structured work.");
  });
  // FEAT-086: both texts hold on Claude Code only, in the layout shared with it and in the Codex-only one.
  it.each([['shared', (text) => text], ['Codex-only', toCodexPaths]])('conductor-audit and conductor-docs say what holds on Codex, in the %s layout', (_, layout) => {
    const [audit, docs] = ['audit', 'docs'].map((role) => layout(tomlOf(role)));
    expect(audit).toContain("The project's AGENTS.md is also loaded into your context.");
    expect(audit).not.toMatch(/no AGENTS\.md is loaded/);
    expect(docs).toContain('In the rules template under `project-template/`, edit only between `<!-- cc:managed:start -->`');
    expect(docs).not.toContain('project-template/AGENTS.md');
  });
  it('the OpenCode agents keep the Claude Code texts', () => {
    expect(rendered.get('.opencode/agent/conductor-audit.md')).toContain('no CLAUDE.md is loaded into your context.');
    expect(rendered.get('.opencode/agent/conductor-docs.md')).toContain('In `project-template/CLAUDE.md`, edit only between');
  });
  it('conductor-define-review.toml names the Codex copy of critical-review', () => {
    expect(tomlOf('define-review')).toContain('.agents/skills/conductor-critical-review/SKILL.md');
  });
  it.each(sources)('%s: reversing the string escaping gives the preamble and the substituted body', (file) => {
    const role = roleOf(file);
    const source = readFileSync(join(ROOT, AGENT_SOURCE_DIR, file), 'utf8').replace(/\r\n/g, '\n');
    const raw = /developer_instructions = \"\"\"\n([\s\S]*)\"\"\"\n$/.exec(tomlOf(role))[1];
    const reversed = raw.replace(/\\([\"\\])/g, '$1');
    const want = `${harness.CODEX_AGENT_PREAMBLE}\n\n${body(substituted(role, source)).replace(/CLAUDE\.md/g, 'AGENTS.md')}`;
    expect(reversed).toBe(want);
  });
  it('escapes backslash and double quote so no source text closes the string', () => {
    const text = '---\nname: t\ndescription: say "hi" \\ there\ntools: Read\n---\n\nA \"\"\" and a \\ and a "quote".\n';
    const out = harness.renderCodexAgent('t', text);
    const raw = /developer_instructions = \"\"\"\n([\s\S]*)\"\"\"\n$/.exec(out)[1];
    expect(raw).not.toMatch(/(?<!\\)"/);
    expect(raw.replace(/\\([\"\\])/g, '$1')).toContain('A \"\"\" and a \\ and a "quote".');
    expect(out).toContain('description = "say \\"hi\\" \\\\ there"');
  });
  it('throws naming the file for a control character other than newline and tab', () => {
    const make = (c) => `---\nname: t\ndescription: d\ntools: Read\n---\n\nbody ${c} end\n`;
    expect(() => harness.renderCodexAgent('t', make('\u0001'))).toThrow('t: control character U+0001');
    expect(() => harness.renderCodexAgent('t', make('\r'))).toThrow('U+000D');
    expect(() => harness.renderCodexAgent('t', make('\t'))).not.toThrow();
  });
  it('throws naming the agent when a Codex agent substitution matches nowhere or twice', () => {
    const source = readFileSync(join(ROOT, AGENT_SOURCE_DIR, 'proxy.md'), 'utf8');
    const anchor = harness.CODEX_AGENT_SUBSTITUTIONS.proxy[0][0];
    expect(() => harness.renderCodexAgent('proxy', source.replace(anchor, 'gone'))).toThrow('proxy: Codex agent substitution 1 matched 0 times, expected 1');
    expect(() => harness.renderCodexAgent('proxy', `${source}\n${anchor}\n`)).toThrow('matched 2 times');
  });
});
