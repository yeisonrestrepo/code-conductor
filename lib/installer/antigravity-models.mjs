// FEAT-096: the project's own model tiers for the Antigravity band agents, from .claude/conductor.json:
//   { "antigravity": { "roleModels": { "qa": "pro" } } }
// The file can come with a cloned repository, so it is untrusted: a tier reaches an agent's YAML
// only as one of ANTIGRAVITY_MODEL_TIERS, and a role only as an agent the template ships.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeNoFollow } from './codex-runtime.mjs';
import { AGENT_NAME_PREFIX, ANTIGRAVITY_MODEL_TIERS, ANTIGRAVITY_PLUGIN_DIR } from './harness-commands.mjs';

const CONFIG = '.claude/conductor.json';
const AGENTS_DIR = `${ANTIGRAVITY_PLUGIN_DIR}/agents`;
const MAX_QUOTED = 80;

const agentRel = (role) => `${AGENTS_DIR}/${AGENT_NAME_PREFIX}${role}.md`;
const inTree = (root, rel) => join(root, ...rel.split('/'));

function invalid(reason) {
  return Object.assign(new Error(`${CONFIG}${reason}`), { code: 'ROLE_MODELS_INVALID' });
}

// JSON.stringify leaves DEL, the C1 controls and the bidirectional marks as they are, and a terminal acts on them.
function quoted(value) {
  const text = (JSON.stringify(value) ?? String(value)).replace(/[\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return text.length > MAX_QUOTED ? `${text.slice(0, MAX_QUOTED)}...` : text;
}

function asObject(value, what) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(`: ${what} must be a JSON object`);
  return value;
}

function readConfig(cwd) {
  const file = inTree(cwd, CONFIG);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (!stat.isFile()) throw invalid(' is not a regular file');
  let parsed;
  try {
    // PowerShell 5.1 writes a BOM, which JSON.parse rejects.
    parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    // The parser's own message quotes the file, which may hold anything.
    throw invalid(' is not valid JSON; fix it, since it may set antigravity.roleModels');
  }
  return asObject(parsed, 'the file');
}

function shippedRoles(templateRoot) {
  const dir = inTree(templateRoot, AGENTS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.startsWith(AGENT_NAME_PREFIX) && f.endsWith('.md'))
    .map((f) => f.slice(AGENT_NAME_PREFIX.length, -'.md'.length))
    .sort();
}

function toTier(role, value) {
  const wanted = typeof value === 'string' ? value.trim().toLowerCase() : null;
  const tier = ANTIGRAVITY_MODEL_TIERS.find((t) => t === wanted);
  if (tier) return tier;
  throw invalid(`: antigravity.roleModels sets "${role}" to ${quoted(value)}, which Antigravity CLI does not accept in an agent file; use one of ${ANTIGRAVITY_MODEL_TIERS.join(', ')}`);
}

// The overrides as [role, tier] pairs. Throws on anything it cannot apply: agy skips an agent whose
// model it does not know, so a wrong value would remove the role instead of changing its model.
export function readRoleModels(templateRoot, cwd) {
  const { antigravity = {} } = readConfig(cwd);
  const { roleModels = {} } = asObject(antigravity, 'antigravity');
  const roles = shippedRoles(templateRoot);
  return Object.entries(asObject(roleModels, 'antigravity.roleModels')).map(([role, value]) => {
    if (!roles.includes(role)) throw invalid(`: antigravity.roleModels names the unknown role ${quoted(role)}; the roles are ${roles.join(', ')}`);
    return [role, toTier(role, value)];
  });
}

// Runs after the plugin is copied, so a role without an override has its shipped tier again.
export function applyRoleModels(templateRoot, cwd, roleModels, { warn, report }) {
  const applied = roleModels.filter(([role, tier]) => {
    const rel = agentRel(role);
    const text = readFileSync(inTree(templateRoot, rel), 'utf8').replace(/^model: .*$/m, `model: ${tier}`);
    return writeNoFollow(cwd, rel, text, warn);
  });
  if (applied.length === 0) return;
  report(`code-conductor: set the Antigravity model tiers from ${CONFIG}: ${applied.map((pair) => pair.join('=')).join(', ')}`);
}
