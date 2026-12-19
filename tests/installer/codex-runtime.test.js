import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCodexPaths, isCodexOnly, codexRuntimeFiles } from '../../lib/installer/codex-runtime.mjs';

// FEAT-085 (#485): a Codex-only install renders the shipped sources into the Codex layout.
// Code goes to .codex/ (read-only under Codex), state to .conductor/memory/ (writable).
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// The text codex-runtime.mjs adds around the guard's flow-log write, and the shell hook's log folder, written out.
const JS_LINKED_FLOW = "if ([dirname(path), path, `${path}.tmp`, join(dirname(path), '.flow-events.lock')].some((p) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())) return;";
const SH_LOGDIR = [
  'case "${BASH_SOURCE[0]}" in',
  '    */*|*\\\\*) _logdir="${BASH_SOURCE[0]%[/\\\\]*}/../logs" ;;',
  '    *)        _logdir="../logs" ;;',
  'esac',
].join('\n');

describe('toCodexPaths: the rule table (FEAT-085)', () => {
  it.each([
    ['node .claude/scripts/resume-read.mjs', 'node .codex/scripts/resume-read.mjs'],
    ['`.claude/memory/project.md`', '`.conductor/memory/project.md`'],
    ["'.claude/hooks/pre-tool-use.mjs'", "'.codex/hooks/pre-tool-use.mjs'"],
    ["import '../.claude/lib/x'", "import '../.claude/lib/x'"],
    ['.claude/.flow-events.jsonl', '.codex/logs/.flow-events.jsonl'],
    ['.claude/release-profile.json', '.conductor/memory/release-profile.json'],
    ['node .claude/flow-status.mjs --detail', 'node .codex/flow-status.mjs --detail'],
    ['the PreToolUse command in `.claude/settings.json`', 'the PreToolUse command in `.codex/hooks.json`'],
    ['where the project ignores `.claude/`.', 'where the project ignores `.conductor/memory/`.'],
    ['.claude/memory/bash-scan-allowlist.txt', '.codex/bash-scan-allowlist.txt'],
    ["['.claude', 'memory', 'bash-scan-allowlist.txt']", "['.codex', 'bash-scan-allowlist.txt']"],
    ["['.claude', 'memory', 'band-envelope.json']", "['.conductor', 'memory', 'band-envelope.json']"],
    ["join(root, '.claude', 'scripts', 'x.mjs')", "join(root, '.codex', 'scripts', 'x.mjs')"],
    ["join(ROOT, '.claude', 'hooks', 'pre-tool-use.mjs')", "join(ROOT, '.codex', 'hooks', 'pre-tool-use.mjs')"],
    ["const path = join(payload.cwd, '.claude', '.flow-events.jsonl');", `const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', '.flow-events.jsonl'); ${JS_LINKED_FLOW}`],
    ["basename(parent) === '.claude' ? a : b", "basename(parent) === '.codex' ? a : b"],
    ["for (const marker of [RUN_FILE, '.claude'])", "for (const marker of [RUN_FILE, '.codex'])"],
    ["if (existsSync(join(dir, '.claude'))) return dir;", "if (existsSync(join(dir, '.codex'))) return dir;"],
    ["dir === '.claude' && (file === '.flow-events.jsonl'", "(dir === '.conductor' || (dir === 'logs' && parts.at(-3)?.toLowerCase() === '.codex')) && (file === '.flow-events.jsonl'"],
    ["'.claude/hooks/**', 'project-template/.claude/hooks/**',", "'.codex/**', 'project-template/.claude/hooks/**',"],
    ['_mem="${CC_PROJECT_ROOT:-.}/.claude/memory"', '_mem="${CC_PROJECT_ROOT:-.}/.conductor/memory"'],
    ['_f="$_dir/.claude/memory/verbosity.md"', '_f="$_dir/.conductor/memory/verbosity.md"'],
    ['_logdir="$HOME/.claude/logs"', SH_LOGDIR],
    ['    mkdir -p "$HOME/.claude/logs" 2>/dev/null', '    _linked || mkdir -p "$_logdir" 2>/dev/null'],
    ['find "$HOME/.claude/logs/.verbosity-fence-warned" -mmin -60', 'find "$_logdir/.verbosity-fence-warned" -mmin -60'],
    ['if [ -e "$_logdir" ] && [ ! -d "$_logdir" ]; then', 'if _linked; then\n    echo "[verbosity-remind] not logging through a link in .codex/logs/" >&2\nelif [ -e "$_logdir" ] && [ ! -d "$_logdir" ]; then'],
    ["const EVENTS_REL = ['.claude', '.flow-events.jsonl'];", "const EVENTS_REL = ['logs', '.flow-events.jsonl'];"],
    ['readTail(join(workingDir(session), ...EVENTS_REL))', 'readTail(join(dirname(fileURLToPath(import.meta.url)), ...EVENTS_REL))'],
    ["import { join, resolve } from 'node:path';", "import { dirname, join, resolve } from 'node:path';"],
    ["import { posix, join, resolve, dirname, relative, isAbsolute, sep } from 'node:path';", "import { posix, join, resolve, dirname, relative, isAbsolute, sep } from 'node:path';\nimport { fileURLToPath } from 'node:url';"],
    ['.claude/.flow-events.*', '.codex/logs/'],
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

  const LOCAL_ONLY = ['personal.md', 'session-snapshot.json', 'session-snapshot.md', '*.tmp'].map((n) => `.conductor/memory/${n}`);
  it('re-includes .conductor/memory/ in the managed .gitignore block, keeping the line ending', () => {
    const lf = toCodexPaths('.claude/memory/turn-count.txt\n.conductor/\n.claude/.flow-events.*\n');
    expect(lf).toBe(`.conductor/memory/turn-count.txt\n.conductor/*\n!.conductor/memory/\n${LOCAL_ONLY.join('\n')}\n.codex/logs/\n`);
    expect(toCodexPaths('a\r\n.conductor/\r\nb\r\n')).toBe(`a\r\n.conductor/*\r\n!.conductor/memory/\r\n${LOCAL_ONLY.join('\r\n')}\r\nb\r\n`);
  });

  it('renders the shipped gitignore so turn-count stays ignored and project.md does not', () => {
    const text = toCodexPaths(readFileSync(join(ROOT, 'project-template', 'gitignore'), 'utf8')).replace(/\r/g, '');
    const lines = text.split('\n');
    expect(lines).toContain('.conductor/memory/turn-count.txt');
    expect(lines).toContain('.conductor/memory/orchestrator-run.json');
    expect(lines.indexOf('!.conductor/memory/')).toBe(lines.indexOf('.conductor/*') + 1);
    expect(lines).not.toContain('.conductor/');
    expect(lines).toContain('.codex/logs/');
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
  // The profile record (FEAT-084): a Codex-only install writes a strict-only profile.mjs, so both hooks resolve
  // strict whatever a planted .claude/conductor.json says (pinned in codex-only-install.test.js).
  'project-template/.claude/hooks/pre-tool-use.mjs': ['.claude', '.claude/', '.claude/conductor.json.', '//code.claude.com/docs/en/hooks', 'project-template/.claude/agents/.'],
  'project-template/.claude/hooks/verbosity-remind.sh': ['$HOME/.claude/memory/verbosity.md', '.claude', '.claude/conductor.json'],
  'scripts/conductor-db.mjs': ['/.claude/scripts/conductor-db.mjs'],
  'scripts/doc-locations.mjs': ['.claude', '.claude/agents', '.claude/commands', '.claude/plans', '.claude/specs'],
  'scripts/orchestrate.mjs': [
    '.claude/.', '.claude/agents/**', '.claude/claude.md', '.claude/commands/**',
    '.claude/review-loop.settings.json', '.claude/settings.local.json',
    'project-template/.claude/agents/**', 'project-template/.claude/commands/**', 'project-template/.claude/flow-status.mjs',
    'project-template/.claude/hooks/**', 'project-template/.claude/memory/bash-scan-allowlist.txt',
    'project-template/.claude/review-loop.settings.json', 'project-template/.claude/settings.json',
    'project-template/.claude/settings.local.json', 'project-template/.claude/skills/**',
  ],
  'scripts/resume-read.mjs': ['/.claude/scripts/resume-read.mjs'],
  'scripts/session-id.mjs': ['/.claude/scripts/session-id.mjs'],
  'scripts/session-metrics.mjs': ['.claude'],
  'scripts/ticket.mjs': ['.claude/'],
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

// Guard 6's write surface. In the Claude Code layout `.conductor/**` holds no protected file; here memory,
// the release profile, the flow log and the hook log live there, so the render names the run's own folders.
describe('the rendered orchestrator write surface (FEAT-085)', () => {
  const GUARD = 'project-template/.claude/hooks/pre-tool-use.mjs';
  const ROUTER = 'scripts/orchestrate.mjs';
  const RUN_FILES = ['orchestrator-run.json', 'band-envelope.json', 'session-snapshot.json'].map((n) => `.conductor/memory/${n}`);
  const FOLDERS = ['handback', 'review', 'delegate', 'ticket', 'writeback', 'release', 'proxy'].map((n) => `.conductor/${n}/**`);
  const guardList = () => JSON.parse(/ORCH_WRITE_SURFACE = (\[[^\]]*\])/.exec(render(GUARD))[1].replace(/'/g, '"'));
  const routerList = () => JSON.parse(/WRITE_SURFACE = \[RUN_FILE, ENVELOPE_FILE, ([^\]]*)\]/.exec(render(ROUTER))[1].replace(/'/g, '"').replace(/^/, '[').replace(/$/, ']'));

  it('holds the three run files and the run folders, the same in the guard and the router', () => {
    expect(guardList()).toEqual([...RUN_FILES, ...FOLDERS, '.conductor/security-pre-existing.txt']);
    expect([...RUN_FILES.slice(0, 2), ...routerList()]).toEqual(guardList());
  });
  it('still escalates a plan task that declares any path under .conductor/', () => {
    expect(render(ROUTER)).toContain("reachesList(glob, [...WRITE_SURFACE, '.conductor/**'])");
  });
  it('covers every .conductor/ folder the shipped scripts and skills name, so a new one fails here', () => {
    const named = new Set();
    for (const rel of RENDERED.filter((r) => /^(scripts|project-template\/\.agents\/skills)\//.test(r) || r === 'project-template/CLAUDE.md')) {
      for (const [, dir] of readFileSync(join(ROOT, rel), 'utf8').matchAll(/\.conductor\/([a-z]+)(?=[/'])/g)) named.add(`.conductor/${dir}/**`);
    }
    expect([...named].sort()).toEqual([...FOLDERS].sort());
  });
  it('tells the orchestrator the same surface in cc-orchestrate', () => {
    const skill = render('project-template/.agents/skills/cc-orchestrate/SKILL.md');
    expect(skill).not.toContain('`.conductor/**`');
    for (const glob of guardList()) expect(skill).toContain(`\`${glob}\``);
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

// BUG-127: the hooks run outside Codex's sandbox, so their logs live in .codex/logs/, which the sandboxed agent
// cannot write, and each hook finds that folder from its own file, never from the payload or the working folder.
describe('the Codex-only logs live in .codex/logs/ (BUG-127)', () => {
  it('the rendered guard keeps its flow log beside itself, never under payload.cwd (BUG-127)', () => {
    const guard = render('project-template/.claude/hooks/pre-tool-use.mjs');
    expect(guard).toContain("import { fileURLToPath } from 'node:url';");
    expect(guard).toContain("const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', '.flow-events.jsonl'); ");
    for (const gone of ["payload.cwd, '.", '.conductor/logs', '.conductor/.flow-events', "'.conductor', '.flow-events"]) {
      expect(guard).not.toContain(gone);
    }
    expect(guard).toContain("Guard 4: .codex/logs/.flow-events.jsonl is the hook");
  });

  it('the rendered verbosity-remind.sh takes its log folder from its own path (BUG-127)', () => {
    const hook = render('project-template/.claude/hooks/verbosity-remind.sh');
    expect(hook).toContain(SH_LOGDIR);
    expect(hook).toContain('for _p in "$_logdir" "$_logfile" "$_logdir/.verbosity-fence-warned"; do');
    const assigned = hook.split('\n').filter((line) => /_logdir="/.test(line));
    for (const line of assigned) expect(SH_LOGDIR.split('\n')).toContain(line);
    expect(hook).not.toContain('.conductor/logs');
    expect(hook).not.toContain('CC_PROJECT_ROOT:-.}/.conductor"');
    expect(hook.split('"$_logdir/.verbosity-fence-warned"').length - 1).toBeGreaterThanOrEqual(2);
  });

  it('the rendered flow-status.mjs reads the flow log beside itself (BUG-127)', () => {
    const status = render('project-template/.claude/flow-status.mjs');
    expect(status).toContain("import { dirname, join, resolve } from 'node:path';");
    expect(status).toContain("const EVENTS_REL = ['logs', '.flow-events.jsonl'];");
    expect(status).toContain('readTail(join(dirname(fileURLToPath(import.meta.url)), ...EVENTS_REL))');
    expect(status).not.toContain('join(workingDir(session)');
    expect(status).not.toContain('.conductor');
  });

  it('the rendered cc-flow skill names .codex/logs/.flow-events.jsonl (BUG-127)', () => {
    const skill = render('project-template/.agents/skills/cc-flow/SKILL.md');
    expect(skill).toContain('.codex/logs/.flow-events.jsonl');
    expect(skill).not.toContain('.conductor/.flow-events');
  });
});
