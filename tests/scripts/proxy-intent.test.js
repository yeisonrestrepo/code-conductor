import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAST_ROUTES, PROXY_ROUTES, REPORT_MAX_BYTES, parseIntent } from '../../scripts/proxy-intent.mjs';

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
