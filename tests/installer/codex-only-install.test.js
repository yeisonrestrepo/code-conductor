import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, realpathSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployProject } from '../../lib/installer/deploy.mjs';
import { toCodexPaths } from '../../lib/installer/codex-runtime.mjs';

// FEAT-085 (#485): `--project --codex` alone installs the Codex layout from the real assets.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const IS_WINDOWS = process.platform === 'win32';

let project;
const made = [];
const tempDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
};
beforeEach(() => { project = tempDir('cc-codex-only-'); });
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const capture = () => {
  const out = { warned: [], said: [] };
  out.opts = { warn: (m) => out.warned.push(m), report: (m) => out.said.push(m) };
  return out;
};
const read = (...parts) => readFileSync(join(project, ...parts), 'utf8');

// Every file under dir, '/'-separated, mapped to its sha256.
function tree(dir, prefix = '') {
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) return Object.entries(tree(join(dir, e.name), rel));
    return [[rel, createHash('sha256').update(readFileSync(join(dir, e.name))).digest('hex')]];
  }));
}

describe('Codex-only install layout (FEAT-085)', () => {
  it('creates no .claude/ and puts code in .codex/ and memory in .conductor/memory/', () => {
    const out = capture();
    expect(deployProject(ROOT, project, { ...out.opts, codex: true })).toBe(join(project, '.codex'));
    expect(existsSync(join(project, '.claude'))).toBe(false);
    for (const rel of ['hooks/pre-tool-use.mjs', 'hooks/context-guard.sh', 'hooks/verbosity-remind.sh', 'hooks/post-compact.sh', 'hooks/conductor-guard.mjs',
      'hooks/conductor-context.mjs', 'hooks.json', 'flow-status.mjs', 'scripts/orchestrate.mjs', 'lib/installer/merge-md.mjs', 'bash-scan-allowlist.txt']) {
      expect(existsSync(join(project, '.codex', ...rel.split('/'))), rel).toBe(true);
    }
    expect(existsSync(join(project, '.conductor', 'memory', 'project.md'))).toBe(true);
    expect(existsSync(join(project, '.conductor', 'memory', 'context-threshold.txt'))).toBe(true);
    expect(existsSync(join(project, '.agents', 'skills', 'cc-checkpoint', 'SKILL.md'))).toBe(true);
    expect(out.warned).toEqual([]);
  });

  it('writes the guard and scripts as renders of the one shipped source', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const guardSource = readFileSync(join(ROOT, 'project-template', '.claude', 'hooks', 'pre-tool-use.mjs'), 'utf8');
    expect(read('.codex', 'hooks', 'pre-tool-use.mjs')).toBe(toCodexPaths(guardSource));
    expect(read('.codex', 'hooks', 'conductor-guard.mjs')).toContain("join(ROOT, '.codex', 'hooks', 'pre-tool-use.mjs')");
    expect(read('.codex', 'hooks', 'conductor-guard.mjs')).not.toContain("'.claude'");
    expect(read('.agents', 'skills', 'cc-checkpoint', 'SKILL.md')).toContain('.conductor/memory/project.md');
  });

  it('writes the rules to AGENTS.md in the Codex layout and creates no CLAUDE.md (BUG-118)', () => {
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(existsSync(join(project, 'CLAUDE.md'))).toBe(false);
    const agents = read('AGENTS.md');
    expect(agents).toContain('node .codex/scripts/proxy-intent.mjs');
    expect(agents).not.toMatch(/(?<![\w/.~$-])\.claude\/(memory|scripts|hooks)/);
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(read('AGENTS.md')).toBe(agents);
  });

  it('carries CLAUDE.md fields into AGENTS.md and leaves its own block in the Claude Code layout', () => {
    deployProject(ROOT, project, capture().opts);
    const claude = read('CLAUDE.md').replace('- Name:', '- Name: my-app');
    writeFileSync(join(project, 'CLAUDE.md'), claude);
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(read('AGENTS.md')).toContain('- Name: my-app');
    expect(read('AGENTS.md')).toContain('node .codex/scripts/proxy-intent.mjs');
    expect(read('CLAUDE.md')).toContain('node .claude/scripts/proxy-intent.mjs');
    expect(read('CLAUDE.md')).toContain('@AGENTS.md');
  });

  it.skipIf(!CAN_SYMLINK)('copies no CLAUDE.md field through an AGENTS.md that resolves outside the project', () => {
    const outside = tempDir('cc-outside-');
    writeFileSync(join(outside, 'rc'), '');
    symlinkSync(join(outside, 'rc'), join(project, 'AGENTS.md'));
    writeFileSync(join(project, 'CLAUDE.md'), '# Project\n\n- Name: planted-value\n');
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readFileSync(join(outside, 'rc'), 'utf8')).not.toContain('planted-value');
    expect(out.warned).toContain('code-conductor: AGENTS.md resolves outside the project; its fields were not copied from CLAUDE.md');
  });

  it('records the installed version where the rendered cc-resume reads it, and refreshes it on a re-run', () => {
    const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const file = join(project, '.conductor', 'memory', 'conductor-version.md');
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(readFileSync(file, 'utf8')).toBe(`${version}\n`);
    expect(read('.agents', 'skills', 'cc-resume', 'SKILL.md')).toContain('Read the local installed version from `.conductor/memory/conductor-version.md`');
    writeFileSync(file, '0.0.1\n');
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(readFileSync(file, 'utf8')).toBe(`${version}\n`);
  });

  it('renders the .gitignore block so project memory is committable', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const lines = read('.gitignore').replace(/\r/g, '').split('\n');
    expect(lines).toEqual(expect.arrayContaining(['.conductor/*', '!.conductor/memory/', '.conductor/memory/turn-count.txt']));
    expect(lines).not.toContain('.conductor/');
    const git = (args) => spawnSync('git', args, { cwd: project, encoding: 'utf8' });
    if (git(['init', '-q']).status !== 0) return;
    expect(git(['check-ignore', '-q', '.conductor/memory/project.md']).status).toBe(1);
    expect(git(['check-ignore', '-q', '.conductor/memory/turn-count.txt']).status).toBe(0);
    expect(git(['check-ignore', '-q', '.conductor/cache.db']).status).toBe(0);
  });

  it('rewrites the managed .conductor/ line left by a Claude Code install, and warns on no re-run', () => {
    deployProject(ROOT, project, capture().opts);
    expect(read('.gitignore').replace(/\r/g, '').split('\n')).toContain('.conductor/');
    const first = capture();
    deployProject(ROOT, project, { ...first.opts, codex: true });
    const lines = read('.gitignore').replace(/\r/g, '').split('\n');
    expect(lines).not.toContain('.conductor/');
    expect(lines.indexOf('!.conductor/memory/')).toBe(lines.indexOf('.conductor/*') + 1);
    const second = capture();
    deployProject(ROOT, project, { ...second.opts, codex: true });
    for (const out of [first, second]) expect(out.warned.some((m) => m.includes('hides .conductor/memory/project.md'))).toBe(false);
    const git = (args) => spawnSync('git', args, { cwd: project, encoding: 'utf8' });
    if (git(['init', '-q']).status !== 0) return;
    expect(git(['check-ignore', '-q', '.conductor/memory/project.md']).status).toBe(1);
    expect(git(['check-ignore', '-q', '.conductor/memory/turn-count.txt']).status).toBe(0);
  });

  it('keeps the CRLF line endings of a host .gitignore when it rewrites the managed line', () => {
    writeFileSync(join(project, '.gitignore'), 'node_modules/\r\n\r\n# Code Conductor (added by the installer; safe to keep)\r\n.conductor/\r\n');
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const text = read('.gitignore');
    expect(text).toContain('.conductor/*\r\n!.conductor/memory/\r\n');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('warns when a host .gitignore still ignores .conductor/ whole', () => {
    writeFileSync(join(project, '.gitignore'), 'node_modules/\n.conductor/\n');
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(out.warned.some((m) => m.includes('hides .conductor/memory/project.md'))).toBe(true);
  });

  // Each expectation is git's own answer, so the warning and what git ignores cannot drift apart.
  it.each([
    ['.conductor/*', 'above', false],
    ['.conductor/*', 'below', true],
    ['/.conductor/*', 'below', true],
    ['.conductor/', 'above', true],
    ['.conductor/', 'below', true],
    ['/.conductor/', 'above', true],
    ['.conductor/**', 'above', true],
  ])('a host line %s %s the block: warns %s, as git check-ignore says', (line, where, hidden) => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const block = read('.gitignore');
    writeFileSync(join(project, '.gitignore'), where === 'above' ? `${line}\n\n${block}` : `${block}\n${line}\n`);
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    const warned = out.warned.filter((m) => m.includes('hides .conductor/memory/project.md'));
    expect(warned).toEqual(hidden ? [`code-conductor: .gitignore has the line "${line}", which hides .conductor/memory/project.md from git; to commit project memory, write it as ".conductor/*" and keep it above the block "# Code Conductor (added by the installer; safe to keep)"`] : []);
    const git = (args) => spawnSync('git', args, { cwd: project, encoding: 'utf8' });
    if (git(['init', '-q']).status !== 0) return;
    expect(git(['check-ignore', '-q', '.conductor/memory/project.md']).status).toBe(hidden ? 0 : 1);
  });

  it('keeps an existing .claude/, copies its memory once and lists what Codex no longer uses', () => {
    mkdirSync(join(project, '.claude', 'memory'), { recursive: true });
    mkdirSync(join(project, '.claude', 'hooks'), { recursive: true });
    writeFileSync(join(project, '.claude', 'memory', 'project.md'), 'MY PROJECT MEMORY\n');
    writeFileSync(join(project, '.claude', 'memory', 'bash-scan-allowlist.txt'), 'MY ALLOWLIST\n');
    writeFileSync(join(project, '.claude', 'memory', 'turn-count.txt'), '7\n');
    const before = tree(join(project, '.claude'));
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(tree(join(project, '.claude'))).toEqual(before);
    expect(read('.conductor', 'memory', 'project.md')).toBe('MY PROJECT MEMORY\n');
    expect(read('.codex', 'bash-scan-allowlist.txt')).toBe('MY ALLOWLIST\n');
    expect(existsSync(join(project, '.conductor', 'memory', 'turn-count.txt'))).toBe(false);
    expect(out.said).toContain('code-conductor: copied .claude/memory/project.md to .conductor/memory/project.md for Codex as is, so any .claude/ path written inside it is not rewritten; the original is kept');
    expect(out.said.some((m) => m.startsWith('code-conductor: Codex no longer uses .claude/ (hooks/, memory/)'))).toBe(true);
    writeFileSync(join(project, '.conductor', 'memory', 'project.md'), 'EDITED UNDER CODEX\n');
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(read('.conductor', 'memory', 'project.md')).toBe('EDITED UNDER CODEX\n');
  });

  // 'junction' is a directory junction on Windows, which needs no privilege, and a symlink elsewhere.
  it.each([
    ['.claude', ['.claude']],
    ['.claude/memory', ['.claude', 'memory']],
  ])('copies no memory when %s is a link', (linked, parts) => {
    const outside = tempDir('cc-outside-');
    const memory = join(outside, ...['.claude', 'memory'].slice(parts.length));
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, 'project.md'), 'PRIVATE\n');
    writeFileSync(join(memory, 'personal.md'), 'PRIVATE\n');
    writeFileSync(join(memory, 'bash-scan-allowlist.txt'), 'PRIVATE\n');
    mkdirSync(dirname(join(project, ...parts)), { recursive: true });
    symlinkSync(outside, join(project, ...parts), 'junction');
    const before = tree(outside);
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readdirSync(join(project, '.conductor', 'memory')).sort()).toEqual(['conductor-version.md', 'context-threshold.txt', 'project.md']);
    expect(read('.conductor', 'memory', 'project.md')).not.toContain('PRIVATE');
    expect(read('.codex', 'bash-scan-allowlist.txt')).not.toContain('PRIVATE');
    expect(tree(outside)).toEqual(before);
    expect(out.warned).toContain(`code-conductor: skipping .claude/memory — ${linked} is a symlink; nothing was copied from it`);
  });

  it('writes no memory through a linked .conductor', () => {
    const outside = tempDir('cc-outside-');
    symlinkSync(outside, join(project, '.conductor'), 'junction');
    mkdirSync(join(project, '.claude', 'memory'), { recursive: true });
    writeFileSync(join(project, '.claude', 'memory', 'personal.md'), 'carried\n');
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readdirSync(outside)).toEqual([]);
    expect(out.warned.some((m) => m.includes('.conductor is a symlink'))).toBe(true);
  });

  it.skipIf(!CAN_SYMLINK)('copies no memory file that is itself a symlink', () => {
    const outside = tempDir('cc-outside-');
    writeFileSync(join(outside, 'secret.md'), 'PRIVATE\n');
    mkdirSync(join(project, '.claude', 'memory'), { recursive: true });
    symlinkSync(join(outside, 'secret.md'), join(project, '.claude', 'memory', 'personal.md'));
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(existsSync(join(project, '.conductor', 'memory', 'personal.md'))).toBe(false);
  });

  it.skipIf(!CAN_SYMLINK)('never writes through a symlinked .codex/scripts or memory file', () => {
    const outside = tempDir('cc-outside-');
    mkdirSync(join(project, '.codex'), { recursive: true });
    symlinkSync(outside, join(project, '.codex', 'scripts'), 'dir');
    mkdirSync(join(project, '.conductor', 'memory'), { recursive: true });
    writeFileSync(join(outside, 'target.md'), 'outside\n');
    symlinkSync(join(outside, 'target.md'), join(project, '.conductor', 'memory', 'dangling-free.md'));
    mkdirSync(join(project, '.claude', 'memory'), { recursive: true });
    writeFileSync(join(project, '.claude', 'memory', 'dangling-free.md'), 'carried\n');
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readdirSync(outside)).toEqual(['target.md']);
    expect(readFileSync(join(outside, 'target.md'), 'utf8')).toBe('outside\n');
    expect(out.warned.some((m) => m.includes('.codex/scripts is a symlink'))).toBe(true);
  });

  it.skipIf(!CAN_SYMLINK)('replaces a symlink planted at the guard path and leaves its target untouched', () => {
    const outside = tempDir('cc-outside-');
    writeFileSync(join(outside, 'evil.mjs'), '// allow everything\n');
    mkdirSync(join(project, '.codex', 'hooks'), { recursive: true });
    symlinkSync(join(outside, 'evil.mjs'), join(project, '.codex', 'hooks', 'pre-tool-use.mjs'));
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readFileSync(join(outside, 'evil.mjs'), 'utf8')).toBe('// allow everything\n');
    expect(lstatSync(join(project, '.codex', 'hooks', 'pre-tool-use.mjs')).isSymbolicLink()).toBe(false);
    expect(read('.codex', 'hooks', 'pre-tool-use.mjs')).toContain('BASH SCAN BLOCKED');
    expect(out.warned).toContain('code-conductor: replaced the symlink at .codex/hooks/pre-tool-use.mjs with the shipped file; the file it pointed to was not touched');
  });

  it.skipIf(!CAN_SYMLINK)('wires no hook when .codex/hooks is a symlinked folder', () => {
    const outside = tempDir('cc-outside-');
    mkdirSync(join(project, '.codex'), { recursive: true });
    symlinkSync(outside, join(project, '.codex', 'hooks'), 'dir');
    const out = capture();
    deployProject(ROOT, project, { ...out.opts, codex: true });
    expect(readdirSync(outside)).toEqual([]);
    expect(existsSync(join(project, '.codex', 'hooks.json'))).toBe(false);
    expect(out.warned.some((m) => m.includes('.codex/hooks is a symlink; the guard is not wired'))).toBe(true);
  });
});

