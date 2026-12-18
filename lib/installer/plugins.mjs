import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// FEAT-039: the one place the plugin spec lives. Every command string, prompt and
// registry key below is built from it, so a marketplace rename is a one-line change
// that tests/installer/plugins.test.js pins.
export const SUPERPOWERS_PLUGIN = 'superpowers@claude-plugins-official';
export const MANUAL_COMMAND = `/plugin install ${SUPERPOWERS_PLUGIN}`;
export const DEFAULT_TIMEOUT_MS = 60000;
const MARKETPLACE = SUPERPOWERS_PLUGIN.slice(SUPERPOWERS_PLUGIN.indexOf('@') + 1);
export const CONSENT_PROMPT = `Install the superpowers plugin (third-party code, from the ${MARKETPLACE} marketplace) with 'claude plugin install ${SUPERPOWERS_PLUGIN}'? [y/N] `;
export const NOTICES = {
  installed: 'installed the superpowers plugin; run /reload-plugins in any open Claude Code session',
  already: 'superpowers plugin already installed for Claude Code',
};

export const fallbackLine = (reason) => `superpowers plugin not installed (${reason}); install it inside Claude Code: ${MANUAL_COMMAND}`;

// FEAT-087: superpowers for Codex. Measured on codex-cli 0.172.0: `codex plugin list` lists it as
// superpowers@openai-curated-remote, a catalog that needs a ChatGPT login.
export const CODEX_SUPERPOWERS_PLUGIN = 'superpowers@openai-curated-remote';
export const CODEX_MANUAL_COMMAND = `codex plugin add ${CODEX_SUPERPOWERS_PLUGIN}`;
const CODEX_MARKETPLACE = CODEX_SUPERPOWERS_PLUGIN.slice(CODEX_SUPERPOWERS_PLUGIN.indexOf('@') + 1);
// Codex keeps plugins in its own home, not in the project, so both questions that cover it say so.
const CODEX_HOME_NOTE = "It writes to Codex's home folder ($CODEX_HOME, by default ~/.codex), outside this project.";
export const CODEX_CONSENT_PROMPT = `Install the superpowers plugin for Codex (third-party code, from the ${CODEX_MARKETPLACE} marketplace) with '${CODEX_MANUAL_COMMAND}'? ${CODEX_HOME_NOTE} [y/N] `;
// One answer for both agents when --codex installs Claude Code too: the prompt names both commands.
export const BOTH_CONSENT_PROMPT = `Install the superpowers plugin (third-party code) for Claude Code with 'claude plugin install ${SUPERPOWERS_PLUGIN}' and for Codex with '${CODEX_MANUAL_COMMAND}'? For Codex: ${CODEX_HOME_NOTE} [y/N] `;
export const CODEX_NOTICES = {
  installed: 'installed the superpowers plugin for Codex; start a new Codex session to load it',
  already: 'superpowers plugin already installed for Codex',
};
// A skipped offer says nothing about the plugin's state: Codex gives no reliable offline way to
// check it (`codex plugin list` queries a remote catalog), so it may already be installed.
export const codexSkippedLine = (reason) => `superpowers plugin not offered for Codex (${reason}); if Codex does not have it yet: ${CODEX_MANUAL_COMMAND}`;
export const codexDeclinedLine = `superpowers plugin left as it is for Codex (declined); if Codex does not have it yet: ${CODEX_MANUAL_COMMAND}`;
export const codexFallbackLine = (reason) => `superpowers plugin not installed for Codex (${reason}); install it yourself: ${CODEX_MANUAL_COMMAND}`;

