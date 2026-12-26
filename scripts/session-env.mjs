// FEAT-088: the session id a run binds to, from the harness's own variable. Each harness sets its own to the id its
// hooks receive as session_id. Antigravity has two: a subagent's shell carries its own ANTIGRAVITY_CONVERSATION_ID, and
// the root id is the one its guard adapter gives Guard 6 (FEAT-099, measured on agy 1.5.20).
// The order is the precedence. A Codex or Antigravity session started from a Claude Code terminal inherits
// CLAUDE_CODE_SESSION_ID, and binding to it would leave Guard 6 watching the wrong session.
const HARNESSES = [
  { name: 'Codex', variable: 'CODEX_SESSION_ID' },
  { name: 'Antigravity', variable: 'ANTIGRAVITY_ROOT_CONVERSATION_ID' },
  { name: 'Claude Code', variable: 'CLAUDE_CODE_SESSION_ID' },
];

const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export const NO_SESSION_ID = `none of ${listed(HARNESSES.map((h) => h.variable))} is set, so Guard 6 could never bind this run`;

// With no other id, the Claude Code value is returned untouched, so Claude Code behaves as before.
export function sessionIdFrom(env = process.env) {
  const codex = (env.CODEX_SESSION_ID ?? '').trim();
  const antigravity = (env.ANTIGRAVITY_ROOT_CONVERSATION_ID ?? '').trim();
  return codex || antigravity || env.CLAUDE_CODE_SESSION_ID;
}

// The variables are inherited, so nothing tells a Codex session inside a Claude Code terminal from the reverse, and a
// run bound to the wrong id is one Guard 6 never enforces. #538: start and resume refuse instead of picking one.
export function sessionIdConflict(env = process.env) {
  const set = HARNESSES.filter(({ variable }) => (env[variable] ?? '').trim() !== '');
  if (new Set(set.map(({ variable }) => env[variable].trim())).size < 2) return null;
  const fixes = set.map((own) => `working in ${own.name}, unset ${listed(set.filter((h) => h !== own).map((h) => h.variable))}`).join('; ');
  return `${listed(set.map((h) => h.variable))} are ${set.length === 2 ? 'both' : 'all'} set and differ, so the guards could miss this run. `
    + `${fixes[0].toUpperCase()}${fixes.slice(1)}. `
    + 'Do it in that terminal, restart the agent there and run this again';
}
