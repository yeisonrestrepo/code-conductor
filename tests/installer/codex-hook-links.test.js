import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployProject } from '../../lib/installer/deploy.mjs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { probeBash } from '../helpers/bash-probe.js';

// FEAT-085: Codex runs the hooks outside its sandbox. BUG-127: their logs live in .codex/logs/, which the sandbox
// keeps read-only for the agent, found from the hook files themselves; the turn counter is still in
// .conductor/memory/, which the agent can write. A link planted in either must never carry a hook's write out of
// the workspace.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASH = probeBash();
const FENCE = '```\nnever closed\n';

let project;
let outside;
const made = [];
const tempDir = (prefix) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
};
beforeEach(() => {
  project = tempDir('cc-links-');
  outside = tempDir('cc-outside-');
  deployProject(ROOT, project, { codex: true, warn: () => {}, report: () => {} });
});
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const conductor = (...parts) => join(project, '.conductor', ...parts);
const logs = (...parts) => join(project, '.codex', 'logs', ...parts);
const OLD = new Date('2020-01-01T00:00:00Z');
// Every entry under a folder as [path, bytes (null for a folder), mtime], so a write, a truncation, a touch or a
// new entry all show.
const snapshot = (dir) => ['.', ...readdirSync(dir, { recursive: true })].sort().map((rel) => {
  const path = join(dir, rel);
  const st = lstatSync(path);
  const bytes = st.isDirectory() ? null : (st.isSymbolicLink() ? readlinkSync(path) : readFileSync(path).toString('hex'));
  return [rel, bytes, st.mtimeMs];
});
const sentinel = (dir) => {
  const file = join(dir, 'sentinel.txt');
  writeFileSync(file, 'MINE\n');
  utimesSync(file, OLD, OLD);
  utimesSync(dir, OLD, OLD);
};
const run = (hook, payload, cwd = project) => {
  const env = { ...process.env, CC_FLOW_OFF: '', CC_VERBOSITY_SKIP: '' };
  const input = JSON.stringify({ session_id: 's1', cwd, ...payload });
  const res = spawnSync(process.execPath, [join(project, '.codex', 'hooks', hook)], { cwd, input, encoding: 'utf8', env, timeout: 60000 });
  expect(res.status, res.stderr).toBe(0);
  return res.stdout;
};
const prompt = () => run('conductor-context.mjs', { hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
const compact = () => run('conductor-context.mjs', { hook_event_name: 'PostCompact' });
const toolCall = (cwd) => run('pre-tool-use.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } }, cwd);
const linkDir = (target, path) => {
  rmSync(path, { recursive: true, force: true });
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
};
const linkFile = (target, path) => {
  mkdirSync(dirname(path), { recursive: true });
  rmSync(path, { force: true });
  symlinkSync(target, path, 'file');
};

describe.skipIf(!BASH)('Codex-only hooks write through no link (FEAT-085)', () => {
  it('still keep the counter, the fence marker and the flow log where nothing is linked', () => {
    writeFileSync(conductor('memory', 'verbosity.md'), FENCE);
    expect(prompt()).toContain('VERBOSITY:MIN');
    prompt();
    toolCall();
    expect(readFileSync(conductor('memory', 'turn-count.txt'), 'utf8')).toBe('s1 2\n');
    expect(readdirSync(conductor('memory')).filter((n) => /^turn-count\./.test(n))).toEqual(['turn-count.txt']);
    expect(existsSync(logs('.verbosity-fence-warned'))).toBe(true);
    expect(readFileSync(logs('.flow-events.jsonl'), 'utf8')).toContain('"tool":"Bash"');
    expect(existsSync(conductor('logs'))).toBe(false);
    expect(existsSync(conductor('.flow-events.jsonl'))).toBe(false);
    compact();
    expect(readFileSync(conductor('memory', 'turn-count.txt'), 'utf8')).toBe('0\n');
  });

  it.each([['.conductor'], ['.codex/logs'], ['.conductor/memory']])('write nothing into the folder that %s links to', (rel) => {
    writeFileSync(conductor('memory', 'verbosity.md'), FENCE);
    // The hook still reads the level through a linked .conductor/ or memory/, so the fence branch runs in every case.
    if (rel !== '.codex/logs') {
      const memory = rel === '.conductor' ? join(outside, 'memory') : outside;
      mkdirSync(memory, { recursive: true });
      writeFileSync(join(memory, 'verbosity.md'), FENCE);
    }
    sentinel(outside);
    const before = snapshot(outside);
    linkDir(outside, join(project, ...rel.split('/')));
    expect(prompt()).toContain('VERBOSITY:MIN');
    compact();
    toolCall();
    expect(snapshot(outside)).toEqual(before);
  });

  // Git Bash on Windows resolves /etc inside its own folder, so the branch that logs is not reachable there.
  it.skipIf(!CAN_SYMLINK || process.platform === 'win32')('append to and truncate no file that the hook log links to', () => {
    linkFile('/etc/passwd', conductor('memory', 'verbosity.md'));
    prompt();
    expect(readFileSync(logs('verbosity-hook.log'), 'utf8'), 'the fixture makes the hook log').toContain("resolves to '/etc/passwd'");
    const victim = join(outside, 'victim.txt');
    linkFile(victim, logs('verbosity-hook.log'));
    for (const content of ['MINE\n', 'x'.repeat(1048577)]) {
      writeFileSync(victim, content);
      utimesSync(victim, OLD, OLD);
      const mtime = statSync(victim).mtimeMs;
      prompt();
      expect(readFileSync(victim, 'utf8') === content, `${content.length} bytes`).toBe(true);
      expect(statSync(victim).mtimeMs, `${content.length} bytes: touched`).toBe(mtime);
    }
  });

  it.skipIf(!CAN_SYMLINK).each([
    ['.conductor/memory/turn-count.txt.tmp'], ['.conductor/memory/turn-count.txt'], ['.codex/logs/.verbosity-fence-warned'],
    ['.codex/logs/.flow-events.jsonl'], ['.codex/logs/.flow-events.jsonl.tmp'], ['.codex/logs/.flow-events.lock'],
  ])('neither change nor create the file that %s links to', (rel) => {
    const path = join(project, ...rel.split('/'));
    const victim = join(outside, 'victim.txt');
    const plantAndRun = () => {
      // Over the rotation size, so that a linked .tmp or lock would be written.
      mkdirSync(logs(), { recursive: true });
      if (/\.flow-events\.(jsonl\.tmp|lock)$/.test(rel)) writeFileSync(logs('.flow-events.jsonl'), '{"a":1}\n'.repeat(30000));
      linkFile(victim, path);
      prompt();
      compact();
      toolCall();
    };
    writeFileSync(conductor('memory', 'verbosity.md'), FENCE);
    sentinel(outside);
    const dangling = snapshot(outside);
    plantAndRun();
    expect(snapshot(outside), 'a dangling link').toEqual(dangling);
    writeFileSync(victim, 'MINE\n');
    utimesSync(victim, OLD, OLD);
    const before = snapshot(outside);
    plantAndRun();
    expect(snapshot(outside)).toEqual(before);
  });
});

// BUG-127: the agent can create a link named .codex or .conductor in a subfolder and run a command there. The hooks
// find their logs from their own files, so nothing lands in what that link points to.
describe('Codex-only logs found from the hook files (BUG-127)', () => {
  const event = (target) => `${JSON.stringify({ ts: new Date().toISOString(), tool: 'Bash', verdict: 'allow', target })}\n`;
  const plantLinks = () => {
    const sub = join(project, 'sub');
    mkdirSync(sub);
    const a = tempDir('cc-plant-a-');
    const b = tempDir('cc-plant-b-');
    mkdirSync(join(a, 'logs'));
    writeFileSync(join(a, 'logs', '.flow-events.jsonl'), event('PLANTED'));
    writeFileSync(join(b, '.flow-events.jsonl'), event('PLANTED'));
    sentinel(a);
    sentinel(b);
    linkDir(a, join(sub, '.codex'));
    linkDir(b, join(sub, '.conductor'));
    return { sub, a, b };
  };

  it('a link named .codex or .conductor in the working folder receives no flow event (BUG-127)', () => {
    const { sub, a, b } = plantLinks();
    const [beforeA, beforeB] = [snapshot(a), snapshot(b)];
    toolCall(sub);
    expect(snapshot(a)).toEqual(beforeA);
    expect(snapshot(b)).toEqual(beforeB);
    expect(readFileSync(logs('.flow-events.jsonl'), 'utf8')).toContain('"tool":"Bash"');
  });

  it('flow-status.mjs run from that folder reads the real log (BUG-127)', () => {
    const { sub, a, b } = plantLinks();
    writeFileSync(logs('.flow-events.jsonl'), event('REAL'));
    const [beforeA, beforeB] = [snapshot(a), snapshot(b)];
    const env = { ...process.env, CC_FLOW_OFF: '' };
    const res = spawnSync(process.execPath, [join(project, '.codex', 'flow-status.mjs'), '--detail'], { cwd: sub, encoding: 'utf8', env, timeout: 60000 });
    expect(res.stdout).toContain('"REAL"');
    expect(res.stdout).not.toContain('PLANTED');
    expect(snapshot(a)).toEqual(beforeA);
    expect(snapshot(b)).toEqual(beforeB);
  });

  const readReason = (file) => {
    const out = run('pre-tool-use.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: file } });
    return out.trim() ? JSON.parse(out).hookSpecificOutput?.permissionDecisionReason ?? '' : '';
  };

  it('Guard 4 denies a Read of the flow log in .codex/logs/ and its .tmp, naming the folder (BUG-127)', () => {
    for (const name of ['.flow-events.jsonl', '.flow-events.jsonl.tmp']) {
      expect(readReason(logs(name))).toContain(".codex/logs/.flow-events.jsonl is the hook's own flow log");
    }
  });

  it('Guard 4 still denies a Read of the old .conductor/.flow-events.jsonl (BUG-127)', () => {
    expect(readReason(conductor('.flow-events.jsonl'))).toContain('own flow log');
  });

  it('Guard 4 does not take a logs/.flow-events.jsonl outside .codex/ for the flow log (BUG-127)', () => {
    expect(readReason(join(project, 'docs', 'logs', '.flow-events.jsonl'))).not.toContain('flow log');
  });
});