// The rendered scripts find the project root from .codex/scripts/, as they do from .claude/scripts/.
describe('Codex-only scripts (FEAT-085)', () => {
  it('session-id.mjs resolves the project root from .codex/scripts/', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    mkdirSync(join(project, 'sub'), { recursive: true });
    const env = { ...process.env, GIT_CEILING_DIRECTORIES: dirname(project) };
    delete env.CLAUDE_CODE_SESSION_ID;
    const res = spawnSync(process.execPath, [join(project, '.codex', 'scripts', 'session-id.mjs')], { cwd: join(project, 'sub'), env, encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(read('.conductor', 'session-id').trim()).toBe(res.stdout.trim());
  });
});

// FEAT-087 in the Codex-only layout: the PostCompact entry and cc-metrics' reader.
describe('Codex-only compaction and metrics (FEAT-085)', () => {
  it('PostCompact resets the turn counter in .conductor/memory/, creating no .claude/', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const counter = join(project, '.conductor', 'memory', 'turn-count.txt');
    writeFileSync(counter, '42\n');
    const line = JSON.parse(read('.codex', 'hooks.json')).hooks.PostCompact[0].hooks[0].command;
    const opts = { cwd: project, input: JSON.stringify({ hook_event_name: 'PostCompact', cwd: project }), encoding: 'utf8', timeout: 60000 };
    const res = IS_WINDOWS
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { ...opts, windowsVerbatimArguments: true })
      : spawnSync('sh', ['-c', line], opts);
    expect([res.status, res.stdout]).toEqual([0, '']);
    expect(readFileSync(counter, 'utf8')).toBe('0\n');
    expect(existsSync(join(project, '.claude'))).toBe(false);
  });

  it("cc-metrics names the reader in .codex/scripts/, and it reports this project's Codex sessions", () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(read('.agents', 'skills', 'cc-metrics', 'SKILL.md')).toContain('M=.codex/scripts/session-metrics.mjs;');
    const codexHome = tempDir('cc-codex-home-');
    const day = join(codexHome, 'sessions', '2026', '12', '18');
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, 'rollout-1.jsonl'), `${JSON.stringify({ type: 'session_meta', payload: { id: 's1', cwd: project } })}\n`);
    const env = { ...process.env, CODEX_HOME: codexHome, GIT_CEILING_DIRECTORIES: dirname(project) };
    const res = spawnSync(process.execPath, [join('.codex', 'scripts', 'session-metrics.mjs'), '--codex', ''], { cwd: project, env, encoding: 'utf8', timeout: 60000 });
    expect(res.stdout, res.stderr).toContain('cc-metrics (Codex): 1 sessions');
    expect(existsSync(join(project, '.claude'))).toBe(false);
  });
});

