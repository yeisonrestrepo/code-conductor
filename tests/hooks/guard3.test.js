import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { dirname, join, resolve } from 'path'
import fs from 'fs'
import { CORPUS, DIALECT, PREFIXED } from '../fixtures/guard3-corpus.js'
import { BASH } from '../helpers/bash.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const REPO_ROOT = resolve(__dirname, '../..')
// The frozen corpus subject, not a shipped artifact: the deployed hook is
// pre-tool-use.mjs, whose Guard 3 slot is empty until [BUG-037]. These 108 cases are
// the behavioral authority that port is verified against, so not one of them moves.
const HOOK = join(REPO_ROOT, 'tests/fixtures/guard3-reference.sh')
const TESTS_TMP = join(REPO_ROOT, 'tests', '.tmp')

beforeAll(() => { fs.mkdirSync(TESTS_TMP, { recursive: true }) })

function jsonCmd(cmd) {
  // JSON.stringify handles all escaping (backslashes, quotes, control chars, Unicode) correctly.
  return JSON.stringify({ command: cmd })
}

// One runner for every row. The allowlist, when a row carries one, is written into
// a throwaway cwd, which also guarantees the suite never reads the developer's own
// .claude/memory/. Rows without an allowlist get the same isolation for free.
function runRow(row) {
  const dir = fs.mkdtempSync(join(TESTS_TMP, 'cc-guard3-'))
  try {
    if (row.allowlist && row.allowlist.length) {
      fs.mkdirSync(join(dir, '.claude', 'memory'), { recursive: true })
      fs.writeFileSync(join(dir, '.claude', 'memory', 'bash-scan-allowlist.txt'), row.allowlist.join('\n') + '\n', 'utf8')
    }
    const toolName = row.toolName ?? 'Bash'
    const input = toolName === 'Read' ? '{"file_path":"/tmp/x"}' : jsonCmd(row.command)
    const result = spawnSync(BASH, [HOOK], {
      stdio: 'pipe',
      cwd: dir,
      timeout: 10000,
      // LC_ALL=C is load-bearing, not hygiene. [[:space:]] is locale-dependent: BSD
      // libc treats U+00A0 and U+2028 as space in a UTF-8 locale, glibc does not, and
      // the C locale is exactly [ \t\n\r\f\v] everywhere. The port matches that
      // explicit class, so without this pin the authority would deny three dialect
      // rows the port allows and the single-divergence contract would break on macOS.
      env: { ...process.env, LC_ALL: 'C', LANG: 'C', CLAUDE_TOOL_NAME: toolName, CLAUDE_TOOL_INPUT: input },
    })
    if (result.error) throw new Error(`bash spawn failed (${result.error.code}): ${result.error.message}`)
    return result.status ?? -1
  } finally {
    removeTempDir(dir)
  }
}

// On Windows the just-exited bash (or an antivirus scan of the allowlist file) can
// hold a handle on the dir for a moment after spawnSync returns, so a bare rmSync
// races it and throws EPERM/EBUSY. The retry is hand-rolled because Node 24's rmSync
// did not honour maxRetries for a held dir (measured: it threw at once). Teardown
// stays best-effort: the hook's verdict is what a row asserts, and a dir that still
// will not go is reaped by the afterAll sweep below (#95). A dir left behind is
// still reported, so leftovers in tests/.tmp do not pile up unnoticed.
const RETRYABLE_RM_CODES = ['EBUSY', 'EPERM', 'ENOTEMPTY']
function removeTempDir(dir) {
  let lastError
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      return
    } catch (e) {
      lastError = e
      if (!RETRYABLE_RM_CODES.includes(e.code)) break
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt)
    }
  }
  console.warn(`[guard3] temp dir not removed (${lastError.code}), left in tests/.tmp: ${dir}`)
}

// Safety sweep: remove any cc-guard3-* temp dirs leaked if a test crashed before finally.
// Scans the repo-local tests/.tmp/ directory rather than the global OS temp dir,
// keeping the cleanup scope narrow and avoiding broad system scans.
afterAll(() => {
  try {
    fs.readdirSync(TESTS_TMP)
      .filter(n => n.startsWith('cc-guard3-'))
      .forEach(n => removeTempDir(join(TESTS_TMP, n)))
  } catch { /* best-effort */ }
})

describe.skipIf(!BASH)('guard3 - pre-tool-use.sh', () => {

  // 108 translation rows plus the 3 KNOWN-FP specimens added under [BUG-041].
  // The specimens assert the CURRENT verdict, which both subjects agree on, so
  // they belong in the shared corpus rather than in a divergence list. Later items
  // grew the table to 155; [BUG-045] added the 12 quoted-path rows, for 167;
  // issue #454 added the 2 maxdepth-0 rows, for 169; [BUG-115] added the 36 reader-scope rows, for 205; the review of its PR added the case-pattern row, for 206.
  // [BUG-130] moved the 4 KNOWN-GAP rows to PREFIXED, for 202.
  it('the corpus table carries exactly 202 rows', () => {
    expect(CORPUS).toHaveLength(202)
  })

  it.each(CORPUS.map(r => [r.label, r]))('%s', (_label, row) => {
    const status = runRow(row)
    if (row.verdict === 'deny') expect(status).not.toBe(0)
    else expect(status).toBe(0)
  })

  it.each(DIALECT.map(r => [r.label, r]))('%s', (_label, row) => {
    const status = runRow(row)
    if (row.verdict === 'deny') expect(status).not.toBe(0)
    else expect(status).toBe(0)
  })

  // [BUG-130] The hook denies these and the frozen reference does not. If the reference ever learns the
  // prefixes, this goes red and the rows go back to CORPUS.
  it.each(PREFIXED.filter(r => r.reference).map(r => [r.command, r]))('known difference with the hook: %s', (_command, row) => {
    expect(runRow(row)).toBe(0)
  })

  // This is where the no-progress risk actually lives. The corrected walk advances by
  // ${#pre}+${#BASH_REMATCH[0]}; if the needle were ever missed, %% returns rest
  // unchanged, after becomes empty and the existing break ends the loop. A form that
  // could fail to advance would hang the hook, and the harness would report a spawn
  // timeout rather than a verdict, so the assertion is that a verdict comes back at
  // all. Forty pager matches, each followed by a quoted span. [BUG-041].
  it('terminates on a command built to maximize walk iterations', () => {
    const command = Array.from({ length: 40 }, (_, i) => `head -1 "file ${i}.txt"`).join('; ')
    expect(runRow({ command })).toBe(0)
  })
})
