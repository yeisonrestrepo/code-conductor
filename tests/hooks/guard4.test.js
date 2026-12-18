import { describe, it, expect, afterAll } from 'vitest'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const REPO_ROOT = resolve(__dirname, '../..')
const HOOK = join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs')

const WIN32 = process.platform === 'win32'

// The hook roots its allowlist at CLAUDE_PROJECT_DIR when set (BUG-061); an inherited
// one is cleared so no row depends on the developer's checkout.
const guard4Env = () => {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  return env;
};

// These 19 cases are Guard 4's logic of record; rows 18 and 19 are FEAT-021's flip. The runtime and the input contract both
// changed under them, so the mechanics move (JSON on stdin, decision in stdout, exit 0
// always) while the verdicts do not, except at row14 and row16, which the contract itself
// flips and which are named in the plan rather than quietly adjusted.
function runRead(filePath, { toolName = 'Read', input = null, env = {} } = {}) {
  const payload = input ?? JSON.stringify({ tool_name: toolName, tool_input: { file_path: filePath } })
  const result = spawnSync(process.execPath, [HOOK], {
    stdio: 'pipe',
    cwd: REPO_ROOT,
    timeout: 15000,
    input: payload,
    env: { ...guard4Env(), ...env },
  })
  if (result.error) throw new Error(`hook spawn failed: ${result.error.message}`)
  const strip = s => s.replace(/\r\n|\r/g, '\n').replace(/\x1b\[[0-9;]*m/g, '')
  const stdout = strip((result.stdout ?? Buffer.alloc(0)).toString())
  return {
    status: result.status ?? -1,
    stdout,
    stderr: strip((result.stderr ?? Buffer.alloc(0)).toString()),
    decision: stdout.trim() === '' ? null : JSON.parse(stdout).hookSpecificOutput,
  }
}

const expectBlocked = (r, matcher = /Guard 4/) => {
  expect(r.status).toBe(0)
  expect(r.decision.permissionDecision).toBe('deny')
  expect(r.decision.permissionDecisionReason).toMatch(matcher)
}
const expectAllowed = (r) => {
  expect(r.status).toBe(0)
  expect(r.decision).toBeNull()
}

describe('Guard 4 — Read blocker for node_modules/', () => {
  it('row1: blocks node_modules/pkg/package.json', () => {
    expectBlocked(runRead('node_modules/pkg/package.json'))
  })
  it('row2: blocks node_modules/.cache/ast/abc.json', () => {
    expectBlocked(runRead('node_modules/.cache/ast/abc.json'))
  })
  it('row3: blocks node_modules/vitest/dist/index.js', () => {
    expectBlocked(runRead('node_modules/vitest/dist/index.js'))
  })
  it('row4: blocks absolute path /abs/path/node_modules/file.json', () => {
    expectBlocked(runRead('/abs/path/node_modules/file.json'))
  })
  it('row5: blocks Windows backslash path node_modules\\cache\\file.json', () => {
    expectBlocked(runRead('node_modules\\cache\\file.json'))
  })
  it('row6: blocks case variant Node_Modules/pkg/index.js', () => {
    expectBlocked(runRead('Node_Modules/pkg/index.js'))
  })
  it('row7: blocks NODE_MODULES/pkg/index.js (uppercase)', () => {
    expectBlocked(runRead('NODE_MODULES/pkg/index.js'))
  })
  it('row8: allows node_modules/../src/main.js (normalize resolves to src/main.js)', () => {
    expectAllowed(runRead('node_modules/../src/main.js'))
  })
  it('row9: blocks node_modules/ (trailing slash: component still matched)', () => {
    expectBlocked(runRead('node_modules/'))
  })
  it('row10: blocks "  node_modules/pkg/index.js" (leading spaces trimmed)', () => {
    expectBlocked(runRead('  node_modules/pkg/index.js'))
  })
  it('row11: allows node_modules-backup/file.json (not an exact component match)', () => {
    expectAllowed(runRead('node_modules-backup/file.json'))
  })
  it('row12: allows src/utils/node_modules-helper.js (no blocked component)', () => {
    expectAllowed(runRead('src/utils/node_modules-helper.js'))
  })
  it('row13: allows src/index.js (normal file)', () => {
    expectAllowed(runRead('src/index.js'))
  })
  // FLIPPED. Was "fail-open on malformed JSON". Unparseable stdin is not "nothing to
  // verify", it is "the verifier could not run", which is the condition that fails closed.
  it('row14: denies malformed JSON input {invalid json} and names the override', () => {
    const r = runRead('', { input: '{invalid json}' })
    expectBlocked(r, /CC_HOOK_ALLOW/)
  })
  // UNCHANGED verdict. A payload that names no file_path carries no path that could reach
  // node_modules/, so there is nothing to deny (Case A).
  it('row15: allows a valid Read payload with no file_path', () => {
    expectAllowed(runRead('', { input: JSON.stringify({ tool_name: 'Read', tool_input: {} }) }))
  })
  // FLIPPED. Was "fail-open when no Python interpreter was on PATH". The path check is now pure JavaScript
  // over an already-parsed string, so an empty PATH cannot disarm it.
  // Skipped on win32: the case replaces PATH wholesale, a POSIX fixture (it set PATH=/bin when the skip was added in BUG-017).
  it.skipIf(WIN32)('row16: denies with PATH restricted to an empty dir', () => {
    const fakeBin = mkdtempSync(join(tmpdir(), 'guard4-nopath-'))
    try {
      expectBlocked(runRead('node_modules/pkg/index.js', { env: { PATH: fakeBin } }))
    } finally {
      rmdirSync(fakeBin)
    }
  })
  it('row17: does NOT fire Guard 4 when tool_name is Bash (Guard 3 slot handles it)', () => {
    expectAllowed(runRead('node_modules/pkg/index.js', { toolName: 'Bash' }))
  })
  // FLIPPED at FEAT-021. The graph rung is gone, so graphify-out/ is an ordinary
  // directory; Guard 1 still covers an unbounded read of a large file inside it.
  it('row18: allows graphify-out/graph.json', () => {
    expectAllowed(runRead('graphify-out/graph.json'))
  })
  it('row19: the deny message names no graph tool', () => {
    const r = runRead('node_modules/pkg/index.js')
    expectBlocked(r)
    expect(r.decision.permissionDecisionReason).not.toMatch(/graphify/i)
  })
})

// BUG-126: a Windows 8.3 alias (NODE_M~1) opens node_modules under another name. The junction stands in for it
// on every leg; AC4 meets a real alias only where the volume makes one.
const made = []
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }) })
const tempDir = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'guard4-short-'))); made.push(d); return d }
function aliasFixture() {
  const dir = tempDir()
  mkdirSync(join(dir, 'real', 'node_modules'), { recursive: true })
  writeFileSync(join(dir, 'real', 'node_modules', 'a.js'), 'x\n')
  mkdirSync(join(dir, 'link'))
  symlinkSync(join(dir, 'real', 'node_modules'), join(dir, 'link', 'NODE_M~1'), 'junction')
  return dir
}
const aliasRead = (dir) => join(dir, 'link', 'NODE_M~1', 'a.js')

