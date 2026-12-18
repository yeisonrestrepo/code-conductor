// FEAT-087 (#507): the Codex half of /cc-metrics, driven over SYNTHETIC rollout files only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isInProject, listRollouts, readRollout, resolveSessionsDir, runCodex } from '../../scripts/codex-metrics.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = join(ROOT, 'scripts', 'session-metrics.mjs');

let tmp;
let project;
let sessions;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cc-codex-metrics-'));
  project = join(tmp, 'proj');
  sessions = join(tmp, 'codex', 'sessions');
  mkdirSync(project, { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const meta = (cwd, id = 'sess-1') => ({ type: 'session_meta', payload: { id, cwd } });
const usage = (input, cached, output, reasoning = 0) => ({
  input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output,
});
const tokenCount = (total, last, window = 258400) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: last, model_context_window: window } } });
const writeRollout = (day, name, records, extra = '') => {
  const dir = join(sessions, '2026', '12', day);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `rollout-${name}.jsonl`);
  writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n' + extra);
  return file;
};

describe('codex-metrics helpers', () => {
  it('resolves --dir, then CODEX_HOME, then ~/.codex', () => {
    expect(resolveSessionsDir({ dir: '/x', env: { CODEX_HOME: '/c' }, home: '/h' })).toBe('/x');
    expect(resolveSessionsDir({ env: { CODEX_HOME: '/c' }, home: '/h' })).toBe(join('/c', 'sessions'));
    expect(resolveSessionsDir({ env: {}, home: '/h' })).toBe(join('/h', '.codex', 'sessions'));
  });
  it('takes the project root and folders inside it, not a sibling sharing its prefix', () => {
    expect(isInProject(project, project)).toBe(true);
    expect(isInProject(join(project, 'sub'), project)).toBe(true);
    expect(isInProject(`${project}-other`, project)).toBe(false);
    expect(isInProject(undefined, project)).toBe(false);
  });
  it('matches case-insensitively on win32 only', () => {
    expect(isInProject(project.toUpperCase(), project, 'win32')).toBe(true);
    if (project.toUpperCase() !== project) expect(isInProject(project.toUpperCase(), project, 'linux')).toBe(false);
  });
  it('lists only rollout-*.jsonl files, nested by date', () => {
    const a = writeRollout('15', 'a', [meta(project)]);
    writeFileSync(join(sessions, '2026', '12', '15', 'notes.jsonl'), '');
    expect(listRollouts(sessions)).toEqual([a]);
  });
});

describe('readRollout', () => {
  it('keeps the last total, the peak context and counts requests and compactions', async () => {
    const file = writeRollout('15', 'a', [
      meta(project),
      tokenCount(usage(100, 50, 10), usage(100, 50, 10)),
      { type: 'compacted', payload: {} },
      tokenCount(usage(300, 200, 30, 5), usage(200, 150, 20)),
    ]);
    const s = await readRollout(file, project);
    expect(s).toMatchObject({ id: 'sess-1', requests: 2, compactions: 1, peak: 200, total: usage(300, 200, 30, 5) });
  });
  it('returns null for another project\'s session without reading its usage', async () => {
    const file = writeRollout('15', 'b', [meta(join(tmp, 'elsewhere')), tokenCount(usage(1, 0, 1), usage(1, 0, 1))]);
    expect(await readRollout(file, project)).toBeNull();
  });
  it('counts a malformed or truncated line and skips unknown records', async () => {
    const file = writeRollout('15', 'c', [meta(project), { type: 'event_msg', payload: { type: 'token_count', info: null } }, { type: 'new_kind' }], '{"type":"event_ms');
    const s = await readRollout(file, project);
    expect(s).toMatchObject({ requests: 0, unparsable: 1, total: null });
  });
  it('returns null when no session_meta names a cwd', async () => {
    const file = writeRollout('15', 'd', [tokenCount(usage(1, 0, 1), usage(1, 0, 1))]);
    expect(await readRollout(file, project)).toBeNull();
  });
});

// Follows the descriptors fs.open hands out for rollout files, and their fs.close.
function trackDescriptors() {
  const open = new Set();
  let opened = 0;
  const realOpen = fs.open;
  const realClose = fs.close;
  vi.spyOn(fs, 'open').mockImplementation((path, ...rest) => {
    const done = rest.pop();
    return realOpen(path, ...rest, (e, fd) => {
      if (!e && String(path).includes('rollout-')) { opened += 1; open.add(fd); }
      done(e, fd);
    });
  });
  vi.spyOn(fs, 'close').mockImplementation((fd, done) => { open.delete(fd); return realClose(fd, done); });
  return { open, opened: () => opened };
}

