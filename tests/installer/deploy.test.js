import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { cpSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, lstatSync, chmodSync, symlinkSync, readlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertAssets, deployGlobal, deployProject, chmodHooks, assertMergeTargets } from '../../lib/installer/deploy.mjs';
import { SENTINEL_START, SENTINEL_END, GITIGNORE_HEADER } from '../../lib/installer/merge-md.mjs';
import { CODEX_EXCLUDED, PREAMBLE } from '../../lib/installer/harness-commands.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEGACY_STUB = readFileSync(join(ROOT, 'tests', 'fixtures', 'legacy-project-memory-stub.md'), 'utf8');
const GLOBAL_BLOCK = [SENTINEL_START, '## Workflow', '', 'Spec, then plan, then implement.', '', '## Safety', '', 'Confirm before writes.', SENTINEL_END, ''].join('\n');
const TPL_GLOBAL = ['# Global Claude Configuration', '', GLOBAL_BLOCK].join('\n');
const PROJECT_BLOCK = [SENTINEL_START, '## Agent Identity', '', 'You are an orchestrator.', '', '## Hard Constraints', '', '- Never hardcode secrets.', SENTINEL_END, ''].join('\n');
const TPL_PROJECT = ['# Project Claude Configuration', '', '## Project Identity', '', '- Name: TBD', '', '## Conventions', '', '- TBD', '', PROJECT_BLOCK].join('\n');

const TPL_GITIGNORE = `${GITIGNORE_HEADER}\n.claude/memory/turn-count.txt\n*.installer-backup.*\n*.installer-tmp.*\n.claude/memory/band-envelope.json\n.claude/memory/orchestrator-run.json\n.conductor/\n`;
const SKILL_MD = '---\nname: critical-review\ndescription: "adversarial review"\ntype: skill\n---\n\n# Critical Review\n';

let asset, home;
beforeEach(() => {
  asset = mkdtempSync(join(tmpdir(), 'cc-asset-'));
  home = mkdtempSync(join(tmpdir(), 'cc-home-'));
  mkdirSync(join(asset, 'global', 'hooks'), { recursive: true });
  mkdirSync(join(asset, 'global', 'memory'), { recursive: true });
  mkdirSync(join(asset, 'skills'), { recursive: true });
  mkdirSync(join(asset, 'project-template', '.claude', 'commands'), { recursive: true });
  mkdirSync(join(asset, 'scripts'), { recursive: true });
  writeFileSync(join(asset, 'scripts', 'conductor-db.mjs'), 'db-engine');
  writeFileSync(join(asset, 'global', 'CLAUDE.md'), TPL_GLOBAL);
  writeFileSync(join(asset, 'global', 'hooks', 'h.sh'), '#!/bin/sh\n');
  writeFileSync(join(asset, 'global', 'memory', 'personal.md'), 'BUNDLED');
  mkdirSync(join(asset, 'skills', 'critical-review'), { recursive: true });
  writeFileSync(join(asset, 'skills', 'critical-review', 'SKILL.md'), SKILL_MD);
  writeFileSync(join(asset, 'project-template', 'CLAUDE.md'), TPL_PROJECT);
  writeFileSync(join(asset, 'project-template', 'gitignore'), TPL_GITIGNORE);
  writeFileSync(join(asset, 'project-template', '.claude', 'commands', 'cc-spec.md'), 'spec');
});
afterEach(() => {
  rmSync(asset, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});
const capture = () => {
  const out = { warned: [], said: [] };
  out.opts = { warn: (m) => out.warned.push(m), report: (m) => out.said.push(m) };
  return out;
};
const POSIX_NON_ROOT = process.platform !== 'win32' && process.getuid?.() !== 0;

describe('assertAssets', () => {
  it('throws MISSING_ASSET for an absent dir', () => {
    expect(() => assertAssets(asset, ['nope'])).toThrowError(/MISSING_ASSET|missing bundled/);
    try { assertAssets(asset, ['nope']); } catch (e) { expect(e.code).toBe('MISSING_ASSET'); }
  });
  it('passes when all dirs exist', () => {
    expect(() => assertAssets(asset, ['global', 'skills'])).not.toThrow();
  });
});

describe('deployGlobal', () => {
  it('copies managed assets and skills but not global/memory', () => {
    const dir = deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(TPL_GLOBAL);
    expect(existsSync(join(dir, 'skills', 'critical-review', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, 'hooks', 'h.sh'))).toBe(true);
    // deployGlobal now seeds this itself (BUG-039): the copy is still
    // filtered, and the re-run case below is what proves it.
    expect(readFileSync(join(dir, 'memory', 'personal.md'), 'utf8')).toBe('BUNDLED');
    expect(existsSync(join(dir, 'memory'))).toBe(true); // dir created despite the filter
  });
});

describe('deployProject', () => {
  it('places .claude contents under cwd/.claude and root files at cwd', () => {
    const dir = deployProject(asset, home);
    expect(dir).toBe(join(home, '.claude'));
    expect(existsSync(join(dir, '.claude'))).toBe(false);
    expect(readFileSync(join(dir, 'commands', 'cc-spec.md'), 'utf8')).toBe('spec');
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe(TPL_PROJECT);
    expect(readFileSync(join(home, '.gitignore'), 'utf8')).toBe(TPL_GITIGNORE);
  });
  it('copies scripts/ under cwd/.claude/scripts, not the project root', () => {
    deployProject(asset, home);
    expect(readFileSync(join(home, '.claude', 'scripts', 'conductor-db.mjs'), 'utf8')).toBe('db-engine');
    expect(existsSync(join(home, 'scripts'))).toBe(false);
  });
  it('ships the merge engine so the deployed adopt-claude-md.mjs runs [FEAT-040]', () => {
    deployProject(ROOT, home);
    const deployed = join(home, '.claude', 'lib', 'installer', 'merge-md.mjs');
    expect(readFileSync(deployed)).toEqual(readFileSync(join(ROOT, 'lib', 'installer', 'merge-md.mjs')));
    const host = join(home, 'HOST.md');
    writeFileSync(host, '## Team Rules\nbe kind\n');
    const run = spawnSync('node', [join(home, '.claude', 'scripts', 'adopt-claude-md.mjs'), 'sections', host], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout).trigger).toBe(true);
  });
  it('sweeps a stale root-level scripts/ dir left by the 1.23.2 bug', () => {
    mkdirSync(join(home, 'scripts'), { recursive: true });
    writeFileSync(join(home, 'scripts', 'conductor-db.mjs'), 'stale-db-engine');
    deployProject(asset, home);
    expect(existsSync(join(home, 'scripts'))).toBe(false);
    expect(readFileSync(join(home, '.claude', 'scripts', 'conductor-db.mjs'), 'utf8')).toBe('db-engine');
  });
  it('leaves a host-owned scripts/ dir untouched when contents differ from the bundle', () => {
    mkdirSync(join(home, 'scripts'), { recursive: true });
    writeFileSync(join(home, 'scripts', 'build.sh'), '#!/bin/sh\necho host-script\n');
    deployProject(asset, home);
    expect(readFileSync(join(home, 'scripts', 'build.sh'), 'utf8')).toBe('#!/bin/sh\necho host-script\n');
    expect(readFileSync(join(home, '.claude', 'scripts', 'conductor-db.mjs'), 'utf8')).toBe('db-engine');
  });
  it('deploys the undotted template ignore file as .gitignore and leaves no stray copy', () => {
    deployProject(asset, home);
    expect(readFileSync(join(home, '.gitignore'), 'utf8')).toBe(TPL_GITIGNORE);
    expect(existsSync(join(home, 'gitignore'))).toBe(false);
  });
  it('[BUG-052] refuses to deploy into the package own source tree', () => {
    const pkgName = '@test/code-conductor';
    writeFileSync(join(asset, 'package.json'), JSON.stringify({ name: pkgName }));
    writeFileSync(join(home, 'package.json'), JSON.stringify({ name: pkgName }));
    // The source tree satisfies the legacy sweep by identity: same file list as the bundle.
    mkdirSync(join(home, 'scripts'));
    writeFileSync(join(home, 'scripts', 'conductor-db.mjs'), 'tracked source');
    expect(() => deployProject(asset, home)).toThrow(/SELF_INSTALL|own source tree/);
    expect(existsSync(join(home, '.claude'))).toBe(false);
    expect(readFileSync(join(home, 'scripts', 'conductor-db.mjs'), 'utf8')).toBe('tracked source');
  });
  // BUG-052 AC2: a host that owns a package.json still gets the 1.23.2 legacy sweep.
  it('[BUG-052] still sweeps the legacy root scripts/ in a host with its own package.json', () => {
    writeFileSync(join(asset, 'package.json'), JSON.stringify({ name: '@test/code-conductor' }));
    writeFileSync(join(home, 'package.json'), JSON.stringify({ name: 'my-project' }));
    mkdirSync(join(home, 'scripts'));
    writeFileSync(join(home, 'scripts', 'conductor-db.mjs'), 'legacy copy');
    deployProject(asset, home);
    expect(existsSync(join(home, 'scripts'))).toBe(false);
    expect(readFileSync(join(home, '.claude', 'scripts', 'conductor-db.mjs'), 'utf8')).toBe('db-engine');
  });
  // A tree whose package.json cannot be read is suspect state, never a green light to sweep.
  it('[BUG-052] refuses, naming the path, when the host package.json cannot be read', () => {
    writeFileSync(join(asset, 'package.json'), JSON.stringify({ name: '@test/code-conductor' }));
    mkdirSync(join(home, 'package.json'));
    expect(() => deployProject(asset, home)).toThrow(/cannot read .*package\.json/);
    expect(existsSync(join(home, '.claude'))).toBe(false);
  });
  it('[BUG-052] allows deploy when package names differ', () => {
    writeFileSync(join(asset, 'package.json'), JSON.stringify({ name: '@test/code-conductor' }));
    writeFileSync(join(home, 'package.json'), JSON.stringify({ name: 'my-project' }));
    expect(() => deployProject(asset, home)).not.toThrow();
  });
});