const CLAUDE_AGENT = { cli: 'claude', args: ['plugin', 'install', SUPERPOWERS_PLUGIN], fallback: fallbackLine, prompt: CONSENT_PROMPT };
const CODEX_AGENT = { cli: 'codex', args: ['plugin', 'add', CODEX_SUPERPOWERS_PLUGIN], fallback: codexFallbackLine, prompt: CODEX_CONSENT_PROMPT };
const commandOf = (agent) => [agent.cli, ...agent.args].join(' ');
export const formatTimeout = (ms) => (ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`);

// Claude Code's registry, not ours: a miss only costs the offer, never a failure.
export function isRegistered(home) {
  try {
    const registry = JSON.parse(readFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), 'utf8'));
    const plugins = registry?.plugins;
    return typeof plugins === 'object' && plugins !== null && Object.hasOwn(plugins, SUPERPOWERS_PLUGIN);
  } catch { return false; }
}

// Synchronous so run() keeps its sync contract; one byte at a time so nothing past the
// answer is consumed. EOF ends the line, so a closed stdin reads as a declined answer.
export function readLine(fd = 0, read = readSync) {
  const byte = Buffer.alloc(1);
  let line = '';
  while (line.length < 256 && read(fd, byte, 0, 1, null) === 1) {
    const ch = byte.toString('latin1');
    if (ch === '\n') break;
    line += ch;
  }
  return line;
}

const askOnTerminal = (question) => { process.stdout.write(question); return readLine(); };

// FEAT-037 consent rule: third-party code is offered, never silently run.
function refusalReason({ withPlugins, isInteractive, ask, prompt }) {
  if (withPlugins) return null;
  if (!isInteractive) return 'non-interactive run; pass --with-plugins to install it';
  let answer;
  try { answer = ask(prompt); } catch { return 'declined'; }
  return /^(y|yes)$/i.test(String(answer ?? '').trim()) ? null : 'declined';
}

function removeQuietly(rm, dir) {
  // Best-effort: on win32 an orphaned grandchild can still hold the files (EBUSY), and the
  // outcome is already fixed, so a cleanup error must never become the reported reason.
  try { rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* leftover tmp dir is harmless */ }
}

// Files, not pipes: a grandchild that inherited a pipe (cmd.exe's claude, or a git clone)
// would hold spawnSync past the timeout; with file descriptors there is nothing to wait on.
function spawnInstall({ spawn, timeoutMs, env, platform, rm }, agent = CLAUDE_AGENT) {
  const dir = mkdtempSync(join(tmpdir(), 'cc-plugin-'));
  const outPath = join(dir, 'out');
  const errPath = join(dir, 'err');
  const fds = [];
  try {
    fds.push(openSync(outPath, 'w'), openSync(errPath, 'w'));
    // cwd is our empty temp dir: cmd.exe (and a PATH holding '.') resolves a bare `claude` (or `codex`)
    // from the current directory first, so a claude.cmd committed to the project must not run.
    const options = { stdio: ['ignore', fds[0], fds[1]], timeout: timeoutMs, windowsHide: true, env, cwd: dir };
    // win32: one string and no args array, so claude.cmd resolves and DEP0190 does not fire.
    // The string holds only literals and the constant; no user input reaches the shell.
    const result = platform === 'win32'
      ? spawn(commandOf(agent), { ...options, shell: true })
      : spawn(agent.cli, agent.args, options);
    return { ...result, stdoutText: readFileSync(outPath, 'utf8'), stderrText: readFileSync(errPath, 'utf8') };
  } finally {
    for (const fd of fds) closeSync(fd);
    removeQuietly(rm, dir);
  }
}

const failed = (reason, diagnostic = '', agent = CLAUDE_AGENT) => ({
  status: 'failed',
  lines: diagnostic ? [agent.fallback(reason), `${agent.cli} plugin ${agent.args[1]} said: ${diagnostic}`] : [agent.fallback(reason)],
});

function notFound(result, platform) {
  if (result.error?.code === 'ENOENT') return true;
  return platform === 'win32' && (result.status === 9009 || /is not recognized/i.test(result.stderrText));
}

// The CLI's error text is not ours and changes between releases, so every other
// non-zero exit is one generic reason plus the first stderr line as context.
export function classifyInstall(result, { timeoutMs, platform }, agent = CLAUDE_AGENT) {
  if (notFound(result, platform)) return failed(`${agent.cli} CLI not found on PATH`, '', agent);
  if (result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM') return failed(`timed out after ${formatTimeout(timeoutMs)}`, '', agent);
  if (result.error) return failed(`unexpected error: ${result.error.message}`, '', agent);
  if (result.status === 0) return { status: 'installed', lines: [] };
  if (/already installed/i.test(`${result.stdoutText}\n${result.stderrText}`)) return { status: 'already', lines: [] };
  const firstLine = result.stderrText.split(/\r?\n/, 1)[0].trim().slice(0, 200);
  return failed(`${agent.cli} plugin ${agent.args[1]} failed (exit ${result.status})`, firstLine, agent);
}

// Never throws: like the installer heal, every outcome is a status plus lines for bin to emit.
export function offerSuperpowers({ home, withPlugins = false, isInteractive = false, ask = askOnTerminal, spawn = spawnSync, timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env, platform = process.platform, rm = rmSync, prompt = CONSENT_PROMPT } = {}) {
  try {
    if (isRegistered(home)) return { status: 'already', lines: [] };
    const reason = refusalReason({ withPlugins, isInteractive, ask, prompt });
    if (reason) return { status: 'skipped', lines: [fallbackLine(reason)] };
    return classifyInstall(spawnInstall({ spawn, timeoutMs, env, platform, rm }), { timeoutMs, platform });
  } catch (e) {
    return { status: 'failed', lines: [fallbackLine(`unexpected error: ${e.message}`)] };
  }
}

// FEAT-087: the Codex offer. Same consent rule, spawn and never-throw contract; Codex keeps no
// registry we can read, so there is no pre-check and an `already installed` reply counts as already.
export function offerCodexSuperpowers({ withPlugins = false, isInteractive = false, ask = askOnTerminal, spawn = spawnSync, timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env, platform = process.platform, rm = rmSync } = {}) {
  try {
    const reason = refusalReason({ withPlugins, isInteractive, ask, prompt: CODEX_AGENT.prompt });
    if (reason) return { status: 'skipped', lines: [reason === 'declined' ? codexDeclinedLine : codexSkippedLine(reason)] };
    return classifyInstall(spawnInstall({ spawn, timeoutMs, env, platform, rm }, CODEX_AGENT), { timeoutMs, platform }, CODEX_AGENT);
  } catch (e) {
    return { status: 'failed', lines: [codexFallbackLine(`unexpected error: ${e.message}`)] };
  }
}
