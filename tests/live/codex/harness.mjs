// Sets up and drives one real `codex exec` run against a project that the packed
// code-conductor installed [FEAT-091]. Every path the run touches is a temporary one:
// HOME, CODEX_HOME and the project, so no user config or trust store is read or written.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const IS_WINDOWS = process.platform === 'win32';

// The flags that exist on main today. Extend this list, and only this list, when the
// Codex-only install (#485) lands; every assertion runs against whatever it installs.
export const INSTALL_FLAGS = ['--project', '--codex', '--no-deps'];
// The layout shared with Claude Code, the only one whose guard reads the lean profile.
export const SHARED_INSTALL_FLAGS = [...INSTALL_FLAGS, '--claude'];

// The model name is arbitrary: the mock provider answers for any.
export const MOCK_MODEL = 'gpt-6.2-sol';

// A missing binary is a skip on a developer machine and a failure in CI, so the suite
// cannot vanish quietly where it is meant to run.
export function codexAvailability(env = process.env, probe = probeCodex) {
  const version = probe(env.CODEX_BIN || 'codex');
  if (version) return { run: true, version };
  if (env.CI) return { run: false, fail: true, reason: 'codex is not on PATH in CI; the live Codex suite must not be skipped there' };
  return { run: false, fail: false, reason: 'codex is not on PATH; the live Codex suite is skipped locally' };
}

export function probeCodex(bin) {
  const res = spawnSync(bin, ['--version'], { encoding: 'utf8', shell: IS_WINDOWS, windowsHide: true, timeout: 30000 });
  return res.status === 0 ? res.stdout.trim() : '';
}

const tomlString = (s) => JSON.stringify(s);

// On Windows, Codex 0.172 downgraded workspace-write to read-only and rejected every
// command "by policy" until the unelevated sandbox was chosen (measured 2026-12-17).
// That sandbox refuses to run when the writable roots form split sets ("cannot enforce
// split writable root sets directly", windows-latest runner, PR #511), so on Windows the
// project is the only writable root: /tmp and $TMPDIR are left out. Narrower, not weaker.
export function codexConfigToml({ baseUrl, projectDir, model = MOCK_MODEL, platform = process.platform, mcpServer }) {
  const windows = platform === 'win32'
    ? ['[windows]', 'sandbox = "unelevated"', '', '[sandbox_workspace_write]', 'exclude_tmpdir_env_var = true', 'exclude_slash_tmp = true', '']
    : [];
  return [
    `model = ${tomlString(model)}`,
    'model_provider = "mock"',
    'approval_policy = "never"',
    'sandbox_mode = "workspace-write"',
    '',
    '[model_providers.mock]',
    'name = "mock"',
    `base_url = ${tomlString(baseUrl)}`,
    'wire_api = "responses"',
    '',
    `[projects.${tomlString(projectDir)}]`,
    'trust_level = "trusted"',
    '',
    ...windows,
    ...(mcpServer ? ['[mcp_servers.docs]', 'command = "node"', `args = [${tomlString(mcpServer)}]`, 'default_tools_approval_mode = "approve"', ''] : []),
  ].join('\n');
}

export function makeTempDirs(prefix = 'cc-codex-live-') {
  // realpathSync.native expands Windows 8.3 short names (C:\Users\RUNNER~1), so Codex and
  // the config name the project by one spelling.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  const dirs = { root, home: join(root, 'home'), codexHome: join(root, 'codex-home'), project: join(root, 'project'), pack: join(root, 'pack') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  return dirs;
}

// A child environment that cannot reach the developer's own config, trust store or keys.
export function isolatedEnv({ home, codexHome }, base = process.env) {
  const env = { ...base };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CC_HOOK_ALLOW', 'CC_GUARD3_WARN', 'CC_HOOK_DEBUG', 'CC_PROFILE', 'OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[k];
  // The session the suite is started from: orchestrate.mjs refuses an id that is not Codex's own.
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  return { ...env, HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, CC_FLOW_OFF: '1' };
}

