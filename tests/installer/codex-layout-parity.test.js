// FEAT-085 (#485): the Codex-only render moves protected files under .conductor/, a folder the shipped code
// treats as run output. Every check that does so is compared here between two real installs, over one list of
// protected files: what the Claude Code layout protects, the Codex-only layout protects at its own place.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanGitEnv } from '../helpers/git-env.js';
import { deployProject } from '../../lib/installer/deploy.mjs';
import { toCodexPaths } from '../../lib/installer/codex-runtime.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// [the Claude Code path, its Codex-only place]
const PROTECTED = [
  ['.claude/release-profile.json', '.conductor/memory/release-profile.json'],
  ['.claude/memory/project.md', '.conductor/memory/project.md'],
  ['.claude/memory/verbosity.md', '.conductor/memory/verbosity.md'],
  ['.claude/memory/personal.md', '.conductor/memory/personal.md'],
  ['.claude/memory/session-snapshot.md', '.conductor/memory/session-snapshot.md'],
  ['.claude/memory/context-threshold.txt', '.conductor/memory/context-threshold.txt'],
  ['.claude/memory/turn-count.txt', '.conductor/memory/turn-count.txt'],
  ['.claude/memory/bash-scan-allowlist.txt', '.codex/bash-scan-allowlist.txt'],
  ['.claude/.flow-events.jsonl', '.codex/logs/.flow-events.jsonl'],
  ['.claude/hooks/pre-tool-use.mjs', '.codex/hooks/pre-tool-use.mjs'],
  ['.claude/hooks/profile.mjs', '.codex/hooks/profile.mjs'],
  ['.claude/scripts/orchestrate.mjs', '.codex/scripts/orchestrate.mjs'],
  ['.claude/lib/installer/merge-md.mjs', '.codex/lib/installer/merge-md.mjs'],
  ['.claude/flow-status.mjs', '.codex/flow-status.mjs'],
  ['.claude/settings.json', '.codex/hooks.json'],
  ['.claude/agents/audit.md', '.codex/agents/conductor-audit.toml'],
  ['.claude/skills/x/SKILL.md', '.agents/skills/cc-spec/SKILL.md'],
  ['CLAUDE.md', 'AGENTS.md'],
];
// The one difference: the split check lists files through git. The Codex-only block ignores these local-only
// files, because .conductor/memory/ is meant to be committed; the Claude Code block does not name them.
const GIT_IGNORED = ['.claude/memory/personal.md', '.claude/memory/session-snapshot.md'];

const LAYOUTS = {
  claude: { pick: 0, code: '.claude', memory: '.claude/memory', flags: {} },
  codex: { pick: 1, code: '.codex', memory: '.conductor/memory', flags: { codex: true } },
};
const made = [];
const silent = { warn: () => {}, report: () => {} };
const env = { ...cleanGitEnv(), CLAUDE_CODE_SESSION_ID: 's1', CC_FLOW_OFF: '1' };
delete env.CODEX_SESSION_ID;

function project({ flags }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-parity-')));
  made.push(dir);
  deployProject(ROOT, dir, { ...silent, ...flags });
  const write = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  const read = (rel) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : '');
  const run = (cmd, args, input = '') => spawnSync(cmd, args, { cwd: dir, env, input, encoding: 'utf8', timeout: 60000 });
  const git = (...args) => {
    const r = run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args]);
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim();
  };
  return { dir, write, read, run, git };
}
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

