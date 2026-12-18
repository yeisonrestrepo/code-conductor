import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { digestTree } from './file-digests.mjs';
import { writeAtomic } from './file-merge.mjs';
import { formatTimeout } from './plugins.mjs';

// FEAT-037: the one place the pins live. Third-party skills run with the agent's permissions,
// so each is fixed to an exact npm version or a full commit; a re-pin is a reviewed change here.
export const IMPECCABLE_PACKAGE = 'impeccable@4.11.1';
export const SKILLS_CLI = 'skills@1.9.0';
export const SKILLS_CLI_NODE_FLOOR = '22.20.0';
export const FRONTEND_TIMEOUT_MS = 120000;
export const CHOICE_FILE = join('.claude', 'frontend-skills.json');
export const FRONTEND_SKILLS = Object.freeze([
  Object.freeze({ name: 'impeccable', source: 'impeccable', pin: IMPECCABLE_PACKAGE, via: 'impeccable' }),
  Object.freeze({ name: 'emil-design-eng', source: 'emilkowalski/skill', pin: '64eb3deb9a5fbfa041faf783e0bc3fd635872e9c', via: 'skills' }),
  Object.freeze({ name: 'design-taste-frontend', source: 'Leonxlnx/taste-skill', pin: '952435f63acece7d2fcb4b4d3c1786c1c43603e0', via: 'skills' }),
]);

const INSTALLED_STATES = ['installed', 'already installed', 'installed without its design hook'];

// FEAT-087: where each agent reads the skills. Measured on skills@1.9.0 and impeccable@4.11.1:
// `-a codex` and `--providers=codex` write .agents/skills/, and Impeccable merges its hook into
// .codex/hooks.json. The claude target is the FEAT-037 behaviour, unchanged.
export const CODEX_RETRUST = 'Codex asks for trust again after this edit, so the guards are not enforced until you re-trust the hooks in Codex with /hooks';
export const FRONTEND_TARGETS = Object.freeze({
  claude: Object.freeze({
    skillsDir: ['.claude', 'skills'], skillsDirLabel: '.claude/skills', choiceFile: CHOICE_FILE, skillsAgent: 'claude-code', provider: 'claude',
    hookFiles: [['.claude', 'settings.json'], ['.claude', 'settings.local.json']], noHook: 'no hook entry for .claude/skills/impeccable in .claude/settings*.json', suffix: '',
  }),
  codex: Object.freeze({
    skillsDir: ['.agents', 'skills'], skillsDirLabel: '.agents/skills', choiceFile: join('.codex', 'frontend-skills.json'), skillsAgent: 'codex', provider: 'codex',
    hookFiles: [['.codex', 'hooks.json']], noHook: 'no hook entry for .agents/skills/impeccable in .codex/hooks.json', suffix: ' for Codex',
  }),
});
const CLAUDE = FRONTEND_TARGETS.claude;

// --copy stays on every platform: it makes the lock entry restore as a copy, never as a symlink.
export function installArgs(skill, target = CLAUDE) {
  if (skill.via === 'impeccable') return ['--yes', IMPECCABLE_PACKAGE, 'install', '-y', `--providers=${target.provider}`, '--scope=project'];
  return ['--yes', SKILLS_CLI, 'add', `${skill.source}@${skill.pin}`, '--skill', skill.name, '-a', target.skillsAgent, '--copy', '-y'];
}
export const commandLine = (skill, target = CLAUDE) => `npx ${installArgs(skill, target).join(' ')}`;
// npm takes its local prefix, and with it the project's .npmrc and node_modules, from the cwd
// unless --prefix is on the command line; an empty one keeps the project from choosing the
// package behind the pin, while the CLI still runs in the project (BUG-107).
export const spawnArgs = (skill, prefix, target = CLAUDE) => ['--prefix', prefix, ...installArgs(skill, target)];
const spawnLine = (skill, prefix, target) => `npx --prefix "${prefix}" ${installArgs(skill, target).join(' ')}`;