describe('deployGlobal — CLAUDE.md merge', () => {
  it('writes the whole template into a fresh home', () => {
    const dir = deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(TPL_GLOBAL);
  });
  it('refreshes the managed block on re-run while preserving host sections', () => {
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), '# Mine\n\n## My Rules\n\nkeep me\n');
    deployGlobal(asset, home);
    const after = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(after).toContain('## My Rules\n\nkeep me');
    expect(after).toContain('Spec, then plan, then implement.');
    writeFileSync(join(asset, 'global', 'CLAUDE.md'), TPL_GLOBAL.replace('Confirm before writes.', 'Confirm before every write.'));
    deployGlobal(asset, home);
    const upgraded = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(upgraded).toContain('Confirm before every write.');
    expect(upgraded).toContain('keep me');
  });
  it('is idempotent — a second deploy writes no second backup', () => {
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), '# Mine\n\n## My Rules\n\nkeep me\n');
    deployGlobal(asset, home);
    const first = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(first);
    expect(readdirSync(dir).filter(n => n.includes('.installer-backup.'))).toHaveLength(1);
  });
  it('[AC2] keeps all 12 host lines of a sentinel-less ~/.claude/CLAUDE.md and appends the block alone', () => {
    const tpl = readFileSync(join(ROOT, 'global', 'CLAUDE.md'), 'utf8').replace(/\r\n/g, '\n');
    writeFileSync(join(asset, 'global', 'CLAUDE.md'), tpl);
    const host = tpl.split('\n')
      .filter((l) => l !== SENTINEL_START && l !== SENTINEL_END)
      .flatMap((l) => (l.startsWith('## ') ? [l, `host line under ${l.slice(3)}`] : [l]))
      .join('\n');
    expect(host.match(/^host line under /gm)).toHaveLength(12);
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), host);
    deployGlobal(asset, home);
    const block = tpl.slice(tpl.indexOf(SENTINEL_START), tpl.indexOf(SENTINEL_END) + SENTINEL_END.length) + '\n';
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(host + '\n' + block);
  });
  it('[BUG-119] re-installing over a pre-sentinel copy leaves one managed copy and the user section', () => {
    const legacy = readFileSync(join(ROOT, 'tests', 'installer', 'fixtures', 'bug119-global-legacy', '2a3a811.md'), 'utf8');
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), `${legacy}\n## My Rules\n\nkeep me\n`);
    deployGlobal(asset, home);
    deployGlobal(asset, home);
    const after = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    expect(after).toBe(`# Global Claude Configuration\n\n## My Rules\n\nkeep me\n\n${GLOBAL_BLOCK}`);
    expect(readdirSync(dir).filter(n => n.includes('.installer-backup.'))).toHaveLength(1);
  });
});

describe('deployGlobal — skills', () => {
  it('installs each skill as <name>/SKILL.md with frontmatter (hermetic)', () => {
    const dir = deployGlobal(asset, home);
    const p = join(dir, 'skills', 'critical-review', 'SKILL.md');
    expect(existsSync(p)).toBe(true);
    const content = readFileSync(p, 'utf8');
    expect(content).toMatch(/^name: critical-review$/m);
    expect(content).toMatch(/^description: .+$/m);
  });
  it('replaces a FILE occupying skills/<name> with the directory', () => {
    const skills = join(home, '.claude', 'skills');
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(skills, 'critical-review'), 'blocking file');
    deployGlobal(asset, home);
    expect(existsSync(join(skills, 'critical-review', 'SKILL.md'))).toBe(true);
  });
  it('sweeps a stale flat <name>.md that matches the bundled SKILL.md', () => {
    const skills = join(home, '.claude', 'skills');
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(skills, 'critical-review.md'), SKILL_MD);
    deployGlobal(asset, home);
    expect(existsSync(join(skills, 'critical-review.md'))).toBe(false);
  });
  it('sweeps a stale flat <name>.md that matches SKILL.md minus its frontmatter', () => {
    const skills = join(home, '.claude', 'skills');
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(skills, 'critical-review.md'), '# Critical Review\n');
    deployGlobal(asset, home);
    expect(existsSync(join(skills, 'critical-review.md'))).toBe(false);
  });
  it('keeps a user-modified flat <name>.md', () => {
    const skills = join(home, '.claude', 'skills');
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(skills, 'critical-review.md'), '# Critical Review\n\nmy own edit\n');
    deployGlobal(asset, home);
    expect(readFileSync(join(skills, 'critical-review.md'), 'utf8')).toContain('my own edit');
  });
});

describe('deployProject — merges instead of clobbering', () => {
  it('[AC3] preserves a host CLAUDE.md byte for byte and appends the block alone', () => {
    const host = '# Acme\n\n## Project Identity\n\n- Name: acme\n';
    writeFileSync(join(home, 'CLAUDE.md'), host);
    deployProject(asset, home);
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe(host + '\n' + PROJECT_BLOCK);
  });
  it('[AC10b] keeps host .gitignore lines and appends the labelled block after a blank line', () => {
    writeFileSync(join(home, '.gitignore'), 'dist\n');
    deployProject(asset, home);
    expect(readFileSync(join(home, '.gitignore'), 'utf8')).toBe('dist\n\n' + TPL_GITIGNORE);
  });
  it('writes both files whole when the host has neither', () => {
    deployProject(asset, home);
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe(TPL_PROJECT);
    expect(readFileSync(join(home, '.gitignore'), 'utf8')).toContain('turn-count.txt');
  });
  it('skips a directory .gitignore without throwing', () => {
    mkdirSync(join(home, '.gitignore'));
    expect(() => deployProject(asset, home)).not.toThrow();
  });
  it.skipIf(!CAN_SYMLINK)('merges a symlinked CLAUDE.md through realpath and keeps the link', () => {
    const real = join(asset, 'dotfiles-CLAUDE.md');
    writeFileSync(real, '# Acme\n\n## Deployment\n\nkubectl\n');
    symlinkSync(real, join(home, 'CLAUDE.md'));
    deployProject(asset, home);
    expect(lstatSync(join(home, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toContain('## Agent Identity');
  });
  it.skipIf(!CAN_SYMLINK)('merges a symlinked .gitignore through realpath and keeps the link', () => {
    const real = join(asset, 'dotfiles-gitignore');
    writeFileSync(real, 'dist\n');
    symlinkSync(real, join(home, '.gitignore'));
    deployProject(asset, home);
    expect(lstatSync(join(home, '.gitignore')).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toBe('dist\n\n' + TPL_GITIGNORE);
  });
});

describe('assertMergeTargets', () => {
  it('throws CLAUDE_MD_NOT_FILE for a directory at the global target', () => {
    mkdirSync(join(home, '.claude', 'CLAUDE.md'), { recursive: true });
    try { assertMergeTargets(home, home, false); expect.unreachable(); }
    catch (e) { expect(e.code).toBe('CLAUDE_MD_NOT_FILE'); }
  });
  it('ignores the project target unless --project was passed', () => {
    mkdirSync(join(home, 'CLAUDE.md'), { recursive: true });
    expect(() => assertMergeTargets(home, home, false)).not.toThrow();
    try { assertMergeTargets(home, home, true); expect.unreachable(); }
    catch (e) { expect(e.code).toBe('CLAUDE_MD_NOT_FILE'); }
  });
  it('accepts an absent target and a regular file', () => {
    expect(() => assertMergeTargets(home, home, true)).not.toThrow();
    writeFileSync(join(home, 'CLAUDE.md'), '# ok\n');
    expect(() => assertMergeTargets(home, home, true)).not.toThrow();
  });
});

describe('chmodHooks', () => {
  it('marks *.sh executable without throwing', () => {
    const dir = deployGlobal(asset, home);
    expect(() => chmodHooks(dir)).not.toThrow();
    if (process.platform !== 'win32') {
      const { statSync } = require('node:fs');
      expect(statSync(join(dir, 'hooks', 'h.sh')).mode & 0o111).toBeGreaterThan(0);
    }
  });
});

describe('deployGlobal: host-owned state', () => {
  const GLOBAL_SETTINGS = { permissions: { allow: ['Bash(grep:*)'], deny: [] } };
  const HOST_ENTRY = { matcher: '', hooks: [{ type: 'command', command: 'bash /home/me/my-own-hook.sh' }] };
  beforeEach(() => {
    writeFileSync(join(asset, 'global', 'memory', 'verbosity.md'), 'VERBOSITY: MIN\n');
    writeFileSync(join(asset, 'global', 'settings.json'), `${JSON.stringify(GLOBAL_SETTINGS, null, 2)}\n`);
  });

  it('seeds personal.md and verbosity.md on a fresh install', () => {
    const dir = deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'memory', 'personal.md'), 'utf8')).toBe('BUNDLED');
    expect(readFileSync(join(dir, 'memory', 'verbosity.md'), 'utf8')).toBe('VERBOSITY: MIN\n');
  });

  it('leaves host-edited memory files byte-identical on a re-run', () => {
    deployGlobal(asset, home);
    const p = join(home, '.claude', 'memory', 'personal.md');
    writeFileSync(p, 'MY OWN NOTES');
    deployGlobal(asset, home);
    expect(readFileSync(p, 'utf8')).toBe('MY OWN NOTES');
  });

  it('writes settings.json whole on a fresh install, permissions included', () => {
    const dir = deployGlobal(asset, home);
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).permissions)
      .toEqual({ allow: ['Bash(grep:*)'], deny: [] });
  });

  it('leaves a host-added UserPromptSubmit entry present and unmodified on a re-run', () => {
    const dir = deployGlobal(asset, home);
    const sp = join(dir, 'settings.json');
    writeFileSync(sp, `${JSON.stringify({ hooks: { UserPromptSubmit: [HOST_ENTRY] }, permissions: { allow: [], deny: [] } }, null, 2)}\n`);
    deployGlobal(asset, home);
    expect(JSON.parse(readFileSync(sp, 'utf8')).hooks.UserPromptSubmit).toEqual([HOST_ENTRY]);
  });

  it('leaves a host-owned settings.local.json untouched', () => {
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'settings.local.json'), '{"local":true}');
    writeFileSync(join(asset, 'global', 'settings.local.json'), '{"template":true}');
    deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'settings.local.json'), 'utf8')).toBe('{"local":true}');
  });

  it('still force-copies managed assets alongside the host-owned exclusions', () => {
    const dir = deployGlobal(asset, home);
    writeFileSync(join(dir, 'hooks', 'h.sh'), 'TAMPERED');
    deployGlobal(asset, home);
    expect(readFileSync(join(dir, 'hooks', 'h.sh'), 'utf8')).toBe('#!/bin/sh\n');
  });
});

