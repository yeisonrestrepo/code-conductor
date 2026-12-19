import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORPUS, DIALECT, POWERSHELL, POWERSHELL_FLIPS } from '../fixtures/guard3-corpus.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK = join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs');
const REFERENCE = join(REPO_ROOT, 'tests/fixtures/guard3-reference.sh');

// Today's constant alternatives, written out so a change to them without the field fails here.
const TODAY_ALTERNATIVES =
  'Authorized alternatives: 1. Grep for targeted content search with file and pattern scope. ' +
  '2. Glob for path listing without file content. 3. Read with an explicit offset and limit.';
const POSIX_FORMS =
  'Bounded alternatives in this shell: 1. grep -n <pattern> <file> for targeted content. ' +
  "2. git ls-files '<glob>' or ls <dir> for a path listing. " +
  "3. sed -n '<start>,<end>p' <file> or head -n <count> <file>, at most 150 lines.";
const POWERSHELL_FORMS =
  'Bounded alternatives in this shell: 1. Select-String -Pattern <pattern> -Path <file> for targeted content. ' +
  "2. Get-ChildItem <dir> -Name for one directory's listing. " +
  '3. Get-Content <file> -TotalCount <count>, or Get-Content <file> | Select-Object -Skip <start> -First <count>, at most 150 lines.';

const hostTools = (text) => /Grep|Glob|Read with/.test(text);

