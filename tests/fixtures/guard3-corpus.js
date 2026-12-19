// The Guard 3 corpus, converted once from the inline cases that lived in
// tests/hooks/guard3.test.js. Data only: no assertions, no spawning. Two subjects
// consume it, the frozen bash authority and the shipped .mjs port, and both must
// return the same verdict for every row. Rows are in the order of the original
// describe blocks so a reviewer can diff the conversion against git history.
//
// verdict: 'deny'  the guard must block this command
//          'allow' the guard must let it through
// toolName defaults to 'Bash'; the one 'Read' row proves the guard does not fire
// for another tool. allowlist, when present, is written to
// .claude/memory/bash-scan-allowlist.txt in the spawn's cwd, one entry per line.

export const CORPUS = [
  // sanity
  { label: 'empty command passes', command: '', verdict: 'allow' },
  { label: 'Read tool bypasses Guard 3', command: '', toolName: 'Read', verdict: 'allow' },

  // preprocessing: line continuation
  { label: 'continuation joined: cat over two lines', command: 'cat \\\n*.ts', verdict: 'deny' },
  { label: 'even backslashes: not joined', command: 'ls\\\\\ncat *.ts', verdict: 'deny' },
  { label: 'CRLF continuation normalised', command: 'cat \\\r\n*.ts', verdict: 'deny' },

  // preprocessing: comment stripping
  { label: 'unquoted hash stripped; cat *.ts blocked', command: 'cat *.ts # safe comment', verdict: 'deny' },
  { label: 'hash in double quotes is literal', command: 'grep "#pat" file.txt', verdict: 'allow' },
  { label: 'hash in single quotes is literal', command: "grep '#pat' file.txt", verdict: 'allow' },
  { label: 'backslash-hash in UNQUOTED is literal', command: 'grep \\#pat file.txt', verdict: 'allow' },

  // P1: find without/wrong depth
  { label: 'find . (no depth)', command: 'find .', verdict: 'deny' },
  { label: 'find -maxdepth 2', command: 'find src/ -maxdepth 2', verdict: 'deny' },
  { label: 'find --maxdepth=5', command: 'find / --maxdepth=5', verdict: 'deny' },
  { label: 'find -maxdepth 1 passes', command: 'find . -maxdepth 1', verdict: 'allow' },
  { label: 'find -maxdepth 0 passes (#454)', command: 'find . -maxdepth 0', verdict: 'allow' },
  { label: 'find --maxdepth=0 passes (#454)', command: 'find src --maxdepth=0', verdict: 'allow' },
  { label: 'find --maxdepth=1 passes', command: 'find . --maxdepth=1', verdict: 'allow' },
  { label: 'find -maxdepth +1 (+ stripped)', command: 'find . -maxdepth +1', verdict: 'allow' },
  { label: 'find -maxdepth +2 blocked', command: 'find . -maxdepth +2', verdict: 'deny' },
  { label: 'findall not triggered (word-boundary)', command: 'findall . -maxdepth 5', verdict: 'allow' },

  // P2: find -exec content dump
  { label: 'find -exec cat', command: 'find . -exec cat {} \\;', verdict: 'deny' },
  { label: 'find -execdir grep', command: 'find . -maxdepth 1 -execdir grep -r . {} \\;', verdict: 'deny' },
  { label: 'find -ok sh -c', command: "find . -ok sh -c 'cat {}' \\;", verdict: 'deny' },
  { label: 'find -exec echo (not a reader)', command: 'find . -maxdepth 1 -exec echo {} \\;', verdict: 'allow' },

  // P3: xargs + viewer
  { label: 'xargs cat', command: 'ls | xargs cat', verdict: 'deny' },
  { label: 'xargs -0 less', command: 'find . | xargs -0 less', verdict: 'deny' },
  { label: 'xargs -I {} cat {}', command: 'xargs -I {} cat {}', verdict: 'deny' },
  { label: 'xargs -d - cat (bare - consumed)', command: 'xargs -d - cat', verdict: 'deny' },
  { label: 'xargs -d -- cat (-- consumed)', command: 'xargs -d -- cat', verdict: 'deny' },
  { label: 'xargs -d -x cat (-x not consumed)', command: 'xargs -d -x cat', verdict: 'deny' },
  { label: 'xargs -i boolean (no extra token)', command: 'xargs -i cat', verdict: 'deny' },
  { label: 'xargs sh (shell interpreter)', command: 'find . | xargs sh -c cat', verdict: 'deny' },
  { label: 'xargs echo (not a reader)', command: 'ls | xargs echo', verdict: 'allow' },

  // P4: cat + glob
  { label: 'cat *.md', command: 'cat *.md', verdict: 'deny' },
  { label: 'cat src/**/*.ts', command: 'cat src/**/*.ts', verdict: 'deny' },
  { label: 'cat dir/??.sh', command: 'cat dir/??.sh', verdict: 'deny' },
  { label: 'cat {a,b}.ts', command: 'cat {a,b}.ts', verdict: 'deny' },
  { label: 'cat [abc].md', command: 'cat [abc].md', verdict: 'deny' },
  { label: "cat '*.md' (quoted passes)", command: "cat '*.md'", verdict: 'allow' },
  { label: 'cat "*.ts" (quoted passes)', command: 'cat "*.ts"', verdict: 'allow' },
  { label: 'cat \\*.ts (escaped passes)', command: 'cat \\*.ts', verdict: 'allow' },
  { label: 'cat \\\\*.ts (double-bs blocks)', command: 'cat \\\\*.ts', verdict: 'deny' },
  { label: '/bin/cat *.md (path-invoked)', command: '/bin/cat *.md', verdict: 'deny' },
  { label: 'concatenate *.md (word boundary)', command: 'concatenate *.md', verdict: 'allow' },

  // P5: cmd-subst + reading
  { label: 'cat $(ls)', command: 'cat $(ls)', verdict: 'deny' },
  { label: 'cat with backtick', command: 'cat `ls`', verdict: 'deny' },
  { label: 'cat src/$(dir)/main.ts (prefix)', command: 'cat src/$(dir)/main.ts', verdict: 'deny' },
  { label: 'cat $(root)/pkg.json (exempt)', command: 'cat "$(git rev-parse --show-toplevel)"/package.json', verdict: 'allow' },

  // P6: grep match-all
  { label: "grep -r '.*' .", command: "grep -r '.*' .", verdict: 'deny' },
  { label: "egrep -R '' .", command: "egrep -R '' .", verdict: 'deny' },
  { label: "git grep '.*'", command: "git grep '.*'", verdict: 'deny' },
  { label: "git grep '' (empty)", command: "git grep ''", verdict: 'deny' },
  { label: "grep -r -F '.*' (fixed-strings)", command: "grep -r -F '.*' .", verdict: 'allow' },
  { label: "grep -r -e foo -e '.*' .", command: "grep -r -e foo -e '.*' .", verdict: 'deny' },
  { label: "grep -r --regexp='.*' .", command: "grep -r --regexp='.*' .", verdict: 'deny' },
  { label: 'grep -r pattern src/ (targeted)', command: 'grep -r pattern src/', verdict: 'allow' },

  // P7: pager + glob
  { label: 'less *.ts', command: 'less *.ts', verdict: 'deny' },
  { label: 'head *.log', command: 'head *.log', verdict: 'deny' },
  { label: "awk '{p}' *.ts", command: "awk '{p}' *.ts", verdict: 'deny' },
  { label: 'sed -n p *.md', command: 'sed -n p *.md', verdict: 'deny' },
  { label: "less 'file.ts' (quoted passes)", command: "less 'file.ts'", verdict: 'allow' },

  // P8: ls -R
  { label: 'ls -R .', command: 'ls -R .', verdict: 'deny' },
  { label: 'ls -laR', command: 'ls -laR', verdict: 'deny' },
  { label: 'ls --recursive src/', command: 'ls --recursive src/', verdict: 'deny' },
  { label: 'ls -l (no R)', command: 'ls -l .', verdict: 'allow' },
  { label: 'rsync -R (not ls)', command: 'rsync -R src/ dest/', verdict: 'allow' },

  // P9: shell loop
  { label: 'for f in *.ts', command: 'for f in *.ts; do cat $f; done', verdict: 'deny' },
  { label: 'while true', command: 'while true; do less $f; done', verdict: 'deny' },
  { label: 'until false', command: 'until false; do grep -r . ; done', verdict: 'deny' },
  { label: 'for loop non-reader body blocked', command: 'for f in *.ts; do wc -l $f; done', verdict: 'deny' },
  { label: 'grep ... while_loop.ts (arg)', command: 'grep -r pat while_loop.ts', verdict: 'allow' },
  { label: 'cat for (literal filename passes)', command: 'cat for', verdict: 'allow' },

  // P10: mapfile / readarray
  { label: 'mapfile -t arr', command: 'mapfile -t arr < src/main.ts', verdict: 'deny' },
  { label: 'readarray lines', command: 'readarray lines < *.log', verdict: 'deny' },

  // P11: eval / source / dot
  { label: 'eval cat', command: 'eval "cat *.ts"', verdict: 'deny' },
  { label: 'source dump.sh', command: 'source dump.sh', verdict: 'deny' },
  { label: '. dump.sh (dot operator)', command: '. dump.sh', verdict: 'deny' },
  { label: './script.sh (path, not dot op)', command: './script.sh', verdict: 'allow' },

  // P12: alias remapping
  { label: 'alias c=cat', command: "alias c='cat'", verdict: 'deny' },
  { label: 'alias g=grep', command: "alias g='grep -r'", verdict: 'deny' },
  { label: 'alias e=echo (not a reader)', command: "alias e='echo'", verdict: 'allow' },

  // obfuscation detection
  { label: '$"cat" prefix blocked', command: '$"cat" *.ts', verdict: 'deny' },
  { label: "c'a't (internal quote)", command: "c'a't *.ts", verdict: 'deny' },

  // multi-line scripts
  { label: 'cat glob on line 2', command: 'echo start\ncat *.ts', verdict: 'deny' },
  { label: 'all safe', command: 'ls -l .\necho done', verdict: 'allow' },
  { label: 'for loop on line 2', command: 'echo prep\nfor f in *.ts; do echo $f; done', verdict: 'deny' },
  { label: 'continuation joins cat', command: 'cat \\\n*.ts', verdict: 'deny' },
  { label: 'find continuation valid', command: 'find . \\\n-maxdepth 1', verdict: 'allow' },

  // nested subshells and process substitution
  { label: 'echo $(cat *.ts)', command: 'echo $(cat *.ts)', verdict: 'deny' },
  { label: 'echo $(git log)', command: 'echo $(git log --oneline)', verdict: 'allow' },
  { label: 'sort < <(cat *.ts)', command: 'sort < <(cat *.ts)', verdict: 'deny' },
  { label: 'x=$((1+2)) safe', command: 'x=$((1+2)); echo $x', verdict: 'allow' },
  { label: "wc -l $(grep -r '.*' .)", command: "wc -l $(grep -r '.*' .)", verdict: 'deny' },

  // edge cases: quote/escape combinations
  { label: 'double-backslash-star glob', command: 'cat \\\\*.ts', verdict: 'deny' },
  { label: 'single-backslash-star safe', command: 'cat \\*.ts', verdict: 'allow' },
  { label: "ansi-c: $'cat' arg is fine", command: "echo $'cat'", verdict: 'allow' },
  { label: 'single-quote: backslash then quote', command: "grep 'can'\\''t' file", verdict: 'allow' },
  { label: 'nested-quote: outer-dq inner-sq', command: "grep \"it'\\''s fine\" file", verdict: 'allow' },
  { label: 'json escape: embedded quote', command: 'echo "hello \\"world\\""', verdict: 'allow' },
  { label: 'regex: grep -r specific-re', command: 'grep -r "fo[o]" src/', verdict: 'allow' },
  { label: 'path-looking: dot in path is allowed', command: 'grep -r pattern src/main.ts', verdict: 'allow' },
  { label: 'length: 8192-char command passes', command: '#'.repeat(8192), verdict: 'allow' },
  { label: 'length: 8193-char command blocked', command: '#'.repeat(8193), verdict: 'deny' },
  { label: 'malformed: unclosed single quote', command: "cat '*.ts", verdict: 'deny' },
  { label: 'malformed: unclosed double quote', command: 'grep -r "pat .', verdict: 'deny' },

  // allowlist
  { label: 'docs/ permits glob in docs/', command: 'cat docs/*.md', allowlist: ['docs/'], verdict: 'allow' },
  { label: 'does NOT permit unrelated path', command: 'cat src/*.ts', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'trailing-comment bypass blocked', command: 'cat *.ts # docs/', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'path-traversal rejected', command: 'cat docs/../../etc/*.conf', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'exact match (no trailing slash)', command: 'cat file.ts', allowlist: ['file.ts'], verdict: 'allow' },
  { label: 'substring not matched (docs vs doc_files)', command: 'cat doc_files/*.ts', allowlist: ['docs/'], verdict: 'deny' },

  // [BUG-045] Quoted paths. An entry covers a path written as one whole quoted token, and
  // the suffix inside the quotes is held to the unquoted path class plus a space, so the
  // traversal check still sees everything after the entry. The first four rows are from
  // Ludocius's #56. The rest are the shapes his boundary-append form opened, measured on
  // both subjects: a quote that splits the path (T1-T3), traversal after a quoted space
  // (T5), quote concatenation (P1, S1), and command substitution inside double quotes (X1),
  // which the BUG-043 mask hides from every pattern check.
  { label: 'double-quoted path covered by dir entry', command: 'cat "docs/x.md" *.md', allowlist: ['docs/'], verdict: 'allow' },
  { label: 'single-quoted path covered by dir entry', command: "cat 'docs/x.md' *.md", allowlist: ['docs/'], verdict: 'allow' },
  { label: 'double-quoted exact match', command: 'cat "file.ts"', allowlist: ['file.ts'], verdict: 'allow' },
  { label: 'quoted path still denied without allowlist entry', command: 'cat "src/x.ts" *.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'quote closing before ../ does not cover traversal', command: 'cat "docs/"../*.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'quote opening after the entry does not cover traversal', command: 'cat docs/"../"*.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'single quotes splitting ../ do not cover traversal', command: "cat 'docs/'..'/'*.md", allowlist: ['docs/'], verdict: 'deny' },
  { label: 'traversal after a space inside quotes is not covered', command: 'cat "docs/x y/../../z.md" *.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'quote concatenated onto a prefix is not covered', command: 'cat foo"docs/x.md" *.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'quote concatenated onto a suffix is not covered', command: 'cat "docs/x.md"EXTRA *.md', allowlist: ['docs/'], verdict: 'deny' },
  { label: 'command substitution inside a quoted path is not covered', command: 'cat "docs/$(echo ../..)/x.md" *.md', allowlist: ['docs/'], verdict: 'deny' },
  // Owner ruling 2026-10-06: an entry used as quoted data still lifts the denial, exactly as
  // its unquoted form does. "An entry anywhere in the command lifts the denial" is the
  // allowlist's existing semantics; changing it would redesign the allowlist, an unminted
  // candidate and not BUG-045's work.
  { label: 'quoted entry used as data lifts the denial, as unquoted does', command: 'cat **/*.md; echo "docs/"', allowlist: ['docs/'], verdict: 'allow' },

  // These three are real commands this repository's own agent ran on 2026-09-27 and
  // Guard 3 denied. They were filed as KNOWN-FP rows asserting the verdict of the
  // day, to be flipped only by a refinement that predicted the red state first.
  // [BUG-041] did exactly that, and the first two are now the flip it produced.
  //
  // P7-1 and P7-2 fired with NO glob character present. The walk sliced the
  // after-text by the match LENGTH rather than from the match index, shaving 7
  // characters off the FRONT per iteration until the after-text began inside a
  // quoted region; g3Scan('glob', ...) then ended in DOUBLE_QUOTED / SINGLE_QUOTED
  // and its fail-closed clause reported a glob that was never in the command.
  // P7-1 took 8 leftward iterations to get there, P7-2 took 23. The walk now slices
  // from the end of the match in both subjects, so these two rows pin the CORRECTED
  // contract rather than a tolerated defect. Flipping them was measured before it
  // was written: 24 of 47 real denials moved, and of 118 corpus rows exactly these
  // two. P9-1 below did not move, and says why.
  { label: 'KNOWN-FP P7-1: grep then sed with a quoted echo between', command: 'cd /Users/yeison/Projects/code-conductor && grep -n "seedMemoryFile" -r lib bin tests && echo "=== changelog head ===" && sed -n \'1,30p\' CHANGELOG.md', verdict: 'allow' },
  { label: 'KNOWN-FP P7-2: multi-line cleanup piping into tail', command: 'cd /Users/yeison/Projects/code-conductor\ngit branch -d fix/bug-039-installer-host-owned-state 2>&1 | tail -3\ngit remote prune origin 2>&1 | tail -3\nprintf \'=== status ===\\n\'\ngit status --porcelain\nprintf \'=== suite on merged main ===\\n\'\nnpx vitest run 2>&1 | tail -5', verdict: 'allow' },
  // P9-1 involves no walk at all, which is why [BUG-041] deliberately left it
  // denying. The preprocessor joins physical lines with ';', and ';' is a
  // command-position anchor in G3_POS, so a PROSE line inside a quoted commit
  // message that merely begins with "for" becomes ';for ' and reads as a shell
  // loop. The matched substring is ';for '. The scanner has quote-state machinery
  // but the pattern checks run over the whole preprocessed string without
  // consulting it, so quoted argv text is analyzed as if it were code.
  //
  // That was MECHANISM 2, and [BUG-043] fixed it. The scanner now emits a masked copy
  // of the preprocessed string, with quoted content replaced and the quote characters
  // kept, and eleven of the thirteen checks read that copy instead. P6 and P12 keep the
  // unmasked string because they read quoted content BY DESIGN: a grep pattern and an
  // alias value are the data those checks exist to inspect. That boundary is why the
  // fix is not a blanket mask, which was measured to break seven genuine denials.
  //
  // The mechanism had FOUR accidental consumers, not three: P9 read quoted prose,
  // quoted code and a quoted REGEX as a shell loop; OBF read a backslash run inside a
  // quoted regex as evasion; P5 read an escaped backtick as a command substitution; and
  // P11 read an English sentence's period-and-space as the bash dot operator. The
  // labels below still say "pending" because a row's label is its identity and does not
  // move when its verdict does, the same way P7-1 and P7-2 kept theirs under [BUG-041].
  { label: 'KNOWN-FP P9-1: commit message body line beginning with for', command: 'cd /Users/yeison/Projects/code-conductor && git commit -q -m "refactor: retire seedMemoryFile and wire the deploy warn channel [BUG-039]\n\nThe table\'s seed policy is now the single write-if-absent mechanism, so\nthe standalone helper and its coverage go with it, classified as coverage\nfor deleted code with a tombstone comment naming where that coverage\nmoved. deployProject gets the CLI\'s stderr emitter, and end-to-end cases\npin the re-run behavior against the real bundled assets, which is the\nonly layer where the old copy-then-merge ordering was observable.\n\nCo-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01HLS5KAHkhpMChyqNTbqrhe"\nprintf \'commit_rc=%s\\n\' "$?"\ngit log --oneline -1', verdict: 'allow' },

  // P4 carried ZERO specimens when [BUG-041] was filed and five by the time its
  // spec was written. Both rows that the walk fix flips are P7, so without this row
  // the corpus would arbitrate the fix on only one of the two patterns the defect
  // broke. This command denied under P4 before the fix and allows after it, measured.
  // The unquoted globs EARLIER in the command are load-bearing: the text after
  // `cat VERSION` has none, so the row pins that `after` begins at the END of the
  // match. A later "fix" that scans the whole command for globs turns this row red,
  // which is the point.
  { label: 'P4 walk: glob before the reader, none after it', command: 'wc -l tests/installer/*.js lib/installer/*.mjs && echo "--- VERSION ---" && cat VERSION && echo "--- node/test runner ---" && node -e \'const p=require("./package.json");console.log(JSON.stringify(p.scripts));console.log(p.version)\'', verdict: 'allow' },

  // CONTROLS, not false positives. Both are genuine shell loops this repository's own
  // agent wrote, and P9 denies them by its own rule working correctly. They are here so
  // that a later refinement which silences either one is recognized as a RECALL
  // regression rather than a precision win. Whether P9 should deny a loop that dumps
  // nothing is a rule question, deliberately not answered by [BUG-041]. Both commands
  // are quoted from the session transcript, not retyped.
  { label: "control P9: genuine for loop over task ids", command: "cd /Users/yeison/Projects/code-conductor\nP=\"docs/superpowers/plans/2026-09-27-bug039-installer-host-owned-state.md\"\nfor id in T-100 T-101 T-102 T-103 T-104 T-105 T-106 T-107; do\n  node scripts/conductor-db.mjs record \"$P\" \"$id\" \"X\" || printf 'FAILED %s\\n' \"$id\"\ndone\nprintf 'batch_rc=%s\\n' \"$?\"", verdict: "deny" },
  { label: "control P9: genuine until loop polling a PR", command: "until [ \"$(gh pr view 32 --json reviewDecision --jq .reviewDecision)\" = \"APPROVED\" ]; do sleep 30; done; echo \"APPROVED\"", verdict: "deny" },

  // MECHANISM 2 specimens, pending [BUG-043]: quoted argv text analyzed as code.
  // Three checks, one root cause. OBF reads a backslash run inside a single-quoted
  // regex as an evasion attempt; P5 reads a backslash-escaped backtick inside a
  // double-quoted pattern as a command substitution; P9 reads a JavaScript for-of
  // inside a quoted program as a shell loop. Each denies today and is expected to
  // keep denying until that item lands, the same footing P7-1 and P7-2 stood on.
  { label: "KNOWN-FP OBF: escape run inside a single-quoted grep pattern, pending [BUG-043]", command: "grep -n -m 3 -E '\\[ \\] \\[T-[0-9]{3,}(-[A-Z0-9]+)*\\]' \"docs/superpowers/plans/2026-09-27-bug038-handoff-contract.md\"", verdict: "allow" },
  { label: "KNOWN-FP P5: escaped backtick inside a double-quoted grep pattern, pending [BUG-043]", command: "grep -n \"Components Affected:\\*\\* \\`.claude/hooks/pre-tool-use.mjs\\`\" \"AGENT-READABLE BACKLOG.md\"", verdict: "allow" },
  { label: "KNOWN-FP P9: for-of inside a quoted node program, pending [BUG-043]", command: "node -e \"\nconst t=require('fs').readFileSync('tests/fixtures/guard3-reference.sh','utf8');\nfor (const fn of ['_g3_p3_xargs_reader','_g3_p8_ls_recursive','_g3_p12_alias']) {\n  const i=t.indexOf(fn+'()');\n  const j=t.indexOf('\\n}\\n', i);\n  console.log('=== '+fn); console.log(t.slice(i, j+2));\n}\"", verdict: "allow" },

  // MASK-DESIGN rows, [BUG-043]. These two exist so the P6/P12 by-design boundary is
  // guarded by the oracle rather than by a matrix in a spec. Both read quoted content
  // ON PURPOSE, so both must keep denying after the mask lands.
  //
  // P12's row closes a real hole: alias c=cat and alias g=grep use UNQUOTED values,
  // which a mistaken mask would leave untouched, so nothing in the corpus discriminated
  // P12's classification before this row.
  { label: "MASK-DESIGN P6: quoted match-all pattern must stay readable", command: "grep -r -e '.*' \"src dir\"", verdict: "deny" },
  { label: "MASK-DESIGN P12: quoted alias value must stay readable", command: "alias t='tail -50'", verdict: "deny" },

  // MECHANISM-2 shapes, [BUG-043]. One root cause, four accidental consumers: P9 reads
  // quoted prose, quoted code and a quoted REGEX as a shell loop; OBF reads a backslash
  // run inside a quoted regex as evasion, in grep -E, perl -0pi -e and node -e hosts;
  // P5 reads an escaped backtick as a command substitution; P11 reads an English
  // sentence's period-and-space as the bash dot operator. P11 and the regex sub-shape
  // are corrections to [BUG-041]'s spec, recorded here rather than back-edited into it.
  { label: "KNOWN-FP OBF: escape run inside a perl -0pi -e substitution", command: "perl -0pi -e 's/- \\[>\\] \\[T-003-H\\]/- [X] [T-003-H]/; s/- \\[ \\] \\[T-003-I\\]/- [>] [T-003-I]/' \"docs/superpowers/plans/2026-09-25-bug037-guard3-port-and-first-ship.md\" && node scripts/conductor-db.mjs record \"docs/superpowers/plans/2026-09-25-bug037-guard3-port-and-first-ship.md\" \"T-003-H\" \"X\"; echo flipped", verdict: "allow" },
  { label: "KNOWN-FP OBF: escape run inside a quoted node -e regex literal", command: "node -e \"\nconst t=require('fs').readFileSync('docs/superpowers/plans/2026-09-25-bug037-guard3-port-and-first-ship.md','utf8');\nconst n=(t.match(/^- \\[X\\] \\[T-/gm)||[]).length;\nconst p=(t.match(/^- \\[ \\] \\[T-/gm)||[]).length;\nconst g=(t.match(/^- \\[>\\] \\[T-/gm)||[]).length;\nconst b=(t.match(/^- \\[!\\] \\[T-/gm)||[]).length;\nconsole.log('done',n,'pending',p,'in-progress',g,'failed',b);\nt.split('\\n').forEach((l,i)=>{ if(/^- \\[ \\] \\[T-/.test(l)) console.log('  '+(i+1)+': '+l.slice(0,70)); });\"", verdict: "allow" },
  { label: "KNOWN-FP P11: an English sentence period read as the dot operator", command: "node -e '\nconst fs=require(\"fs\");\nconst F=\"docs/superpowers/plans/2026-09-28-bug041-guard3-refinement.md\";\nlet t=fs.readFileSync(F,\"utf8\");\nconst anchor=\"- [ ] [T-003-E] Run the suite and record the intermediate state\";\nconst step=\"- [ ] [T-003-C2] **Tripwire repair, authorized 2026-09-28.** The T-003-E run came back 854/5 instead of 855/4. The fifth failure was `tests/installer/templates.test.js > pre-tool-use wiring > ships the front door as one byte-identical mirrored pair`. The port is not one file: BUG-037 shipped it as a mirrored pair with a byte-identity parity test so the deployed copy could never drift, and this plan then reasoned about \\\"the port\\\" as a single file. The parity test did its job; the file list did not. Apply the identical two edits to `project-template/.claude/hooks/pre-tool-use.mjs`, the slice and the comment block, restoring byte identity. No new test is added: the parity assertion IS the contract guard, which is also why T-004-A stays as written. Verify with a byte comparison of the two members before re-running.\\n\";\nconst n=t.split(anchor).length-1;\nif(n!==1){console.log(\"MISS x\"+n);process.exit(1)}\nt=t.split(anchor).join(step+anchor);\nfs.writeFileSync(F,t,\"utf8\");\nconsole.log(\"inserted T-003-C2 before T-003-E\");\n'", verdict: "allow" },
  { label: "KNOWN-FP P9: for inside a quoted regex alternation", command: "node /private/tmp/claude-501/-Users-yeison-Projects-code-conductor/f7218b10-9217-4e9b-b140-a428add61d43/scratchpad/g.mjs \"tests/fixtures/guard3-reference.sh\" \"^_g3_|_g3_scan |_G3_PRE|for pat|ids=|_g3_p\" 60", verdict: "allow" },

  // FRAGMENT QUOTE-PARITY, [BUG-041]'s named residual, resolved by [BUG-043] at zero
  // marginal cost because it shares the seam. P4 and P7 hand g3Scan a FRAGMENT that
  // starts in UNQUOTED regardless of the state it really begins in, so quotes invert and
  // an unquoted ? from a $? reads as a glob. Masking the input removes the content that
  // the inversion was misreading, so the fragment has nothing left to misread. This row
  // is the measured proof: it denied under the walk fix alone and allows under the mask.
  { label: "KNOWN-FP P7: fragment quote-parity inverts on a $? inside quotes", command: "echo \"current=$(git branch --show-current)\"; echo \"default=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||')\"; git check-ref-format --branch \"fix/bug-040-staging-convention\" >/dev/null 2>&1; echo \"refformat_rc=$?\"; git rev-parse --verify --quiet \"refs/heads/fix/bug-040-staging-convention\" >/dev/null; echo \"branch_exists_rc=$? (1 = does not exist)\"", verdict: "allow" },

  // CONSTRUCTED boundary rows, not transcript specimens. They pin the scanner exotic
  // openers and the escaped-pair branch through the mask, and each carries a real
  // unquoted glob after the quoted part so the verdict turns on the glob, not the quote.
  { label: "boundary: ansi-c opener before a pager glob (constructed)", command: "cat $'x'; less *.ts", verdict: "deny" },
  { label: "boundary: locale opener before a pager glob (constructed)", command: "cat $\"x\"; less *.ts", verdict: "deny" },
  { label: "boundary: escaped pair inside quotes then a glob (constructed)", command: "echo \"a\\\\b\"; cat *.md", verdict: "deny" },

  // ── [BUG-047] heredoc bodies ────────────────────────────────────────────────
  // Every row states TODAY's verdict, measured against both subjects. The `-> `
  // comment is the predicted verdict after the sixth scanner state lands, written
  // before either subject changed. Four specimens are verbatim from their
  // transcripts except where marked constructed.

  // Specimen 1, [BUG-041]'s session.
  { label: 'heredoc: bracketed JS body appended to a test file', verdict: 'allow', // [BUG-047] flipped
    command: "cat >> tests/installer/templates.test.js <<'JSEOF'\n  const rows = [\n    ['a', 1],\n  ];\nJSEOF\n" },

  // Specimen 2, CONSTRUCTED, not byte-faithful. The transcript records P4; this
  // rebuild carries ONE apostrophe and dies at the strip gate instead, because the
  // malformed branch fires before any pattern check. The mismatch is what exposed the
  // third denial mechanism, so the imperfect rebuild is kept and marked.
  { label: 'heredoc: commit message body, odd apostrophe (constructed)', verdict: 'allow', // [BUG-047] flipped
    command: "cat > msg.txt <<'EOF'\ndocs: approve the spec [BUG-044]\n\nGuard 3's audit found it.\nEOF\n" },

  // Specimen 2, even-apostrophe form, which is what the transcript's P4 implies.
  { label: 'heredoc: commit message body, even apostrophes', verdict: 'allow', // [BUG-047] flipped
    command: "cat > msg.txt <<'EOF'\nGuard 3's and the audit's finding [BUG-044]\nEOF\n" },

  // Specimen 3, [BUG-042]'s audit.
  { label: 'heredoc: mjs script body with regex class', verdict: 'allow', // [BUG-047] flipped
    command: "cat > probe.mjs <<'MJS'\nconst RE = /\\[(BUG)-(\\d{3,})\\]/g;\nconst n = x ?? 0;\nMJS\n" },

  // Specimen 4, [BUG-046]'s audit.
  { label: 'heredoc: mjs script body with regex class and a for-of', verdict: 'allow', // [BUG-047] flipped
    command: "cat > ceiling.mjs <<'SCRIPT'\nconst RE = /^### \\[.\\]/;\nfor (const line of lines) {}\nSCRIPT\n" },

  // The delimiter pair. Neither subject distinguishes them, because neither has a
  // heredoc state at all, so both must allow after the fix.
  { label: 'heredoc: UNQUOTED delimiter, bracket in body', verdict: 'allow', // [BUG-047] flipped
    command: 'cat > out.txt <<EOF\ntext [x] more\nEOF\n' },
  { label: 'heredoc: quoted delimiter, question mark in body', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\ntext ?x more\nEOF\n" },

  // Pattern crossings: the same lexical gap produces P5 and P9 verdicts too.
  { label: 'heredoc: command substitution in body (P5 crossing)', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\nvalue is $(date)\nEOF\n" },
  { label: 'heredoc: for-of text in body (P9 crossing)', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\nfor (const x of y) {}\nEOF\n" },

  // The third mechanism: an ODD number of quote characters trips the fail-closed
  // malformed branch DURING the strip pass, before any pattern check runs.
  { label: 'heredoc: odd apostrophe count in body (malformed gate)', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\nGuard 3's audit\nEOF\n" },
  { label: 'heredoc: even apostrophe count in body', verdict: 'allow', // -> allow
    command: "cat > out.txt <<'EOF'\nGuard 3's and the audit's finding\nEOF\n" },

  // The reader-at-command-position boundary, pinned from two directions: identical
  // bodies allow under a non-cat reader today and must keep allowing.
  { label: 'heredoc: tee instead of cat, bracket body', verdict: 'allow', // -> allow
    command: "tee out.txt <<'EOF'\ntext [x] more\nEOF\n" },
  { label: 'heredoc: python reader, bracket body', verdict: 'allow', // -> allow
    command: "python3 - > out.txt <<'PY'\nprint(\"[x]\")\nPY\n" },

  // Bodies that were never denied and must not become denied.
  { label: 'heredoc: plain prose body', verdict: 'allow', // -> allow
    command: "cat > out.txt <<'EOF'\njust some ordinary prose here\nEOF\n" },
  { label: 'heredoc: hash in body is not a comment', verdict: 'allow', // -> allow
    command: "cat > out.txt <<'EOF'\n# a comment-looking line [x]\nEOF\n" },

  // Unredirected heredoc reads zero files, so it is not a dump. Today's deny on a
  // metacharacter IS the defect. Ruled: no special case.
  { label: 'heredoc: unredirected cat, metachar body', verdict: 'allow', // [BUG-047] flipped
    command: 'cat <<EOF\n[x]\nEOF\n' },

  // P6 reads UNMASKED by design, so it fires on a grep shape inside a body. The flip
  // is deliberate: a grep pattern in written content is data, not a command.
  { label: 'heredoc: grep-matchall shape inside the body only', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\ngrep -r '' .\nEOF\n" },
  // THE FRONTIER: the same shape as real code must still deny.
  { label: 'heredoc frontier: grep-matchall as real code', verdict: 'deny', // -> deny
    command: "grep -r '' ." },

  // SCOPE, both positions: the skip is scoped to the body, never to the command.
  // These also pin that the terminator's newline stays verbatim, since a blanked
  // newline would strip the following command of its command position.
  { label: 'heredoc scope: genuine dump AFTER a heredoc write', verdict: 'deny', // -> deny
    command: "cat > out.txt <<'EOF'\nprose\nEOF\ncat *.ts" },
  { label: 'heredoc scope: genuine dump BEFORE a heredoc write', verdict: 'deny', // -> deny
    command: "cat *.ts; cat > out.txt <<'EOF'\nprose\nEOF\n" },

  // AC9: an unterminated heredoc is NOT malformed. Nothing after it is command, so
  // the premise that justifies fail-closed does not hold.
  { label: 'heredoc: unterminated, metachar body', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\n[x] body\n" },

  // THE FRONTIER for the introducer matcher: `<<<` is a here-string, NOT a heredoc.
  // A matcher accepting `<<` without excluding a third `<` flips this to allow.
  { label: 'heredoc frontier: here-string <<< with unquoted glob', verdict: 'deny', // -> deny
    command: 'cat <<< [x]' },
  { label: 'heredoc frontier: here-string <<< with quoted glob', verdict: 'allow', // -> allow
    command: 'cat <<< "[x]"' },

  // AC8 and AC2.
  { label: 'heredoc: two heredocs in one command', verdict: 'allow', // [BUG-047] flipped
    command: "cat > a.txt <<'A'\n[x]\nA\ncat > b.txt <<'B'\n[y]\nB\n" },
  { label: 'heredoc: <<- with tab-indented terminator', verdict: 'allow', // [BUG-047] flipped
    command: 'cat > out.txt <<-EOF\n\t[x] body\n\tEOF\n' },

  // AC7: the existing states win; `<<` inside quotes is ordinary text.
  { label: 'heredoc: introducer inside single quotes is not one', verdict: 'allow', // -> allow
    command: "echo 'cat <<EOF' > out.txt" },

  // The delimiter must match a whole line, never a substring.
  { label: 'heredoc: delimiter word appearing inside the body', verdict: 'allow', // [BUG-047] flipped
    command: "cat > out.txt <<'EOF'\nnot EOF really [x]\nEOF\n" },

  // The body starts after the newline, so a redirect on the introducer's own line is
  // still command text and must not be blanked.
  { label: 'heredoc: redirect after the introducer on the same line', verdict: 'allow', // [BUG-047] flipped
    command: "cat <<'EOF' > out.txt\n[x]\nEOF\n" },

  // ── [BUG-115] a reader's glob scan ends with its simple command ─────────────
  // P4 and P7 used to scan from the pager or cat to the end of the command string, so
  // a glob in a later chained command was attributed to the reader (issue #466). The
  // scan now stops at the first separator that is outside quotes, not escaped, and not
  // inside a parenthesis opened after the reader. The walk still continues past the
  // cut, so a later reader is judged on its own arguments.
  { label: 'chained read: sed range && grep glob', command: "sed -n 1,5p README.md && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: cat file && grep glob', command: "cat VERSION && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range ; grep glob', command: "sed -n 1,5p README.md ; grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range | head && grep glob', command: "sed -n 1,5p README.md | head -3 && grep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: tail && ls glob', command: 'tail -2 CHANGELOG.md && ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: cat file && ls glob', command: 'cat package.json && ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: sed range, newline, grep glob', command: "sed -n 1,5p README.md\ngrep -n 'run:' .github/workflows/*.yml", verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head || ls glob', command: 'head -3 README.md || ls docs/*.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head in the background & ls glob', command: 'head -1 f & ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: heredoc cat, then ls glob on the next line', command: 'cat <<EOF\nhello\nEOF\nls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: brace group with head && ls glob', command: '{ head -1 f; } && ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: tail piped into grep with a glob', command: 'tail -5 log | grep -l x *.md', verdict: 'allow' }, // [BUG-115] flipped
  // The depth rule must not over-extend: the ; is back at depth 0, and a ) at depth 0
  // closes a group opened before the reader.
  { label: 'chained read: head of a process substitution with a pipe ; ls glob', command: 'head -5 <(a | b); ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  { label: 'chained read: head in a subshell && ls glob', command: '(head -1 f) && ls *.md', verdict: 'allow' }, // [BUG-115] flipped
  // Controls: a glob in the reader's own simple command still denies.
  { label: 'reader scope: head glob (control)', command: 'head -5 *.md', verdict: 'deny' },
  { label: 'reader scope: sed range over a glob (control)', command: 'sed -n 1,200p src/*.ts', verdict: 'deny' },
  { label: 'reader scope: quoted && before head glob (control)', command: 'echo "a && b" && head -5 *.md', verdict: 'deny' },
  { label: 'reader scope: quoted ; inside head args', command: 'head -5 "a;b" *.md', verdict: 'deny' },
  { label: 'reader scope: escaped ; inside head args', command: 'head -5 f \\; *.md', verdict: 'deny' },
  { label: 'reader scope: escaped | inside head args', command: 'head -5 f \\| *.md', verdict: 'deny' },
  { label: 'reader scope: 2>&1 inside head args', command: 'head -5 2>&1 *.md', verdict: 'deny' },
  { label: 'reader scope: &> redirect inside tail args', command: 'tail -1 &>/dev/null *.md', verdict: 'deny' },
  { label: 'reader scope: >| redirect inside head args', command: 'head -5 >|out *.md', verdict: 'deny' },
  { label: 'reader scope: glob inside a process substitution', command: 'head -5 <(ls *.md)', verdict: 'deny' },
  { label: 'reader scope: ; inside a command substitution', command: 'head -5 $(true; ls *.md)', verdict: 'deny' },
  { label: 'reader scope: later tail with its own glob', command: 'head -1 f && tail -2 *.md', verdict: 'deny' },
  { label: 'reader scope: later cat with its own glob', command: 'head -1 f; cat *.ts', verdict: 'deny' },
  { label: 'reader scope: later sudo cat with its own glob', command: 'head -1 f && sudo cat *.ts', verdict: 'deny' },
  { label: 'reader scope: head piped into xargs cat', command: 'head -5 f | xargs cat *.ts', verdict: 'deny' },
  // A separator inside a parenthesis opened after the reader does not end its scan.
  { label: 'reader scope: | inside a process substitution before a cat glob', command: 'cat <(sort a | uniq) *.ts', verdict: 'deny' },
  { label: 'reader scope: ; inside a process substitution before a head glob', command: 'head -5 <(true; echo a) *.md', verdict: 'deny' },
  { label: 'reader scope: case pattern ) inside a process substitution before a cat glob', command: 'cat <(case x in a) true;; esac) *.ts', verdict: 'deny' },
  { label: 'reader scope: ; and a glob inside a process substitution', command: 'head -5 <(ls a; ls *.md)', verdict: 'deny' },
];

// A reader behind a word that may stand before a command, or with its name quoted or escaped [BUG-130].
// The hook alone judges these rows: the frozen reference does not know these prefixes, and changing it
// needs an owner ruling. So this table, with its expected verdicts, is their authority, as POWERSHELL is
// for the PowerShell checks. `reference: 'allow'` marks the four rows that were KNOWN-GAP rows of CORPUS.
export const PREFIXED = [
  { command: 'head -1 f; if cat *.ts; then :; fi', verdict: 'deny', id: 'P4', reference: 'allow' },
  { command: 'head -1 f && nice head *.log', verdict: 'deny', id: 'P7', reference: 'allow' },
  { command: 'head -1 f && timeout 5 cat *.ts', verdict: 'deny', id: 'P4', reference: 'allow' },
  { command: 'head -1 f; LC_ALL=C cat *.ts', verdict: 'deny', id: 'P4', reference: 'allow' },
  { command: "LC_ALL=C cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "FOO=1 head *.md", verdict: 'deny', id: 'P7' },
  { command: "if cat *.ts; then :; fi", verdict: 'deny', id: 'P4' },
  { command: "nice cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "timeout 5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "stdbuf -oL cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "setsid cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "doas cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "busybox cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "2>/dev/null cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "\\cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "'cat' *.ts", verdict: 'deny', id: 'P4' },
  { command: "\"cat\" *.ts", verdict: 'deny', id: 'P4' },
  { command: "c\\at *.ts", verdict: 'deny', id: 'P4' },
  { command: "ca't' *.ts", verdict: 'deny', id: 'P4' },
  { command: "'/bin/cat' *.ts", verdict: 'deny', id: 'P4' },
  { command: "$'cat' *.ts", verdict: 'deny', id: 'P4' },
  { command: "A=1 B=\"x y\" cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "A=$(date +%s) cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "PATH+=:x cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "nice -n 5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "nice -5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "timeout -s KILL 5 tail *.log", verdict: 'deny', id: 'P7' },
  { command: "timeout --signal=KILL 5s head *.log", verdict: 'deny', id: 'P7' },
  { command: "sudo -u root cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "/usr/bin/nice cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "nice /bin/cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "ionice -c 2 -n 7 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "taskset 0x3 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "if ! cat *.ts; then :; fi", verdict: 'deny', id: 'P4' },
  { command: "if LC_ALL=C nice cat *.ts; then :; fi", verdict: 'deny', id: 'P4' },
  { command: "env LC_ALL=C nice cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "env 'cat' *.ts", verdict: 'deny', id: 'P4' },
  { command: "command \\cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "LC_ALL=C env A=1 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "> out.txt cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "2>&1 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "</dev/null head *.ts", verdict: 'deny', id: 'P7' },
  { command: "(LC_ALL=C cat *.ts)", verdict: 'deny', id: 'P4' },
  { command: "echo a | LC_ALL=C cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "echo a\nLC_ALL=C cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "LC_ALL=C \\\ncat *.ts", verdict: 'deny', id: 'P4' },
  { command: "LC_ALL=C sed -n 1p *.ts", verdict: 'deny', id: 'P7' },
  { command: "cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "sudo cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "env A=1 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "time cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "command cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "exec cat *.ts", verdict: 'deny', id: 'P4' },
  // a reader in a substitution inside the prefix
  { command: "A=$(cat *.ts) true", verdict: 'deny', id: 'P4' },
  { command: "2>$(cat *.ts) true", verdict: 'deny', id: 'P4' },
  { command: "timeout $(head *.log) true", verdict: 'deny', id: 'P7' },
  { command: "sudo -u $(cat *.ts) id", verdict: 'deny', id: 'P4' },
  // a wrapper's long options, with and without a value
  { command: "sudo --user root cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "nice --adjustment 5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "timeout --signal KILL 5 head *.log", verdict: 'deny', id: 'P7' },
  { command: "nice -n5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "timeout --kill-after 1 --foreground 5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "timeout --sig KILL 5 cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "sudo --non-interactive cat *.ts", verdict: 'deny', id: 'P4' },
  { command: "stdbuf --output L tail *.log", verdict: 'deny', id: 'P7' },
  { command: "ionice --class 2 cat *.ts", verdict: 'deny', id: 'P4' },
  // a command that only mentions a reader, or a reader with no glob of its own
  { command: "sudo --user root grep cat *.ts", verdict: 'allow' },
  { command: "timeout --foreground 5 grep cat *.ts", verdict: 'allow' },
  { command: "echo nice cat", verdict: 'allow' },
  { command: "grep -n cat *.ts", verdict: 'allow' },
  { command: "echo nice cat *.ts", verdict: 'allow' },
  { command: "nice grep -n cat *.ts", verdict: 'allow' },
  { command: "nice grep -n 'cat' *.ts", verdict: 'allow' },
  { command: "LC_ALL=C grep -n head *.ts", verdict: 'allow' },
  { command: "timeout 5 grep cat *.ts", verdict: 'allow' },
  { command: "grep 'cat' *.ts", verdict: 'allow' },
  { command: "time grep -n 'head' *.ts", verdict: 'allow' },
  { command: "LC_ALL=C cat file.ts", verdict: 'allow' },
  { command: "LC_ALL=C ls *.ts", verdict: 'allow' },
  { command: "'cat' file.ts", verdict: 'allow' },
  { command: "'cat' '*.ts'", verdict: 'allow' },
  { command: "LC_ALL=C cat '*.ts'", verdict: 'allow' },
  { command: "if grep -q x a.txt; then y=$(date); fi", verdict: 'allow' },
  { command: "LC_ALL=C sort *.ts", verdict: 'allow' },
  { command: "A=1; ls *.ts", verdict: 'allow' },
  { command: "nice", verdict: 'allow' },
  { command: "if", verdict: 'allow' },
  { command: "timeout 5", verdict: 'allow' },
  { command: "echo '; LC_ALL=C cat *.ts'", verdict: 'allow' },
  { command: "LC_ALL=C cat a.txt && ls *.ts", verdict: 'allow' },
  { command: "NODE_ENV=test npm test", verdict: 'allow' },
  { command: "echo \"nice cat *.ts\"", verdict: 'allow' },
  { command: "if [ -f a.txt ]; then cat a.txt; fi", verdict: 'allow' },
  { command: "git commit -m 'x' -- *.ts", verdict: 'allow' },
  { command: "grep '\\cat' *.ts", verdict: 'allow' },
  { command: "echo x > cat *.ts", verdict: 'allow' },
  { command: "timeout -k 5 10 npm test -- cat *.ts", verdict: 'allow' },
];

// Rows that exist because the translation could have gone wrong in a specific way.
// The first three fail the moment anyone replaces an explicit class with \s: in
// JavaScript \s matches U+00A0 and U+2028, in the C locale [[:space:]] does not, so
// the guard would see a command separator where the authority sees an ordinary
// character. The separators are written as \u escapes so this file stays ASCII and
// the character under test cannot be lost to a copy. The last four pin the checks
// that consume a match extent, where POSIX leftmost-longest and JavaScript
// leftmost-first could have disagreed.
export const DIALECT = [
  { label: 'dialect: U+00A0 after cat is not a separator', command: 'cat *.ts', verdict: 'allow' },
  { label: 'dialect: U+2028 after cat is not a separator', command: 'cat *.ts', verdict: 'allow' },
  { label: 'dialect: U+00A0 after ls is not a separator', command: 'ls -R .', verdict: 'allow' },
  { label: 'dialect extent P4: command cat x', command: 'command cat *.ts', verdict: 'deny' },
  { label: 'dialect extent P5: env assignment then reader', command: 'env A=1 B=2 cat $(ls)', verdict: 'deny' },
  { label: 'dialect extent P6: git grep after a semicolon', command: "echo x; git grep '.*'", verdict: 'deny' },
  { label: 'dialect extent P7: path-invoked pager', command: '/usr/bin/less *.ts', verdict: 'deny' },
];

// The PowerShell checks PS1 to PS4 (FEAT-090). The Unix reference cannot judge them,
// so this corpus, with its expected verdicts, is their authority (owner ruling Q1,
// [FEAT-090]). Rows are judged with conductor_shell: "powershell". ids, when present,
// must all appear in the denial's "Pattern ids:" list.
export const POWERSHELL = [
  // the six measured rows
  { label: 'W1 Get-Content *.log', command: 'Get-Content *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'W2 gc *.ts', command: 'gc *.ts', verdict: 'deny', ids: ['PS1'] },
  { label: 'W3 type *.log', command: 'type *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'W4 Get-ChildItem -Recurse | Get-Content', command: 'Get-ChildItem -Recurse | Get-Content', verdict: 'deny', ids: ['PS2'] },
  { label: 'W5 Get-Content (Get-ChildItem -Recurse -Filter *.js)', command: 'Get-Content (Get-ChildItem -Recurse -Filter *.js)', verdict: 'deny', ids: ['PS3'] },
  { label: 'W6 powershell -Command "Get-Content *.log"', command: 'powershell -Command "Get-Content *.log"', verdict: 'deny', ids: ['PS4'] },

  // PS1: reader with a wildcard
  { label: 'GET-CONTENT *.log', command: 'GET-CONTENT *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'Gc *.ts', command: 'Gc *.ts', verdict: 'deny', ids: ['PS1'] },
  { label: '& gc *.log', command: '& gc *.log', verdict: 'deny', ids: ['PS1'] },
  { label: "Get-Content '*.log'", command: "Get-Content '*.log'", verdict: 'deny', ids: ['PS1'] },
  { label: 'Get-Content -Path "*.log"', command: 'Get-Content -Path "*.log"', verdict: 'deny', ids: ['PS1'] },
  { label: 'Get-Content *.log -TotalCount 5', command: 'Get-Content *.log -TotalCount 5', verdict: 'deny', ids: ['PS1'] },
  { label: 'Set-Location src; gc *.log', command: 'Set-Location src; gc *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'Unix form still denied: cat *.log', command: 'cat *.log', verdict: 'deny', ids: ['P4', 'PS1'] },

  // PS2: listing piped into a reader
  { label: 'Get-ChildItem *.log | Get-Content', command: 'Get-ChildItem *.log | Get-Content', verdict: 'deny', ids: ['PS2'] },
  { label: 'gci src | gc', command: 'gci src | gc', verdict: 'deny', ids: ['PS2'] },
  { label: 'dir *.ts | % { gc $_ }', command: 'dir *.ts | % { gc $_ }', verdict: 'deny', ids: ['PS2'] },
  { label: 'Get-ChildItem | ForEach-Object { Get-Content $_ }', command: 'Get-ChildItem | ForEach-Object { Get-Content $_ }', verdict: 'deny', ids: ['PS2'] },
  { label: 'Get-ChildItem *.ts | % { Write-Host $_.Name; Get-Content $_ }', command: 'Get-ChildItem *.ts | % { Write-Host $_.Name; Get-Content $_ }', verdict: 'deny', ids: ['PS2'] },
  { label: 'Get-ChildItem src -File | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName }', command: 'Get-ChildItem src -File | ForEach-Object { "== $($_.Name)"; Get-Content $_.FullName }', verdict: 'deny', ids: ['PS2'] },
  { label: 'Get-ChildItem *.ts | foreach { gc $_ }', command: 'Get-ChildItem *.ts | foreach { gc $_ }', verdict: 'deny', ids: ['PS2'] },
  { label: 'Get-ChildItem *.ts | ForEach-Object -Process { gc $_ }', command: 'Get-ChildItem *.ts | ForEach-Object -Process { gc $_ }', verdict: 'deny', ids: ['PS2'] },

  // PS3: reader over a computed listing
  { label: 'Get-Content $(gci -Recurse)', command: 'Get-Content $(gci -Recurse)', verdict: 'deny', ids: ['PS3'] },
  { label: 'gc (Resolve-Path *.md)', command: 'gc (Resolve-Path *.md)', verdict: 'deny', ids: ['PS3'] },
  { label: 'Get-Content(Get-ChildItem -Recurse)', command: 'Get-Content(Get-ChildItem -Recurse)', verdict: 'deny', ids: ['PS3'] },

  // PS4: PowerShell inside PowerShell
  { label: "pwsh -c 'gc *.log'", command: "pwsh -c 'gc *.log'", verdict: 'deny', ids: ['PS4'] },
  { label: 'powershell.exe -NoProfile -Command "Get-ChildItem -Recurse | Get-Content"', command: 'powershell.exe -NoProfile -Command "Get-ChildItem -Recurse | Get-Content"', verdict: 'deny', ids: ['PS4'] },
  { label: 'powershell -ExecutionPolicy Bypass -Command "Get-Content *.log"', command: 'powershell -ExecutionPolicy Bypass -Command "Get-Content *.log"', verdict: 'deny', ids: ['PS4'] },
  { label: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse | Get-Content"', command: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -Recurse | Get-Content"', verdict: 'deny', ids: ['PS4'] },

  // bounded forms and shapes that must stay allowed
  { label: 'Get-Content big.txt -TotalCount 100', command: 'Get-Content big.txt -TotalCount 100', verdict: 'allow' },
  { label: 'Get-Content big.txt -Head 100', command: 'Get-Content big.txt -Head 100', verdict: 'allow' },
  { label: 'Get-Content big.txt | Select-Object -First 50', command: 'Get-Content big.txt | Select-Object -First 50', verdict: 'allow' },
  { label: 'Select-String -Pattern x -Path big.txt', command: 'Select-String -Pattern x -Path big.txt', verdict: 'allow' },
  { label: "Get-Content -LiteralPath '*.log'", command: "Get-Content -LiteralPath '*.log'", verdict: 'allow' },
  { label: 'Get-Content -LiteralPath *.log', command: 'Get-Content -LiteralPath *.log', verdict: 'allow' },
  { label: "Write-Output 'gc *.log'", command: "Write-Output 'gc *.log'", verdict: 'allow' },
  { label: 'echo "Get-Content *.log"', command: 'echo "Get-Content *.log"', verdict: 'allow' },
  { label: 'Get-ChildItem -Recurse', command: 'Get-ChildItem -Recurse', verdict: 'allow' },
  { label: 'Get-ChildItem -Recurse | Select-String x', command: 'Get-ChildItem -Recurse | Select-String x', verdict: 'allow' },
  { label: 'Get-ChildItem src -Name', command: 'Get-ChildItem src -Name', verdict: 'allow' },
  { label: "Get-Content (Join-Path $d 'a.txt')", command: "Get-Content (Join-Path $d 'a.txt')", verdict: 'allow' },
  { label: "gc a.txt | ? { $_ -match 'x' }", command: "gc a.txt | ? { $_ -match 'x' }", verdict: 'allow' },
  { label: 'Test-Path node_modules\\x\\index.js', command: 'Test-Path node_modules\\x\\index.js', verdict: 'allow' },
  { label: 'Get-Content big.txt', command: 'Get-Content big.txt', verdict: 'allow' },
  { label: 'Get-ChildItem *.log', command: 'Get-ChildItem *.log', verdict: 'allow' },
  { label: 'gcc *.c -o app', command: 'gcc *.c -o app', verdict: 'allow' },
  { label: 'gcloud storage ls gs://b/*.log', command: 'gcloud storage ls gs://b/*.log', verdict: 'allow' },
  { label: 'typeperf "*" -sc 1', command: 'typeperf "*" -sc 1', verdict: 'allow' },
  { label: 'lsof -i | cat', command: 'lsof -i | cat', verdict: 'allow' },
  { label: 'dirname src/a.ts | cat', command: 'dirname src/a.ts | cat', verdict: 'allow' },
  { label: 'gci src | % { $_.Name }; gc a.txt -Head 5', command: 'gci src | % { $_.Name }; gc a.txt -Head 5', verdict: 'allow' },
  { label: '(gci src).Count; gc a.txt -Head 5', command: '(gci src).Count; gc a.txt -Head 5', verdict: 'allow' },

  // BUG-128: PowerShell quoting
  { label: 'Get-ChildItem "src\\" -Name', command: 'Get-ChildItem "src\\" -Name', verdict: 'allow' },
  { label: 'Test-Path "dist\\"', command: 'Test-Path "dist\\"', verdict: 'allow' },
  { label: 'Set-Location "C:\\Users\\me\\app\\"; git status', command: 'Set-Location "C:\\Users\\me\\app\\"; git status', verdict: 'allow' },
  { label: 'Get-ChildItem "src', command: 'Get-ChildItem "src', verdict: 'deny', malformed: true },
  { label: 'Write-Output "x` (backtick before the end)', command: 'Write-Output "x`', verdict: 'deny', malformed: true },
  { label: 'Write-Output "a`"b"', command: 'Write-Output "a`"b"', verdict: 'allow' },
  { label: 'Write-Output `"x', command: 'Write-Output `"x', verdict: 'allow' },
  { label: 'Write-Output "a""b"', command: 'Write-Output "a""b"', verdict: 'allow' },
  { label: 'Get-ChildItem "src\\"; Get-Content *.log', command: 'Get-ChildItem "src\\"; Get-Content *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'Get-ChildItem "src\\" newline Get-Content *.log', command: 'Get-ChildItem "src\\"\nGet-Content *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'cat "src\\" *.md', command: 'cat "src\\" *.md', verdict: 'deny', ids: ['P4', 'PS1'] },
  { label: "powershell -Command \"Get-ChildItem 'src\\'; gc *.log\"", command: "powershell -Command \"Get-ChildItem 'src\\'; gc *.log\"", verdict: 'deny', ids: ['PS4'] },
];

// Allow rows of CORPUS and DIALECT that turn deny under conductor_shell "powershell":
// PowerShell expands a wildcard inside quotes and treats a backslash as no escape.
// A backtick escapes and `'\''` is bash, so the last two rows end inside a string under
// PowerShell and are denied as malformed [BUG-128].
export const POWERSHELL_FLIPS = [
  { label: "cat '*.md' (quoted passes)", id: 'PS1' },
  { label: 'cat "*.ts" (quoted passes)', id: 'PS1' },
  { label: 'cat \\*.ts (escaped passes)', id: 'PS1' },
  { label: 'single-backslash-star safe', id: 'PS1' },
  { label: 'single-quote: backslash then quote', malformed: true },
  { label: 'KNOWN-FP P5: escaped backtick inside a double-quoted grep pattern, pending [BUG-043]', malformed: true },
];

// The ONE sanctioned divergence between the two subjects, recorded in
// docs/superpowers/specs/2026-09-25-bug037-guard3-port-and-first-ship-design.md.
// The authority interpolates allowlist entries raw into an ERE, so entry file.ts
// matches fileXts as well. The port escapes entries and matches them literally,
// which is the fix, and therefore denies where the authority allows. This is an
// inequality by design, not a port defect. Adding a second member to this list
// without amending the spec is what the length assertion exists to stop.
//
// The glob is load-bearing. The allowlist is consulted only after a check fires, so
// `cat fileXts` on its own is allowed by both subjects and would prove nothing. The
// trailing *.md fires P4, and the verdict then turns entirely on whether entry
// file.ts covers the fileXts token: raw ERE says yes, literal matching says no.
export const EXCEPTIONS = [
  {
    label: 'allowlist entry file.ts does not match fileXts in the port',
    command: 'cat fileXts *.md',
    allowlist: ['file.ts'],
    fixtureVerdict: 'allow',
    portVerdict: 'deny',
  },
];
