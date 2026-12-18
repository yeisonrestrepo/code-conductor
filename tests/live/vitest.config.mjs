import { defineConfig } from 'vitest/config'

// The live suites run real agent CLIs against an installed project [FEAT-091]. They are
// kept out of `npm test` (the root config excludes tests/live/) and run only from their
// own workflow, .github/workflows/codex-live.yml, where the CLI is installed at a pinned version.
export default defineConfig({
  cacheDir: '.vitest-cache',
  test: {
    include: ['tests/live/**/*.live.test.js'],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 300000,
    hookTimeout: 600000,
  },
})