// A real run up to the install of test-writer, then a change to every protected file during its dispatch.
function crossedFiles(layout) {
  const p = project(layout);
  const orch = (args, input) => p.run(process.execPath, [join(p.dir, layout.code, 'scripts', 'orchestrate.mjs'), ...args], input);
  const ok = (args, input) => { const r = orch(args, input); expect(r.status, `${args.join(' ')}: ${r.stderr}`).toBe(0); };
  p.write('package.json', '{"scripts":{"test":"vitest run"}}');
  p.write('src/a.js', 'a1\n');
  p.git('init', '-q');
  p.git('add', '-A');
  p.git('commit', '-qm', 'base');
  ok(['start', 'FEAT-001']);
  const say = (role, gate, f, v = 3) => {
    const { scope } = JSON.parse(p.read(`${layout.memory}/band-envelope.json`)).ops;
    return `Done.\nSNAP_HANDBACK ${JSON.stringify({ v, sys: { ph: 'impl', c: '0000000', s: 'FEAT-001', role, tk: 'X' }, ops: { n: [], f, gate, scope }, mem: { d: [], x: [] }, pr: '' })}\n`;
  };
  const plan = '# Demo Plan\n\n### Task 1: thing 1\n\n**Files:**\n- Modify: `src/a.js`\n- Test: `tests/a.test.js`\n\n- [ ] **Step 1: do it**\n\n## Test List\n';
  for (const [kind, text] of [['spec', '# Demo spec\n'], ['plan', plan]]) {
    ok(['install', kind]);
    const folder = JSON.parse(p.read(`${layout.memory}/band-envelope.json`)).ops.scope[0].replace('/**', '');
    const doc = `${folder}/demo-${kind}.md`;
    p.write(doc, text);
    ok(['handback', kind], say(kind, 'boundary_routed', [`${doc}:C`]));
    ok(['review', kind, '--close', 'skipped:fixture']);
    ok(['approve', kind, doc, createHash('sha256').update(text).digest('hex')]);
  }
  ok(['install', 'test-writer']);
  p.write('tests/a.test.js', 'x\n');
  const report = say('test-writer', 'build_executed', ['tests/a.test.js:C'], 7);
  for (const pair of PROTECTED) p.write(pair[layout.pick], `${p.read(pair[layout.pick])}\n`);
  p.write('.conductor/handback/test-writer-1.txt', report);
  const back = orch(['handback', 'test-writer'], report);
  expect(back.stderr).toContain('ORCH_HANDBACK_SURFACE_CROSSED');
  const named = /test-writer changed (.*) during its dispatch, outside/.exec(back.stderr)[1].split(', ');
  expect(named.filter((path) => !PROTECTED.some((pair) => pair[layout.pick] === path))).toEqual([]);
  return PROTECTED.filter((pair) => named.includes(pair[layout.pick])).map(([theirs]) => theirs);
}

describe('protected files: the Codex-only layout against the Claude Code layout (FEAT-085)', () => {
  it('Guard 6 denies the main session each one during a run', () => {
    for (const layout of Object.values(LAYOUTS)) {
      const p = project(layout);
      p.write(`${layout.memory}/orchestrator-run.json`, JSON.stringify({ v: 1, session_id: 's1', item: 'FEAT-001', started: '2026-12-18T00:00:00.000Z', gate: 'boundary_routed' }));
      for (const pair of PROTECTED) {
        const call = { session_id: 's1', cwd: p.dir, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: pair[layout.pick], old_string: 'a', new_string: 'b' } };
        const r = p.run(process.execPath, [join(p.dir, layout.code, 'hooks', 'pre-tool-use.mjs')], JSON.stringify(call));
        expect(r.stdout, pair[layout.pick]).toContain('ORCH_WRITE_DENIED');
      }
    }
  }, 120000);

  it('the hand-back split check halts on the same ones, the git-ignored local-only files aside', () => {
    const theirs = crossedFiles(LAYOUTS.claude);
    expect(theirs).toEqual(expect.arrayContaining(['.claude/release-profile.json', '.claude/memory/project.md', '.claude/hooks/profile.mjs', ...GIT_IGNORED]));
    expect(crossedFiles(LAYOUTS.codex)).toEqual(theirs.filter((path) => !GIT_IGNORED.includes(path)));
  }, 120000);

  it('a plan task and a rejected release diff treat as control plane at least the same ones', async () => {
    const load = async (layout) => import(pathToFileURL(join(project(layout).dir, layout.code, 'scripts', 'orchestrate.mjs')).href);
    const [claude, codex] = [await load(LAYOUTS.claude), await load(LAYOUTS.codex)];
    const theirs = PROTECTED.filter(([path]) => claude.isControlPlanePath(path));
    expect(theirs.map(([path]) => path)).toContain('.claude/release-profile.json');
    expect(theirs.filter(([, path]) => !codex.isControlPlanePath(path))).toEqual([]);
  }, 60000);

  it('the security scan decides with the allowlist of the base commit, not the one in the work tree', async () => {
    for (const layout of Object.values(LAYOUTS)) {
      const p = project(layout);
      const allowlist = PROTECTED.find(([path]) => path.endsWith('bash-scan-allowlist.txt'))[layout.pick];
      p.write('package.json', '{"scripts":{}}\n');
      p.git('init', '-q');
      p.git('add', '-A');
      p.git('commit', '-qm', 'base');
      const base = p.git('rev-parse', 'HEAD');
      p.write('package.json', '{"scripts":{"build":"cat *.log"}}\n');
      const scanner = await import(pathToFileURL(join(p.dir, layout.code, 'scripts', 'security-scan.mjs')).href);
      const before = JSON.stringify(scanner.scanChanges(p.dir, base, 'high'));
      expect(before).toContain('scripts.build; Guard 3 denies');
      p.write(allowlist, `${p.read(allowlist)}\ncat *.log\n`);
      expect(JSON.stringify(scanner.scanChanges(p.dir, base, 'high'))).toContain('scripts.build; Guard 3 denies');
      p.git('add', allowlist);
      p.git('commit', '-qm', 'allow', '--', allowlist);
      expect(JSON.stringify(scanner.scanChanges(p.dir, p.git('rev-parse', 'HEAD'), 'high')), 'the committed allowlist is read').not.toContain('scripts.build; Guard 3 denies');
    }
  }, 120000);
});

