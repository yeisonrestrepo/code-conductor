// FEAT-088: scripts/session-env.mjs picks the session id of the harness that runs the agent.
import { describe, it, expect } from 'vitest';
import { sessionIdFrom, sessionIdConflict } from '../../scripts/session-env.mjs';

describe('sessionIdFrom [FEAT-088]', () => {
  it.each([
    ['only Claude Code: its value, untouched', { CLAUDE_CODE_SESSION_ID: ' cc-1 ' }, ' cc-1 '],
    ['only Claude Code, empty: empty, as before', { CLAUDE_CODE_SESSION_ID: '' }, ''],
    ['neither: undefined, as before', {}, undefined],
    ['only Codex: the Codex id', { CODEX_SESSION_ID: 'cx-1' }, 'cx-1'],
    ['both: Codex wins, since an inherited Claude Code id is not this agent\'s', { CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: 'cx-1' }, 'cx-1'],
    ['a blank Codex id counts as unset', { CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: '  ' }, 'cc-1'],
    ['a Codex id is trimmed', { CODEX_SESSION_ID: ' cx-1\n' }, 'cx-1'],
  ])('%s', (_name, env, expected) => {
    expect(sessionIdFrom(env)).toBe(expected);
  });
});

describe('sessionIdConflict [BUG-124]', () => {
  it('names both variables and the fix when both ids are set and differ', () => {
    const text = sessionIdConflict({ CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: 'cx-1' });
    expect(text).toContain('CODEX_SESSION_ID and CLAUDE_CODE_SESSION_ID are both set and differ');
    expect(text).toContain('Working in Codex, unset CLAUDE_CODE_SESSION_ID; working in Claude Code, unset CODEX_SESSION_ID.');
  });
  it.each([
    [{}], [{ CLAUDE_CODE_SESSION_ID: 'cc-1' }], [{ CODEX_SESSION_ID: 'cx-1' }],
    [{ CLAUDE_CODE_SESSION_ID: 'same', CODEX_SESSION_ID: 'same' }], [{ CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: ' ' }],
  ])('says nothing for %j', (env) => {
    expect(sessionIdConflict(env)).toBeNull();
  });
});
