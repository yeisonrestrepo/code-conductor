#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveAssetRoot, resolveHome, nodeMajorAtLeast } from '../lib/installer/env.mjs';
import { assertAssets, assertMergeTargets, assertNotSelfInstall, deployGlobal, deployProject, chmodHooks } from '../lib/installer/deploy.mjs';
import { verbosityHookCommand, mergeVerbosityHook } from '../lib/installer/settings.mjs';
import { healGraphifyHook } from '../lib/installer/heal.mjs';
import { writeVerbosity, writeVersionFile, writeProfile } from '../lib/installer/config.mjs';
import { offerSuperpowers, NOTICES } from '../lib/installer/plugins.mjs';
import { offerFrontendSkills, classifyWithDetector, isOfferedType } from '../lib/installer/frontend-skills.mjs';
import { codexExtras, sharedOffers } from '../lib/installer/codex-offers.mjs';
import { sweepStaleUipro } from '../lib/installer/stale-uipro.mjs';
import { PROFILES, resolveProfile } from '../project-template/.claude/hooks/profile.mjs';
import { isCodexOnly } from '../lib/installer/codex-runtime.mjs';
import { readRoleModels } from '../lib/installer/antigravity-models.mjs';

const USAGE = `Usage: code-conductor [--project|-Project] [--no-deps|-NoDeps] [--verbosity|-Verbosity MIN|INFO|VERBOSE] [--profile strict|lean] [--opencode] [--antigravity] [--codex] [--claude] [--with-plugins] [--with-frontend-skills] [--version] [--help]`;

// -Verbosity is the spelling the retired install.ps1 documented. Both spellings share
// every form (space-separated, inline `=`, missing value) and last-wins across them.
const VERBOSITY_FLAGS = ['--verbosity', '-Verbosity'];
const isVerbosityFlag = (a) => VERBOSITY_FLAGS.some((f) => a === f || a.startsWith(`${f}=`));
// FEAT-084: --profile shares every form and the last-wins policy of --verbosity.
const isProfileFlag = (a) => a === '--profile' || a.startsWith('--profile=');

// Reads the value of a value-taking flag at argv[i]. Inline form (`--flag=VALUE`): the
// text after the first `=`, '' when empty, whitespace kept for the writer to trim.
// Space-separated form: the next token only if it is a real value, not another flag or
// the end of argv. Any `-` prefix marks a flag, so single-dash aliases are never eaten
// as the value; no valid value starts with `-`. A missing value stays undefined and the
// writer falls back to its default with a warning.
function flagValue(argv, i) {
  const a = argv[i];
  if (a.includes('=')) return { value: a.slice(a.indexOf('=') + 1), next: i };
  const following = argv[i + 1];
  if (following !== undefined && !following.startsWith('-')) return { value: following, next: i + 1 };
  return { value: undefined, next: i };
}

