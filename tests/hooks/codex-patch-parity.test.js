import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyPatch, patchText } from '../fixtures/codex-payloads.js';

// BUG-120: the Codex adapter carries its own copy of the OpenCode plugin's patch grammar, because
// a Codex install ships no .opencode/. This corpus goes through both and asserts that each either
// blocks or hands the guard the same tool_name and file_path sequence, so the copies cannot drift.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const PLUGIN = join(TEMPLATE, '.opencode', 'plugin', 'conductor-guard.js');
const ADAPTER = join(TEMPLATE, '.codex', 'hooks', 'conductor-guard.mjs');
const HOOKS_JSON = join(TEMPLATE, '.codex', 'hooks.json');
const IS_WINDOWS = process.platform === 'win32';

// Records every payload it is handed and allows it.
const RECORDING_GUARD = `import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
appendFileSync(join(process.env.CLAUDE_PROJECT_DIR, 'payloads.jsonl'), JSON.stringify(JSON.parse(readFileSync(0, 'utf8'))) + '\\n');
process.stdout.write('{}');
`;

let dir;
let plugin;

beforeAll(async () => {
  plugin = await import(pathToFileURL(PLUGIN).href);
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-parity-')));
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(dir, '.codex', 'hooks'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'hooks', 'pre-tool-use.mjs'), RECORDING_GUARD);
  copyFileSync(HOOKS_JSON, join(dir, '.codex', 'hooks.json'));
  copyFileSync(ADAPTER, join(dir, '.codex', 'hooks', 'conductor-guard.mjs'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const recordFile = () => join(dir, 'payloads.jsonl');
const clearRecord = () => rmSync(recordFile(), { force: true });
const recorded = () => (existsSync(recordFile())
  ? readFileSync(recordFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((p) => [p.tool_name, p.tool_input.file_path])
  : []);

async function viaOpenCode(text) {
  clearRecord();
  const client = { session: { get: async () => ({ data: { id: 'ses_main', agent: 'build' } }) } };
  const hooks = await plugin.ConductorGuard({ directory: dir, worktree: dir, client });
  let blocked = false;
  try {
    await hooks['tool.execute.before']({ tool: 'apply_patch', sessionID: 'ses_main', callID: 'c' }, { args: { patchText: text } });
  } catch { blocked = true; }
  return { blocked, seen: recorded() };
}

function viaCodex(text) {
  clearRecord();
  const command = JSON.parse(readFileSync(join(dir, '.codex', 'hooks.json'), 'utf8')).hooks.PreToolUse[0].hooks[0].command;
  const [file, args, extra] = IS_WINDOWS ? ['cmd.exe', ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true }] : ['sh', ['-c', command], {}];
  const env = { ...process.env, CC_FLOW_OFF: '1' };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG']) delete env[k];
  const res = spawnSync(file, args, { cwd: dir, input: JSON.stringify(applyPatch(dir, text)), encoding: 'utf8', timeout: 60000, env, ...extra });
  expect(res.status).toBe(0);
  return { blocked: res.stdout.includes('"permissionDecision":"deny"'), seen: recorded() };
}

const lines = (...l) => patchText(...l);
const CORPUS = [
  ['an Add File', lines('*** Add File: a.txt', '+one', '+two')],
  ['an Update File with context', lines('*** Update File: b.txt', '@@ ctx', ' keep', '-old', '+new')],
  ['a Delete File', lines('*** Delete File: c.txt')],
  ['an Update File with Move to', lines('*** Update File: d.txt', '*** Move to: e.txt', '-x', '+y')],
  ['a three-file patch', lines('*** Add File: f.txt', '+f', '*** Update File: g.txt', '*** Move to: h.txt', '-g', '+h', '*** Delete File: i.txt')],
  ['a patch ending *** End of File', lines('*** Update File: j.txt', '-a', '+b', '*** End of File')],
  ['CRLF line ends', lines('*** Add File: k.txt', '+k', '*** Delete File: l.txt').replace(/\n/g, '\r\n')],
  ['a non-marker *** line', lines('*** Frobnicate: m.txt', '+x')],
  ['a marker with a trailing space', lines('*** Add File: n.txt ', '+x')],
  ['Move to first', lines('*** Move to: o.txt', '*** Add File: p.txt', '+x')],
  ['Move to twice', lines('*** Update File: q.txt', '*** Move to: r.txt', '*** Move to: s.txt', '-a', '+b')],
  ['no file', lines('+x', '-y')],
  ['an absolute path', lines('*** Add File: /etc/passwd', '+x')],
  ['a ../ escape', lines('*** Add File: ../outside.txt', '+x')],
];

describe('Codex patch grammar matches the OpenCode plugin (BUG-120, AC10)', () => {
  it.each(CORPUS)('%s', async (_label, text) => {
    const oc = await viaOpenCode(text);
    const cx = viaCodex(text);
    expect(cx.blocked).toBe(oc.blocked);
    if (!oc.blocked) expect(cx.seen).toEqual(oc.seen);
  });
});
