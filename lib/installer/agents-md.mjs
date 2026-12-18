// BUG-118: a --codex install writes the project rules to AGENTS.md, the file Codex reads, instead
// of CLAUDE.md. A CLAUDE.md already in the project (an earlier --codex install, or a project that
// also uses Claude Code) is never deleted: its filled fields are carried to AGENTS.md once, and it
// gains an `@AGENTS.md` import so Claude Code reads the same rules.
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { backupFile, mergeFileInto, resolveRealTarget, writeAtomic } from './file-merge.mjs';
import { SENTINEL_START, detectEol, mergeClaudeMdText } from './merge-md.mjs';

export const AGENTS_MD = 'AGENTS.md';
export const AGENTS_IMPORT = '@AGENTS.md';
// The field lines the scripts read: the identity and command fields, then the recorded locations.
const CARRIED = ['Name', 'Description', 'Stack', 'Language', 'Build', 'Test', 'Lint', 'Format', 'Setup', 'Specs', 'Plans', 'Test files', 'Role models'];
const UNFILLED = new Set(['', '<command>']);
const FIELD_LINE = /^- ([A-Za-z ]+):(?: (.*))?$/;

// The real file's text, or null when there is no regular file to read.
function readReal(path) {
  const t = resolveRealTarget(path);
  if (!t.exists || t.isDir || t.dangling) return null;
  try { return { realPath: t.realPath, text: readFileSync(t.realPath, 'utf8') }; } catch { return null; }
}

// True when p sits strictly inside root. Both sides are real paths, so a symlinked project
// directory compares equal to itself.
export function isInside(root, p) {
  const r = relative(root, p);
  return r !== '' && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r);
}

const hasBlock = (text) => text.split('\n').some((l) => l.trim() === SENTINEL_START);

// Field lines above the managed block only: the block is installer-owned and refreshed on every run.
function fieldsOf(text) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const end = lines.findIndex((l) => l.trim() === SENTINEL_START);
  const fields = new Map();
  for (const line of end === -1 ? lines : lines.slice(0, end)) {
    const m = FIELD_LINE.exec(line);
    if (m && CARRIED.includes(m[1]) && !fields.has(m[1])) fields.set(m[1], (m[2] ?? '').trim());
  }
  return fields;
}

// Fills a field AGENTS.md leaves blank, at a placeholder or at the template's default; a value the
// host set is never replaced. A field AGENTS.md lacks goes just above the managed block.
export function carryFields(claudeText, agentsText, templateText) {
  const template = fieldsOf(templateText);
  const target = fieldsOf(agentsText);
  const eol = detectEol(agentsText);
  const cr = eol === '\r\n' ? '\r' : '';
  const lines = agentsText.split('\n');
  const added = [];
  const carried = [];
  for (const [label, value] of fieldsOf(claudeText)) {
    if (UNFILLED.has(value)) continue;
    if (!target.has(label)) { added.push(`- ${label}: ${value}${cr}`); carried.push(label); continue; }
    const current = target.get(label);
    if (current === value || !(UNFILLED.has(current) || current === template.get(label))) continue;
    const at = lines.findIndex((l) => FIELD_LINE.exec(l.replace(/\r$/, ''))?.[1] === label);
    lines[at] = `- ${label}: ${value}${cr}`;
    carried.push(label);
  }
  if (added.length) lines.splice(lines.findIndex((l) => l.trim() === SENTINEL_START), 0, ...added, cr);
  return { text: lines.join('\n'), carried };
}

// Appended once, after a backup; the rest of CLAUDE.md is the host's and stays as it is.
export function withImport(text) {
  if (text.split('\n').some((l) => l.trim() === AGENTS_IMPORT)) return null;
  const eol = detectEol(text);
  if (text === '') return `${AGENTS_IMPORT}${eol}`;
  return `${text}${text.endsWith('\n') ? eol : eol + eol}${AGENTS_IMPORT}${eol}`;
}

// `transform` renders the template for the Codex-only layout (FEAT-085); CLAUDE.md, which Claude
// Code reads, keeps the untransformed block.
export function installAgentsMd(templatePath, cwd, { warn, report, onBackup, transform = (t) => t }) {
  const agentsPath = join(cwd, AGENTS_MD);
  const before = readReal(agentsPath);
  const firstCodexInstall = !(before && hasBlock(before.text));
  mergeFileInto(templatePath, agentsPath, mergeClaudeMdText, { warn, transform, onBackup: onBackup(AGENTS_MD, 'merging') });
  const agents = readReal(agentsPath);
  const claudePath = join(cwd, 'CLAUDE.md');
  const claude = readReal(claudePath);
  // Without the block, the scripts keep reading CLAUDE.md, so nothing points at AGENTS.md.
  if (!agents || !hasBlock(agents.text) || !claude) return;
  // Security: the carried lines are repository-controlled text. An AGENTS.md symlinked outside the
  // project (a shell startup file, say) may receive the fixed template block, as CLAUDE.md always
  // could, but never a line copied from the checkout.
  if (firstCodexInstall && !isInside(realpathSync(cwd), realpathSync(agents.realPath))) {
    warn('code-conductor: AGENTS.md resolves outside the project; its fields were not copied from CLAUDE.md');
  } else if (firstCodexInstall) {
    carryInto(agents, claude.text, transform(readFileSync(templatePath, 'utf8')), report);
  }
  refreshOldBlock(templatePath, claudePath, claude.text, { warn, onBackup });
  addImport(readReal(claudePath), { warn, report, onBackup });
}

// A CLAUDE.md that still carries a managed block from an earlier install gets that block's
// interior refreshed, as a Claude Code install would, so Claude Code never reads stale rules
// beside the imported AGENTS.md. A CLAUDE.md without a block is never given one.
function refreshOldBlock(templatePath, claudePath, claudeText, { warn, onBackup }) {
  if (!hasBlock(claudeText)) return;
  mergeFileInto(templatePath, claudePath, mergeClaudeMdText, { warn, onBackup: onBackup('CLAUDE.md', 'refreshing its managed block') });
}

function carryInto(agents, claudeText, templateText, report) {
  const { text, carried } = carryFields(claudeText, agents.text, templateText);
  if (!carried.length) return;
  writeAtomic(agents.realPath, text);
  report(`code-conductor: copied ${carried.length} filled field${carried.length === 1 ? '' : 's'} from CLAUDE.md to AGENTS.md, the file Codex reads (${carried.join(', ')})`);
}

function addImport(claude, { warn, report, onBackup }) {
  if (!claude) return;
  const next = withImport(claude.text);
  if (next === null) return;
  let backup;
  try { backup = backupFile(claude.realPath); } catch (err) {
    warn(`code-conductor: skipping the @AGENTS.md import in CLAUDE.md — could not back it up (${err.code || err.message}); nothing was written`);
    return;
  }
  onBackup('CLAUDE.md', 'adding the @AGENTS.md import')(backup);
  try { writeAtomic(claude.realPath, next); } catch (err) {
    warn(`code-conductor: could not write CLAUDE.md (${err.code || err.message}); it is unchanged, and its backup is ${backup}`);
    return;
  }
  report('code-conductor: CLAUDE.md now imports AGENTS.md with an @AGENTS.md line, so Claude Code and Codex read the same rules; CLAUDE.md was not otherwise changed');
}
