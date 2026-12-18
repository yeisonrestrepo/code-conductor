import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCodexPaths, isCodexOnly, codexRuntimeFiles } from '../../lib/installer/codex-runtime.mjs';

// FEAT-085 (#485): a Codex-only install renders the shipped sources into the Codex layout.
// Code goes to .codex/ (read-only under Codex), state to .conductor/memory/ (writable).
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('toCodexPaths: the rule table (FEAT-085)', () => {
  it.each([
    ['node .claude/scripts/resume-read.mjs', 'node .codex/scripts/resume-read.mjs'],
    ['`.claude/memory/project.md`', '`.conductor/memory/project.md`'],
    ["'.claude/hooks/pre-tool-use.mjs'", "'.codex/hooks/pre-tool-use.mjs'"],
    ["import '../.claude/lib/x'", "import '../.claude/lib/x'"],
    ['.claude/.flow-events.jsonl', '.conductor/.flow-events.jsonl'],
    ['.claude/release-profile.json', '.conductor/memory/release-profile.json'],
    ['node .claude/flow-status.mjs --detail', 'node .codex/flow-status.mjs --detail'],
    ['the PreToolUse command in `.claude/settings.json`', 'the PreToolUse command in `.codex/hooks.json`'],
    ['where the project ignores `.claude/`.', 'where the project ignores `.conductor/memory/`.'],
    ['.claude/memory/bash-scan-allowlist.txt', '.codex/bash-scan-allowlist.txt'],
    ["['.claude', 'memory', 'bash-scan-allowlist.txt']", "['.codex', 'bash-scan-allowlist.txt']"],
    ["['.claude', 'memory', 'band-envelope.json']", "['.conductor', 'memory', 'band-envelope.json']"],
    ["join(root, '.claude', 'scripts', 'x.mjs')", "join(root, '.codex', 'scripts', 'x.mjs')"],
    ["join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs')", "join(ROOT, '.codex', 'hooks', 'pre-tool-use.mjs')"],
    ["join(payload.cwd, '.claude', '.flow-events.jsonl')", "join(payload.cwd, '.conductor', '.flow-events.jsonl')"],
    ["basename(parent) === '.claude' ? a : b", "basename(parent) === '.codex' ? a : b"],
    ["for (const marker of [RUN_FILE, '.claude'])", "for (const marker of [RUN_FILE, '.codex'])"],
    ["if (existsSync(join(dir, '.claude'))) return dir;", "if (existsSync(join(dir, '.codex'))) return dir;"],
    ["dir === '.claude' && (file === '.flow-events.jsonl'", "dir === '.conductor' && (file === '.flow-events.jsonl'"],
    ["'.claude/hooks/**', 'project-template/.claude/hooks/**',", "'.codex/**', 'project-template/.claude/hooks/**',"],
    ['_mem="${CC_PROJECT_ROOT:-.}/.claude/memory"', '_mem="${CC_PROJECT_ROOT:-.}/.conductor/memory"'],
    ['_f="$_dir/.claude/memory/verbosity.md"', '_f="$_dir/.conductor/memory/verbosity.md"'],
    ['_logdir="$HOME/.claude/logs"', '_logdir="${CC_PROJECT_ROOT:-.}/.conductor/logs"'],
    ["mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });", "mkdirSync(join(dir, '.codex'), { recursive: true });"],
  ])('renders %s', (source, rendered) => {
    expect(toCodexPaths(source)).toBe(rendered);
  });

  it.each([
    '~/.claude/skills/critical-review/SKILL.md',
    '_mem_file="$HOME/.claude/memory/verbosity.md"',
    "'project-template/.claude/memory/bash-scan-allowlist.txt'",
    "join(home, '.claude', 'agents')",
    '.claude/agents/',
    'CLAUDE.md',
  ])('leaves %s alone', (source) => {
    expect(toCodexPaths(source)).toBe(source);
  });

  it('re-includes .conductor/memory/ in the managed .gitignore block, keeping the line ending', () => {
    const lf = toCodexPaths('.claude/memory/turn-count.txt\n.conductor/\n.claude/.flow-events.*\n');
    expect(lf).toBe('.conductor/memory/turn-count.txt\n.conductor/*\n!.conductor/memory/\n.conductor/.flow-events.*\n');
    expect(toCodexPaths('a\r\n.conductor/\r\nb\r\n')).toBe('a\r\n.conductor/*\r\n!.conductor/memory/\r\nb\r\n');
  });

  it('renders the shipped gitignore so turn-count stays ignored and project.md does not', () => {
    const text = toCodexPaths(readFileSync(join(ROOT, 'project-template', 'gitignore'), 'utf8')).replace(/\r/g, '');
    const lines = text.split('\n');
    expect(lines).toContain('.conductor/memory/turn-count.txt');
    expect(lines).toContain('.conductor/memory/orchestrator-run.json');
    expect(lines.indexOf('!.conductor/memory/')).toBe(lines.indexOf('.conductor/*') + 1);
    expect(lines).not.toContain('.conductor/');
    expect(text).not.toMatch(/\.claude/);
  });
});

describe('isCodexOnly (FEAT-085)', () => {
  it.each([
    [{ codex: true }, true],
    [{ codex: true, claude: true }, false],
    [{ codex: true, opencode: true }, false],
    [{ codex: true, antigravity: true }, false],
    [{}, false],
    [{ claude: true }, false],
  ])('%j -> %s', (flags, expected) => {
    expect(isCodexOnly(flags)).toBe(expected);
  });
});

