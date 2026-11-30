// scripts/proxy-intent.mjs
// FEAT-009: parses the intent block the proxy agent ends its report with. The tier is
// derived from the route here, never claimed in the block, so the fast model cannot
// promote or demote its own request. Zero dependencies, node: builtins only, writes nothing.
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

function main(args) {
  if (args.length !== 1 || args[0] !== 'check') {
    process.stderr.write('usage: node proxy-intent.mjs check < report\n');
    return 2;
  }
  try {
    const { route, tier } = parseIntent(readFileSync(0, 'utf8'));
    process.stdout.write(`PROXY_ROUTE ${route} tier=${tier}\n`);
    return 0;
  } catch (e) {
    if (!(e instanceof IntentError)) throw e;
    process.stderr.write(`${e.code}: ${e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
