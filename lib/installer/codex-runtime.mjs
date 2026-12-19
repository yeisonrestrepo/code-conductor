// FEAT-085 (#485): the Codex-only layout. A project that uses only Codex gets no .claude/:
// code lives in .codex/ (read-only to the agent under Codex's sandbox, so it cannot edit its
// own guard) and state in .conductor/memory/ (which the agent has to write).
// The shipped sources are never edited for this, so a Claude Code install stays byte for
// byte: the installer writes RENDERS of them through one ordered rule table. A render is a
// derived copy, as the Codex skills are of the commands, never a second source.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, sep } from 'node:path';
import { GITIGNORE_HEADER } from './merge-md.mjs';

// Only project-relative paths move: a path after `/`, a word char, `.`, `~`, `$` or `-` is
// nested (project-template/.claude/...) or in the home folder (~/.claude/...), and stays.
const NN = String.raw`(?<![\w/.~$-])`;
const at = (pattern) => new RegExp(`${NN}${pattern}`, 'g');
const literal = (text) => () => text;

// What the main session may write under .conductor/ during a /cc-orchestrate run, besides the three run
// files. The Claude Code layout allows all of .conductor/, but here project memory and the release profile
// live there too. Names, not an exclusion: on a case-insensitive file system
// `.conductor/MEMORY/` would slip past an exclusion, while a spelling that is not listed is denied.
const RUN_SURFACE = [
  ...['handback', 'review', 'delegate', 'ticket', 'writeback', 'release', 'proxy'].map((name) => `.conductor/${name}/**`),
  '.conductor/security-pre-existing.txt',
];

// .conductor/memory/ is re-included so the team's memory can be committed; these files in it are one
// person's or one session's, so they are ignored again after it. The run files have their own lines.
const MEMORY_IGNORE_LINES = [
  '.conductor/*', '!.conductor/memory/',
  ...['personal.md', 'session-snapshot.json', 'session-snapshot.md', '*.tmp'].map((name) => `.conductor/memory/${name}`),
];

// The hooks run outside Codex's sandbox. Their logs are in .codex/logs/, which the sandbox keeps read-only for the
// agent, so it cannot swap a link in after this check. A cloned repository can still ship one there, and a link
// would carry a hook's write out of the workspace, so the rendered hooks check first.
const SH_LINKED = [
  '_linked() {',
  '    local _p',
  '    for _p in "$_logdir" "$_logfile" "$_logdir/.verbosity-fence-warned"; do',
  '        [ -L "$_p" ] && return 0',
  '    done',
  '    return 1',
  '}',
].join('\n');
const SH_LINKED_MEMORY = '  for _p in "${CC_PROJECT_ROOT:-.}/.conductor" "$_mem" "${_mem}/turn-count.txt"; do [ -L "$_p" ] && exit 0; done';
// The log folder comes from the hook's own path, never from CC_PROJECT_ROOT or the working directory, where the
// agent can plant a link named .codex (BUG-127). The adapter runs the hook by a path with a separator.
const SH_LOGDIR = [
  'case "${BASH_SOURCE[0]}" in',
  '    */*|*\\\\*) _logdir="${BASH_SOURCE[0]%[/\\\\]*}/../logs" ;;',
  '    *)        _logdir="../logs" ;;',
  'esac',
].join('\n');
const JS_LINKED_FLOW = "if ([dirname(path), path, `${path}.tmp`, join(dirname(path), '.flow-events.lock')].some((p) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())) return;";

