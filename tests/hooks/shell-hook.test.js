import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, isAbsolute, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BASH } from '../helpers/bash.js'
import { hookCandidates, runShellHook } from '../../project-template/.claude/hooks/shell-hook.mjs'

const HOOKS_DIR = '/proj/.claude/hooks'
const NAMES = ['context-guard.sh', 'post-compact.sh', 'verbosity-remind.sh']
const PS_FLAGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']

// A fake spawn answering from a table; a program missing from it is not installed.
function harness(table, files) {
  const calls = []
  const warnings = []
  const spawn = (program, args, opts) => {
    calls.push({ program, args, opts })
    return table[program] ?? { error: { code: 'ENOENT' } }
  }
  const exists = (path) => files.some((f) => path === join(HOOKS_DIR, f))
  const run = (name, platform, env = {}) =>
    runShellHook(name, { platform, hooksDir: HOOKS_DIR, env, exists, spawn, warn: (m) => warnings.push(m) })
  return { calls, warnings, run }
}

const ALL_FILES = ['context-guard.sh', 'context-guard.ps1', 'post-compact.sh', 'post-compact.ps1', 'verbosity-remind.sh']

describe('shell-hook.mjs candidate walk (BUG-113)', () => {
  it('(a) off win32 the only candidate is bash with the .sh', () => {
    for (const platform of ['darwin', 'linux']) {
      for (const name of NAMES) {
        expect(hookCandidates(name, platform)).toEqual([{ program: 'bash', script: name, args: [] }])
      }
    }
  })

  it('(b) on win32 the order is powershell, pwsh, bash', () => {
    for (const name of NAMES) {
      const ps1 = name.replace(/\.sh$/, '.ps1')
      expect(hookCandidates(name, 'win32')).toEqual([
        { program: 'powershell', script: ps1, args: PS_FLAGS },
        { program: 'pwsh', script: ps1, args: PS_FLAGS },
        { program: 'bash', script: name, args: [] },
      ])
    }
  })

  it('(c) win32 with everything present spawns powershell once and returns its status', () => {
    const h = harness({ powershell: { status: 0 } }, ALL_FILES)
    expect(h.run('context-guard.sh', 'win32')).toBe(0)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].program).toBe('powershell')
    expect(h.calls[0].args).toEqual([...PS_FLAGS, join(HOOKS_DIR, 'context-guard.ps1')])
  })

  it('(d) win32 falls back to pwsh when powershell is missing', () => {
    const h = harness({ pwsh: { status: 0 } }, ALL_FILES)
    h.run('context-guard.sh', 'win32')
    expect(h.calls.map((c) => c.program)).toEqual(['powershell', 'pwsh'])
    expect(h.calls[1].args).toEqual([...PS_FLAGS, join(HOOKS_DIR, 'context-guard.ps1')])
  })

  it('(e) win32 falls back to bash when no PowerShell is installed', () => {
    const h = harness({ bash: { status: 0 } }, ALL_FILES)
    h.run('context-guard.sh', 'win32')
    expect(h.calls.map((c) => c.program)).toEqual(['powershell', 'pwsh', 'bash'])
    expect(h.calls[2].args).toEqual([join(HOOKS_DIR, 'context-guard.sh')])
  })

  it('(f) win32 with no .ps1 sibling goes straight to bash without spawning for it', () => {
    const h = harness({ bash: { status: 0 } }, ['verbosity-remind.sh'])
    h.run('verbosity-remind.sh', 'win32')
    expect(h.calls.map((c) => c.program)).toEqual(['bash'])
    expect(h.calls[0].args).toEqual([join(HOOKS_DIR, 'verbosity-remind.sh')])
  })

  it('(g) linux runs bash once and never the .ps1', () => {
    const h = harness({ bash: { status: 0 }, powershell: { status: 0 } }, ALL_FILES)
    h.run('context-guard.sh', 'linux')
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0].program).toBe('bash')
    expect(h.calls[0].args).toEqual([join(HOOKS_DIR, 'context-guard.sh')])
  })

  it('(h) a started candidate exit code is final', () => {
    const two = harness({ powershell: { status: 2 }, bash: { status: 0 } }, ALL_FILES)
    expect(two.run('context-guard.sh', 'win32')).toBe(2)
    expect(two.calls).toHaveLength(1)
    const one = harness({ bash: { status: 1 } }, ALL_FILES)
    expect(one.run('context-guard.sh', 'linux')).toBe(1)
  })

  it('(i) every interpreter missing, or no script present, exits 0 quietly', () => {
    const noInterpreter = harness({}, ALL_FILES)
    expect(noInterpreter.run('context-guard.sh', 'win32')).toBe(0)
    expect(noInterpreter.warnings).toEqual([])
    const noScript = harness({ bash: { status: 1 } }, [])
    expect(noScript.run('context-guard.sh', 'linux')).toBe(0)
    expect(noScript.calls).toEqual([])
  })

  it('(j) an interpreter that cannot start for another reason warns once and fails open', () => {
    const h = harness({ powershell: { error: { code: 'EACCES' } }, bash: { status: 1 } }, ALL_FILES)
    expect(h.run('context-guard.sh', 'win32')).toBe(0)
    expect(h.warnings).toHaveLength(1)
    expect(h.warnings[0]).toContain('powershell')
    expect(h.warnings[0]).toContain('EACCES')
    expect(h.calls).toHaveLength(1)
  })

  it('(k) a child killed by a signal exits 0', () => {
    const h = harness({ bash: { status: null } }, ALL_FILES)
    expect(h.run('context-guard.sh', 'linux')).toBe(0)
  })

  it('(l) the child inherits stdio and gets the env unchanged', () => {
    const env = { CC_PROJECT_ROOT: '/proj', KEEP: '1' }
    const h = harness({ bash: { status: 0 } }, ALL_FILES)
    h.run('context-guard.sh', 'linux', env)
    expect(h.calls[0].opts.stdio).toBe('inherit')
    expect(h.calls[0].opts.env).toBe(env)
  })

  it('(m) names that are not a bare <word>.sh return 0 without spawning', () => {
    const h = harness({ bash: { status: 1 } }, ALL_FILES)
    for (const name of ['../x.sh', 'a/b.sh', 'x.ps1', '', undefined]) {
      expect(h.run(name, 'linux')).toBe(0)
    }
    expect(h.calls).toEqual([])
  })
})