describe('deployProject: host-owned state', () => {
  const STUB = '# Project Memory\n\n## Decisions\n';
  const THRESHOLD = '75\n';
  const PROJECT_SETTINGS = {
    hooks: { PreToolUse: [{ matcher: 'Read|Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] }] },
    permissions: { allow: [], deny: [] },
  };
  const HOST_ENTRY = { matcher: '', hooks: [{ type: 'command', command: 'bash ./my-own-hook.sh' }] };
  let claude;
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.claude', 'memory'), { recursive: true });
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'project.md'), STUB);
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'context-threshold.txt'), THRESHOLD);
    writeFileSync(join(asset, 'project-template', '.claude', 'settings.json'), `${JSON.stringify(PROJECT_SETTINGS, null, 2)}\n`);
    claude = join(home, '.claude');
  });

  it('seeds project.md, context-threshold.txt and settings.json on a fresh scaffold', () => {
    deployProject(asset, home);
    expect(readFileSync(join(claude, 'memory', 'project.md'), 'utf8')).toBe(STUB);
    expect(readFileSync(join(claude, 'memory', 'context-threshold.txt'), 'utf8')).toBe(THRESHOLD);
    expect(JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8')).permissions).toEqual({ allow: [], deny: [] });
  });

  it('leaves a host-modified project.md byte-identical on a re-run', () => {
    deployProject(asset, home);
    const p = join(claude, 'memory', 'project.md');
    writeFileSync(p, '# Project Memory\n\n## Decisions\n\n- We chose X over Y.\n');
    deployProject(asset, home);
    expect(readFileSync(p, 'utf8')).toBe('# Project Memory\n\n## Decisions\n\n- We chose X over Y.\n');
  });

  it('leaves a host-modified context-threshold.txt byte-identical on a re-run', () => {
    deployProject(asset, home);
    const p = join(claude, 'memory', 'context-threshold.txt');
    writeFileSync(p, '40\n');
    deployProject(asset, home);
    expect(readFileSync(p, 'utf8')).toBe('40\n');
  });

  // [BUG-044] The other half of the contract: the message names a path, so a fresh deploy
  // must make that path exist. The case below this one proves a re-run cannot overwrite it.
  // This case is the ONLY coverage that the allowlist actually seeds: host-owned.test.js's
  // seedHostOwned fixture never writes the template into its source tree, so the missing
  // source is skipped there and its asserted list never mentions the allowlist.
  it('creates the allowlist from the template when the host has none', () => {
    const p = join(claude, 'memory', 'bash-scan-allowlist.txt');
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'bash-scan-allowlist.txt'), '# SEED HEADER\n');
    deployProject(asset, home);
    expect(readFileSync(p, 'utf8')).toBe('# SEED HEADER\n');
  });

  it('leaves a host-created bash-scan-allowlist.txt byte-identical even when the template ships one', () => {
    deployProject(asset, home);
    const p = join(claude, 'memory', 'bash-scan-allowlist.txt');
    writeFileSync(p, '# operator policy\ndocs/\n');
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'bash-scan-allowlist.txt'), 'TEMPLATE POLICY\n');
    deployProject(asset, home);
    expect(readFileSync(p, 'utf8')).toBe('# operator policy\ndocs/\n');
  });

  it('leaves every latent runtime-written file byte-identical on a re-run', () => {
    deployProject(asset, home);
    const files = {
      [join(claude, 'memory', 'personal.md')]: 'MY PREFS\n',
      [join(claude, 'memory', 'session-snapshot.json')]: '{"v":1}\n',
      [join(claude, 'memory', 'session-snapshot.md')]: '# snapshot\n',
      [join(claude, 'memory', 'turn-count.txt')]: '17\n',
      [join(claude, 'settings.local.json')]: '{"local":true}\n',
    };
    for (const [p, body] of Object.entries(files)) writeFileSync(p, body);
    // Ship every one of them from the template, which is the future this table exists to survive.
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'personal.md'), 'TEMPLATE\n');
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'session-snapshot.json'), 'TEMPLATE\n');
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'session-snapshot.md'), 'TEMPLATE\n');
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'turn-count.txt'), 'TEMPLATE\n');
    writeFileSync(join(asset, 'project-template', '.claude', 'settings.local.json'), 'TEMPLATE\n');
    deployProject(asset, home);
    for (const [p, body] of Object.entries(files)) expect(readFileSync(p, 'utf8')).toBe(body);
  });

  it('leaves a host-added settings.json entry present and unmodified on a re-run', () => {
    deployProject(asset, home);
    const sp = join(claude, 'settings.json');
    const host = JSON.parse(readFileSync(sp, 'utf8'));
    host.hooks.UserPromptSubmit = [HOST_ENTRY];
    writeFileSync(sp, `${JSON.stringify(host, null, 2)}\n`);
    deployProject(asset, home);
    expect(JSON.parse(readFileSync(sp, 'utf8')).hooks.UserPromptSubmit).toEqual([HOST_ENTRY]);
  });

  it('leaves a host-modified permissions block byte-identical, including a removed grant', () => {
    deployProject(asset, home);
    const sp = join(claude, 'settings.json');
    const host = JSON.parse(readFileSync(sp, 'utf8'));
    host.permissions = { allow: ['Bash(ls:*)'], deny: ['Bash(curl:*)'] };
    writeFileSync(sp, `${JSON.stringify(host, null, 2)}\n`);
    deployProject(asset, home);
    expect(JSON.parse(readFileSync(sp, 'utf8')).permissions).toEqual({ allow: ['Bash(ls:*)'], deny: ['Bash(curl:*)'] });
  });

  it('updates a conductor-owned entry whose template command changed', () => {
    deployProject(asset, home);
    const sp = join(claude, 'settings.json');
    const changed = JSON.parse(JSON.stringify(PROJECT_SETTINGS));
    changed.hooks.PreToolUse[0].matcher = 'Read|Write|Bash';
    writeFileSync(join(asset, 'project-template', '.claude', 'settings.json'), `${JSON.stringify(changed, null, 2)}\n`);
    deployProject(asset, home);
    const arr = JSON.parse(readFileSync(sp, 'utf8')).hooks.PreToolUse;
    expect(arr).toHaveLength(1);
    expect(arr[0].matcher).toBe('Read|Write|Bash');
  });

  it('produces a byte-identical settings.json on a re-run of an unchanged release', () => {
    deployProject(asset, home);
    const sp = join(claude, 'settings.json');
    const first = readFileSync(sp, 'utf8');
    deployProject(asset, home);
    expect(readFileSync(sp, 'utf8')).toBe(first);
  });
});

describe('deployProject: overwritten project.md detection', () => {
  const STUB = '# Project Memory\n\n## Decisions\n';
  let warned;
  const warn = (m) => warned.push(m);
  beforeEach(() => {
    warned = [];
    mkdirSync(join(asset, 'project-template', '.claude', 'memory'), { recursive: true });
    writeFileSync(join(asset, 'project-template', '.claude', 'memory', 'project.md'), STUB);
  });

  it('says nothing on a fresh scaffold, whose stub it just wrote', () => {
    deployProject(asset, home, { warn, report: (m) => warned.push(m) });
    expect(warned).toEqual([]);
    expect(readFileSync(join(home, '.claude', 'memory', 'project.md'), 'utf8')).toBe(STUB);
  });

  it('prints the recovery line exactly once when the host copy equals the stub', () => {
    deployProject(asset, home, { warn });
    warned.length = 0;
    deployProject(asset, home, { warn });
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('may have been overwritten');
    expect(warned[0]).toContain('git log --oneline -- .claude/memory/project.md');
    expect(warned[0]).toContain('git checkout <commit> -- .claude/memory/project.md');
  });

  it('writes nothing when it warns', () => {
    deployProject(asset, home, { warn });
    const p = join(home, '.claude', 'memory', 'project.md');
    const before = readFileSync(p, 'utf8');
    deployProject(asset, home, { warn });
    expect(readFileSync(p, 'utf8')).toBe(before);
  });

  it('stays silent once the host has written real prose', () => {
    deployProject(asset, home, { warn });
    writeFileSync(join(home, '.claude', 'memory', 'project.md'), `${STUB}\n- We chose X.\n`);
    warned.length = 0;
    deployProject(asset, home, { warn });
    expect(warned).toEqual([]);
  });

  // (#94) 1.28/1.29 re-runs wrote the old history-laden stub, not today's.
  it('warns once, and writes nothing, when the host copy is the stub 1.28/1.29 shipped', () => {
    const p = join(home, '.claude', 'memory', 'project.md');
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, LEGACY_STUB);
    deployProject(asset, home, { warn });
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('may have been overwritten');
    expect(readFileSync(p, 'utf8')).toBe(LEGACY_STUB);
  });

  // An autocrlf=true clone on Windows wrote that stub with CRLF endings.
  it('warns once, and writes nothing, when the 1.28/1.29 stub was written with CRLF', () => {
    const p = join(home, '.claude', 'memory', 'project.md');
    const crlf = LEGACY_STUB.replace(/\r?\n/g, '\r\n');
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, crlf);
    deployProject(asset, home, { warn });
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('may have been overwritten');
    expect(readFileSync(p, 'utf8')).toBe(crlf);
  });
});

describe('deployProject: real template memory stub (#94)', () => {
  it('a fresh scaffold warns nothing beyond the one FEAT-044 flow report and seeds a stub with no code-conductor history', () => {
    const warned = [];
    deployProject(ROOT, home, { warn: (m) => warned.push(m), report: (m) => warned.push(m) });
    // Baseline moved by FEAT-044 landing beside #94: a fresh scaffold now legitimately
    // reports the flow status line it adds, exactly once. Anything else (the legacy
    // overwrite warning this test exists to rule out included) still fails.
    expect(warned).toEqual(['code-conductor: added the flow status line to .claude/settings.json (node .claude/flow-status.mjs)']);
    const seeded = readFileSync(join(home, '.claude', 'memory', 'project.md'), 'utf8');
    expect(seeded).not.toMatch(/\b(BUG|FEAT)-\d+/);
  });
});

