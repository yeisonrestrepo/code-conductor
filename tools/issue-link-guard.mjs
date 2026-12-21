#!/usr/bin/env node
// A pull request is linked to an issue whose id the owner minted, and its title carries that id.
//
// REPO-ONLY. See the note in tools/id-ceiling.mjs; tools-not-shipped.test.js pins it.
//
// Why this exists: CONTRIBUTING.md states the process and nothing checked it, so newcomers opened
// pull requests with no issue and somebody explained it by hand each time. Every message here is
// written for that reader: what is missing, and the next step.
//
// An id counts only when the backlog files it. Anybody can type [FEAT-999] in an issue title.
//
// This is a gate: every doubt aborts. No text of the pull request or of an issue is printed.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BACKLOG = 'AGENT-READABLE BACKLOG.md';
const MAX_LINKS = 10;
const ID = '(?:BUG|FEAT|ARCH)-\\d+(?:-[A-Z0-9]+)*';

// GitHub links nothing from a comment or from code, and the template explains itself in comments.
const visibleText = (body) => body
  .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
  .replace(/^ {0,3}(```|~~~)[\s\S]*?(?:^ {0,3}\1|$(?![\s\S]))/gm, ' ')
  .replace(/`[^`\n]*`/g, ' ');

// The forms GitHub documents: #N, owner/repo#N and the URL of the issue. Another repository's
// issue is not a link here, because its id would not be one of ours.
export function linkedIssues(body, repository) {
  const repo = repository.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const link = new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \\t]{1,4}(?:(?:${repo})?#|https://github\\.com/${repo}/issues/)(\\d{1,9})\\b`, 'gi');
  return [...new Set([...visibleText(body).matchAll(link)].map((m) => Number(m[1])))];
}

export const mintedId = (issueTitle) => issueTitle.match(new RegExp(`\\[(${ID})\\]\\s*$`))?.[1] ?? null;

export const titleIds = (title) => [...new Set([...title.matchAll(new RegExp(`\\[(${ID})\\]`, 'g'))].map((m) => m[1]))];

export const filedIds = (backlog) => new Set([...backlog.matchAll(new RegExp(`^### \\[.\\] \`\\[(${ID})\\]\``, 'gm'))].map((m) => m[1]));

const ON_MINT = 'When the issue title shows the id, add the same id to the title of this pull request: that edit runs this check again.';

// `issue` is null when the number is not an issue of this repository.
function linkProblem(number, issue, filed) {
  if (!issue) return `#${number} does not exist in this repository. Correct the number after "Closes" in the description.`;
  if (issue.isPullRequest) return `#${number} is a pull request, not an issue. Write the number of the issue after "Closes" in the description.`;
  const id = mintedId(issue.title);
  if (!id) return `Issue #${number} has no id yet. You have nothing to fix: the owner mints the id and writes it at the end of the issue title. ${ON_MINT}`;
  if (!filed.has(id)) return `Issue #${number} shows [${id}], but the owner has not filed that id in the backlog. Only the owner mints ids: do not pick one yourself, and wait for the owner. ${ON_MINT}`;
  return null;
}

function titleProblem(title, links) {
  const [id, ...others] = [...new Set(links.map(({ issue }) => mintedId(issue.title)))];
  if (others.length > 0) return `The linked issues have different ids (${[id, ...others].join(', ')}). A pull request addresses one item: split it, or keep only its own issue after "Closes".`;
  const found = titleIds(title);
  if (found.length === 1 && found[0] === id) return null;
  const wrong = found.length === 0 ? 'has no id' : 'carries another id';
  return `The title of this pull request ${wrong}. End it with exactly [${id}], the id of issue #${links[0].number}, and no other id: "fix: <summary> [${id}]".`;
}

export function findProblems({ title, links, filed }) {
  if (links.length === 0) {
    return ['This pull request is not linked to an issue. Open an issue (or find the one that exists), write "Closes #N" with its number in the description, and wait for the owner to mint its id. Do not pick an id yourself.'];
  }
  const broken = links.map(({ number, issue }) => linkProblem(number, issue, filed)).filter(Boolean);
  if (broken.length > 0) return broken;
  const wrongTitle = titleProblem(title, links);
  return wrongTitle ? [wrongTitle] : [];
}

const abort = (reason) => ({ code: 1, lines: [`ISSUE_LINK_ABORT: ${reason}`] });

export function report(problems, { repository, links }) {
  if (problems.length === 0) {
    return { code: 0, lines: [`ISSUE_LINK_OK: linked to ${links.map(({ number }) => `#${number}`).join(', ')}, and the title carries its id`] };
  }
  const guide = `https://github.com/${repository}/blob/main/CONTRIBUTING.md#how-work-enters-this-repository`;
  // Annotations: GitHub shows them on the pull request, where a newcomer looks first.
  return { code: 1, lines: problems.map((problem) => `::error title=Issue link::${problem} The steps: ${guide}`) };
}

async function readIssue(env, number) {
  const response = await fetch(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/issues/${number}`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${env.GITHUB_TOKEN}`, 'x-github-api-version': '2022-11-28' },
    // A redirect means the issue moved to another repository, so it is not one of ours.
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  if ([301, 404, 410].includes(response.status)) return null;
  if (response.status !== 200) throw new Error(`the API answered ${response.status} for #${number}; run the check again`);
  const { title, body, pull_request: pullRequest } = await response.json();
  if (typeof title !== 'string') throw new Error(`the API sent no title for #${number}`);
  return { title, body: body ?? '', isPullRequest: Boolean(pullRequest) };
}

export async function run(env) {
  const missing = ['GITHUB_API_URL', 'GITHUB_REPOSITORY', 'GITHUB_TOKEN', 'PR_NUMBER'].filter((name) => !env[name]);
  if (missing.length > 0) return abort(`${missing.join(', ')} not set`);
  try {
    const filed = filedIds(readFileSync(BACKLOG, 'utf8').replace(/\r\n/g, '\n'));
    if (filed.size === 0) throw new Error('the backlog files no id');
    // Read now and not from the event, so that running an old job again judges today's text.
    const pull = await readIssue(env, env.PR_NUMBER);
    if (!pull?.isPullRequest) throw new Error('PR_NUMBER is not a pull request');
    const numbers = linkedIssues(pull.body, env.GITHUB_REPOSITORY);
    if (numbers.length > MAX_LINKS) throw new Error(`the description closes ${numbers.length} issues; a pull request addresses one item`);
    const links = await Promise.all(numbers.map(async (number) => ({ number, issue: await readIssue(env, number) })));
    return report(findProblems({ title: pull.title, links, filed }), { repository: env.GITHUB_REPOSITORY, links });
  } catch (err) {
    return abort(err.message);
  }
}

async function main() {
  const result = await run(process.env);
  for (const line of result.lines) console.log(line);
  // exitCode, not exit(): process.exit can truncate a piped stdout before it drains.
  process.exitCode = result.code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