// A throwaway cwd per call, so the allowlist a row asks for is the only one the guard sees.
function runGuard({ command, allowlist, shell, flow = false }) {
  const dir = mkdtempSync(join(tmpdir(), 'cc-g3-ps-'));
  try {
    mkdirSync(join(dir, '.claude', 'memory'), { recursive: true });
    if (allowlist && allowlist.length) {
      writeFileSync(join(dir, '.claude', 'memory', 'bash-scan-allowlist.txt'), allowlist.join('\n') + '\n', 'utf8');
    }
    const env = { ...process.env, CC_FLOW_OFF: '1' };
    delete env.CLAUDE_PROJECT_DIR;
    if (flow) delete env.CC_FLOW_OFF;
    const payload = {
      tool_name: 'Bash',
      tool_input: { command },
      ...(flow ? { cwd: dir } : {}),
      ...(shell === undefined ? {} : { conductor_shell: shell }),
    };
    const r = spawnSync(process.execPath, [HOOK], { stdio: 'pipe', cwd: dir, timeout: 15000, input: JSON.stringify(payload), env });
    if (r.error) throw new Error(`hook spawn failed: ${r.error.message}`);
    const stdout = (r.stdout ?? Buffer.alloc(0)).toString();
    const decision = stdout.trim() === '' ? null : JSON.parse(stdout).hookSpecificOutput;
    const events = flow ? readFileSync(join(dir, '.claude', '.flow-events.jsonl'), 'utf8').split('\n').filter(Boolean) : [];
    return { stdout, decision, lastEvent: events.length ? JSON.parse(events[events.length - 1]) : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const MALFORMED = 'Malformed shell syntax (unclosed quote)';
const idsOf = (reason) => (/Pattern ids: ([^.]*)\./.exec(reason)?.[1] ?? '').split(' ').filter(Boolean);
const unixRows = [...CORPUS, ...DIALECT].filter((r) => (r.toolName ?? 'Bash') === 'Bash');
// [BUG-129] Allow rows of the Unix corpus that open an interpreter with no input of its own under powershell, where a
// heredoc is not input (PowerShell has none), so the interactive-shell check denies them there.
const INTERACTIVE_UNDER_POWERSHELL = ['heredoc: python reader, bracket body'];

describe('Guard 3 PowerShell corpus (FEAT-090, AC7)', () => {
  it.each(POWERSHELL.map((r) => [r.label, r]))('%s', (_label, row) => {
    const { decision } = runGuard({ command: row.command, shell: 'powershell' });
    if (row.verdict === 'allow') {
      expect(decision).toBeNull();
      return;
    }
    expect(decision.permissionDecision).toBe('deny');
    const reason = decision.permissionDecisionReason;
    expect(reason).toMatch(/BASH SCAN BLOCKED/);
    expect(reason).toContain('Bounded alternatives in this shell: 1. Select-String');
    expect(hostTools(reason)).toBe(false);
    for (const id of row.ids ?? []) expect(idsOf(reason)).toContain(id);
    if (row.malformed) expect(reason).toContain(MALFORMED);
  });
});

describe('Guard 3 with conductor_shell over the Unix corpus (FEAT-090, AC8)', () => {
  it.each(unixRows.map((r) => [r.label, r]))('posix: %s', (_label, row) => {
    const { decision } = runGuard({ command: row.command, allowlist: row.allowlist, shell: 'posix' });
    if (row.verdict === 'allow') expect(decision).toBeNull();
    else expect(decision.permissionDecision).toBe('deny');
  });

  it.each(unixRows.map((r) => [r.label, r]))('powershell: %s', (_label, row) => {
    const { decision } = runGuard({ command: row.command, allowlist: row.allowlist, shell: 'powershell' });
    const flip = POWERSHELL_FLIPS.find((f) => f.label === row.label);
    if (INTERACTIVE_UNDER_POWERSHELL.includes(row.label)) {
      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain('Guard 3: INTERACTIVE_SHELL:');
    } else if (flip) {
      expect(decision.permissionDecision).toBe('deny');
      if (flip.malformed) expect(decision.permissionDecisionReason).toContain(MALFORMED);
      else expect(idsOf(decision.permissionDecisionReason)).toContain(flip.id);
    } else if (row.verdict === 'allow') expect(decision).toBeNull();
    else expect(decision.permissionDecision).toBe('deny');
  });

  it('the interactive list names allow rows of the Unix corpus, none of them a flip', () => {
    for (const label of INTERACTIVE_UNDER_POWERSHELL) {
      expect(unixRows.filter((r) => r.label === label && r.verdict === 'allow')).toHaveLength(1);
      expect(POWERSHELL_FLIPS.some((f) => f.label === label)).toBe(false);
    }
  });

  it('the flip table names allow rows of the Unix corpus', () => {
    for (const flip of POWERSHELL_FLIPS) {
      const rows = unixRows.filter((r) => r.label === flip.label);
      expect(rows).toHaveLength(1);
      expect(rows[0].verdict).toBe('allow');
    }
  });
});

describe('Guard 3 denial text by shell (FEAT-090)', () => {
  it("without the field the alternatives are byte-identical to today's", () => {
    const { decision } = runGuard({ command: 'cat *.ts' });
    const reason = decision.permissionDecisionReason;
    expect(reason).toContain(` ${TODAY_ALTERNATIVES}`);
    expect(reason).not.toContain('Bounded alternatives');
  });

  it('without the field Get-Content *.log passes', () => {
    expect(runGuard({ command: 'Get-Content *.log' }).decision).toBeNull();
  });

  it('an unknown conductor_shell is treated as absent', () => {
    for (const shell of ['cmd', 42]) {
      expect(runGuard({ command: 'cat *.ts', shell }).stdout).toBe(runGuard({ command: 'cat *.ts' }).stdout);
      expect(runGuard({ command: 'Get-Content *.log', shell }).decision).toBeNull();
    }
  });

  it('posix: a denial names the Unix bounded forms and no host tool', () => {
    const reason = runGuard({ command: 'cat *.ts', shell: 'posix' }).decision.permissionDecisionReason;
    expect(reason).toContain(POSIX_FORMS);
    expect(hostTools(reason)).toBe(false);
  });

  it('powershell: one denial lists the Unix and PowerShell ids', () => {
    const reason = runGuard({ command: 'cat *.log', shell: 'powershell' }).decision.permissionDecisionReason;
    expect(idsOf(reason)).toEqual(expect.arrayContaining(['P4', 'PS1']));
  });

  it('powershell: a denial names the PowerShell bounded forms', () => {
    const reason = runGuard({ command: 'Get-Content *.log', shell: 'powershell' }).decision.permissionDecisionReason;
    expect(reason).toContain(POWERSHELL_FORMS);
    expect(hostTools(reason)).toBe(false);
  });

  it('a PowerShell denial is recorded as Guard 3 in the flow log', () => {
    const { lastEvent } = runGuard({ command: 'gc *.log', shell: 'powershell', flow: true });
    expect(lastEvent.guard).toBe(3);
    expect(lastEvent.code).toContain('PS1');
  });

  it('the reference header records the seventh exception', () => {
    const header = readFileSync(REFERENCE, 'utf8').split('\n').filter((l) => l.startsWith('#')).join('\n');
    expect(header).toContain('Eight sanctioned exceptions exist.');
    expect(header).toContain('POWERSHELL');
    expect(header).toContain('[FEAT-090]');
  });
});

describe('Guard 3 reads PowerShell quotes only under powershell (BUG-128)', () => {
  const commands = [
    'Get-ChildItem "src\\" -Name',
    'Test-Path "dist\\"',
    'Set-Location "C:\\Users\\me\\app\\"; git status',
  ];
  it.each(commands)('%s with no field or posix is malformed', (command) => {
    for (const shell of [undefined, 'posix']) {
      const { decision } = runGuard({ command, shell });
      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain(MALFORMED);
    }
  });
});