// Hand-rolled parser (a handful of flags). Deliberately NOT node:util's parseArgs —
// the CLI honors the zero-runtime-dependency rule and node:util adds no value for
// this tiny surface, so nothing is imported for argument handling.
// Conflict policy: flags are LAST-WINS. `--verbosity MIN --verbosity VERBOSE`
// yields VERBOSE (each match overwrites opts.verbosity); a repeated `--project`
// is idempotent. No "conflicting flags" error is raised — last-wins is the least
// surprising CLI convention and keeps the parser branchless.
function parseArgs(argv) {
  const opts = { project: false, opencode: false, antigravity: false, codex: false, claude: false, noDeps: false, withPlugins: false, withFrontendSkills: false, verbosity: undefined, verbosityGiven: false, profile: undefined, profileGiven: false, version: false, help: false, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // -Project is the spelling the retired install.ps1 documented; matched exact-case
    // like every other flag here.
    if (a === '--project' || a === '-Project') opts.project = true;
    // Accepted no-op since FEAT-023 removed the shell installers: recognized so callers
    // carried over from install.sh get no misleading "unrecognized" warning. It does not
    // affect the superpowers offer, which only --with-plugins or the prompt controls, or the
    // frontend skills offer.
    else if (a === '--no-deps' || a === '-NoDeps') opts.noDeps = true;
    // FEAT-048: also install the OpenCode guard plugin; meaningful only with --project.
    else if (a === '--opencode') opts.opencode = true;
    // FEAT-048 slice 2: also install the Antigravity CLI guard; meaningful only with --project.
    else if (a === '--antigravity') opts.antigravity = true;
    // FEAT-048 slice 2: also wire the Codex CLI hook to the guard; meaningful only with --project.
    else if (a === '--codex') opts.codex = true;
    // FEAT-085: with --codex, also install Claude Code; --codex alone is a Codex-only install.
    else if (a === '--claude') opts.claude = true;
    // FEAT-039: consent to install the superpowers plugin without asking; the only way a
    // non-interactive run installs it. Matched exact-case like every other flag.
    else if (a === '--with-plugins') opts.withPlugins = true;
    // FEAT-037: consent to install the frontend design skills without asking; --with-plugins
    // does not imply it, nor the reverse.
    else if (a === '--with-frontend-skills') opts.withFrontendSkills = true;
    // normalizeVerbosity() trims, so a whitespace-only or empty value normalizes to
    // null and writeVerbosity falls back to MIN with a warning.
    else if (isVerbosityFlag(a)) {
      opts.verbosityGiven = true;
      const { value, next } = flagValue(argv, i);
      if (value !== undefined) opts.verbosity = value;
      i = next;
    }
    // FEAT-084: with --project it sets the project and global profiles, without it the
    // global profile only; an invalid value falls back to strict.
    else if (isProfileFlag(a)) {
      opts.profileGiven = true;
      const { value, next } = flagValue(argv, i);
      if (value !== undefined) opts.profile = value;
      i = next;
    }
    else if (a === '--version' || a === '-v') opts.version = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    // Unrecognized flags / stray positionals are collected, not fatal: the install
    // still proceeds (exit 0) but run() emits one stderr warning so typos surface.
    else opts.unknown.push(a);
  }
  return opts;
}

function pkgVersion(assetRoot) {
  return JSON.parse(readFileSync(join(assetRoot, 'package.json'), 'utf8')).version;
}

// FEAT-039: the last setup step, fail-open. Its own try keeps it out of run()'s exit
// classes: nothing here can turn a finished deploy into an exit 1 or 2.
function offerPlugins(emit, options) {
  try {
    const result = offerSuperpowers(options);
    if (NOTICES[result.status]) emit('stdout', `code-conductor: ${NOTICES[result.status]}`);
    for (const line of result.lines) emit('stderr', `code-conductor: ${line}`);
  } catch { /* fail-open: a reporting error never changes the exit code */ }
}

// FEAT-037: the frontend design skills offer. Fail-open for the same reason as offerPlugins:
// a failed offer is a printed line, never a changed exit code.
function offerFrontend(emit, options) {
  try {
    const result = offerFrontendSkills(options);
    for (const text of result.stdout) emit('stdout', `code-conductor: ${text}`);
    for (const text of result.stderr) emit('stderr', `code-conductor: ${text}`);
  } catch { /* fail-open */ }
}

// FEAT-037: the project-only extras, in order: sweep a stale ui-ux-pro-max, classify the
// project, offer the frontend skills when it is frontend or fullstack.
function projectExtras(emit, { cwd, home, classify, offer }) {
  try {
    const swept = sweepStaleUipro({ cwd, home });
    for (const text of swept.stdout) emit('stdout', `code-conductor: ${text}`);
    for (const text of swept.stderr) emit('stderr', `code-conductor: ${text}`);
    const { type, error } = classify(cwd);
    if (error) return emit('stderr', `code-conductor: could not classify the project (${error}); frontend design skills not offered`);
    if (isOfferedType(type)) offerFrontend(emit, { cwd, ...offer });
  } catch (e) {
    emit('stderr', `code-conductor: could not classify the project (${e.message}); frontend design skills not offered`);
  }
}

