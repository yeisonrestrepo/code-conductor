// FEAT-088: the session id a run binds to, from the harness's own variable. Claude Code sets
// CLAUDE_CODE_SESSION_ID and Codex sets CODEX_SESSION_ID, each to the id its hooks receive as
// session_id. Codex wins when both are set: a Codex session started from a Claude Code terminal
// inherits CLAUDE_CODE_SESSION_ID, and binding to it would leave Guard 6 watching the wrong session.
// With no Codex id, the Claude Code value is returned untouched, so Claude Code behaves as before.
export function sessionIdFrom(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  return codex || env.CLAUDE_CODE_SESSION_ID;
}

// Both variables are inherited, so nothing tells a Codex session inside a Claude Code terminal from the reverse. In the
// reverse the run is bound to a session Guard 6 never sees, so the person starting it is told which id won.
export function sessionIdWarning(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  const claude = (env.CLAUDE_CODE_SESSION_ID ?? '').trim();
  if (!codex || !claude || codex === claude) return null;
  return 'CODEX_SESSION_ID and CLAUDE_CODE_SESSION_ID are both set and differ; this run is bound to CODEX_SESSION_ID. '
    + 'In Codex that is right. In Claude Code, Guard 6 does not enforce this run: end it, unset CODEX_SESSION_ID in that terminal, restart Claude Code there and start again';
}
