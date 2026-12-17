import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// BUG-120 (#503): Codex sends apply_patch, its collaboration tools and a subagent's
// agent_type under its own names. The adapter maps them to the calls the unchanged guard
// knows, judges a patch file by file, and never lets an ask reach Codex.
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = join(REPO_ROOT, 'project-template');
const ADAPTER = join(TEMPLATE, '.codex', 'hooks', 'conductor-guard.mjs');
const OPENCODE = join(TEMPLATE, '.opencode', 'plugin', 'conductor-guard.js');

let dir;

function scaffold() {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-cov-')));
  mkdirSync(join(d, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(d, '.claude', 'memory'), { recursive: true });
  mkdirSync(join(d, '.codex', 'hooks'), { recursive: true });
  mkdirSync(join(d, 'src'), { recursive: true });
  mkdirSync(join(d, 'docs'), { recursive: true });
  for (const f of ['pre-tool-use.mjs', 'profile.mjs']) copyFileSync(join(TEMPLATE, '.claude', 'hooks', f), join(d, '.claude', 'hooks', f));
  copyFileSync(ADAPTER, join(d, '.codex', 'hooks', 'conductor-guard.mjs'));
  writeFileSync(join(d, 'src', 'existing.js'), 'one\ntwo\n');
  return d;
}

function env() {
  const e = { ...process.env };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG', 'CC_FLOW_OFF', 'CC_PROFILE']) delete e[k];
  return { ...e, CC_FLOW_OFF: '1' };
}

// Runs the installed adapter the way the bootstrap does; returns the parsed reply or null.
function call(payload, { cwd = dir, extraEnv = {} } = {}) {
  const input = typeof payload === 'string' ? payload : JSON.stringify({ cwd, hook_event_name: 'PreToolUse', session_id: 'S1', ...payload });
  const res = spawnSync(process.execPath, [join(dir, '.codex', 'hooks', 'conductor-guard.mjs')], {
    cwd, input, encoding: 'utf8', timeout: 60000, env: { ...env(), ...extraEnv },
  });
  expect(res.status).toBe(0);
  const out = res.stdout.trim();
  return out ? JSON.parse(out) : null;
}

const decision = (reply) => reply?.hookSpecificOutput?.permissionDecision ?? 'allow';
const reason = (reply) => reply?.hookSpecificOutput?.permissionDecisionReason ?? '';
const patch = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');
const applyPatch = (text, extra = {}) => ({ tool_name: 'apply_patch', tool_input: { command: text }, ...extra });

function envelope(role, scope) {
  writeFileSync(join(dir, '.claude', 'memory', 'band-envelope.json'), JSON.stringify({ v: 8, sys: { role, tk: 'RW' }, ops: { scope } }));
}
function liveRun(sessionId = 'S1') {
  writeFileSync(join(dir, '.claude', 'memory', 'orchestrator-run.json'), JSON.stringify({ session_id: sessionId, item: 'FEAT-1', started: 'now' }));
}

beforeEach(() => { dir = scaffold(); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the five measured rows end in a denial (BUG-120)', () => {
  it('Guard 2: Add File over an existing file', () => {
    const r = call(applyPatch(patch('*** Add File: src/existing.js', '+evil')));
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('FILE ALREADY EXISTS');
  });
  it('Guard 5: a conductor-docs subagent writes outside its scope', () => {
    envelope('docs', ['docs/**']);
    const r = call(applyPatch(patch('*** Add File: src/evil.js', '+x'), { agent_type: 'conductor-docs', agent_id: 'A1' }));
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('BAND_SCOPE_VIOLATION');
  });
  it('Guard 6: a conductor-audit subagent spawns an agent during a live run', () => {
    liveRun();
    const r = call({ tool_name: 'collaborationspawn_agent', tool_input: { agent_type: 'worker', task_name: 't', message: 'm' }, agent_type: 'conductor-audit' });
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('ORCH_NESTED_DISPATCH');
  });
  it('Guard 7: a conductor-docs subagent runs a shell command', () => {
    const r = call({ tool_name: 'Bash', tool_input: { command: 'echo hi' }, agent_type: 'conductor-docs' });
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('ROLE_SHELL_DENIED');
  });
  it('Guard 3 under lean: cat *.log is denied, not asked', () => {
    writeFileSync(join(dir, '.claude', 'conductor.json'), '{"profile":"lean"}');
    const r = call({ tool_name: 'Bash', tool_input: { command: 'cat *.log' } });
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('BASH SCAN BLOCKED');
    expect(reason(r)).toContain('Codex cannot ask');
  });
});

describe('no ask ever reaches Codex (BUG-120)', () => {
  it('CC_PROFILE=lean turns Guard 3 into a deny', () => {
    expect(decision(call({ tool_name: 'Bash', tool_input: { command: 'cat *.log' } }, { extraEnv: { CC_PROFILE: 'lean' } }))).toBe('deny');
  });
  it('CC_GUARD3_WARN turns Guard 3 into a deny', () => {
    expect(decision(call({ tool_name: 'Bash', tool_input: { command: 'cat *.log' } }, { extraEnv: { CC_GUARD3_WARN: '1' } }))).toBe('deny');
  });
  it('a raw Write over an existing file is denied, not asked', () => {
    expect(decision(call({ tool_name: 'Write', tool_input: { file_path: join(dir, 'src', 'existing.js'), content: 'x' } }))).toBe('deny');
  });
});

describe('the main session still works (BUG-120)', () => {
  it('creates a new file', () => {
    expect(call(applyPatch(patch('*** Add File: src/new.js', '+hello')))).toBeNull();
  });
  it('edits an existing file', () => {
    expect(call(applyPatch(patch('*** Update File: src/existing.js', '@@', '-one', '+uno')))).toBeNull();
  });
  it('deletes a file', () => {
    expect(call(applyPatch(patch('*** Delete File: src/existing.js')))).toBeNull();
  });
  it('dispatches an agent during its own live run, namespaced or not', () => {
    liveRun();
    for (const tool_name of ['collaborationspawn_agent', 'spawn_agent']) {
      expect(call({ tool_name, tool_input: { agent_type: 'conductor-code', task_name: 't', message: 'm' } })).toBeNull();
    }
  });
  it('runs a harmless shell command from a subdirectory', () => {
    expect(call({ tool_name: 'Bash', tool_input: { command: 'echo ok' } }, { cwd: join(dir, 'src') })).toBeNull();
  });
  it('resolves patch paths against the call cwd', () => {
    const r = call(applyPatch(patch('*** Add File: existing.js', '+x')), { cwd: join(dir, 'src') });
    expect(reason(r)).toContain('FILE ALREADY EXISTS');
  });
});

describe('patch: judged file by file, fails closed (BUG-120)', () => {
  it('one denied file denies the whole patch', () => {
    const r = call(applyPatch(patch('*** Add File: src/fine.js', '+a', '*** Add File: src/existing.js', '+b')));
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('existing.js');
  });
  it('a move onto an existing file is an overwrite', () => {
    writeFileSync(join(dir, 'src', 'target.js'), 't\n');
    const r = call(applyPatch(patch('*** Update File: src/existing.js', '*** Move to: src/target.js', '@@', '-one', '+uno')));
    expect(reason(r)).toContain('FILE ALREADY EXISTS');
  });
  it('a move by a band role outside its scope is denied', () => {
    envelope('docs', ['docs/**']);
    const r = call(applyPatch(patch('*** Update File: docs/a.md', '*** Move to: src/a.js'), { agent_type: 'conductor-docs' }));
    expect(reason(r)).toContain('BAND_SCOPE_VIOLATION');
  });
  it.each([
    ['a path outside the project', patch('*** Add File: ../outside.js', '+x'), 'outside the project'],
    ['an absolute path', patch('*** Add File: /etc/x', '+x'), 'absolute'],
    ['a backslash path', patch('*** Add File: src\\x.js', '+x'), '\\'],
    ['a malformed marker', patch('***  Add File: src/x.js', '+x'), 'not an exact marker'],
    ['an indented marker', patch('  *** Add File: src/x.js', '+x'), 'not an exact marker'],
    ['a patch with no file', patch(), 'names no file'],
    ['a stray Move to', patch('*** Add File: src/a.js', '*** Move to: src/b.js'), 'Move to'],
  ])('denies %s', (_label, text, why) => {
    const r = call(applyPatch(text));
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain(why);
  });
  it.each([
    ['no command', {}],
    ['an empty command', { command: '' }],
    ['a non-string command', { command: 5 }],
  ])('denies an apply_patch with %s', (_label, tool_input) => {
    expect(decision(call({ tool_name: 'apply_patch', tool_input }))).toBe('deny');
  });
  // Review of 0decdee: Rust's trim strips U+0085, so Codex may read these as markers.
  it.each(['\u0085', '\u00a0', '\u2028', '\ufeff', '\u3000'])('denies a marker hidden behind U+%s', (ws) => {
    for (const target of ['../evil.txt', 'src/existing.js']) {
      const r = call(applyPatch(patch('*** Add File: ok.txt', '+x', `${ws}*** Add File: ${target}`, '+y')));
      expect(decision(r)).toBe('deny');
    }
  });
  it.each([
    ['a non-hunk line in a file section', patch('*** Update File: src/existing.js', 'junk', '-one', '+uno'), 'not part of a hunk'],
    ['a line outside any file section', ['*** Begin Patch', 'junk', '*** Add File: src/n.js', '+x', '*** End Patch'].join('\n'), 'outside any file section'],
    ['a line after End Patch', [patch('*** Add File: src/n.js', '+x'), 'junk'].join('\n'), 'outside any file section'],
  ])('denies %s', (_label, text, why) => {
    expect(reason(call(applyPatch(text)))).toContain(why);
  });
  it('denies a path through a junction or directory link that points outside the project', () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-out-')));
    try {
      symlinkSync(outside, join(dir, 'out'), 'junction');
      const r = call(applyPatch(patch('*** Add File: out/x.txt', '+x')));
      expect(decision(r)).toBe('deny');
      expect(reason(r)).toContain('outside the project');
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  it('denies a path through a file symlink that points outside the project, where symlinks can be made', (ctx) => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'cc-codex-out-')));
    try {
      writeFileSync(join(outside, 'secret.txt'), 's');
      try { symlinkSync(join(outside, 'secret.txt'), join(dir, 'src', 'link.txt'), 'file'); } catch { ctx.skip(); }
      const r = call(applyPatch(patch('*** Update File: src/link.txt', '@@', '-s', '+t')));
      expect(reason(r)).toContain('outside the project');
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
  it('denies a path through a dangling link, where symlinks can be made', (ctx) => {
    try { symlinkSync(join(dir, 'nowhere'), join(dir, 'dangling'), 'dir'); } catch { ctx.skip(); }
    expect(reason(call(applyPatch(patch('*** Add File: dangling/x.txt', '+x'))))).toContain('does not resolve');
  });
  it('keeps the strict marker grammar identical to the OpenCode plugin', () => {
    const marker = (file) => /^const MARKER = (.*);$/m.exec(readFileSync(file, 'utf8'))?.[1];
    expect(marker(ADAPTER)).toBeTruthy();
    expect(marker(ADAPTER)).toBe(marker(OPENCODE));
  });
});

describe('identity and collaboration tools (BUG-120)', () => {
  it('a host agent named after a role is not a band role', () => {
    expect(call({ tool_name: 'Bash', tool_input: { command: 'echo hi' }, agent_type: 'docs' })).toBeNull();
  });
  it('a non-band subagent is still caught by Guard 6 during a live run', () => {
    liveRun();
    expect(reason(call({ tool_name: 'spawn_agent', tool_input: {}, agent_type: 'worker' }))).toContain('codex:worker');
  });
  it.each(['collaborationsend_message', 'send_message', 'collaborationfollowup_task', 'followup_task'])('%s from a band role in a live run is denied as SendMessage', (tool_name) => {
    liveRun();
    const r = call({ tool_name, tool_input: { message: 'm' }, agent_type: 'conductor-audit' });
    expect(reason(r)).toContain('ORCH_NESTED_DISPATCH: SendMessage');
  });
  it('an unknown collaboration tool from a band role is denied', () => {
    const r = call({ tool_name: 'collaborationclose_agent', tool_input: {}, agent_type: 'conductor-audit' });
    expect(decision(r)).toBe('deny');
    expect(reason(r)).toContain('collaborationclose_agent');
  });
  it.each(['spawn_agents_on_csv', 'close_agent', 'wait_agent'])('the unknown multi-agent tool %s from a band role is denied', (tool_name) => {
    expect(decision(call({ tool_name, tool_input: {}, agent_type: 'conductor-audit' }))).toBe('deny');
  });
  it('multi_agent__spawn_agent from a band role in a live run is denied as Agent', () => {
    liveRun();
    expect(reason(call({ tool_name: 'multi_agent__spawn_agent', tool_input: {}, agent_type: 'conductor-audit' }))).toContain('ORCH_NESTED_DISPATCH: Agent');
  });
  it('an unknown collaboration tool from the main session passes', () => {
    expect(call({ tool_name: 'collaborationclose_agent', tool_input: {} })).toBeNull();
  });
  it.each([['an empty agent_type', ''], ['a non-string agent_type', 7]])('denies %s', (_label, agent_type) => {
    expect(decision(call({ tool_name: 'Bash', tool_input: { command: 'echo hi' }, agent_type }))).toBe('deny');
  });
});