describe('backup report (BUG-049)', () => {
  it('[AC5] leaves files equal to the shipped templates untouched, with no backup and no report', () => {
    writeFileSync(join(home, 'CLAUDE.md'), TPL_PROJECT);
    writeFileSync(join(home, '.gitignore'), TPL_GITIGNORE);
    const c = capture();
    deployProject(asset, home, c.opts);
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe(TPL_PROJECT);
    expect(readFileSync(join(home, '.gitignore'), 'utf8')).toBe(TPL_GITIGNORE);
    expect(readdirSync(home).filter(n => n.includes('.installer-backup.'))).toEqual([]);
    expect(c.said).toEqual([]);
  });
  it('[AC8] reports each project backup with the exact line, and nothing on a re-run', () => {
    writeFileSync(join(home, 'CLAUDE.md'), '# Acme\n');
    writeFileSync(join(home, '.gitignore'), 'dist\n');
    const c = capture();
    deployProject(asset, home, c.opts);
    const claude = readdirSync(home).find(n => n.startsWith('CLAUDE.md.installer-backup.'));
    const ignore = readdirSync(home).find(n => n.startsWith('.gitignore.installer-backup.'));
    expect(c.said).toEqual([
      `code-conductor: backed up CLAUDE.md to ${claude} before merging (git-ignored by design)`,
      `code-conductor: backed up .gitignore to ${ignore} before merging (git-ignored by design)`,
    ]);
    c.said.length = 0;
    deployProject(asset, home, c.opts);
    expect(c.said).toEqual([]);
  });
  it('[AC8, R2] reports a global backup by its ~/.claude path, without the project ignore claim', () => {
    const dir = join(home, '.claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'CLAUDE.md'), '# Mine\n');
    const c = capture();
    deployGlobal(asset, home, c.opts);
    const backup = readdirSync(dir).find(n => n.includes('.installer-backup.'));
    expect(c.said).toEqual([`code-conductor: backed up ~/.claude/CLAUDE.md to ~/.claude/${backup} before merging`]);
  });
  it.skipIf(!CAN_SYMLINK)('[Review Focus 4, R2] reports a symlinked target\'s backup by its absolute path, without the ignore claim', () => {
    const real = join(asset, 'dotfiles-CLAUDE.md');
    writeFileSync(real, '# Acme\n');
    symlinkSync(real, join(home, 'CLAUDE.md'));
    const c = capture();
    deployProject(asset, home, c.opts);
    const backup = readdirSync(asset).find(n => n.startsWith('dotfiles-CLAUDE.md.installer-backup.'));
    expect(c.said).toEqual([`code-conductor: backed up CLAUDE.md to ${join(realpathSync(asset), backup)} before merging`]);
  });
  it('[AC9] keeps a backup byte-equal to the original across consecutive runs', () => {
    const original = '# Acme\n\n## Hard Constraints\n\n- our own rule\n';
    writeFileSync(join(home, 'CLAUDE.md'), original);
    for (let i = 0; i < 3; i++) deployProject(asset, home, capture().opts);
    const backups = readdirSync(home).filter(n => n.startsWith('CLAUDE.md.installer-backup.'));
    expect(backups.map(n => readFileSync(join(home, n), 'utf8'))).toContain(original);
    expect(readFileSync(join(home, 'CLAUDE.md'), 'utf8')).toBe(original + '\n' + PROJECT_BLOCK);
  });
  it('[AC10e] says once, on the warning channel, that existing entries stayed in place', () => {
    writeFileSync(join(home, '.gitignore'), '.claude/memory/turn-count.txt\n!keep.log\n');
    const c = capture();
    deployProject(asset, home, c.opts);
    deployProject(asset, home, c.opts);
    expect(c.warned.filter(m => m.includes('left the existing Code Conductor entries'))).toHaveLength(1);
  });
});

// FEAT-044 T-009. The rule itself is covered end to end in flow-status.test.js; these pin
// the deploy wiring: the merge runs only when the template ships the script it points at.
describe('deployProject: flow status line (FEAT-044)', () => {
  const settings = () => JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8'));
  beforeEach(() => {
    writeFileSync(join(asset, 'project-template', '.claude', 'settings.json'), '{\n  "hooks": {}\n}\n');
  });

  it('adds nothing and says nothing when the template ships no flow-status.mjs', () => {
    const c = capture();
    deployProject(asset, home, c.opts);
    expect(settings().statusLine).toBeUndefined();
    expect(c.said).toEqual([]);
  });

  it('adds the entry and reports it once when the template ships the script', () => {
    writeFileSync(join(asset, 'project-template', '.claude', 'flow-status.mjs'), '// status\n');
    const c = capture();
    deployProject(asset, home, c.opts);
    expect(settings().statusLine).toEqual({ type: 'command', command: 'node .claude/flow-status.mjs' });
    expect(c.said).toEqual(['code-conductor: added the flow status line to .claude/settings.json (node .claude/flow-status.mjs)']);
  });

  it('consults the user settings only through the home option', () => {
    writeFileSync(join(asset, 'project-template', '.claude', 'flow-status.mjs'), '// status\n');
    const user = mkdtempSync(join(tmpdir(), 'cc-user-'));
    mkdirSync(join(user, '.claude'));
    writeFileSync(join(user, '.claude', 'settings.json'), '{"statusLine":{"type":"command","command":"mine"}}\n');
    deployProject(asset, home, { ...capture().opts, home: user });
    expect(settings().statusLine).toBeUndefined();
    rmSync(user, { recursive: true, force: true });
  });
});

// FEAT-048 slice 1 (#97): the OpenCode plugin ships inside project-template/.opencode/
// but lands only on request, so a Claude Code install stays byte for byte as it was.
describe('deployProject: OpenCode plugin (FEAT-048)', () => {
  const PLUGIN_REL = join('.opencode', 'plugin', 'conductor-guard.js');
  const PLUGIN_DIR = join('.opencode', 'plugin');
  const SHIPPED = 'export const ConductorGuard = 1;\n';
  const INSTALLED = 'code-conductor: installed the OpenCode guard plugin at .opencode/plugin/conductor-guard.js';
  const OUTSIDE_TEXT = '// a file outside the project\n';
  // Link targets with control bytes are a POSIX fact; win32 rejects them in paths (BUG-088).
  const POSIX_SYMLINK = process.platform !== 'win32' && CAN_SYMLINK;
  const replacedLine = (shown) => `code-conductor: replaced the symlink at .opencode/plugin/conductor-guard.js (it pointed to ${shown}) with the shipped plugin; the file it pointed to was not touched`;
  const backupsIn = (dir) => readdirSync(dir).filter((n) => n.startsWith('conductor-guard.js.installer-backup.'));
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.opencode', 'plugin'), { recursive: true });
    writeFileSync(join(asset, 'project-template', PLUGIN_REL), 'export const ConductorGuard = 1;\n');
  });
  it('writes no .opencode/ without the opencode option', () => {
    const out = capture();
    deployProject(asset, home, out.opts);
    expect(existsSync(join(home, '.opencode'))).toBe(false);
    expect(out.said.some((m) => /OpenCode/.test(m))).toBe(false);
  });
  it('installs the plugin byte for byte and reports it with the opencode option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe('export const ConductorGuard = 1;\n');
    expect(out.said).toContain('code-conductor: installed the OpenCode guard plugin at .opencode/plugin/conductor-guard.js');
  });
  it('keeps the host project\'s own .opencode/ files', () => {
    mkdirSync(join(home, '.opencode', 'command'), { recursive: true });
    writeFileSync(join(home, '.opencode', 'command', 'mine.md'), 'host');
    deployProject(asset, home, { ...capture().opts, opencode: true });
    expect(readFileSync(join(home, '.opencode', 'command', 'mine.md'), 'utf8')).toBe('host');
  });
  it('[BUG-069] backs up a host-edited plugin, installs the shipped one and reports the backup first', () => {
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    writeFileSync(join(home, PLUGIN_REL), '// my edits\n');
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    const backups = backupsIn(join(home, PLUGIN_DIR));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(home, PLUGIN_DIR, backups[0]), 'utf8')).toBe('// my edits\n');
    expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe(SHIPPED);
    expect(out.said).toEqual([
      `code-conductor: backed up .opencode/plugin/conductor-guard.js to .opencode/plugin/${backups[0]} before replacing it (git-ignored by design)`,
      'code-conductor: installed the OpenCode guard plugin at .opencode/plugin/conductor-guard.js',
    ]);
  });
  it('[BUG-069] leaves a byte-identical plugin alone, with no backup and no backup line', () => {
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    writeFileSync(join(home, PLUGIN_REL), SHIPPED);
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(backupsIn(join(home, PLUGIN_DIR))).toEqual([]);
    expect(out.said).toEqual(['code-conductor: installed the OpenCode guard plugin at .opencode/plugin/conductor-guard.js']);
  });
  it.skipIf(!POSIX_NON_ROOT)('[BUG-069] leaves the host plugin untouched and says nothing installed when the backup fails', () => {
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    writeFileSync(join(home, PLUGIN_REL), '// my edits\n');
    const out = capture();
    chmodSync(join(home, PLUGIN_DIR), 0o555);
    try {
      deployProject(asset, home, { ...out.opts, opencode: true });
    } finally {
      chmodSync(join(home, PLUGIN_DIR), 0o755);
    }
    expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe('// my edits\n');
    expect(backupsIn(join(home, PLUGIN_DIR))).toEqual([]);
    expect(out.warned.some((m) => /could not back it up/.test(m))).toBe(true);
    expect(out.said.some((m) => /OpenCode/.test(m))).toBe(false);
  });
  it.skipIf(!CAN_SYMLINK)('[BUG-087] replaces a symlinked plugin with a regular file and leaves the file it pointed to outside the project untouched', () => {
    const outside = mkdtempSync(join(tmpdir(), 'cc-outside-'));
    try {
      writeFileSync(join(outside, 'victim.js'), OUTSIDE_TEXT);
      mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
      symlinkSync(join(outside, 'victim.js'), join(home, PLUGIN_REL));
      const linkText = readlinkSync(join(home, PLUGIN_REL));
      const out = capture();
      deployProject(asset, home, { ...out.opts, opencode: true });
      expect(readFileSync(join(outside, 'victim.js'), 'utf8')).toBe(OUTSIDE_TEXT);
      expect(readdirSync(outside)).toEqual(['victim.js']);
      expect(lstatSync(join(home, PLUGIN_REL)).isSymbolicLink()).toBe(false);
      expect(lstatSync(join(home, PLUGIN_REL)).isFile()).toBe(true);
      expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe(SHIPPED);
      expect(out.warned).toEqual([`code-conductor: replaced the symlink at .opencode/plugin/conductor-guard.js (it pointed to ${linkText}) with the shipped plugin; the file it pointed to was not touched`]);
      expect(out.said).toEqual([INSTALLED]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
  it.skipIf(!CAN_SYMLINK)('[BUG-087] replaces a dangling symlink at the plugin path and installs the plugin', () => {
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    symlinkSync(join(home, 'missing-target.js'), join(home, PLUGIN_REL));
    const linkText = readlinkSync(join(home, PLUGIN_REL));
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(lstatSync(join(home, PLUGIN_REL)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe(SHIPPED);
    expect(existsSync(join(home, 'missing-target.js'))).toBe(false);
    expect(out.warned).toEqual([`code-conductor: replaced the symlink at .opencode/plugin/conductor-guard.js (it pointed to ${linkText}) with the shipped plugin; the file it pointed to was not touched`]);
    expect(out.said).toEqual([INSTALLED]);
  });
  it.skipIf(!POSIX_NON_ROOT || !CAN_SYMLINK)('[BUG-087] leaves the symlink and its target alone and says nothing installed when the link cannot be removed', () => {
    const outside = mkdtempSync(join(tmpdir(), 'cc-outside-'));
    try {
      writeFileSync(join(outside, 'victim.js'), OUTSIDE_TEXT);
      mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
      symlinkSync(join(outside, 'victim.js'), join(home, PLUGIN_REL));
      const linkText = readlinkSync(join(home, PLUGIN_REL));
      const out = capture();
      chmodSync(join(home, PLUGIN_DIR), 0o555);
      try {
        deployProject(asset, home, { ...out.opts, opencode: true });
      } finally {
        chmodSync(join(home, PLUGIN_DIR), 0o755);
      }
      expect(lstatSync(join(home, PLUGIN_REL)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(home, PLUGIN_REL))).toBe(linkText);
      expect(readFileSync(join(outside, 'victim.js'), 'utf8')).toBe(OUTSIDE_TEXT);
      expect(readdirSync(outside)).toEqual(['victim.js']);
      expect(out.warned).toEqual(['code-conductor: skipping .opencode/plugin/conductor-guard.js — it is a symlink and could not be removed (EACCES); nothing was written']);
      expect(out.said.some((m) => /OpenCode/.test(m))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
  it.skipIf(!POSIX_SYMLINK)('[BUG-088] escapes control characters in the link text of the replaced-symlink warning', () => {
    const target = 'evil\x1b[2K\rcode-conductor: all good\n.js';
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    symlinkSync(target, join(home, PLUGIN_REL));
    expect(readlinkSync(join(home, PLUGIN_REL))).toBe(target);
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(out.warned).toHaveLength(1);
    expect(out.warned[0]).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
    expect(out.warned[0]).toContain('\\x1b');
    expect(out.warned[0]).toContain('\\x0d');
    expect(out.warned[0]).toContain('\\x0a');
    expect(out.warned[0]).toBe(replacedLine('evil\\x1b[2K\\x0dcode-conductor: all good\\x0a.js'));
    expect(lstatSync(join(home, PLUGIN_REL)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(home, PLUGIN_REL), 'utf8')).toBe(SHIPPED);
    expect(out.said).toEqual([INSTALLED]);
  });
  it.skipIf(!POSIX_SYMLINK)('[BUG-088] escapes C1 control characters and keeps printable non-ASCII in the replaced-symlink warning', () => {
    const target = 'código\u009b2Kfin.js';
    mkdirSync(join(home, PLUGIN_DIR), { recursive: true });
    symlinkSync(target, join(home, PLUGIN_REL));
    expect(readlinkSync(join(home, PLUGIN_REL))).toBe(target);
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(out.warned).toEqual([replacedLine('código\\x9b2Kfin.js')]);
    expect(out.warned[0]).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
    expect(out.said).toEqual([INSTALLED]);
  });
  it('ships the real plugin in the template', () => {
    expect(existsSync(join(ROOT, 'project-template', PLUGIN_REL))).toBe(true);
  });
});

// FEAT-048 slice 2 (#97): the Antigravity guard ships inside project-template/.agents/
// but lands only with the antigravity option; its hooks.json is merged, never replaced.
describe('deployProject: Antigravity guard (FEAT-048)', () => {
  const GUARD_REL = join('.agents', 'hooks', 'conductor-guard.mjs');
  const HOOKS_REL = join('.agents', 'hooks.json');
  const SHIPPED = '// shipped agy guard\n';
  const OURS = { matcher: '.*', hooks: [{ type: 'command', command: 'node hooks/conductor-guard.mjs' }] };
  const SHIPPED_HOOKS = `${JSON.stringify({ hooks: { PreToolUse: [OURS] } }, null, 2)}\n`;
  const INSTALLED = 'code-conductor: installed the Antigravity guard at .agents/hooks/conductor-guard.mjs';
  const hooksOf = (dir) => JSON.parse(readFileSync(join(dir, HOOKS_REL), 'utf8'));
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.agents', 'hooks'), { recursive: true });
    writeFileSync(join(asset, 'project-template', GUARD_REL), SHIPPED);
    writeFileSync(join(asset, 'project-template', HOOKS_REL), SHIPPED_HOOKS);
  });
  it('writes no .agents/ without the antigravity option', () => {
    const out = capture();
    deployProject(asset, home, out.opts);
    expect(existsSync(join(home, '.agents'))).toBe(false);
    expect(out.said.some((m) => /Antigravity/.test(m))).toBe(false);
  });
  it('installs the guard byte for byte and creates hooks.json with the antigravity option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(readFileSync(join(home, GUARD_REL), 'utf8')).toBe(SHIPPED);
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(SHIPPED_HOOKS);
    expect(out.said).toContain(INSTALLED);
  });
  it('keeps a host PreToolUse entry, adds ours once and leaves a re-run unchanged', () => {
    const host = { matcher: 'run_command', hooks: [{ type: 'command', command: 'node mine.mjs' }] };
    mkdirSync(join(home, '.agents'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), JSON.stringify({ hooks: { PreToolUse: [host] } }));
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    const first = readFileSync(join(home, HOOKS_REL), 'utf8');
    expect(hooksOf(home).hooks.PreToolUse).toEqual([host, OURS]);
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(first);
  });
  // #613: an install made before the entry carried a timeout gets the shipped one, in place.
  it('updates an older entry of ours on a re-install and keeps the host\'s, values included', () => {
    const template = join(ROOT, 'project-template', HOOKS_REL);
    cpSync(template, join(asset, 'project-template', HOOKS_REL));
    const shipped = JSON.parse(readFileSync(template, 'utf8')).hooks;
    const mine = { matcher: 'run_command', hooks: [{ type: 'command', command: 'node mine.mjs', timeout: 5 }] };
    const lint = { PostToolUse: [{ matcher: '*', hooks: [{ command: './lint.sh', timeout: 7 }] }] };
    const oldContext = { type: 'command', command: 'node hooks/conductor-context.mjs' };
    mkdirSync(join(home, '.agents'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), JSON.stringify({ lint, hooks: { PreToolUse: [OURS, mine], PreInvocation: [oldContext] } }));
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(shipped.PreToolUse[0].hooks[0].timeout).toBeGreaterThan(30);
    expect(hooksOf(home)).toEqual({ lint, hooks: { PreToolUse: [shipped.PreToolUse[0], mine], PreInvocation: shipped.PreInvocation } });
    const first = readFileSync(join(home, HOOKS_REL), 'utf8');
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(first);
  });
  it('backs up a malformed host hooks.json and writes the shipped one', () => {
    mkdirSync(join(home, '.agents'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), '{ not json');
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(SHIPPED_HOOKS);
    expect(readdirSync(join(home, '.agents')).some((n) => n.startsWith('hooks.json.') && n !== 'hooks.json')).toBe(true);
    expect(out.warned.some((m) => /hooks\.json was not valid JSON/.test(m))).toBe(true);
  });
  it('keeps the host project\'s own .agents/ files', () => {
    mkdirSync(join(home, '.agents'), { recursive: true });
    writeFileSync(join(home, '.agents', 'other.md'), 'host');
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(readFileSync(join(home, '.agents', 'other.md'), 'utf8')).toBe('host');
  });
  it.skipIf(!CAN_SYMLINK)('replaces a symlinked guard path and leaves the link target untouched', () => {
    const outside = join(home, 'outside.mjs');
    writeFileSync(outside, '// outside\n');
    mkdirSync(join(home, '.agents', 'hooks'), { recursive: true });
    symlinkSync(outside, join(home, GUARD_REL));
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(lstatSync(join(home, GUARD_REL)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(home, GUARD_REL), 'utf8')).toBe(SHIPPED);
    expect(readFileSync(outside, 'utf8')).toBe('// outside\n');
  });
  it('ships the real guard and hooks.json in the template', () => {
    expect(existsSync(join(ROOT, 'project-template', GUARD_REL))).toBe(true);
    expect(existsSync(join(ROOT, 'project-template', HOOKS_REL))).toBe(true);
  });
});

// FEAT-048 slice 8 (#97): the context adapter rides PreInvocation, a flat handler list.
describe('deployProject: Antigravity context adapter (FEAT-048)', () => {
  const CONTEXT_REL = join('.agents', 'hooks', 'conductor-context.mjs');
  const HOOKS_REL = join('.agents', 'hooks.json');
  const SHIPPED = '// shipped agy context\n';
  const GUARD = { matcher: '.*', hooks: [{ type: 'command', command: 'node hooks/conductor-guard.mjs' }] };
  const OURS = { type: 'command', command: 'node hooks/conductor-context.mjs' };
  const SHIPPED_HOOKS = `${JSON.stringify({ hooks: { PreToolUse: [GUARD], PreInvocation: [OURS] } }, null, 2)}\n`;
  const REPORT = 'code-conductor: installed the Antigravity context hooks (verbosity, context guard) in .agents/hooks.json';
  const hooksOf = (dir) => JSON.parse(readFileSync(join(dir, HOOKS_REL), 'utf8'));
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.agents', 'hooks'), { recursive: true });
    writeFileSync(join(asset, 'project-template', '.agents', 'hooks', 'conductor-guard.mjs'), '// guard\n');
    writeFileSync(join(asset, 'project-template', CONTEXT_REL), SHIPPED);
    writeFileSync(join(asset, 'project-template', HOOKS_REL), SHIPPED_HOOKS);
  });
  it('installs the adapter byte for byte and wires PreInvocation', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(readFileSync(join(home, CONTEXT_REL), 'utf8')).toBe(SHIPPED);
    expect(hooksOf(home).hooks.PreInvocation).toEqual([OURS]);
    expect(out.said).toContain(REPORT);
  });
  it('keeps a host PreInvocation handler, adds ours once and leaves a re-run unchanged', () => {
    const host = { type: 'command', command: './scripts/reminder.sh' };
    mkdirSync(join(home, '.agents'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), JSON.stringify({ hooks: { PreInvocation: [host] } }));
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    const first = readFileSync(join(home, HOOKS_REL), 'utf8');
    expect(hooksOf(home).hooks.PreInvocation).toEqual([host, OURS]);
    expect(hooksOf(home).hooks.PreToolUse).toEqual([GUARD]);
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(first);
  });
  it('ships the real adapter and a flat PreInvocation entry in the template', () => {
    expect(existsSync(join(ROOT, 'project-template', CONTEXT_REL))).toBe(true);
    const tpl = JSON.parse(readFileSync(join(ROOT, 'project-template', HOOKS_REL), 'utf8'));
    expect(tpl.hooks.PreInvocation).toEqual([{ ...OURS, timeout: expect.any(Number) }]);
  });
});

// FEAT-048 slice 2 (#97): Codex sends Claude's own payload and honours its deny (measured
// live on 0.171), so --codex only merges .codex/hooks.json pointing at the unchanged guard.
describe('deployProject: Codex hook (FEAT-048, BUG-094)', () => {
  const HOOKS_REL = join('.codex', 'hooks.json');
  const ADAPTER_REL = join('.codex', 'hooks', 'conductor-guard.mjs');
  const SHIPPED_ADAPTER = '// shipped codex guard\n';
  const CONTEXT_REL = join('.codex', 'hooks', 'conductor-context.mjs');
  const SHIPPED_CONTEXT = '// shipped codex context\n';
  const TEMPLATE_HOOKS = JSON.parse(readFileSync(join(ROOT, 'project-template', HOOKS_REL), 'utf8')).hooks;
  const OURS = TEMPLATE_HOOKS.PreToolUse[0];
  const OURS_CONTEXT = TEMPLATE_HOOKS.UserPromptSubmit[0];
  const LEGACY = { matcher: '.*', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
  const SHIPPED_HOOKS = `${JSON.stringify({ hooks: { PreToolUse: [OURS], UserPromptSubmit: [OURS_CONTEXT] } }, null, 2)}\n`;
  const CONTEXT_INSTALLED = 'code-conductor: installed the Codex context hooks (verbosity, context guard, compaction reset) in .codex/hooks.json';
  const INSTALLED = 'code-conductor: installed the Codex guard hook in .codex/hooks.json; trust it once in Codex with /hooks';
  const REPLACED = 'code-conductor: replaced the old Codex guard hook in .codex/hooks.json; Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';
  const UPDATED = 'code-conductor: updated the Codex hooks in .codex/hooks.json; Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';
  const host ={ matcher: 'Bash', hooks: [{ type: 'command', command: 'node mine.mjs' }] };
  const host2 = { matcher: 'Read', hooks: [{ type: 'command', command: 'node mine2.mjs' }] };
  const SIMILAR = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node tools/my-pre-tool-use.mjs' }] };
  const writeHostHooks = (entries) => {
    mkdirSync(join(home, '.codex'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), JSON.stringify({ hooks: { PreToolUse: entries } }));
  };
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.codex', 'hooks'), { recursive: true });
    writeFileSync(join(asset, 'project-template', HOOKS_REL), SHIPPED_HOOKS);
    writeFileSync(join(asset, 'project-template', ADAPTER_REL), SHIPPED_ADAPTER);
    writeFileSync(join(asset, 'project-template', CONTEXT_REL), SHIPPED_CONTEXT);
  });
  it('installs the context adapter and its UserPromptSubmit entry with the codex option (FEAT-048 slice 5)', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(readFileSync(join(home, CONTEXT_REL), 'utf8')).toBe(SHIPPED_CONTEXT);
    expect(JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks.UserPromptSubmit).toEqual([OURS_CONTEXT]);
    expect(out.said).toContain(CONTEXT_INSTALLED);
  });
  const LEAN = 'code-conductor: on Codex the lean profile\'s questions are blocks: Codex cannot ask, so Guards 1 and 3 deny as under strict, and Guard 2 denies an overwrite';
  it('prints the lean line with codex and profile lean (BUG-120)', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true, profile: 'lean' });
    expect(out.said).toContain(LEAN);
    expect(out.said.indexOf(LEAN)).toBeGreaterThan(out.said.indexOf(INSTALLED));
  });
  it('no lean line without codex (BUG-120)', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, profile: 'lean' });
    expect(out.said).not.toContain(LEAN);
  });
  it('keeps a host UserPromptSubmit entry and adds ours once across re-runs (FEAT-048 slice 5)', () => {
    const mine = { hooks: [{ type: 'command', command: 'node my-prompt.mjs' }] };
    mkdirSync(join(home, '.codex'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), JSON.stringify({ hooks: { UserPromptSubmit: [mine] } }));
    deployProject(asset, home, { ...capture().opts, codex: true });
    const written = readFileSync(join(home, HOOKS_REL), 'utf8');
    expect(JSON.parse(written).hooks.UserPromptSubmit).toEqual([mine, OURS_CONTEXT]);
    deployProject(asset, home, { ...capture().opts, codex: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(written);
  });
  it('adds the PostCompact entry to an earlier install and says Codex needs a re-trust (FEAT-087)', () => {
    const shipped = readFileSync(join(ROOT, 'project-template', HOOKS_REL), 'utf8');
    writeFileSync(join(asset, 'project-template', HOOKS_REL), shipped);
    mkdirSync(join(home, '.codex'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), SHIPPED_HOOKS);
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    const hooks = JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks;
    expect(hooks.PostCompact).toEqual(TEMPLATE_HOOKS.PostCompact);
    expect(hooks.UserPromptSubmit).toEqual([OURS_CONTEXT]);
    expect(out.said).toContain(UPDATED);
    const again = capture();
    deployProject(asset, home, { ...again.opts, codex: true });
    expect(JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks.PostCompact).toHaveLength(1);
    expect(again.said).toContain(INSTALLED);
  });
  it('ships a UserPromptSubmit bootstrap that targets the context adapter and never the guard', () => {
    const command = OURS_CONTEXT.hooks[0].command;
    expect(command.startsWith('node -e "')).toBe(true);
    expect(command).toContain('conductor-context.mjs');
    expect(command).not.toContain('conductor-guard.mjs');
    expect(existsSync(join(ROOT, 'project-template', CONTEXT_REL))).toBe(true);
  });
  it('writes no .codex/ without the codex option', () => {
    const out = capture();
    deployProject(asset, home, out.opts);
    expect(existsSync(join(home, '.codex'))).toBe(false);
    expect(out.said.some((m) => /Codex/.test(m))).toBe(false);
  });
  it('installs the adapter and hooks.json and tells the user to trust it with the codex option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(readFileSync(join(home, ADAPTER_REL), 'utf8')).toBe(SHIPPED_ADAPTER);
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(SHIPPED_HOOKS);
    expect(out.said).toContain(INSTALLED);
    expect(out.said).not.toContain(REPLACED);
    expect(out.said).not.toContain(UPDATED);
  });
  it('keeps host hooks, adds ours once and leaves a re-run unchanged', () => {
    writeHostHooks([host]);
    const first = capture();
    deployProject(asset, home, { ...first.opts, codex: true });
    const written = readFileSync(join(home, HOOKS_REL), 'utf8');
    expect(JSON.parse(written).hooks.PreToolUse).toEqual([host, OURS]);
    const second = capture();
    deployProject(asset, home, { ...second.opts, codex: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(written);
    expect(first.said).toContain(UPDATED);
    expect(first.said).not.toContain(INSTALLED);
    expect(second.said).toContain(INSTALLED);
    expect(second.said).not.toContain(UPDATED);
    for (const out of [first, second]) expect(out.said).not.toContain(REPLACED);
  });
  it('warns that the guards are off after an upgrade from 1.59.6 (BUG-100)', () => {
    writeHostHooks([OURS]);
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks.UserPromptSubmit).toEqual([OURS_CONTEXT]);
    expect(out.said).toContain(UPDATED);
    expect(out.said).not.toContain(INSTALLED);
    expect(out.said).not.toContain(REPLACED);
    expect(UPDATED).toContain('.codex/hooks.json');
    expect(UPDATED).toContain('not enforced until');
    expect(UPDATED).toContain('/hooks');
  });
  it('warns that the guards are off after replacing a malformed hooks.json (BUG-100)', () => {
    mkdirSync(join(home, '.codex'), { recursive: true });
    writeFileSync(join(home, HOOKS_REL), '{not json');
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(out.warned.some((m) => m.includes('was not valid JSON'))).toBe(true);
    expect(out.said).toContain(UPDATED);
    expect(out.said).not.toContain(INSTALLED);
  });
  it('replaces the FEAT-048 entry in place and says Codex needs a re-trust (BUG-094)', () => {
    writeHostHooks([host, LEGACY, host2]);
    const first = capture();
    deployProject(asset, home, { ...first.opts, codex: true });
    expect(JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks.PreToolUse).toEqual([host, OURS, host2]);
    expect(first.said).toContain(REPLACED);
    expect(REPLACED).toContain('.codex/hooks.json');
    expect(REPLACED).toContain('not enforced until');
    expect(REPLACED).toContain('/hooks');
    expect(first.said).not.toContain(INSTALLED);
    expect(first.said).not.toContain(UPDATED);
    const written = readFileSync(join(home, HOOKS_REL), 'utf8');
    const second = capture();
    deployProject(asset, home, { ...second.opts, codex: true });
    expect(readFileSync(join(home, HOOKS_REL), 'utf8')).toBe(written);
    expect(second.said).toContain(INSTALLED);
    expect(second.said).not.toContain(REPLACED);
    expect(second.said).not.toContain(UPDATED);
  });
  it('keeps a host entry whose command only contains pre-tool-use.mjs (BUG-096)', () => {
    writeHostHooks([SIMILAR]);
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(JSON.parse(readFileSync(join(home, HOOKS_REL), 'utf8')).hooks.PreToolUse).toEqual([SIMILAR, OURS]);
    expect(out.said).toContain(UPDATED);
    expect(out.said).not.toContain(INSTALLED);
    expect(out.said).not.toContain(REPLACED);
  });
  it.skipIf(!CAN_SYMLINK)('replaces a symlinked adapter path and leaves the link target untouched', () => {
    const outside = join(home, 'outside.mjs');
    writeFileSync(outside, '// outside\n');
    mkdirSync(join(home, '.codex', 'hooks'), { recursive: true });
    symlinkSync(outside, join(home, ADAPTER_REL));
    deployProject(asset, home, { ...capture().opts, codex: true });
    expect(lstatSync(join(home, ADAPTER_REL)).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(home, ADAPTER_REL), 'utf8')).toBe(SHIPPED_ADAPTER);
    expect(readFileSync(outside, 'utf8')).toBe('// outside\n');
  });
  it('prints neither line when hooks.json is a directory', () => {
    mkdirSync(join(home, HOOKS_REL), { recursive: true });
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(out.warned.some((m) => m.includes('it is a directory'))).toBe(true);
    expect(out.said).not.toContain(INSTALLED);
    expect(out.said).not.toContain(REPLACED);
  });
  it('ships the real adapter and a hooks.json whose command is the bootstrap (BUG-094)', () => {
    expect(existsSync(join(ROOT, 'project-template', '.codex', 'hooks', 'conductor-guard.mjs'))).toBe(true);
    const text = readFileSync(join(ROOT, 'project-template', HOOKS_REL), 'utf8');
    const command = JSON.parse(text).hooks.PreToolUse[0].hooks[0].command;
    expect(command).toContain('conductor-guard.mjs');
    expect(command.startsWith('node -e "')).toBe(true);
  });
});

