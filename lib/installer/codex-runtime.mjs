// FEAT-085 (#485): the Codex-only layout. A project that uses only Codex gets no .claude/:
// code lives in .codex/ (read-only to the agent under Codex's sandbox, so it cannot edit its
// own guard) and state in .conductor/memory/ (which the agent has to write).
// The shipped sources are never edited for this, so a Claude Code install stays byte for
// byte: the installer writes RENDERS of them through one ordered rule table. A render is a
// derived copy, as the Codex skills are of the commands, never a second source.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

// Only project-relative paths move: a path after `/`, a word char, `.`, `~`, `$` or `-` is
// nested (project-template/.claude/...) or in the home folder (~/.claude/...), and stays.
const NN = String.raw`(?<![\w/.~$-])`;
const at = (pattern) => new RegExp(`${NN}${pattern}`, 'g');
const literal = (text) => () => text;

// Ordered: specific rules before the generic ones they would otherwise shadow.
export const CODEX_PATH_RULES = [
  // Shell forms rooted at the project or at the walk directory.
  [/\$\{CC_PROJECT_ROOT:-\.\}\/\.claude\/memory/g, literal('${CC_PROJECT_ROOT:-.}/.conductor/memory')],
  [/\$_dir\/\.claude\/memory/g, literal('$_dir/.conductor/memory')],
  [/\$HOME\/\.claude\/logs/g, literal('${CC_PROJECT_ROOT:-.}/.conductor/logs')],
  // The Guard 3 allowlist is operator policy: read-only beside the guard, not in memory.
  [at(String.raw`\.claude/memory/bash-scan-allowlist\.txt`), literal('.codex/bash-scan-allowlist.txt')],
  [/'\.claude', 'memory', 'bash-scan-allowlist\.txt'/g, literal("'.codex', 'bash-scan-allowlist.txt'")],
  [/mkdirSync\(join\(dir, '\.claude', 'memory'\), \{ recursive: true \}\);/g, literal("mkdirSync(join(dir, '.codex'), { recursive: true });")],
  // CONTROL_PLANE: the whole .codex/ tree is control plane in this layout.
  [/'\.claude\/hooks\/\*\*'/g, literal("'.codex/**'")],
  [at(String.raw`\.claude/release-profile\.json`), literal('.conductor/memory/release-profile.json')],
  [at(String.raw`\.claude/memory`), literal('.conductor/memory')],
  [at(String.raw`\.claude/\.flow-events`), literal('.conductor/.flow-events')],
  [at(String.raw`\.claude/(scripts|hooks|lib)\b`), (_, dir) => `.codex/${dir}`],
  [/'\.claude', 'memory'/g, literal("'.conductor', 'memory'")],
  [/'\.claude', '\.flow-events\.jsonl'/g, literal("'.conductor', '.flow-events.jsonl'")],
  [/'\.claude', '(scripts|hooks)'/g, (_, dir) => `'.codex', '${dir}'`],
  // Project-root lookups that recognise the install by its folder.
  [/basename\(parent\) === '\.claude'/g, literal("basename(parent) === '.codex'")],
  [/\[RUN_FILE, '\.claude'\]/g, literal("[RUN_FILE, '.codex']")],
  [/existsSync\(join\(dir, '\.claude'\)\)/g, literal("existsSync(join(dir, '.codex'))")],
  [/dir === '\.claude' && \(file === '\.flow-events/g, literal("dir === '.conductor' && (file === '.flow-events")],
  // The managed .gitignore block ignores .conductor/ whole; memory must stay committable.
  [/^\.conductor\/(\r?)$/gm, (_, cr) => `.conductor/*${cr}\n!.conductor/memory/${cr}`],
];

export const toCodexPaths = (text) => CODEX_PATH_RULES.reduce((out, [re, to]) => out.replace(re, to), text);

// Codex only when no other harness needs .claude/: OpenCode and Antigravity both wrap
// .claude/hooks/pre-tool-use.mjs, and --claude asks for Claude Code explicitly.
export const isCodexOnly = ({ codex = false, claude = false, opencode = false, antigravity = false } = {}) =>
  codex && !claude && !opencode && !antigravity;

// The hooks the Codex adapters run; the .ps1 and post-compact hooks are Claude Code's only.
const RUNTIME_HOOKS = ['pre-tool-use.mjs', 'context-guard.sh', 'verbosity-remind.sh'];

// [{ source, target }], both '/'-separated: source relative to the asset root, target to the project.
export function codexRuntimeFiles(assetRoot) {
  const files = RUNTIME_HOOKS.map((name) => ({ source: `project-template/.claude/hooks/${name}`, target: `.codex/hooks/${name}` }));
  const scripts = join(assetRoot, 'scripts');
  if (existsSync(scripts)) {
    for (const name of readdirSync(scripts).sort()) files.push({ source: `scripts/${name}`, target: `.codex/scripts/${name}` });
  }
  files.push({ source: 'lib/installer/merge-md.mjs', target: '.codex/lib/installer/merge-md.mjs' });
  return files.filter(({ source }) => isRegularFile(join(assetRoot, ...source.split('/'))));
}

function isRegularFile(path) {
  try { return lstatSync(path).isFile(); } catch { return false; }
}

const lstatOrNull = (path) => {
  try { return lstatSync(path); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// The first symlink on the way from the project root to `rel` (the file included), or null.
export function linkedSegment(cwd, rel) {
  let path = cwd;
  for (const part of rel.split('/')) {
    path = join(path, part);
    const st = lstatOrNull(path);
    if (!st) return null;
    if (st.isSymbolicLink()) return relative(cwd, path).split(sep).join('/');
  }
  return null;
}

// The lstat pattern of writeProfile (FEAT-084): nothing is written through a symlink. A link
// at the file itself is removed and the file written in its place, as BUG-087 does for the
// plugins, so a planted link can never stand in for the guard. A link at a folder above it
// skips the file; for the guard that fails closed, because the adapter denies when it is missing.
// Memory is only ever written to an absent path, so it never reaches the unlink.
export function writeNoFollow(cwd, rel, content, warn) {
  const link = linkedSegment(cwd, rel);
  const target = join(cwd, ...rel.split('/'));
  if (link === rel) {
    unlinkSync(target);
    warn(`code-conductor: replaced the symlink at ${rel} with the shipped file; the file it pointed to was not touched`);
  } else if (link) {
    warn(`code-conductor: skipping ${rel} — ${link} is a symlink; nothing was written through it`);
    return false;
  }
  if (lstatOrNull(target)?.isDirectory()) {
    warn(`code-conductor: skipping ${rel} — it is a directory`);
    return false;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return true;
}

const renderFile = (assetRoot, source) => toCodexPaths(readFileSync(join(assetRoot, ...source.split('/')), 'utf8'));

// Guard first, so the adapter written after it never points at nothing on a fresh install.
export function deployCodexRuntime(assetRoot, cwd, { warn }) {
  for (const { source, target } of codexRuntimeFiles(assetRoot)) {
    writeNoFollow(cwd, target, renderFile(assetRoot, source), warn);
  }
}

const SKILLS = '.agents/skills';

function filesUnder(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return filesUnder(join(dir, entry.name), rel);
    return entry.isFile() ? [rel] : [];
  });
}

// The cc-* skills are managed and overwritten, as copyRendered does; host skills keep their names.
export function writeCodexSkills(templateRoot, cwd, { warn, report }) {
  const source = join(templateRoot, ...SKILLS.split('/'));
  if (!existsSync(source)) return;
  for (const rel of filesUnder(source)) {
    writeNoFollow(cwd, `${SKILLS}/${rel}`, toCodexPaths(readFileSync(join(source, ...rel.split('/')), 'utf8')), warn);
  }
  report(`code-conductor: installed the cc-* commands as Codex skills in ${SKILLS}/`);
}

// Where a .claude/memory/ file lives in the Codex layout.
const codexMemoryRel = (name) => (name === 'bash-scan-allowlist.txt' ? '.codex/bash-scan-allowlist.txt' : `.conductor/memory/${name}`);

// The shipped seeds, written only when absent: host memory is never overwritten.
const MEMORY_SEEDS = ['project.md', 'context-threshold.txt', 'bash-scan-allowlist.txt'];

export function seedCodexMemory(templateRoot, cwd, { warn }) {
  for (const name of MEMORY_SEEDS) {
    const source = join(templateRoot, '.claude', 'memory', name);
    const rel = codexMemoryRel(name);
    if (!isRegularFile(source) || lstatOrNull(join(cwd, ...rel.split('/')))) continue;
    writeNoFollow(cwd, rel, toCodexPaths(readFileSync(source, 'utf8')), warn);
  }
}

// Per-session state that is not worth carrying into a new layout.
const NOT_CARRIED = new Set(['turn-count.txt', 'band-envelope.json', 'orchestrator-run.json']);

// Re-run over a Claude Code install: memory is copied byte for byte and never deleted.
export function carryOverClaudeMemory(cwd, { warn, report }) {
  const source = join(cwd, '.claude', 'memory');
  if (!lstatOrNull(source)?.isDirectory()) return;
  for (const name of readdirSync(source).sort()) {
    if (NOT_CARRIED.has(name) || !lstatOrNull(join(source, name))?.isFile()) continue;
    const rel = codexMemoryRel(name);
    if (lstatOrNull(join(cwd, ...rel.split('/')))) continue;
    if (writeNoFollow(cwd, rel, readFileSync(join(source, name)), warn)) {
      report(`code-conductor: copied .claude/memory/${name} to ${rel} for Codex; the original is kept`);
    }
  }
}

export function reportUnusedClaude(cwd, report) {
  const dir = join(cwd, '.claude');
  if (!lstatOrNull(dir)?.isDirectory()) return;
  const entries = readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
  if (!entries.length) return;
  report(`code-conductor: Codex no longer uses .claude/ (${entries.join(', ')}); it was kept for any other harness, remove it yourself once none uses it`);
}

// A host .gitignore with the plain line hides .conductor/memory/ whatever comes after it.
export function warnIfConductorIgnoredWhole(cwd, warn) {
  const file = join(cwd, '.gitignore');
  if (!isRegularFile(file)) return;
  const lines = readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/\r$/, '').trim());
  if (!lines.includes('.conductor/')) return;
  warn('code-conductor: .gitignore has the line ".conductor/", which hides .conductor/memory/project.md from git; replace it with ".conductor/*" to commit project memory');
}
