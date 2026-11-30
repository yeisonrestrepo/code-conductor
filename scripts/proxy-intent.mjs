// scripts/proxy-intent.mjs
// FEAT-009: parses the intent block the proxy agent ends its report with. The tier is
// derived from the route here, never claimed in the block, so the fast model cannot
// promote or demote its own request. It also checks the proxy's outbound wrap against
// its source, so the fast model can shorten the core model's text but cannot drop a
// path or an error code from it. Zero dependencies, node: builtins only, writes nothing.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PROXY_ROUTES = ['answer', '/cc-spec', '/cc-plan', '/cc-implement', '/cc-debug', '/cc-refactor', '/cc-review', '/cc-test', '/cc-docs', '/cc-orchestrate'];
export const FAST_ROUTES = ['answer'];
export const REPORT_MAX_BYTES = 65536;
export const GOAL_MAX_CHARS = 300;
const LIST_MAX = 20;
const FIELDS = ['GOAL', 'CONSTRAINTS', 'CONTEXT', 'ROUTE'];

export class IntentError extends Error {
  constructor(reason) {
    super(reason);
    this.code = 'PROXY_INTENT_INVALID';
  }
}

function readList(key, value, separator) {
  if (value === 'none') return [];
  const entries = value.split(separator).map((e) => e.trim());
  if (entries.some((e) => e === '')) throw new IntentError(`${key} has an empty entry`);
  if (entries.length > LIST_MAX) throw new IntentError(`${key} has more than ${LIST_MAX} entries`);
  return entries;
}

// A context path is a pointer into the repository, so it may not leave it.
function checkContextPath(path) {
  const parts = path.replace(/\\/g, '/').split('/');
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path) || parts.includes('..')) {
    throw new IntentError(`CONTEXT path ${path} is not a relative repository path`);
  }
}

function blockLines(report) {
  if (Buffer.byteLength(report, 'utf8') > REPORT_MAX_BYTES) throw new IntentError(`report exceeds ${REPORT_MAX_BYTES} bytes`);
  const lines = report.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd());
  const start = lines.flatMap((l, i) => (l === 'INTENT' ? [i] : []));
  const end = lines.flatMap((l, i) => (l === 'END INTENT' ? [i] : []));
  if (start.length !== 1 || end.length !== 1 || end[0] < start[0]) throw new IntentError('report needs exactly one INTENT line and one END INTENT line');
  if (lines.slice(end[0] + 1).some((l) => l !== '')) throw new IntentError('END INTENT must be the last non-blank line');
  const body = lines.slice(start[0] + 1, end[0]);
  if (body.length !== FIELDS.length) throw new IntentError('the block must hold exactly the four field lines GOAL, CONSTRAINTS, CONTEXT, ROUTE');
  return body;
}

function readFields(body) {
  return Object.fromEntries(FIELDS.map((key, i) => {
    const prefix = `${key}:`;
    if (!body[i].startsWith(prefix)) throw new IntentError(`line ${i + 1} of the block: expected ${key}`);
    return [key, body[i].slice(prefix.length).trim()];
  }));
}

export function parseIntent(report) {
  const f = readFields(blockLines(report));
  if (f.GOAL === '') throw new IntentError('GOAL is empty');
  if (f.GOAL.length > GOAL_MAX_CHARS) throw new IntentError(`GOAL exceeds ${GOAL_MAX_CHARS} characters`);
  const context = readList('CONTEXT', f.CONTEXT, ',');
  context.forEach(checkContextPath);
  if (!PROXY_ROUTES.includes(f.ROUTE)) throw new IntentError(`ROUTE ${f.ROUTE} is not one of ${PROXY_ROUTES.join(', ')}`);
  return {
    goal: f.GOAL,
    constraints: readList('CONSTRAINTS', f.CONSTRAINTS, ';'),
    context,
    route: f.ROUTE,
    tier: FAST_ROUTES.includes(f.ROUTE) ? 'fast' : 'core',
  };
}

// A backticked span, or an error code outside one: the tokens a rewrite may not lose.
const WRAP_TOKEN = /`([^`\n]*)`|\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g;
const WRAP_NAMED_MAX = 5;

export class WrapError extends Error {
  constructor(reason) {
    super(reason);
    this.code = 'PROXY_WRAP_INVALID';
  }
}

// Response Tags never suppresses these two, and a finding line may hold neither a
// backticked span nor an error code, so the whole line is a token of its own.
const FINDING_LINE = /^\[(SECURITY|BUG)\]/;

export function wrapTokens(source) {
  const tokens = [...source.matchAll(WRAP_TOKEN)].map((m) => m[1] ?? m[0]).filter((t) => t.trim() !== '');
  const findings = source.split(/\r?\n/).map((l) => l.trim()).filter((l) => FINDING_LINE.test(l));
  return [...new Set([...tokens, ...findings])];
}

function replyBody(reply) {
  const lines = reply.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd());
  const end = lines.flatMap((l, i) => (l === 'END REPLY' ? [i] : []));
  if (end.length !== 1) throw new WrapError('the reply needs exactly one END REPLY line');
  if (lines.slice(end[0] + 1).some((l) => l !== '')) throw new WrapError('END REPLY must be the last non-blank line');
  const body = lines.slice(0, end[0]).join('\n').trim();
  if (body === '') throw new WrapError('the reply is empty');
  return body;
}

export function wrapCheck(source, reply) {
  for (const [name, text] of [['source', source], ['reply', reply]]) {
    if (Buffer.byteLength(text, 'utf8') > REPORT_MAX_BYTES) throw new WrapError(`the ${name} exceeds ${REPORT_MAX_BYTES} bytes`);
  }
  const body = replyBody(reply);
  if (Buffer.byteLength(body, 'utf8') > Buffer.byteLength(source, 'utf8')) throw new WrapError('the reply is longer than its source');
  const tokens = wrapTokens(source);
  const dropped = tokens.filter((t) => !body.includes(t));
  if (dropped.length > 0) {
    throw new WrapError(`the reply dropped ${dropped.length} token${dropped.length === 1 ? '' : 's'}: ${dropped.slice(0, WRAP_NAMED_MAX).join(', ')}`);
  }
  return { reply: body, kept: tokens.length };
}

function readSource(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new WrapError('the source file cannot be read');
  }
}

const USAGE = 'usage: node proxy-intent.mjs check < report\n       node proxy-intent.mjs wrap-check <source-file> < reply\n';
const VERBS = {
  check: { args: 0, run: () => {
    const { route, tier } = parseIntent(readFileSync(0, 'utf8'));
    return `PROXY_ROUTE ${route} tier=${tier}\n`;
  } },
  'wrap-check': { args: 1, run: ([sourceFile]) => {
    const { kept } = wrapCheck(readSource(sourceFile), readFileSync(0, 'utf8'));
    return `PROXY_WRAP_OK kept ${kept} tokens\n`;
  } },
};

function main([name, ...rest]) {
  const verb = Object.hasOwn(VERBS, name ?? '') ? VERBS[name] : null;
  if (!verb || rest.length !== verb.args) {
    process.stderr.write(USAGE);
    return 2;
  }
  try {
    process.stdout.write(verb.run(rest));
    return 0;
  } catch (e) {
    if (!(e instanceof IntentError) && !(e instanceof WrapError)) throw e;
    process.stderr.write(`${e.code}: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
