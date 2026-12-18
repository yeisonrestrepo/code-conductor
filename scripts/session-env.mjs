// FEAT-088: the session id a run binds to, from the harness's own variable. Claude Code sets
// CLAUDE_CODE_SESSION_ID and Codex sets CODEX_SESSION_ID, each to the id its hooks receive as
// session_id. Codex wins when both are set: a Codex session started from a Claude Code terminal
// inherits CLAUDE_CODE_SESSION_ID, and binding to it would leave Guard 6 watching the wrong session.
// With no Codex id, the Claude Code value is returned untouched, so Claude Code behaves as before.
export function sessionIdFrom(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  return codex || env.CLAUDE_CODE_SESSION_ID;
}

// Both variables are inherited, so nothing tells a Codex session inside a Claude Code terminal from the reverse, and a
// run bound to the wrong id is one Guard 6 never enforces. BUG-124: start and resume refuse instead of picking one.
export function sessionIdConflict(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  const claude = (env.CLAUDE_CODE_SESSION_ID ?? '').trim();
  if (!codex || !claude || codex === claude) return null;
  return 'CODEX_SESSION_ID and CLAUDE_CODE_SESSION_ID are both set and differ, so the guards could miss this run. '
    + 'Working in Codex, unset CLAUDE_CODE_SESSION_ID; working in Claude Code, unset CODEX_SESSION_ID. '
    + 'Do it in that terminal, restart the agent there and run this again';
}
