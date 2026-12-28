import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, statSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run as runCli } from '../../bin/code-conductor.mjs';
import { fallbackLine } from '../../lib/installer/plugins.mjs';
import { toCodexPaths } from '../../lib/installer/codex-runtime.mjs';
import { PROJECT_HOST_OWNED, hostOwnedFilter } from '../../lib/installer/host-owned.mjs';

const binPath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'code-conductor.mjs');
let home, cwd, logs;
const log = (stream, msg) => logs.push(`${stream}:${msg}`);
// FEAT-039: every run() here is non-interactive with a spawn that records its calls, so
// no test prompts or starts a real claude whatever the runner's TTY; afterEach asserts
// nothing was spawned.
let spawned;
const run = (argv, env, options) => runCli(argv, env, { isInteractive: false, spawn: (...args) => { spawned.push(args); return { status: 1 }; }, ...options });
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cc-run-h-'));
  cwd = mkdtempSync(join(tmpdir(), 'cc-run-c-'));
  logs = [];
  spawned = [];
});
afterEach(() => { expect(spawned).toEqual([]); rmSync(home, { recursive: true, force: true }); rmSync(cwd, { recursive: true, force: true }); });

describe('run', () => {
  it('deploys the global set and exits 0', () => {
    const rc = run([], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(home, '.claude', 'skills'))).toBe(true);
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(true);
    expect(readFileSync(join(home, '.claude', 'memory', 'conductor-version.md'), 'utf8').trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('registers the verbosity hook idempotently across two runs', () => {
    run([], { HOME: home }, { cwd, log });
    run([], { HOME: home }, { cwd, log });
    const s = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
    const hits = s.hooks.UserPromptSubmit.filter(e => e.hooks.some(h => h.command.includes('verbosity-remind.sh')));
    expect(hits).toHaveLength(1);
  });
  const graphifyCommands = () => {
    const s = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
    return (s.hooks?.UserPromptSubmit ?? []).flatMap(e => e.hooks.map(h => h.command)).filter(c => c.includes('graphify-ast-refresh'));
  };
  it('installs no graphify hook and deploys no graphify file', () => {
    expect(run([], { HOME: home }, { cwd, log })).toBe(0);
    expect(graphifyCommands()).toEqual([]);
    expect(readdirSync(join(home, '.claude', 'hooks')).filter(n => n.includes('graphify'))).toEqual([]);
  });
  it('removes a pre-wrapper graphify entry on upgrade and names a modified hook file it keeps', () => {
    mkdirSync(join(home, '.claude', 'hooks'), { recursive: true });
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { UserPromptSubmit: [
      { matcher: '', hooks: [{ type: 'command', command: 'python ~/.claude/hooks/graphify-ast-refresh.py' }] },
    ] } }));
    writeFileSync(join(home, '.claude', 'hooks', 'graphify-ast-refresh.py'), '# edited by hand\n');
    expect(run([], { HOME: home }, { cwd, log })).toBe(0);
    expect(graphifyCommands()).toEqual([]);
    expect(existsSync(join(home, '.claude', 'hooks', 'graphify-ast-refresh.py'))).toBe(true);
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('removed the retired graphify-ast-refresh hook'))).toBe(true);
    expect(logs.some(l => l.startsWith('stderr:') && l.includes('kept') && l.includes('graphify-ast-refresh.py'))).toBe(true);
  });
  // Plan M1: deployGlobal's settings merge replaces a malformed file with the template
  // (backup beside it) BEFORE the heal runs, so the heal sees no entry and sweeps. The
  // heal's own malformed-skipped branch is pinned in heal.test.js, not reachable here.
  it('M1: a malformed settings.json is replaced by deploy before the heal, so the heal sweeps', () => {
    mkdirSync(join(home, '.claude', 'hooks'), { recursive: true });
    writeFileSync(join(home, '.claude', 'settings.json'), '{ not json');
    writeFileSync(join(home, '.claude', 'hooks', 'graphify-ast-refresh.mjs'), '// edited by hand\n');
    expect(run([], { HOME: home }, { cwd, log })).toBe(0);
    expect(readdirSync(join(home, '.claude')).some(n => n.startsWith('settings.json.malformed-backup.'))).toBe(true);
    expect(graphifyCommands()).toEqual([]);
    expect(logs.some(l => l.includes('kept') && l.includes('graphify-ast-refresh.mjs'))).toBe(true);
    expect(logs.some(l => l.includes('settings.json is malformed'))).toBe(false);
  });
  it('a second run emits nothing about graphify', () => {
    run([], { HOME: home }, { cwd, log });
    logs = [];
    expect(run([], { HOME: home }, { cwd, log })).toBe(0);
    expect(logs.filter(l => l.includes('graphify'))).toEqual([]);
  });
  it('with --project also deploys into cwd/.claude', () => {
    const rc = run(['--project'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(cwd, '.claude', '.claude'))).toBe(false);
    expect(existsSync(join(cwd, '.claude', 'commands'))).toBe(true);
  });
  it('exits 1 when the --project target exists as a non-directory file', () => {
    writeFileSync(join(cwd, '.claude'), 'i am a file');
    const rc = run(['--project'], { HOME: home }, { cwd, log });
    expect(rc).toBe(1);
    expect(logs.some(l => l.startsWith('stderr:') && /not a directory/.test(l))).toBe(true);
  });
  it('exits 1 when home cannot be resolved', () => {
    const rc = run([], {}, { cwd, log });
    expect(rc).toBe(1);
    expect(logs.some(l => l.startsWith('stderr:') && /home/i.test(l))).toBe(true);
  });
  const refused = () => logs.some(l => l.startsWith('stderr:') && /Node >=20/.test(l));
  it('[BUG-060] AC1 ignores a lowercase node key holding a path', () => {
    const rc = run([], { HOME: home, node: 'C:\\Program Files\\nodejs\\node.exe' }, { cwd, log });
    expect(refused()).toBe(false);
    expect(rc).toBe(0);
  });
  it('[BUG-060] AC1 ignores an uppercase NODE key holding a path', () => {
    const rc = run([], { HOME: home, NODE: 'C:\\Program Files\\nodejs\\node.exe' }, { cwd, log });
    expect(refused()).toBe(false);
    expect(rc).toBe(0);
  });
  it('[BUG-060] AC2 exits 1 when the injected nodeVersion is below the >=20 floor', () => {
    const rc = run([], { HOME: home }, { cwd, log, nodeVersion: '18.19.1' });
    expect(rc).toBe(1);
    expect(logs.some(l => l.startsWith('stderr:') && /Node >=20 required, found 18\.19\.1/.test(l))).toBe(true);
    expect(existsSync(join(home, '.claude'))).toBe(false);
  });
  it('[BUG-060] AC3 ignores a version-shaped env.node', () => {
    const rc = run([], { HOME: home, node: '18.19.1' }, { cwd, log });
    expect(refused()).toBe(false);
    expect(rc).toBe(0);
  });
  it('[BUG-060] AC4 passes a nodeVersion exactly at the floor', () => {
    const rc = run([], { HOME: home }, { cwd, log, nodeVersion: '20.0.0' });
    expect(refused()).toBe(false);
    expect(rc).toBe(0);
  });
  it('exits 2 on a mid-copy write failure (PARTIAL_WRITE)', () => {
    // Plant a plain FILE at <home>/.claude so mkdirSync(target) throws EEXIST
    // after pre-flight passed — the copy phase has begun → exit 2.
    writeFileSync(join(home, '.claude'), 'not a dir');
    const rc = run([], { HOME: home }, { cwd, log });
    expect(rc).toBe(2);
    expect(logs.some(l => l.startsWith('stderr:') && /PARTIAL_WRITE/.test(l))).toBe(true);
  });
  it('[AC8] prints the backup report on stdout when --project merges an existing CLAUDE.md', () => {
    writeFileSync(join(cwd, 'CLAUDE.md'), '# Acme\n');
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    const backup = readdirSync(cwd).find(n => n.startsWith('CLAUDE.md.installer-backup.'));
    expect(logs).toContain(`stdout:code-conductor: backed up CLAUDE.md to ${backup} before merging (git-ignored by design)`);
  });
  it('is silent on stdout at MIN (no informational output)', () => {
    run([], { HOME: home }, { cwd, log });
    expect(logs.filter(l => l.startsWith('stdout:'))).toHaveLength(0);
  });
  it('warns but succeeds on an invalid --verbosity', () => {
    const rc = run(['--verbosity', 'loud'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(logs.some(l => l.startsWith('stderr:') && /invalid/i.test(l))).toBe(true);
  });
  it('treats a trailing --verbosity with no value as invalid, not a crash', () => {
    const rc = run(['--verbosity'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
  });
  it('accepts the inline --verbosity=LEVEL form', () => {
    const rc = run(['--verbosity=INFO'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: INFO/);
  });
  it('tolerates whitespace inside the inline value', () => {
    run(['--verbosity= VERBOSE '], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: VERBOSE/);
  });
  it('resolves conflicting --verbosity flags last-wins', () => {
    run(['--verbosity', 'MIN', '--verbosity', 'VERBOSE'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: VERBOSE/);
  });
  it('accepts --no-deps without an unrecognized warning (issue #106)', () => {
    const rc = run(['--no-deps'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(true);
  });
  it('installs the same file set with and without --no-deps (issue #106)', () => {
    const plainHome = mkdtempSync(join(tmpdir(), 'cc-run-plain-'));
    try {
      run(['--no-deps'], { HOME: home }, { cwd, log });
      run([], { HOME: plainHome }, { cwd, log });
      const list = (root) => readdirSync(join(root, '.claude'), { recursive: true }).map(String).sort();
      expect(list(home)).toEqual(list(plainHome));
    } finally { rmSync(plainHome, { recursive: true, force: true }); }
  });
  it('does not consume --no-deps as the --verbosity value (issue #106)', () => {
    run(['--verbosity', '--no-deps'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('combines --no-deps with --project in either order (issue #106)', () => {
    expect(run(['--no-deps', '--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(run(['--project', '--no-deps'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('lists --no-deps and -NoDeps in --help (issues #106, #108)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--no-deps|-NoDeps]'))).toBe(true);
  });
  it('treats -NoDeps exactly like --no-deps (issue #108)', () => {
    const rc = run(['-NoDeps'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(true);
  });
  it('keeps -nodeps (lowercase) unrecognized (issue #108)', () => {
    run(['-nodeps'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stderr:') && /unrecognized/.test(l) && /-nodeps/.test(l))).toBe(true);
  });
  it('does not consume -NoDeps as the --verbosity value (issue #108)', () => {
    run(['--verbosity', '-NoDeps'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('combines -NoDeps with --project and with --no-deps (issue #108)', () => {
    expect(run(['-NoDeps', '--project', '--no-deps'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('lists --opencode in --help (FEAT-048)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--opencode]'))).toBe(true);
  });
  it('lists --with-plugins in --help (FEAT-039)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--with-plugins]'))).toBe(true);
  });
  it('installs the OpenCode plugin with --project --opencode (FEAT-048)', () => {
    expect(run(['--project', '--opencode'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.opencode', 'plugin', 'conductor-guard.js'))).toBe(true);
    expect(existsSync(join(cwd, '.claude', 'hooks', 'pre-tool-use.mjs'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('writes no .opencode/ for --project alone (FEAT-048)', () => {
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.opencode'))).toBe(false);
  });
  it('warns and writes nothing for OpenCode when --opencode comes without --project (FEAT-048)', () => {
    expect(run(['--opencode'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.opencode'))).toBe(false);
    expect(logs).toContain('stderr:code-conductor: --opencode needs --project; no OpenCode files were written');
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('lists --antigravity in --help (FEAT-048)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--antigravity]'))).toBe(true);
  });
  it('installs the Antigravity guard with --project --antigravity (FEAT-048)', () => {
    expect(run(['--project', '--antigravity'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.agents', 'hooks', 'conductor-guard.mjs'))).toBe(true);
    expect(existsSync(join(cwd, '.agents', 'hooks.json'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('exits 1 and writes nothing, the global files included, when conductor.json sets a model agy does not accept [FEAT-096]', () => {
    mkdirSync(join(cwd, '.claude'));
    writeFileSync(join(cwd, '.claude', 'conductor.json'), '{"antigravity":{"roleModels":{"qa":"gemini-4-carbon-high"}}}');
    expect(run(['--project', '--antigravity'], { HOME: home }, { cwd, log })).toBe(1);
    expect(logs.filter(l => l.startsWith('stderr:'))).toEqual(['stderr:code-conductor: cannot start install: .claude/conductor.json: antigravity.roleModels sets "qa" to "gemini-4-carbon-high", which Antigravity CLI does not accept in an agent file; use one of inherit, flash_lite, flash, pro']);
    expect(readdirSync(home)).toEqual([]);
    expect(readdirSync(cwd)).toEqual(['.claude']);
  });
  it('keeps the model tiers in conductor.json when --profile is recorded beside them [FEAT-096]', () => {
    mkdirSync(join(cwd, '.claude'));
    writeFileSync(join(cwd, '.claude', 'conductor.json'), '{"antigravity":{"roleModels":{"qa":"pro"}}}');
    expect(run(['--project', '--antigravity', '--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(JSON.parse(readFileSync(join(cwd, '.claude', 'conductor.json'), 'utf8'))).toEqual({ antigravity: { roleModels: { qa: 'pro' } }, profile: 'lean' });
    expect(readFileSync(join(cwd, '.agents', 'plugins', 'code-conductor', 'agents', 'conductor-qa.md'), 'utf8')).toContain('\nmodel: pro\n');
  });
  it('writes no .agents/ for --project alone (FEAT-048)', () => {
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.agents'))).toBe(false);
  });
  it('warns and writes nothing for Antigravity when --antigravity comes without --project (FEAT-048)', () => {
    expect(run(['--antigravity'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.agents'))).toBe(false);
    expect(logs).toContain('stderr:code-conductor: --antigravity needs --project; no Antigravity files were written');
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('wires the Codex hook with --project --codex and lists the flag in --help (FEAT-048)', () => {
    expect(run(['--project', '--codex'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.codex', 'hooks.json'))).toBe(true);
    expect(existsSync(join(cwd, '.codex', 'hooks', 'conductor-guard.mjs'))).toBe(true);
    expect(logs).toContain('stdout:code-conductor: installed the Codex guard hook in .codex/hooks.json; trust it once in Codex with /hooks');
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--codex]'))).toBe(true);
  });
  it('writes nothing under .claude/ in the project or the home folder with --project --codex alone (FEAT-085)', () => {
    expect(run(['--project', '--codex'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.claude'))).toBe(false);
    expect(readdirSync(home)).toEqual([]);
    expect(existsSync(join(cwd, '.codex', 'hooks', 'pre-tool-use.mjs'))).toBe(true);
    expect(existsSync(join(cwd, '.conductor', 'memory', 'project.md'))).toBe(true);
    expect(logs.some(l => l.includes('claude plugin install') || l.includes('/plugin install'))).toBe(false);
  });
  it('says that a Codex-only install does not apply --verbosity (FEAT-085)', () => {
    expect(run(['--project', '--codex', '--verbosity', 'INFO'], { HOME: home }, { cwd, log })).toBe(0);
    expect(readdirSync(home)).toEqual([]);
    expect(logs).toContain('stderr:code-conductor: a Codex-only install writes nothing to ~/.claude, so --verbosity was not applied; add --claude to install Claude Code too');
  });
  it('uses --profile for the project text but writes no .claude/conductor.json on a Codex-only install (FEAT-085)', () => {
    expect(run(['--project', '--codex', '--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.claude'))).toBe(false);
    expect(readdirSync(home)).toEqual([]);
    expect(logs).toContain('stderr:code-conductor: a Codex-only install used the lean profile for the project text but did not record it, since the record lives in .claude/conductor.json');
  });
  it('keeps the Claude Code install with --project --codex --claude and lists --claude in --help (FEAT-085)', () => {
    expect(run(['--project', '--codex', '--claude'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.claude', 'hooks', 'pre-tool-use.mjs'))).toBe(true);
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(true);
    expect(existsSync(join(cwd, '.codex', 'hooks.json'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--claude]'))).toBe(true);
  });
  it("installs the band agents as Codex agents next to the host's own with --project --codex (FEAT-089, AC3)", () => {
    const agents = join(cwd, '.codex', 'agents');
    const own = 'name = "mine"\n';
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, 'mine.toml'), own);
    expect(run(['--project', '--codex'], { HOME: home }, { cwd, log })).toBe(0);
    const templateAgents = join(dirname(binPath), '..', 'project-template', '.codex', 'agents');
    const shipped = readdirSync(templateAgents).sort();
    expect(shipped).toHaveLength(13);
    expect(readdirSync(agents).sort()).toEqual([...shipped, 'mine.toml'].sort());
    // FEAT-085: --codex alone renders them to the Codex-only layout.
    for (const name of shipped) expect(readFileSync(join(agents, name), 'utf8'), name).toBe(toCodexPaths(readFileSync(join(templateAgents, name), 'utf8')));
    expect(readFileSync(join(agents, 'mine.toml'), 'utf8')).toBe(own);
    const fresh = mkdtempSync(join(tmpdir(), 'cc-run-fresh-'));
    try {
      expect(run(['--project', '--codex'], { HOME: home }, { cwd: fresh, log: () => {} })).toBe(0);
      expect(readFileSync(join(cwd, '.codex', 'hooks.json'), 'utf8')).toBe(readFileSync(join(fresh, '.codex', 'hooks.json'), 'utf8'));
    } finally { rmSync(fresh, { recursive: true, force: true }); }
    expect(logs).toContain('stdout:code-conductor: installed the band agents as Codex agents in .codex/agents/');
  });
  it('writes no .codex/agents/ for --project alone (FEAT-089, AC3)', () => {
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.codex', 'agents'))).toBe(false);
  });
  it('warns and writes nothing for Codex when --codex comes without --project (FEAT-048)', () => {
    expect(run(['--codex'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(join(cwd, '.codex'))).toBe(false);
    expect(logs).toContain('stderr:code-conductor: --codex needs --project; no Codex files were written');
  });
  it('treats -Verbosity LEVEL exactly like --verbosity LEVEL (issue #109)', () => {
    const rc = run(['-Verbosity', 'INFO'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: INFO/);
    expect(logs.filter(l => l.startsWith('stderr:'))).toEqual([`stderr:code-conductor: ${fallbackLine('non-interactive run; pass --with-plugins to install it')}`]);
  });
  it('accepts the inline -Verbosity=LEVEL form (issue #109)', () => {
    run(['-Verbosity=VERBOSE'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: VERBOSE/);
  });
  it('resolves --verbosity and -Verbosity last-wins across spellings (issue #109)', () => {
    run(['--verbosity', 'MIN', '-Verbosity', 'VERBOSE'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: VERBOSE/);
  });
  it('treats a trailing -Verbosity with no value as MIN plus a warning (issue #109)', () => {
    const rc = run(['-Verbosity'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => l.startsWith('stderr:') && /invalid/i.test(l))).toBe(true);
  });
  it('warns on an invalid -Verbosity value like --verbosity does (issue #109)', () => {
    run(['-Verbosity', 'loud'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stderr:') && /invalid/i.test(l))).toBe(true);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
  });
  it('does not take a single-dash token as the -Verbosity value (issue #109)', () => {
    run(['-Verbosity', '-x'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => l.startsWith('stderr:') && /unrecognized/.test(l) && /-x/.test(l))).toBe(true);
  });
  it('keeps -verbosity (lowercase) unrecognized (issue #109)', () => {
    run(['-verbosity', 'INFO'], { HOME: home }, { cwd, log });
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => /unrecognized/.test(l) && /-verbosity/.test(l))).toBe(true);
  });
  it('lists -Verbosity in --help (issue #109)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--verbosity|-Verbosity MIN|INFO|VERBOSE]'))).toBe(true);
  });
  it('prints the version and exits 0 for --version', () => {
    const rc = run(['--version'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(logs.some(l => l.startsWith('stdout:') && /\d+\.\d+\.\d+/.test(l))).toBe(true);
  });
  it('warns but still succeeds on unrecognized flags', () => {
    const rc = run(['--bogus', 'stray'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(logs.some(l => l.startsWith('stderr:') && /unrecognized/.test(l) && /--bogus/.test(l))).toBe(true);
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(true);
  });
  it('deploys correctly into a home path that contains spaces', () => {
    const spaced = mkdtempSync(join(tmpdir(), 'cc has space-'));
    const rc = run(['--project'], { HOME: spaced }, { cwd: spaced, log });
    expect(rc).toBe(0);
    expect(existsSync(join(spaced, '.claude', 'CLAUDE.md'))).toBe(true);
    const s = JSON.parse(readFileSync(join(spaced, '.claude', 'settings.json'), 'utf8'));
    // the bash hook command embeds the spaced path unmodified (fs handles it natively).
    expect(s.hooks.UserPromptSubmit.some(e => e.hooks.some(h => h.command.includes('verbosity-remind.sh')))).toBe(true);
    rmSync(spaced, { recursive: true, force: true });
  });
  it('exits 1 and writes nothing when the global CLAUDE.md target is a directory', () => {
    mkdirSync(join(home, '.claude', 'CLAUDE.md'), { recursive: true });
    const rc = run([], { HOME: home }, { cwd, log });
    expect(rc).toBe(1);
    expect(logs.join('\n')).toMatch(/cannot merge/);
    // the global deploy never ran: nothing else landed in ~/.claude
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(false);
    expect(existsSync(join(home, '.claude', 'skills'))).toBe(false);
  });
  // BUG-052: a --project run inside the package's own source tree writes nothing at all.
  // The global half is included: before the pre-flight guard it ran in full and the
  // command then exited 1, which the exit code says means nothing was written.
  it('[BUG-052] exits 1 and writes nothing, global half included, inside its own source tree', () => {
    const root = join(dirname(binPath), '..');
    writeFileSync(join(cwd, 'package.json'), readFileSync(join(root, 'package.json')));
    mkdirSync(join(cwd, 'scripts'));
    const bundled = readdirSync(join(root, 'scripts'));
    for (const f of bundled) writeFileSync(join(cwd, 'scripts', f), 'tracked source');
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(1);
    expect(logs.join('\n')).toMatch(/own source tree/);
    expect(existsSync(join(home, '.claude'))).toBe(false);
    expect(existsSync(join(cwd, '.claude'))).toBe(false);
    expect(readdirSync(join(cwd, 'scripts')).sort()).toEqual([...bundled].sort());
  });
  it('treats -Project exactly like --project (issue #107)', () => {
    const rc = run(['-Project'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(true);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('keeps -project (lowercase) unrecognized and installs the global half only (issue #107)', () => {
    const rc = run(['-project'], { HOME: home }, { cwd, log });
    expect(rc).toBe(0);
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(false);
    expect(logs.some(l => l.startsWith('stderr:') && /unrecognized/.test(l) && /-project/.test(l))).toBe(true);
  });
  it('does not consume -Project as the --verbosity value (issue #107)', () => {
    run(['--verbosity', '-Project'], { HOME: home }, { cwd, log });
    expect(existsSync(join(cwd, 'CLAUDE.md'))).toBe(true);
    expect(readFileSync(join(home, '.claude', 'memory', 'verbosity.md'), 'utf8')).toMatch(/VERBOSITY: MIN/);
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('[BUG-052] -Project also refuses to install inside its own source tree (issue #107)', () => {
    const root = join(dirname(binPath), '..');
    writeFileSync(join(cwd, 'package.json'), readFileSync(join(root, 'package.json')));
    mkdirSync(join(cwd, 'scripts'));
    for (const f of readdirSync(join(root, 'scripts'))) writeFileSync(join(cwd, 'scripts', f), 'tracked source');
    expect(run(['-Project'], { HOME: home }, { cwd, log })).toBe(1);
    expect(existsSync(join(home, '.claude'))).toBe(false);
  });
  it('lists -Project in --help (issue #107)', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--project|-Project]'))).toBe(true);
  });
  it('exits 1 when --project is passed and the project CLAUDE.md is a directory', () => {
    mkdirSync(join(cwd, 'CLAUDE.md'), { recursive: true });
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(1);
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(false);
  });
  it('ignores a project CLAUDE.md directory on a global-only install', () => {
    mkdirSync(join(cwd, 'CLAUDE.md'), { recursive: true });
    expect(run([], { HOME: home }, { cwd, log })).toBe(0);
  });
  it('preserves a host CLAUDE.md through a --project install', () => {
    writeFileSync(join(cwd, 'CLAUDE.md'), '# Acme\n\n## Deployment\n\nkubectl apply\n');
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    const after = readFileSync(join(cwd, 'CLAUDE.md'), 'utf8');
    expect(after).toContain('kubectl apply');
    expect(after).toContain('## Agent Identity');
  });
});

describe('committed entry script', () => {
  it('carries the executable bit', () => {
    if (process.platform === 'win32') return;
    expect(statSync(binPath).mode & 0o111).toBeGreaterThan(0);
  });
  it('starts with the node shebang', () => {
    expect(readFileSync(binPath, 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
  });
});

describe('run: host-owned state across a re-run', () => {
  it('still seeds personal.md into a fresh global install', () => {
    run([], { HOME: home }, { cwd, log });
    expect(existsSync(join(home, '.claude', 'memory', 'personal.md'))).toBe(true);
  });

  it('keeps a host-added global settings.json entry across a re-run', () => {
    run([], { HOME: home }, { cwd, log });
    const sp = join(home, '.claude', 'settings.json');
    const s = JSON.parse(readFileSync(sp, 'utf8'));
    s.hooks.UserPromptSubmit.push({ matcher: '', hooks: [{ type: 'command', command: 'bash /home/me/mine.sh' }] });
    writeFileSync(sp, `${JSON.stringify(s, null, 2)}\n`);
    run([], { HOME: home }, { cwd, log });
    const after = JSON.parse(readFileSync(sp, 'utf8'));
    expect(after.hooks.UserPromptSubmit.some(e => e.hooks.some(h => h.command === 'bash /home/me/mine.sh'))).toBe(true);
  });

  it('keeps a host-modified global permissions block across a re-run', () => {
    run([], { HOME: home }, { cwd, log });
    const sp = join(home, '.claude', 'settings.json');
    const s = JSON.parse(readFileSync(sp, 'utf8'));
    s.permissions = { allow: ['Bash(grep:*)'], deny: ['Bash(curl:*)'] };
    writeFileSync(sp, `${JSON.stringify(s, null, 2)}\n`);
    run([], { HOME: home }, { cwd, log });
    expect(JSON.parse(readFileSync(sp, 'utf8')).permissions).toEqual({ allow: ['Bash(grep:*)'], deny: ['Bash(curl:*)'] });
  });

  it('keeps a host-modified project.md and context-threshold.txt across a --project re-run', () => {
    run(['--project'], { HOME: home }, { cwd, log });
    const pm = join(cwd, '.claude', 'memory', 'project.md');
    const ct = join(cwd, '.claude', 'memory', 'context-threshold.txt');
    writeFileSync(pm, '# Ours\n\n- decision one\n');
    writeFileSync(ct, '40\n');
    run(['--project'], { HOME: home }, { cwd, log });
    expect(readFileSync(pm, 'utf8')).toBe('# Ours\n\n- decision one\n');
    expect(readFileSync(ct, 'utf8')).toBe('40\n');
  });

  it('keeps a host-created bash-scan-allowlist.txt across a --project re-run', () => {
    run(['--project'], { HOME: home }, { cwd, log });
    const p = join(cwd, '.claude', 'memory', 'bash-scan-allowlist.txt');
    writeFileSync(p, '# operator policy\ndocs/\n');
    run(['--project'], { HOME: home }, { cwd, log });
    expect(readFileSync(p, 'utf8')).toBe('# operator policy\ndocs/\n');
  });

  it('produces a byte-identical project settings.json on a second --project run', () => {
    run(['--project'], { HOME: home }, { cwd, log });
    const sp = join(cwd, '.claude', 'settings.json');
    const first = readFileSync(sp, 'utf8');
    run(['--project'], { HOME: home }, { cwd, log });
    expect(readFileSync(sp, 'utf8')).toBe(first);
  });
});

describe('--profile [FEAT-084]', () => {
  const cpath = () => join(cwd, '.claude', 'conductor.json');
  const profileOf = () => JSON.parse(readFileSync(cpath(), 'utf8')).profile;
  it('writes no conductor.json without the flag, and ships the resolver', () => {
    expect(run(['--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(cpath())).toBe(false);
    expect(existsSync(join(cwd, '.claude', 'hooks', 'profile.mjs'))).toBe(true);
  });
  it('writes the space-separated form', () => {
    expect(run(['--project', '--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(profileOf()).toBe('lean');
  });
  it('writes the inline --profile=lean form', () => {
    expect(run(['--project', '--profile=lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(profileOf()).toBe('lean');
    expect(logs.some(l => /unrecognized/.test(l))).toBe(false);
  });
  it('resolves repeated flags last-wins', () => {
    run(['--project', '--profile', 'lean', '--profile=strict'], { HOME: home }, { cwd, log });
    expect(profileOf()).toBe('strict');
  });
  it('does not consume a following flag as the value', () => {
    expect(run(['--profile', '--project'], { HOME: home }, { cwd, log })).toBe(0);
    expect(profileOf()).toBe('strict');
    expect(logs.some(l => l.startsWith('stderr:') && /invalid --profile/.test(l))).toBe(true);
  });
  it('warns and falls back to strict on an invalid value', () => {
    expect(run(['--project', '--profile', 'turbo'], { HOME: home }, { cwd, log })).toBe(0);
    expect(profileOf()).toBe('strict');
    expect(logs.some(l => l.startsWith('stderr:') && /invalid --profile 'turbo'/.test(l))).toBe(true);
  });
  it('keeps the recorded profile on a re-run without the flag', () => {
    run(['--project', '--profile', 'lean'], { HOME: home }, { cwd, log });
    run(['--project'], { HOME: home }, { cwd, log });
    expect(profileOf()).toBe('lean');
  });
  const LEAN = 'code-conductor: on Codex the lean profile\'s questions are blocks: Codex cannot ask, so Guards 1 and 3 deny as under strict, and Guard 2 denies an overwrite';
  const said = () => logs.filter((l) => l.startsWith('stdout:')).map((l) => l.slice('stdout:'.length));
  it('--project --codex --profile lean prints the lean line (BUG-120)', () => {
    expect(run(['--project', '--codex', '--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(said()).toContain(LEAN);
  });
  it('--project --codex under strict prints no lean line (BUG-120)', () => {
    expect(run(['--project', '--codex'], { HOME: home }, { cwd, log })).toBe(0);
    expect(said()).not.toContain(LEAN);
  });
  it.each(['--opencode', '--antigravity'])('%s --profile lean prints no lean line (BUG-120)', (flag) => {
    expect(run(['--project', flag, '--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(said()).not.toContain(LEAN);
  });
  // FEAT-085: the record lives in .claude/, so only an install that keeps that folder has one.
  it('a re-install that keeps a recorded lean prints it again (BUG-120)', () => {
    run(['--project', '--codex', '--claude', '--profile', 'lean'], { HOME: home }, { cwd, log });
    logs = [];
    expect(run(['--project', '--codex', '--claude'], { HOME: home }, { cwd, log })).toBe(0);
    expect(said()).toContain(LEAN);
  });
  it('a second --codex install asks for no re-trust (BUG-120, AC13)', () => {
    run(['--project', '--codex'], { HOME: home }, { cwd, log });
    logs = [];
    expect(run(['--project', '--codex'], { HOME: home }, { cwd, log })).toBe(0);
    expect(logs.some((l) => l.includes('asks for trust again'))).toBe(false);
  });
  it('marks conductor.json host-owned so a future template copy can never overwrite it', () => {
    const templateClaude = join(dirname(binPath), '..', 'project-template', '.claude');
    expect(PROJECT_HOST_OWNED.get('conductor.json')).toBe('skip');
    expect(existsSync(join(templateClaude, 'conductor.json'))).toBe(false);
    expect(hostOwnedFilter(templateClaude, PROJECT_HOST_OWNED)(join(templateClaude, 'conductor.json'))).toBe(false);
  });
  it('without --project records only the global profile (FEAT-084)', () => {
    expect(run(['--profile', 'lean'], { HOME: home }, { cwd, log })).toBe(0);
    expect(existsSync(cpath())).toBe(false);
    expect(JSON.parse(readFileSync(join(home, '.claude', 'conductor.json'), 'utf8')).profile).toBe('lean');
    expect(logs).toContain('stderr:code-conductor: --profile without --project sets the global profile only; no project profile was written');
  });
  it('installs the same file set with --profile strict, apart from conductor.json', () => {
    const plainCwd = mkdtempSync(join(tmpdir(), 'cc-run-plain-c-'));
    try {
      run(['--project'], { HOME: home }, { cwd: plainCwd, log });
      run(['--project', '--profile', 'strict'], { HOME: home }, { cwd, log });
      const list = (root) => readdirSync(join(root, '.claude'), { recursive: true }).map(String).sort();
      expect(list(cwd).filter(p => p !== 'conductor.json')).toEqual(list(plainCwd));
    } finally { rmSync(plainCwd, { recursive: true, force: true }); }
  });
  it('names the flag in the usage text', () => {
    run(['--help'], { HOME: home }, { cwd, log });
    expect(logs.some(l => l.startsWith('stdout:') && l.includes('[--profile strict|lean]'))).toBe(true);
  });
});
