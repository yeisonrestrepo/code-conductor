import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILES, resolveProfile } from '../../project-template/.claude/hooks/profile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
let cwd;
const writeConfig = (text) => {
  mkdirSync(join(cwd, '.claude'), { recursive: true });
  writeFileSync(join(cwd, '.claude', 'conductor.json'), text);
};

beforeEach(() => { cwd = mkdtempSync(join(tmpdir(), 'cc-profile-')); });
afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

describe('resolveProfile [FEAT-084]', () => {
  it('offers exactly strict and lean', () => {
    expect(PROFILES).toEqual(['strict', 'lean']);
  });
  it('defaults to strict with no env var and no file', () => {
    expect(resolveProfile(cwd, {})).toBe('strict');
  });
  it('reads the profile field from .claude/conductor.json', () => {
    writeConfig('{ "profile": "lean" }');
    expect(resolveProfile(cwd, {})).toBe('lean');
  });
  it('lets CC_PROFILE override the file', () => {
    writeConfig('{ "profile": "lean" }');
    expect(resolveProfile(cwd, { CC_PROFILE: 'strict' })).toBe('strict');
  });
  it('uses CC_PROFILE when there is no file', () => {
    expect(resolveProfile(cwd, { CC_PROFILE: 'lean' })).toBe('lean');
  });
  it('ignores an unknown CC_PROFILE and falls through to the file', () => {
    writeConfig('{ "profile": "lean" }');
    expect(resolveProfile(cwd, { CC_PROFILE: 'turbo' })).toBe('lean');
  });
  it('resolves an unknown file value to strict', () => {
    writeConfig('{ "profile": "turbo" }');
    expect(resolveProfile(cwd, {})).toBe('strict');
  });
  it('resolves bad JSON to strict', () => {
    writeConfig('{ not json');
    expect(resolveProfile(cwd, {})).toBe('strict');
  });
  it('resolves a JSON file with no profile field to strict', () => {
    writeConfig('{}');
    expect(resolveProfile(cwd, {})).toBe('strict');
  });
  it('resolves a JSON null to strict', () => {
    writeConfig('null');
    expect(resolveProfile(cwd, {})).toBe('strict');
  });
  it('trims and lower-cases CC_PROFILE before matching', () => {
    expect(resolveProfile(cwd, { CC_PROFILE: ' Lean ' })).toBe('lean');
    expect(resolveProfile(cwd, { CC_PROFILE: 'STRICT' })).toBe('strict');
  });
  it('trims and lower-cases the file value before matching', () => {
    writeConfig('{ "profile": " Lean " }');
    expect(resolveProfile(cwd, {})).toBe('lean');
  });
  it('reads a file that starts with a UTF-8 BOM, as PowerShell 5.1 writes it', () => {
    writeConfig('\uFEFF{ "profile": "lean" }');
    expect(resolveProfile(cwd, {})).toBe('lean');
  });
  it('keeps the repository copy byte-identical to the template copy', () => {
    const template = readFileSync(join(ROOT, 'project-template', '.claude', 'hooks', 'profile.mjs'));
    const own = readFileSync(join(ROOT, '.claude', 'hooks', 'profile.mjs'));
    expect(own.equals(template)).toBe(true);
  });
});
