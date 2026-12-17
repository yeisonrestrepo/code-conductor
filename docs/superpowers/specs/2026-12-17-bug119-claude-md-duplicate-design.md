# BUG-119: Re-install leaves the global instructions twice in `~/.claude/CLAUDE.md`

**Item:** `[BUG-119]` (issue #476). Pillar 5: infrastructure, ecosystem and QA.

## Problem

A machine first installed before the `cc:managed` sentinels existed (before `8fd811c`, 2026-09-22) has a
`~/.claude/CLAUDE.md` that is a whole copy of an old `global/CLAUDE.md`, with no sentinels. Since `[BUG-049]`,
`mergeClaudeMdText` treats every sentinel-less host as user-owned and appends the managed block. Every later
re-install refreshes only the block, so the old copy stays above it forever and the global instructions load twice.

**Reproduced** in a temp HOME through `deployGlobal` (`lib/installer/deploy.mjs:121`): the `2a3a811` template plus a
user section, re-installed twice, ends with two `## Workflow` headings. A sentinel-era copy (`8fd811c`) re-installs
cleanly. **Field evidence:** the installer backups in the reporter's `~/.claude/` hold a sentinel-less prefix that is
byte-identical (LF, trailing whitespace ignored) to `global/CLAUDE.md` at `2a3a811`, followed by the appended block.

## Root cause

Ownership is decided by sentinels alone, and the pre-sentinel copy has none, so the installer cannot tell its own
old text from the user's.

## Solution

Recognize conductor's own old text by exact identity, as `[BUG-096]` does for legacy hook commands:

- `GLOBAL_CLAUDE_MD_LEGACY` in `lib/installer/merge-md.mjs` lists the line count and sha256 of every pre-sentinel
  `global/CLAUDE.md` (six texts, `918f5ae` to `2a3a811`).
- `mergeClaudeMdText(tpl, host, { legacy })`: when the host's first lines (BOM and CR ignored) hash to one of them, those
  lines and the blank lines after them are replaced by the template's lines above its block (the title). The normal
  merge then runs on the result. A host that is only the legacy copy becomes the template.
- Only `deployGlobal` passes the list. The project `CLAUDE.md` path is unchanged.

A legacy copy the user edited anywhere no longer matches and keeps every byte, as `[BUG-049]` requires.

## Acceptance criteria

- [ ] AC1. Re-installing over a pre-sentinel global copy leaves one `## Workflow` and keeps the user's own sections.
- [ ] AC2. The field shape (legacy copy above an appended block) heals to one copy.
- [ ] AC3. CRLF hosts match and stay CRLF; an edited legacy copy is appended to as before.
- [ ] AC4. Regression tests in `tests/installer/merge-md.test.js` and `tests/installer/deploy.test.js`.

## Out of scope

Pre-sentinel project `CLAUDE.md` files, and any legacy copy that is not byte-identical to a shipped template.
