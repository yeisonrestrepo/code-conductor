import { cpSync, mkdirSync, chmodSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, statSync, rmSync, unlinkSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { mergeFileInto, resolveRealTarget } from './file-merge.mjs';
import { mergeClaudeMdText, mergeGitignoreText, GLOBAL_CLAUDE_MD_LEGACY } from './merge-md.mjs';
import { GLOBAL_HOST_OWNED, PROJECT_HOST_OWNED, GLOBAL_SETTINGS_FINGERPRINTS, PROJECT_SETTINGS_FINGERPRINTS, hostOwnedFilter, seedHostOwned } from './host-owned.mjs';
import { mergeSettingsFile } from './settings-merge.mjs';
import { mergeFlowStatusLine, FLOW_STATUS_COMMAND } from './settings.mjs';
import { isCodexOnly, linkedSegment, toCodexPaths, deployCodexRuntime, writeRenderedTree, seedCodexMemory, writeCodexVersion, carryOverClaudeMemory, reportUnusedClaude, warnIfConductorIgnoredWhole, withManagedConductorLine } from './codex-runtime.mjs';
import { AGENTS_MD, installAgentsMd } from './agents-md.mjs';
import { AGENT_NAME_PREFIX, CODEX_BUNDLED_SKILLS, CODEX_EXCLUDED, PREAMBLE } from './harness-commands.mjs';
import { applyRoleModels, readRoleModels } from './antigravity-models.mjs';

// Host-authored data, not managed assets: these are merged, never force-copied —
// everything else in the template keeps its overwrite. Keyed by the name the file
// carries INSIDE project-template/ and valued by the name the host project uses:
// npm strips any file literally called `.gitignore` from every published tarball,
// so the template ships it undotted and this map restores the dot on deploy.
// Keying on the source name is load-bearing — skipping the copy loop on the
// target name instead would let cpSync drop a stray `gitignore` at the project root.
const MERGED_ROOT_FILES = new Map([
  ['CLAUDE.md', { target: 'CLAUDE.md', merge: mergeClaudeMdText }],
  ['gitignore', { target: '.gitignore', merge: mergeGitignoreText }],
]);

// Verified at plan time: `find global skills project-template -type l` returns
// nothing — the bundled asset tree contains ZERO symlinks. `dereference: false`
// therefore never has a link to copy-as-link, so there is no Windows symlink-EPERM
// path here; the option is set only to guarantee that a symlink accidentally added
// later is copied as a link (never followed into user content), not resolved.
const CP_OPTS = { recursive: true, force: true, dereference: false };
const OPENCODE_DIR = '.opencode';
// Opt-in harness folders: written only by their own flag, never by the template-root copy.
const HARNESS_DIRS = new Set([OPENCODE_DIR, '.agents', '.codex']);

// One stdout line per backup, because the backup is git-ignored by the managed
// block and would otherwise be invisible (BUG-049). A backup outside `root` (a
// symlinked target resolved into a dotfiles checkout) prints absolute, and only a
// backup inside a --project root claims the ignore rule covers it.
function backupReporter(report, { root, rootLabel, file, ignoredByDesign, action = 'merging' }) {
  return (backupPath) => {
    const rel = relative(root, backupPath);
    const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
    const shown = inside ? rootLabel + rel.split(sep).join('/') : backupPath;
    const suffix = inside && ignoredByDesign ? ' (git-ignored by design)' : '';
    report(`code-conductor: backed up ${rootLabel}${file} to ${shown} before ${action}${suffix}`);
  };
}
const toStdout = (m) => process.stdout.write(`${m}\n`);
const toStderr = (m) => process.stderr.write(`${m}\n`);

// Pure guard: throws ONLY, emits nothing. It does not write a stderr diagnostic
// before throwing — run() surfaces the error's message exactly once
// (`code-conductor: missing bundled asset dir: <path>`), so warning here too would
// double-log. Keeping it side-effect-free also keeps it trivially unit-testable.
export function assertAssets(assetRoot, dirs) {
  for (const d of dirs) {
    const p = join(assetRoot, d);
    if (!existsSync(p)) {
      const err = new Error(`missing bundled asset dir: ${p}`);
      err.code = 'MISSING_ASSET';
      throw err;
    }
  }
}

// Derived from the shipped tree rather than a constant list: a hardcoded list
// silently drifts the day a skill is added or renamed.
function bundledSkillNames(assetRoot) {
  return readdirSync(join(assetRoot, 'skills'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
}

// MUST run before the skills cpSync: a plain file sitting at skills/<name> makes
// the directory copy throw mid-deploy. Deliberately NOT suppressed — if the
// unlink fails, the cpSync error that follows carries the real diagnosis.
function unblockSkillPaths(assetRoot, skillsDir) {
  for (const name of bundledSkillNames(assetRoot)) {
    const p = join(skillsDir, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (!st.isDirectory()) unlinkSync(p);
  }
}

// Pre-1.24 installs left skills/<name>.md flat files that Claude Code never reads.
// Remove one only when its bytes are still the bundled content — with OR without
// the frontmatter block, since 1.24 added frontmatter to two of them and a
// single comparison would leave those shadow files behind forever.
function sweepStaleFlatSkills(assetRoot, skillsDir) {
  for (const name of bundledSkillNames(assetRoot)) {
    const flat = join(skillsDir, `${name}.md`);
    if (!existsSync(flat) || !statSync(flat).isFile()) continue;
    const bundled = readFileSync(join(assetRoot, 'skills', name, 'SKILL.md'), 'utf8');
    const body = bundled.replace(/^---\n[\s\S]*?\n---\n\n?/, '');
    const current = readFileSync(flat, 'utf8');
    if (current !== bundled && current !== body) continue;
    try { unlinkSync(flat); } catch { /* cosmetic leftover, never fatal */ }
  }
}

// Pre-flight (run from bin/ BEFORE the first write): a directory or a dangling
// symlink at either CLAUDE.md target is unusable, and discovering that mid-copy
// would report a partial write (exit 2) for what is really a precondition failure.
export function assertMergeTargets(home, cwd, project, { codex = false } = {}) {
  const targets = [join(home, '.claude', 'CLAUDE.md')];
  if (project) targets.push(join(cwd, 'CLAUDE.md'));
  if (project && codex) targets.push(join(cwd, AGENTS_MD));
  for (const p of targets) {
    const t = resolveRealTarget(p);
    if (!t.exists) continue;
    if (t.isDir || t.dangling) {
      const err = new Error(`cannot merge ${p}: the target is ${t.isDir ? 'a directory' : 'a dangling symlink'}`);
      err.code = 'CLAUDE_MD_NOT_FILE';
      throw err;
    }
  }
}

// FEAT-084: lean variants live in <assetRoot>/lean/, mirroring the strict source paths.
// The folder sits outside global/, skills/ and project-template/ because those trees
// are copied whole, so a strict install never sees a lean file.
const LEAN_DIR = 'lean';
const LEAN_SKILLS = ['memory-first', 'agent-delegation', 'verbosity'];

// The lean file when the profile is lean and one ships, else the strict source.
function profileSource(assetRoot, profile, ...rel) {
  const lean = join(assetRoot, LEAN_DIR, ...rel);
  return profile === 'lean' && existsSync(lean) ? lean : join(assetRoot, ...rel);
}

// Runs after the strict skills copy, so a later strict install's copy puts them back.
function overlayLeanSkills(assetRoot, skillsDir) {
  for (const name of LEAN_SKILLS) {
    const lean = join(assetRoot, LEAN_DIR, 'skills', name, 'SKILL.md');
    if (existsSync(lean)) cpSync(lean, join(skillsDir, name, 'SKILL.md'), CP_OPTS);
  }
}

export function deployGlobal(assetRoot, home, { warn = toStderr, report = toStdout, profile = 'strict' } = {}) {
  const target = join(home, '.claude');
  const globalDir = join(assetRoot, 'global');
  mkdirSync(target, { recursive: true });
  cpSync(globalDir, target, { ...CP_OPTS, filter: hostOwnedFilter(globalDir, GLOBAL_HOST_OWNED) });
  // Only the global file passes the fingerprints: a project CLAUDE.md was always edited
  // by /cc-stack, so no pre-sentinel project copy is conductor's own text (BUG-119).
  const mergeGlobal = (tpl, host) => mergeClaudeMdText(tpl, host, { legacy: GLOBAL_CLAUDE_MD_LEGACY });
  mergeFileInto(profileSource(assetRoot, profile, 'global', 'CLAUDE.md'), join(target, 'CLAUDE.md'), mergeGlobal, {
    warn,
    onBackup: backupReporter(report, { root: target, rootLabel: '~/.claude/', file: 'CLAUDE.md', ignoredByDesign: false }),
  });
  const skillsDir = join(target, 'skills');
  unblockSkillPaths(assetRoot, skillsDir);
  cpSync(join(assetRoot, 'skills'), skillsDir, CP_OPTS);
  if (profile === 'lean') overlayLeanSkills(assetRoot, skillsDir);
  sweepStaleFlatSkills(assetRoot, skillsDir);
  // The filter excludes both files under global/memory, so a host that has
  // neither gets the directory from here rather than from cpSync. config.mjs's
  // version and verbosity writes both assume the parent dir exists.
  mkdirSync(join(target, 'memory'), { recursive: true });
  seedHostOwned(globalDir, target, GLOBAL_HOST_OWNED);
  // global/settings.json ships permissions and no hooks, so on an existing
  // install this is a no-op that exists to stop the force-copy; on a fresh one
  // it writes the template whole, which is the only time permissions is written.
  // The two synthesized global hook entries are merged afterwards by bin/.
  mergeSettingsFile(join(globalDir, 'settings.json'), join(target, 'settings.json'), GLOBAL_SETTINGS_FINGERPRINTS);
  return target;
}

// 1.23.2 deployed scripts/ as a sibling of .claude at <cwd>/scripts instead of
// nesting it under .claude, colliding with any scripts/ the host project already
// owned. Only remove the stale dir when its contents are EXACTLY the bundled
// script file set (no extras) - anything else is presumed to be the host's own
// scripts/ and is left untouched.
function sweepStaleRootScripts(assetRoot, cwd) {
  const staleDir = join(cwd, 'scripts');
  if (!existsSync(staleDir) || !statSync(staleDir).isDirectory()) return;
  const bundled = readdirSync(join(assetRoot, 'scripts')).sort();
  const present = readdirSync(staleDir).sort();
  const matches = bundled.length === present.length && bundled.every((f, i) => f === present[i]);
  if (matches) rmSync(staleDir, { recursive: true, force: true });
}

// 1.28.0 and 1.29.0 both told users to re-run the installer, and that re-run
// force-copied the template stub over the host's project.md. Detection only:
// restoring from git would mean the installer writing host files out of the
// host's own history, with new failure modes (detached HEAD, shallow clone,
// submodule, dirty index, no git at all) for a path that fires in one narrow
// case. Print the two commands and write nothing.
// (#94) Those releases wrote the stub as it stood at b018793, which carried
// code-conductor's own history. The neutral stub replaced it, so the old bytes are
// recognized by digest rather than re-shipped.
export const LEGACY_PROJECT_MEMORY_STUB_SHA256 = '01e65fdecfd0a842dc1269cb0a5ff59718978830c94d5815b09c3a0454f261f9';

function warnIfProjectMemoryIsStub(templateClaude, target, emit) {
  const rel = '.claude/memory/project.md';
  const stub = join(templateClaude, 'memory', 'project.md');
  const host = join(target, 'memory', 'project.md');
  if (!existsSync(host)) return false;
  const text = readFileSync(host, 'utf8');
  const isCurrentStub = existsSync(stub) && text === readFileSync(stub, 'utf8');
  // The digest is of the LF bytes; an autocrlf=true clone wrote the stub as CRLF.
  const lf = text.replace(/\r\n/g, '\n');
  const isLegacyStub = createHash('sha256').update(lf).digest('hex') === LEGACY_PROJECT_MEMORY_STUB_SHA256;
  if (!isCurrentStub && !isLegacyStub) return false;
  emit([
    `code-conductor: ${rel} matches a bundled stub; it may have been overwritten by an installer re-run before 1.30.0.`,
    `  Find a committed copy:  git log --oneline -- ${rel}`,
    `  Restore it:             git checkout <commit> -- ${rel}`,
  ].join('\n'));
  return true;
}

// [BUG-052] Self-install guard: refuse to deploy into the package's own source tree.
// The sweep heuristic matches by exact file list, which the dev repo satisfies by
// identity, so --project there would delete tracked source files.
export function assertNotSelfInstall(assetRoot, cwd) {
  const selfName = packageName(join(assetRoot, 'package.json'));
  if (!selfName || selfName !== packageName(join(cwd, 'package.json'))) return;
  const err = new Error(
    `cannot deploy --project into code-conductor's own source tree (${cwd}). ` +
    `The sweep heuristic would delete tracked scripts/.`
  );
  err.code = 'SELF_INSTALL';
  throw err;
}

// Absent or unparseable means "not this package". Any other read failure is suspect
// state, never a green light to sweep, so it is rethrown naming the path.
function packageName(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`cannot read ${path} to rule out a self-install: ${e.message}`, { cause: e });
  }
  try { return JSON.parse(text).name ?? null; } catch { return null; }
}

// One line per outcome of the flow status line merge. 'unchanged' has none, so a re-run of
// an unchanged release stays as quiet as every other managed file.
// The replaced line names the entry it overwrote, so a host who hand-tuned it can restore it.
const FLOW_STATUS_REPORT = {
  added: () => `code-conductor: added the flow status line to .claude/settings.json (${FLOW_STATUS_COMMAND})`,
  replaced: (previous) =>
    `code-conductor: updated the flow status line in .claude/settings.json to ${FLOW_STATUS_COMMAND} ` +
    `(replaced ${JSON.stringify(previous)})`,
  'host-skipped': () =>
    'code-conductor: kept your existing statusLine, so the flow status line was skipped (/cc-flow still works). ' +
    `To use it, set "statusLine": {"type": "command", "command": "${FLOW_STATUS_COMMAND}"} in .claude/settings.json`,
  'malformed-skipped': () =>
    'code-conductor: .claude/settings.json is not valid JSON; it was backed up and left as is, so the flow status line was not added',
  'unreadable-skipped': () => 'code-conductor: .claude/settings.json could not be read, so the flow status line was not added',
};

// Only when the template ships the script the entry points at: a statusLine naming a
// missing file would blank the host's line for nothing. Runs after mergeSettingsFile, so
// it sees the settings.json that merge leaves behind.
function mergeFlowStatus(templateClaude, target, home, report) {
  if (!existsSync(join(templateClaude, 'flow-status.mjs'))) return;
  const userPath = home ? join(home, '.claude', 'settings.json') : null;
  const { status, previous } = mergeFlowStatusLine(join(target, 'settings.json'), userPath);
  if (FLOW_STATUS_REPORT[status]) report(FLOW_STATUS_REPORT[status](previous));
}

const OPENCODE_PLUGIN = '.opencode/plugin/conductor-guard.js';
// A plugin is "in place" after these statuses; every other one leaves the host's file (or nothing) there.
const PLUGIN_IN_PLACE = new Set(['created', 'merged', 'unchanged']);

// The plugin is a managed asset, so the shipped bytes win. Going through mergeFileInto
// still backs up a copy the host edited before replacing it (BUG-069).
const replaceWithTemplate = (templateText, hostText) => ({ text: templateText, changed: hostText !== templateText });

// The link text comes from the checkout, so a raw control character in it could erase or
// forge installer output; C1 is included because U+009B acts as CSI on some terminals (BUG-088).
const escapeControlChars = (text) =>
  text.replace(/[\x00-\x1f\x7f-\x9f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

// The plugin is a managed asset, so a link at its path is removed, never followed:
// writing through it would overwrite whatever file the checkout points it at (BUG-087).
// Returns false when the link is still there, so nothing may be written.
function removeAssetSymlink(assetPath, rel, noun, warn) {
  let st;
  try { st = lstatSync(assetPath); } catch { return true; }
  if (!st.isSymbolicLink()) return true;
  let linkText = 'an unreadable target';
  try { linkText = readlinkSync(assetPath); } catch { /* raced away; the unlink still decides */ }
  try {
    unlinkSync(assetPath);
  } catch (err) {
    warn(`code-conductor: skipping ${rel} — it is a symlink and could not be removed (${err.code}); nothing was written`);
    return false;
  }
  warn(`code-conductor: replaced the symlink at ${rel} (it pointed to ${escapeControlChars(linkText)}) with the shipped ${noun}; the file it pointed to was not touched`);
  return true;
}

// Copies one managed harness file over the host's, returning true when it is in place.
function installManagedFile(templateRoot, cwd, rel, noun, { warn, report, transform }) {
  const parts = rel.split('/');
  mkdirSync(join(cwd, ...parts.slice(0, -1)), { recursive: true });
  const assetPath = join(cwd, ...parts);
  if (!removeAssetSymlink(assetPath, rel, noun, warn)) return false;
  const status = mergeFileInto(join(templateRoot, ...parts), assetPath, replaceWithTemplate, {
    warn,
    transform, // FEAT-085: a Codex-only install renders the template into its own layout.
    onBackup: backupReporter(report, { root: cwd, rootLabel: '', file: rel, ignoredByDesign: true, action: 'replacing it' }),
  });
  return PLUGIN_IN_PLACE.has(status);
}

// FEAT-048 slice 7: the context hooks run from a second plugin, because they fail open
// while the guard fails closed.
const OPENCODE_CONTEXT = '.opencode/plugin/conductor-context.js';

function installOpencodePlugin(templateRoot, cwd, opts) {
  if (installManagedFile(templateRoot, cwd, OPENCODE_PLUGIN, 'plugin', opts)) {
    opts.report(`code-conductor: installed the OpenCode guard plugin at ${OPENCODE_PLUGIN}`);
  }
  if (!existsSync(join(templateRoot, ...OPENCODE_CONTEXT.split('/')))) return;
  if (installManagedFile(templateRoot, cwd, OPENCODE_CONTEXT, 'context plugin', opts)) {
    opts.report(`code-conductor: installed the OpenCode context plugin at ${OPENCODE_CONTEXT}`);
  }
}

const ANTIGRAVITY_GUARD = '.agents/hooks/conductor-guard.mjs';

// A harness hooks file is host data (BUG-069): each of our entries is upserted by
// fingerprint and every host entry is kept. `legacyCommands` names the exact old commands
// of our entry, so that entry is replaced instead of left beside ours, and nothing else is. Returns the merge status when our entry is in place, null otherwise.
function mergeHarnessHooks(templateRoot, cwd, dir, fingerprints, warn, legacyCommands = {}) {
  const rel = `${dir}/hooks.json`;
  mkdirSync(join(cwd, dir), { recursive: true });
  const status = mergeSettingsFile(join(templateRoot, dir, 'hooks.json'), join(cwd, dir, 'hooks.json'), fingerprints, { legacyCommands });
  if (status === 'malformed-replaced') warn(`code-conductor: ${rel} was not valid JSON; backed it up and wrote the shipped one`);
  if (status === 'skipped-dir') warn(`code-conductor: skipping ${rel} — it is a directory; the guard is not wired`);
  if (status === 'skipped-dangling') warn(`code-conductor: skipping ${rel} — it is a dangling symlink; the guard is not wired`);
  return PLUGIN_IN_PLACE.has(status) || status === 'malformed-replaced' || status === 'legacy-replaced' ? status : null;
}

const ANTIGRAVITY_CONTEXT = '.agents/hooks/conductor-context.mjs';
// The entries code-conductor owns in .agents/hooks.json: the PreToolUse guard and, since
// FEAT-048 slice 8, the PreInvocation context adapter.
const ANTIGRAVITY_HOOK_FINGERPRINTS = ['conductor-guard.mjs', 'conductor-context.mjs'];

function installAntigravityGuard(templateRoot, cwd, opts) {
  if (!installManagedFile(templateRoot, cwd, ANTIGRAVITY_GUARD, 'guard', opts)) return;
  const shipsContext = existsSync(join(templateRoot, ...ANTIGRAVITY_CONTEXT.split('/')));
  const contextInPlace = shipsContext && installManagedFile(templateRoot, cwd, ANTIGRAVITY_CONTEXT, 'context adapter', opts);
  if (!mergeHarnessHooks(templateRoot, cwd, '.agents', ANTIGRAVITY_HOOK_FINGERPRINTS, opts.warn)) return;
  opts.report(`code-conductor: installed the Antigravity guard at ${ANTIGRAVITY_GUARD}`);
  if (contextInPlace) opts.report('code-conductor: installed the Antigravity context hooks (verbosity, context guard) in .agents/hooks.json');
}

// The cc-* renders from lib/installer/harness-commands.mjs are managed and overwritten;
// a host's own files in the same folder have other names and are left alone.
const commandsAs = (label) => `the cc-* commands as ${label}`;

function copyRendered(templateRoot, cwd, rel, what, report) {
  const source = join(templateRoot, ...rel.split('/'));
  if (!existsSync(source)) return;
  cpSync(source, join(cwd, ...rel.split('/')), CP_OPTS);
  report(`code-conductor: installed ${what} in ${rel}/`);
}

// FEAT-095: the workflows and conductor-define-review load these two; agy reads .agents/skills/ as Codex does. The cc-*
// skills beside them are Codex's, and a workflow already covers each on agy, so only the two are copied.
function copyAntigravitySkills(templateRoot, cwd, report) {
  for (const skill of CODEX_BUNDLED_SKILLS) {
    const name = `${AGENT_NAME_PREFIX}${skill}`;
    copyRendered(templateRoot, cwd, `.agents/skills/${name}`, `the ${name} skill for Antigravity`, report);
  }
}

// An earlier install shipped a skill that is excluded since. A directory is
// removed only when it holds exactly the SKILL.md that install rendered; anything else is the user's.
function isUnchangedCodexRender(dir) {
  if (!lstatSync(dir).isDirectory()) return false;
  if (readdirSync(dir).join('/') !== 'SKILL.md') return false;
  const file = join(dir, 'SKILL.md');
  if (!lstatSync(file).isFile()) return false;
  return readFileSync(file, 'utf8').split(/\r?\n/).includes(PREAMBLE);
}

function removeRetiredCodexSkills(cwd, warn, report) {
  for (const name of CODEX_EXCLUDED) {
    const dir = join(cwd, '.agents', 'skills', name);
    if (!lstatSync(dir, { throwIfNoEntry: false })) continue;
    if (isUnchangedCodexRender(dir)) {
      rmSync(dir, { recursive: true, force: true });
      report(`code-conductor: removed the ${name} Codex skill, which cannot run on Codex`);
      continue;
    }
    warn(`code-conductor: left .agents/skills/${name}/ in place: it is not an unchanged code-conductor render, and ${name} cannot run on Codex`);
  }
}

const CODEX_SKILLS_LABEL = 'the cc-* commands and the conductor-* skills as Codex skills';
const CODEX_AGENTS_LABEL = 'the band agents as Codex agents';
const CODEX_GUARD = '.codex/hooks/conductor-guard.mjs';
const CODEX_CONTEXT = '.codex/hooks/conductor-context.mjs';
const CODEX_LEGACY_COMMANDS = { 'conductor-guard.mjs': ['node .claude/hooks/pre-tool-use.mjs'] };
// The entries code-conductor owns in .codex/hooks.json: the PreToolUse guard and, since
// FEAT-048 slice 5, the UserPromptSubmit context adapter.
export const CODEX_HOOK_FINGERPRINTS = ['conductor-guard.mjs', 'conductor-context.mjs'];

// Any edit of an existing hooks.json makes Codex drop its trust, so the guards stay off until
// the user re-trusts them in /hooks; every status that edits the file says so (BUG-100).
const CODEX_RETRUST = 'Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';
const CODEX_UPDATED = `updated the Codex hooks in .codex/hooks.json; ${CODEX_RETRUST}`;
const CODEX_HOOK_LINES = {
  'legacy-replaced': `replaced the old Codex guard hook in .codex/hooks.json; ${CODEX_RETRUST}`,
  merged: CODEX_UPDATED,
  'malformed-replaced': CODEX_UPDATED,
};
const CODEX_TRUST_ONCE = 'installed the Codex guard hook in .codex/hooks.json; trust it once in Codex with /hooks';
// Codex cannot ask, so the adapter blocks every ask; under lean that is what Guards 1 and 3 do (BUG-120).
const CODEX_LEAN = "on Codex the lean profile's questions are blocks: Codex cannot ask, so Guards 1 and 3 deny as under strict, and Guard 2 denies an overwrite";

// Codex may start from any directory, so the hook runs a bootstrap that finds the project
// root from its cwd, and the adapter, which finds the root from its own location (BUG-094).
function installCodexHook(templateRoot, cwd, opts) {
  if (!installManagedFile(templateRoot, cwd, CODEX_GUARD, 'guard', opts)) return;
  const contextInPlace = installManagedFile(templateRoot, cwd, CODEX_CONTEXT, 'context adapter', opts);
  const status = mergeHarnessHooks(templateRoot, cwd, '.codex', CODEX_HOOK_FINGERPRINTS, opts.warn, CODEX_LEGACY_COMMANDS);
  if (!status) return;
  if (contextInPlace) opts.report('code-conductor: installed the Codex context hooks (verbosity, context guard, compaction reset) in .codex/hooks.json');
  opts.report(`code-conductor: ${CODEX_HOOK_LINES[status] ?? CODEX_TRUST_ONCE}`);
  if (opts.profile === 'lean') opts.report(`code-conductor: ${CODEX_LEAN}`);
}

// `home` is where the user-level settings.json lives, consulted only by the flow status
// line rule. A caller that passes none gets the project-level check alone.
// `opencode` opts into the OpenCode guard plugin (FEAT-048); without it the plugin
// is not installed, so a Claude Code install is unchanged byte for byte.
export function deployProject(assetRoot, cwd, { warn = toStderr, report = toStdout, home = null, opencode = false, antigravity = false, codex = false, claude = false, profile = 'strict' } = {}) {
  const emit = warn;
  // Also run by the CLI's pre-flight; kept here for direct callers.
  assertNotSelfInstall(assetRoot, cwd);
  if (isCodexOnly({ codex, claude, opencode, antigravity })) return deployCodexProject(assetRoot, cwd, { warn, report, profile });
  const target = join(cwd, '.claude');
  const templateRoot = join(assetRoot, 'project-template');
  // Also run by the CLI's pre-flight, and before any write here: a tier agy does not know stops the install (FEAT-096).
  const roleModels = antigravity ? readRoleModels(templateRoot, cwd) : [];
  // If something already occupies ./.claude and it is NOT a directory, this is a
  // precondition conflict (not a partial write): fail fast with a tagged error so
  // run() can report exit 1 with a clear message instead of a confusing cpSync abort.
  if (existsSync(target) && !statSync(target).isDirectory()) {
    const err = new Error(`cannot scaffold project: ${target} exists and is not a directory`);
    err.code = 'PROJECT_TARGET_NOT_DIR';
    throw err;
  }
  mkdirSync(target, { recursive: true });
  // project-template mirrors the project root layout (a .claude/ subdir plus
  // root files like CLAUDE.md/.gitignore) — copy each half to its matching
  // destination instead of nesting the whole tree under target.
  const templateClaude = join(templateRoot, '.claude');
  cpSync(templateClaude, target, { ...CP_OPTS, filter: hostOwnedFilter(templateClaude, PROJECT_HOST_OWNED) });
  for (const name of readdirSync(templateRoot)) {
    if (name === '.claude' || HARNESS_DIRS.has(name) || MERGED_ROOT_FILES.has(name)) continue;
    cpSync(join(templateRoot, name), join(cwd, name), CP_OPTS);
  }
  if (opencode) installOpencodePlugin(templateRoot, cwd, { warn: emit, report });
  if (opencode) copyRendered(templateRoot, cwd, '.opencode/command', commandsAs('OpenCode commands'), report);
  if (opencode) copyRendered(templateRoot, cwd, '.opencode/agent', 'the band agents as OpenCode subagents', report);
  if (antigravity) installAntigravityGuard(templateRoot, cwd, { warn: emit, report });
  if (antigravity) copyRendered(templateRoot, cwd, '.agents/workflows', commandsAs('Antigravity workflows'), report);
  if (antigravity) copyRendered(templateRoot, cwd, '.agents/plugins/code-conductor', 'the band agents as an Antigravity plugin', report);
  applyRoleModels(templateRoot, cwd, roleModels, { warn: emit, report });
  // With --codex, the line below copies all of .agents/skills/, these two included.
  if (antigravity && !codex) copyAntigravitySkills(templateRoot, cwd, report);
  if (codex) installCodexHook(templateRoot, cwd, { warn: emit, report, profile });
  if (codex) copyRendered(templateRoot, cwd, '.agents/skills', CODEX_SKILLS_LABEL, report);
  if (codex) copyRendered(templateRoot, cwd, '.codex/agents', CODEX_AGENTS_LABEL, report);
  if (codex) removeRetiredCodexSkills(cwd, emit, report);
  for (const [source, { target: dest, merge }] of MERGED_ROOT_FILES) {
    // BUG-118: Codex reads AGENTS.md, so a --codex install writes the rules there instead.
    if (codex && source === 'CLAUDE.md') {
      installAgentsMd(profileSource(assetRoot, profile, 'project-template', source), cwd, { warn: emit, report, onBackup: (file, action) => backupReporter(report, { root: cwd, rootLabel: '', file, ignoredByDesign: true, action }) });
      continue;
    }
    mergeFileInto(profileSource(assetRoot, profile, 'project-template', source), join(cwd, dest), merge, {
      warn: emit,
      onBackup: backupReporter(report, { root: cwd, rootLabel: '', file: dest, ignoredByDesign: true }),
    });
  }
  // BEFORE the seed on purpose: running it after would make every fresh
  // scaffold warn about the stub it was just given.
  warnIfProjectMemoryIsStub(templateClaude, target, emit);
  // The filter excludes both shipped memory files, so a host with neither gets
  // the directory from here. Same reason as deployGlobal's.
  mkdirSync(join(target, 'memory'), { recursive: true });
  seedHostOwned(templateClaude, target, PROJECT_HOST_OWNED);
  mergeSettingsFile(join(templateClaude, 'settings.json'), join(target, 'settings.json'), PROJECT_SETTINGS_FINGERPRINTS);
  mergeFlowStatus(templateClaude, target, home, report);
  // scripts/ is a sibling of project-template/ under assetRoot (source layout),
  // but is deployed as a CHILD of .claude/ (target) - it must stay inside the
  // project's self-contained .claude footprint, not spill into the host's own
  // project root where it could collide with a scripts/ dir the host already owns.
  sweepStaleRootScripts(assetRoot, cwd);
  cpSync(join(assetRoot, 'scripts'), join(target, 'scripts'), CP_OPTS);
  // adopt-claude-md.mjs imports ../lib/installer/merge-md.mjs; from .claude/scripts that
  // resolves here. A pure string engine, so a copy cannot drift in behavior (FEAT-040).
  const engine = join(assetRoot, 'lib', 'installer', 'merge-md.mjs');
  if (existsSync(engine)) {
    mkdirSync(join(target, 'lib', 'installer'), { recursive: true });
    cpSync(engine, join(target, 'lib', 'installer', 'merge-md.mjs'), CP_OPTS);
  }
  return target;
}

// FEAT-085 (#485): `--codex` alone writes no .claude/. Code goes to .codex/, read-only to the
// agent under Codex, and state to .conductor/memory/; see lib/installer/codex-runtime.mjs.
function deployCodexProject(assetRoot, cwd, { warn, report, profile }) {
  const templateRoot = join(assetRoot, 'project-template');
  const opts = { warn, report, profile, transform: toCodexPaths };
  const left = carryOverClaudeMemory(cwd, opts);
  deployCodexRuntime(assetRoot, cwd, opts);
  const link = linkedSegment(cwd, '.codex/hooks');
  if (link) warn(`code-conductor: skipping the Codex hooks — ${link} is a symlink; the guard is not wired`);
  else installCodexHook(templateRoot, cwd, opts);
  writeRenderedTree(templateRoot, cwd, '.agents/skills', CODEX_SKILLS_LABEL, opts);
  writeRenderedTree(templateRoot, cwd, '.codex/agents', CODEX_AGENTS_LABEL, opts);
  removeRetiredCodexSkills(cwd, warn, report);
  for (const [source, { target: dest, merge }] of MERGED_ROOT_FILES) {
    // BUG-118: the rules go to AGENTS.md, rendered to this layout; CLAUDE.md is never rewritten.
    if (source === 'CLAUDE.md') {
      installAgentsMd(profileSource(assetRoot, profile, 'project-template', source), cwd, { warn, report, transform: toCodexPaths, onBackup: (file, action) => backupReporter(report, { root: cwd, rootLabel: '', file, ignoredByDesign: true, action }) });
      continue;
    }
    const codexMerge = source === 'gitignore' ? withManagedConductorLine(merge) : merge;
    mergeFileInto(profileSource(assetRoot, profile, 'project-template', source), join(cwd, dest), codexMerge, {
      warn,
      transform: toCodexPaths,
      onBackup: backupReporter(report, { root: cwd, rootLabel: '', file: dest, ignoredByDesign: true }),
    });
  }
  warnIfConductorIgnoredWhole(cwd, warn);
  seedCodexMemory(templateRoot, cwd, opts);
  writeCodexVersion(assetRoot, cwd, opts);
  reportUnusedClaude(cwd, report, left);
  return join(cwd, '.codex');
}

// Deliberately SILENT on a suppressed chmod error. On Windows chmod is a genuine
// no-op (POSIX perm bits do not apply) and the hook still runs via `bash <path>`,
// so a warning would be pure noise. The failure is always non-fatal; the deployed
// scripts remain functional. No diagnostic is emitted.
export function chmodHooks(claudeDir) {
  const hooksDir = join(claudeDir, 'hooks');
  if (!existsSync(hooksDir)) return;
  for (const name of readdirSync(hooksDir)) {
    if (!name.endsWith('.sh')) continue;
    try { chmodSync(join(hooksDir, name), 0o755); } catch { /* intentionally quiet — see above */ }
  }
}
