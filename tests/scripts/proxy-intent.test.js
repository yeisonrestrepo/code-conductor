import { afterAll, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAST_ROUTES, PROXY_ROUTES, REPORT_MAX_BYTES, parseIntent, wrapCheck, wrapTokens } from '../../scripts/proxy-intent.mjs';

const SCRIPT = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'scripts', 'proxy-intent.mjs');

const block = ({ goal = 'Add a retry flag to the release driver', constraints = 'keep the exit codes; no new dependency', context = 'scripts/release.mjs, tests/scripts/release.test.js', route = '/cc-spec' } = {}) =>
  ['INTENT', `GOAL: ${goal}`, `CONSTRAINTS: ${constraints}`, `CONTEXT: ${context}`, `ROUTE: ${route}`, 'END INTENT'].join('\n');

const fails = (report, reason) => {
  let error;
  try { parseIntent(report); } catch (e) { error = e; }
  expect(error?.code).toBe('PROXY_INTENT_INVALID');
  expect(error.message).toMatch(reason);
};

const cli = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8' });

describe('parseIntent [FEAT-009 AC5]', () => {
  it('parses a well-formed block into its fields', () => {
    expect(parseIntent(`Restated below.\n\n${block()}\n`)).toEqual({
      goal: 'Add a retry flag to the release driver',
      constraints: ['keep the exit codes', 'no new dependency'],
      context: ['scripts/release.mjs', 'tests/scripts/release.test.js'],
      route: '/cc-spec',
      tier: 'core',
    });
  });

  it('reads none as an empty list', () => {
    const intent = parseIntent(block({ constraints: 'none', context: 'none' }));
    expect(intent.constraints).toEqual([]);
    expect(intent.context).toEqual([]);
  });

  it('accepts CRLF line endings and trailing whitespace', () => {
    expect(parseIntent(`${block().split('\n').join('  \r\n')}\r\n`).route).toBe('/cc-spec');
  });

  it('derives fast only for answer', () => {
    expect(FAST_ROUTES).toEqual(['answer']);
    expect(parseIntent(block({ route: 'answer' })).tier).toBe('fast');
  });

  it.each(PROXY_ROUTES.filter((r) => r !== 'answer'))('derives core for %s', (route) => {
    expect(parseIntent(block({ route })).tier).toBe('core');
  });

  it('routes to the ten fixed destinations', () => {
    expect(PROXY_ROUTES).toEqual(['answer', '/cc-spec', '/cc-plan', '/cc-implement', '/cc-debug', '/cc-refactor', '/cc-review', '/cc-test', '/cc-docs', '/cc-orchestrate']);
  });
});

describe('parseIntent refusals [FEAT-009 AC6]', () => {
  it('refuses a report over REPORT_MAX_BYTES', () => {
    fails(`${'x'.repeat(REPORT_MAX_BYTES)}\n${block()}`, /exceeds/);
  });

  it('refuses a report with no block', () => fails('Just prose.', /exactly one INTENT/));

  it('refuses two blocks', () => fails(`${block()}\n${block()}`, /exactly one INTENT/));

  it('refuses text after END INTENT', () => fails(`${block()}\nPS: thanks`, /last non-blank line/));

  it('refuses a missing field', () => {
    fails(block().split('\n').filter((l) => !l.startsWith('CONTEXT')).join('\n'), /four field lines/);
  });

  it('refuses fields out of order', () => {
    const lines = block().split('\n');
    [lines[1], lines[2]] = [lines[2], lines[1]];
    fails(lines.join('\n'), /expected GOAL/);
  });

  it('refuses an empty goal', () => fails(block({ goal: '' }), /GOAL is empty/));

  it('refuses a goal over 300 characters', () => fails(block({ goal: 'g'.repeat(301) }), /GOAL exceeds 300/));

  it('refuses an empty list entry', () => fails(block({ constraints: 'a; ; b' }), /CONSTRAINTS has an empty entry/));

  it('refuses more than 20 entries', () => {
    fails(block({ context: Array.from({ length: 21 }, (_, i) => `f${i}.js`).join(', ') }), /CONTEXT has more than 20/);
  });

  it.each(['/etc/passwd', 'C:/Users/x.md', 'docs/../secret.md', '..\\up.md'])('refuses the context path %s', (path) => {
    fails(block({ context: path }), /CONTEXT path/);
  });

  it('refuses a route outside PROXY_ROUTES', () => fails(block({ route: '/cc-release' }), /ROUTE/));
});

