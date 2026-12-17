# FEAT-090: Guards 1 and 4 for shell reads on Codex, and Guard 3 for PowerShell, implementation plan

**Goal:** on Codex, plain shell reads reach Guards 1 and 4 as a `Read`, and PowerShell mass reads are denied, each
denial naming a shell form; Claude Code, OpenCode and Antigravity unchanged.

**Architecture:** a pure module `project-template/.codex/hooks/shell-scan.mjs` (tokenizer, parser, read detection,
PowerShell patterns, denial text); a `withShellScan` wrapper in `project-template/.codex/hooks/conductor-guard.mjs`;
one install line in `installCodexHook` (`lib/installer/deploy.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-17-feat090-codex-shell-read-guards-design.md`.

## Global constraints

- `pre-tool-use.mjs`, `guard3-reference.sh` and every `.claude/` copy stay unchanged, so the template and the
  repository's own copies stay byte-identical.
- No new dependency. Affected suites only; CI runs the full suite.
- Staging: new files under `docs/` with `git add -f` until their leaf lines land; tracked files with `git add -u <path>`;
  other new files with plain `git add <path>`.

## Tasks

### Task 1: shell scan module (TDD)

- [ ] `tests/fixtures/powershell-corpus.js`: deny rows with exact ids (PS1 to PS5, nested shells) and allow rows
      (bounded reads, listings by name, `Select-String`, Unix forms left to Guard 3).
- [ ] `tests/hooks/codex-shell-scan.test.js`: corpus on POSIX and win32 path rules; read detection table (readers,
      ranges, pipes, redirections, `cd`, nested shells, wrappers); no-read table; 16-read cap; denial text; linear cost
      on adversarial inputs and the group-depth cap.
- [ ] Implement `analyzeShell`, `shellReadDenial`, `powershellDenial`.

### Task 2: adapter wiring (TDD)

- [ ] `tests/hooks/codex-guard.test.js`: scaffolds copy the module; the issue's rows end in denials with shell forms;
      bounded forms pass; cwd resolution; `lean` denies; Guard 3 denial unchanged; Read calls unchanged; missing module
      denies shell calls only; PowerShell corpus through the adapter, allow rows byte-equal to the guard's output.
- [ ] Implement `withShellScan` and `readVerdict` in the adapter; call from `main()`.

### Task 3: installer (TDD)

- [ ] `tests/installer/deploy.test.js`: `--codex` installs `.codex/hooks/shell-scan.mjs`; no `.codex/` without it.
- [ ] Install the module in `installCodexHook` when the template has it.

### Task 4: records

- [ ] `.gitignore` leaf lines for the spec and plan, in sorted position.
- [ ] Run `tests/hooks/codex-shell-scan.test.js`, `tests/hooks/codex-guard.test.js`, `tests/installer/deploy.test.js`,
      `tests/installer/cli.test.js`, `tests/unit/gitignore-block-parity.test.js`.