describe('Guard 4: Windows short names (BUG-126)', () => {
  it('AC1: Read through a junction named NODE_M~1 is denied', () => {
    expectBlocked(runRead(aliasRead(aliasFixture())), /Guard 4: direct reads of node_modules/)
  })
  it('AC3: Read of a real docs~1 folder is allowed', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'docs~1'))
    writeFileSync(join(dir, 'docs~1', 'a.js'), 'x\n')
    expectAllowed(runRead(join(dir, 'docs~1', 'a.js')))
  })
  it('AC4: a real 8.3 alias of node_modules is denied where the volume made one', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'node_modules'))
    writeFileSync(join(dir, 'node_modules', 'a.js'), 'x\n')
    const alias = join(dir, 'NODE_M~1')
    const r = runRead(join(alias, 'a.js'))
    if (existsSync(alias)) expectBlocked(r)
    else expectAllowed(r)
  })
  it('AC5: a ~1 path that does not exist is allowed', () => {
    expectAllowed(runRead(join(tempDir(), 'NODE_M~1', 'missing.js')))
  })
  it.each([
    ['\\\\server\\share\\NODE_M~1\\a.js'],
    ['\\\\?\\UNC\\server\\share\\NODE_M~1\\a.js'],
  ])('AC5: network path %s is allowed', (p) => {
    expectAllowed(runRead(p))
  })
  it('AC5: //<tmp>/link/NODE_M~1/a.js is allowed unresolved', () => {
    expectAllowed(runRead(`//${aliasRead(aliasFixture()).replace(/\\/g, '/').replace(/^\/+/, '')}`))
  })
  it.each([
    ['\\\\?\\', (p) => p],
    ['//?/', (p) => p.replace(/\\/g, '/')],
  ])('AC5b: the long-path prefix %s before the junction', (prefix, shape) => {
    const r = runRead(prefix + shape(aliasRead(aliasFixture())))
    if (WIN32) expectBlocked(r, /Guard 4: direct reads of node_modules/)
    else expectAllowed(r)
  })
})