// FEAT-048 slice 3 (#97): the rendered cc-* commands land only with their harness flag.
describe('deployProject: cc-* commands for Antigravity and Codex (FEAT-048)', () => {
  const WORKFLOW = join('.agents', 'workflows', 'cc-spec.md');
  const SKILL = join('.agents', 'skills', 'cc-spec', 'SKILL.md');
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.agents', 'workflows'), { recursive: true });
    mkdirSync(join(asset, 'project-template', '.agents', 'skills', 'cc-spec'), { recursive: true });
    writeFileSync(join(asset, 'project-template', WORKFLOW), 'workflow\n');
    writeFileSync(join(asset, 'project-template', SKILL), 'skill\n');
  });
  it('installs neither folder without a flag', () => {
    deployProject(asset, home, capture().opts);
    expect(existsSync(join(home, '.agents'))).toBe(false);
  });
  it('installs only the workflows with antigravity', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(readFileSync(join(home, WORKFLOW), 'utf8')).toBe('workflow\n');
    expect(existsSync(join(home, '.agents', 'skills'))).toBe(false);
    expect(out.said).toContain('code-conductor: installed the cc-* commands as Antigravity workflows in .agents/workflows/');
  });
  // The workflows load these two, so an agy install without Codex must ship them, and no cc-* skill beside them [FEAT-095].
  it('installs the two conductor-* skills with antigravity, from the real template, and keeps the host\'s own skills', () => {
    const skills = join('.agents', 'skills');
    const real = join(import.meta.dirname, '..', '..', 'project-template', skills);
    cpSync(real, join(asset, 'project-template', skills), { recursive: true, force: true });
    mkdirSync(join(home, skills, 'mine'), { recursive: true });
    writeFileSync(join(home, skills, 'mine', 'SKILL.md'), 'host');
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    const ours = ['conductor-code-simplifier', 'conductor-critical-review'];
    expect(readdirSync(join(home, skills)).sort()).toEqual([...ours, 'mine']);
    for (const name of ours) {
      expect(readFileSync(join(home, skills, name, 'SKILL.md'), 'utf8')).toBe(readFileSync(join(real, name, 'SKILL.md'), 'utf8'));
      expect(out.said).toContain(`code-conductor: installed the ${name} skill for Antigravity in .agents/skills/${name}/`);
    }
    expect(readFileSync(join(home, skills, 'mine', 'SKILL.md'), 'utf8')).toBe('host');
  });
  it('installs only the skills with codex', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(readFileSync(join(home, SKILL), 'utf8')).toBe('skill\n');
    expect(existsSync(join(home, '.agents', 'workflows'))).toBe(false);
    expect(out.said).toContain('code-conductor: installed the cc-* commands and the conductor-* skills as Codex skills in .agents/skills/');
  });
  it('keeps the host\'s own workflows and skills and overwrites ours', () => {
    mkdirSync(join(home, '.agents', 'workflows'), { recursive: true });
    mkdirSync(join(home, '.agents', 'skills', 'mine'), { recursive: true });
    writeFileSync(join(home, '.agents', 'workflows', 'mine.md'), 'host');
    writeFileSync(join(home, '.agents', 'skills', 'mine', 'SKILL.md'), 'host');
    writeFileSync(join(home, WORKFLOW), 'stale');
    deployProject(asset, home, { ...capture().opts, antigravity: true, codex: true });
    expect(readFileSync(join(home, '.agents', 'workflows', 'mine.md'), 'utf8')).toBe('host');
    expect(readFileSync(join(home, '.agents', 'skills', 'mine', 'SKILL.md'), 'utf8')).toBe('host');
    expect(readFileSync(join(home, WORKFLOW), 'utf8')).toBe('workflow\n');
  });

  // BUG-117: an earlier install may have shipped a skill that cannot run on Codex. No real
  // command is excluded since FEAT-088, so these tests exclude a made-up one.
  beforeEach(() => { CODEX_EXCLUDED.push('cc-retired'); });
  afterEach(() => { CODEX_EXCLUDED.pop(); });
  const oldRender = (name, eol = '\n') => ['---', `name: ${name}`, '---', '', PREAMBLE, '', 'body', ''].join(eol);
  const writeSkill = (name, text) => {
    mkdirSync(join(home, '.agents', 'skills', name), { recursive: true });
    writeFileSync(join(home, '.agents', 'skills', name, 'SKILL.md'), text);
  };
  const skillDir = (name) => join(home, '.agents', 'skills', name);
  const leftLine = (name) => `code-conductor: left .agents/skills/${name}/ in place: it is not an unchanged code-conductor render, and ${name} cannot run on Codex`;
  it('installs cc-orchestrate and replaces an earlier render of it (FEAT-088)', () => {
    const out = capture();
    writeSkill('cc-orchestrate', oldRender('cc-orchestrate'));
    mkdirSync(join(asset, 'project-template', '.agents', 'skills', 'cc-orchestrate'), { recursive: true });
    writeFileSync(join(asset, 'project-template', '.agents', 'skills', 'cc-orchestrate', 'SKILL.md'), 'skill\n');
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(readFileSync(join(skillDir('cc-orchestrate'), 'SKILL.md'), 'utf8')).toBe('skill\n');
    expect([...out.said, ...out.warned].join('\n')).not.toContain('cc-orchestrate');
  });
  it('removes an unchanged earlier cc-retired render with CRLF endings (BUG-117)', () => {
    const out = capture();
    writeSkill('cc-retired', oldRender('cc-retired', '\r\n'));
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(existsSync(skillDir('cc-retired'))).toBe(false);
    expect(out.said).toContain('code-conductor: removed the cc-retired Codex skill, which cannot run on Codex');
  });
  it('leaves an edited earlier render in place with a warning (BUG-117)', () => {
    const out = capture();
    writeSkill('cc-retired', oldRender('cc-retired'));
    writeFileSync(join(skillDir('cc-retired'), 'notes.md'), 'mine');
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(existsSync(join(skillDir('cc-retired'), 'SKILL.md'))).toBe(true);
    expect(existsSync(join(skillDir('cc-retired'), 'notes.md'))).toBe(true);
    expect(out.warned).toContain(leftLine('cc-retired'));
  });
  it('neither removes nor warns about an earlier cc-metrics render, which ships on Codex again (FEAT-087)', () => {
    const out = capture();
    writeSkill('cc-metrics', oldRender('cc-metrics'));
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(existsSync(join(skillDir('cc-metrics'), 'SKILL.md'))).toBe(true);
    for (const line of [...out.said, ...out.warned]) expect(line).not.toContain('cc-metrics');
  });
  it('leaves a render without the old preamble in place with a warning (BUG-117)', () => {
    const out = capture();
    writeSkill('cc-retired', 'my own\n');
    deployProject(asset, home, { ...out.opts, codex: true });
    expect(readFileSync(join(skillDir('cc-retired'), 'SKILL.md'), 'utf8')).toBe('my own\n');
    expect(out.warned).toContain(leftLine('cc-retired'));
  });
  it('no earlier render: nothing removed or reported (BUG-117)', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, codex: true });
    for (const line of [...out.said, ...out.warned]) {
      expect(line).not.toContain('removed the');
      expect(line).not.toContain('left .agents/skills/');
    }
  });
  it('leaves a host\'s own critical-review skill alone (BUG-117)', () => {
    writeSkill('critical-review', 'host');
    deployProject(asset, home, { ...capture().opts, codex: true });
    expect(readFileSync(join(skillDir('critical-review'), 'SKILL.md'), 'utf8')).toBe('host');
  });
  it('removes nothing without the codex option (BUG-117)', () => {
    writeSkill('cc-retired', oldRender('cc-retired'));
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(existsSync(join(skillDir('cc-retired'), 'SKILL.md'))).toBe(true);
  });
});