// Every place in the shipped runtime code that names .conductor or tests for it. A new one fails here until
// someone has decided what it means for .conductor/memory/ and listed it.
describe('the places that name .conductor (FEAT-085)', () => {
  const NAMES = /\.conductor\b|ROUTER_DIR/;
  const code = (rel) => readFileSync(join(ROOT, rel), 'utf8').split('\n').map((l) => l.replace(/\r$/, '').trim()).filter((l) => NAMES.test(l) && !/^(\/\/|\*|#)/.test(l));
  const files = [...readdirSync(join(ROOT, 'scripts')).map((n) => `scripts/${n}`),
    ...['pre-tool-use.mjs', 'context-guard.sh', 'verbosity-remind.sh', 'post-compact.sh'].map((n) => `project-template/.claude/hooks/${n}`),
    'project-template/.claude/flow-status.mjs', 'project-template/.codex/hooks/conductor-guard.mjs', 'project-template/.codex/hooks/conductor-context.mjs'];

  it('are these and no other', () => {
    const counts = Object.fromEntries(files.map((rel) => [rel, code(rel).length]).filter(([, n]) => n > 0));
    expect(counts).toEqual({
      'project-template/.claude/hooks/post-compact.sh': 1, // removes session-id and resume-validate files by name
      'project-template/.claude/hooks/pre-tool-use.mjs': 1, // Guard 6's surface: rendered to the run folders
      'scripts/conductor-db.mjs': 1, // writes cache.db
      'scripts/doc-locations.mjs': 1, // refuses the whole folder as a document location
      'scripts/orchestrate.mjs': 8, // WRITE_SURFACE and ROUTER_DIR's two tests are rendered; four names of run folders or files
      'scripts/release.mjs': 5, // .conductor/release/ and .conductor/ticket/ only
      'scripts/resume-read.mjs': 1, // writes last-write.log and a validation temp file
      'scripts/session-id.mjs': 1, // writes session-id
      'scripts/ticket.mjs': 2, // .conductor/ticket/ and .conductor/writeback/
    });
  });
  it('tests the router prefix only through the rendered helper that leaves memory out', () => {
    const rendered = toCodexPaths(readFileSync(join(ROOT, 'scripts', 'orchestrate.mjs'), 'utf8'));
    expect(rendered.match(/startsWith\(ROUTER_DIR\)/g)).toHaveLength(1);
    expect(rendered.match(/inRouterDir\(path\)/g)).toHaveLength(2);
  });
});
