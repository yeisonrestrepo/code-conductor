// settings.json is committed and shared by teams on mixed operating systems, and Claude Code
// runs every command registered for an event. So the interpreter is chosen here, at run
// time, and a host without one exits 0 instead of printing a hook error (BUG-113).
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']
const HOOK_NAME = /^[A-Za-z0-9._-]+\.sh$/

export function hookCandidates(name, platform) {
  const bash = { program: 'bash', script: name, args: [] }
  if (platform !== 'win32') return [bash]
  // PowerShell goes first on Windows: it is that platform's own implementation, and a
  // bash found on PATH there may be WSL's launcher rather than Git Bash.
  const ps1 = name.replace(/\.sh$/, '.ps1')
  return [
    { program: 'powershell', script: ps1, args: PS_FLAGS },
    { program: 'pwsh', script: ps1, args: PS_FLAGS },
    bash,
  ]
}

export function runShellHook(name, { platform, hooksDir, env, exists = existsSync, spawn = spawnSync, warn }) {
  if (typeof name !== 'string' || !HOOK_NAME.test(name)) return 0
  for (const { program, script, args } of hookCandidates(name, platform)) {
    const scriptPath = join(hooksDir, script)
    if (!exists(scriptPath)) continue
    const result = spawn(program, [...args, scriptPath], { stdio: 'inherit', env })
    if (result.error?.code === 'ENOENT') continue
    if (result.error) {
      // The three hooks are advisory, so an interpreter that cannot start fails open.
      warn(`shell-hook: ${program} did not start (${result.error.code})`)
      return 0
    }
    return result.status ?? 0
  }
  return 0
}

export function main(name) {
  const root = resolve(process.env.CLAUDE_PROJECT_DIR || '.')
  const hooksDir = join(root, '.claude', 'hooks')
  process.exitCode = runShellHook(name, {
    platform: process.platform,
    hooksDir,
    env: { ...process.env, CC_PROJECT_ROOT: root },
    warn: (message) => process.stderr.write(message + '\n'),
  })
}