// FEAT-085: the verbosity level lives in ~/.claude, which a Codex-only install does not write.
function reportCodexOnlySkips(emit, opts) {
  if (!opts.verbosityGiven) return;
  emit('stderr', 'code-conductor: a Codex-only install writes nothing to ~/.claude, so --verbosity was not applied; add --claude to install Claude Code too');
}

// The Claude Code half in the home folder: ~/.claude, the verbosity hook and the version file.
function deployHome(assetRoot, home, opts, globalProfile, emit) {
  const claudeDir = deployGlobal(assetRoot, home, { warn: (m) => emit('stderr', m), report: (m) => emit('stdout', m), profile: globalProfile });
  chmodHooks(claudeDir);
  const v = writeVerbosity(home, assetRoot, opts.verbosity, opts.verbosityGiven);
  if (v.warn) emit('stderr', v.warn);
  mergeVerbosityHook(join(claudeDir, 'settings.json'), verbosityHookCommand(home));
  // Never throws and never changes the exit code: see healGraphifyHook.
  const heal = healGraphifyHook(home);
  if (heal.status === 'removed') emit('stdout', 'code-conductor: removed the retired graphify-ast-refresh hook from settings.json (backup written beside it)');
  for (const line of heal.lines) emit('stderr', `code-conductor: ${line}`);
  writeVersionFile(home, pkgVersion(assetRoot));
}

// log(stream, msg) is injected so tests capture output without spawning a process. The
// plugin options (FEAT-039) let tests replace the TTY check, the prompt, the spawn, the
// timeout and the child's env, so no test can prompt or reach a real claude. The frontend
// options (FEAT-037) do the same for the detector (classify) and the skills CLIs
// (frontendSpawn, frontendTimeoutMs, frontendEnv, platform).
// FEAT-084: an explicit profile choice is the parsed --profile flag, then CC_PROFILE.
// An invalid flag value means strict; null means no choice was made at all.
function explicitProfile(opts, env) {
  const norm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
  if (opts.profileGiven) return PROFILES.includes(norm(opts.profile)) ? norm(opts.profile) : 'strict';
  return PROFILES.includes(norm(env.CC_PROFILE)) ? norm(env.CC_PROFILE) : null;
}

// The global files are shared by every project, so a project's conductor.json never
// decides them. Only an explicit choice changes the global profile, and it is recorded
// in ~/.claude/conductor.json; without one, the recorded global choice stands.
function recordGlobalProfile(home, opts, explicit, emit) {
  if (explicit === null) return resolveProfile(home, {});
  const g = writeProfile(home, opts.profileGiven ? opts.profile : explicit, true);
  if (g.warn) emit('stderr', g.warn);
  // A symlinked record is left alone (writeProfile returns null); the explicit choice
  // still decides this install's text.
  return g.profile ?? explicit;
}

