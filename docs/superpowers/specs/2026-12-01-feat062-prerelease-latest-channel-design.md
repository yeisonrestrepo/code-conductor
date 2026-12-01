# FEAT-062 follow-up: the prerelease publish check accepts channel "latest" or a repeated --tag

**Item:** `[FEAT-062]` (issue #346, reported by the automated security review of #345). Pillar 5: infrastructure,
ecosystem and QA.

## Problem

`latestRisk` (`scripts/release.mjs:313`) accepts an `npm publish` prerelease step as soon as some `--tag {channel}` or
`--tag <channel>` is present, and the channel pattern (`:330`) allows the value `latest`. Two kinds of profile pass
validation even though the prerelease would still move npm's `latest` dist-tag:

- `["npm","publish","--tag","{channel}","--tag","latest"]`: npm honours the last `--tag`, and `--tag=` forms the same.
- `prerelease.publish.channel: "latest"`.

Reproduced on `main`: both are accepted. That breaks FEAT-062's guarantee that a prerelease never becomes "latest".

## Solution

1. `checkPrerelease` refuses `prerelease.publish.channel` equal to `latest` with
   `prerelease.publish.channel: must not be latest, which would make a prerelease the latest release`.
2. `latestRisk` refuses an `npm publish` step that carries more than one `--tag` or `--tag=` argument with
   `prerelease.publish.argv: npm publish must carry exactly one --tag`. The existing missing-tag reason is kept.

Both refusals are `RELEASE_PROFILE_INVALID`, like every other profile check.

## Choices made

1. **`latest` only, compared exactly.** npm dist-tags are case-sensitive, so `Latest` is a different tag and moves
   nothing. The check applies to every prerelease channel, `gh` steps included: the publish confirmation prints the
   channel, and `PUBLISH-CHANNEL latest` would misstate where a prerelease goes.
2. **Count, don't parse order.** Any second `--tag`, whatever its value, is refused. That keeps the rule readable and
   independent of how npm resolves duplicates.
3. **The stable `publish` step is untouched.** It is meant to move `latest`.

## Acceptance criteria

1. Channel `latest` is refused with the reason above. Channel `latest2` and channel `Latest` are accepted.
2. `npm publish --tag {channel} --tag latest`, `npm publish --tag=next --tag=latest` and
   `npm publish --tag next --tag=next` are refused with the exactly-one reason.
3. Every profile the `[E1]`/`[E4]` tables accept today is still accepted.

## Out of scope

- `gh release create` (its `--latest` checks already exist), the stable publish step, and the version schemes.
- The CHANGELOG and the backlog: owner-side records.

## Files

- `scripts/release.mjs`: `latestRisk`, `checkPrerelease`.
- `tests/scripts/release.test.js`: the `[E1]` INVALID and `[E4]` RISKY tables.

## Open questions

None.
