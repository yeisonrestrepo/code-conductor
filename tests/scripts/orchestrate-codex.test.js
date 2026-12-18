// FEAT-088: a run binds to Codex's session id, and starts with every child process run through files,
// as it must inside Codex's default sandbox. The shared fixture is tests/helpers/orchestrate-fixture.js.
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { RUN_FILE } from '../../scripts/orchestrate.mjs';
import { agents, configured, envelope, orch, root, runFile } from '../helpers/orchestrate-fixture.js';

const SANDBOX = { CODEX_SANDBOX_NETWORK_DISABLED: '1' };
const startConfigured = (opts) => { agents(); configured()(); return orch(['start', 'FEAT-011'], opts); };

describe('session id on Codex [FEAT-088]', () => {
  it('start binds the run to CODEX_SESSION_ID when it is the only id', () => {
    const r = startConfigured({ sid: null, env: { CODEX_SESSION_ID: 'codex-1' } });
    expect(r.status).toBe(0);
    expect(runFile().session_id).toBe('codex-1');
  });

  it('start binds to CODEX_SESSION_ID over an inherited CLAUDE_CODE_SESSION_ID', () => {
    expect(startConfigured({ sid: 'sess-1', env: { CODEX_SESSION_ID: 'codex-1' } }).status).toBe(0);
    expect(runFile().session_id).toBe('codex-1');
  });

  it('with neither id, start still halts ORCH_NO_SESSION_ID with the same reason', () => {
    const r = startConfigured({ sid: null });
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_NO_SESSION_ID: CLAUDE_CODE_SESSION_ID is absent or empty, so Guard 6 could never bind this run');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });
});

describe('inside the Codex sandbox [FEAT-088]', () => {
  it('starts a run, installs a role and ends, with child processes run through files', () => {
    const env = { CODEX_SESSION_ID: 'codex-1', ...SANDBOX };
    const started = startConfigured({ sid: null, env });
    expect(started.err).toBe('');
    expect(started.status).toBe(0);
    expect(runFile()).toMatchObject({ session_id: 'codex-1', test_command: 'npm test' });
    expect(orch(['install', 'spec'], { sid: null, env }).status).toBe(0);
    expect(envelope().sys.role).toBe('spec');
    expect(orch(['end', '--abandon'], { sid: null, env }).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('records the same run as outside it', () => {
    startConfigured({});
    const piped = runFile();
    orch(['end', '--abandon']);
    startConfigured({ env: SANDBOX });
    const { started: _a, ...filed } = runFile();
    const { started: _b, ...pipedRest } = piped;
    expect(filed).toEqual(pipedRest);
  });
});
