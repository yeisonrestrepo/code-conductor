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

// The rendered runtime keeps a .claude reference only where it is pinned below: a later source
// change that adds a project .claude/ path fails here until the rule table covers it.
const LEFTOVER = /[\w.~$/-]*\.claude\b[\w./*-]*/g;
const leftovers = (text) => [...new Set(toCodexPaths(text).match(LEFTOVER) ?? [])].sort();

const PINNED_LEFTOVERS = {
  // A comment ("with no .claude/ the append throws") and the hooks docs URL.
  'project-template/.claude/hooks/pre-tool-use.mjs': ['.claude/', '//code.claude.com/docs/en/hooks'],
  'project-template/.claude/hooks/context-guard.sh': [],
  'project-template/.claude/hooks/verbosity-remind.sh': ['$HOME/.claude/memory/verbosity.md'],
  'project-template/.codex/hooks/conductor-guard.mjs': [],
  'project-template/.codex/hooks/conductor-context.mjs': [],
  'lib/installer/merge-md.mjs': [],
};

describe('rendered runtime: pinned .claude leftovers (FEAT-085)', () => {
  it('pins the runtime file list', () => {
    expect(codexRuntimeFiles(ROOT).map((f) => f.source)).toEqual(expect.arrayContaining(Object.keys(PINNED_LEFTOVERS).filter((k) => !k.includes('.codex/'))));
  });
  it.each(Object.entries(PINNED_LEFTOVERS))('%s', (rel, expected) => {
    expect(leftovers(readFileSync(join(ROOT, rel), 'utf8'))).toEqual(expected);
  });
  it.each(readdirSync(join(ROOT, 'scripts')).filter((n) => n.endsWith('.mjs')))('scripts/%s keeps no project .claude/memory, scripts, hooks or lib path', (name) => {
    const rendered = toCodexPaths(readFileSync(join(ROOT, 'scripts', name), 'utf8'));
    expect(rendered).not.toMatch(/(?<![\w/.~$-])\.claude\/(memory|scripts|hooks|lib)\b/);
    expect(rendered).not.toMatch(/'\.claude', '(memory|scripts|hooks)'/);
    expect(rendered).not.toMatch(/basename\(parent\) === '\.claude'/);
  });
});

describe('rendered Codex skills (FEAT-085)', () => {
  const skillsDir = join(ROOT, 'project-template', '.agents', 'skills');
  it.each(readdirSync(skillsDir))('%s names no project .claude/memory, scripts, hooks or lib path', (name) => {
    const rendered = toCodexPaths(readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8'));
    expect(rendered).not.toMatch(/(?<![\w/.~$-])\.claude\/(memory|scripts|hooks|lib|\.flow-events|release-profile)/);
  });
  it('points memory at .conductor/memory/, outside .codex/ and .agents/', () => {
    const rendered = toCodexPaths(readFileSync(join(skillsDir, 'cc-checkpoint', 'SKILL.md'), 'utf8'));
    expect(rendered).toContain('.conductor/memory/project.md');
    expect(rendered).not.toMatch(/\.(codex|agents)\/memory/);
  });
});
