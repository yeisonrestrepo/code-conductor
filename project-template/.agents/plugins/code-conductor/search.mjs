#!/usr/bin/env node
// code-conductor search server for the Antigravity CLI (agy), FEAT-097.
// agy has no search tool, so a band agent without a shell could only read files one by one. This is
// an MCP server over stdio with two read-only tools, grep and glob, over the project's own files.
import { spawn, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// The plugin sits at <project>/.agents/plugins/code-conductor/.
const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), '..', '..', '..');
const MATCH_FLAG = '--match';
const MAX_RESULTS = 200;
const MAX_LINE = 300;
const MAX_GLOB = 1000;
const MAX_FILE_BYTES = 1024 * 1024;
// Files are matched in batches of about this size, each with the time limit below. A plain pattern takes a
// moment a batch, so only a runaway one reaches the limit, on a busy machine too.
const BATCH_CHARS = 2 * 1024 * 1024;
const PATTERN_TIMEOUT_MS = 5000;
const GIT_TIMEOUT_MS = 30000;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

const SKIPPED_DIRS = new Set(['node_modules', '.git']);
// Guard 4 keeps these from Read, so a search does not return them either.
const isSkipped = (rel) => rel.split('/').some((part) => SKIPPED_DIRS.has(part.toLowerCase())) || /(?:^|\/)\.claude\/\.flow-events\.jsonl/i.test(rel);

