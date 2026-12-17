// BUG-118 (#484): one resolver decides which file holds the project rules, and every script reads through it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SENTINEL_START, SENTINEL_END } from '../../lib/installer/merge-md.mjs';
import { instructionsFile, instructionsFileName, MANAGED_START } from '../../scripts/instructions-file.mjs';
import { readRecordedPair, readTestSurface, DEFAULT_PAIR } from '../../scripts/doc-locations.mjs';

const WIZARD = fileURLToPath(new URL('../../scripts/init-wizard.mjs', import.meta.url));
const BLOCK = `${SENTINEL_START}\n## Agent Identity\n${SENTINEL_END}\n`;
const FIELDS = '## Project Identity\n- Name: acme\n- Description: d\n- Stack: node\n\n## Development Commands\n- Build: make\n- Test: <command>\n- Lint: <command>\n- Format: <command>\n- Setup: <command>\n';

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cc-bug118-res-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const put = (name, text) => writeFileSync(join(root, name), text);

describe('instructionsFileName [BUG-118]', () => {
  it('pins its sentinel to the installer engine', () => {
    expect(MANAGED_START).toBe(SENTINEL_START);
  });
  it('is CLAUDE.md when there is no AGENTS.md, or no file at all', () => {
    expect(instructionsFileName(root)).toBe('CLAUDE.md');
    put('CLAUDE.md', BLOCK);
    expect(instructionsFileName(root)).toBe('CLAUDE.md');
  });
  it('is CLAUDE.md when AGENTS.md was written for another tool, without the managed block', () => {
    put('CLAUDE.md', BLOCK);
    put('AGENTS.md', '# Other tool\n');
    expect(instructionsFileName(root)).toBe('CLAUDE.md');
  });
  it('is CLAUDE.md when AGENTS.md only quotes the sentinel inside a sentence', () => {
    put('CLAUDE.md', BLOCK);
    put('AGENTS.md', `# Other tool\n\ncode-conductor marks its block with ${SENTINEL_START} on its own line.\n`);
    expect(instructionsFileName(root)).toBe('CLAUDE.md');
  });
  it('is AGENTS.md when the sentinel line is indented or ends in CRLF', () => {
    put('AGENTS.md', `# P\r\n  ${SENTINEL_START}\r\n${SENTINEL_END}\r\n`);
    expect(instructionsFileName(root)).toBe('AGENTS.md');
  });
  it('is AGENTS.md when AGENTS.md carries the managed block, whether or not CLAUDE.md exists', () => {
    put('AGENTS.md', BLOCK);
    expect(instructionsFileName(root)).toBe('AGENTS.md');
    put('CLAUDE.md', `${BLOCK}\n@AGENTS.md\n`);
    expect(instructionsFile(root)).toBe(join(root, 'AGENTS.md'));
  });
});

describe('fields recorded in AGENTS.md take effect [BUG-118]', () => {
  it('doc-locations reads - Specs: and - Plans: from AGENTS.md, not a stale CLAUDE.md', () => {
    put('CLAUDE.md', '- Specs: old/specs\n- Plans: old/plans\n');
    put('AGENTS.md', `- Specs: design/specs\n- Plans: design/plans\n\n${BLOCK}`);
    expect(readRecordedPair(root)).toEqual({ specs: 'design/specs', plans: 'design/plans' });
  });
  it('doc-locations names AGENTS.md in its error when the pair is half recorded there', () => {
    put('AGENTS.md', `- Specs: design/specs\n\n${BLOCK}`);
    expect(() => readRecordedPair(root)).toThrow('ORCH_DOC_LOCATION_INVALID: AGENTS.md records `- Specs:` but not `- Plans:`');
  });
  it('doc-locations reads - Test files: from AGENTS.md', () => {
    put('AGENTS.md', `- Test files: spec/**\n\n${BLOCK}`);
    expect(readTestSurface(root, DEFAULT_PAIR).globs).toEqual(['spec/**']);
  });
  it('init-wizard report reads AGENTS.md when CLAUDE.md is absent', () => {
    put('AGENTS.md', `${FIELDS}\n${BLOCK}`);
    const r = spawnSync(process.execPath, [WIZARD, 'report'], { cwd: root, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).unresolved.map((u) => u.field)).toEqual(['test', 'lint', 'format', 'setup']);
  });
  it('init-wizard apply names AGENTS.md when the field line is missing there', () => {
    put('AGENTS.md', `${FIELDS.replace('- Lint: <command>\n', '')}\n${BLOCK}`);
    const r = spawnSync(process.execPath, [WIZARD, 'apply', 'lint', '--value-stdin'], { cwd: root, input: 'npm run lint', encoding: 'utf8' });
    expect(r.status).toBe(4);
    expect(r.stderr).toContain('- Lint: is missing from AGENTS.md — restore that line by hand');
    expect(r.stderr).not.toContain('CLAUDE.md');
  });
  it('init-wizard report names AGENTS.md for an absent field', () => {
    put('AGENTS.md', `${FIELDS.replace('- Lint: <command>\n', '')}\n${BLOCK}`);
    const r = spawnSync(process.execPath, [WIZARD, 'report'], { cwd: root, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('init-wizard: absent from AGENTS.md: lint');
  });
  it('init-wizard apply writes AGENTS.md and leaves CLAUDE.md alone', () => {
    put('AGENTS.md', `${FIELDS}\n${BLOCK}`);
    put('CLAUDE.md', `${BLOCK}\n@AGENTS.md\n`);
    const r = spawnSync(process.execPath, [WIZARD, 'apply', 'test', '--value-stdin'], { cwd: root, input: 'npm test', encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('- Test: npm test\n');
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe(`${BLOCK}\n@AGENTS.md\n`);
  });
});
