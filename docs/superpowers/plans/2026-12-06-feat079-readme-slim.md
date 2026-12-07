# Plan — FEAT-079: README slim

Spec: `docs/superpowers/specs/2026-12-06-feat079-readme-slim-design.md`.

- [x] 1. Wiki: merge orchestrate walkthrough + review loop into `Orchestrator-Guide.md`.
- [x] 2. Wiki: merge command tables, proxy agent paragraph, `/cc-debug` walkthrough and Language support into
  `Commands-Reference.md`.
- [x] 3. Wiki: merge Guardrails (guard table, Guard 3/5/6/7 details, allowlist, flow status, other hooks) and
  "Guard 3, and what it learned" into `Guards-Reference.md`; keep the existing pattern table.
- [x] 4. Wiki: merge Memory architecture + Local state cache into `Memory-Architecture.md`.
- [x] 5. Wiki: merge the five always-active skill details into `Skills.md` (marker intact).
- [x] 6. Wiki: new `Harness-Support.md` with the OpenCode / Antigravity / Codex subsections; add to `_Sidebar.md`.
- [x] 7. Wiki: token-savings table into `FAQ.md` Token Usage; repository file map into
  `Architecture-Overview.md` ("Repository layout").
- [x] 8. README: remove the moved sections, add the wiki link hub, keep pinned sections, fix internal anchors to
  wiki links, trim Skills to the frontend design skills paragraph.
- [x] 9. Cross-refs: root `CLAUDE.md` pattern-list pointer → Guards-Reference wiki link.
- [x] 10. Retarget test pins: `role-profiles` AC6 → Orchestrator-Guide; `proxy-profile` file-map regex →
  Architecture-Overview; `commands-parity` README pins → Orchestrator-Guide / Commands-Reference /
  Guards-Reference as the content lands.
- [x] 11. `.gitignore` leaf lines for spec/plan; affected suites green; PR.
