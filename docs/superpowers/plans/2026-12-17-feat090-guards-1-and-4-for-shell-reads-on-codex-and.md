# FEAT-090: Guards 1 and 4 for shell reads on Codex, and Guard 3 for PowerShell, implementation plan

**Goal:** on Codex, a plain shell read of one named file is judged by Guards 4 and 1 as a `Read`, Guard 3 denies
PowerShell mass reads (W1 to W6), every denial names a bounded form that works in that shell, the bounded forms
pass on both shells, and Claude Code, OpenCode and Antigravity are unchanged.

**Architecture:** one top-level payload field, `conductor_shell` (`posix` or `powershell`), set only by the Codex
adapter, switches on everything new. The guard (`.claude/hooks/pre-tool-use.mjs`, kept byte-identical with
`project-template/.claude/hooks/pre-tool-use.mjs`) gains the PowerShell checks PS1 to PS4 in Guard 3, the
shell-aware texts of Guards 1, 3 and 4, and Decision 6's Guard 1 rules (a range over 150 lines is a whole read, a
skill's `SKILL.md` is exempt). The adapter (`project-template/.codex/hooks/conductor-guard.mjs`) picks the shell
from the platform, recognises a plain read of one file and sends the guard a `Bash` payload and then a `Read`
payload. Without the field every guard verdict and text is today's.

**Tech stack:** Node ESM, vitest, `node:` builtins only.

**Spec:** `docs/superpowers/specs/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and-design.md`
(approved by the owner; sha256 `2f6f0077c14748441f08c6e76da7063215688ccd681ec59f304f3d70e18ee94c`). Its Decisions 1
to 10 and its Owner decisions (Q1 option (a), Q2 with PS2 widened, the skill-file exemption) are binding and are not
repeated here. As the spec requires, this plan needs an owner approval, not a delegated one.

## Global constraints

- Records are not touched: `VERSION`, the `package.json`/`package-lock.json` versions, `CHANGELOG.md`, the backlog,
  `.claude/memory/**`, the README "Known limits" lines.
- No new dependency, no network, no workflow change, `tools/skip-baseline.json` unchanged. Protected surfaces
  touched: the guard and the Codex adapter (hooks), and the frozen authority `tests/fixtures/guard3-reference.sh`
  (header only, the seventh sanctioned exception, per Q1). Neither hook is installed on this repository; both are
  exercised through their tests.
- AC9: `project-template/.claude/settings.json`, `project-template/.opencode/`, `project-template/.agents/hooks/` and
  `project-template/.codex/hooks.json` stay byte-identical to `origin/main`; T-005-B checks it. The two guard copies
  stay byte-identical to each other; T-001-H and T-002-F check it.
- `tests/hooks/guard3.test.js`, `tests/hooks/guard3-port.test.js` and `tests/hooks/opencode-guard.test.js`,
  `tests/hooks/antigravity-guard.test.js` are not edited (AC9, AC12). The source pins in `guard3-port.test.js`
  (`const UNMASKED_CHECKS = new Set(['P6', 'P12']);`, `g3AllowlistCovers(pre,`, the mask lines) stay verbatim.
- Never bare `git add -u`; every staging step names its paths. Staging forms, measured with `git ls-files` and
  `git check-ignore`: the plan file is new under the ignored `/docs/superpowers/plans/*` until its leaf lands, so
  `git add -f`; `tests/hooks/guard3-powershell.test.js` and `tests/hooks/guard-shell-read.test.js` are new and not
  ignored, so plain `git add`; every other path in this plan is tracked, so `git add -u`.
- The runner makes the commits; the commit steps below record the grouping it follows.
- Functions stay at 30 lines or fewer, flat with early returns (code-simplifier); comments say why. Character
  classes in the guard use `SP`/`NSP`, never `\s`, so the `DIALECT` rows (U+00A0, U+2028) keep their verdicts.

## Decisions this plan takes

The spec fixes the behavior; these are the technical choices it leaves to the plan.

1. **Guard: reading the field.** `const CONDUCTOR_SHELLS = ['posix', 'powershell'];` and
   `const conductorShell = (payload) => (CONDUCTOR_SHELLS.includes(payload.conductor_shell) ? payload.conductor_shell : null);`
   Any other value, including a non-string, is `null`, which is the spec's "treated as absent". Guards 1, 3 and 4
   call it with the payload `main()` already hands every guard.
2. **Guard: texts.** `G3_ALTERNATIVES` stays as it is, byte for byte. Beside it,
   `G3_SHELL_ALTERNATIVES = { posix: …, powershell: … }` holds the spec's Decision 5 texts verbatim, and
   `g3Alternatives(payload)` returns `G3_SHELL_ALTERNATIVES[conductorShell(payload)] ?? G3_ALTERNATIVES`. `g3Blocked`
   uses it, so the length and malformed denials carry the shell's text too. Paths inside the Guard 1 and Guard 4
   texts are single-quoted for the shell (`shellQuote(shell, p)`: posix `'…'` with `'` written `'\''`, PowerShell
   `'…'` with `'` written `''`), so a path with a space is still one argument when the model copies the form.
   With the field, Guard 1's reason is
   `` `Guard 1: LARGE FILE READ BLOCKED. File: ${path}. Lines: ${lines} (>${LINE_LIMIT}, no limit of ${LINE_LIMIT} lines or fewer). Read at most ${LINE_LIMIT} lines at a time: ${G1_BOUNDED[shell](q)}` ``
   with
   - posix: `` `sed -n '1,150p' ${q} or head -n 150 ${q}. grep -n <pattern> ${q} for targeted content.` ``
   - powershell: `` `Get-Content ${q} -TotalCount 150, or Get-Content ${q} | Select-Object -Skip <start> -First 150. Select-String -Pattern <pattern> -Path ${q} for targeted content.` ``

   (the third and then the first alternative of the shell, path filled in, as Decision 5 says; "no limit specified"
   becomes "no limit of 150 lines or fewer" because with the field a `limit` of 400 is also denied). With the
   field, Guard 4's `node_modules` reason is
   `` `Guard 4: direct reads of node_modules/ are forbidden. Check existence with ls ${q}, without reading the file.` ``
   (posix) or the same with `Test-Path ${q}` (powershell). `FLOW_EVENTS_DENIAL` does not change. Without the field
   both reasons are today's strings.
