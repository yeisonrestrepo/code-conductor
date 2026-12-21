import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkedIssues, mintedId, titleIds, filedIds, findProblems, report } from '../../tools/issue-link-guard.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOOL = join(REPO_ROOT, 'tools', 'issue-link-guard.mjs');
const REPO = 'yeisonrestrepo/code-conductor';
const read = (...parts) => readFileSync(join(REPO_ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n');

const filed = new Set(['BUG-001', 'FEAT-002']);
const link = (number, title, isPullRequest = false) => ({ number, issue: title === null ? null : { title, isPullRequest } });
const problemsOf = (title, ...links) => findProblems({ title, links, filed });

describe('linkedIssues', () => {
  it.each([
    ['Closes #12', [12]],
    ['closes: #12', [12]],
    ['Fixes #1 and resolves #2, closed #1', [1, 2]],
    [`Fixes ${REPO}#7`, [7]],
    [`Resolves https://github.com/${REPO}/issues/8`, [8]],
    ['See #12', []],
    ['encloses #12', []],
    ['Closes #12abc', []],
    ['Closes other/repo#12', []],
    ['Closes https://github.com/other/repo/issues/12', []],
    ['Closes #<!-- issue number -->', []],
    ['<!-- Closes #12 -->', []],
    ['<!-- never closed: Closes #12', []],
    ['write `Closes #12` there', []],
    ['```\nCloses #12\n```\nCloses #3', [3]],
    ['```\nCloses #12', []],
  ])('%j', (body, expected) => {
    expect(linkedIssues(body, REPO)).toEqual(expected);
  });

  it('reads the repository name as text, not as a pattern', () => {
    expect(linkedIssues('Closes o/a+b.c#5', 'o/a+b.c')).toEqual([5]);
    expect(linkedIssues('Closes o/aab.c#5', 'o/a+b.c')).toEqual([]);
    expect(linkedIssues('Closes o/a\\d#5', 'o/a\\d')).toEqual([5]);
  });

  it('finds no link in the untouched template', () => {
    expect(linkedIssues(read('.github', 'pull_request_template.md'), REPO)).toEqual([]);
  });
});

describe('ids', () => {
  it('reads the minted id at the end of an issue title only', () => {
    expect(mintedId('fix: a thing [BUG-001]')).toBe('BUG-001');
    expect(mintedId('a slice [ARCH-008-S1] ')).toBe('ARCH-008-S1');
    expect(mintedId('docs: flip [BUG-001] to done')).toBeNull();
    expect(mintedId('fix: a thing BUG-001')).toBeNull();
  });

  it('reads every id of a pull request title, once each', () => {
    expect(titleIds('fix: x [BUG-001] [FEAT-002] [BUG-001]')).toEqual(['BUG-001', 'FEAT-002']);
    expect(titleIds('test: rows BUG-120 left [WIP]')).toEqual([]);
  });

  it('reads filed ids from the backlog of this repository', () => {
    const ids = filedIds(read('AGENT-READABLE BACKLOG.md'));
    expect(ids.has('FEAT-093')).toBe(true);
    expect(ids.has('FEAT-999')).toBe(false);
  });
});

describe('each row of the table in issue #587', () => {
  it('no closing reference: open an issue, link it, wait for the id', () => {
    const [problem, ...rest] = problemsOf('fix: x [BUG-001]');
    expect(rest).toEqual([]);
    for (const step of ['Open an issue', '"Closes #N"', 'wait for the owner to mint', 'Do not pick an id yourself']) expect(problem).toContain(step);
  });

  it('a number that does not exist, or is a pull request: says which', () => {
    expect(problemsOf('fix: x', link(404, null))).toEqual([expect.stringContaining('#404 does not exist')]);
    expect(problemsOf('fix: x', link(5, 'fix: y [BUG-001]', true))).toEqual([expect.stringContaining('#5 is a pull request, not an issue')]);
  });

  it('an issue with no id: nothing to do but wait, and what to do after', () => {
    const [problem] = problemsOf('fix: x', link(5, 'bug: y'));
    expect(problem).toContain('Issue #5 has no id yet. You have nothing to fix');
    expect(problem).toContain('add the same id to the title of this pull request: that edit runs this check again');
  });

  it('an id the owner never filed does not count', () => {
    expect(problemsOf('fix: x [FEAT-999]', link(5, 'feat: y [FEAT-999]'))).toEqual([expect.stringContaining('shows [FEAT-999], but the owner has not filed')]);
  });

  it.each([
    ['no id', 'fix: x', 'has no id'],
    ['another id', 'fix: x [FEAT-002]', 'carries another id'],
    ['the id and another', 'fix: x [BUG-001] [FEAT-002]', 'carries another id'],
  ])('a title with %s: names the exact id', (_label, title, message) => {
    const [problem, ...rest] = problemsOf(title, link(5, 'bug: y [BUG-001]'));
    expect(rest).toEqual([]);
    expect(problem).toContain(message);
    expect(problem).toContain('End it with exactly [BUG-001], the id of issue #5');
  });

  it('the same id in both: passes', () => {
    expect(problemsOf('fix: x [BUG-001]', link(5, 'bug: y [BUG-001]'))).toEqual([]);
  });
});

describe('several linked issues', () => {
  it('passes when they share one id', () => {
    expect(problemsOf('feat: x [FEAT-002]', link(5, 'a [FEAT-002]'), link(6, 'b [FEAT-002]'))).toEqual([]);
  });

  it('asks to split when the ids differ', () => {
    expect(problemsOf('feat: x [FEAT-002]', link(5, 'a [FEAT-002]'), link(6, 'b [BUG-001]'))).toEqual([expect.stringContaining('different ids (FEAT-002, BUG-001)')]);
  });

  it('reports every broken link at once', () => {
    expect(problemsOf('feat: x', link(5, null), link(6, 'b'))).toHaveLength(2);
  });
});

describe('report', () => {
  it('ends every failure with the link to the steps, one annotation each', () => {
    const { code, lines } = report(['One.', 'Two.'], { repository: REPO, links: [] });
    expect(code).toBe(1);
    expect(lines).toEqual(['One.', 'Two.'].map((p) => `::error title=Issue link::${p} The steps: https://github.com/${REPO}/blob/main/CONTRIBUTING.md#how-work-enters-this-repository`));
  });
});

describe('the CLI, against a local API', () => {
  const ITEMS = {
    1: { title: 'zebra ::error:: [FEAT-093]', body: 'Closes #10', pull_request: {} },
    2: { title: 'zebra', body: null, pull_request: {} },
    3: { title: 'zebra', body: 'Closes #11', pull_request: {} },
    4: { title: 'zebra', body: 'Closes #12', pull_request: {} },
    5: { title: 'zebra', body: 'Closes #13', pull_request: {} },
    6: { title: 'zebra', body: Array.from({ length: 11 }, (_, i) => `Closes #${100 + i}`).join('\n'), pull_request: {} },
    10: { title: 'ci: zebra [FEAT-093]', body: '' },
    11: { title: 'zebra $(exit 3)', body: '' },
  };
  let server;
  let api;
  const seen = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      seen.push({ method: request.method, auth: request.headers.authorization });
      const number = request.url.match(/^\/repos\/yeisonrestrepo\/code-conductor\/issues\/(\d+)$/)?.[1];
      if (number === '12') { response.writeHead(301, { location: '/elsewhere' }).end(); return; }
      if (number === '13') { response.writeHead(503).end(); return; }
      response.writeHead(ITEMS[number] ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(ITEMS[number] ?? {}));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    api = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  const runTool = (number, over = {}) => new Promise((done) => {
    const env = { ...process.env, GITHUB_API_URL: api, GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: 'read-only', PR_NUMBER: String(number), ...over };
    execFile(process.execPath, [TOOL], { cwd: REPO_ROOT, env }, (err, stdout) => done({ status: err?.code ?? 0, stdout }));
  });

  it('passes a linked pull request, and only reads', async () => {
    expect(await runTool(1)).toEqual({ status: 0, stdout: 'ISSUE_LINK_OK: linked to #10, and the title carries its id\n' });
    expect(new Set(seen.map((r) => r.method))).toEqual(new Set(['GET']));
    expect(seen[0].auth).toBe('Bearer read-only');
  });

  it.each([
    [2, 'is not linked to an issue'],
    [3, 'Issue #11 has no id yet'],
    [4, '#12 does not exist in this repository'],
    [5, 'ISSUE_LINK_ABORT: the API answered 503 for #13; run the check again'],
    [6, 'ISSUE_LINK_ABORT: the description closes 11 issues'],
    [10, 'ISSUE_LINK_ABORT: PR_NUMBER is not a pull request'],
  ])('fails pull request %i, and never prints its text', async (number, message) => {
    const { status, stdout } = await runTool(number);
    expect(status).toBe(1);
    expect(stdout).toContain(message);
    expect(stdout).not.toMatch(/zebra|exit 3/);
  });

  it('aborts without its environment, naming what is missing', async () => {
    const { status, stdout } = await runTool(1, { GITHUB_TOKEN: '' });
    expect(status).toBe(1);
    expect(stdout).toBe('ISSUE_LINK_ABORT: GITHUB_TOKEN not set\n');
  });
});

describe('the workflow', () => {
  const workflow = () => read('.github', 'workflows', 'issue-link-guard.yml');

  it('triggers on pull_request_target only, on main, also when the text is edited', () => {
    expect(workflow()).toMatch(/^on:\n  pull_request_target:\n    branches: \[main\]\n(?:    #.*\n)*    types: \[opened, synchronize, reopened, edited\]\n/m);
    expect(workflow()).not.toMatch(/^\s+(push|pull_request|issues|workflow_dispatch|schedule|workflow_run):$/m);
  });

  it('has a token that only reads', () => {
    expect(workflow()).toMatch(/^permissions:\n  contents: read\n  issues: read\n  pull-requests: read\n\njobs:/m);
    expect(workflow().match(/permissions:/g)).toHaveLength(1);
    expect(workflow()).not.toMatch(/: write|secrets\./);
    expect(workflow()).toContain('persist-credentials: false');
  });

  it('checks out main and nothing of the pull request', () => {
    expect(workflow().match(/^\s+ref: .+$/gm)).toEqual(['          ref: main']);
    expect(workflow()).not.toMatch(/refs\/pull|head\.sha|allow-unsafe-pr-checkout|git fetch|\bnpm\b/);
    expect(workflow().match(/^\s+run: .+$/gm)).toEqual(['        run: node tools/issue-link-guard.mjs']);
  });

  it('has the exemptions and the pinned actions of records-guard.yml', () => {
    const lines = (text, pattern) => text.match(pattern);
    const records = read('.github', 'workflows', 'records-guard.yml');
    for (const pattern of [/^    if: .+$/gm, /uses: .+$/gm]) expect(lines(workflow(), pattern)).toEqual(lines(records, pattern));
  });
});

describe('CONTRIBUTING and the template explain the same steps in the same order', () => {
  const steps = (text) => [...text.matchAll(/^\s*\d\. \*\*(.+?)\*\*/gm)].map((m) => m[1]);
  const EXPECTED = ['Issue.', 'Id from the owner.', '`Closes #N` in the description.', 'Id in the title.'];

  it.each([['CONTRIBUTING.md', ['CONTRIBUTING.md']], ['the template', ['.github', 'pull_request_template.md']]])('%s', (_label, path) => {
    expect(steps(read(...path)).filter((step) => EXPECTED.includes(step))).toEqual(EXPECTED);
  });
});
