// FEAT-088: scripts/session-env.mjs picks the session id of the harness that runs the agent.
import { describe, it, expect } from 'vitest';
import { NO_SESSION_ID, sessionIdFrom, sessionIdConflict } from '../../scripts/session-env.mjs';

describe('sessionIdFrom [FEAT-088]', () => {
  it.each([
    ['only Claude Code: its value, untouched', { CLAUDE_CODE_SESSION_ID: ' cc-1 ' }, ' cc-1 '],
    ['only Claude Code, empty: empty, as before', { CLAUDE_CODE_SESSION_ID: '' }, ''],
    ['neither: undefined, as before', {}, undefined],
    ['only Codex: the Codex id', { CODEX_SESSION_ID: 'cx-1' }, 'cx-1'],
    ['both: Codex wins, since an inherited Claude Code id is not this agent\'s', { CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: 'cx-1' }, 'cx-1'],
    ['a blank Codex id counts as unset', { CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: '  ' }, 'cc-1'],
    ['a Codex id is trimmed', { CODEX_SESSION_ID: ' cx-1\n' }, 'cx-1'],
    ['[FEAT-099] only Antigravity: the root conversation id, trimmed', { ANTIGRAVITY_ROOT_CONVERSATION_ID: ' ag-1\n' }, 'ag-1'],
    ['[FEAT-099] a subagent\'s own conversation id is never read', { ANTIGRAVITY_CONVERSATION_ID: 'child' }, undefined],
    ['[FEAT-099] Antigravity wins over Claude Code', { CLAUDE_CODE_SESSION_ID: 'cc-1', ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' }, 'ag-1'],
    ['[FEAT-099] Codex wins over Antigravity', { CODEX_SESSION_ID: 'cx-1', ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' }, 'cx-1'],
    ['[FEAT-099] a blank Antigravity id counts as unset', { CLAUDE_CODE_SESSION_ID: 'cc-1', ANTIGRAVITY_ROOT_CONVERSATION_ID: ' ' }, 'cc-1'],
  ])('%s', (_name, env, expected) => {
    expect(sessionIdFrom(env)).toBe(expected);
  });
});

describe('sessionIdConflict [#538]', () => {
  it('names both variables and the fix when both ids are set and differ', () => {
    const text = sessionIdConflict({ CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: 'cx-1' });
    expect(text).toContain('CODEX_SESSION_ID and CLAUDE_CODE_SESSION_ID are both set and differ');
    expect(text).toContain('Working in Codex, unset CLAUDE_CODE_SESSION_ID; working in Claude Code, unset CODEX_SESSION_ID.');
  });
  it.each([
    ['Antigravity and Claude Code', { CLAUDE_CODE_SESSION_ID: 'cc-1', ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' },
      'ANTIGRAVITY_ROOT_CONVERSATION_ID and CLAUDE_CODE_SESSION_ID are both set and differ',
      'Working in Antigravity, unset CLAUDE_CODE_SESSION_ID; working in Claude Code, unset ANTIGRAVITY_ROOT_CONVERSATION_ID.'],
    ['Codex and Antigravity', { CODEX_SESSION_ID: 'cx-1', ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' },
      'CODEX_SESSION_ID and ANTIGRAVITY_ROOT_CONVERSATION_ID are both set and differ',
      'Working in Codex, unset ANTIGRAVITY_ROOT_CONVERSATION_ID; working in Antigravity, unset CODEX_SESSION_ID.'],
    ['all three, two of them equal', { CODEX_SESSION_ID: 'x', CLAUDE_CODE_SESSION_ID: 'x', ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' },
      'CODEX_SESSION_ID, ANTIGRAVITY_ROOT_CONVERSATION_ID and CLAUDE_CODE_SESSION_ID are all set and differ',
      'working in Antigravity, unset CODEX_SESSION_ID and CLAUDE_CODE_SESSION_ID;'],
  ])('[FEAT-099] names the variables and the fix for %s', (_name, env, differ, fix) => {
    expect(sessionIdConflict(env)).toContain(differ);
    expect(sessionIdConflict(env)).toContain(fix);
  });
  it.each([
    [{ ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-1' }], [{ ANTIGRAVITY_ROOT_CONVERSATION_ID: 'same', CLAUDE_CODE_SESSION_ID: 'same' }],
    [{ ANTIGRAVITY_ROOT_CONVERSATION_ID: ' ', CLAUDE_CODE_SESSION_ID: 'cc-1' }],
    [{}], [{ CLAUDE_CODE_SESSION_ID: 'cc-1' }], [{ CODEX_SESSION_ID: 'cx-1' }],
    [{ CLAUDE_CODE_SESSION_ID: 'same', CODEX_SESSION_ID: 'same' }], [{ CLAUDE_CODE_SESSION_ID: 'cc-1', CODEX_SESSION_ID: ' ' }],
  ])('says nothing for %j', (env) => {
    expect(sessionIdConflict(env)).toBeNull();
  });
});

describe('NO_SESSION_ID [FEAT-099]', () => {
  it('names every variable a run can bind to', () => {
    expect(NO_SESSION_ID).toBe('none of CODEX_SESSION_ID, ANTIGRAVITY_ROOT_CONVERSATION_ID and CLAUDE_CODE_SESSION_ID is set, so Guard 6 could never bind this run');
  });
});