3. **Guard 1 with the field.** `guard1LargeRead` reads `shell = conductorShell(payload)`. The read is bounded, and
   passes, when `input.limit !== undefined` and there is no field (today), or when there is a field and `limit` is a
   number at or under `LINE_LIMIT`. With the field, a path whose last component is exactly `SKILL.md` and which has
   a component exactly `skills` before it, splitting on `/` and `\` (`isSkillFile(path)`), passes before the file
   is read. The reason text moves to `g1Reason(path, lines, shell)` so the guard stays under 30 lines.
4. **Guard 3's PowerShell checks.** New functions after `g3Obfuscation`, in a table `G3_PS_CHECKS` (`PS1` to `PS4`),
   all case-insensitive, each reading the masked string for structure and the stripped string (`pre`, same length,
   pinned by the port suite) for argument text:
   - `PS_POS = '(^|[;|({]|&&|\\$\\(|&' + SP + ')' + SP + '*'`, `PS_READERS = '(get-content|gc|cat|type)'`,
     `PS_LISTERS = '(get-childitem|gci|ls|dir)'`, `PS_END = '(?=' + SP + '|$|[;|)}(])'`. `PS_END` accepts `(` so
     `Get-Content(Get-ChildItem -Recurse)` is a reader followed by its argument (owner decision on this plan).
   - **Name boundary (owner decision on this plan).** Every reader and lister name that PS1, PS2 and PS3 look for
     is written `PS_POS + PS_READERS + PS_END` or `PS_POS + PS_LISTERS + PS_END`, and a reader inside a PS2 block
     is `PS_POS + PS_READERS + PS_END` too, so a longer word that starts with a name (`gcc`, `gcloud`, `typeperf`,
     `lsof`, `dirname`, `concatenate`) is never a reader or a lister. One helper, `psNameAt(masked, names)`,
     returns the end offsets of every such match, and PS1, PS2 and PS3 all call it.
   - `psArgs(pre, masked, from)`: the reader's arguments run from `from` to the first `|`, `;`, `)`, `}` or `&&`
     of the masked string (`||` starts with `|`; quoted text is `x` there, so only unquoted stops count; newlines
     are already `;`). That span is split on the masked string's `SP` runs and each token is taken from `pre` at the
     same offsets, so a quoted wildcard stays visible.
   - `g3PsReaderWildcard` (PS1): any reader at `PS_POS + PS_READERS + PS_END` whose argument tokens hold `*` or
     `?`, unless the token before it is `-LiteralPath`.
   - `g3PsListingPiped` (PS2): any lister at `PS_POS + PS_LISTERS + PS_END`. `psPipeline(masked, from)` gives its
     pipeline: it walks the masked string from the lister, counting `{`/`}` and `(`/`)` depth from 0, and stops at
     a `;`, `&&` or `||` at depth 0, or at a `)` or `}` that takes the depth below 0 (the group the lister sits in
     closes), or at the end. So a `;`, `&&` or `||` inside `{ }` or `( )` does not end the pipeline (owner decision
     on this plan), and `(gci src).Count; gc a.txt -Head 5` gives the pipeline `gci src`. PS2 fires when, in that
     pipeline, a `|` is followed by `SP*` and either
     - a reader: `PS_READERS + PS_END`; or
     - a ForEach-Object block: `'(foreach-object|foreach|%)(' + SP + '+-process)?' + SP + '*\\{'` (the `foreach`
       alias and an explicit `-Process` before the block, owner decision on this plan), whose body, up to its
       matching `}` by the same depth count, holds a reader at `PS_POS + PS_READERS + PS_END` anywhere, not only
       as its first command (`{` and `;` are in `PS_POS`, so `{ Write-Host $_.Name; Get-Content $_ }` holds one).
     The two helpers keep `g3PsListingPiped` under 30 lines and flat.
   - `g3PsComputedListing` (PS3): any reader at `PS_POS + PS_READERS + PS_END` whose masked argument text matches
     `'\\$?\\(' + SP + '*(get-childitem|gci|ls|dir|resolve-path)' + PS_END`.
   - `g3PsNested` (PS4): on the masked string, `PS_POS + '(powershell|pwsh)(\\.exe)?(' + SP + '+-' + NSP + '*(' + SP + '+[^- \\t\\n\\r\\f\\v]' + NSP + '*)?)*?' + SP + '+-c(o(m(m(a(n(d)?)?)?)?)?)?(' + SP + '+|$)'`:
     an option before `-Command` may carry one value, a token that does not start with `-` (owner decision on this
     plan), so `powershell -ExecutionPolicy Bypass -Command "…"` and
     `powershell -NoProfile -ExecutionPolicy Bypass -Command "…"` reach the inner command. The rest of `pre` after
     the match, trimmed, with one surrounding `'…'` or `"…"` pair removed, is masked with
     `g3Scan('mask', inner).result` and run through PS1 to PS3; any hit fires `PS4`.
   `guard3BashScan` keeps its loop and its pinned lines, then appends
   `if (conductorShell(payload) === 'powershell') ids.push(...g3PsIds(pre, masked));` before the allowlist line, so
   the operator allowlist lifts a PowerShell id as it lifts a Unix one and one denial lists both. The remedies, detail
   and `g3Blocked` call move into `g3PatternDenial(payload, ids)` so `guard3BashScan` stays under 30 lines.
   `GUARD_NUMBER` does not change, so a PowerShell denial is recorded as Guard 3 (AC13).
5. **Adapter: shell and payloads.** Exported, each under 30 lines:
   - `shellOf(platform)`: `'powershell'` for `win32`, else `'posix'`.
   - `shellTokens(command, shell)`: `null` when the trimmed command is empty or holds any of
     `` ; & | < > \n \r ` $ ( ) { } * ? [ `` (posix adds `\`), else the tokens read with the sticky regex
     ``/\s*(?:'([^']*)'|"([^"]*)"|([^\s'"]+))(?=\s|$)/y`` until the end; a position it cannot read (a quote inside a
     word) is `null`; a token starting with `~` is `null`. Forbidden characters are checked over the whole string,
     quoted text included, so every doubtful case is a miss (the entry prefers misses).
   - `posixRead(tokens)` and `psRead(tokens)` per Decision 1's table, returning `{ token, offset?, limit? }` or
     `null`; N is `/^[1-9][0-9]*$/`; `sed` needs exactly `sed -n SCRIPT FILE` with SCRIPT `/^([1-9][0-9]*)(?:,([1-9][0-9]*))?p$/`
     and A ≤ B; PowerShell walks parameters once (`-path`/`-literalpath` take the file, `-raw` is a flag,
     `-encoding` takes a name, `-totalcount|-head|-first|-tail|-last` take N), any other `-x` is `null`, and exactly
     one file is required. PowerShell names compare lower-cased.
   - `shellRead(command, shell)`: `shellTokens`, then `posixRead` or `psRead`.
   - `readPath(token, shell, cwd)`: `resolve(cwd, shell === 'powershell' ? token.replace(/\\/g, '/') : token)`.
   - `outputFor(text, platform)`: today's flow with `shell = shellOf(platform)` passed to `mapCall`; `main()` calls
     `outputFor(readFileSync(0, 'utf8'), process.platform)`.
   `mapCall(call, caller, shell)` maps `Bash` to `shellCall(call, shell)`: the `Bash` payload with `call.tool_input`
   as today, then, when `tool_input.command` is a string, `call.cwd` is a non-empty absolute string and `shellRead`
   recognises it, `{ tool_name: 'Read', tool_input: { file_path: readPath(…), offset?, limit? } }`. A relative `cwd`
   would resolve against the adapter's own directory, a guess, so it is a miss as a missing `cwd` is.
   `fullPayload` sets `conductor_shell: shell` on every payload the adapter forwards, overwriting what the call
   carried, so no Codex payload can carry a value the adapter did not pick (Decision 3).
6. **Adapter: answers.** `mapCall` marks patch results `patch: true`. `blockedAnswer(verdict, payload, prefixed)`
   keeps today's rules, with `prefixed = mapped.patch && payloads.length > 1`: a deny that is not prefixed is the
   guard's stdout byte for byte, an `ask` adds `CODEX_ASK_LINE`, only a multi-file patch gets the patch prefix. When
   every payload passes, the output is the first payload's stdout unless the call is a multi-file patch (`''`, as
   today), so a shell read prints the `Bash` run's stdout byte for byte.
7. **Forcing the shell in tests.** No environment switch is added to the shipped adapter. A test helper
   `forced(dir, call, platform, env)` spawns `process.execPath --input-type=module -e <script>` in `dir`, where the
   script imports `outputFor` from the scaffold's copy of the adapter (`pathToFileURL`) and prints
   `outputFor(stdin, platform)`; the scaffold's guard is the one judged, as through the bootstrap. Unit tests import
   the template adapter as a namespace (`import * as adapter from '…/conductor-guard.mjs'`), so a missing export
   fails its own rows and not the file.
8. **Corpus through the adapter (AC8).** `Codex hook: Guard 3 corpus from …` compares the adapter's stdout with the
   guard's own stdout for the same payload plus `conductor_shell: HOST_SHELL` (`powershell` on Windows, `posix`
   elsewhere), the field the adapter now adds. Rows whose command is a recognised read of a file Guard 1 or 4 denies
   are listed in `ADAPTER_READ_ROWS`. Running a prototype of Decision 1's recogniser over the 175 rows in this
   session found four recognised reads (`less 'file.ts'`, `cat for`, `cat file.ts`, `cat "file.ts"`), none of a
   file that exists in the scaffold or under `node_modules`, so the list is `[]` and every row keeps the equality.
9. **Fixture rows.** `tests/fixtures/codex-payloads.js` gains `writeLines(dir, rel, count)` (creates parent
   directories, writes `count` lines `line N\n`) and `SHELL_ROWS`: `{ id, title, shell, command, setup(dir), expect, ids? }`
   for S1 (`cat big.txt`, `LARGE FILE READ BLOCKED`), S2 (`sed -n '1,400p' big.txt`, same), S3
   (`cat node_modules/x/index.js`, `Guard 4: direct reads of node_modules/`), W1 to W6 (the spec's commands,
   `BASH SCAN BLOCKED`, ids `PS1`, `PS1`, `PS1`, `PS2`, `PS3`, `PS4`); `setup` writes the 400-line `big.txt` and a
   3-line `node_modules/x/index.js`. The header line says `[FEAT-091]`'s live suite runs them too.
10. **Corpus file.** `tests/fixtures/guard3-corpus.js` gains, after `DIALECT` and before `EXCEPTIONS`,
    `POWERSHELL` (rows `{ label, command, verdict, ids? }`, list in T-001-A) and `POWERSHELL_FLIPS` (the allow rows of
    `CORPUS`/`DIALECT` that turn deny under `powershell`, `{ label, id }`, predicted in Test predictions).
    `EXCEPTIONS` keeps its single row. `POWERSHELL` holds no `python3` text (`repo-invariants.test.js:93`).

## Owner decisions on this plan

Decided by the owner on 2026-12-17, approving the plan at `bc3b96d2` with changes to Decision 4 and its corpus.
They are folded into Decision 4, T-001-A and Test predictions above and below; the rest of the plan stands as written.

1. **Name boundary.** Every reader and lister name in PS1, PS2 and PS3 is followed by `PS_END`, and `PS_END` also
   accepts `(`. New allow rows: `gcc *.c -o app`, `gcloud storage ls gs://b/*.log`, `typeperf "*" -sc 1`,
   `lsof -i | cat`, `dirname src/a.ts | cat`. New deny row: `Get-Content(Get-ChildItem -Recurse)` [PS3].
2. **PS2 block.** A reader in command position anywhere inside the ForEach-Object block counts, not only as its
   first command. A `;`, `&&` or `||` inside `{ }` or `( )` does not end the pipeline. New deny rows:
   `Get-ChildItem *.ts | % { Write-Host $_.Name; Get-Content $_ }` and
   `Get-ChildItem src -File | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName }`, both [PS2]. New allow
   rows: `gci src | % { $_.Name }; gc a.txt -Head 5` and `(gci src).Count; gc a.txt -Head 5`.
3. **PS2 names.** The `foreach` alias and an explicit `-Process` before the block are accepted. New deny rows:
   `Get-ChildItem *.ts | foreach { gc $_ }` and `Get-ChildItem *.ts | ForEach-Object -Process { gc $_ }`, both [PS2].
4. **PS4 options.** An option before `-Command` may carry a value. New deny rows:
   `powershell -ExecutionPolicy Bypass -Command "Get-Content *.log"` and
   `powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse | Get-Content"`, both [PS4].
5. **Predictions.** The corpus row counts and every total that depends on them are recomputed before any run
   (Test predictions). `POWERSHELL_FLIPS` stays at the four predicted rows: the boundary only narrows PS1 to PS3,
   and no allow row of `CORPUS` or `DIALECT` holds a reader before `(`, a `foreach` block or a PowerShell option
   with a value. The seven new allow rows were run through today's guard with `conductor_shell: "powershell"` in
   this session and are all allowed, so they pass both before and after the checks.
6. **The other audit finding** (AC5 proved at payload level for one unrecognised form only) changes neither these
   rules nor the spec's owner decisions, so this plan resolves it: `Codex adapter: order, identity and lean` gains
   two recording-stub rows, a wrapper and a parameter abbreviation, each giving one payload (T-003-C).

## Test predictions

- Today (HEAD `112cc67`, `origin/main` @ `68aa48a4` plus the spec commits, measured in this session on Linux,
  Node 22): `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/guard3-port.test.js tests/hooks/guard3.test.js
  tests/hooks/guard4.test.js tests/hooks/guard-profile.test.js tests/hooks/pre-tool-use-contract.test.js
  tests/installer/flow-status.test.js tests/hooks/codex-patch-parity.test.js tests/wiki tests/tools/repo-invariants.test.js`
  → 11 files, 986 tests, 983 passed, 3 skipped. Per file: `codex-guard` 437 (434 pass, 3 skipped: the `cmd.exe`,
  `powershell` and `pwsh` matrix rows, already in `tools/skip-baseline.json`), `guard3-port` 192, `guard3` 178,
  `guard4` 19, `guard-profile` 38, `pre-tool-use-contract` 24, `flow-status` 33, `codex-patch-parity` 14,
  `docs-site` 9, `wiki-gen` 22, `repo-invariants` 20.
- **Predicted red table for the `guard3-reference.sh` header amendment (Q1, CONTRIBUTING's sanctioned-exception
  rule), written before any run.** The amendment changes `#` comment lines only; no executable line moves. Suites
  named: `tests/hooks/guard3.test.js` (178 rows, the authority) and `tests/hooks/guard3-port.test.js` (192 rows,
  including the source pins that read this file). Predicted red rows: **none**. T-001-C runs both and halts on any
  red row.
- **Predicted `POWERSHELL_FLIPS`** (allow rows of the 175 `Bash` rows of `CORPUS` + `DIALECT` that PS1 to PS4 turn
  deny, from a reading of every allow row against Decision 4): `cat '*.md' (quoted passes)`,
  `cat "*.ts" (quoted passes)`, `cat \*.ts (escaped passes)` and `single-backslash-star safe`, each `PS1`
  (PowerShell expands a quoted wildcard, and `\` is no escape there). The three allowlist rows that also match PS1
  (`docs/ permits glob in docs/`, `double-quoted path covered by dir entry`, `single-quoted path covered by dir
  entry`) and `quoted entry used as data lifts the denial, as unquoted does` stay allowed, because the allowlist
  lifts PowerShell ids too (Decision 4). The two `U+00A0`/`U+2028` `DIALECT` rows stay allowed (`SP` class).
- T-001-C (red, `npx vitest run tests/hooks/guard3-powershell.test.js tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js`):
  `guard3` 178 PASS, `guard3-port` 192 PASS (the red table above). `guard3-powershell.test.js`, 411 tests:
  - `Guard 3 PowerShell corpus (FEAT-090, AC7)`, 52 rows: the 29 deny rows FAIL (no PowerShell check; `Unix form
    still denied: cat *.log` is denied today but its reason lacks `PS1` and the PowerShell alternatives); the 23 allow
    rows PASS (the seven allow rows the owner added were measured allowed today, Owner decisions on this plan, item 5).
  - `Guard 3 with conductor_shell over the Unix corpus (FEAT-090, AC8)`: `posix: <label>` 175 PASS;
    `powershell: <label>` 171 PASS and the 4 `POWERSHELL_FLIPS` rows FAIL; `the flip table names allow rows of the
    Unix corpus` PASS.
  - `Guard 3 denial text by shell (FEAT-090)`: PASS — `without the field the alternatives are byte-identical to
    today's`, `without the field Get-Content *.log passes`, `an unknown conductor_shell is treated as absent`,
    `the reference header records the seventh exception`; FAIL — `posix: a denial names the Unix bounded forms and
    no host tool`, `powershell: one denial lists the Unix and PowerShell ids`, `powershell: a denial names the
    PowerShell bounded forms`, `a PowerShell denial is recorded as Guard 3 in the flow log`.
  Totals: 37 FAIL, 374 PASS. Any other state halts the task.
- T-001-F (green): the three files pass whole.
- T-002-B (red, `npx vitest run tests/hooks/guard-shell-read.test.js`), 20 tests: PASS — `Guard 1's reason is
  today's text`, `a Read with limit 400 of a 400-line file passes`, `Guard 4's reason is today's text`, `a Read of a
  400-line SKILL.md with no limit is denied`, `an unknown conductor_shell is treated as absent`, `posix: limit 150
  on a 400-line file passes`, `posix: limit 400 on a 120-line file passes`, `posix: a lower-case skills/x/skill.md
  is denied`, `posix: a 400-line notes.md beside a SKILL.md is denied`, `posix: a SKILL.md under node_modules is
  denied`, `posix: no limit on a 120-line file passes`, `powershell: limit 100 on a 400-line file passes` (12);
  FAIL — `posix: no limit on a 400-line file is denied naming the shell's bounded forms`, `powershell: …` (2),
  `posix: limit 400 on a 400-line file is denied`, `posix: a 400-line SKILL.md below a skills directory passes`,
  `powershell: …` (2), `lean with the field asks with the shell's text`, `posix: Guard 4 names its existence
  check`, `powershell: …` (2) (8). Any other state halts the task.
- T-002-D (green): `guard-shell-read.test.js`, `guard4`, `guard-profile`, `pre-tool-use-contract` and
  `guard3-powershell.test.js` pass whole.
- T-003-D (red, `npx vitest run tests/hooks/codex-guard.test.js`, the whole file is the filter), 636 tests:
  - the existing describes outside the corpus loop: 84 PASS, 3 skipped, as today.
  - `Codex hook: Guard 3 corpus from the root` and `… from a subdirectory` (175 rows each): the 92 deny rows FAIL in
    each (the adapter does not send the field yet, so its denial carries `Authorized alternatives` and the guard's
    own posix denial does not) (184); the 83 allow rows PASS in each (166).
  - every new FEAT-090 describe FAILS whole: the helper `forced` finds no `outputFor` export and the namespace
    import finds no `shellRead`, `shellOf`, `readPath`: `the measured shell rows` 13, `bounded forms pass` 9,
    `the alternatives pass` 15, `the read recogniser` 53, `shell selection and paths` 6, `order, identity and
    lean` 8, `skill files` 42, `the PowerShell corpus through the adapter` 52, `flow log` 1 (199).
  Totals: 383 FAIL, 250 PASS, 3 skipped. Any other state halts the task.
- T-003-F (green): `codex-guard.test.js` passes whole, 633 passed and 3 skipped; `codex-patch-parity` 14 pass.
- T-004-C: `tests/wiki` and `tests/tools/repo-invariants.test.js` pass whole.
- Full suite (T-005-A): exit 0. CI legs: no new skip on either leg. Every new row forces its shell on any OS and
  builds paths with the host's `join`, so `tools/skip-baseline.json` does not change for `ci-node20` or the Windows
  key. On the Windows leg the bootstrap rows run under `powershell` (the adapter's choice there); the corpus loop
  compares against the guard with the same field, so the 4 flip rows deny on both sides and stay equal.

---

- [X] [T-000] Task 0: commit the plan
  - [X] [T-000-A] Add the leaf `!/docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md` to the `.gitignore` tracked-surface block, after `!/docs/superpowers/plans/2026-12-17-feat084-strict-vs-lean-profile-eval.md`.
  - [X] [T-000-B] `git add -f docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`, then `git add -u .gitignore`.
  - [X] [T-000-C] `git commit -m "docs: plan for Guards 1 and 4 on Codex shell reads and Guard 3 for PowerShell [FEAT-090]"`

### Task 1: Guard 3 learns PowerShell, with its corpus and the authority's header

**Files:**
- Modify: `tests/fixtures/guard3-corpus.js` (after `DIALECT`, line 416)
- Modify: `tests/fixtures/guard3-reference.sh` (header, lines 1-64; no executable line)
- Modify: `.claude/hooks/pre-tool-use.mjs`, `project-template/.claude/hooks/pre-tool-use.mjs`
- Test: `tests/hooks/guard3-powershell.test.js`

- [ ] [T-001] Corpus, header and tests first, then the checks
  - [ ] [T-001-A] Modify `tests/fixtures/guard3-corpus.js` per Decision 10, with a comment saying `POWERSHELL` is the authority for the PowerShell checks (owner ruling Q1, `[FEAT-090]`) and is judged with `conductor_shell: "powershell"`. `POWERSHELL`, 29 deny rows (`ids` in brackets): `W1 Get-Content *.log` [PS1]; `W2 gc *.ts` [PS1]; `W3 type *.log` [PS1]; `W4 Get-ChildItem -Recurse | Get-Content` [PS2]; `W5 Get-Content (Get-ChildItem -Recurse -Filter *.js)` [PS3]; `W6 powershell -Command "Get-Content *.log"` [PS4]; `GET-CONTENT *.log` [PS1]; `Gc *.ts` [PS1]; `& gc *.log` [PS1]; `Get-Content '*.log'` [PS1]; `Get-Content -Path "*.log"` [PS1]; `Get-Content *.log -TotalCount 5` [PS1]; `Get-ChildItem *.log | Get-Content` [PS2]; `gci src | gc` [PS2]; `dir *.ts | % { gc $_ }` [PS2]; `Get-ChildItem | ForEach-Object { Get-Content $_ }` [PS2]; `Get-Content $(gci -Recurse)` [PS3]; `gc (Resolve-Path *.md)` [PS3]; `pwsh -c 'gc *.log'` [PS4]; `powershell.exe -NoProfile -Command "Get-ChildItem -Recurse | Get-Content"` [PS4]; `Set-Location src; gc *.log` [PS1]; `cat *.log` labelled `Unix form still denied` [P4, PS1]; `Get-Content(Get-ChildItem -Recurse)` [PS3]; `Get-ChildItem *.ts | % { Write-Host $_.Name; Get-Content $_ }` [PS2]; `Get-ChildItem src -File | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName }` [PS2]; `Get-ChildItem *.ts | foreach { gc $_ }` [PS2]; `Get-ChildItem *.ts | ForEach-Object -Process { gc $_ }` [PS2]; `powershell -ExecutionPolicy Bypass -Command "Get-Content *.log"` [PS4]; `powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse | Get-Content"` [PS4] (the last seven from the owner's decisions on this plan). 23 allow rows: `Get-Content big.txt -TotalCount 100`; `Get-Content big.txt -Head 100`; `Get-Content big.txt | Select-Object -First 50`; `Select-String -Pattern x -Path big.txt`; `Get-Content -LiteralPath '*.log'`; `Get-Content -LiteralPath *.log`; `Write-Output 'gc *.log'`; `echo "Get-Content *.log"` (a quoted reader name is not in command position); `Get-ChildItem -Recurse`; `Get-ChildItem -Recurse | Select-String x`; `Get-ChildItem src -Name`; `Get-Content (Join-Path $d 'a.txt')` (a subexpression that lists nothing); `gc a.txt | ? { $_ -match 'x' }` (PS1's arguments end at the `|`); `Test-Path node_modules\x\index.js`; `Get-Content big.txt`; `Get-ChildItem *.log` (a listing with no reader); and, from the owner's decisions on this plan, `gcc *.c -o app`, `gcloud storage ls gs://b/*.log`, `typeperf "*" -sc 1`, `lsof -i | cat`, `dirname src/a.ts | cat` (a longer word that starts with a reader or lister name is neither), `gci src | % { $_.Name }; gc a.txt -Head 5` (a block with no reader, and the `;` after it ends the pipeline) and `(gci src).Count; gc a.txt -Head 5` (the `)` closing the lister's group ends its pipeline). Labels are the command text, prefixed where the list above names a prefix. `POWERSHELL_FLIPS`: the four rows of Test predictions, each `id: 'PS1'`.
  - [ ] [T-001-B] Modify the header of `tests/fixtures/guard3-reference.sh`: line 7 gains "for the Unix shell dialect" after "the behavioral authority"; `Six sanctioned exceptions exist.` becomes `Seven sanctioned exceptions exist.`; after item 6 (line 63) add item 7: this file's authority covers the Unix dialect only; the PowerShell checks PS1 to PS4, which the port runs when a call carries `conductor_shell` `"powershell"`, have no counterpart here, and their authority is the `POWERSHELL` corpus in `tests/fixtures/guard3-corpus.js` with its expected verdicts, run by `tests/hooks/guard3-powershell.test.js`; an owner ruling under `[FEAT-090]`, recorded in `docs/superpowers/specs/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and-design.md`; no executable line moved. `# Nothing else in this file moves.` stays the header's last line. Every changed line starts with `#`.
  - [ ] [T-001-C] Create `tests/hooks/guard3-powershell.test.js`. Helper `runGuard({ command, allowlist, shell, cwd })`: a throwaway `mkdtempSync` cwd, the allowlist written as in `guard3-port.test.js`, spawn `.claude/hooks/pre-tool-use.mjs` with `{ tool_name: 'Bash', tool_input: { command }, ...(shell === undefined ? {} : { conductor_shell: shell }) }`, env without `CLAUDE_PROJECT_DIR` and with `CC_FLOW_OFF: '1'`, returning `{ stdout, decision }`. Describes and rows as listed in Test predictions (T-001-C): `Guard 3 PowerShell corpus (FEAT-090, AC7)` `it.each(POWERSHELL)` (deny: `deny`, `/BASH SCAN BLOCKED/`, contains `Bounded alternatives in this shell: 1. Select-String`, no `Grep`, `Glob` or `Read with`, every `ids` entry in the `Pattern ids:` list; allow: no decision); `Guard 3 with conductor_shell over the Unix corpus (FEAT-090, AC8)` with `posix: %s` over the 175 `Bash` rows of `CORPUS` + `DIALECT` (the row's own verdict), `powershell: %s` over the same rows (deny for a deny row, deny naming the flip's id for a `POWERSHELL_FLIPS` label, else the row's verdict), and `the flip table names allow rows of the Unix corpus` (every flip label exists once with `verdict: 'allow'`); `Guard 3 denial text by shell (FEAT-090)` with the eight rows of Test predictions: the byte-identical row compares the `cat *.ts` reason's tail with today's `G3_ALTERNATIVES` literal written in the test; `an unknown conductor_shell is treated as absent` sends `'cmd'` and `42` and expects stdout equal to the no-field run for `cat *.ts` and an allow for `Get-Content *.log`; the flow-log row runs `gc *.log` with `cwd` = the temp dir, `CC_FLOW_OFF` removed and `.claude/` created, and reads `.claude/.flow-events.jsonl`'s last event (`guard: 3`, `code` containing `PS1`); the header row reads the reference and expects `Seven sanctioned exceptions exist.`, `POWERSHELL` and `[FEAT-090]`.
  - [ ] [T-001-D] Run `npx vitest run tests/hooks/guard3-powershell.test.js tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js`. Expected red exactly as Test predictions (T-001-C), including the empty red table for the two authority suites. Any other result halts the task.
  - [ ] [T-001-E] Modify `.claude/hooks/pre-tool-use.mjs` per Decisions 1, 2 (Guard 3 part) and 4: `CONDUCTOR_SHELLS`, `conductorShell`, `G3_SHELL_ALTERNATIVES`, `g3Alternatives`, `g3Blocked` using it, the PowerShell constants, `psNameAt`, `psArgs`, `psPipeline`, `g3PsReaderWildcard`, `g3PsListingPiped`, `g3PsComputedListing`, `g3PsNested`, `G3_PS_CHECKS`, `g3PsIds(pre, masked)`, `g3PatternDenial(payload, ids)`, and the one `ids.push` line in `guard3BashScan`. Comments say why (Codex on Windows runs PowerShell; the authority for these checks is the `POWERSHELL` corpus). Then copy the file over `project-template/.claude/hooks/pre-tool-use.mjs`.
  - [ ] [T-001-F] Run `npx vitest run tests/hooks/guard3-powershell.test.js tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js`. Expected: all three pass whole.
  - [ ] [T-001-G] Check each new or changed function in the guard: none over 30 lines, no nesting a guard clause would flatten. Fix by splitting, then re-run T-001-F.
  - [ ] [T-001-H] Run `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` (expected: no output, exit 0) and `git diff origin/main -- tests/fixtures/guard3-reference.sh | grep '^[-+][^-+#]'` (expected: no output: every changed line is a comment).
  - [ ] [T-001-I] `git add -u .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs tests/fixtures/guard3-corpus.js tests/fixtures/guard3-reference.sh docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`, then `git add tests/hooks/guard3-powershell.test.js`.
  - [ ] [T-001-J] `git commit -m "feat: Guard 3 runs PowerShell checks when the call says its shell is PowerShell, with their corpus and the authority's seventh exception [FEAT-090]"`

### Task 2: Guards 1 and 4 with the shell field

**Files:**
- Modify: `.claude/hooks/pre-tool-use.mjs` (`guard4BlockedRead`, line 92; `guard1LargeRead`, line 132), `project-template/.claude/hooks/pre-tool-use.mjs`
- Test: `tests/hooks/guard-shell-read.test.js`

- [ ] [T-002] Tests first, then the guards
  - [ ] [T-002-A] Create `tests/hooks/guard-shell-read.test.js`. Helper `read(dir, input, shell, env)` spawns the guard with `{ tool_name: 'Read', tool_input: input, cwd: dir, ...field }`, env without `CLAUDE_PROJECT_DIR`, `CC_FLOW_OFF: '1'`; files built with `join` under a `realpathSync(mkdtempSync())` directory with `line N\n` lines (`big.txt` 400, `small.txt` 120, `a/skills/b/SKILL.md` 400, `a/skills/b/notes.md` 400, `skills/x/skill.md` 400, `node_modules/m/skills/b/SKILL.md` 3, `node_modules/x/index.js` 3). The 20 rows of Test predictions (T-002-B), in describes `Guards 1 and 4 without conductor_shell (FEAT-090, AC9)`, `Guard 1 with conductor_shell (FEAT-090, Decision 6)`, `Guard 4 with conductor_shell (FEAT-090)`. Today's texts are written in the test as literals (`Guard 1: LARGE FILE READ BLOCKED. File: <path>. Lines: 400 (>150, no limit specified). Follow the orchestrator lookup chain: 1. Check .claude/memory/project.md  2. Use Grep/Glob for pattern searches  3. Read with explicit offset + limit.` and `Guard 4: direct reads of node_modules/ are forbidden. Use Glob for existence checks.`). The shell-text rows assert the exact Decision 2 sentences with the quoted path, and no `Grep`, `Glob` or `Read with`. The lean row writes `.claude/conductor.json` `{"profile":"lean"}` in the temp directory (the repository guard imports the `profile.mjs` beside it and finds the profile from the payload's `cwd`) and expects `ask` with the posix text. The skill rows pass the absolute path; the `node_modules` skill row expects `NODE_MODULES`'s reason.
  - [ ] [T-002-B] Run `npx vitest run tests/hooks/guard-shell-read.test.js`. Expected red exactly as Test predictions (T-002-B). Any other result halts the task.
  - [ ] [T-002-C] Modify `.claude/hooks/pre-tool-use.mjs` per Decisions 2 and 3: `shellQuote`, `G1_BOUNDED`, `g1Reason`, `isSkillFile`, the field branch in `guard1LargeRead`, and the field text in `guard4BlockedRead` (its signature becomes `(input, payload)`). Then copy it over `project-template/.claude/hooks/pre-tool-use.mjs`.
  - [ ] [T-002-D] Run `npx vitest run tests/hooks/guard-shell-read.test.js tests/hooks/guard4.test.js tests/hooks/guard-profile.test.js tests/hooks/pre-tool-use-contract.test.js tests/hooks/guard3-powershell.test.js`. Expected: all pass whole.
  - [ ] [T-002-E] Check the changed guard functions against the 30-line and flat rules; fix and re-run T-002-D.
  - [ ] [T-002-F] Run `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs`. Expected: exit 0.
  - [ ] [T-002-G] `git add -u .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`, then `git add tests/hooks/guard-shell-read.test.js`.
  - [ ] [T-002-H] `git commit -m "feat: with the shell field, Guard 1 counts a wide range as a whole read and spares skill files, and Guards 1 and 4 name that shell's forms [FEAT-090]"`

### Task 3: the Codex adapter recognises shell reads and names its shell

**Files:**
- Modify: `tests/fixtures/codex-payloads.js`
- Modify: `project-template/.codex/hooks/conductor-guard.mjs`
- Test: `tests/hooks/codex-guard.test.js`

- [ ] [T-003] Fixtures and tests first, then the adapter
  - [ ] [T-003-A] Modify `tests/fixtures/codex-payloads.js` per Decision 9 (`writeLines`, `SHELL_ROWS`).
  - [ ] [T-003-B] Modify `tests/hooks/codex-guard.test.js`: import `SHELL_ROWS`, `writeLines`, `writeProfile`; `import * as adapter from '../../project-template/.codex/hooks/conductor-guard.mjs'`; `HOST_SHELL`; `forced(dir, call, platform, env)` per Decision 7 and `forcedDecision` (as `decisionOf`). Change the corpus loop per Decision 8 (`claudeStdout` input carries `conductor_shell: HOST_SHELL`; `ADAPTER_READ_ROWS = []` with a comment naming AC8). `posix` means platform `linux`, `powershell` means `win32`.
  - [ ] [T-003-C] Same file, new describes, each row on its own `scaffold()` unless it says otherwise:
    - `Codex adapter: the measured shell rows (FEAT-090, AC1-AC3)`: `it.each(SHELL_ROWS)` `$id is denied naming $expect` — deny, reason contains `expect`, each `ids` entry, the shell's bounded form (posix: `sed -n` for Guard 1, `ls ` for Guard 4; powershell: `Bounded alternatives in this shell: 1. Select-String`), no `Grep`, `Glob` or `Read with` (9); AC3 rows under `win32` on a 400-line `big.txt`: `Get-Content big.txt`, `gc big.txt`, `type .\big.txt` denied with `LARGE FILE READ BLOCKED`, `Get-Content ` and `-TotalCount`, and `Get-Content node_modules\x\index.js` denied naming `Test-Path` (4).
    - `Codex adapter: bounded forms pass (FEAT-090, AC4)`: allowed — posix `sed -n '1,120p' big.txt`, `head -n 100 big.txt`, `head big.txt`, `cat big.txt | wc -l`, `sed -n '1,400p' small.txt`, `cat small.txt` (120 lines); powershell `Get-Content big.txt -TotalCount 100`, `Get-Content big.txt -Head 100`, `Get-Content big.txt | Select-Object -First 50` (9).
    - `Codex adapter: the alternatives pass (FEAT-090, AC6)`: controls `posix: cat big.txt is denied by Guard 1` and `powershell: Get-Content big.txt is denied by Guard 1`; allowed — posix `grep -n line big.txt`, `git ls-files '*.txt'`, `ls .`, `sed -n '1,150p' big.txt`, `head -n 150 big.txt`, `ls node_modules/x/index.js`; powershell `Select-String -Pattern line -Path big.txt`, `Get-ChildItem . -Name`, `Get-Content big.txt -TotalCount 150`, `Get-Content big.txt | Select-Object -Skip 0 -First 150`, `Test-Path node_modules\x\index.js`; and `the posix texts name these forms` / `the powershell texts name these forms` (the Guard 3 denial of `cat *.log`, Guard 1's of `big.txt` and Guard 4's of `node_modules/x/index.js` in that shell contain each form's command word and flags) (15).
    - `Codex adapter: the read recogniser (FEAT-090, AC5)`, unit rows on `adapter.shellRead(command, shell)`. Recognised, posix: `cat big.txt` {token}, `cat -n big.txt` {token}, `less big.txt`, `more big.txt`, `head big.txt` {limit 10}, `tail big.txt` {limit 10}, `head -n 20 big.txt`, `head -n20 big.txt`, `tail -20 big.txt`, `tail --lines=20 big.txt` {limit 20}, `sed -n '5p' big.txt` {offset 5, limit 1}, `sed -n 5,9p big.txt` {offset 5, limit 5}, `sed -n "1,400p" big.txt` {offset 1, limit 400}, `cat 'my file.txt'` {token `my file.txt`}, `  cat "big.txt"  ` {token}; powershell: `Get-Content big.txt`, `gc big.txt`, `cat big.txt`, `type big.txt`, `Get-Content -Path big.txt`, `Get-Content -LiteralPath big.txt`, `Get-Content big.txt -Raw`, `Get-Content -Encoding utf8 big.txt` {token}, `GET-CONTENT big.txt -TOTALCOUNT 5`, `Get-Content big.txt -Head 5`, `-First 5`, `-Tail 5`, `-Last 5`, `gc -TotalCount 5 -Path big.txt` {limit 5}, `Get-Content .\a\b.txt` {token `.\a\b.txt`} (30). Not recognised (`null`), posix: `cat big.txt | wc -l`, `cat big.txt > out.txt`, `cat < big.txt`, `cat a.txt; cat b.txt`, `cat $F`, `cat *.txt`, `cat ~/x.txt`, `head -c 100 big.txt`, `sed -n '5,$p' big.txt`, `tail -n +5 big.txt`, `bash -c 'cat big.txt'`, `cat --number big.txt`, `cat a.txt b.txt`, `sed -n '9,5p' big.txt`, `head -n 0 big.txt`, `cat a\ b.txt`; powershell: `powershell -Command "Get-Content big.txt"`, `Get-Content big.txt -Tot 5`, `Get-Content -Pa big.txt`, `Get-Content a.txt b.txt`, `Get-Content big.txt -Wait`, `Get-Content $env:F`, `Get-Content big.txt | Select-Object -First 5` (23).
    - `Codex adapter: shell selection and paths (FEAT-090, AC11, AC17)`: `win32 maps to powershell`; `it.each(['linux', 'darwin'])` `%s maps to posix`; `main() passes process.platform` (the adapter source contains `outputFor(readFileSync(0, 'utf8'), process.platform)`); `under powershell .\a\b.txt resolves to the host's resolve(cwd, 'a/b.txt')`; `under posix a/b.txt resolves against cwd` (6).
    - `Codex adapter: order, identity and lean (FEAT-090, AC10)`, on a relay project (the guard replaced by a stub that appends its stdin to `payloads.jsonl` and relays to the real guard copied as `.claude/hooks/real-guard.mjs`, with `profile.mjs` beside it): `a recognised read runs Bash then Read with one identity` (`asSubagent(codexCall(join(dir, 'sub'), 'Bash', { command: 'cat big.txt' }), 'conductor-code')`, `big.txt` in `sub`: two payloads `Bash`, `Read`, both `agent_type: 'code'`, `session_id: ROOT_SESSION`, `conductor_shell: 'posix'`, `Read`'s `file_path` = `join(dir, 'sub', 'big.txt')`); `conductor-docs running cat big.txt is denied by Guard 7 and no Read is judged` (`ROLE_SHELL_DENIED`, one payload recorded); `lean: S1 is denied with the Codex line and no ask` (`writeProfile(dir, 'lean')`, reason contains `LARGE FILE READ BLOCKED` and `CODEX_ASK_LINE`, stdout without `"permissionDecision":"ask"`); `an incoming conductor_shell is overwritten` (call carries `conductor_shell: 'powershell'` under `linux`; both recorded payloads carry `posix`); `a call with no cwd gives no Read` (one payload recorded); `a command that is not a recognised read gives one payload` (`cat big.txt | wc -l`); `a wrapper gives one payload` (`bash -c 'cat big.txt'` under `linux`); `a parameter abbreviation gives one payload` (`Get-Content big.txt -Tot 5` under `win32`, `big.txt` of 400 lines in the project, the one payload a `Bash` carrying `conductor_shell: 'powershell'`) (8).
    - `Codex adapter: skill files (FEAT-090, AC16)`: one scaffold with `project-template/.agents/skills/` copied to `.agents/skills/` (`cpSync`), plus `COPY.md` = `cc-plan/SKILL.md` beside it; `it.each` over the 18 shipped skill names × 2 shells: `cat .agents/skills/<name>/SKILL.md` (posix) and `Get-Content .agents\skills\<name>\SKILL.md` (powershell) allowed (36); `COPY.md is denied by Guard 1` in each shell (2); `a lower-case skills/x/skill.md of 400 lines is denied`; `a 400-line SKILL.md below a skills directory outside the project is allowed` and `a 400-line notes.md beside it is denied` (`cwd` = a second temp dir holding `skills/y/SKILL.md` and `skills/y/notes.md`, relative tokens); `cat node_modules/x/skills/y/SKILL.md is denied by Guard 4` (42). The skill list is read from the template directory, and the test asserts it has 18 entries and includes `cc-plan`.
    - `Codex adapter: the PowerShell corpus through the adapter (FEAT-090, AC7)`: `it.each(POWERSHELL)` under `win32` on the shared scaffold, each row's verdict (52).
    - `Codex adapter: flow log (FEAT-090, AC13)`: under `linux` with `CC_FLOW_OFF: ''`, `cat big.txt` on a 400-line file at the root: the last event of `.claude/.flow-events.jsonl` is `{ tool: 'Read', verdict: 'deny', guard: 1, target: 'big.txt' }` (1).
  - [ ] [T-003-D] Run `npx vitest run tests/hooks/codex-guard.test.js`. Expected red exactly as Test predictions (T-003-D). Any other result halts the task.
  - [ ] [T-003-E] Modify `project-template/.codex/hooks/conductor-guard.mjs` per Decisions 5 and 6: header comment gains one sentence (Codex has no read tool, so a plain shell read of one file is also judged as a `Read`, and the call names its shell so the guard can run that shell's checks and texts, FEAT-090); the exported `shellOf`, `shellTokens`, `shellRead`, `readPath`, `outputFor`; `posixRead`, `psRead`, `shellCall`; `mapCall`, `fullPayload`, `blockedAnswer`, `outputFor` and `main` as Decisions 5 and 6 say. `main()` keeps exiting 0 on every path.
  - [ ] [T-003-F] Run `npx vitest run tests/hooks/codex-guard.test.js tests/hooks/codex-patch-parity.test.js`. Expected: both pass whole, `codex-guard` 633 passed and 3 skipped.
  - [ ] [T-003-G] Check each adapter function: none over 30 lines, flat. Fix and re-run T-003-F.
  - [ ] [T-003-H] `git add -u project-template/.codex/hooks/conductor-guard.mjs tests/fixtures/codex-payloads.js tests/hooks/codex-guard.test.js docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`
  - [ ] [T-003-I] `git commit -m "feat: the Codex adapter judges a plain shell read of one file as a Read and tells the guard its shell [FEAT-090]"`

### Task 4: the wiki and README

**Files:**
- Modify: `.github/wiki/pages/Harness-Support.md` (Codex table, lines 49-61; note, line 63)
- Modify: `.github/wiki/pages/Guards-Reference.md` (Guard 1, line 17; Guard 3, lines 33-68; Guard 4, line 107)
- Modify: `README.md` (harness table, Codex row, line 122)

- [ ] [T-004] Docs (AC14)
  - [ ] [T-004-A] Modify `.github/wiki/pages/Harness-Support.md`: row `Guard 3 on shell commands` becomes `Enforced after hook trust. On Windows, where Codex runs PowerShell, it also runs the PowerShell checks (Get-Content, gc, cat or type with a wildcard, a listing piped into a reader, a reader over a computed listing, PowerShell inside PowerShell). Every denial names that shell's bounded forms instead of Grep, Glob and Read`; row `Guards 1 and 4` becomes `Enforced after hook trust on a shell read of one named file: cat, less, more, head, tail and sed -n 'A,Bp', or PowerShell's Get-Content, gc, cat and type with -TotalCount, -Head, -First, -Tail or -Last. The adapter asks the guard about it as a Read; a range over 150 lines counts as a whole-file read, and a skill's SKILL.md read whole passes. A pipe, a wrapper, a variable, a glob or several files leave the command to Guard 3 alone`. After line 63, add: the nine rows measured for `[FEAT-090]` (three Unix shell reads, six PowerShell mass reads) are pinned by the adapter tests with the shell forced; a Windows Codex session has not been measured live (`[FEAT-091]`).
  - [ ] [T-004-B] Modify `.github/wiki/pages/Guards-Reference.md`: Guard 1's table gains a row `**On Codex**`: a recognised shell read reaches Guard 1 as a `Read`; there a limit over 150 lines counts as none and a `SKILL.md` below a `skills` directory is exempt; Guard 4's table gains the same `**On Codex**` row for `node_modules`; Guard 3 gains a subsection `### PowerShell checks` after the patterns table: the field `conductor_shell` (`posix` or `powershell`, set only by the Codex adapter), a table of `PS1` to `PS4` with one line each, the note that the Unix checks still run and one denial lists both ids, and that the `POWERSHELL` corpus is their authority; `### The denial message` gains one sentence: with the field, the constant alternatives are that shell's bounded forms.
  - [ ] [T-004-C] Modify `README.md` line 122, Codex row, third column: `Guards 2, 3, 5, 6 and 7 enforced after hook trust (5–7 for a conductor-<role> subagent); Guards 1 and 4 on a shell read of one named file; Guard 3 also covers PowerShell; a guard question is a block`. No other README line changes.
  - [ ] [T-004-D] Run `npx vitest run tests/wiki tests/tools/repo-invariants.test.js`. Expected: pass whole (no test asserts the replaced text: `grep -rn "Not reached: Codex\|Guards 1 and 4 not reached" tests` returns nothing today).
  - [ ] [T-004-E] `git add -u .github/wiki/pages/Harness-Support.md .github/wiki/pages/Guards-Reference.md README.md docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`
  - [ ] [T-004-F] `git commit -m "docs: the wiki and README state Guards 1 and 4 on Codex shell reads and Guard 3's PowerShell checks [FEAT-090]"`

### Task 5: full suite and closeout

- [ ] [T-005] Verify and tick
  - [ ] [T-005-A] Run `npm test`. Expected: exit 0, no failure, the same skipped set as before (Test predictions).
  - [ ] [T-005-B] Run `git diff --stat origin/main -- project-template/.claude/settings.json project-template/.opencode project-template/.agents/hooks project-template/.codex/hooks.json tests/hooks/guard3.test.js tests/hooks/guard3-port.test.js tests/hooks/opencode-guard.test.js tests/hooks/antigravity-guard.test.js tools/skip-baseline.json` (expected: empty) and `cmp .claude/hooks/pre-tool-use.mjs project-template/.claude/hooks/pre-tool-use.mjs` (expected: exit 0).
  - [ ] [T-005-C] `git add -u docs/superpowers/plans/2026-12-17-feat090-guards-1-and-4-for-shell-reads-on-codex-and.md`, `git commit -m "docs: tick the FEAT-090 plan [FEAT-090]"`.

## Test list

- [ ] [T-101] `tests/fixtures/guard3-corpus.js` (Task 1): `POWERSHELL`, 29 deny and 23 allow rows covering W1-W6, case variants, the call operator, quoted wildcards, `-LiteralPath`, the widened PS2 rows, the name boundary, the PS2 block, alias and `-Process` rows, the PS4 option values and the allow shapes of AC7; `POWERSHELL_FLIPS` (AC8).
- [ ] [T-102] `tests/hooks/guard3-powershell.test.js` (Task 1): the PowerShell corpus through the guard (AC7); the Unix corpus under `posix` and `powershell` with the exact flip table (AC8); today's alternatives without the field, `Get-Content *.log` allowed without it, an unknown value treated as absent (AC9); shell texts and both id sets in one denial (AC2, Decision 5); the flow log records Guard 3 (AC13); the reference header's seventh exception (AC12).
- [ ] [T-103] `tests/hooks/guard-shell-read.test.js` (Task 2): today's Guard 1 and Guard 4 texts and the `limit` 400 pass without the field (AC9); the wide-range rule and the skill-file exemption with the field, with their controls (Decision 6, AC16); the shell texts of Guards 1 and 4 (AC1, AC3, Decision 5); lean asks with the shell's text.
- [ ] [T-104] `tests/fixtures/codex-payloads.js` (Task 3): `writeLines` and `SHELL_ROWS` S1-S3, W1-W6.
- [ ] [T-105] `tests/hooks/codex-guard.test.js` (Task 3): the measured rows and the PowerShell shell reads denied with that shell's forms (AC1-AC3); bounded forms allowed (AC4); the recogniser table (AC5); every named alternative allowed after a control denial (AC6); the PowerShell corpus through the adapter (AC7); the Unix corpus through the adapter against the guard with the host's field (AC8); order, identity, the docs role, lean and the overwritten field (AC10); shell selection and path resolution (AC11, AC17); every shipped skill read whole on both shells with its controls (AC16); the `Read` flow event (AC13).

## Commit order

1. Task 0: the plan and its `.gitignore` leaf (the spec is already committed).
2. Task 1: Guard 3's PowerShell checks, the `POWERSHELL` corpus and the reference header, one commit (Q1).
3. Task 2: Guards 1 and 4 with the field.
4. Task 3: the adapter, its fixtures and its tests.
5. Task 4: the wiki pages and README row.
6. Task 5: plan ticks after the full suite.

## Identified risks

- **The flip table differs from the prediction.** T-001-D shows the measured set (4 rows predicted). A row that
  flips for a reason other than a PowerShell wildcard is a check defect: fix the check, never widen the table. A
  predicted row that does not flip is the same: fix the check.
- **A false positive in the PowerShell checks on Unix-looking text.** They run only under `powershell`, so a Linux
  or macOS Codex user never meets them; on Windows the four flip rows are correct PowerShell semantics.
- **Offsets between `pre` and the mask.** PS1 reads argument text from `pre` at the mask's offsets; the port suite
  already pins the mask as length-preserving, and the quoted-wildcard rows fail if the alignment breaks.
- **`guard3BashScan` and `guard1LargeRead` grow past 30 lines.** Decisions 3 and 4 move the text building out; the
  port suite's source pins name exact lines inside `guard3BashScan`, and T-001-F fails if one is touched.
- **Forced-shell helper on Windows.** It spawns `node --input-type=module -e` with a `file:` URL from
  `pathToFileURL`, which handles drive letters; the bootstrap rows keep using the platform shell as before.
- **The Windows leg runs the bootstrap under `powershell`.** BUG-094's and BUG-120's rows use commands with no
  PowerShell match except `cat *.log`, which is denied either way; the corpus loop compares against the guard with
  the same field (Decision 8).
- **Skill files grow or are added.** AC16 iterates the template directory and asserts the count of 18; a new skill
  changes that count in the same PR that adds it.
- **`git ls-files '*.txt'` or `ls .` in the scaffold.** Only the hook runs; the commands are judged, never
  executed, so their output is irrelevant.