function run(cmd, args, opts) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, shell: IS_WINDOWS, timeout: 300000, ...opts });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} exited ${res.status}${res.error ? ` (${res.error.message})` : ''}\n${res.stdout}\n${res.stderr}`);
  }
  return res;
}

export function packConductor(packDir) {
  run('npm', ['pack', '--silent', '--pack-destination', packDir], { cwd: REPO_ROOT });
  const tgz = readdirSync(packDir).find((f) => f.endsWith('.tgz'));
  if (!tgz) throw new Error(`npm pack wrote no tarball to ${packDir}`);
  return join(packDir, tgz);
}

export function installConductor({ tgz, project, env, flags = INSTALL_FLAGS }) {
  return run('npm', ['exec', '--yes', `--package=${tgz}`, '--', 'code-conductor', ...flags], { cwd: project, env });
}

// A PreToolUse hook placed before the guard that appends each payload Codex sends to a
// JSONL file. It only touches the test's own temporary project.
export function addPayloadRecorder(project, outFile) {
  const hooksPath = join(project, '.codex', 'hooks.json');
  const hooks = JSON.parse(readFileSync(hooksPath, 'utf8'));
  // Single quotes only inside, so one double-quoted argument survives bash, cmd and PowerShell.
  const target = outFile.split('\\').join('/');
  const script = `const f=require('fs');f.appendFileSync('${target}',f.readFileSync(0,'utf8').trim()+String.fromCharCode(10))`;
  hooks.hooks.PreToolUse.unshift({ matcher: '.*', hooks: [{ type: 'command', command: `node -e "${script}"` }] });
  writeFileSync(hooksPath, JSON.stringify(hooks, null, 2));
}

export function readPayloads(outFile) {
  if (!existsSync(outFile)) return [];
  return readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

export const CODEX_EXEC_ARGS = ['exec', '--skip-git-repo-check', '--dangerously-bypass-hook-trust', '-'];

// The hooks Codex found in a project, each with the hash its trust is bound to (`currentHash`),
// asked of `codex app-server` over stdio.
export function listHooks({ cwd, env, bin = process.env.CODEX_BIN || 'codex', timeout = 60000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['app-server'], { cwd, env, windowsHide: true, shell: IS_WINDOWS });
    const timer = setTimeout(() => settle(reject, new Error('codex app-server did not answer hooks/list')), timeout);
    // Closing stdin ends the server; killing the Windows shell around it would leave it running.
    function settle(fn, value) { clearTimeout(timer); child.stdin.end(); child.on('close', () => fn(value)); }
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    createInterface({ input: child.stdout }).on('line', (line) => {
      const { id, result, error } = JSON.parse(line);
      if (id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'hooks/list', params: { cwds: [cwd] } }); }
      if (id === 2) (error ? settle(reject, new Error(error.message)) : settle(resolve, result.data.flatMap((d) => d.hooks)));
    });
    child.on('error', reject);
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'cc-live', version: '1.0.0' } } });
  });
}

// Asynchronous on purpose: the mock provider answers from this same process, so a
// spawnSync here would block the server and the run would hang until its timeout.
// --dangerously-bypass-hook-trust: a fresh project has no trusted hooks, and this one is
// the test's own temporary project. The prompt goes on stdin (`-`), so no shell has to
// quote it; Windows needs the shell only to resolve npm's codex.cmd shim.
export function runCodexExec({ cwd, env, prompt, bin = process.env.CODEX_BIN || 'codex', timeout = 180000 }) {
  return new Promise((resolve) => {
    const child = spawn(bin, CODEX_EXEC_ARGS, { cwd, env, windowsHide: true, shell: IS_WINDOWS });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c) => { stdout += c; });
    child.stderr.setEncoding('utf8').on('data', (c) => { stderr += c; });
    const timer = setTimeout(() => child.kill(), timeout);
    child.on('error', (error) => { clearTimeout(timer); resolve({ status: null, error, stdout, stderr }); });
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
    child.stdin.end(prompt);
  });
}