// Every file a Codex-only install renders keeps a .claude reference only where it is pinned
// below, so a later source change that adds one fails here until the rule table covers it.
const LEFTOVER = /[\w.~$/-]*\.claude\b[\w./*-]*/g;
const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const SKILL_FILES = walk('project-template/.agents/skills');
const RENDERED = [
  ...codexRuntimeFiles(ROOT).map((f) => f.source),
  ...walk('project-template/.codex'),
  ...SKILL_FILES,
  'project-template/CLAUDE.md', 'lean/project-template/CLAUDE.md', 'project-template/gitignore',
  ...['project.md', 'context-threshold.txt', 'bash-scan-allowlist.txt'].map((n) => `project-template/.claude/memory/${n}`),
];
const render = (rel) => toCodexPaths(readFileSync(join(ROOT, rel), 'utf8'));
const leftovers = (rel) => [...new Set(render(rel).match(LEFTOVER) ?? [])].sort();

// Each one is a home path, a path inside project-template/, a comment, or a Claude Code surface
// (agents, skills, settings) that Codex does not have and #486 rewords.
const PINNED_LEFTOVERS = {
  // The profile record (FEAT-084): profile.mjs is not shipped to .codex/, so both hooks resolve
  // strict whatever a planted .claude/conductor.json says (pinned in codex-only-install.test.js).
  'project-template/.claude/hooks/pre-tool-use.mjs': ['.claude', '.claude/', '.claude/conductor.json.', '//code.claude.com/docs/en/hooks'],
  'project-template/.claude/hooks/verbosity-remind.sh': ['$HOME/.claude/memory/verbosity.md', '.claude', '.claude/conductor.json'],
  'scripts/conductor-db.mjs': ['/.claude/scripts/conductor-db.mjs'],
  'scripts/doc-locations.mjs': ['.claude', '.claude/agents', '.claude/commands', '.claude/plans', '.claude/specs'],
  'scripts/orchestrate.mjs': [
    '.claude', '.claude/.', '.claude/agents/', '.claude/agents/**', '.claude/claude.md', '.claude/commands/**',
    '.claude/review-loop.settings.json', '.claude/settings.local.json', '.claude/skills/', '.claude/skills/**',
    'project-template/.claude/agents/**', 'project-template/.claude/commands/**', 'project-template/.claude/flow-status.mjs',
    'project-template/.claude/hooks/**', 'project-template/.claude/memory/bash-scan-allowlist.txt',
    'project-template/.claude/review-loop.settings.json', 'project-template/.claude/settings.json',
    'project-template/.claude/settings.local.json', 'project-template/.claude/skills/**', '~/.claude/agents/',
  ],
  'scripts/resume-read.mjs': ['/.claude/scripts/resume-read.mjs'],
  'scripts/session-id.mjs': ['/.claude/scripts/session-id.mjs'],
  'scripts/session-metrics.mjs': ['.claude'],
  'scripts/ticket.mjs': ['.claude/'],
  'project-template/.agents/skills/cc-resume/SKILL.md': ['~/.claude/memory/conductor-version.md'],
};

describe('every rendered file: pinned .claude leftovers (FEAT-085)', () => {
  it('renders flow-status.mjs for cc-flow', () => {
    expect(codexRuntimeFiles(ROOT)).toContainEqual({ source: 'project-template/.claude/flow-status.mjs', target: '.codex/flow-status.mjs' });
  });
  it.each(RENDERED)('%s', (rel) => {
    expect(leftovers(rel)).toEqual(PINNED_LEFTOVERS[rel] ?? []);
  });
  it('pins only files that are rendered', () => {
    for (const rel of Object.keys(PINNED_LEFTOVERS)) expect(RENDERED).toContain(rel);
  });
});

describe('rendered Codex skills (FEAT-085)', () => {
  it('points memory at .conductor/memory/, outside .codex/ and .agents/', () => {
    const rendered = render('project-template/.agents/skills/cc-checkpoint/SKILL.md');
    expect(rendered).toContain('.conductor/memory/project.md');
    expect(rendered).not.toMatch(/\.(codex|agents)\/memory/);
  });
  it('runs the shipped flow-status.mjs from .codex/', () => {
    expect(render('project-template/.agents/skills/cc-flow/SKILL.md')).toContain('node .codex/flow-status.mjs --detail');
  });
  it('tells cc-init where the guard is wired and how to reinstall it', () => {
    const rendered = render('project-template/.agents/skills/cc-init/SKILL.md');
    expect(rendered).toContain('PreToolUse command in `.codex/hooks.json`');
    expect(rendered).toContain('npx code-conductor --project --codex');
  });
  // #484 deferred this: the shared commands write CLAUDE.md, which Codex ignores once AGENTS.md
  // holds the rules; a Codex-only install has no shared commands, only these renders, and the
  // BUG-118 render already names AGENTS.md, so the path rules must not bring CLAUDE.md back.
  it.each(SKILL_FILES)('%s names AGENTS.md, never CLAUDE.md', (rel) => {
    expect(render(rel)).not.toContain('CLAUDE.md');
  });
  it('writes - Specs: and - Plans: to AGENTS.md in cc-stack', () => {
    const rendered = render('project-template/.agents/skills/cc-stack/SKILL.md');
    expect(rendered).toMatch(/Act only when both `- Specs:` and `- Plans:` are absent/);
    expect(rendered).toContain('AGENTS.md records - Specs: but not - Plans:');
  });
});

describe('doc-locations in the Codex render (FEAT-085)', () => {
  it('drops .claude/specs from the discovery candidates', () => {
    const rendered = render('scripts/doc-locations.mjs').replace(/\r/g, '');
    expect(rendered).toContain("export const CANDIDATE_PAIRS = [\n  { specs: 'docs/specs', plans: 'docs/plans' },");
  });
});
