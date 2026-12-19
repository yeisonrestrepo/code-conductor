import { defineConfig } from 'vitest/config'
import { RETRY } from './tests/helpers/retry-on-hang.js'

// The orchestrate suites run their fixture steps in process and point HOME at the fixture's home,
// which only a process's main thread can do, so they need the forks pool [#419]. Each project names its
// own include: with extends, a root include would be merged into both and run every file twice.
const ORCHESTRATE = 'tests/scripts/orchestrate*.test.js'
const LIVE = 'tests/live/**'

export default defineConfig({
  cacheDir: '.vitest-cache',
  test: {
    pool: 'threads',
    setupFiles: ['tests/helpers/gh-guard.js', 'tests/helpers/retry-log.js'],
    globalSetup: ['tests/helpers/bash-setup.js'],
    testTimeout: 30000,
    // A test that hung or hit its own limit runs once more, on a fresh fixture; any other failure runs once (BUG-125).
    retry: RETRY,
    projects: [
      { extends: true, test: { name: 'orchestrate', pool: 'forks', include: [ORCHESTRATE] } },
      // tests/live/ drives real agent CLIs and runs only from its own config and workflow [FEAT-091].
      { extends: true, test: { name: 'default', include: ['tests/**/*.test.js'], exclude: [ORCHESTRATE, LIVE] } },
    ],
    coverage: {
      provider: 'v8',
      // include is an allowlist, so only source is measured; the explicit exclude is
      // belt-and-suspenders so no test file can ever be counted toward the threshold.
      include: ['lib/installer/**', 'bin/**'],
      exclude: ['tests/**', '**/*.test.js'],
      thresholds: { lines: 90, functions: 90, branches: 80, statements: 90 },
    },
  },
})
