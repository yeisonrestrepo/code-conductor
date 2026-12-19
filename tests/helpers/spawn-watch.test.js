// BUG-125: spawnWatched bounds every attempt, reports a hang with the process, its signal and its output, and runs a
// child again only when asked and only after a hang.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnWatched } from './spawn-watch.js';

const NODE = process.execPath;
const HANG = "process.stderr.write('started'); setInterval(() => {}, 1000)";
// Every run appends a line to the record; the first run (no marker yet) then hangs, a later one exits 0.
const HANG_ONCE = "const fs = require('fs'); const [record, marker] = process.argv.slice(1); " +
  "fs.appendFileSync(record, 'run\\n'); if (fs.existsSync(marker)) process.exit(0); " +
  "fs.writeFileSync(marker, ''); setInterval(() => {}, 1000);";
const EXIT_3 = "require('fs').appendFileSync(process.argv[1], 'run\\n'); process.exit(3)";

const dirs = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
function files() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-spawn-watch-')));
  dirs.push(dir);
  return { record: join(dir, 'record.txt'), marker: join(dir, 'marker') };
}
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const thrown = (fn) => { try { fn(); } catch (e) { return e; } return null; };

let warn;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => warn.mockRestore());

describe('spawnWatched (BUG-125)', () => {
  it('AC1: a child that never ends throws a report naming the process, its signal and its stderr', () => {
    const error = thrown(() => spawnWatched(NODE, ['-e', HANG], { encoding: 'utf8', attemptMs: 500 }));
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/^child process hung: /);
    expect(error.message).toContain(NODE);
    expect(error.message).toMatch(/ \| pid \d+ \| /);
    expect(error.message).toMatch(/ \| killed by SIGTERM after \d+ ms \| /);
    expect(error.message).toContain('stderr: started');
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('AC2: a child hung once runs again and its second result is returned, with one report', () => {
    const { record, marker } = files();
    const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], { encoding: 'utf8', attemptMs: 5000, retryHung: true });
    expect(res.status).toBe(0);
    expect(lines(record)).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^child process hung: /);
  });
  it('AC3: a child hung on both runs throws both reports', () => {
    const error = thrown(() => spawnWatched(NODE, ['-e', HANG], { encoding: 'utf8', attemptMs: 1000, retryHung: true }));
    expect(error.message.match(/child process hung: /g)).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it('AC4: a child that exits 3 is returned as spawnSync returns it, run once, with no report', () => {
    const { record } = files();
    const res = spawnWatched(NODE, ['-e', EXIT_3, record], { encoding: 'utf8', retryHung: true });
    expect(res).toMatchObject({ status: 3, signal: null, stdout: '', stderr: '' });
    expect(res.error).toBeUndefined();
    expect(lines(record)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
  });
  it('AC4: a file that does not exist is returned with its spawn error, with no report', () => {
    const missing = join(files().marker, 'no-such-program');
    const res = spawnWatched(missing, [], { encoding: 'utf8', retryHung: true });
    const plain = spawnSync(missing, [], { encoding: 'utf8' });
    expect(res.error.code).toBe(plain.error.code);
    expect(res).toMatchObject({ status: plain.status, signal: plain.signal, stdout: plain.stdout, stderr: plain.stderr });
    expect(warn).not.toHaveBeenCalled();
  });
  it('AC8: beforeRetry restores the record a hung attempt wrote, and is called once', () => {
    const { record, marker } = files();
    writeFileSync(record, '');
    const before = readFileSync(record);
    let calls = 0;
    const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], {
      encoding: 'utf8', attemptMs: 5000, retryHung: true, beforeRetry: () => { calls += 1; writeFileSync(record, before); },
    });
    expect(res.status).toBe(0);
    expect(lines(record)).toEqual(['run']);
    expect(calls).toBe(1);
  });
  it('AC8: beforeRetry is never called when the first attempt is not hung', () => {
    const { record, marker } = files();
    writeFileSync(marker, '');
    let calls = 0;
    const res = spawnWatched(NODE, ['-e', HANG_ONCE, record, marker], { encoding: 'utf8', retryHung: true, beforeRetry: () => { calls += 1; } });
    expect(res.status).toBe(0);
    expect(calls).toBe(0);
  });
});
