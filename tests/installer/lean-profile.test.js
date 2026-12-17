// FEAT-087: lean instruction text. A strict install must stay byte-identical to the
// shipped sources, and a lean install must swap in the lean text without ever
// duplicating a section on re-run.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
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
    ['global/CLAUDE.md', ['', '## Workflow', '## Token Efficiency', '## Orchestrator Protocol', '## Safety', '## Stack Detection', '## Delegation', '## Response Format', '## Active Skills', '## Loaded Profiles']],
    ['project-template/CLAUDE.md', ['## Agent Identity', '## Session Initialization', '## Operational Philosophy', '## Execution Rules', '## Verbosity Protocol', '## Hard Constraints']],
  ];

  it.each(PAIRS)('%s keeps the strict headings and every section it does not rewrite', (rel, rewritten) => {
    const strict = sections(src(rel));
    const lean = sections(src('lean', rel));
    expect(Object.keys(lean)).toEqual(Object.keys(strict));
    for (const key of Object.keys(strict).filter((k) => !rewritten.includes(k))) {
      expect(lean[key], key || 'preamble').toBe(strict[key]);
    }
  });

  it('keeps the Proxy-First protocol verbatim', () => {
    const proxy = (t) => t.slice(t.indexOf('### Proxy-First'), t.indexOf('### Search-First'));
    expect(proxy(src('lean', 'project-template', 'CLAUDE.md'))).toBe(proxy(src('project-template', 'CLAUDE.md')));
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

  it('has no emphatic boosters in the rewritten text', () => {
    const files = [
      ['lean', 'global', 'CLAUDE.md'],
      ['lean', 'project-template', 'CLAUDE.md'],
      ...LEAN_SKILLS.map((n) => ['lean', 'skills', n, 'SKILL.md']),
    ];
    for (const f of files) {
      expect(src(...f), f.join('/')).not.toMatch(/\b(MUST|NEVER|IMPORTANT|ALWAYS)\b|No exceptions/);
    }
  });

  it('lean skills keep their names and the verbosity hook version line', () => {
    for (const name of LEAN_SKILLS) {
      expect(src('lean', 'skills', name, 'SKILL.md')).toMatch(new RegExp(`^---\\nname: ${name}\\n`));
    }
    expect(src('lean', 'skills', 'verbosity', 'SKILL.md')).toMatch(/^VERBOSITY_HOOK_VERSION: 1\.11\.0$/m);
  });
});

describe('CLI', () => {
  const cli = (env, cwd) => runCli(['--project'], env, { cwd, log: () => {}, isInteractive: false, spawn: () => ({ status: 1 }), classify: () => ({ type: 'none' }) });

  it('installs lean text when CC_PROFILE=lean, and strict text without it', () => {
    const [home, cwd, home2, cwd2] = dirs('home', 'cwd', 'home2', 'cwd2');
    expect(cli({ HOME: home, CC_PROFILE: 'lean' }, cwd)).toBe(0);
    expect(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8')).toBe(src('lean', 'global', 'CLAUDE.md'));
    expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe(src('lean', 'project-template', 'CLAUDE.md'));
    expect(cli({ HOME: home2 }, cwd2)).toBe(0);
    expect(readFileSync(join(home2, '.claude', 'CLAUDE.md'), 'utf8')).toBe(src('global', 'CLAUDE.md'));
    expect(readFileSync(join(cwd2, 'CLAUDE.md'), 'utf8')).toBe(src('project-template', 'CLAUDE.md'));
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