// ---- registered commands (BUG-113) ----

const WIN32 = process.platform === 'win32'
const TEMPLATE = resolve(dirname(fileURLToPath(import.meta.url)), '../../project-template')

function commandsIn(root) {
  const { hooks } = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8'))
  return Object.entries(hooks).flatMap(([event, entries]) =>
    entries.flatMap((entry) =>
      entry.hooks.filter((h) => h.type === 'command').map((h) => ({ event, command: h.command }))))
}

function templateCommands() {
  return commandsIn(TEMPLATE)
}

function registered(event) {
  return templateCommands().filter((c) => c.event === event).map((c) => c.command)
}

describe('template hook commands (BUG-113)', () => {
  it('every command starts with node, so none depends on an interpreter that may be absent', () => {
    const offenders = templateCommands()
      .filter(({ command }) => command.trim().split(/\s+/)[0] !== 'node')
      .map(({ event, command }) => `${event}: ${command}`)
    expect(offenders).toEqual([])
  })

  it('no command names powershell, pwsh or bash -c', () => {
    const named = templateCommands().filter(({ command }) => /powershell|pwsh|bash -c/.test(command))
    expect(named).toEqual([])
  })

  it('UserPromptSubmit and PostCompact are one entry each, launching the shell hooks in order', () => {
    const { hooks } = JSON.parse(readFileSync(join(TEMPLATE, '.claude/settings.json'), 'utf8'))
    expect(hooks.UserPromptSubmit).toHaveLength(1)
    expect(hooks.UserPromptSubmit[0].matcher).toBe('')
    const prompt = registered('UserPromptSubmit')
    expect(prompt).toHaveLength(2)
    expect(prompt[0].endsWith(' verbosity-remind.sh')).toBe(true)
    expect(prompt[1].endsWith(' context-guard.sh')).toBe(true)
    expect(hooks.PostCompact).toHaveLength(1)
    const compact = registered('PostCompact')
    expect(compact).toHaveLength(1)
    expect(compact[0].endsWith(' post-compact.sh')).toBe(true)
  })
})

// This repository dogfoods the template: its own settings.json kept the raw
// bash -c + powershell pairs after PR #444 fixed the template, so the same
// prompt-time errors survived here. These assertions make re-adding one red.
describe('repository hook commands (BUG-113)', () => {
  const REPO = resolve(TEMPLATE, '..')

  it('every command starts with node, so none depends on an interpreter that may be absent', () => {
    const offenders = commandsIn(REPO)
      .filter(({ command }) => command.trim().split(/\s+/)[0] !== 'node')
      .map(({ event, command }) => `${event}: ${command}`)
    expect(offenders).toEqual([])
  })

  it('no command names powershell, pwsh or bash -c', () => {
    const named = commandsIn(REPO).filter(({ command }) => /powershell|pwsh|bash -c/.test(command))
    expect(named).toEqual([])
  })

  it('the launcher is byte-identical to the template copy', () => {
    const live = readFileSync(join(REPO, '.claude/hooks/shell-hook.mjs'))
    const tpl = readFileSync(join(TEMPLATE, '.claude/hooks/shell-hook.mjs'))
    expect(live.equals(tpl)).toBe(true)
  })
})

function hasPowerShell() {
  return spawnSync('powershell', ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore' }).status === 0
}

const HAS_IMPL = BASH !== null || (WIN32 && hasPowerShell())

// The inherited PATH key is usually `Path` on win32: rewrite that one, never add a second.
function withPath(env, value) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  return { ...env, [key]: value }
}

function pathOf(env) {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path')
  return key ? env[key] : ''
}

