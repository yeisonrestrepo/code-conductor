# Plan — BUG-112: cross-reference coherence

Spec: `docs/superpowers/specs/2026-12-06-bug112-cross-reference-coherence-design.md`.

- [x] 1. Root `CLAUDE.md`: setup line → npx install; `/stack` → `/cc-stack`; proxy delegation row;
  frontend-skills fetcher note; Explore budget ≤200; global-commands note.
- [x] 2. Root `CLAUDE.md`: extend the global-commands note — the full fourteen commands ship from
  `project-template/.claude/commands/` (`/cc-flow` included); the installed root copies are untracked, and the
  agent docstrings' dispatchers (`/cc-review`, `/cc-test`, `/cc-docs --release`) resolve against them.
- [x] 3. `project-template/CLAUDE.md`: Explore budget ≤200; Guard 3 pattern list → Guards-Reference wiki page.
- [x] 4. `README.md`: memory tree and prose show both `personal.md` copies with `global/CLAUDE.md`'s semantics
  (project copy written by `/cc-checkpoint`, read by `/cc-resume`, wins on clash).
- [x] 5. `README.md`: OpenCode row — template ships no `.claude/skills`; skills install to `~/.claude/skills/`.
- [x] 6. `README.md`: Codex "Band agents" row — skill-internal band dispatches do not resolve on Codex; no
  `AGENTS.md` ships, so the rules block is not loaded there (out of scope per FEAT-048 design).
- [x] 7. `README.md`: file map `lib/installer/` line lists the real modules (no `merges`).
- [x] 8. Test first: `renderCommand` period pin in `tests/installer/harness-commands.test.js` (red).
- [x] 9. `lib/installer/harness-commands.mjs`: append the missing period in `skillDescription`; regenerate with
  `node lib/installer/harness-commands.mjs --write` (green).
- [x] 10. `.gitignore`: leaf lines for the new spec and plan files, sorted.
- [ ] 11. Full test suite; PR.
