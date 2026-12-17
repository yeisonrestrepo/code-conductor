# FEAT-085: Codex install without a .claude/ folder, implementation plan

**Goal:** `--project --codex` alone writes the Codex layout (`.codex/` for code, `.conductor/memory/` for state) and
nothing under `.claude/` or `~/.claude/`; Claude Code installs stay byte for byte.

**Architecture:** a new pure module `lib/installer/codex-runtime.mjs` (rule table, `toCodexPaths`, symlink-safe
writer, runtime deploy, memory carry-over); a `deployCodexProject` branch in `lib/installer/deploy.mjs`; a `--claude`
flag and a home-skip in `bin/code-conductor.mjs`. Shipped sources are not edited.

**Spec:** `docs/superpowers/specs/2026-12-17-feat085-codex-runtime-dir-design.md`.

## Global constraints

- No shipped file under `project-template/`, `scripts/` or `.claude/` changes, so the template and the repository's
  own copies stay byte-identical where they are today.
- No new dependency. Tests run as affected suites only; CI runs the full suite.
- Staging: new files under `docs/` with `git add -f` until their leaf lines land; tracked files with `git add -u <path>`;
  new files elsewhere with plain `git add <path>`.

## Tasks

### Task 1: rule table and render (TDD)

- [ ] `tests/installer/codex-runtime.test.js`: rules move `.claude/memory|scripts|hooks|lib` and the array forms, leave
      `~/.claude/`, `$HOME/.claude/memory/verbosity.md` and `project-template/.claude/`; gitignore line becomes
      `.conductor/*` + `!.conductor/memory/`; pinned leftover `.claude` list per rendered runtime file; no
      `.claude/memory|scripts|hooks` left in any rendered Codex skill.
- [ ] Implement `CODEX_PATH_RULES` and `toCodexPaths` in `lib/installer/codex-runtime.mjs`.

### Task 2: Codex-only deploy (TDD)

- [ ] Tests in `tests/installer/codex-only-install.test.js` against the real asset root: no `.claude/` in project or
      home; guard, hooks, scripts, lib under `.codex/`; memory seeds under `.conductor/memory/`; allowlist under
      `.codex/`; Guard 3 denies `cat *.log` and allows `echo ok` from root and a subdirectory through the shipped
      bootstrap; the rendered scripts resolve the project root from `.codex/scripts/`; re-run over `.claude/` copies
      memory and lists unused entries; symlinked file or folder is not written through.
- [ ] Byte-for-byte pin: a Claude Code install equals the sources it copies, and the `.claude/` tree of
      `--codex --claude` equals that of a plain install.
- [ ] Implement `deployCodexRuntime`, `carryOverClaudeMemory` and `deployCodexProject`; add the `transform` option to
      `installManagedFile`.

### Task 3: CLI (TDD)

- [ ] `tests/installer/cli.test.js`: `--project --codex` writes nothing in the home folder and prints no superpowers
      line; `--claude` keeps today's behaviour; `--help` lists `--claude`.
- [ ] Implement the flag and the home-skip in `bin/code-conductor.mjs`.

### Task 4: records

- [ ] Leaf lines for the spec and the plan in the `.gitignore` tracked-surface block, sorted after the BUG-116 lines.
- [ ] Run the affected suites: `tests/installer/codex-runtime.test.js`, `tests/installer/codex-only-install.test.js`,
      `tests/installer/deploy.test.js`, `tests/installer/cli.test.js`, `tests/unit/gitignore-block-parity.test.js`,
      `tests/hooks/codex-guard.test.js`, `tests/hooks/codex-context.test.js`.