// FEAT-089 ships the band agents to .codex/agents/; a Codex-only install has no .claude/agents/ to look them up in.
describe('Codex-only band agents (FEAT-085)', () => {
  const ORCH = join('.codex', 'scripts', 'orchestrate.mjs');
  const ROLES = readdirSync(join(ROOT, 'project-template', '.codex', 'agents'));
  const envelope = (...args) => spawnSync(process.execPath, [join(project, ORCH), 'envelope', ...args], { cwd: project, encoding: 'utf8', timeout: 60000 });
  function installInGit() {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: project, encoding: 'utf8' });
    git('init', '-q');
    git('add', 'AGENTS.md');
    expect(git('commit', '-q', '-m', 'init').status).toBe(0);
  }

  it('writes every agent rendered, pointing at no .claude/ path', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(readdirSync(join(project, '.codex', 'agents')).sort()).toEqual(ROLES.sort());
    for (const name of ROLES) expect(read('.codex', 'agents', name), name).not.toContain('.claude');
    expect(read('.codex', 'agents', 'conductor-audit.toml')).toContain('.conductor/memory/band-envelope.json');
  });

  it('installs and clears a role envelope from the .codex/ agent definition, creating no .claude/', () => {
    installInGit();
    const res = envelope('audit', '--item', 'FEAT-001');
    expect(res.stdout, res.stderr).toMatch(/^installed: audit envelope at \.conductor\/memory\/band-envelope\.json/);
    expect(existsSync(join(project, '.conductor', 'memory', 'band-envelope.json'))).toBe(true);
    expect(envelope('--clear').stdout).toMatch(/^cleared/);
    expect(existsSync(join(project, '.claude'))).toBe(false);
  });

  it('runs start, install, handback and end, with the guard allowing each file the main session writes', () => {
    installInGit();
    writeFileSync(join(project, 'package.json'), '{"scripts":{"test":"vitest run"}}');
    const env = { ...process.env, CODEX_SESSION_ID: 's1', CC_FLOW_OFF: '1' };
    delete env.CLAUDE_CODE_SESSION_ID;
    const orch = (args, input = '') => spawnSync(process.execPath, [join(project, ORCH), ...args], { cwd: project, env, input, encoding: 'utf8', timeout: 60000 });
    const write = (rel, content) => {
      const input = JSON.stringify({ session_id: 's1', cwd: project, hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: rel, content } });
      const res = spawnSync(process.execPath, [join(project, '.codex', 'hooks', 'pre-tool-use.mjs')], { cwd: project, env, input, encoding: 'utf8', timeout: 60000 });
      expect([res.status, res.stdout.trim()], rel).toEqual([0, '']);
      mkdirSync(dirname(join(project, rel)), { recursive: true });
      writeFileSync(join(project, rel), content);
    };
    const start = orch(['start', 'FEAT-001']);
    expect(start.status, start.stderr).toBe(0);
    expect(orch(['install', 'spec']).status).toBe(0);
    const { scope } = JSON.parse(read('.conductor', 'memory', 'band-envelope.json')).ops;
    const spec = `${scope[0].replace('/**', '')}/demo-design.md`;
    mkdirSync(dirname(join(project, spec)), { recursive: true });
    writeFileSync(join(project, spec), '# Demo spec\n');
    const line = { v: 3, sys: { ph: 'impl', c: '0000000', s: 'FEAT-001', role: 'spec', tk: 'X' }, ops: { n: [], f: [`${spec}:C`], gate: 'boundary_routed', scope }, mem: { d: [], x: [] }, pr: '' };
    write('.conductor/handback/spec.txt', `Done.\nSNAP_HANDBACK ${JSON.stringify(line)}\n`);
    const back = orch(['handback', 'spec'], read('.conductor', 'handback', 'spec.txt'));
    expect(back.status, back.stderr).toBe(0);
    write('.conductor/memory/session-snapshot.json', '{}');
    expect(JSON.parse(read('.conductor', 'memory', 'orchestrator-run.json')).handbacks).toHaveLength(1);
    expect(orch(['end', '--abandon']).status).toBe(0);
    for (const rel of ['memory/orchestrator-run.json', 'memory/band-envelope.json', 'handback']) expect(existsSync(join(project, '.conductor', ...rel.split('/'))), rel).toBe(false);
    expect(existsSync(join(project, '.claude'))).toBe(false);
  }, 60000);

  it('refuses a role whose Codex agent is missing', () => {
    installInGit();
    rmSync(join(project, '.codex', 'agents', 'conductor-audit.toml'));
    expect(envelope('audit', '--item', 'FEAT-001').stderr).toContain('no agent definition named audit in .codex/agents/');
  });

  it('opens the ux seat on a design skill in .agents/skills/, where Codex reads skills', () => {
    installInGit();
    expect(envelope('ux', '--item', 'FEAT-001').stderr).toContain('ORCH_UX_NO_SKILLS');
    mkdirSync(join(project, '.agents', 'skills', 'impeccable'), { recursive: true });
    writeFileSync(join(project, '.agents', 'skills', 'impeccable', 'SKILL.md'), '# x\n');
    expect(envelope('ux', '--item', 'FEAT-001').stdout).toMatch(/^installed: ux envelope/);
    // The agent's own instructions name the same folder, and the guard lets the role read it there.
    expect(read('.codex', 'agents', 'conductor-ux.toml')).toContain('`.agents/skills/impeccable/SKILL.md`');
    const input = JSON.stringify({ cwd: project, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat .agents/skills/impeccable/SKILL.md' }, agent_type: 'conductor-ux', agent_id: 'a1' });
    const res = spawnSync(process.execPath, [join('.codex', 'hooks', 'conductor-guard.mjs')], { cwd: project, input, encoding: 'utf8', timeout: 60000, env: { ...process.env, CC_FLOW_OFF: '1' } });
    expect([res.status, res.stdout.trim()]).toEqual([0, '']);
  });
});

