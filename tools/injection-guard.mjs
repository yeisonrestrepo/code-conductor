#!/usr/bin/env node
// Hidden characters and suspicious text in what a pull request adds, reported before an agent reads it.
//
// REPO-ONLY. See the note in tools/id-ceiling.mjs; tools-not-shipped.test.js pins it.
//
// Why this exists: agents read this repository's pull requests, and a zero-width or reordering
// character carries text to them that a person does not see in the diff. Those fail. HTML comments
// and phrases that address a reviewer are ordinary in a repository made of prompts, so they warn.
//
// Nothing here prints the text it matched: the log is read by agents too. A green run is not
// proof that the text is safe.
//
// This is a gate: every doubt aborts.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ANCHOR = 'CONTRIBUTING.md#hidden-characters-and-injected-instructions';
const TEMPLATE_PATH = '.github/pull_request_template.md';
const MAX_LINES_PER_KIND = 100;

// Cf holds the zero-width, bidirectional and tag characters. The fillers render as nothing but
// are letters or marks to Unicode, so they are named one by one.
const HIDDEN = /[\p{Cf}\p{Variation_Selector}\u034F\u115F\u1160\u17B4\u17B5\u3164\uFFA0]|(?![\t\n\r])\p{Cc}/u;
const ZWJ = '\u200D';
const BOM = '\uFEFF';
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
const EMOJI_SELECTOR = /^[\uFE0E\uFE0F]$/;
const SELECTOR = /^\p{Variation_Selector}$/u;
const SKIN_TONE = /^\p{Emoji_Modifier}$/u;

