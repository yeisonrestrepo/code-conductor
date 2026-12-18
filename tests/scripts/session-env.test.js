// FEAT-088: scripts/session-env.mjs picks the session id of the harness that runs the agent.
import { describe, it, expect } from 'vitest';
import { sessionIdFrom } from '../../scripts/session-env.mjs';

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
