import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A missing module fails the rows, not the file.
const load = () => import('../../scripts/child-process.mjs');
const NODE = process.execPath;
const js = (code) => ['-e', code];
const TMP_VARS = ['TMPDIR', 'TMP', 'TEMP'];

let tmp;
let saved;
const expectClean = () => expect(readdirSync(tmp)).toEqual([]);

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cc-child-test-'));
  saved = Object.fromEntries(TMP_VARS.map((k) => [k, process.env[k]]));
  // os.tmpdir() reads TEMP and TMP on Windows.
  for (const k of TMP_VARS) process.env[k] = tmp;
});

afterEach(() => {
  for (const k of TMP_VARS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  rmSync(tmp, { recursive: true, force: true });
});

describe('runChild (FEAT-089, AC16)', () => {
  it('stdout and stderr come back separately as strings with encoding', async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('process.stdout.write("out"); process.stderr.write("err")'), { encoding: 'utf8' });
    expect(r.stdout).toBe('out');
    expect(r.stderr).toBe('err');
    expectClean();
  });

  it('stdout and stderr come back as Buffers without encoding', async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('process.stdout.write("out"); process.stderr.write("err")'));
    expect(Buffer.isBuffer(r.stdout)).toBe(true);
    expect(Buffer.isBuffer(r.stderr)).toBe(true);
    expect(r.stdout.toString()).toBe('out');
    expect(r.stderr.toString()).toBe('err');
    expectClean();
  });

  it.each([0, 3])("the exit code is the child's (%i)", async (code) => {
    const { runChild } = await load();
    const r = runChild(NODE, js(`process.exit(${code})`), { encoding: 'utf8' });
    expect(r.status).toBe(code);
    expect(r.error).toBeUndefined();
    expectClean();
  });

  it("input reaches the child's stdin", async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('process.stdout.write(require("fs").readFileSync(0))'), { input: 'hello', encoding: 'utf8' });
    expect(r.stdout).toBe('hello');
    expectClean();
  });

  it('no input reads as end of input', async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('process.stdout.write(String(require("fs").readFileSync(0).length))'), { encoding: 'utf8' });
    expect(r.stdout).toBe('0');
    expectClean();
  });

  it('a timeout kills a sleeping child with ETIMEDOUT', async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('setTimeout(() => {}, 10000)'), { encoding: 'utf8', timeout: 300 });
    expect(r.error.code).toBe('ETIMEDOUT');
    expect(r.status).toBeNull();
    expectClean();
  });

  it('a missing binary gives ENOENT with status null', async () => {
    const { runChild } = await load();
    const r = runChild('cc-no-such-binary-089', [], { encoding: 'utf8' });
    expect(r.error.code).toBe('ENOENT');
    expect(r.status).toBeNull();
    expectClean();
  });

  it('an output past maxBuffer gives ENOBUFS, cut to maxBuffer', async () => {
    const { runChild } = await load();
    const r = runChild(NODE, js('process.stdout.write("x".repeat(100))'), { encoding: 'utf8', maxBuffer: 10 });
    expect(r.error.code).toBe('ENOBUFS');
    expect(r.stdout).toBe('x'.repeat(10));
    expect(r.status).toBeNull();
    expect(r.signal).toBe('SIGTERM');
    expectClean();
  });

  it('an unwritable TMPDIR returns an error without starting the child', async () => {
    const { runChild } = await load();
    writeFileSync(join(tmp, 'file.txt'), 'x');
    const bad = join(tmp, 'file.txt', 'sub');
    for (const k of TMP_VARS) process.env[k] = bad;
    const ran = join(tmp, 'ran');
    const r = runChild(NODE, js(`require("fs").writeFileSync(${JSON.stringify(ran)}, "x")`), { encoding: 'utf8' });
    expect(r.error).toBeTruthy();
    expect(r.status).toBeNull();
    expect(r.stdout).toBe('');
    expect(existsSync(ran)).toBe(false);
    expect(readdirSync(tmp)).toEqual(['file.txt']);
  });

  it("a removal that always fails does not throw, returns the child's result and leaves the private directory", async () => {
    const calls = [];
    vi.resetModules();
    vi.doMock('node:fs', async (orig) => ({
      ...(await orig()),
      rmSync: (...a) => { calls.push(a); throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); },
    }));
    try {
      const { runChild } = await load();
      const r = runChild(NODE, js('process.stdout.write("ok"); process.exit(4)'), { encoding: 'utf8' });
      expect(r.status).toBe(4);
      expect(r.stdout).toBe('ok');
      expect(r.stderr).toBe('');
      expect(calls[0][1]).toMatchObject({ recursive: true, force: true, maxRetries: 3 });
      const left = readdirSync(tmp);
      expect(left).toHaveLength(1);
      expect(left[0].startsWith('cc-child-')).toBe(true);
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
      for (const e of readdirSync(tmp)) rmSync(join(tmp, e), { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === 'win32')('on POSIX the private directory is 0700 and its files 0600 while the child runs', async () => {
    const { runChild } = await load();
    const code = [
      'const fs = require("fs"), path = require("path");',
      'const root = process.env.TMPDIR;',
      'const name = fs.readdirSync(root).find((n) => n.startsWith("cc-child-"));',
      'const dir = path.join(root, name);',
      'const oct = (p) => (fs.statSync(p).mode & 0o777).toString(8);',
      'const fd = (n) => (fs.fstatSync(n).mode & 0o777).toString(8);',
      'process.stdout.write([oct(dir), fd(0), fd(1), fd(2)].join(" "));',
    ].join('\n');
    const r = runChild(NODE, js(code), { encoding: 'utf8' });
    expect(r.stdout).toBe('700 600 600 600');
    expectClean();
  });
});

describe('every script that starts a child uses it (FEAT-089, AC17; FEAT-088)', () => {
  const root = join(import.meta.dirname, '..', '..');
  it.each(['orchestrate', 'release', 'docs-sync', 'ticket', 'conductor-db', 'resume-read', 'security-scan', 'session-id', 'session-metrics'].map((n) => `scripts/${n}.mjs`))(
    '%s imports nothing from node:child_process and starts every child through runChild',
    (rel) => {
      const src = readFileSync(join(root, rel), 'utf8');
      expect(src).not.toMatch(/child_process/);
      expect(src).toContain("import { runChild } from './child-process.mjs';");
      expect(src).not.toMatch(/\b(spawnSync|execFileSync|execSync|spawn)\(/);
    },
  );

  it('no other file in scripts/ imports node:child_process (FEAT-088)', () => {
    const importers = readdirSync(join(root, 'scripts')).filter((f) => f.endsWith('.mjs'))
      .filter((f) => /from 'node:child_process'/.test(readFileSync(join(root, 'scripts', f), 'utf8')));
    expect(importers).toEqual(['child-process.mjs']);
  });
});