const THIRD_PARTY = "They are third-party code and run with the agent's permissions.";
const UNPINNED_CONTENT = "The Impeccable skill fetches visual directions from impeccable.style when a new design starts, and its skill content is signed by the vendor and not pinned to a commit: the npm version pins the launcher, the engine and the signing key, not the bundle bytes.";
export const DISCLOSURE = [
  'This project looks like frontend work. code-conductor can install three third-party design skills into .claude/skills/:',
  `  - impeccable (npm ${IMPECCABLE_PACKAGE}), the lead design skill, with its design hook`,
  `  - emil-design-eng (emilkowalski/skill at ${FRONTEND_SKILLS[1].pin}, through ${SKILLS_CLI})`,
  `  - design-taste-frontend (Leonxlnx/taste-skill at ${FRONTEND_SKILLS[2].pin}, through ${SKILLS_CLI})`,
  THIRD_PARTY,
  "Impeccable adds a Claude Code command hook that runs on the agent's edits even when you deny the model's own commands, and the hook can download Impeccable's engine binary (checksum-verified) on first use.",
  UNPINNED_CONTENT,
].join('\n') + '\n';
// Measured on impeccable@4.11.1: with --providers=codex the install itself puts the engine in
// ~/.impeccable/bin. Codex runs a project hook only after it is approved in /hooks.
const CODEX_HOOK_LINES = [
  "Impeccable adds a Codex command hook. Once you approve it in /hooks, it runs on the agent's edits even when you deny the model's own commands.",
  "The Codex install of Impeccable puts its engine binary (checksum-verified) into ~/.impeccable/bin in your home folder, and the hook can download it if it is missing.",
  `The hook edits .codex/hooks.json: ${CODEX_RETRUST}.`,
];
// Shown alone when Claude Code's offer does not ask, so it repeats everything the user consents to.
export const CODEX_DISCLOSURE = [
  'This project looks like frontend work. code-conductor can install three third-party design skills for Codex, into .agents/skills/:',
  `  - impeccable (npm ${IMPECCABLE_PACKAGE}), with its design hook in .codex/hooks.json`,
  `  - emil-design-eng (emilkowalski/skill at ${FRONTEND_SKILLS[1].pin}, through ${SKILLS_CLI})`,
  `  - design-taste-frontend (Leonxlnx/taste-skill at ${FRONTEND_SKILLS[2].pin}, through ${SKILLS_CLI})`,
  THIRD_PARTY,
  ...CODEX_HOOK_LINES,
  UNPINNED_CONTENT,
].join('\n') + '\n';
// Shown right after DISCLOSURE when one question covers both agents: only what differs on Codex.
export const CODEX_ALSO_DISCLOSURE = [
  'The same three skills, at the same pins, are also installed for Codex, into .agents/skills/. What is said above applies to them too, and:',
  ...CODEX_HOOK_LINES,
].join('\n') + '\n';
const DISCLOSURES = new Map([[CLAUDE, DISCLOSURE], [FRONTEND_TARGETS.codex, CODEX_DISCLOSURE]]);
export const CONSENT_PROMPT = 'Install the frontend design skills? [Y/n] ';

// An empty line now means Yes, so end of input must be told apart from it: null is an
// unreadable answer, and an unreadable answer is not consent.
export function readAnswerLine(fd = 0, read = readSync) {
  const byte = Buffer.alloc(1);
  let line = '';
  while (line.length < 256) {
    if (read(fd, byte, 0, 1, null) !== 1) return null;
    const ch = byte.toString('latin1');
    if (ch === '\n') return line;
    line += ch;
  }
  return line;
}
const askOnTerminal = (question) => { process.stdout.write(question); return readAnswerLine(); };
export const acceptsAnswer = (answer) => typeof answer === 'string' && /^(|y|yes)$/i.test(answer.trim());

export const isOfferedType = (type) => type === 'frontend' || type === 'fullstack';

// The detector runs as a child process: importing it would register process-wide handlers that
// exit 0, and run() must stay synchronous. It prints {} on its own failures.
export function classifyWithDetector(assetRoot, cwd, { spawn = spawnSync, timeoutMs = 30000 } = {}) {
  const script = join(assetRoot, 'scripts', 'detect-stack.mjs');
  const result = spawn(process.execPath, [script, cwd], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) return { error: result.error.code ?? result.error.message };
  if (result.status !== 0) return { error: `detector exit ${result.status}` };
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch { return { error: 'detector output is not JSON' }; }
  if (typeof parsed?.projectType !== 'string') return { error: 'detector gave no project type' };
  return { type: parsed.projectType };
}