function walk(dir, prefix, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${prefix}${entry.name}`;
    if (isSkipped(rel)) continue;
    if (entry.isDirectory()) walk(join(dir, entry.name), `${rel}/`, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

// Tracked files, plus untracked ones git does not ignore. Outside a git repository, every file.
function projectFiles() {
  const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, windowsHide: true });
  const files = git.status === 0 ? [...new Set(git.stdout.split('\0').filter(Boolean))].filter((rel) => !isSkipped(rel)) : walk(ROOT, '', []);
  return files.sort();
}

// `**/` spans zero or more folders, `**` any depth, `*` and `?` stay inside one name, `{a,b}` is a choice.
// Returns the choices of the whole glob: each is a list of tokens, and a token that is a list is a nested choice.
function parseGlob(glob) {
  if (glob.length > MAX_GLOB) throw new Error(`the glob is over ${MAX_GLOB} characters`);
  const root = [[]];
  const open = [root];
  for (const [token] of glob.matchAll(/\*\*\/|\*\*|[^]/g)) {
    const choices = open.at(-1);
    const nested = open.length > 1;
    if (token === '{') {
      const inner = [[]];
      choices.at(-1).push(inner);
      open.push(inner);
    } else if (token === '}' && nested) open.pop();
    else if (token === ',' && nested) choices.push([]);
    else choices.at(-1).push(token);
  }
  if (open.length > 1) throw new Error(`glob "${glob}" has an unclosed {`);
  return root;
}

// Every position a token can end at, from every position it can start at.
function step(token, text, starts) {
  if (starts.size === 0) return starts;
  if (Array.isArray(token)) return endsOf(token, text, starts);
  const ends = new Set();
  if (token === '**' || token === '**/') {
    const first = Math.min(...starts);
    if (token === '**/') for (const at of starts) ends.add(at);
    for (let at = first; at <= text.length; at += 1) if (token === '**' || (at > first && text[at - 1] === '/')) ends.add(at);
    return ends;
  }
  for (const start of starts) {
    if (token === '*') {
      let at = start;
      while (!ends.has(at)) {
        ends.add(at);
        if (at < text.length && text[at] !== '/') at += 1;
      }
    } else if (start < text.length && (token === '?' ? text[start] !== '/' : text[start] === token)) ends.add(start + 1);
  }
  return ends;
}

const endsOf = (choices, text, starts) => new Set(choices.flatMap((tokens) => [...tokens.reduce((at, token) => step(token, text, at), starts)]));

// Not a RegExp: one made from a glob such as `{**,**}{**,**}...` backtracks for hours, and with enough choices V8 does
// not stop it at the time limit below either (BUG-137). Here all positions advance together, so nothing backtracks.
function globMatcher(glob) {
  const choices = parseGlob(glob);
  return (text) => endsOf(choices, text, new Set([0])).has(text.length);
}

// A glob without a slash matches a file name in any folder, as in ripgrep.
const globFilter = (glob) => globMatcher(glob.includes('/') ? glob.replace(/^\.?\//, '') : `**/${glob}`);

// Only filters the project's own list, so a path outside the project matches nothing.
function under(path) {
  let rel = path.replace(/\\/g, '/');
  const root = ROOT.replace(/\\/g, '/');
  if (rel.toLowerCase().startsWith(`${root.toLowerCase()}/`) || rel.toLowerCase() === root.toLowerCase()) rel = rel.slice(root.length + 1);
  rel = rel.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  return rel === '' || rel === '.' ? () => true : (file) => file === rel || file.startsWith(`${rel}/`);
}

function select({ path, glob }) {
  const inPath = under(path ?? '');
  const byGlob = glob === undefined ? null : globFilter(glob);
  const files = projectFiles().filter(inPath);
  if (!byGlob) return files;
  // One file takes milliseconds at worst, but a long glob over many files adds up.
  const until = Date.now() + PATTERN_TIMEOUT_MS;
  return files.filter((file) => {
    if (Date.now() > until) throw new Error(`the glob ran over ${PATTERN_TIMEOUT_MS} ms; simplify it or narrow path`);
    return byGlob(file);
  });
}

// The text of a regular file, or null for a link, a large file, a binary or one that is gone.
function readText(rel) {
  try {
    const stat = lstatSync(join(ROOT, rel));
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const buffer = readFileSync(join(ROOT, rel));
    return buffer.includes(0) ? null : buffer.toString('utf8');
  } catch { return null; }
}

// The pattern comes from a model, and one with nested repeats can run for hours. Only ending the process stops every
// such pattern: V8 does not interrupt some of them, so neither vm's time limit nor a worker does (#608).
// This is that process. It writes one JSON value a line: a file's name before it is read, [file, line, text] for a
// match, and null when the time limit starts again.
function matchFiles() {
  const { pattern, flags, files } = JSON.parse(readFileSync(0, 'utf8'));
  const re = new RegExp(pattern, flags);
  const say = (value) => writeSync(1, `${JSON.stringify(value)}\n`);
  let size = 0;
  say(null);
  for (const rel of files) {
    const text = readText(rel);
    if (text === null) continue;
    say(rel);
    text.split(/\r?\n/).forEach((line, i) => { if (re.test(line)) say([rel, i + 1, line.slice(0, MAX_LINE)]); });
    size += text.length;
    if (size < BATCH_CHARS) continue;
    say(null);
    size = 0;
  }
}

// Runs matchFiles in its own process and resolves to its rows, at most one more than are shown.
function matchInChild(job) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [SELF, MATCH_FLAG], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const rows = [];
    let at = '';
    let timer;
    const finish = (settle, value) => {
      clearTimeout(timer);
      child.kill('SIGKILL');
      settle(value);
    };
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish(fail, new Error(`the pattern ran over ${PATTERN_TIMEOUT_MS} ms (at ${at}); simplify it or narrow path or glob`)), PATTERN_TIMEOUT_MS);
    };
    restart();
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (rows.length > MAX_RESULTS) return;
      const value = JSON.parse(line);
      if (value === null) restart();
      else if (typeof value === 'string') at = value;
      else rows.push(value.join(':'));
      if (rows.length > MAX_RESULTS) finish(done, rows);
    }).on('close', () => {
      // The output can end just before the exit code is known.
      if (child.exitCode === null && child.signalCode === null) child.once('exit', settleByCode);
      else settleByCode(child.exitCode);
    });
    const settleByCode = (code) => (code === 0 ? finish(done, rows) : finish(fail, new Error('the search stopped before it finished')));
    child.on('error', (e) => finish(fail, new Error(`the search could not start (${e.code})`)));
    child.stdin.on('error', () => {}); // the exit code reports a child that died early
    child.stdin.end(JSON.stringify(job));
  });
}

const report = (rows, empty) => {
  if (rows.length === 0) return empty;
  const shown = rows.slice(0, MAX_RESULTS);
  return rows.length > MAX_RESULTS ? [...shown, `(more than ${MAX_RESULTS} results; narrow the search)`].join('\n') : shown.join('\n');
};

async function grep({ pattern, path, glob, ignoreCase }) {
  const flags = ignoreCase ? 'i' : '';
  new RegExp(pattern, flags); // a bad pattern is reported before a process starts
  return report(await matchInChild({ pattern, flags, files: select({ path, glob }) }), 'no matches');
}

const TOOLS = {
  grep: {
    run: grep,
    description: 'Search the text of the project files with a JavaScript regular expression. Returns file:line:text.',
    properties: {
      pattern: { type: 'string', description: 'JavaScript regular expression, matched line by line' },
      path: { type: 'string', description: 'Only search this file or folder, relative to the project' },
      glob: { type: 'string', description: 'Only search files that match, for example **/*.ts' },
      ignoreCase: { type: 'boolean' },
    },
  },
  glob: {
    run: ({ pattern, path }) => report(select({ path, glob: pattern }), 'no files'),
    description: 'List the project files whose path matches a glob, for example src/**/*.ts.',
    properties: {
      pattern: { type: 'string', description: 'Glob; without a slash it matches the file name in any folder' },
      path: { type: 'string', description: 'Only list files in this folder, relative to the project' },
    },
  },
};

const listed = Object.entries(TOOLS).map(([name, { description, properties }]) => ({
  name, description, inputSchema: { type: 'object', properties, required: ['pattern'] }, annotations: { readOnlyHint: true },
}));

function checkArgs(name, args) {
  if (!args || typeof args.pattern !== 'string' || args.pattern === '') throw new Error('"pattern" must be a non-empty string');
  for (const [key, value] of Object.entries(args)) {
    if (key === 'toolSummary') continue;
    const want = TOOLS[name].properties[key]?.type;
    if (!want) throw new Error(`${name} has no argument "${key}"`);
    if (typeof value !== want) throw new Error(`"${key}" must be a ${want}`);
  }
}

async function callTool({ name, arguments: args } = {}) {
  try {
    if (!Object.hasOwn(TOOLS, name)) throw new Error(`unknown tool "${name}"`);
    checkArgs(name, args);
    return { content: [{ type: 'text', text: await TOOLS[name].run(args) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: e.message }] };
  }
}

const METHODS = {
  initialize: (params) => ({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'code-conductor-search', version: '1.0.0' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: listed }),
  'tools/call': callTool,
};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

async function answer(line) {
  if (line.trim() === '') return;
  let request;
  try { request = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'the line is not JSON' } }); }
  if (request?.id === undefined || request.id === null) return; // a notification takes no answer
  if (!Object.hasOwn(METHODS, request.method)) return send({ id: request.id, error: { code: -32601, message: `unknown method ${request.method}` } });
  send({ id: request.id, result: await METHODS[request.method](request.params) });
}

// One call at a time, answered in the order they came.
function serve() {
  let last = Promise.resolve();
  createInterface({ input: process.stdin }).on('line', (line) => { last = last.then(() => answer(line)); });
}

if (process.argv[2] === MATCH_FLAG) matchFiles();
else serve();
