// FEAT-088: the session id a run binds to, from the harness's own variable. Claude Code sets
// CLAUDE_CODE_SESSION_ID and Codex sets CODEX_SESSION_ID, each to the id its hooks receive as
// session_id. Codex wins when both are set: a Codex session started from a Claude Code terminal
// inherits CLAUDE_CODE_SESSION_ID, and binding to it would leave Guard 6 watching the wrong session.
// With no Codex id, the Claude Code value is returned untouched, so Claude Code behaves as before.
export function sessionIdFrom(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  return codex || env.CLAUDE_CODE_SESSION_ID;
}