describe('file descriptors', () => {
  afterEach(() => vi.restoreAllMocks());

  it('closes every file, also the many it skips as another project\'s', async () => {
    for (let i = 0; i < 300; i += 1) writeRollout('15', `f${i}`, [meta(join(tmp, 'elsewhere')), tokenCount(usage(1, 0, 1), usage(1, 0, 1))]);
    writeRollout('16', 'mine', [meta(project), tokenCount(usage(10, 9, 1), usage(10, 9, 1))]);
    const seen = trackDescriptors();
    expect(await runCodex({ dir: sessions, root: project })).toContain('cc-metrics (Codex): 1 sessions');
    expect(seen.opened()).toBe(301);
    expect(seen.open.size).toBe(0);
  });
  it('rejects on a stream error instead of crashing or hanging', async () => {
    vi.spyOn(fs, 'open').mockImplementation((...args) => args.at(-1)(Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' })));
    await expect(readRollout(join(tmp, 'rollout-x.jsonl'), project)).rejects.toThrow('EMFILE');
  });
});

describe('runCodex', () => {
  it('names a missing sessions folder', async () => {
    expect(await runCodex({ dir: join(tmp, 'nope'), root: project })).toBe(`cc-metrics: no session logs at ${join(tmp, 'nope')}`);
  });
  it('says when no session belongs to the project', async () => {
    writeRollout('15', 'b', [meta(join(tmp, 'elsewhere'))]);
    expect(await runCodex({ dir: sessions, root: project })).toBe(`cc-metrics: no session logs at ${sessions} for ${project}`);
  });
  it('reports only this project\'s sessions, with the R3 and R4 rules', async () => {
    writeRollout('15', 'a', [meta(project, 'mine-1'), tokenCount(usage(200000, 20000, 1000, 400), usage(160000, 1000, 500))]);
    writeRollout('16', 'b', [meta(join(project, 'sub'), 'mine-2'), tokenCount(usage(1000, 500, 100), usage(1000, 500, 100))]);
    writeRollout('16', 'c', [meta(join(tmp, 'elsewhere'), 'theirs'), tokenCount(usage(9e6, 0, 9e6), usage(9e6, 0, 9e6))]);
    const report = await runCodex({ dir: sessions, root: project });
    const lines = report.split('\n');
    expect(lines[0]).toBe('cc-metrics (Codex): 2 sessions, 2 requests, 0 unparsable lines, 0 compactions');
    expect(lines[1]).toBe('tokens: in 201.0k (cached 20.5k) out 1.1k (reasoning 400) | cache hit 10.2%');
    expect(report).toContain('mine-1');
    expect(report).toContain('mine-2');
    expect(report).not.toContain('theirs');
    expect(report).toContain('R3 session mine-1 peaked at 160.0k context with 0 compaction(s): run /cc-compact earlier');
    expect(report).toContain('R4 cache hit 10.2%');
  });
  it('reads $CODEX_HOME/sessions when no --dir is given', async () => {
    writeRollout('15', 'a', [meta(project), tokenCount(usage(10, 9, 1), usage(10, 9, 1))]);
    const report = await runCodex({ root: project, env: { CODEX_HOME: join(tmp, 'codex') }, home: tmp });
    expect(report.split('\n')[0]).toBe('cc-metrics (Codex): 1 sessions, 1 requests, 0 unparsable lines, 0 compactions');
    expect(report).toContain('  - none fired');
  });
});

describe('session-metrics.mjs --codex', () => {
  const runScript = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: project, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...env },
  });
  it('hands --codex and the quoted arguments to the Codex reader', () => {
    writeRollout('15', 'a', [meta(project), tokenCount(usage(10, 9, 1), usage(10, 9, 1))]);
    const res = runScript(['--codex', `--dir ${sessions}`]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('cc-metrics (Codex): 1 sessions');
  });
  it('reports a file it cannot open as cc-metrics: failed, with exit 0', () => {
    writeRollout('15', 'a', [meta(project)]);
    const preload = join(tmp, 'emfile.cjs');
    writeFileSync(preload, "require('fs').open = (...a) => a.at(-1)(Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' }));\n");
    const res = spawnSync(process.execPath, ['--require', preload, SCRIPT, '--codex', `--dir ${sessions}`], { cwd: project, encoding: 'utf8', timeout: 30000 });
    expect(res.stdout).toBe('cc-metrics: failed: EMFILE: too many open files\n');
    expect(res.status).toBe(0);
  });
  it('uses CODEX_HOME and keeps the Claude Code path without --codex', () => {
    const viaHome = runScript(['--codex', ''], { CODEX_HOME: join(tmp, 'none') });
    expect(viaHome.stdout).toBe(`cc-metrics: no session logs at ${join(tmp, 'none', 'sessions')}\n`);
    const claude = runScript([`--dir ${join(tmp, 'nope')}`]);
    expect(claude.stdout).toBe(`cc-metrics: no session logs at ${join(tmp, 'nope')}\n`);
  });
});