export function run(argv, env = process.env, { cwd = process.cwd(), log, nodeVersion = process.versions.node, isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY), ask, spawn, pluginTimeoutMs, pluginEnv = process.env, classify, frontendSpawn, frontendTimeoutMs, frontendEnv = process.env, platform = process.platform } = {}) {
  const emit = log || ((stream, msg) => process[stream].write(`${msg}\n`));

  // Hard runtime floor: refuse to run on Node < 20 with a clear message rather than
  // failing obscurely inside cpSync/ESM later. The version comes from options, never env:
  // on Windows env lookups are case-insensitive and npm sets NODE to node.exe's path,
  // so a lowercase node key read that path (BUG-060).
  if (!nodeMajorAtLeast(20, nodeVersion)) {
    emit('stderr', `code-conductor: Node >=20 required, found ${nodeVersion}`);
    return 1;
  }

  const assetRoot = resolveAssetRoot();
  const opts = parseArgs(argv);

  if (opts.unknown.length) emit('stderr', `code-conductor: ignoring unrecognized argument(s): ${opts.unknown.join(' ')}`);
  if (opts.opencode && !opts.project) emit('stderr', 'code-conductor: --opencode needs --project; no OpenCode files were written');
  if (opts.antigravity && !opts.project) emit('stderr', 'code-conductor: --antigravity needs --project; no Antigravity files were written');
  if (opts.codex && !opts.project) emit('stderr', 'code-conductor: --codex needs --project; no Codex files were written');
  if (opts.profileGiven && !opts.project) emit('stderr', 'code-conductor: --profile without --project sets the global profile only; no project profile was written');

  // --help and --version are explicit informational OUTPUT (not diagnostics), so they
  // go to STDOUT and exit 0 — this lets `code-conductor --version` be captured in a
  // shell substitution. Only warnings/errors ever go to stderr.
  if (opts.help) { emit('stdout', USAGE); return 0; }
  if (opts.version) { emit('stdout', pkgVersion(assetRoot)); return 0; }

  const home = resolveHome(env);
  if (!home) { emit('stderr', 'code-conductor: cannot resolve home directory (HOME/USERPROFILE unset)'); return 1; }

  // `writing` gates the two exit classes the constraints mandate:
  //   false → pre-flight/environment failure (missing asset, EROFS/EACCES before
  //           the first copy) → exit 1;
  //   true  → any error once a copy has begun is a mid-copy PARTIAL_WRITE → exit 2,
  //           recoverable by an idempotent re-run.
  // The flag is a SINGLE gate spanning BOTH deployment tracks: global runs first and
  // flips it, so by the time --project's deployProject runs, writing is already true.
  // A mid-copy failure in either track is therefore treated identically (exit 2),
  // except the two tagged precondition errors (MISSING_ASSET, PROJECT_TARGET_NOT_DIR)
  // and the environment codes (EROFS/EACCES/EPERM), which are exit 1 regardless.
  let writing = false;
  try {
    assertAssets(assetRoot, ['global', 'skills', 'scripts', 'project-template']); // pre-flight
    assertMergeTargets(home, cwd, opts.project, { codex: opts.codex });                                  // pre-flight
    if (opts.project) assertNotSelfInstall(assetRoot, cwd);                       // pre-flight, BUG-052
    if (opts.project && opts.antigravity) readRoleModels(join(assetRoot, 'project-template'), cwd); // pre-flight, FEAT-096
    // FEAT-084: resolved before any deploy, so a first run with --profile lean installs lean text.
    const explicit = explicitProfile(opts, env);
    const projectProfile = explicit ?? resolveProfile(cwd, {});
    // FEAT-087: one answer per offer covers both agents on a --codex install.
    const shared = sharedOffers({ codex: opts.project && opts.codex, ask, classify: classify ?? ((dir) => classifyWithDetector(assetRoot, dir)) });
    writing = true;                                                    // copy phase begins
    // FEAT-085: --project --codex alone touches neither ~/.claude nor Claude Code's half of the offers.
    const codexOnly = opts.project && isCodexOnly(opts);
    if (codexOnly) reportCodexOnlySkips(emit, opts);
    else deployHome(assetRoot, home, opts, recordGlobalProfile(home, opts, explicit, emit), emit);
    if (opts.project) {
      deployProject(assetRoot, cwd, { warn: (m) => emit('stderr', m), report: (m) => emit('stdout', m), home, opencode: opts.opencode, antigravity: opts.antigravity, codex: opts.codex, claude: opts.claude, profile: projectProfile });
      // An explicit choice (flag or CC_PROFILE) is recorded for the project too, so a later
      // session without the variable resolves to the profile its text was installed with.
      // explicit is already validated, so the only warning left is a non-regular file.
      // FEAT-085: the record lives in .claude/, which a Codex-only install does not write.
      if (explicit !== null && codexOnly) emit('stderr', `code-conductor: a Codex-only install used the ${explicit} profile for the project text but did not record it, since the record lives in .claude/conductor.json`);
      else if (explicit !== null) {
        const p = writeProfile(cwd, explicit, true);
        if (p.warn) emit('stderr', p.warn);
      }
      const offer = { withFrontendSkills: opts.withFrontendSkills, isInteractive, ask, spawn: frontendSpawn, timeoutMs: frontendTimeoutMs, env: frontendEnv, platform, nodeVersion, ...shared.frontend };
      if (!codexOnly) projectExtras(emit, { cwd, home, classify: shared.classify, offer });
    }
    if (!codexOnly) offerPlugins(emit, { home, withPlugins: opts.withPlugins, isInteractive, ask, spawn, timeoutMs: pluginTimeoutMs, env: pluginEnv, ...shared.plugins });
    // FEAT-087: the Codex half of the offers, after Claude Code's, with the same answers. On a
    // Codex-only install it is the only half, so Codex's own questions are asked.
    if (shared.codex) codexExtras(emit, { cwd, codexOnly, classify: shared.classify, frontend: { withFrontendSkills: opts.withFrontendSkills, isInteractive, spawn: frontendSpawn, timeoutMs: frontendTimeoutMs, env: frontendEnv, platform, nodeVersion, ...shared.codexFrontend }, plugins: { withPlugins: opts.withPlugins, isInteractive, spawn, timeoutMs: pluginTimeoutMs, env: pluginEnv, ...shared.codexPlugins } });
    return 0;
  } catch (err) {
    // Pre-flight failures (nothing written yet) → exit 1.
    if (!writing) {
      if (err.code === 'MISSING_ASSET') emit('stderr', `code-conductor: ${err.message}`);
      else if (err.code === 'EROFS') emit('stderr', `code-conductor: cannot write to ${err.path} (read-only file system) — remount writable or adjust permissions`);
      else emit('stderr', `code-conductor: cannot start install: ${err.message}`);
      return 1;
    }
    // Precondition conflict (--project target is a non-directory) → exit 1, not 2:
    // nothing was partially written for the project, the path is simply unusable.
    // SELF_INSTALL is caught in pre-flight; this mapping is the backstop should that ordering ever change.
    if (err.code === 'PROJECT_TARGET_NOT_DIR' || err.code === 'SELF_INSTALL') { emit('stderr', `code-conductor: ${err.message}`); return 1; }
    // Environment errors that surface on the very first write are still exit 1.
    if (err.code === 'EROFS') { emit('stderr', `code-conductor: cannot write to ${err.path} (read-only file system) — remount writable or adjust permissions`); return 1; }
    if (err.code === 'EACCES' || err.code === 'EPERM') { emit('stderr', `code-conductor: permission denied writing ${err.path} — fix with chmod/chown`); return 1; }
    // Any other error mid-copy is a partial write → exit 2 (idempotent re-run repairs it).
    emit('stderr', `code-conductor: PARTIAL_WRITE at ${err.path || 'unknown path'}: ${err.message} — re-run to complete the partial install`);
    return 2;
  }
}

// Compare as file URLs so a Windows path (C:\...\bin\code-conductor.mjs) matches
// import.meta.url; naive `file://` + backslash string concat never would. Node's ESM
// loader sets import.meta.url to the module's REALPATH, so argv[1] must be realpath-
// resolved too — otherwise a symlinked launch path (npx cache, a global prefix, or
// macOS /tmp -> /private/var) never matches and the CLI exits 0 doing nothing.
function invokedDirectly() {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  let resolved;
  try { resolved = realpathSync(argv1); } catch { resolved = argv1; }
  return import.meta.url === pathToFileURL(resolved).href;
}
if (invokedDirectly()) process.exit(run(process.argv.slice(2)));