// ---- the project's own files: the prior record, the lock and the settings (all read-only here)

export function readChoice(cwd, target = CLAUDE) {
  try { return JSON.parse(readFileSync(join(cwd, target.choiceFile), 'utf8')); } catch { return null; }
}

export function readLock(cwd) {
  let text;
  try { text = readFileSync(join(cwd, 'skills-lock.json'), 'utf8'); } catch (e) {
    return { state: e.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  try {
    const skills = JSON.parse(text)?.skills;
    return typeof skills === 'object' && skills !== null ? { state: 'ok', skills } : { state: 'unreadable' };
  } catch { return { state: 'unreadable' }; }
}

const commandsOf = (settings) => Object.values(settings?.hooks ?? {}).flat()
  .flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : []))
  .map((hook) => hook?.command).filter((command) => typeof command === 'string');

// Any event in either file: the event is the CLI's choice, the path is what ties the hook to us.
export function hasImpeccableHook(cwd, target = CLAUDE) {
  return target.hookFiles.some((file) => {
    try {
      const settings = JSON.parse(readFileSync(join(cwd, ...file), 'utf8'));
      return commandsOf(settings).some((c) => c.replaceAll('\\', '/').includes(`${target.skillsDirLabel}/impeccable/`));
    } catch { return false; }
  });
}

const skillFile = (cwd, name, target) => join(cwd, ...target.skillsDir, name, 'SKILL.md');
const priorEntry = (prior, name) => (Array.isArray(prior?.skills) ? prior.skills.find((s) => s?.name === name) : undefined);

const DIFFERENT = 'present at a different revision';
const CHANGED_FILES = 'files changed since install';
const sameFiles = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

// The recorded digests are the only evidence of what was installed, so the survey checks them
// against the tree, and keeps them on a mismatch so a restored tree reads as installed again (BUG-106).
function surveyImpeccable(cwd, prior, target) {
  const entry = priorEntry(prior, 'impeccable');
  const recorded = entry?.pin === IMPECCABLE_PACKAGE && entry.files && typeof entry.files === 'object'
    && (INSTALLED_STATES.includes(entry.status) || entry.status === DIFFERENT);
  if (!recorded) return { state: DIFFERENT, detail: entry?.pin && entry.pin !== IMPECCABLE_PACKAGE ? entry.pin : 'unlocked' };
  if (!sameFiles(entry.files, impeccableFiles(cwd, target))) return { state: DIFFERENT, detail: CHANGED_FILES, files: entry.files };
  return { state: 'already installed', files: entry.files };
}

function surveyLocked(cwd, skill) {
  const lock = readLock(cwd);
  const commit = lock.state === 'ok' ? lock.skills[skill.name]?.commit : undefined;
  if (commit === skill.pin) return { state: 'already installed' };
  return { state: 'present at a different revision', detail: typeof commit === 'string' ? commit : 'unlocked' };
}

function surveySkill(cwd, skill, prior, target) {
  if (!existsSync(skillFile(cwd, skill.name, target))) return { state: 'absent' };
  return skill.via === 'impeccable' ? surveyImpeccable(cwd, prior, target) : surveyLocked(cwd, skill);
}

function verifySkill(cwd, skill, target) {
  if (!existsSync(skillFile(cwd, skill.name, target))) return { problem: `no ${target.skillsDirLabel}/${skill.name}/SKILL.md` };
  if (skill.via === 'impeccable') return {};
  const lock = readLock(cwd);
  if (lock.state === 'unreadable') return { problem: 'skills-lock.json unreadable' };
  const commit = lock.skills?.[skill.name]?.commit;
  if (commit === undefined) return { problem: `no skills-lock.json entry for ${skill.name}` };
  if (commit !== skill.pin) return { problem: `skills-lock.json commit for ${skill.name} is ${commit}, expected ${skill.pin}` };
  return {};
}

// ---- the spawn

function removeQuietly(dir) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a leftover temp dir is harmless */ }
}