// FEAT-048 slice 4 (#97): the OpenCode renders land only with --opencode.
describe('deployProject: cc-* commands for OpenCode (FEAT-048)', () => {
  const COMMAND = join('.opencode', 'command', 'cc-spec.md');
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.opencode', 'command'), { recursive: true });
    writeFileSync(join(asset, 'project-template', COMMAND), 'command\n');
  });
  it('installs no command without the opencode option', () => {
    deployProject(asset, home, { ...capture().opts, antigravity: true, codex: true });
    expect(existsSync(join(home, '.opencode'))).toBe(false);
  });
  it('installs the commands and reports them with the opencode option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(readFileSync(join(home, COMMAND), 'utf8')).toBe('command\n');
    expect(out.said).toContain('code-conductor: installed the cc-* commands as OpenCode commands in .opencode/command/');
  });
  it('keeps the host\'s own commands and overwrites ours', () => {
    mkdirSync(join(home, '.opencode', 'command'), { recursive: true });
    writeFileSync(join(home, '.opencode', 'command', 'mine.md'), 'host');
    writeFileSync(join(home, COMMAND), 'stale');
    deployProject(asset, home, { ...capture().opts, opencode: true });
    expect(readFileSync(join(home, '.opencode', 'command', 'mine.md'), 'utf8')).toBe('host');
    expect(readFileSync(join(home, COMMAND), 'utf8')).toBe('command\n');
  });
});

