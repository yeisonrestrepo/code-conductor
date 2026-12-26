// FEAT-099: on the Antigravity CLI a run binds to the root conversation id agy exports to every run_command shell,
// which is the id the agy adapter gives the guard. The shared fixture is tests/helpers/orchestrate-fixture.js.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RUN_FILE } from '../../scripts/orchestrate.mjs';
import { REPO_ROOT, agents, configured, envelope, orch, putDoc, root, runFile, say } from '../helpers/orchestrate-fixture.js';
import { FIXTURE_CONVERSATION, fixtureTranscript, runCommand, writeFile } from '../fixtures/antigravity-payloads.js';

const agy = (id = 'ag-1') => ({ sid: null, env: { ANTIGRAVITY_ROOT_CONVERSATION_ID: id } });
const startConfigured = (opts) => { agents(); configured()(); return orch(['start', 'FEAT-011'], opts); };

describe('session id on Antigravity [FEAT-099]', () => {
  it('start binds the run to the root conversation, and the later verbs find it there', () => {
    expect(startConfigured(agy())).toMatchObject({ status: 0, err: '' });
    expect(runFile().session_id).toBe('ag-1');
    expect(orch(['install', 'spec'], agy()).status).toBe(0);
    expect(envelope().sys.role).toBe('spec');
    putDoc('spec', '# Demo spec\n');
    expect(orch(['handback', 'spec'], { ...agy(), input: say('spec', 'boundary_routed') })).toMatchObject({ status: 0, err: '' });
    expect(orch(['end', '--abandon'], agy()).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('another conversation does not find the run', () => {
    expect(startConfigured(agy()).status).toBe(0);
    expect(orch(['install', 'spec'], agy('ag-2')).status).not.toBe(0);
    expect(runFile().session_id).toBe('ag-1');
  });

  it('start refuses in an agy opened from a Claude Code terminal, and writes nothing', () => {
    agents(); configured()();
    const before = readdirSync(root, { recursive: true }).sort();
    const r = orch(['start', 'FEAT-011'], { ...agy(), sid: 'sess-1' });
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: ORCH_SESSION_ID_CONFLICT: .*in Antigravity, unset CLAUDE_CODE_SESSION_ID;/);
    expect(readdirSync(root, { recursive: true }).sort()).toEqual(before);
  });
});

// The adapter gives the guard the conversation id agy exports, so a run the CLI starts is the one the guard enforces.
describe('a run started on Antigravity is enforced by the agy guard [FEAT-099]', () => {
  const layHooks = () => {
    for (const dir of ['.claude/hooks', '.agents/hooks']) cpSync(join(REPO_ROOT, 'project-template', dir), join(root, dir), { recursive: true });
    mkdirSync(dirname(fixtureTranscript(root)), { recursive: true });
    writeFileSync(fixtureTranscript(root), `${JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi' })}\n`);
  };
  const judge = (event) => {
    const r = spawnSync(process.execPath, ['hooks/conductor-guard.mjs'], { cwd: join(root, '.agents'), input: JSON.stringify(event), encoding: 'utf8', timeout: 60000 });
    expect(r.status).toBe(0);
    return r.stdout.trim() === '' ? '' : JSON.parse(r.stdout).reason;
  };

  it('denies a repository write once the run is live, and allows the hand-back file and command', () => {
    layHooks();
    expect(judge(writeFile(root, 'fresh.txt'))).toBe('');
    expect(startConfigured(agy(FIXTURE_CONVERSATION)).status).toBe(0);
    expect(judge(writeFile(root, 'fresh.txt'))).toMatch(/^Guard 6: ORCH_WRITE_DENIED/);
    expect(judge(writeFile(root, join('.conductor', 'handback', 'spec.txt')))).toBe('');
    const powershellForm = 'cmd /c "node .claude/scripts/orchestrate.mjs handback spec < .conductor/handback/spec.txt"';
    expect(judge(runCommand(root, { CommandLine: powershellForm }))).toBe('');
  });

  it('does not enforce a run another conversation started', () => {
    layHooks();
    expect(startConfigured(agy('ag-other')).status).toBe(0);
    expect(judge(writeFile(root, 'fresh.txt'))).toBe('');
  });
});
