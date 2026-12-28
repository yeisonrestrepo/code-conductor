import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RULES, EXCEPTIONS, checkScript, checkShell, checkWorkflow, checkFile, evaluate, scan, trackedFiles,
} from '../../tools/secure-coding-guard.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = join(REPO, 'tools', 'secure-coding-guard.mjs');
const read = (...path) => readFileSync(join(REPO, ...path), 'utf8').replace(/\r\n/g, '\n');
const rulesOf = (findings) => findings.map((f) => f.rule);
const lines = (...rows) => `${rows.join('\n')}\n`;

describe('this repository, at every commit', () => {
  it('has no violation outside the reviewed exceptions, and no stale exception', () => {
    const result = evaluate(scan(REPO, trackedFiles(REPO)));
    expect(result.lines.filter((l) => !l.startsWith('SECURE_CODING_OK'))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe('JavaScript and TypeScript', () => {
  it.each([
    ['a direct call', 'eval(x);'],
    ['an indirect call', '(0, eval)(x);'],
    ['an alias', 'const run = eval;'],
    ['a global member', 'globalThis.eval(x);'],
    ['a quoted global member', "globalThis['eval'](x);"],
    ['new Function', "new Function('a', body);"],
    ['Function called as a function', 'Function(body)();'],
    ['Function on the global object', 'new globalThis.Function(body);'],
  ])('no-eval fails on %s', (_label, source) => {
    expect(rulesOf(checkScript('a.mjs', source))).toEqual(['no-eval']);
  });

  it.each([
    ['a comment', '// eval(x); new Function(y)\n/* shell: true */'],
    ['strings', "const a = 'eval(x)'; const b = `new Function(y)`; const c = \"{ shell: true }\";"],
    ['a regular expression', 'const r = /eval\\(|shell: true/;'],
    ['an object key and an unrelated method', 'const o = { eval: 1 }; page.eval(x); o.eval;'],
    ['a class method', 'class A { eval() {} }'],
    ['instanceof Function', 'f instanceof Function; Function.prototype.call;'],
  ])('no-eval passes on %s', (_label, source) => {
    expect(checkScript('a.mjs', source)).toEqual([]);
  });

  it.each([
    ['a named import', "import { exec } from 'node:child_process';"],
    ['a renamed import', "import { execSync as run } from 'child_process';"],
    ['a namespace import', "import * as cp from 'node:child_process'; cp.exec(x);"],
    ['a default import', "import cp from 'node:child_process'; cp['execSync'](x);"],
    ['a destructured require', "const { exec } = require('child_process');"],
    ['a require in place', "require('child_process').execSync(x);"],
    ['a destructured namespace', "import cp from 'node:child_process'; const { exec: e } = cp;"],
    ['a dynamic import', "const { exec } = await import('node:child_process');"],
    ['a re-export', "export { exec } from 'node:child_process';"],
  ])('no-exec-string fails on %s', (_label, source) => {
    expect(rulesOf(checkScript('a.mjs', source))).toEqual(['no-exec-string']);
  });

  it('no-exec-string passes on RegExp exec, execFile and an exec from elsewhere', () => {
    const source = lines(
      "import { execFile, spawnSync } from 'node:child_process';",
      "import { exec } from './mine.mjs';",
      "/a/.exec('a'); exec(x); execFile('git', ['status']); spawnSync('git', ['status'], { shell: false });",
    );
    expect(checkScript('a.mjs', source)).toEqual([]);
  });

  it.each([
    ['shell: true anywhere', 'run(cmd, { ...options, shell: true });'],
    ['a quoted key', "run(cmd, { 'shell': true });"],
    ['an assignment', 'options.shell = true;'],
    ['a value that can be true', "import { spawnSync } from 'node:child_process'; spawnSync(cmd, { shell: onWindows });"],
    ['the shorthand', "import { spawn as go } from 'node:child_process'; go(cmd, [], { shell });"],
    ['a named shell', "import * as cp from 'node:child_process'; cp.execFileSync(cmd, [], { shell: '/bin/sh' });"],
  ])('no-shell-option fails on %s', (_label, source) => {
    expect(rulesOf(checkScript('a.mjs', source))).toEqual(['no-shell-option']);
  });

  it('no-shell-option passes on a shell field of data that starts no process', () => {
    expect(checkScript('a.mjs', "const row = { shell: 'posix' }; runGuard({ shell }); run(x, { shell: false });")).toEqual([]);
  });

  it('names the file and the line, past a shebang and characters outside the BMP', () => {
    const source = lines('#!/usr/bin/env node', "const face = '\u{1F600}\u{1F600}';", '', 'eval(face);');
    expect(checkScript('bin/a.mjs', source)).toEqual([expect.objectContaining({ file: 'bin/a.mjs', line: 4, rule: 'no-eval' })]);
  });

  it('reads TypeScript', () => {
    expect(rulesOf(checkScript('a.ts', 'const x: unknown = 1; eval(x as string);'))).toEqual(['no-eval']);
  });

  it('aborts on a file it cannot parse', () => {
    expect(() => checkScript('a.mjs', 'const = ;')).toThrow(/a\.mjs/);
  });
});

describe('shell scripts', () => {
  it.each([
    ['nothing', lines('#!/usr/bin/env bash', 'echo hi')],
    ['a comment that names it', lines('#!/usr/bin/env bash', '# set -euo pipefail', 'echo hi')],
    ['a weaker form', lines('#!/usr/bin/env bash', 'set -e')],
    ['a late one', lines('#!/usr/bin/env bash', 'cd "$1"', 'set -euo pipefail')],
    ['an empty file', ''],
  ])('shell-strict-mode fails on %s', (_label, source) => {
    expect(rulesOf(checkShell('a.sh', source))).toEqual(['shell-strict-mode']);
  });

  it.each([
    ['after comments', lines('#!/usr/bin/env bash', '', '# why', 'set -euo pipefail', 'echo hi')],
    ['with a comment on its line', lines('set -euo pipefail # strict')],
    ['with CRLF line ends', '#!/usr/bin/env bash\r\nset -euo pipefail\r\n'],
  ])('shell-strict-mode passes %s', (_label, source) => {
    expect(checkShell('a.sh', source)).toEqual([]);
  });
});

const HEAD = ['on:', '  pull_request:', 'permissions:', '  contents: read', 'jobs:', '  a:', '    steps:'];
const workflow = (...steps) => lines(...HEAD, ...steps);

describe('workflows', () => {
  it.each([
    ['one line', ['      - run: echo ${{ github.head_ref }}']],
    ['a quoted line', ['      - run: "echo ${{ github.head_ref }}"']],
    ['a quoted key', ['      - "run": echo ${{ github.head_ref }}']],
    ['a block', ['      - name: x', '        run: |', '          echo one', '', '          echo ${{ github.head_ref }}']],
    ['a comment of the script, which is expanded too', ['      - run: |', '          # ${{ github.head_ref }}', '          echo']],
    ['a folded block with a header comment', ['      - run: >- # why', '          echo ${{ github.head_ref }}']],
    ['a plain value over two lines', ['      - run: echo', '          ${{ github.head_ref }}']],
  ])('no-expression-in-run fails on %s', (_label, steps) => {
    expect(rulesOf(checkWorkflow('w.yml', workflow(...steps)))).toEqual(['no-expression-in-run']);
  });

  it('no-expression-in-run counts each expression and names its line', () => {
    const found = checkWorkflow('w.yml', workflow('      - run: |', '          a ${{ x }} ${{ y }}', '          b ${{ z }}'));
    expect(found.map((f) => f.line)).toEqual([9, 9, 10]);
  });

  it.each([
    ['env, if and with', ['      - if: ${{ x }}', '        env:', '          A: ${{ x }}', '        run: echo "$A"', '      - uses: a/b', '        with:', '          c: ${{ x }}']],
    ['a YAML comment', ['      # run: ${{ x }}', '      - run: echo # ${{ x }}']],
    ['text of another key', ['      - env:', '          DOC: |', '            run: ${{ x }}', '        run: echo']],
    ['a job named run', ['      - run: echo', '  run:', '    runs-on: ${{ matrix.os }}']],
  ])('no-expression-in-run passes on %s', (_label, steps) => {
    expect(checkWorkflow('w.yml', workflow(...steps))).toEqual([]);
  });

  const jobs = ['jobs:', '  a:', '    steps:', '      - run: echo'];
  it.each([
    ['no permissions at the top', ['on: push', ...jobs]],
    ['permissions only in a job', ['on: push', 'jobs:', '  a:', '    permissions:', '      contents: read']],
    ['write-all', ['on: push', 'permissions: write-all', ...jobs]],
    ['read-all', ['on: push', 'permissions: read-all', ...jobs]],
    ['a write scope at the top', ['on: push', 'permissions:', '  contents: write # why', ...jobs]],
    ['a quoted write scope', ['on: push', 'permissions:', '  "contents": "write"', ...jobs]],
    ['an inline map', ['on: push', 'permissions: { contents: write }', ...jobs]],
    ['write-all in a job', ['on: push', 'permissions: {}', 'jobs:', '  a:', '    permissions: write-all']],
  ])('workflow-permissions fails on %s', (_label, rows) => {
    expect(rulesOf(checkWorkflow('w.yml', lines(...rows)))).toEqual(['workflow-permissions']);
  });

  it('workflow-permissions passes on a write scope named by the one job that needs it', () => {
    const rows = ['on: push', 'permissions: {} # nothing', 'jobs:', '  a:', '    permissions:', '      contents: write'];
    expect(checkWorkflow('w.yml', lines(...rows))).toEqual([]);
  });

  const target = (on, ...rest) => lines(...on, 'permissions:', '  contents: read', 'jobs:', '  a:', ...rest);
  const ON = ['on:', '  pull_request_target:'];
  const checkout = (key) => ['    steps:', '      - uses: actions/checkout@v7', '        with:', `          ${key}: \${{ github.event.pull_request.head.sha }}`];
  it.each([
    ['a checkout of a ref', target(ON, ...checkout('ref'))],
    ['a literal ref that is not main', target(ON, '    steps:', '      - uses: actions/checkout@v7', '        with:', '          ref: refs/pull/1/merge')],
    ['a checkout of a fork', target(ON, ...checkout('repository'))],
    ['an inline trigger list', target(['on: [push, pull_request_target]'], ...checkout('ref'))],
    ['a trigger sequence', target(['"on":', '  - pull_request_target'], ...checkout('ref'))],
    ['a write scope in a job', target(ON, '    permissions:', '      issues: write')],
  ])('no-privileged-pr-code fails on %s', (_label, text) => {
    expect(rulesOf(checkWorkflow('w.yml', text))).toEqual(['no-privileged-pr-code']);
  });

  it('no-privileged-pr-code passes on the base checkout, on main, and on a ref under pull_request', () => {
    expect(checkWorkflow('w.yml', target(ON, '    steps:', '      - uses: actions/checkout@v7', '        with:', '          ref: main # its tip'))).toEqual([]);
    expect(checkWorkflow('w.yml', target(ON, '    steps:', '      - uses: actions/checkout@v7'))).toEqual([]);
    expect(checkWorkflow('w.yml', target(['on:', '  pull_request: # not pull_request_target'], ...checkout('ref')))).toEqual([]);
  });

  it.each([
    ['an alias', '      - run: *script'],
    ['an anchor', '      - &step'],
    ['a step written as an inline map', '      - { run: "echo ${{ x }}" }'],
    ['an explicit key', '      ? run'],
    ['a tab in the indentation', '\t- run: x'],
  ])('aborts on %s, which it does not read', (_label, row) => {
    expect(() => checkWorkflow('w.yml', workflow(row))).toThrow(/w\.yml:8/);
  });

  it('checks a composite action for expressions and asks it for no permissions', () => {
    const text = lines('runs:', '  using: composite', '  steps:', '    - run: echo ${{ inputs.x }}');
    expect(rulesOf(checkFile('.github/actions/a/action.yml', text))).toEqual(['no-expression-in-run']);
  });
});

describe('exceptions', () => {
  const finding = (line) => ({ file: 'a.mjs', line, rule: 'no-eval', detail: 'x' });
  const allow = (count) => [{ file: 'a.mjs', rule: 'no-eval', count, reason: 'because' }];

  it('covers exactly the reviewed count', () => {
    expect(evaluate({ files: 1, findings: [finding(1)] }, allow(1))).toEqual({ code: 0, lines: ['SECURE_CODING_OK: 1 files checked, 1 reviewed exception(s)'] });
  });

  it('fails on one more violation in an excepted file', () => {
    const { code, lines: out } = evaluate({ files: 1, findings: [finding(1), finding(2)] }, allow(1));
    expect(code).toBe(1);
    expect(out[0]).toBe('SECURE_CODING_VIOLATION a.mjs:1 no-eval: x; see CONTRIBUTING.md#secure-coding');
    expect(out).toHaveLength(3);
  });

  it('fails on a stale exception, so the list only shrinks', () => {
    const { code, lines: out } = evaluate({ files: 1, findings: [] }, allow(1));
    expect(code).toBe(1);
    expect(out[0]).toMatch(/^SECURE_CODING_STALE a\.mjs no-eval: 1 reviewed, 0 found/);
  });

  it.each([
    ['no reason', { file: 'a', rule: 'no-eval', count: 1, reason: ' ' }],
    ['an unknown rule', { file: 'a', rule: 'nope', count: 1, reason: 'x' }],
    ['no count', { file: 'a', rule: 'no-eval', reason: 'x' }],
  ])('aborts on an exception with %s', (_label, entry) => {
    expect(evaluate({ files: 1, findings: [] }, [entry]).lines[0]).toMatch(/^SECURE_CODING_ABORT/);
  });

  it('aborts on two entries for one file and rule', () => {
    expect(evaluate({ files: 1, findings: [] }, [...allow(1), ...allow(1)]).code).toBe(1);
  });

  it('aborts when no file was read', () => {
    expect(evaluate({ files: 0, findings: [] }, []).lines[0]).toMatch(/^SECURE_CODING_ABORT/);
  });

  it('never prints source text', () => {
    const [found] = checkScript('a.mjs', "eval('hunter2');");
    expect(JSON.stringify(found)).not.toContain('hunter2');
  });
});

describe('the command', () => {
  let dir;
  const git = (...args) => execFileSync('git', args, { cwd: dir });
  const run = (tool = TOOL) => spawnSync(process.execPath, [tool], { cwd: dir, encoding: 'utf8' });
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cc-secure-'));
    git('init', '-q');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('exits 1 and names a tracked violation, a space in its path included', () => {
    mkdirSync(join(dir, 'a b'));
    writeFileSync(join(dir, 'a b', 'x.mjs'), 'eval(1);\n');
    git('add', '--', 'a b/x.mjs');
    const r = run();
    expect(r.stdout).toContain('SECURE_CODING_VIOLATION a b/x.mjs:1 no-eval');
    expect(r.status).toBe(1);
  });

  // Node resolves a link for import.meta.url and not for argv[1]; a gate that then says nothing passes.
  it('checks the same when it is started through a linked folder', () => {
    const link = join(dir, 'linked-tools');
    symlinkSync(join(REPO, 'tools'), link, 'junction');
    try {
      const r = run(join(link, 'secure-coding-guard.mjs'));
      expect(r.stdout).toContain('SECURE_CODING_VIOLATION a b/x.mjs:1 no-eval');
      expect(r.status).toBe(1);
    } finally {
      // The link alone goes, never what it points at.
      unlinkSync(link);
    }
  });

  it('exits 1 with an abort on a file that does not parse', () => {
    writeFileSync(join(dir, 'a b', 'x.mjs'), 'const = ;\n');
    const r = run();
    expect(r.stdout).toContain('SECURE_CODING_ABORT: a b/x.mjs');
    expect(r.status).toBe(1);
  });
});

describe('the written rules', () => {
  const section = () => {
    const [, rest] = read('CONTRIBUTING.md').split('\n## Secure coding\n');
    return rest.split('\n## ')[0];
  };

  it('says for every rule whether CI or the reviewer checks it, and CI names exactly the checks that exist', () => {
    const rules = section().split('\n').filter((l) => l.startsWith('- '));
    expect(rules.length).toBeGreaterThan(10);
    for (const rule of rules) expect(rule).toMatch(/^- (\*\*CI\*\* \(`[a-z-]+`\)|\*\*Reviewer\*\*): /);
    const named = rules.flatMap((l) => l.match(/^- \*\*CI\*\* \(`([a-z-]+)`\)/)?.[1] ?? []);
    expect(named.sort()).toEqual([...RULES].sort());
  });

  it('is linked from the pull request template and from the agent section', () => {
    expect(read('.github', 'pull_request_template.md')).toContain('(../CONTRIBUTING.md#secure-coding)');
    const agents = read('CONTRIBUTING.md').split('\n## If you are an AI agent\n')[1].split('\n## ')[0];
    expect(agents).toContain('(#secure-coding)');
  });

  it('gives each exception in the list a reason', () => {
    for (const entry of EXCEPTIONS) expect(entry.reason.length).toBeGreaterThan(20);
  });
});