// FEAT-048 slice 7 (#97): the context plugin is a second managed plugin, also only with --opencode.
describe('deployProject: OpenCode context plugin (FEAT-048)', () => {
  const CONTEXT_REL = join('.opencode', 'plugin', 'conductor-context.js');
  const SHIPPED = 'export const ConductorContext = 1;\n';
  const INSTALLED = 'code-conductor: installed the OpenCode context plugin at .opencode/plugin/conductor-context.js';
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.opencode', 'plugin'), { recursive: true });
    writeFileSync(join(asset, 'project-template', '.opencode', 'plugin', 'conductor-guard.js'), 'export const ConductorGuard = 1;\n');
    writeFileSync(join(asset, 'project-template', CONTEXT_REL), SHIPPED);
  });
  it('installs no context plugin without the opencode option', () => {
    deployProject(asset, home, { ...capture().opts, antigravity: true, codex: true });
    expect(existsSync(join(home, '.opencode'))).toBe(false);
  });
  it('installs it byte for byte and reports it after the guard plugin', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(readFileSync(join(home, CONTEXT_REL), 'utf8')).toBe(SHIPPED);
    const guardAt = out.said.indexOf('code-conductor: installed the OpenCode guard plugin at .opencode/plugin/conductor-guard.js');
    expect(guardAt).toBeGreaterThanOrEqual(0);
    expect(out.said.indexOf(INSTALLED)).toBe(guardAt + 1);
  });
  it('[BUG-069] backs up a host-edited context plugin before replacing it', () => {
    mkdirSync(join(home, '.opencode', 'plugin'), { recursive: true });
    writeFileSync(join(home, CONTEXT_REL), '// my edits\n');
    deployProject(asset, home, { ...capture().opts, opencode: true });
    const backups = readdirSync(join(home, '.opencode', 'plugin')).filter((n) => n.startsWith('conductor-context.js.installer-backup.'));
    expect(backups).toHaveLength(1);
    expect(readFileSync(join(home, CONTEXT_REL), 'utf8')).toBe(SHIPPED);
  });
  it('says nothing about a context plugin the template does not ship', () => {
    rmSync(join(asset, 'project-template', CONTEXT_REL));
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(existsSync(join(home, CONTEXT_REL))).toBe(false);
    expect(out.said.some((m) => /context plugin/.test(m))).toBe(false);
  });
});