// The Windows CI PATH can resolve bash to WSL's launcher; the probed one goes first.
function hostEnv() {
  const env = { ...process.env }
  for (const key of ['CLAUDE_PROJECT_DIR', 'CC_PROJECT_ROOT', 'CC_GUARD_DEBUG']) delete env[key]
  if (!WIN32 || !BASH || !isAbsolute(BASH)) return env
  return withPath(env, dirname(BASH) + delimiter + pathOf(env))
}

// In a worker thread, win32's process.env is a case-sensitive copy, so Node's own
// `process.env.comspec` lookup misses `ComSpec` and falls back to a bare `cmd.exe`, which is
// then searched on the child's PATH. Name the shell by its full path, so a test that empties
// PATH still starts it.
function hostShell() {
  if (!WIN32) return true
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'comspec')
  return (key && process.env[key]) || true
}

function runRegistered(command, { cwd, projectDir, input = '', env = hostEnv() }) {
  const childEnv = projectDir ? { ...env, CLAUDE_PROJECT_DIR: projectDir } : env
  return spawnSync(command, { shell: hostShell(), cwd, env: childEnv, input, encoding: 'utf8', timeout: 30000 })
}

describe.skipIf(!HAS_IMPL)('registered hooks run through a shell (BUG-113)', () => {
  let base
  let root
  const counter = () => join(root, '.claude/memory/turn-count.txt')
  const readCount = () => readFileSync(counter(), 'utf8').trim()
  const payload = (id) => JSON.stringify({ session_id: id, prompt: 'hi' })

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'cc shell-hook-'))
    root = join(base, 'my project')
    cpSync(join(TEMPLATE, '.claude/hooks'), join(root, '.claude/hooks'), { recursive: true })
    mkdirSync(join(root, '.claude/memory'), { recursive: true })
    writeFileSync(join(root, '.claude/memory/context-threshold.txt'), '25\n')
    writeFileSync(counter(), 's1 0\n')
  })

  afterEach(() => rmSync(base, { recursive: true, force: true }))

  const all = () => [...registered('UserPromptSubmit'), ...registered('PostCompact')]

  it('(a) every registered command exits 0 with an empty stderr', () => {
    for (const command of all()) {
      const r = runRegistered(command, { cwd: root, projectDir: root, input: payload('s1') })
      expect({ command, status: r.status, stderr: r.stderr }).toEqual({ command, status: 0, stderr: '' })
    }
  })

  it('(b) one prompt advances the turn count once and PostCompact resets it', () => {
    writeFileSync(counter(), 's1 3\n')
    for (const command of registered('UserPromptSubmit')) {
      runRegistered(command, { cwd: root, projectDir: root, input: payload('s1') })
    }
    expect(readCount()).toBe('s1 4')
    runRegistered(registered('PostCompact')[0], { cwd: root, projectDir: root })
    expect(readCount()).toBe('0')
  })

  it('(c) a subdirectory cwd keeps the root counter and reaches the script stdin and root', () => {
    writeFileSync(counter(), 'old-id 69\n')
    const deep = join(root, 'src/deep')
    mkdirSync(deep, { recursive: true })
    const guard = registered('UserPromptSubmit').find((c) => c.endsWith(' context-guard.sh'))
    runRegistered(guard, { cwd: deep, projectDir: root, input: payload('new-id') })
    expect(readCount()).toBe('new-id 1')
    expect(existsSync(join(deep, '.claude'))).toBe(false)
  })

  it('(d) a missing launcher exits 0 and prints nothing', () => {
    rmSync(join(root, '.claude/hooks/shell-hook.mjs'))
    for (const command of all()) {
      const r = runRegistered(command, { cwd: root, projectDir: root, input: payload('s1') })
      expect({ command, status: r.status, stdout: r.stdout, stderr: r.stderr })
        .toEqual({ command, status: 0, stdout: '', stderr: '' })
    }
  })

  it('(e) with no interpreter on PATH the guard exits 0 quietly and changes nothing', () => {
    writeFileSync(counter(), 's1 3\n')
    const empty = join(base, 'empty')
    mkdirSync(empty)
    const guard = registered('UserPromptSubmit').find((c) => c.endsWith(' context-guard.sh'))
    const command = guard.replace(/^node/, `"${process.execPath}"`)
    const r = runRegistered(command, {
      cwd: root, projectDir: root, input: payload('s1'), env: withPath(hostEnv(), empty),
    })
    // error names a shell that never started, which status and stderr alone cannot tell apart.
    expect({ error: r.error?.code, status: r.status, stderr: r.stderr })
      .toEqual({ error: undefined, status: 0, stderr: '' })
    expect(readCount()).toBe('s1 3')
  })

  it('(f) a started script exit code reaches the caller', () => {
    writeFileSync(join(root, '.claude/hooks/exit-two.sh'), 'exit 2\n')
    const bootstrap = registered('PostCompact')[0].replace(/post-compact\.sh$/, 'exit-two.sh')
    const r = runRegistered(bootstrap, { cwd: root, projectDir: root })
    expect(r.status).toBe(2)
  })
})
