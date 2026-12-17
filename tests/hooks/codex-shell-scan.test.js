import { describe, it, expect } from 'vitest';
import { posix, win32 } from 'node:path';
import { analyzeShell, shellReadDenial, powershellDenial, MAX_SHELL_READS } from '../../project-template/.codex/hooks/shell-scan.mjs';
import { PS_CORPUS } from '../fixtures/powershell-corpus.js';

// FEAT-090 (#504): the Codex shell scan, as a pure function. The adapter tests in
// codex-guard.test.js run the same rules end to end against the real guard.
const POSIX = { cwd: '/p', platform: 'linux', resolvePath: posix.resolve, isAbsolute: posix.isAbsolute };
const WIN = { cwd: 'C:\\p', platform: 'win32', resolvePath: win32.resolve, isAbsolute: win32.isAbsolute };
const scan = (command, opts = POSIX) => analyzeShell(command, opts);
const reads = (command, opts) => scan(command, opts).reads.map(({ path, offset, limit }) => ({ path, offset, limit }));
const idsOf = (denial) => /Pattern ids: ([A-Z0-9 ]+)\./.exec(denial)?.[1].split(' ') ?? [];

describe('PowerShell corpus (FEAT-090)', () => {
  for (const opts of [POSIX, WIN]) {
    it.each(PS_CORPUS.map((r) => [r.label, r]))(`${opts.platform}: %s`, (_label, row) => {
      const { denial } = scan(row.command, opts);
      if (row.verdict === 'allow') expect(denial).toBeNull();
      else expect(idsOf(denial)).toEqual(row.ids);
    });
  }
});