describe('proxy-intent.mjs check [FEAT-009 AC7]', () => {
  it('prints the route and tier and exits 0', () => {
    const r = cli(['check'], block({ route: 'answer' }));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('PROXY_ROUTE answer tier=fast\n');
  });

  it('exits 1 with the code on an invalid report', () => {
    const r = cli(['check'], 'no block');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^PROXY_INTENT_INVALID: /);
    expect(r.stdout).toBe('');
  });

  it('exits 2 on any other usage', () => {
    expect(cli([], block()).status).toBe(2);
    expect(cli(['check', 'extra'], block()).status).toBe(2);
  });
});

const SOURCE = [
  'The release driver now retries a failed tag push.',
  '',
  'I changed `scripts/release.mjs` so that `pushTag` runs up to three times, and a fourth failure halts with RELEASE_PUSH_FAILED.',
  'The suite in `tests/scripts/release.test.js` covers the retry, and `scripts/release.mjs` keeps its exit codes.',
  'Nothing else moved: no dependency was added, the changelog is untouched, and ORCH_HALT is still raised by the orchestrator alone.',
].join('\n');
const TOKENS = ['scripts/release.mjs', 'pushTag', 'RELEASE_PUSH_FAILED', 'tests/scripts/release.test.js', 'ORCH_HALT'];
const BODY = 'Tag push now retries three times in `scripts/release.mjs` (`pushTag`), then halts RELEASE_PUSH_FAILED.\n- Covered by `tests/scripts/release.test.js`.\n- ORCH_HALT is unchanged.';
const wrapped = (body = BODY) => `${body}\nEND REPLY\n`;

const wrapFails = (source, reply, reason) => {
  let error;
  try { wrapCheck(source, reply); } catch (e) { error = e; }
  expect(error?.code).toBe('PROXY_WRAP_INVALID');
  expect(error.message).toMatch(reason);
};

describe('wrapTokens [FEAT-009 slice 2 AC1]', () => {
  it('returns the backticked spans and error codes, deduplicated, in first-seen order', () => {
    expect(wrapTokens(SOURCE)).toEqual(TOKENS);
  });

  it('drops an empty span and reads a code inside a span once', () => {
    expect(wrapTokens('a `` b ` ` c `halts PROXY_WRAP_INVALID` then PROXY_WRAP_INVALID')).toEqual(['halts PROXY_WRAP_INVALID', 'PROXY_WRAP_INVALID']);
  });

  it('takes no token from plain prose, a lone capital word or a fenced line', () => {
    expect(wrapTokens('Plain words, HTTP and a_b.\n```\ncode\n```')).toEqual([]);
  });
});