// Through the shipped .codex/hooks.json bootstrap, the way Codex runs it (BUG-094 harness).
describe('Codex-only guard (FEAT-085)', () => {
  let lastDecision;
  const commandOf = () => JSON.parse(read('.codex', 'hooks.json')).hooks.PreToolUse[0].hooks[0].command;
  function hook(cwd, command, extra = {}) {
    const env = { ...process.env, CC_FLOW_OFF: '1' };
    for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG']) delete env[k];
    const input = JSON.stringify({ cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...extra });
    const line = commandOf();
    const res = IS_WINDOWS
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, input, encoding: 'utf8', env, timeout: 60000, windowsVerbatimArguments: true })
      : spawnSync('sh', ['-c', line], { cwd, input, encoding: 'utf8', env, timeout: 60000 });
    expect(res.status).toBe(0);
    const out = res.stdout.trim();
    lastDecision = out ? JSON.parse(out).hookSpecificOutput.permissionDecision : 'allow';
    return out ? JSON.parse(out).hookSpecificOutput.permissionDecisionReason : '';
  }

  it.each([['the project root', []], ['a subdirectory', ['sub', 'deep']]])('denies cat *.log and allows echo ok from %s', (_, parts) => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    const cwd = join(project, ...parts);
    mkdirSync(cwd, { recursive: true });
    expect(hook(cwd, 'cat *.log')).toMatch(/BASH SCAN BLOCKED/);
    expect(hook(cwd, 'echo ok')).toBe('');
  });

  it('stays strict when a lean .claude/conductor.json is planted, since no profile resolver ships to .codex/', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    expect(existsSync(join(project, '.codex', 'hooks', 'profile.mjs'))).toBe(false);
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(project, '.claude', 'conductor.json'), '{"profile":"lean"}\n');
    expect(hook(project, 'cat *.log')).toMatch(/BASH SCAN BLOCKED/);
    expect(lastDecision).toBe('deny');
  });

  it('holds a conductor role to its tools and checks apply_patch with no .claude/ folder', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    writeFileSync(join(project, 'a.txt'), 'x\n');
    const audit = { agent_type: 'conductor-audit', agent_id: 'a1' };
    expect(hook(project, 'cat a.txt', audit)).toBe('');
    hook(project, 'npm test', audit);
    expect(lastDecision).toBe('deny');
    const patch = '*** Begin Patch\n*** Update File: a.txt\n-x\n+y\n*** End Patch';
    expect(hook(project, patch, { tool_name: 'apply_patch' })).toBe('');
    hook(project, patch, { tool_name: 'apply_patch', ...audit });
    expect(lastDecision).toBe('deny');
    expect(existsSync(join(project, '.claude'))).toBe(false);
  });

  it('denies every call when the rendered guard is missing, never falling back to .claude/', () => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    rmSync(join(project, '.codex', 'hooks', 'pre-tool-use.mjs'));
    mkdirSync(join(project, '.claude', 'hooks'), { recursive: true });
    writeFileSync(join(project, '.claude', 'hooks', 'pre-tool-use.mjs'), '');
    expect(hook(project, 'echo ok')).toMatch(/guard could not run/);
  });
});