describe('shell read detection (FEAT-090)', () => {
  const full = (path) => ({ path, offset: undefined, limit: undefined });
  it.each([
    ['cat big.txt', [full('/p/big.txt')]],
    ['cat -n big.txt', [full('/p/big.txt')]],
    ['cat -- -odd.txt', [full('/p/-odd.txt')]],
    ['/bin/cat big.txt', [full('/p/big.txt')]],
    ['command cat big.txt', [full('/p/big.txt')]],
    ['LC_ALL=C cat big.txt', [full('/p/big.txt')]],
    ['cat "my big.txt"', [full('/p/my big.txt')]],
    ["cat 'b'ig.txt", [full('/p/big.txt')]],
    ['cat \\big.txt', [full('/p/big.txt')]],
    ['cat node_modules/x/index.js', [full('/p/node_modules/x/index.js')]],
    ['cat a.txt b.txt', [full('/p/a.txt'), full('/p/b.txt')]],
    ['cat < big.txt', [full('/p/big.txt')]],
    ['cat big.txt 2>/dev/null', [full('/p/big.txt')]],
    ['cat big.txt | cat', [full('/p/big.txt')]],
    ['cat big.txt | tee copy.txt', [full('/p/big.txt')]],
    ['tac big.txt', [full('/p/big.txt')]],
    ['nl big.txt', [full('/p/big.txt')]],
    ['more big.txt', [full('/p/big.txt')]],
    ["sed -n '1,400p' big.txt", [{ path: '/p/big.txt', offset: 1, limit: undefined }]],
    ["sed -n '1,120p' big.txt", [{ path: '/p/big.txt', offset: 1, limit: 120 }]],
    ["sed -n '50p' big.txt", [{ path: '/p/big.txt', offset: 50, limit: 1 }]],
    ["sed -n '10,$p' big.txt", [{ path: '/p/big.txt', offset: 10, limit: undefined }]],
    ["sed -ne '1,20p' big.txt", [{ path: '/p/big.txt', offset: 1, limit: 20 }]],
    ["sed 20q big.txt", [{ path: '/p/big.txt', offset: undefined, limit: 20 }]],
    ['head big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 10 }]],
    ['head -n 100 big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 100 }]],
    ['head -100 big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 100 }]],
    ['head --lines=500 big.txt', [full('/p/big.txt')]],
    ['head -c 100 big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 1 }]],
    ['head -c 99999999 big.txt', [full('/p/big.txt')]],
    ['tail -n 20 big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 20 }]],
    ['tail -n +5 big.txt', [{ path: '/p/big.txt', offset: 5, limit: undefined }]],
    ['cd sub && cat big.txt', [full('/p/sub/big.txt')]],
    ['echo x; cat /etc/big.conf', [full('/etc/big.conf')]],
    ["bash -lc 'cat big.txt'", [full('/p/big.txt')]],
    ['echo $(cat big.txt)', [full('/p/big.txt')]],
    ['(cat big.txt)', [full('/p/big.txt')]],
    ['Get-Content big.txt', [full('/p/big.txt')]],
    ['Get-Content big.txt -TotalCount 100', [{ path: '/p/big.txt', offset: undefined, limit: 100 }]],
    ['Get-Content big.txt -TotalCount -1', [full('/p/big.txt')]],
    ['Get-Content big.txt -Head 400', [full('/p/big.txt')]],
    ['gc -Path big.txt -Tail 20', [{ path: '/p/big.txt', offset: undefined, limit: 20 }]],
    ['Get-Content -Tot:30 big.txt', [{ path: '/p/big.txt', offset: undefined, limit: 30 }]],
    ['gc big.txt -Raw | Out-String', [full('/p/big.txt')]],
    ['gc a.txt,b.txt', [full('/p/a.txt,b.txt'), full('/p/a.txt'), full('/p/b.txt')]],
    ['cat big.txt -TotalCount 10', [{ path: '/p/big.txt', offset: undefined, limit: 10 }]],
  ])('%s', (command, expected) => {
    expect(reads(command)).toEqual(expected);
  });

  it.each([
    'cat big.txt | wc -l',
    'cat big.txt > copy.txt',
    'Get-Content big.txt | Select-Object -First 20',
    "sed -i 's/a/b/' big.txt",
    "sed 's/a/b/' big.txt",
    'cat $FILE',
    'cat ~/big.txt',
    'cat *.txt',
    'cd $DIR && cat big.txt',
    '$c = Get-Content big.txt',
    '(Get-Content big.txt).Count',
    'echo "$(cat big.txt)"',
    'grep -n Guard big.txt',
    'wc -l big.txt',
    'cat',
  ])('reports no read for %s', (command) => {
    expect(scan(command)).toEqual({ denial: null, reads: [] });
  });

  it('reads a Windows path with backslashes on win32', () => {
    expect(reads('Get-Content src\\big.txt', WIN)).toEqual([full('C:\\p\\src\\big.txt')]);
    expect(reads('type C:\\tmp\\big.log', WIN)).toEqual([full('C:\\tmp\\big.log')]);
  });

  it('keeps absolute reads after a cd it cannot follow and drops relative ones', () => {
    expect(reads('cd $X; cat big.txt /etc/big.conf')).toEqual([full('/etc/big.conf')]);
  });

  it(`denies a command that reads more than ${MAX_SHELL_READS} files`, () => {
    const files = Array.from({ length: MAX_SHELL_READS + 1 }, (_, i) => `f${i}.txt`).join(' ');
    expect(scan(`cat ${files}`).denial).toMatch(/reads 17 files/);
    expect(scan(`cat ${files.split(' ').slice(1).join(' ')}`).denial).toBeNull();
  });
});

describe('denial text names shell forms (FEAT-090)', () => {
  const g1 = 'Guard 1: LARGE FILE READ BLOCKED. File: big.txt. Lines: 400 (>150, no limit specified). Follow the orchestrator lookup chain: 1. Check .claude/memory/project.md  2. Use Grep/Glob for pattern searches  3. Read with explicit offset + limit.';
  const g4 = 'Guard 4: direct reads of node_modules/ are forbidden. Use Glob for existence checks.';
  it('Guard 1 keeps the file and line count, drops Grep/Glob/Read and names a range for each shell', () => {
    const unix = shellReadDenial(g1, { family: 'unix' });
    expect(unix).toContain('File: big.txt. Lines: 400');
    expect(unix).not.toMatch(/Grep|Glob|Read with/);
    expect(unix).toContain("sed -n '1,120p' <file>");
    expect(unix).not.toContain('Get-Content');
    const ps = shellReadDenial(g1, { family: 'ps' });
    expect(ps).toContain('Get-Content <file> -TotalCount 120');
    expect(ps).not.toContain('sed -n');
    const both = shellReadDenial(g1, { family: 'both' });
    expect(both).toContain('sed -n');
    expect(both).toContain('Get-Content');
  });
  it('Guard 4 drops Glob and names ls or Test-Path', () => {
    const text = shellReadDenial(g4, { family: 'both' });
    expect(text).not.toContain('Glob');
    expect(text).toContain('ls <dir>');
    expect(text).toContain('Test-Path <path>');
  });
  it('passes any other reason through', () => {
    expect(shellReadDenial('code-conductor guard could not run (x): exit 3', { family: 'unix' })).toBe('code-conductor guard could not run (x): exit 3');
  });
  it('the PowerShell denial names bounded forms for both shells and no Claude Code tool', () => {
    const text = powershellDenial(['PS1']);
    expect(text).toContain('Get-Content <file> -TotalCount 120');
    expect(text).toContain("sed -n '1,120p' <file>");
    expect(text).not.toMatch(/\bGrep\b|\bGlob\b|\bRead with/);
  });
});

describe('cost stays linear (FEAT-090, ReDoS)', () => {
  it.each([
    ['nested parentheses', '('.repeat(8000)],
    ['many pipes', 'gc a | '.repeat(1200)],
    ['many statements', 'cat a.txt; '.repeat(800)],
    ['long quoted run', `cat '${'a'.repeat(8000)}`],
    ['sed-like script', `sed -n '${'1'.repeat(8000)},p' f`],
    ['many parameters', `Get-Content ${'-t '.repeat(2700)}`],
  ])('%s scans in well under a second', (_label, command) => {
    const start = performance.now();
    scan(command);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it('denies groups nested past the limit instead of recursing without bound', () => {
    expect(idsOf(scan('('.repeat(200) + 'echo hi').denial)).toEqual(['PS5']);
  });
});