describe('wrapCheck [FEAT-009 slice 2 AC2-AC3]', () => {
  it('accepts a shorter reply that keeps every token and returns the body and the kept count', () => {
    expect(wrapCheck(SOURCE, wrapped())).toEqual({ reply: BODY, kept: TOKENS.length });
  });

  it('accepts CRLF line ends and blank lines after END REPLY', () => {
    expect(wrapCheck(SOURCE, `${BODY.replace(/\n/g, '\r\n')}\r\nEND REPLY\r\n\r\n`).reply).toBe(BODY);
  });

  it('refuses a dropped backticked span and names it', () => {
    wrapFails(SOURCE, wrapped(BODY.replace('`pushTag`', 'the push')), /dropped 1 token: pushTag$/);
  });

  it('refuses a dropped error code and names it', () => {
    wrapFails(SOURCE, wrapped(BODY.replace('RELEASE_PUSH_FAILED', 'an error')), /dropped 1 token: RELEASE_PUSH_FAILED$/);
  });

  it('names at most five dropped tokens and counts them all', () => {
    const source = `${'abcdefg'.split('').map((c) => `\`${c}${c}${c}.mjs\``).join(' ')} and a long tail of prose`;
    wrapFails(source, wrapped('nothing kept'), /dropped 7 tokens: aaa\.mjs, bbb\.mjs, ccc\.mjs, ddd\.mjs, eee\.mjs$/);
  });

  it('refuses a reply longer than its source', () => {
    wrapFails('Done: `a.mjs`.', wrapped('It is done, at length, in `a.mjs`.'), /longer than its source/);
  });

  it.each([
    ['no END REPLY line', BODY],
    ['two END REPLY lines', `${BODY}\nEND REPLY\nEND REPLY\n`],
    ['text after END REPLY', `${BODY}\nEND REPLY\nPS: more`],
    ['an indented END REPLY', `${BODY}\n  END REPLY\n`],
  ])('refuses %s', (_name, reply) => wrapFails(SOURCE, reply, /END REPLY/));

  it('refuses an empty reply body', () => wrapFails(SOURCE, '\n\nEND REPLY\n', /empty/));

  it('refuses an oversized source or reply', () => {
    const big = 'x'.repeat(REPORT_MAX_BYTES + 1);
    wrapFails(big, wrapped(), /source exceeds/);
    wrapFails(SOURCE, wrapped(big), /reply exceeds/);
  });
});

describe('proxy-intent.mjs wrap-check [FEAT-009 slice 2 AC4]', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxy-wrap-'));
  const sourceFile = join(dir, 'source.md');
  writeFileSync(sourceFile, SOURCE);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('prints the kept count and exits 0', () => {
    const r = cli(['wrap-check', sourceFile], wrapped());
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`PROXY_WRAP_OK kept ${TOKENS.length} tokens\n`);
  });

  it('exits 1 with the code on a refusal', () => {
    const r = cli(['wrap-check', sourceFile], BODY);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^PROXY_WRAP_INVALID: /);
    expect(r.stdout).toBe('');
  });

  it('exits 1 on an unreadable source file', () => {
    const r = cli(['wrap-check', join(dir, 'missing.md')], wrapped());
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^PROXY_WRAP_INVALID: the source file cannot be read/);
  });

  it('exits 2 on bad usage', () => {
    expect(cli(['wrap-check'], wrapped()).status).toBe(2);
    expect(cli(['wrap-check', sourceFile, 'extra'], wrapped()).status).toBe(2);
    expect(cli(['wrap'], wrapped()).status).toBe(2);
  });
});

// Review finding on PR #388: a finding line holds no backticked span and no error code,
// so the wrap could lose it although Response Tags says it is never suppressed.
describe('wrapCheck keeps finding lines [FEAT-009 slice 2]', () => {
  const SECURITY = '[SECURITY] src/login.js:14 — A03: the query is built by string concatenation';
  const BUG = '[BUG] src/cart.js:88 — the total skips the last line item';
  const FINDINGS = ['The review is done and the change is safe to merge after two fixes.', `  ${SECURITY}  `, BUG, 'Everything else in the diff reads cleanly and needs no change at all.'].join('\n');

  it('adds each [SECURITY] and [BUG] line, trimmed, to the required tokens', () => {
    expect(wrapTokens(FINDINGS)).toEqual([SECURITY, BUG]);
    expect(wrapTokens(`${BUG}\n${BUG}\nsee \`a.mjs\``)).toEqual(['a.mjs', BUG]);
  });

  it('takes no token from a tag that does not start its line', () => {
    expect(wrapTokens('No [BUG] and no [SECURITY] finding.\n[BUGFIX] done')).toEqual([]);
  });

  it('accepts a rewrite that keeps both lines verbatim', () => {
    expect(wrapCheck(FINDINGS, `Two fixes needed.\n${SECURITY}\n${BUG}\nEND REPLY\n`).kept).toBe(2);
  });

  it.each([
    ['a dropped [SECURITY] line', `Two fixes needed.\n${BUG}`, /dropped 1 token: \[SECURITY\] src\/login\.js:14/],
    ['a dropped [BUG] line', `Two fixes needed.\n${SECURITY}`, /dropped 1 token: \[BUG\] src\/cart\.js:88/],
    ['a paraphrased finding', `${SECURITY}\n[BUG] src/cart.js:88 — total is wrong`, /dropped 1 token: \[BUG\]/],
  ])('refuses %s', (_name, body, reason) => wrapFails(FINDINGS, wrapped(body), reason));
});