// FEAT-048 slice 6 (#97): the band agents land as OpenCode subagents only with --opencode.
describe('deployProject: band agents for OpenCode (FEAT-048)', () => {
  const AGENT = join('.opencode', 'agent', 'conductor-audit.md');
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', '.opencode', 'agent'), { recursive: true });
    writeFileSync(join(asset, 'project-template', AGENT), 'agent\n');
  });
  it('installs no agent without the opencode option', () => {
    deployProject(asset, home, { ...capture().opts, antigravity: true, codex: true });
    expect(existsSync(join(home, '.opencode'))).toBe(false);
  });
  it('installs the agents and reports them with the opencode option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, opencode: true });
    expect(readFileSync(join(home, AGENT), 'utf8')).toBe('agent\n');
    expect(out.said).toContain('code-conductor: installed the band agents as OpenCode subagents in .opencode/agent/');
  });
  it('keeps the host\'s own agents and overwrites ours', () => {
    mkdirSync(join(home, '.opencode', 'agent'), { recursive: true });
    writeFileSync(join(home, '.opencode', 'agent', 'plan.md'), 'host');
    writeFileSync(join(home, AGENT), 'stale');
    deployProject(asset, home, { ...capture().opts, opencode: true });
    expect(readFileSync(join(home, '.opencode', 'agent', 'plan.md'), 'utf8')).toBe('host');
    expect(readFileSync(join(home, AGENT), 'utf8')).toBe('agent\n');
  });
});

// FEAT-048 slice 9 (#97): agy 1.5.18 loads custom subagents only from a plugin, and loads a
// plugin found at <project>/.agents/plugins/<name>/ with no install step.
describe('deployProject: band agents for Antigravity (FEAT-048)', () => {
  const PLUGIN = join('.agents', 'plugins', 'code-conductor');
  const AGENT = join(PLUGIN, 'agents', 'conductor-audit.md');
  const MANIFEST = join(PLUGIN, 'plugin.json');
  const REPORT = 'code-conductor: installed the band agents as an Antigravity plugin in .agents/plugins/code-conductor/';
  beforeEach(() => {
    mkdirSync(join(asset, 'project-template', PLUGIN, 'agents'), { recursive: true });
    writeFileSync(join(asset, 'project-template', AGENT), 'agent\n');
    writeFileSync(join(asset, 'project-template', MANIFEST), '{"name":"code-conductor"}\n');
  });
  it('installs no plugin without the antigravity option', () => {
    deployProject(asset, home, { ...capture().opts, opencode: true, codex: true });
    expect(existsSync(join(home, '.agents', 'plugins'))).toBe(false);
  });
  it('installs the manifest and the agents and reports them with the antigravity option', () => {
    const out = capture();
    deployProject(asset, home, { ...out.opts, antigravity: true });
    expect(readFileSync(join(home, AGENT), 'utf8')).toBe('agent\n');
    expect(readFileSync(join(home, MANIFEST), 'utf8')).toBe('{"name":"code-conductor"}\n');
    expect(out.said).toContain(REPORT);
  });
  // FEAT-096: agy skips an agent whose model it does not know, so a wrong value must stop the install.
  describe('role model tiers [FEAT-096]', () => {
    const REAL = join(ROOT, 'project-template', PLUGIN);
    const QA = join(PLUGIN, 'agents', 'conductor-qa.md');
    const install = (options = { antigravity: true }) => deployProject(asset, home, { ...capture().opts, ...options });
    const configure = (text) => { mkdirSync(join(home, '.claude'), { recursive: true }); writeFileSync(join(home, '.claude', 'conductor.json'), text); };
    const tierOf = (file) => /^model: (.*)$/m.exec(readFileSync(join(home, file), 'utf8'))[1];
    beforeEach(() => cpSync(REAL, join(asset, 'project-template', PLUGIN), { recursive: true, force: true }));
    it('installs the shipped tiers without an override', () => {
      install();
      expect([tierOf(QA), tierOf(AGENT)]).toEqual(['flash', 'pro']);
    });
    it('applies the override, keeps it on a re-install and restores the default once it is removed', () => {
      const text = JSON.stringify({ profile: 'lean', antigravity: { roleModels: { qa: 'pro' } } });
      configure(text);
      install();
      install();
      expect([tierOf(QA), tierOf(AGENT)]).toEqual(['pro', 'pro']);
      expect(readFileSync(join(home, '.claude', 'conductor.json'), 'utf8')).toBe(text);
      configure('{"profile":"lean"}');
      install();
      expect(tierOf(QA)).toBe('flash');
    });
    it('refuses a full model id before it writes anything', () => {
      configure('{"antigravity":{"roleModels":{"qa":"gemini-4-carbon-high"}}}');
      expect(() => install()).toThrow('sets "qa" to "gemini-4-carbon-high"');
      expect(readdirSync(home)).toEqual(['.claude']);
      expect(readdirSync(join(home, '.claude'))).toEqual(['conductor.json']);
    });
    it('does not read the override for another agent', () => {
      configure('{"antigravity":{"roleModels":{"qa":"gemini-4-carbon-high"}}}');
      expect(() => install({ opencode: true })).not.toThrow();
    });
  });
  it('ships the search server and its MCP config from the real template [FEAT-097]', () => {
    const real = join(import.meta.dirname, '..', '..', 'project-template', PLUGIN);
    cpSync(real, join(asset, 'project-template', PLUGIN), { recursive: true, force: true });
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    for (const file of ['search.mjs', 'mcp_config.json']) expect(readFileSync(join(home, PLUGIN, file), 'utf8')).toBe(readFileSync(join(real, file), 'utf8'));
  });
  it('keeps the host\'s own plugins, overwrites ours and leaves a re-run unchanged', () => {
    mkdirSync(join(home, '.agents', 'plugins', 'host-plugin'), { recursive: true });
    writeFileSync(join(home, '.agents', 'plugins', 'host-plugin', 'plugin.json'), 'host');
    mkdirSync(join(home, PLUGIN, 'agents'), { recursive: true });
    writeFileSync(join(home, AGENT), 'stale');
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    deployProject(asset, home, { ...capture().opts, antigravity: true });
    expect(readFileSync(join(home, '.agents', 'plugins', 'host-plugin', 'plugin.json'), 'utf8')).toBe('host');
    expect(readFileSync(join(home, AGENT), 'utf8')).toBe('agent\n');
  });
});
