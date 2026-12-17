import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, lstatSync, symlinkSync } from 'node:fs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeVerbosity, writeVerbosity, writeVersionFile, writeProfile } from '../../lib/installer/config.mjs';

let home, asset;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cc-h-'));
  asset = mkdtempSync(join(tmpdir(), 'cc-a-'));
  mkdirSync(join(asset, 'global', 'memory'), { recursive: true });
  writeFileSync(join(asset, 'global', 'memory', 'verbosity.md'), '---\nname: v\n---\n\nVERBOSITY: MIN\n');
  writeFileSync(join(asset, 'global', 'memory', 'personal.md'), 'BUNDLED-PERSONAL');
});
afterEach(() => { rmSync(home, { recursive: true, force: true }); rmSync(asset, { recursive: true, force: true }); });

const vpath = () => join(home, '.claude', 'memory', 'verbosity.md');

describe('normalizeVerbosity', () => {
  it('accepts bare and prefixed levels case-insensitively', () => {
    expect(normalizeVerbosity('min')).toBe('MIN');
    expect(normalizeVerbosity('VERBOSITY: verbose')).toBe('VERBOSE');
    expect(normalizeVerbosity('garbage')).toBeNull();
    expect(normalizeVerbosity(42)).toBeNull();
  });
});

describe('writeVerbosity', () => {
  it('seeds MIN from the bundled file on a fresh machine', () => {
    const r = writeVerbosity(home, asset, undefined, false);
    expect(r.level).toBe('MIN');
    expect(existsSync(vpath())).toBe(true);
  });
  it('overwrites the level when a valid flag is given', () => {
    const r = writeVerbosity(home, asset, 'verbose', true);
    expect(r.level).toBe('VERBOSE');
    expect(readFileSync(vpath(), 'utf8')).toMatch(/VERBOSITY: VERBOSE/);
    expect(r.warn).toBeNull();
  });
  it('warns and falls back to MIN on an invalid flag', () => {
    const r = writeVerbosity(home, asset, 'loud', true);
    expect(r.level).toBe('MIN');
    expect(r.warn).toMatch(/invalid/i);
  });
  it('preserves an existing valid level when no flag is given', () => {
    mkdirSync(join(home, '.claude', 'memory'), { recursive: true });
    writeFileSync(vpath(), 'VERBOSITY: INFO\n');
    const r = writeVerbosity(home, asset, undefined, false);
    expect(r.level).toBe('INFO');
  });
  it('resets a corrupt existing file to MIN with a warning', () => {
    mkdirSync(join(home, '.claude', 'memory'), { recursive: true });
    writeFileSync(vpath(), 'totally broken');
    const r = writeVerbosity(home, asset, undefined, false);
    expect(r.level).toBe('MIN');
    expect(r.warn).toMatch(/reset/i);
    expect(readFileSync(vpath(), 'utf8')).toMatch(/VERBOSITY: MIN/);
  });
});

// seedMemoryFile was retired in 1.30.0 (BUG-039): the host-owned policy table's
// 'seed' entries are the one write-if-absent mechanism, exercised through
// deployGlobal in deploy.test.js and host-owned.test.js. This block is deleted
// as coverage for deleted code, not adjusted to fit new behavior.

describe('writeVersionFile', () => {
  it('recursively creates .claude/memory on a fresh home, then writes the bare version', () => {
    // `home` is a fresh mkdtemp with no .claude/ yet — proves recursive parent creation.
    expect(existsSync(join(home, '.claude', 'memory'))).toBe(false);
    writeVersionFile(home, '1.22.0');
    expect(readFileSync(join(home, '.claude', 'memory', 'conductor-version.md'), 'utf8')).toBe('1.22.0\n');
  });
});

describe('writeProfile [FEAT-084]', () => {
  const cpath = () => join(home, '.claude', 'conductor.json');
  const written = () => JSON.parse(readFileSync(cpath(), 'utf8'));
  it('writes nothing when the flag was not given', () => {
    expect(writeProfile(home, undefined, false)).toEqual({ profile: null, warn: null });
    expect(existsSync(cpath())).toBe(false);
  });
  it('writes a valid profile, trimmed and case-insensitive', () => {
    expect(writeProfile(home, ' Lean ', true)).toEqual({ profile: 'lean', warn: null });
    expect(written()).toEqual({ profile: 'lean' });
  });
  it('writes strict and warns on an invalid value', () => {
    const r = writeProfile(home, 'turbo', true);
    expect(r.profile).toBe('strict');
    expect(r.warn).toMatch(/invalid --profile 'turbo', using strict/);
    expect(written()).toEqual({ profile: 'strict' });
  });
  it('writes strict and warns on a missing value', () => {
    const r = writeProfile(home, undefined, true);
    expect(r.profile).toBe('strict');
    expect(r.warn).toMatch(/invalid --profile/);
  });
  it('keeps the other keys of an existing file', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(cpath(), JSON.stringify({ profile: 'strict', note: 'mine' }));
    writeProfile(home, 'lean', true);
    expect(written()).toEqual({ profile: 'lean', note: 'mine' });
  });
  it('keeps the other keys of an existing file that starts with a UTF-8 BOM', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(cpath(), '\uFEFF' + JSON.stringify({ profile: 'strict', note: 'mine' }));
    writeProfile(home, 'lean', true);
    expect(written()).toEqual({ profile: 'lean', note: 'mine' });
  });
  it.skipIf(!CAN_SYMLINK)('never writes through a symlinked conductor.json', () => {
    const victim = join(asset, 'victim-rc');
    writeFileSync(victim, 'export PATH=/usr/bin\n');
    mkdirSync(join(home, '.claude'), { recursive: true });
    symlinkSync(victim, cpath());
    const r = writeProfile(home, 'lean', true);
    expect(readFileSync(victim, 'utf8')).toBe('export PATH=/usr/bin\n');
    expect(lstatSync(cpath()).isSymbolicLink()).toBe(true);
    expect(r).toEqual({ profile: null, warn: 'code-conductor: .claude/conductor.json is not a regular file; no profile was written' });
  });
  it('writes nothing when conductor.json is a directory (runs where symlinks cannot)', () => {
    mkdirSync(cpath(), { recursive: true });
    expect(writeProfile(home, 'lean', true).warn).toMatch(/is not a regular file; no profile was written/);
    expect(lstatSync(cpath()).isDirectory()).toBe(true);
  });
  it('replaces an unreadable existing file', () => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(cpath(), '{ not json');
    writeProfile(home, 'lean', true);
    expect(written()).toEqual({ profile: 'lean' });
  });
});