// Files, not pipes, as in plugins.mjs: a grandchild holding an inherited pipe would keep
// spawnSync alive past the timeout. The command string holds only constants.
function spawnSkill(skill, { cwd, spawn, timeoutMs, env, platform, target }) {
  const dir = mkdtempSync(join(tmpdir(), 'cc-frontend-'));
  const fds = [];
  try {
    fds.push(openSync(join(dir, 'out'), 'w'), openSync(join(dir, 'err'), 'w'));
    const prefix = join(dir, 'prefix');
    mkdirSync(prefix);
    const childEnv = { ...env, DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' };
    if (platform === 'win32') childEnv.NoDefaultCurrentDirectoryInExePath = '1';
    const options = { cwd, env: childEnv, timeout: timeoutMs, windowsHide: true, stdio: ['ignore', fds[0], fds[1]] };
    const result = platform === 'win32' ? spawn(spawnLine(skill, prefix, target), { ...options, shell: true }) : spawn('npx', spawnArgs(skill, prefix, target), options);
    return { ...result, stderrText: readFileSync(join(dir, 'err'), 'utf8') };
  } finally {
    for (const fd of fds) closeSync(fd);
    removeQuietly(dir);
  }
}

// Returns the reason the install did not happen, or null on exit 0.
function failureReason(result, { timeoutMs, platform }) {
  const notFound = result.error?.code === 'ENOENT' || (platform === 'win32' && (result.status === 9009 || /is not recognized/i.test(result.stderrText ?? '')));
  if (notFound) return 'npx not found on PATH';
  if (result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM') return `timed out after ${formatTimeout(timeoutMs)}`;
  if (result.error) return `unexpected error: ${result.error.message}`;
  if (result.signal) return `signal ${result.signal}`;
  return result.status === 0 ? null : `exit ${result.status}`;
}

const nodeBelowFloor = (version) => {
  const parse = (v) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [have, need] = [parse(version), parse(SKILLS_CLI_NODE_FLOOR)];
  for (let i = 0; i < 3; i++) if (have[i] !== need[i]) return have[i] < need[i];
  return false;
};

// ---- consent

function consent({ withFrontendSkills, isInteractive, ask, prior, target, alsoDisclose }) {
  if (withFrontendSkills) return { accepted: true, reason: null };
  if (!isInteractive) return { accepted: false, choice: 'skipped', reason: 'non-interactive run' };
  if (prior?.choice === 'declined') return { accepted: false, choice: 'declined', reason: 'declined on an earlier run' };
  let answer;
  try { answer = ask(DISCLOSURES.get(target) + alsoDisclose + CONSENT_PROMPT); } catch { answer = null; }
  return acceptsAnswer(answer) ? { accepted: true, reason: null } : { accepted: false, choice: 'declined', reason: 'declined' };
}

// ---- one skill's outcome: a status, the report line and, for Impeccable, its file digests

const manual = (skill, target) => `to install it yourself: ${commandLine(skill, target)}`;
const line = (skill, text, target) => `frontend design skill ${skill.name}${target.suffix}: ${text}`;

function impeccableFiles(cwd, target) {
  try { return digestTree(join(cwd, ...target.skillsDir, 'impeccable')); } catch { return {}; }
}

// A Codex Impeccable edited .codex/hooks.json, so its installed line carries the re-trust warning.
const installedText = (skill, target) => (skill.via === 'impeccable' && target !== CLAUDE ? `installed (${skill.pin}); ${CODEX_RETRUST}` : `installed (${skill.pin})`);

function installOne(skill, ctx) {
  const { target } = ctx;
  if (skill.via === 'skills' && nodeBelowFloor(ctx.nodeVersion)) {
    return { status: 'not installed', stderr: line(skill, `not installed (needs Node >= 22.20, found ${ctx.nodeVersion}); ${manual(skill, target)}`, target) };
  }
  const failure = failureReason(spawnSkill(skill, ctx), ctx);
  if (failure) return { status: 'not installed', stderr: line(skill, `not installed (${failure}); ${manual(skill, target)}`, target) };
  const { problem } = verifySkill(ctx.cwd, skill, target);
  if (problem) return { status: 'not verified', stderr: line(skill, `not verified (${problem})`, target) };
  if (skill.via !== 'impeccable') return { status: 'installed', stdout: line(skill, installedText(skill, target), target) };
  const files = impeccableFiles(ctx.cwd, target);
  if (hasImpeccableHook(ctx.cwd, target)) return { status: 'installed', files, stdout: line(skill, installedText(skill, target), target) };
  return { status: 'installed without its design hook', files, stderr: line(skill, `installed without its design hook (${target.noHook})`, target) };
}

function surveyedOutcome(skill, found, target) {
  if (found.state === 'already installed') return { status: found.state, files: found.files, stdout: line(skill, 'already installed', target) };
  return { status: found.state, files: found.files, stderr: line(skill, `present at a different revision (${found.detail}); not changed`, target) };
}

function declinedLines(skills, reason, target) {
  const summary = `frontend design skills${target.suffix} not installed (${reason}; pass --with-frontend-skills to install them)`;
  if (reason === 'declined on an earlier run') return [summary];
  return [summary, ...skills.map((s) => `to install ${s.name}${target.suffix} yourself: ${commandLine(s, target)}`)];
}

// ---- the record

function recordEntry(skill, outcome) {
  const entry = { name: skill.name, source: skill.source, pin: skill.pin, status: outcome.status };
  if (skill.via === 'impeccable' && outcome.files) entry.files = outcome.files;
  return entry;
}

function writeRecord(cwd, { choice, reason, outcomes }, target) {
  const body = { choice, reason, cli: SKILLS_CLI, skills: FRONTEND_SKILLS.map((skill, i) => recordEntry(skill, outcomes[i])) };
  try {
    const file = join(cwd, target.choiceFile);
    mkdirSync(dirname(file), { recursive: true });
    writeAtomic(file, `${JSON.stringify(body, null, 2)}\n`);
    return null;
  } catch (e) {
    return `could not record the frontend skills choice (${e.code ?? e.message})`;
  }
}

function collect(outcomes, extra = []) {
  const stdout = outcomes.map((o) => o.stdout).filter(Boolean);
  const stderr = [...outcomes.map((o) => o.stderr).filter(Boolean), ...extra];
  return { stdout, stderr };
}

function offer(options) {
  const { cwd, withFrontendSkills, isInteractive, ask, target, alsoDisclose } = options;
  const prior = readChoice(cwd, target);
  const surveyed = FRONTEND_SKILLS.map((skill) => surveySkill(cwd, skill, prior, target));
  const present = surveyed.map((found, i) => (found.state === 'absent' ? null : surveyedOutcome(FRONTEND_SKILLS[i], found, target)));
  if (!present.includes(null)) {
    const recordError = writeRecord(cwd, { choice: prior?.choice ?? 'skipped', reason: 'nothing to install', outcomes: present }, target);
    return collect(present, recordError ? [recordError] : []);
  }
  const decision = consent({ withFrontendSkills, isInteractive, ask, prior, target, alsoDisclose });
  if (!decision.accepted) {
    const absent = FRONTEND_SKILLS.filter((_, i) => present[i] === null);
    const outcomes = present.map((o) => o ?? { status: 'not installed' });
    const recordError = writeRecord(cwd, { choice: decision.choice, reason: decision.reason, outcomes }, target);
    const shown = collect(present.filter(Boolean));
    return { stdout: shown.stdout, stderr: [...shown.stderr, ...declinedLines(absent, decision.reason, target), ...(recordError ? [recordError] : [])] };
  }
  const outcomes = FRONTEND_SKILLS.map((skill, i) => present[i] ?? installOne(skill, options));
  const recordError = writeRecord(cwd, { choice: 'accepted', reason: null, outcomes }, target);
  return collect(outcomes, recordError ? [recordError] : []);
}

// Never throws: every outcome is lines for bin to print, and the install itself never fails.
// `agent` picks the target (FEAT-087); `alsoDisclose` lets one prompt cover both agents' installs.
export function offerFrontendSkills({ cwd, withFrontendSkills = false, isInteractive = false, ask = askOnTerminal, spawn = spawnSync, timeoutMs = FRONTEND_TIMEOUT_MS, env = process.env, platform = process.platform, nodeVersion = process.versions.node, agent = 'claude', alsoDisclose = '' } = {}) {
  const target = FRONTEND_TARGETS[agent] ?? CLAUDE;
  try {
    return offer({ cwd, withFrontendSkills, isInteractive, ask, spawn, timeoutMs, env, platform, nodeVersion, target, alsoDisclose });
  } catch (e) {
    return { stdout: [], stderr: [`frontend design skills${target.suffix}: unexpected error: ${e.message}`] };
  }
}