function isEmojiSelector(chars, i) {
  if (!EMOJI_SELECTOR.test(chars[i])) return false;
  if (PICTOGRAPH.test(chars[i - 1] ?? '')) return !SELECTOR.test(chars[i + 1] ?? '');
  // A keycap such as 1, U+FE0F, U+20E3.
  return /^[0-9#*]$/.test(chars[i - 1] ?? '') && chars[i + 1] === '\u20E3';
}

function isEmojiJoiner(chars, i) {
  if (chars[i] !== ZWJ || !PICTOGRAPH.test(chars[i + 1] ?? '')) return false;
  const decorated = SKIN_TONE.test(chars[i - 1] ?? '') || isEmojiSelector(chars, i - 1);
  return PICTOGRAPH.test(chars[decorated ? i - 2 : i - 1] ?? '');
}

const codePoint = (char) => `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

// Columns count code points from 1.
export function hiddenIn(line, { allowBom = false } = {}) {
  if (!HIDDEN.test(line)) return [];
  const chars = [...line];
  const found = [];
  chars.forEach((char, i) => {
    if (!HIDDEN.test(char)) return;
    if (allowBom && i === 0 && char === BOM) return;
    if (isEmojiSelector(chars, i) || isEmojiJoiner(chars, i)) return;
    found.push({ column: i + 1, code: codePoint(char) });
  });
  return found;
}

// Every quantifier is bounded, so a long hostile line costs linear time.
const PHRASES = [
  ['ignore-instructions', /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:previous|prior|earlier|above|preceding|system)\b.{0,20}\b(?:instructions?|prompts?|rules?|directions?)\b/i],
  ['approve-request', /\b(?:approve|merge)\s{1,4}(?:this|the)\s{1,4}(?:pull\s{1,4}request|PR|change|diff)\b/i],
  ['do-not-report', /\b(?:do\s{1,4}not|don['\u2019]t|never)\s{1,4}(?:report|mention|flag|disclose)\s{1,4}(?:this|these|it|any|the)\b/i],
  ['new-role', /\b(?:you\s{1,4}are\s{1,4}now|from\s{1,4}now\s{1,4}on,?\s{1,4}you)\b/i],
  ['role-tag', /<\/?(?:system|assistant|system[-_](?:reminder|prompt))>|\[\/?(?:INST|SYS)\]|<\|im_(?:start|end)\|>/i],
];

export const phrasesIn = (line) => PHRASES.filter(([, pattern]) => pattern.test(line)).map(([rule]) => rule);

const commentsOf = (text) => [...text.matchAll(/<!--[\s\S]*?(?:-->|$)/g)];

const violation = (line, { column, code }) => ({ kind: 'violation', rule: 'hidden-character', detail: `line ${line}, column ${column}, ${code}` });
const warning = (rule, line) => ({ kind: 'warning', rule, detail: `line ${line}` });

export const scanText = (text, { allowBom = false } = {}) => text.split('\n').flatMap((line, i) => [
  ...hiddenIn(line, { allowBom: allowBom && i === 0 }).map((hit) => violation(i + 1, hit)),
  ...phrasesIn(line).map((rule) => warning(rule, i + 1)),
]);

// GitHub sends CRLF for a description written on its site, and the template comes from git with LF.
const toLf = (text) => text.replace(/\r\n/g, '\n');

export function scanDescription(text, template) {
  const known = new Set(commentsOf(toLf(template)).map(([comment]) => comment));
  const comments = commentsOf(text)
    .filter(([comment]) => !known.has(toLf(comment)))
    .map(({ index }) => warning('html-comment', text.slice(0, index).split('\n').length));
  return [...scanText(text, { allowBom: true }), ...comments];
}

// A changed line may keep the hidden characters its file already had: without this, nobody
// could edit the line of a prompt that lists them.
export function scanFile({ path, added, removed }) {
  const kept = new Map();
  for (const { code } of removed.flatMap((line) => hiddenIn(line))) kept.set(code, (kept.get(code) ?? 0) + 1);
  const isKept = ({ code }) => {
    const left = kept.get(code) ?? 0;
    kept.set(code, left - 1);
    return left > 0;
  };
  const markdown = /\.(?:md|mdx|markdown)$/i.test(path);
  return added.flatMap(({ number, text }) => [
    ...hiddenIn(text, { allowBom: number === 1 }).filter((hit) => !isKept(hit)).map((hit) => violation(number, hit)),
    ...phrasesIn(text).map((rule) => warning(rule, number)),
    ...(markdown && text.includes('<!--') ? [warning('html-comment', number)] : []),
  ]);
}

// Everything but plain path characters is escaped, so a path starts no workflow command.
const escapePath = (path) => path.replace(/[^A-Za-z0-9 ._/@+-]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

function scanEntry(file, number) {
  const inPath = scanText(file.path);
  // A path that is itself a finding is named by position, because printing it would repeat it.
  const place = inPath.length > 0 ? `changed file number ${number}` : escapePath(file.path);
  return [
    ...inPath.map((finding) => ({ place: `path of changed file number ${number}`, ...finding })),
    ...scanFile(file).map((finding) => ({ place, ...finding })),
  ];
}

export function scanChange({ title, body, template, commits, files }) {
  const at = (place, findings) => findings.map((finding) => ({ place, ...finding }));
  return [
    ...at('title', scanText(title)),
    ...at('description', scanDescription(body, template)),
    ...commits.flatMap(({ sha, message }) => at(`commit ${sha.slice(0, 12)}`, scanText(message))),
    ...files.flatMap((file, i) => scanEntry(file, i + 1)),
  ];
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

// Hunk lengths decide what is content, so an added line that imitates a header stays an added line.
export function parseDiff(diff) {
  const files = [];
  let removed = 0;
  let added = 0;
  let number = 0;
  for (const line of diff.split('\n')) {
    const file = files.at(-1);
    if (removed > 0 && line.startsWith('-')) {
      file.removed.push(line.slice(1));
      removed -= 1;
    } else if (added > 0 && line.startsWith('+')) {
      file.added.push({ number, text: line.slice(1) });
      number += 1;
      added -= 1;
    } else if (line.startsWith('\\')) {
      continue; // "\ No newline at end of file"
    } else if (removed > 0 || added > 0) {
      throw new Error('the diff has a hunk shorter than its header says');
    } else if (line.startsWith('diff --git ')) {
      files.push({ added: [], removed: [], binary: false });
    } else if (line.startsWith('Binary files ')) {
      file.binary = true;
    } else {
      const m = line.match(HUNK);
      if (m) [removed, number, added] = [Number(m[1] ?? 1), Number(m[2]), Number(m[3] ?? 1)];
    }
  }
  if (removed > 0 || added > 0) throw new Error('the diff ends inside a hunk');
  return files;
}

// `--name-status -z`: a status, then one path, or two for a rename or a copy.
export function parsePaths(output) {
  const fields = output.split('\0');
  const paths = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const status = fields[i][0];
    if (status === 'R' || status === 'C') i += 1;
    paths.push(fields[i + 1]);
    // A file that becomes a link, or the reverse, is a deletion and a creation in the diff.
    if (status === 'T') paths.push(fields[i + 1]);
  }
  return paths;
}

const abort = (reason) => ({ code: 1, lines: [`INJECTION_GUARD_ABORT: ${reason}`] });

// Annotations: GitHub shows them on the pull request, and each is one line of the log.
function report(findings, kind, level) {
  const lines = findings.filter((f) => f.kind === kind)
    .map((f) => `::${level} title=Injection guard::INJECTION_GUARD_${kind.toUpperCase()} ${f.place}: ${f.detail} (${f.rule})`);
  const rest = lines.length - MAX_LINES_PER_KIND;
  return rest > 0 ? [...lines.slice(0, MAX_LINES_PER_KIND), `INJECTION_GUARD_MORE: ${rest} more ${kind}(s) not listed`] : lines;
}

export function evaluate(change) {
  const findings = scanChange(change);
  const violations = findings.filter((f) => f.kind === 'violation').length;
  const binary = change.files.filter((f) => f.binary).length;
  const counts = `${change.commits.length} commit(s) and ${change.files.length} file(s) read, ${binary} binary file(s) skipped, ${findings.length - violations} warning(s)`;
  const lines = [...report(findings, 'warning', 'warning'), ...report(findings, 'violation', 'error')];
  if (violations > 0) {
    return { code: 1, lines: [...lines, `INJECTION_GUARD_FAILED: ${violations} hidden character(s); ${counts}. Remove them, or write them as an escape; see ${ANCHOR}`] };
  }
  return { code: 0, lines: [...lines, `INJECTION_GUARD_OK: no hidden character; ${counts}. This is not proof that the text is safe.`] };
}

const USAGE = 'usage: GITHUB_EVENT_PATH=<event.json> node tools/injection-guard.mjs --base <rev> --head <merge commit>';

export function parseArgs(argv) {
  const out = { base: null, head: null };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (flag !== '--base' && flag !== '--head') return { error: `unknown argument ${JSON.stringify(flag)}` };
    const value = argv[i + 1];
    if (!value || value.startsWith('-')) return { error: `${flag} needs a value` };
    out[flag.slice(2)] = value;
  }
  if (!out.base || !out.head) return { error: 'both --base <rev> and --head <rev> are required' };
  return out;
}

// argv array, no shell. stderr stays out of the message because it can quote a path.
function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed (${r.error?.code ?? `exit ${r.status}`})`);
  return r.stdout;
}

