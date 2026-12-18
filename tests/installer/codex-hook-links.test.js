import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployProject } from '../../lib/installer/deploy.mjs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { probeBash } from '../helpers/bash-probe.js';

// FEAT-085: Codex runs the hooks outside its sandbox, while the sandboxed agent can write .conductor/.
// A link planted there must never carry a hook's write out of the workspace.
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
const run = (hook, payload) => {
  const env = { ...process.env, CC_FLOW_OFF: '', CC_VERBOSITY_SKIP: '' };
  const input = JSON.stringify({ session_id: 's1', cwd: project, ...payload });
  const res = spawnSync(process.execPath, [join(project, '.codex', 'hooks', hook)], { cwd: project, input, encoding: 'utf8', env, timeout: 60000 });
  expect(res.status, res.stderr).toBe(0);
  return res.stdout;
};
const prompt = () => run('conductor-context.mjs', { hook_event_name: 'UserPromptSubmit', prompt: 'hi' });
const compact = () => run('conductor-context.mjs', { hook_event_name: 'PostCompact' });
const toolCall = () => run('pre-tool-use.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } });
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
    expect(existsSync(conductor('logs', '.verbosity-fence-warned'))).toBe(true);
    expect(readFileSync(conductor('.flow-events.jsonl'), 'utf8')).toContain('"tool":"Bash"');
    compact();
    expect(readFileSync(conductor('memory', 'turn-count.txt'), 'utf8')).toBe('0\n');
  });

  it.each([['.conductor'], ['.conductor/logs'], ['.conductor/memory']])('write nothing into the folder that %s links to', (rel) => {
    writeFileSync(conductor('memory', 'verbosity.md'), FENCE);
    // The hook still reads the level through a linked .conductor/ or memory/, so the fence branch runs in every case.
    if (rel !== '.conductor/logs') {
      const memory = rel === '.conductor' ? join(outside, 'memory') : outside;
      mkdirSync(memory, { recursive: true });
      writeFileSync(join(memory, 'verbosity.md'), FENCE);
    }
    const before = readdirSync(outside, { recursive: true }).sort();
    linkDir(outside, join(project, ...rel.split('/')));
    expect(prompt()).toContain('VERBOSITY:MIN');
    compact();
    toolCall();
    expect(readdirSync(outside, { recursive: true }).sort()).toEqual(before);
  });

  // Git Bash on Windows resolves /etc inside its own folder, so the branch that logs is not reachable there.
  it.skipIf(!CAN_SYMLINK || process.platform === 'win32')('append to and truncate no file that the hook log links to', () => {
    linkFile('/etc/passwd', conductor('memory', 'verbosity.md'));
    prompt();
    expect(readFileSync(conductor('logs', 'verbosity-hook.log'), 'utf8'), 'the fixture makes the hook log').toContain("resolves to '/etc/passwd'");
    const victim = join(outside, 'victim.txt');
    linkFile(victim, conductor('logs', 'verbosity-hook.log'));
    for (const content of ['MINE\n', 'x'.repeat(1048577)]) {
      writeFileSync(victim, content);
      prompt();
      expect(readFileSync(victim, 'utf8') === content, `${content.length} bytes`).toBe(true);
    }
  });

  it.skipIf(!CAN_SYMLINK).each([
    ['memory/turn-count.txt.tmp'], ['memory/turn-count.txt'], ['logs/.verbosity-fence-warned'], ['.flow-events.jsonl'], ['.flow-events.jsonl.tmp'],
  ])('neither change nor create the file that %s links to', (rel) => {
    const path = conductor(...rel.split('/'));
    const victim = join(outside, 'victim.txt');
    const plantAndRun = () => {
      // Over the rotation size, so that a linked .tmp would be written.
      if (rel === '.flow-events.jsonl.tmp') writeFileSync(conductor('.flow-events.jsonl'), '{"a":1}\n'.repeat(30000));
      linkFile(victim, path);
      prompt();
      compact();
      toolCall();
    };
    writeFileSync(conductor('memory', 'verbosity.md'), FENCE);
    plantAndRun();
    expect(existsSync(victim), 'a dangling link').toBe(false);
    writeFileSync(victim, 'MINE\n');
    plantAndRun();
    expect(readFileSync(victim, 'utf8')).toBe('MINE\n');
  });
});
