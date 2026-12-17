// FEAT-084: lean instruction text. A strict install must stay byte-identical to the
// shipped sources, and a lean install must swap in the lean text without ever
// duplicating a section on re-run.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { tmpdir } from 'node:os';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployGlobal, deployProject } from '../../lib/installer/deploy.mjs';
import { SENTINEL_START } from '../../lib/installer/merge-md.mjs';
import { resolveProfile } from '../../project-template/.claude/hooks/profile.mjs';
import { run as runCli } from '../../bin/code-conductor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEAN_SKILLS = ['memory-first', 'agent-delegation', 'verbosity'];
const src = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const quiet = { warn: () => {}, report: () => {} };

function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p).split(sep).join('/')] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

// `## ` sections of a text, keyed by heading, with the managed preamble under ''.
function sections(text) {
  const out = {};
  let key = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) key = line;
    out[key] = (out[key] ?? '') + line + '\n';
  }
  return out;
}

let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'cc-lean-')); });
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

const dirs = (...names) => names.map((n) => { const d = join(tmp, n); mkdirSync(d); return d; });

describe('strict install is byte-identical to today', () => {
  it('writes the shipped CLAUDE.md and skills unchanged, and no lean path', () => {
    const [home, cwd] = dirs('home', 'cwd');
    deployGlobal(ROOT, home, quiet);
    deployProject(ROOT, cwd, quiet);
    expect(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe(src('global', 'CLAUDE.md'));
    expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe(src('project-template', 'CLAUDE.md'));
    for (const name of LEAN_SKILLS) {
      expect(readFileSync(join(home, '.claude', 'skills', name, 'SKILL.md'), 'utf8')).toBe(src('skills', name, 'SKILL.md'));
    }
    const paths = [...Object.keys(snapshot(home)), ...Object.keys(snapshot(cwd))];
    expect(paths.filter((p) => p.split('/').includes('lean'))).toEqual([]);
  });

  it('an explicit strict profile installs exactly what the default does', () => {
    const [h1, c1, h2, c2] = dirs('h1', 'c1', 'h2', 'c2');
    deployGlobal(ROOT, h1, quiet);
    deployProject(ROOT, c1, quiet);
    deployGlobal(ROOT, h2, { ...quiet, profile: 'strict' });
    deployProject(ROOT, c2, { ...quiet, profile: 'strict' });
    expect(snapshot(h2)).toEqual(snapshot(h1));
    expect(snapshot(c2)).toEqual(snapshot(c1));
  });
});

describe('lean install', () => {
  const lean = { ...quiet, profile: 'lean' };

  it('writes the lean CLAUDE.md files and lean skills', () => {
    const [home, cwd] = dirs('home', 'cwd');
    deployGlobal(ROOT, home, lean);
    deployProject(ROOT, cwd, lean);
    expect(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe(src('lean', 'global', 'CLAUDE.md'));
    expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    for (const name of LEAN_SKILLS) {
      expect(readFileSync(join(home, '.claude', 'skills', name, 'SKILL.md'), 'utf8')).toBe(src('lean', 'skills', name, 'SKILL.md'));
    }
    expect(readFileSync(join(home, '.claude', 'skills', 'code-simplifier', 'SKILL.md'), 'utf8')).toBe(src('skills', 'code-simplifier', 'SKILL.md'));
  });

  it('re-running changes nothing and leaves one managed block, also around host content', () => {
    const [home, cwd] = dirs('home', 'cwd');
    writeFileSync(join(cwd, 'CLAUDE.md'), '# My project\n\n## Conventions\n- tabs\n');
    deployGlobal(ROOT, home, lean);
    deployProject(ROOT, cwd, lean);
    const first = { home: snapshot(home), cwd: snapshot(cwd) };
    deployGlobal(ROOT, home, lean);
    deployProject(ROOT, cwd, lean);
    expect(snapshot(home)).toEqual(first.home);
    expect(snapshot(cwd)).toEqual(first.cwd);
    for (const file of [join(home, '.claude', 'CLAUDE.md'), join(cwd, 'CLAUDE.md')]) {
      const text = readFileSync(file, 'utf8');
      expect(text.split(SENTINEL_START).length - 1).toBe(1);
      const headings = text.split('\n').filter((l) => l.startsWith('## '));
      expect(new Set(headings).size).toBe(headings.length);
    }
  });

  it('switching lean back to strict restores the strict bytes', () => {
    const [home, cwd] = dirs('home', 'cwd');
    deployGlobal(ROOT, home, lean);
    deployProject(ROOT, cwd, lean);
    deployGlobal(ROOT, home, quiet);
    deployProject(ROOT, cwd, quiet);
    expect(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe(src('global', 'CLAUDE.md'));
    expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe(src('project-template', 'CLAUDE.md'));
    expect(readFileSync(join(home, '.claude', 'skills', 'verbosity', 'SKILL.md'), 'utf8')).toBe(src('skills', 'verbosity', 'SKILL.md'));
  });
});

describe('lean sources', () => {
  const PAIRS = [
    ['global/CLAUDE.md', ['', '## Workflow', '## Token Efficiency', '## Orchestrator Protocol', '## Safety', '## Simplicity', '## Stack Detection', '## Delegation', '## Response Format', '## Active Skills', '## Loaded Profiles']],
    ['project-template/CLAUDE.md', ['## Agent Identity', '## Session Initialization', '## Operational Philosophy', '## Execution Rules', '## Response Tags', '## Verbosity Protocol', '## Hard Constraints']],
  ];

  it.each(PAIRS)('%s keeps the strict headings and every section it does not rewrite', (rel, rewritten) => {
    const strict = sections(src(rel));
    const lean = sections(src('lean', rel));
    expect(Object.keys(lean)).toEqual(Object.keys(strict));
    for (const key of Object.keys(strict).filter((k) => !rewritten.includes(k))) {
      expect(lean[key], key || 'preamble').toBe(strict[key]);
    }
  });

  it('turns the proxy front door off, since routing every request through it is forced delegation', () => {
    const lean = src('lean', 'project-template', 'CLAUDE.md');
    const proxy = lean.slice(lean.indexOf('### Proxy-First'), lean.indexOf('### Search-First'));
    expect(proxy).toMatch(/^- Proxy: off$/m);
    expect(proxy).not.toContain('dispatch `proxy`');
    expect(src('project-template', 'CLAUDE.md')).not.toMatch(/^- Proxy: off$/m);
  });

  it('keeps human spec approval, the destructive-command rule and the secrets rule', () => {
    const project = src('lean', 'project-template', 'CLAUDE.md');
    const global = src('lean', 'global', 'CLAUDE.md');
    expect(project).toContain('- Never hardcode secrets, tokens, passwords, or API keys.');
    expect(project).toContain('- Never run destructive shell commands (rm -rf, git reset --hard, git push --force) without explicit user confirmation.');
    expect(project).toMatch(/spec the user approved \(\/cc-spec\)/);
    expect(global).toContain('- Never hardcode secrets, tokens, passwords, or API keys');
    expect(global).toContain('- Never run `rm -rf` without explicit user confirmation');
    expect(global).toMatch(/`\/cc-spec`[^\n]*waits for the user's approval/);
  });

  // Case-insensitive, over the rewritten sections and the lean skills. The kept safety
  // rules are the one place "Never" stays: they are hard limits, not emphasis.
  const KEPT_SAFETY = /^- Never (hardcode secrets|run `rm -rf`|run destructive shell commands)/;
  const BOOSTER = /\b(must|never|important|always)\b|no exceptions/i;
  const rewrittenText = (rel, rewritten) => Object.entries(sections(src('lean', rel)))
    .filter(([k]) => rewritten.includes(k)).map(([, v]) => v).join('');

  it('has no emphatic boosters in the rewritten text', () => {
    const texts = [
      ...PAIRS.map(([rel, rewritten]) => [rel, rewrittenText(rel, rewritten)]),
      ...LEAN_SKILLS.map((n) => [`skills/${n}`, src('lean', 'skills', n, 'SKILL.md')]),
    ];
    for (const [name, text] of texts) {
      const hits = text.split('\n').filter((l) => !KEPT_SAFETY.test(l) && BOOSTER.test(l));
      expect(hits, name).toEqual([]);
    }
  });

  it('describes [CHANGES] by when it is useful, not as always', () => {
    expect(src('lean', 'project-template', 'CLAUDE.md')).toMatch(/^\| \[CHANGES\] +\| When files changed/m);
  });

  it('lean skills keep their names and the verbosity hook version line', () => {
    for (const name of LEAN_SKILLS) {
      expect(src('lean', 'skills', name, 'SKILL.md')).toMatch(new RegExp(`^---\\nname: ${name}\\n`));
    }
    expect(src('lean', 'skills', 'verbosity', 'SKILL.md')).toMatch(/^VERBOSITY_HOOK_VERSION: 1\.11\.0$/m);
  });
});

describe('CLI', () => {
  const cli = (argv, env, cwd) => runCli(['--project', ...argv], env, { cwd, log: () => {}, isInteractive: false, spawn: () => ({ status: 1 }), classify: () => ({ type: 'none' }) });
  const globalText = (home) => readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8');
  const projectText = (cwd) => readFileSync(join(cwd, 'CLAUDE.md'), 'utf8');
  const projectConfig = (cwd, profile) => {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', 'conductor.json'), JSON.stringify({ profile }));
  };

  it('a first run with --profile lean installs lean text, global and project', () => {
    const [home, cwd] = dirs('home', 'cwd');
    expect(cli(['--profile', 'lean'], { HOME: home }, cwd)).toBe(0);
    expect(globalText(home)).toBe(src('lean', 'global', 'CLAUDE.md'));
    expect(projectText(cwd)).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    expect(readFileSync(join(home, '.claude', 'skills', 'verbosity', 'SKILL.md'), 'utf8')).toBe(src('lean', 'skills', 'verbosity', 'SKILL.md'));
  });

  it('the flag wins over CC_PROFILE, which wins over the project file', () => {
    const [home, cwd, home2, cwd2] = dirs('home', 'cwd', 'home2', 'cwd2');
    expect(cli(['--profile', 'strict'], { HOME: home, CC_PROFILE: 'lean' }, cwd)).toBe(0);
    expect(globalText(home)).toBe(src('global', 'CLAUDE.md'));
    expect(projectText(cwd)).toBe(src('project-template', 'CLAUDE.md'));
    projectConfig(cwd2, 'strict');
    expect(cli([], { HOME: home2, CC_PROFILE: 'lean' }, cwd2)).toBe(0);
    expect(globalText(home2)).toBe(src('lean', 'global', 'CLAUDE.md'));
    expect(projectText(cwd2)).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    expect(JSON.parse(readFileSync(join(home2, '.claude', 'conductor.json'), 'utf8')).profile).toBe('lean');
  });

  it('records an explicit CC_PROFILE in the project too, so later sessions match the installed text', () => {
    const [home, cwd] = dirs('home', 'cwd');
    expect(cli([], { HOME: home, CC_PROFILE: 'lean' }, cwd)).toBe(0);
    expect(projectText(cwd)).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    expect(JSON.parse(readFileSync(join(cwd, '.claude', 'conductor.json'), 'utf8')).profile).toBe('lean');
    expect(resolveProfile(cwd, {})).toBe('lean');
  });

  it('a project whose conductor.json says lean gets lean project text and leaves the global text alone', () => {
    const [home, cwd] = dirs('home', 'cwd');
    projectConfig(cwd, 'lean');
    expect(cli([], { HOME: home }, cwd)).toBe(0);
    expect(projectText(cwd)).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    expect(globalText(home)).toBe(src('global', 'CLAUDE.md'));
    expect(readFileSync(join(home, '.claude', 'skills', 'memory-first', 'SKILL.md'), 'utf8')).toBe(src('skills', 'memory-first', 'SKILL.md'));
  });

  it('a later install elsewhere with no explicit choice keeps a recorded global lean choice', () => {
    const [home, cwd, other] = dirs('home', 'cwd', 'other');
    expect(cli(['--profile', 'lean'], { HOME: home }, cwd)).toBe(0);
    expect(cli([], { HOME: home }, other)).toBe(0);
    expect(globalText(home)).toBe(src('lean', 'global', 'CLAUDE.md'));
    expect(readFileSync(join(home, '.claude', 'skills', 'agent-delegation', 'SKILL.md'), 'utf8')).toBe(src('lean', 'skills', 'agent-delegation', 'SKILL.md'));
    expect(projectText(other)).toBe(src('project-template', 'CLAUDE.md'));
  });

  it.skipIf(!CAN_SYMLINK)('never writes the global record through a symlink, and still installs the explicit choice', () => {
    const [home, cwd, outside] = dirs('home', 'cwd', 'outside');
    const target = join(outside, 'rc');
    writeFileSync(target, 'keep me\n');
    mkdirSync(join(home, '.claude'));
    symlinkSync(target, join(home, '.claude', 'conductor.json'));
    expect(cli(['--profile', 'lean'], { HOME: home }, cwd)).toBe(0);
    expect(readFileSync(target, 'utf8')).toBe('keep me\n');
    expect(globalText(home)).toBe(src('lean', 'global', 'CLAUDE.md'));
  });

  it('installs strict text everywhere with no choice at all', () => {
    const [home, cwd] = dirs('home', 'cwd');
    expect(cli([], { HOME: home }, cwd)).toBe(0);
    expect(globalText(home)).toBe(src('global', 'CLAUDE.md'));
    expect(projectText(cwd)).toBe(src('project-template', 'CLAUDE.md'));
    expect(readdirSync(join(home, '.claude'))).not.toContain('conductor.json');
  });
});

describe('resolveProfile', () => {
  it('reads CC_PROFILE, then .claude/conductor.json, then defaults to strict', () => {
    expect(resolveProfile(tmp, {})).toBe('strict');
    expect(resolveProfile(tmp, { CC_PROFILE: 'lean' })).toBe('lean');
    mkdirSync(join(tmp, '.claude'));
    writeFileSync(join(tmp, '.claude', 'conductor.json'), '{"profile":"lean"}');
    expect(resolveProfile(tmp, {})).toBe('lean');
    expect(resolveProfile(tmp, { CC_PROFILE: 'strict' })).toBe('strict');
    writeFileSync(join(tmp, '.claude', 'conductor.json'), 'not json');
    expect(resolveProfile(tmp, {})).toBe('strict');
  });
});