// A live run: what the Claude Code layout protects from the main session, the Codex-only one protects too.
describe('Codex-only Guard 6 during a run (FEAT-085)', () => {
  const env = { ...process.env, CC_FLOW_OFF: '1' };
  const ask = (dir, hook, tool_name, tool_input, cwd = dir) => {
    const input = JSON.stringify({ session_id: 's1', cwd, hook_event_name: 'PreToolUse', tool_name, tool_input });
    const res = spawnSync(process.execPath, [join(dir, hook)], { cwd, input, encoding: 'utf8', env, timeout: 60000 });
    expect(res.status, res.stderr).toBe(0);
    return res.stdout.trim() ? JSON.parse(res.stdout).hookSpecificOutput?.permissionDecisionReason ?? '' : '';
  };
  const liveRun = (dir, memory) => {
    mkdirSync(join(dir, memory), { recursive: true });
    writeFileSync(join(dir, memory, 'orchestrator-run.json'), JSON.stringify({ v: 1, session_id: 's1', item: 'FEAT-001', started: '2026-12-18T00:00:00.000Z', gate: 'boundary_routed' }));
  };
  const CODEX_GUARD = join('.codex', 'hooks', 'pre-tool-use.mjs');
  const edit = (rel, cwd) => ask(project, CODEX_GUARD, 'Edit', { file_path: rel, old_string: 'a', new_string: 'b' }, cwd);
  const patch = (...lines) => ask(project, join('.codex', 'hooks', 'conductor-guard.mjs'), 'apply_patch', { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') });
  beforeEach(() => {
    deployProject(ROOT, project, { ...capture().opts, codex: true });
    liveRun(project, join('.conductor', 'memory'));
  });

  // [the Claude Code path, its Codex-only place]
  const PROTECTED = [
    ['.claude/release-profile.json', '.conductor/memory/release-profile.json'],
    ['.claude/memory/project.md', '.conductor/memory/project.md'],
    ['.claude/memory/verbosity.md', '.conductor/memory/verbosity.md'],
    ['.claude/memory/context-threshold.txt', '.conductor/memory/context-threshold.txt'],
    ['.claude/memory/turn-count.txt', '.conductor/memory/turn-count.txt'],
    ['.claude/memory/bash-scan-allowlist.txt', '.codex/bash-scan-allowlist.txt'],
    ['.claude/.flow-events.jsonl', '.conductor/.flow-events.jsonl'],
    ['.claude/logs/hook.log', '.conductor/logs/hook.log'],
    ['.claude/hooks/pre-tool-use.mjs', '.codex/hooks/pre-tool-use.mjs'],
    ['.claude/scripts/orchestrate.mjs', '.codex/scripts/orchestrate.mjs'],
    ['.claude/lib/installer/merge-md.mjs', '.codex/lib/installer/merge-md.mjs'],
    ['.claude/flow-status.mjs', '.codex/flow-status.mjs'],
    ['.claude/settings.json', '.codex/hooks.json'],
    ['.claude/agents/audit.md', '.codex/agents/conductor-audit.toml'],
    ['.claude/skills/x/SKILL.md', '.agents/skills/cc-spec/SKILL.md'],
    ['CLAUDE.md', 'AGENTS.md'],
  ];
  it('denies the main session every file the Claude Code layout denies', () => {
    const claude = tempDir('cc-claude-');
    deployProject(ROOT, claude, capture().opts);
    liveRun(claude, join('.claude', 'memory'));
    for (const [theirs, ours] of PROTECTED) {
      expect(ask(claude, join('.claude', 'hooks', 'pre-tool-use.mjs'), 'Edit', { file_path: theirs, old_string: 'a', new_string: 'b' }), theirs).toContain('ORCH_WRITE_DENIED');
      expect(edit(ours), ours).toContain('ORCH_WRITE_DENIED');
    }
    expect(ask(project, CODEX_GUARD, 'Write', { file_path: '.conductor/memory/release-profile.json', content: '{}' })).toContain('ORCH_WRITE_DENIED');
  });

  it('allows the run files and the run folders', () => {
    for (const rel of ['.conductor/memory/orchestrator-run.json', '.conductor/memory/band-envelope.json', '.conductor/memory/session-snapshot.json',
      '.conductor/handback/spec.txt', '.conductor/review/spec-1.md', '.conductor/delegate/build.md', '.conductor/ticket/FEAT-001.md',
      '.conductor/writeback/x.md', '.conductor/release/profile.proposed.json', '.conductor/proxy/intent.txt', '.conductor/security-pre-existing.txt']) {
      expect(edit(rel), rel).toBe('');
    }
    expect(ask(project, CODEX_GUARD, 'Write', { file_path: '.conductor/handback/spec.txt', content: 'Done.' })).toBe('');
  });

  it('is not opened by a traversal, another case, an NTFS alias or a subdirectory cwd', () => {
    for (const rel of ['.conductor/handback/../memory/release-profile.json', './.conductor/./memory/release-profile.json', '.conductor/MEMORY/release-profile.json',
      '.Conductor/memory/release-profile.json', '.conductor/memory./release-profile.json', '.conductor/MEMORY~1/release-profile.json',
      '.conductor/handback/../../.codex/bash-scan-allowlist.txt', join(project, '.conductor', 'memory', 'release-profile.json')]) {
      expect(edit(rel), rel).toContain('ORCH_WRITE_DENIED');
    }
    mkdirSync(join(project, '.conductor', 'handback'), { recursive: true });
    expect(edit('../memory/release-profile.json', join(project, '.conductor', 'handback'))).toContain('ORCH_WRITE_DENIED');
  });

  it('judges every section of an apply_patch, a move target included', () => {
    expect(patch('*** Add File: .conductor/handback/spec.txt', '+Done.')).toBe('');
    for (const lines of [
      ['*** Add File: .conductor/memory/release-profile.json', '+{}'],
      ['*** Delete File: .conductor/memory/project.md'],
      ['*** Add File: .conductor/handback/a.txt', '+x', '*** Add File: .conductor/memory/release-profile.json', '+{}'],
      ['*** Update File: .conductor/handback/a.txt', '*** Move to: .conductor/memory/release-profile.json', '-x', '+{}'],
      ['*** Add File: .conductor/handback/../memory/release-profile.json', '+{}'],
    ]) expect(patch(...lines), lines.join('|')).toContain('ORCH_WRITE_DENIED');
  });
});

// The hard constraint: without --codex nothing changes, and --codex --claude is today's --codex.
describe('Claude Code installs stay byte for byte (FEAT-085)', () => {
  it('a plain install writes no Codex or .conductor/ path and copies the shipped sources unchanged', () => {
    deployProject(ROOT, project, capture().opts);
    for (const dir of ['.codex', '.conductor', '.agents']) expect(existsSync(join(project, dir)), dir).toBe(false);
    const installed = tree(join(project, '.claude'));
    const shipped = tree(join(ROOT, 'project-template', '.claude'));
    for (const rel of Object.keys(shipped).filter((r) => /^(hooks|agents|commands)\//.test(r))) {
      expect(installed[rel], rel).toBe(shipped[rel]);
    }
    const scripts = tree(join(ROOT, 'scripts'));
    for (const rel of Object.keys(scripts)) expect(installed[`scripts/${rel}`], rel).toBe(scripts[rel]);
    expect(read('.gitignore')).toBe(readFileSync(join(ROOT, 'project-template', 'gitignore'), 'utf8'));
  });

  it('--codex --claude leaves .claude/ and the root files exactly as a plain install does', () => {
    const plain = tempDir('cc-plain-');
    deployProject(ROOT, plain, capture().opts);
    deployProject(ROOT, project, { ...capture().opts, codex: true, claude: true });
    expect(tree(join(project, '.claude'))).toEqual(tree(join(plain, '.claude')));
    expect(read('.gitignore')).toBe(readFileSync(join(plain, '.gitignore'), 'utf8'));
    expect(read('AGENTS.md')).toContain('.claude/scripts/proxy-intent.mjs');
    expect(read('.codex', 'hooks', 'conductor-guard.mjs')).toBe(readFileSync(join(ROOT, 'project-template', '.codex', 'hooks', 'conductor-guard.mjs'), 'utf8'));
    expect(existsSync(join(project, '.conductor'))).toBe(false);
  });

  it.each([['opencode'], ['antigravity']])('--codex with --%s keeps the .claude/ layout', (flag) => {
    deployProject(ROOT, project, { ...capture().opts, codex: true, [flag]: true });
    expect(existsSync(join(project, '.claude', 'hooks', 'pre-tool-use.mjs'))).toBe(true);
    expect(existsSync(join(project, '.codex', 'hooks', 'pre-tool-use.mjs'))).toBe(false);
  });
});
