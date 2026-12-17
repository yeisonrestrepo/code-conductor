import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK = join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs');

let dir;
const lines = (count) => Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join('');
const put = (rel, count) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), lines(count));
  return join(dir, rel);
};

// The guard runs with a throwaway cwd and no project root from the environment, so the
// profile it finds is the one the test wrote.
function read(input, shell, root = dir) {
  const env = { ...process.env, CC_FLOW_OFF: '1' };
  delete env.CLAUDE_PROJECT_DIR;
  const payload = { tool_name: 'Read', tool_input: input, cwd: root, ...(shell === undefined ? {} : { conductor_shell: shell }) };
  const r = spawnSync(process.execPath, [HOOK], { stdio: 'pipe', cwd: root, timeout: 15000, input: JSON.stringify(payload), env });
  if (r.error) throw new Error(`hook spawn failed: ${r.error.message}`);
  const stdout = r.stdout.toString();
  return stdout.trim() === '' ? null : JSON.parse(stdout).hookSpecificOutput;
}

const files = {};
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-shell-read-')));
  files.big = put('big.txt', 400);
  files.small = put('small.txt', 120);
  files.skill = put(join('a', 'skills', 'b', 'SKILL.md'), 400);
  files.notes = put(join('a', 'skills', 'b', 'notes.md'), 400);
  files.lower = put(join('skills', 'x', 'skill.md'), 400);
  files.nmSkill = put(join('node_modules', 'm', 'skills', 'b', 'SKILL.md'), 3);
  files.nm = put(join('node_modules', 'x', 'index.js'), 3);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TODAY_G1 = (path) =>
  `Guard 1: LARGE FILE READ BLOCKED. File: ${path}. Lines: 400 (>150, no limit specified). Follow the orchestrator lookup chain: ` +
  '1. Check .claude/memory/project.md  2. Use Grep/Glob for pattern searches  3. Read with explicit offset + limit.';
const TODAY_G4 = 'Guard 4: direct reads of node_modules/ are forbidden. Use Glob for existence checks.';
const SHELL_G1 = {
  posix: (p) => `Guard 1: LARGE FILE READ BLOCKED. File: ${p}. Lines: 400 (>150, no limit of 150 lines or fewer). Read at most 150 lines at a time: ` +
    `sed -n '1,150p' '${p}' or head -n 150 '${p}'. grep -n <pattern> '${p}' for targeted content.`,
  powershell: (p) => `Guard 1: LARGE FILE READ BLOCKED. File: ${p}. Lines: 400 (>150, no limit of 150 lines or fewer). Read at most 150 lines at a time: ` +
    `Get-Content '${p}' -TotalCount 150, or Get-Content '${p}' | Select-Object -Skip <start> -First 150. Select-String -Pattern <pattern> -Path '${p}' for targeted content.`,
};
const SHELL_G4 = {
  posix: (p) => `Guard 4: direct reads of node_modules/ are forbidden. Check existence with ls '${p}', without reading the file.`,
  powershell: (p) => `Guard 4: direct reads of node_modules/ are forbidden. Check existence with Test-Path '${p}', without reading the file.`,
};
const reasonOf = (decision) => decision.permissionDecisionReason;
const noHostTools = (text) => expect(text).not.toMatch(/Grep|Glob|Read with/);

describe('Guards 1 and 4 without conductor_shell (FEAT-090, AC9)', () => {
  it("Guard 1's reason is today's text", () => {
    const d = read({ file_path: files.big });
    expect(d.permissionDecision).toBe('deny');
    expect(reasonOf(d)).toBe(TODAY_G1(files.big));
  });

  it('a Read with limit 400 of a 400-line file passes', () => {
    expect(read({ file_path: files.big, limit: 400 })).toBeNull();
  });

  it("Guard 4's reason is today's text", () => {
    expect(reasonOf(read({ file_path: files.nm }))).toBe(TODAY_G4);
  });

  it('a Read of a 400-line SKILL.md with no limit is denied', () => {
    expect(read({ file_path: files.skill }).permissionDecision).toBe('deny');
  });

  it('an unknown conductor_shell is treated as absent', () => {
    for (const shell of ['cmd', 42]) {
      expect(reasonOf(read({ file_path: files.big }, shell))).toBe(TODAY_G1(files.big));
      expect(read({ file_path: files.big, limit: 400 }, shell)).toBeNull();
      expect(read({ file_path: files.skill }, shell).permissionDecision).toBe('deny');
    }
  });
});

describe('Guard 1 with conductor_shell (FEAT-090, Decision 6)', () => {
  it.each(['posix', 'powershell'])("%s: no limit on a 400-line file is denied naming the shell's bounded forms", (shell) => {
    const d = read({ file_path: files.big }, shell);
    expect(d.permissionDecision).toBe('deny');
    expect(reasonOf(d)).toBe(SHELL_G1[shell](files.big));
    noHostTools(reasonOf(d));
  });

  it('posix: limit 400 on a 400-line file is denied', () => {
    expect(read({ file_path: files.big, limit: 400 }, 'posix').permissionDecision).toBe('deny');
  });

  it('posix: limit 150 on a 400-line file passes', () => {
    expect(read({ file_path: files.big, limit: 150 }, 'posix')).toBeNull();
  });

  it('powershell: limit 100 on a 400-line file passes', () => {
    expect(read({ file_path: files.big, limit: 100 }, 'powershell')).toBeNull();
  });

  it('posix: limit 400 on a 120-line file passes', () => {
    expect(read({ file_path: files.small, limit: 400 }, 'posix')).toBeNull();
  });

  it('posix: no limit on a 120-line file passes', () => {
    expect(read({ file_path: files.small }, 'posix')).toBeNull();
  });

  it.each(['posix', 'powershell'])('%s: a 400-line SKILL.md below a skills directory passes', (shell) => {
    expect(read({ file_path: files.skill }, shell)).toBeNull();
  });

  it('posix: a lower-case skills/x/skill.md is denied', () => {
    expect(read({ file_path: files.lower }, 'posix').permissionDecision).toBe('deny');
  });

  it('posix: a 400-line notes.md beside a SKILL.md is denied', () => {
    expect(read({ file_path: files.notes }, 'posix').permissionDecision).toBe('deny');
  });

  it('posix: a SKILL.md under node_modules is denied', () => {
    const d = read({ file_path: files.nmSkill }, 'posix');
    expect(d.permissionDecision).toBe('deny');
    expect(reasonOf(d)).toContain('Guard 4: direct reads of node_modules/ are forbidden.');
  });

  it("lean with the field asks with the shell's text", () => {
    const lean = realpathSync(mkdtempSync(join(tmpdir(), 'cc-shell-read-lean-')));
    try {
      mkdirSync(join(lean, '.claude'));
      writeFileSync(join(lean, '.claude', 'conductor.json'), '{"profile":"lean"}\n');
      writeFileSync(join(lean, 'big.txt'), lines(400));
      const d = read({ file_path: join(lean, 'big.txt') }, 'posix', lean);
      expect(d.permissionDecision).toBe('ask');
      expect(reasonOf(d)).toBe(SHELL_G1.posix(join(lean, 'big.txt')));
    } finally {
      rmSync(lean, { recursive: true, force: true });
    }
  });
});

describe('Guard 4 with conductor_shell (FEAT-090)', () => {
  it.each(['posix', 'powershell'])("%s: Guard 4 names its existence check", (shell) => {
    const d = read({ file_path: files.nm }, shell);
    expect(d.permissionDecision).toBe('deny');
    expect(reasonOf(d)).toBe(SHELL_G4[shell](files.nm));
    noHostTools(reasonOf(d));
  });
});
