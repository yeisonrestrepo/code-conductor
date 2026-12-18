// The PreToolUse payload fields the guard adapter and .claude/hooks/pre-tool-use.mjs read,
// per call kind, as codex-cli 0.178.0 sends them (measured 2026-12-17 with the mock provider).
// The live suite checks every recorded payload against this table, so a Codex release that
// renames or retypes one of them fails CI instead of silently opening the guard.
// `type` checks typeof (with 'object' meaning a plain object); `equals` pins a value.
const COMMON = {
  session_id: { type: 'string' },
  cwd: { type: 'string' },
  hook_event_name: { equals: 'PreToolUse' },
  tool_name: { type: 'string' },
  tool_input: { type: 'object' },
};

export const RELIED_ON = {
  bash: { ...COMMON, tool_name: { equals: 'Bash' }, 'tool_input.command': { type: 'string' } },
  apply_patch: { ...COMMON, tool_name: { equals: 'apply_patch' }, 'tool_input.command': { type: 'string' } },
  // Codex joins the namespace and the name with nothing between them.
  spawn_agent: { ...COMMON, tool_name: { equals: 'collaborationspawn_agent' }, 'tool_input.message': { type: 'string' }, 'tool_input.task_name': { type: 'string' } },
  // A subagent's own call is told apart from the parent's only by these two fields.
  subagent_bash: { ...COMMON, tool_name: { equals: 'Bash' }, 'tool_input.command': { type: 'string' }, agent_id: { type: 'string' }, agent_type: { type: 'string' } },
};

const valueAt = (obj, path) => path.split('.').reduce((v, key) => (v === null || v === undefined ? undefined : v[key]), obj);

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Every way `payload` departs from the fields recorded for `kind`; empty when it matches.
export function shapeErrors(payload, kind) {
  const fields = RELIED_ON[kind];
  if (!fields) return [`unknown payload kind "${kind}"`];
  const errors = [];
  for (const [path, rule] of Object.entries(fields)) {
    const value = valueAt(payload, path);
    if ('equals' in rule && value !== rule.equals) errors.push(`${kind}: ${path} is ${JSON.stringify(value)}, expected ${JSON.stringify(rule.equals)}`);
    if ('type' in rule && typeOf(value) !== rule.type) errors.push(`${kind}: ${path} is ${typeOf(value)}, expected ${rule.type}`);
  }
  return errors;
}
