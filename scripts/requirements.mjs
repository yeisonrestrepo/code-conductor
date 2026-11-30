// scripts/requirements.mjs
// FEAT-032: the fixed shape of the requirements document the analyst writes and /cc-spec
// consumes. `check` decides whether a document is complete, so "the Spec agent does not
// re-ask answered questions" rests on a script, not on a reading. Zero dependencies.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const REQUIREMENTS_SECTIONS = ['Problem', 'Users', 'User Stories', 'Requirements', 'Constraints', 'Similar Features', 'Open Questions'];

const TITLE = /^# Requirements: \S/;
const STORY = /^- As an? .+, I want .+, so that .+$/;
const REQUIREMENT = /^- R(\d+): \S/;
const USAGE = 'usage: requirements.mjs check <path>';

const FENCE = /^\s*```/;

// Each `## ` heading with the lines up to the next one; a `## ` line inside a ``` fence is body text.
function sections(lines) {
  const found = [];
  let fenced = false;
  for (const line of lines) {
    if (FENCE.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith('## ')) found.push({ name: line.slice(3).trim(), body: [] });
    else if (found.length) found.at(-1).body.push(line);
  }
  return found;
}

function shapeProblems(found) {
  const names = found.map((s) => s.name);
  const problems = names.filter((n) => !REQUIREMENTS_SECTIONS.includes(n)).map((n) => `section "${n}" is not part of the fixed shape`);
  for (const name of REQUIREMENTS_SECTIONS) {
    const count = names.filter((n) => n === name).length;
    if (count === 0) problems.push(`section "${name}" is missing`);
    if (count > 1) problems.push(`section "${name}" appears ${count} times`);
  }
  const present = REQUIREMENTS_SECTIONS.filter((n) => names.includes(n));
  const seen = [...present].sort((a, b) => names.indexOf(a) - names.indexOf(b));
  if (seen.join('\n') !== present.join('\n')) {
    problems.push(`sections are not in the order ${REQUIREMENTS_SECTIONS.join(', ')}`);
  }
  return problems;
}

// Only a column-0 `- ` line is a bullet; an indented one is detail under the bullet above it.
const bullets = (body) => body.filter((l) => l.startsWith('- ')).map((l) => l.trimEnd());

function storyProblems(body) {
  const list = bullets(body);
  if (!list.length) return ['section "User Stories" has no "- As a ..." bullet'];
  return list.filter((l) => !STORY.test(l)).map((l) => `user story "${l}" is not "- As a <user>, I want <goal>, so that <benefit>"`);
}

// Each well-formed R bullet is numbered against the others, so one malformed bullet is one problem, not a cascade.
function requirementProblems(body) {
  const list = bullets(body);
  if (!list.length) return ['section "Requirements" has no "- R1: ..." bullet'];
  const malformed = list.filter((l) => !REQUIREMENT.test(l)).map((l) => `requirement "${l}" is not "- R<n>: <text>"`);
  const numbered = list.filter((l) => REQUIREMENT.test(l))
    .flatMap((l, i) => (Number(REQUIREMENT.exec(l)[1]) === i + 1 ? [] : [`requirement "${l}" should be R${i + 1}`]));
  return [...malformed, ...numbered];
}

// The analyst profile allows `None.` in every section.
const isNone = (body) => body.length === 1 && body[0] === 'None.';

function bodyProblems(section) {
  const body = section.body.filter((l) => l.trim() !== '');
  if (!body.length) return [`section "${section.name}" is empty`];
  if (isNone(body.map((l) => l.trim()))) return [];
  if (section.name === 'User Stories') return storyProblems(body);
  if (section.name === 'Requirements') return requirementProblems(body);
  return [];
}

// The problems that keep the document from being complete; none means complete.
export function checkRequirements(text) {
  const lines = text.replace(/^﻿/, '').replace(/\r\n/g, '\n').split('\n');
  const first = lines.find((l) => l.trim() !== '') ?? '';
  const problems = TITLE.test(first) ? [] : ['the first line is not "# Requirements: <title>"'];
  const found = sections(lines);
  problems.push(...shapeProblems(found));
  const known = found.filter((s) => REQUIREMENTS_SECTIONS.includes(s.name));
  for (const section of known) problems.push(...bodyProblems(section));
  return problems;
}

function main([verb, path, ...rest]) {
  if (verb !== 'check' || !path || rest.length) return fail(USAGE);
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (e) { return fail(`cannot read ${path}: ${e.code ?? e.message}`); }
  const problems = checkRequirements(text);
  if (!problems.length) { process.stdout.write('REQUIREMENTS: complete\n'); return 0; }
  process.stdout.write(['REQUIREMENTS: incomplete', ...problems.map((p) => `- ${p}`)].join('\n') + '\n');
  return 1;
}

function fail(reason) {
  process.stderr.write(`requirements: ${reason}\n`);
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