// Ordered: specific rules before the generic ones they would otherwise shadow.
export const CODEX_PATH_RULES = [
  // Guard 6's surface in the guard, its pinned copy in the router, and the list cc-orchestrate shows.
  [/'\.conductor\/\*\*'/g, literal(RUN_SURFACE.map((glob) => `'${glob}'`).join(', '))],
  [/^- `\.conductor\/\*\*`(\r?)$/gm, (_, cr) => RUN_SURFACE.map((glob) => `- \`${glob}\`${cr}`).join('\n')],
  // A plan task that declares any path under .conductor/ still escalates, as before the surface was narrowed.
  [/reachesList\(glob, WRITE_SURFACE\)/g, literal("reachesList(glob, [...WRITE_SURFACE, '.conductor/**'])")],
  // The hand-back split check and qa's change list skip the router's own folder. Memory is in it here, so it is
  // taken out again; the run file and the envelope keep the exemption isRouterFile gives them by name.
  [/path\.startsWith\(ROUTER_DIR\)/g, literal('inRouterDir(path)')],
  [/^const ROUTER_DIR = '\.conductor\/';(\r?)$/gm, (line, cr) => `${line}\nconst inRouterDir = (path) => path.startsWith(ROUTER_DIR) && !path.toLowerCase().startsWith('.conductor/memory/');${cr}`],
  // No hook writes through a link: the hook log and its fence marker, the turn counter, the flow log.
  [/^_logfile="\$_logdir\/verbosity-hook\.log"$/gm, (line) => line + '\n' + SH_LINKED],
  [/^if \[ -e "\$_logdir" \] && \[ ! -d "\$_logdir" \]; then$/gm, (line) => 'if _linked; then\n    echo "[verbosity-remind] not logging through a link in .codex/logs/" >&2\nel' + line],
  [/\(\( _log_ok \)\) \|\| return 0/g, literal('(( _log_ok )) && ! _linked || return 0')],
  [/^( +)(?=(?:mkdir -p|touch) "\$HOME\/\.claude\/logs)/gm, (indent) => indent + '_linked || '],
  [/^ {2}if \[ -e "\$_mem" \] && \[ ! -d "\$_mem" \]; then exit 0; fi$/gm, (line) => SH_LINKED_MEMORY + '\n' + line],
  // A fixed temporary name could itself be planted as a link; mktemp, which post-compact.sh uses, never opens one.
  [/_tmp="\$\{_mem\}\/turn-count\.txt\.tmp"/g, literal('_tmp=$(mktemp "${_mem}/turn-count.XXXXXX" 2>/dev/null) || exit 0')],
  [/^import \{ closeSync, (?=existsSync, openSync, readFileSync, realpathSync, )/gm, literal('import { closeSync, lstatSync, ')],
  [/const path = join\(payload\.cwd, '\.claude', '\.flow-events\.jsonl'\);/g, literal("const path = join(dirname(fileURLToPath(import.meta.url)), '..', 'logs', '.flow-events.jsonl'); " + JS_LINKED_FLOW)],
  // BUG-127: the hook logs live in .codex/logs/, which the sandboxed agent cannot write, found from each file's own place.
  [/^_logdir="\$HOME\/\.claude\/logs"$/gm, literal(SH_LOGDIR)],
  [/^import \{ posix, join, resolve, dirname, relative, isAbsolute, sep \} from 'node:path';$/gm, (line) => `${line}\nimport { fileURLToPath } from 'node:url';`],
  [/^import \{ join, resolve \} from 'node:path';$/gm, literal("import { dirname, join, resolve } from 'node:path';")],
  [/const EVENTS_REL = \['\.claude', '\.flow-events\.jsonl'\];/g, literal("const EVENTS_REL = ['logs', '.flow-events.jsonl'];")],
  [/join\(workingDir\(session\), \.\.\.EVENTS_REL\)/g, literal('join(dirname(fileURLToPath(import.meta.url)), ...EVENTS_REL)')],
  // The managed .gitignore block: the logs folder, whole. .codex/ is otherwise committed.
  [/^\.claude\/\.flow-events\.\*(\r?)$/gm, (_, cr) => `.codex/logs/${cr}`],
  // Shell forms rooted at the project or at the walk directory.
  [/\$\{CC_PROJECT_ROOT:-\.\}\/\.claude\/memory/g, literal('${CC_PROJECT_ROOT:-.}/.conductor/memory')],
  [/\$_dir\/\.claude\/memory/g, literal('$_dir/.conductor/memory')],
  [/\$HOME\/\.claude\/logs/g, literal('$_logdir')],
  // cc-resume's update check: a Codex-only install records its version in the project, not the home.
  [/~\/\.claude\/memory\/conductor-version\.md/g, literal('.conductor/memory/conductor-version.md')],
  // The Guard 3 allowlist is operator policy: read-only beside the guard, not in memory.
  [at(String.raw`\.claude/memory/bash-scan-allowlist\.txt`), literal('.codex/bash-scan-allowlist.txt')],
  [/'\.claude', 'memory', 'bash-scan-allowlist\.txt'/g, literal("'.codex', 'bash-scan-allowlist.txt'")],
  [/mkdirSync\(join\(dir, '\.claude', 'memory'\), \{ recursive: true \}\);/g, literal("mkdirSync(join(dir, '.codex'), { recursive: true });")],
  // CONTROL_PLANE: the whole .codex/ tree is control plane in this layout.
  [/'\.claude\/hooks\/\*\*'/g, literal("'.codex/**'")],
  [at(String.raw`\.claude/release-profile\.json`), literal('.conductor/memory/release-profile.json')],
  [at(String.raw`\.claude/flow-status\.mjs`), literal('.codex/flow-status.mjs')],
  // The guard is wired by .codex/hooks.json here; Codex has no Claude Code settings file.
  [at(String.raw`\.claude/settings\.json`), literal('.codex/hooks.json')],
  [/npx code-conductor --project {2}\(or copy from project-template\/\.claude\/hooks\/\)/g, literal('npx code-conductor --project --codex')],
  // doc-locations: a Codex project keeps no documents under .claude/, so it is not a candidate.
  [/^ {2}\{ specs: '\.claude\/specs', plans: '\.claude\/plans' \},\r?\n/gm, literal('')],
  [at(String.raw`\.claude/memory`), literal('.conductor/memory')],
  // Skill prose about the folder memory lives in ("where the project ignores `.claude/`").
  [/`\.claude\/`/g, literal('`.conductor/memory/`')],
  [at(String.raw`\.claude/\.flow-events`), literal('.codex/logs/.flow-events')],
  [at(String.raw`\.claude/(scripts|hooks|lib)\b`), (_, dir) => `.codex/${dir}`],
  [/'\.claude', 'memory'/g, literal("'.conductor', 'memory'")],
  [/'\.claude', '(scripts|hooks)'/g, (_, dir) => `'.codex', '${dir}'`],
  // Codex reads project skills from .agents/skills/, and the band agents (FEAT-089) are TOML files
  // in .codex/agents/ named conductor-<role>, so findAgent's frontmatter search is mapped to that shape.
  [at(String.raw`\.claude/skills/`), literal('.agents/skills/')],
  [/join\(root, '\.claude', 'skills'/g, literal("join(root, '.agents', 'skills'")],
  [/\.claude\/agents\/ or ~\/\.claude\/agents\//g, literal('.codex/agents/')],
  [/\[join\(root, '\.claude', 'agents'\), join\(home, '\.claude', 'agents'\)\]/g, literal("[join(root, '.codex', 'agents')]")],
  [/readdirSync\(dir\)\.filter\(\(n\) => n\.endsWith\('\.md'\)\)/g, literal("readdirSync(dir).filter((n) => n.endsWith('.toml'))")],
  [/const front = readFileSync\(join\(dir, n\), 'utf8'\)\.match\([^\n]*\);/g, literal("const front = [null, readFileSync(join(dir, n), 'utf8')];")],
  [/`\^name:\[ \\\\t\]\*\$\{role\}\[ \\\\t\]\*\$`/g, literal('`^name = "conductor-${role}"\\r?$`')],
  // Project-root lookups that recognise the install by its folder.
  [/basename\(parent\) === '\.claude'/g, literal("basename(parent) === '.codex'")],
  [/\[RUN_FILE, '\.claude'\]/g, literal("[RUN_FILE, '.codex']")],
  [/existsSync\(join\(dir, '\.claude'\)\)/g, literal("existsSync(join(dir, '.codex'))")],
  [/dir === '\.claude' && \(file === '\.flow-events/g, literal("(dir === '.conductor' || (dir === 'logs' && parts.at(-3)?.toLowerCase() === '.codex')) && (file === '.flow-events")],
  // The managed .gitignore block ignores .conductor/ whole; memory must stay committable.
  [/^\.conductor\/(\r?)$/gm, (_, cr) => MEMORY_IGNORE_LINES.map((line) => line + cr).join('\n')],
];

export const toCodexPaths = (text) => CODEX_PATH_RULES.reduce((out, [re, to]) => out.replace(re, to), text);

// Codex only when no other harness needs .claude/: OpenCode and Antigravity both wrap
// .claude/hooks/pre-tool-use.mjs, and --claude asks for Claude Code explicitly.
export const isCodexOnly = ({ codex = false, claude = false, opencode = false, antigravity = false } = {}) =>
  codex && !claude && !opencode && !antigravity;

// The hooks the Codex adapters run (post-compact.sh since FEAT-087); the .ps1 hooks are Claude Code's only.
const RUNTIME_HOOKS = ['pre-tool-use.mjs', 'context-guard.sh', 'verbosity-remind.sh', 'post-compact.sh'];
// cc-flow runs it; Claude Code's status line does too, but Codex only through the skill.
const FLOW_STATUS = { source: 'project-template/.claude/flow-status.mjs', target: '.codex/flow-status.mjs' };

// [{ source, target }], both '/'-separated: source relative to the asset root, target to the project.
export function codexRuntimeFiles(assetRoot) {
  const files = RUNTIME_HOOKS.map((name) => ({ source: `project-template/.claude/hooks/${name}`, target: `.codex/hooks/${name}` }));
  const scripts = join(assetRoot, 'scripts');
  if (existsSync(scripts)) {
    for (const name of readdirSync(scripts).sort()) files.push({ source: `scripts/${name}`, target: `.codex/scripts/${name}` });
  }
  files.push({ source: 'lib/installer/merge-md.mjs', target: '.codex/lib/installer/merge-md.mjs' }, FLOW_STATUS);
  return files.filter(({ source }) => isRegularFile(join(assetRoot, ...source.split('/'))));
}

function isRegularFile(path) {
  try { return lstatSync(path).isFile(); } catch { return false; }
}

const lstatOrNull = (path) => {
  try { return lstatSync(path); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// The first symlink (lstat reports a Windows junction as one) on the way from the project root to `rel` (the file included), or null.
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
// Host memory is only ever written to an absent path, so it never reaches the unlink.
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

// The hooks' logs (BUG-127). .codex/ is read-only to the sandboxed agent, so a link here can only come with the
// repository; nothing is created through one.
function makeCodexLogDir(cwd, warn) {
  const link = linkedSegment(cwd, '.codex/logs');
  if (link) {
    warn(`code-conductor: skipping .codex/logs — ${link} is a symlink; nothing was written through it`);
    return;
  }
  const target = join(cwd, '.codex', 'logs');
  if (lstatOrNull(target) && !lstatOrNull(target).isDirectory()) {
    warn('code-conductor: skipping .codex/logs — it is not a directory');
    return;
  }
  mkdirSync(target, { recursive: true });
}

const renderFile = (assetRoot, source) => toCodexPaths(readFileSync(join(assetRoot, ...source.split('/')), 'utf8'));

// The guard and the verbosity hook load ./profile.mjs on every run and fall back to strict without it, so a
// file left out would let one already in the repository run inside the guard. This one is always written.
// It reads nothing: a .claude/conductor.json planted in the writable workspace cannot select lean.
const STRICT_PROFILE = `// Written by code-conductor. A Codex-only install is always strict (FEAT-085).
export const PROFILES = ['strict', 'lean'];
export const resolveProfile = () => 'strict';
`;

// The resolver, then the guard, so the adapter written after them never points at nothing on a fresh install.
export function deployCodexRuntime(assetRoot, cwd, { warn }) {
  writeNoFollow(cwd, '.codex/hooks/profile.mjs', STRICT_PROFILE, warn);
  for (const { source, target } of codexRuntimeFiles(assetRoot)) {
    writeNoFollow(cwd, target, renderFile(assetRoot, source), warn);
  }
  makeCodexLogDir(cwd, warn);
}

function filesUnder(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return filesUnder(join(dir, entry.name), rel);
    return entry.isFile() ? [rel] : [];
  });
}

// Copies one template folder rendered: managed files are overwritten, as copyRendered does, and the
// host's own files in the same folder have other names.
export function writeRenderedTree(templateRoot, cwd, dir, what, { warn, report }) {
  const source = join(templateRoot, ...dir.split('/'));
  if (!existsSync(source)) return;
  for (const rel of filesUnder(source)) {
    writeNoFollow(cwd, `${dir}/${rel}`, toCodexPaths(readFileSync(join(source, ...rel.split('/')), 'utf8')), warn);
  }
  report(`code-conductor: installed ${what} in ${dir}/`);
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

// The installed version, refreshed on every run as writeVersionFile does for ~/.claude: one bare
// line, read by the rendered cc-resume.
export function writeCodexVersion(assetRoot, cwd, { warn }) {
  const manifest = join(assetRoot, 'package.json');
  if (!isRegularFile(manifest)) return;
  const { version } = JSON.parse(readFileSync(manifest, 'utf8'));
  writeNoFollow(cwd, '.conductor/memory/conductor-version.md', `${version}\n`, warn);
}

// Per-session state that is not worth carrying into a new layout.
const NOT_CARRIED = new Set(['turn-count.txt', 'band-envelope.json', 'orchestrator-run.json']);
// Files with a known place: policy and settings the install needs, or ignored again by MEMORY_IGNORE_LINES.
const KNOWN_MEMORY = new Set(['context-threshold.txt', 'bash-scan-allowlist.txt', 'verbosity.md', 'personal.md', 'session-snapshot.json', 'session-snapshot.md']);

// False without git or outside a work tree, where nothing can be committed yet. It runs from Node's own
// folder, because Windows looks for a bare `git` in the working directory first, and the project is not trusted.
// For the same reason core.fsmonitor is off: git would run the command that the project's .git/config names there.
function gitIgnores(cwd, rel) {
  const options = { cwd: dirname(process.execPath), stdio: 'ignore', timeout: 5000, windowsHide: true };
  return spawnSync('git', ['-c', 'core.fsmonitor=false', '-C', cwd, 'check-ignore', '-q', '--', rel], options).status === 0;
}

// A file that git ignored would become visible in .conductor/memory/. Any other one of the host is left
// where it is; project.md is the memory itself, so it is copied and the change is said.
function mayCarry(cwd, name, warn) {
  if (KNOWN_MEMORY.has(name) || !gitIgnores(cwd, `.claude/memory/${name}`)) return true;
  if (name === 'project.md') {
    warn('code-conductor: git ignored .claude/memory/project.md but can see its copy .conductor/memory/project.md; check it before you commit');
    return true;
  }
  warn(`code-conductor: did not copy .claude/memory/${name}: git ignores it there, and would see it in .conductor/memory/; copy it yourself if it may be committed`);
  return false;
}

// Re-run over a Claude Code install: memory is copied byte for byte and never deleted. Nothing is
// read through a link: a cloned repository could ship .claude as a link to the user's own
// ~/.claude, and its files would land in .conductor/memory/, which git sees.
// Returns the names left behind, which the user would lose by removing .claude/.
export function carryOverClaudeMemory(cwd, { warn, report }) {
  const link = linkedSegment(cwd, '.claude/memory');
  if (link) {
    warn(`code-conductor: skipping .claude/memory — ${link} is a symlink; nothing was copied from it`);
    return [];
  }
  const source = join(cwd, '.claude', 'memory');
  if (!lstatOrNull(source)?.isDirectory()) return [];
  const left = [];
  for (const name of readdirSync(source).sort()) {
    const st = lstatOrNull(join(source, name));
    if (st?.isDirectory()) {
      warn(`code-conductor: did not copy .claude/memory/${name}/: subfolders are not copied; move it yourself if you need it`);
      left.push(`${name}/`);
    }
    if (NOT_CARRIED.has(name) || !st?.isFile()) continue;
    const rel = codexMemoryRel(name);
    if (lstatOrNull(join(cwd, ...rel.split('/')))) continue;
    if (!mayCarry(cwd, name, warn)) { left.push(name); continue; }
    if (writeNoFollow(cwd, rel, readFileSync(join(source, name)), warn)) {
      report(`code-conductor: copied .claude/memory/${name} to ${rel} for Codex as is, so any .claude/ path written inside it is not rewritten; the original is kept`);
    }
  }
  return left;
}

export function reportUnusedClaude(cwd, report, left = []) {
  const dir = join(cwd, '.claude');
  if (!lstatOrNull(dir)?.isDirectory()) return;
  const entries = readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
  if (!entries.length) return;
  const first = left.length ? `, after moving what was not copied from .claude/memory/ (${left.join(', ')})` : '';
  report(`code-conductor: Codex no longer uses .claude/ (${entries.join(', ')}); it was kept for any other harness, remove it yourself once none uses it${first}`);
}

// Measured with git check-ignore: a line that ignores the folder itself, or everything below it,
// hides project.md wherever it stands. `.conductor/*` hides it only after the block's
// `!.conductor/memory/`, because in a .gitignore the last matching line wins.
const HIDES_ANYWHERE = new Set(['.conductor', '.conductor/', '.conductor/**']);

function hidingConductorLine(text) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, '').trim());
  const rules = lines.map((l) => l.replace(/^(!?)\//, '$1'));
  const reincluded = rules.lastIndexOf('!.conductor/memory/');
  const at = rules.findIndex((rule, i) => HIDES_ANYWHERE.has(rule) || (rule === '.conductor/*' && i > reincluded));
  return at === -1 ? null : lines[at];
}

export function warnIfConductorIgnoredWhole(cwd, warn) {
  const file = join(cwd, '.gitignore');
  if (!isRegularFile(file)) return;
  const line = hidingConductorLine(readFileSync(file, 'utf8'));
  if (!line) return;
  warn(`code-conductor: .gitignore has the line "${line}", which hides .conductor/memory/project.md from git; to commit project memory, write it as ".conductor/*" and keep it above the block "${GITIGNORE_HEADER}"`);
}

// The managed block's own `.conductor/` line, left by a Claude Code install, would keep hiding
// .conductor/memory/ (git never descends into an ignored folder, so a later `!` line cannot
// re-include it). It is ours, so it is rewritten in place; a host line outside the block is not.
export function rewriteManagedConductorLine(hostText) {
  const lines = hostText.split('\n');
  const key = (line) => line.replace(/\r$/, '').trim();
  const header = lines.findIndex((line) => key(line) === GITIGNORE_HEADER);
  if (header === -1) return hostText;
  for (let i = header + 1; i < lines.length && key(lines[i]) !== ''; i++) {
    if (key(lines[i]) !== '.conductor/') continue;
    const cr = lines[i].endsWith('\r') ? '\r' : '';
    lines.splice(i, 1, ...MEMORY_IGNORE_LINES.map((line) => line + cr));
    return lines.join('\n');
  }
  return hostText;
}

// Wraps the .gitignore merge; `changed` is against the host's own text, so the rewrite alone writes.
export const withManagedConductorLine = (merge) => (templateText, hostText) => {
  const result = merge(templateText, rewriteManagedConductorLine(hostText));
  return { ...result, changed: result.text !== hostText };
};