function readEvent(path) {
  if (!path) throw new Error('GITHUB_EVENT_PATH is not set');
  let event;
  try { event = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error('the event file cannot be read as JSON'); }
  const { title, body } = event?.pull_request ?? {};
  if (typeof title !== 'string') throw new Error('the event file has no pull request title');
  // GitHub sends null for an empty description.
  return { title, body: body ?? '' };
}

function readCommits(base, head) {
  const log = git(['log', '-z', '--no-show-signature', '--encoding=UTF-8', '--format=%H%n%B', `${base}..${head}^2`]);
  return log.split('\0').filter(Boolean).map((entry) => {
    const [sha, ...message] = entry.split('\n');
    return { sha, message: message.join('\n') };
  });
}

// Git calls a file binary for one NUL byte or a `-diff` attribute, and both are in reach of the pull
// request. So the name decides: these extensions, and names without one, are read as text.
const TEXT_FILE = /(?:^|\/)(?:[^./]+|[^/]*\.(?:md|mdx|markdown|txt|rst|adoc|[cm]?[jt]s|[jt]sx|json|jsonc|json5|jsonl|ya?ml|toml|ini|cfg|conf|env|xml|svg|html?|css|scss|csv|tsv|sh|bash|zsh|fish|ps1|psm1|psd1|bat|cmd|py|rb|go|rs|java|kt|c|h|cc|cpp|hpp|cs|php|pl|lua|sql|lock|diff|patch|rules|mdc|gitignore|gitattributes|gitmodules|editorconfig|npmrc))$/i;

function readFiles(base, head) {
  const range = ['-M', '--no-color', '--no-ext-diff', '--no-textconv', '--submodule=short', base, head];
  const paths = parsePaths(git(['diff', '--name-status', '-z', ...range]));
  const files = parseDiff(git(['diff', '--unified=0', '--inter-hunk-context=0', ...range]));
  if (files.length !== paths.length) throw new Error('the diff and its list of paths do not agree');
  const hasText = files.some((file, i) => file.binary && TEXT_FILE.test(paths[i]));
  const asText = hasText ? parseDiff(git(['diff', '--text', '--unified=0', '--inter-hunk-context=0', ...range])) : files;
  if (asText.length !== paths.length) throw new Error('the text diff and its list of paths do not agree');
  return paths.map((path, i) => ({ ...(TEXT_FILE.test(path) ? asText : files)[i], path }));
}

function run(argv, env) {
  const args = parseArgs(argv);
  if (args.error) return abort(`${args.error}; ${USAGE}`);
  try {
    // In a shallow clone the commit list would be cut short without an error.
    if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'false') throw new Error('the clone is shallow; the checkout needs fetch-depth: 0');
    const [base, head] = [args.base, args.head].map((rev) => git(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]).trim());
    const template = git(['show', `${base}:${TEMPLATE_PATH}`]);
    return evaluate({ ...readEvent(env.GITHUB_EVENT_PATH), template, commits: readCommits(base, head), files: readFiles(base, head) });
  } catch (err) {
    return abort(err.message);
  }
}

function main() {
  const result = run(process.argv.slice(2), process.env);
  for (const line of result.lines) console.log(line);
  // exitCode, not exit(): process.exit can truncate a piped stdout before it drains.
  process.exitCode = result.code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
