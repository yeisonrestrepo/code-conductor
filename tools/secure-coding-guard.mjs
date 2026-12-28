#!/usr/bin/env node
// The secure coding rules a machine can decide, over every tracked script and workflow.
//
// REPO-ONLY. See the note in tools/id-ceiling.mjs; tools-not-shipped.test.js pins it.
//
// Why this exists: CONTRIBUTING.md#secure-coding names the rules, and a rule nobody checks is
// advice. JavaScript is parsed, so a comment or a string never matches. The parser is the one
// vitest already re-exports, so this adds no dependency; it does need `npm ci`.
//
// What it does not see: code inside a string (`node -e`, `bash -c`), an option object built
// before the call, the AsyncFunction constructor, a value that reaches a shell another way.
// A green run is not proof that the code is safe.
//
// This is a gate: every doubt aborts.

import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vitest/node';

const ANCHOR = 'CONTRIBUTING.md#secure-coding';
export const RULES = Object.freeze([
  'no-eval', 'no-exec-string', 'no-shell-option', 'shell-strict-mode',
  'no-expression-in-run', 'workflow-permissions', 'no-privileged-pr-code',
]);

// Reviewed exceptions. `count` is exact: one more violation in the file fails, and one fewer
// fails too, so the list only shrinks. A new entry needs a reason a reviewer accepts.
const FAILS_OPEN = 'a hook that must exit 0 whatever happens, or it would block the prompt of the user';
const LITERAL_MATRIX = 'the value comes from the literal matrix of the same file, never from the event';
const HARNESS_SHELL = 'runs the hook command through a shell on purpose, because that is how the harness runs it';
export const EXCEPTIONS = Object.freeze([
  { file: 'lib/installer/frontend-skills.mjs', rule: 'no-shell-option', count: 1, reason: 'Windows starts npx.cmd only through cmd.exe; the line holds pinned literals and quoted folders' },
  { file: 'lib/installer/plugins.mjs', rule: 'no-shell-option', count: 1, reason: 'Windows starts claude.cmd only through cmd.exe; the line holds only literals' },
  { file: 'tests/hooks/shell-hook.test.js', rule: 'no-shell-option', count: 1, reason: HARNESS_SHELL },
  { file: 'tests/unit/codex-live-harness.test.js', rule: 'no-shell-option', count: 1, reason: HARNESS_SHELL },
  { file: 'tests/live/codex/harness.mjs', rule: 'no-shell-option', count: 4, reason: 'Windows starts codex.cmd only through cmd.exe; the live suite writes its own arguments' },
  { file: 'tests/installer/smoke.test.js', rule: 'no-exec-string', count: 1, reason: 'Windows starts npm.cmd only through a shell; the one value is a temporary folder the test made' },
  { file: '.claude/hooks/context-guard.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: '.claude/hooks/post-compact.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: 'global/hooks/verbosity-remind.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: 'project-template/.claude/hooks/context-guard.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: 'project-template/.claude/hooks/post-compact.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: 'project-template/.claude/hooks/verbosity-remind.sh', rule: 'shell-strict-mode', count: 1, reason: FAILS_OPEN },
  { file: '.github/workflows/test.yml', rule: 'no-expression-in-run', count: 2, reason: LITERAL_MATRIX },
  { file: '.github/workflows/publish.yml', rule: 'no-expression-in-run', count: 1, reason: 'a release tag, which only the owner can create; to move to env in its own change' },
]);

// --- JavaScript and TypeScript ---

const SCRIPT = /\.([cm]?[jt]s|[jt]sx)$/;
const GLOBALS = new Set(['globalThis', 'global', 'window', 'self']);
const EXEC = new Set(['exec', 'execSync']);
const CHILD_PROCESS = /^(node:)?child_process$/;

const isNode = (value) => value !== null && typeof value === 'object' && typeof value.type === 'string';

function* nodesOf(root) {
  const queue = [{ node: root, parent: null }];
  while (queue.length > 0) {
    const entry = queue.pop();
    yield entry;
    for (const value of Object.values(entry.node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (isNode(child)) queue.push({ node: child, parent: entry.node });
      }
    }
  }
}

// The name of a member or key: `a.b`, `a['b']`, `{ b: 1 }`, `{ 'b': 1 }`. Null when computed.
function keyName(key, computed) {
  if (key.type === 'Literal') return String(key.value);
  return key.type === 'Identifier' && !computed ? key.name : null;
}
const memberName = (node) => (node.type === 'MemberExpression' ? keyName(node.property, node.computed) : null);
const isGlobalMember = (node, name) => memberName(node) === name && GLOBALS.has(node.object.name);

// An identifier that names a key, not a variable: `o.eval`, `{ eval: 1 }`, `class { eval() {} }`.
const isKeyOnly = (node, parent) => (parent?.type === 'MemberExpression' ? parent.property === node : parent?.key === node)
  && !parent.computed && !parent.shorthand;

function isEval(node, parent) {
  if (isGlobalMember(node, 'eval')) return true;
  return node.type === 'Identifier' && node.name === 'eval' && !isKeyOnly(node, parent);
}

function isFunctionConstructor(node) {
  if (node.type !== 'NewExpression' && node.type !== 'CallExpression') return false;
  return node.callee.name === 'Function' || isGlobalMember(node.callee, 'Function');
}

const isChildProcessName = (node) => node?.type === 'Literal' && CHILD_PROCESS.test(String(node.value));

// `require('child_process')`, `process.getBuiltinModule(...)`, `await import(...)`, or a name bound to one.
function isChildProcess(node, namespaces) {
  if (node?.type === 'AwaitExpression') return isChildProcess(node.argument, namespaces);
  if (node?.type === 'ImportExpression') return isChildProcessName(node.source);
  if (node?.type === 'CallExpression') {
    const callee = node.callee.name ?? memberName(node.callee);
    return ['require', 'getBuiltinModule'].includes(callee) && isChildProcessName(node.arguments[0]);
  }
  return node?.type === 'Identifier' && namespaces.has(node.name);
}

// The names this file binds to child_process and to its functions, and each place that takes exec.
function childProcessBindings(nodes) {
  const namespaces = new Set();
  const functions = new Set();
  const execs = [];
  const take = (name, local, node) => {
    functions.add(local);
    if (EXEC.has(name)) execs.push(node);
  };
  for (const { node } of nodes) {
    if (node.type === 'ImportDeclaration' && isChildProcessName(node.source)) {
      for (const spec of node.specifiers) {
        if (spec.type === 'ImportSpecifier' && keyName(spec.imported) !== 'default') take(keyName(spec.imported), spec.local.name, spec);
        else namespaces.add(spec.local.name);
      }
    }
    if (node.type === 'ExportNamedDeclaration' && isChildProcessName(node.source)) {
      for (const spec of node.specifiers) take(keyName(spec.local), null, spec);
    }
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && isChildProcess(node.init, namespaces)) namespaces.add(node.id.name);
  }
  // After the namespaces are known: the walk does not follow source order.
  for (const { node } of nodes) {
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'ObjectPattern' || !isChildProcess(node.init, namespaces)) continue;
    for (const prop of node.id.properties.filter((p) => p.type === 'Property')) take(keyName(prop.key, prop.computed), prop.value.name, prop);
  }
  return { namespaces, functions, execs };
}

const isShellKey = (prop) => prop.type === 'Property' && keyName(prop.key, prop.computed) === 'shell';
const isLiteral = (node, value) => node.type === 'Literal' && node.value === value;

// `shell: true` is refused wherever it is written, because the call may go through a wrapper.
function isShellTrue(node) {
  if (node.type === 'AssignmentExpression') return memberName(node.left) === 'shell' && isLiteral(node.right, true);
  return isShellKey(node) && isLiteral(node.value, true);
}

// In a call this file makes to child_process, any value but a literal false may start a shell.
function shellOptions(node, { namespaces, functions }) {
  if (node.type !== 'CallExpression') return [];
  const { callee } = node;
  const starts = functions.has(callee.name) || (callee.type === 'MemberExpression' && isChildProcess(callee.object, namespaces));
  if (!starts) return [];
  return node.arguments.filter((arg) => arg.type === 'ObjectExpression').flatMap((arg) => arg.properties)
    .filter((prop) => isShellKey(prop) && !isLiteral(prop.value, false));
}

function parseScript(file, text) {
  const lang = /\.([jt]sx)$/.exec(file)?.[1] ?? (/\.[cm]?ts$/.test(file) ? 'ts' : 'js');
  // The parser's own message quotes the source, which must not reach a log.
  try { return parseAst(text, { lang }); } catch { throw new Error(`${printable(file)} does not parse as ${lang}`); }
}

export function checkScript(file, text) {
  const nodes = [...nodesOf(parseScript(file, text))];
  const bindings = childProcessBindings(nodes);
  const found = new Map();
  const add = (node, rule, detail) => found.set(node, { file, line: text.slice(0, node.start).split('\n').length, rule, detail });

  for (const node of bindings.execs) add(node, 'no-exec-string', 'exec and execSync run a shell string; use spawn or execFile with an argument array');
  for (const { node, parent } of nodes) {
    if (isEval(node, parent) || isFunctionConstructor(node)) add(node, 'no-eval', 'eval and the Function constructor run text as code');
    if (EXEC.has(memberName(node)) && isChildProcess(node.object, bindings.namespaces)) add(node, 'no-exec-string', 'exec and execSync run a shell string; use spawn or execFile with an argument array');
    for (const prop of [...(isShellTrue(node) ? [node] : []), ...shellOptions(node, bindings)]) add(prop, 'no-shell-option', 'the shell option turns arguments into shell text; pass an argument array without it');
  }
  return [...found.values()].sort((a, b) => a.line - b.line);
}

// --- Shell ---

export function checkShell(file, text) {
  const rows = text.split(/\r?\n/);
  const first = rows.findIndex((row) => /^\s*[^\s#]/.test(row));
  if (first !== -1 && /^set -euo pipefail\s*(#.*)?$/.test(rows[first])) return [];
  return [{ file, line: Math.max(first, 0) + 1, rule: 'shell-strict-mode', detail: 'the first command must be "set -euo pipefail"' }];
}

// --- Workflows ---

const YAML_ROW = /^( *(?:- +)*)(?:(?:"([\w-]+)"|'([\w-]+)'|([\w-]+)) *:(?= |$) *)?(.*)$/;
const uncomment = (text) => text.replace(/(^|\s)#.*$/, '').trim();

// The keys of a block-style YAML file, each with its line, its ancestors and its raw value rows.
// It reads the subset the workflows here use, and refuses the rest rather than misread it.
function yamlEntries(file, text) {
  const rows = text.split(/\r?\n/);
  const entries = [];
  const open = [];
  const refuse = (i, what) => { throw new Error(`${printable(file)}:${i + 1} uses ${what}, which this check does not read`); };
  const indentOf = (row) => row.search(/\S/);
  const endOf = (i, column) => {
    let end = i + 1;
    while (end < rows.length && (indentOf(rows[end]) === -1 || indentOf(rows[end]) > column)) end += 1;
    return end;
  };

  for (let i = 0; i < rows.length; i += 1) {
    if (/^\s*(#|$)/.test(rows[i])) continue;
    if (/^ *\t/.test(rows[i])) refuse(i, 'a tab in its indentation');
    const [, prefix, double, single, plain, value] = YAML_ROW.exec(rows[i]);
    const key = double ?? single ?? plain;
    if (/^[&*]/.test(value)) refuse(i, 'an anchor or an alias');
    if (/^\?( |$)/.test(value)) refuse(i, 'an explicit key');
    if (/[{,]\s*["']?(run|permissions|ref|repository)["']?\s*:/.test(uncomment(value)) && !/^[|>"']/.test(value)) refuse(i, 'an inline map for a key it checks');
    const isBlock = /^[|>]/.test(value);
    if (key !== undefined) {
      while (open.length > 0 && open.at(-1).column >= prefix.length) open.pop();
      const end = endOf(i, prefix.length);
      const body = [isBlock ? '' : value, ...rows.slice(i + 1, end)];
      entries.push({ key, path: open.map((e) => e.key), line: i + 1, value: uncomment(value), literal: /^[|>"']/.test(value), body });
      open.push({ key, column: prefix.length });
    }
    // The text of a block scalar holds no keys.
    if (isBlock) i = endOf(i, key === undefined ? prefix.lastIndexOf('-') : prefix.length) - 1;
  }
  return entries;
}

// Inside a block or a quoted value `#` is text, and GitHub expands an expression there too.
function expressionLines({ body, literal, line }) {
  return body.flatMap((row, i) => Array(((literal ? row : uncomment(row)).match(/\$\{\{/g) ?? []).length).fill(line + i));
}

const isScopeOf = (entry, owner) => entry.path.length === owner.path.length + 1 && entry.path.at(-1) === 'permissions'
  && owner.path.every((key, i) => entry.path[i] === key);
const grantsNoWrite = (scope) => /^["']?(read|none)["']?$/.test(scope.value);

function permissionFindings(entries, privileged, report) {
  const owners = entries.filter((e) => e.key === 'permissions' && (e.path.length === 0 || (e.path.length === 2 && e.path[0] === 'jobs')));
  if (!owners.some((e) => e.path.length === 0)) report(1, 'workflow-permissions', 'the workflow has no permissions at its top level');
  for (const owner of owners) {
    if (owner.value !== '' && owner.value !== '{}') report(owner.line, 'workflow-permissions', 'permissions must be {} or name each scope on its own line');
    for (const scope of entries.filter((e) => isScopeOf(e, owner) && !grantsNoWrite(e))) {
      if (owner.path.length === 0) report(scope.line, 'workflow-permissions', 'a write scope belongs to the one job that needs it');
      else if (privileged) report(scope.line, 'no-privileged-pr-code', 'a pull_request_target workflow must not hold a write scope');
    }
  }
}

export function checkWorkflow(file, text) {
  const entries = yamlEntries(file, text);
  const findings = [];
  const report = (line, rule, detail) => findings.push({ file, line, rule, detail });

  for (const entry of entries.filter((e) => e.key === 'run' && e.path.at(-1) === 'steps')) {
    for (const line of expressionLines(entry)) report(line, 'no-expression-in-run', 'pass the value through env and quote the variable');
  }
  if (isAction(file)) return findings;

  const trigger = entries.find((e) => e.key === 'on' && e.path.length === 0);
  const privileged = (trigger?.body ?? []).some((row) => /\bpull_request_target\b/.test(uncomment(row)));
  permissionFindings(entries, privileged, report);
  if (!privileged) return findings;
  // Exactly main: any other ref, a literal one included, may name code of the pull request.
  const isOther = (e) => e.key === 'repository' || (e.key === 'ref' && !/^(["']?)main\1$/.test(e.value));
  for (const { line } of entries.filter((e) => e.path.at(-1) === 'with' && isOther(e))) {
    report(line, 'no-privileged-pr-code', 'a pull_request_target workflow must check out only its own base branch');
  }
  return findings;
}

// --- The gate ---

const isWorkflow = (file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file);
const isAction = (file) => /(^|\/)action\.ya?ml$/.test(file) && !isWorkflow(file);
const isShell = (file) => /\.(sh|bash)$/.test(file);
const checkOf = (file) => {
  if (SCRIPT.test(file)) return checkScript;
  if (isShell(file)) return checkShell;
  return isWorkflow(file) || isAction(file) ? checkWorkflow : null;
};

// A file name comes from the pull request, so one with control characters is printed escaped.
const printable = (file) => (/^[\x20-\x7e]+$/.test(file) ? file : JSON.stringify(file).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));

export const checkFile = (file, text) => checkOf(file)(file, text);

export function scan(root, tracked) {
  const files = tracked.filter(checkOf);
  return { files: files.length, findings: files.flatMap((file) => checkFile(file, readFileSync(join(root, file), 'utf8'))) };
}

const abort = (reason) => ({ code: 1, lines: [`SECURE_CODING_ABORT: ${reason}`] });
const idOf = ({ file, rule }) => `${printable(file)} ${rule}`;

function exceptionFault(exceptions) {
  const bad = exceptions.find((e) => !RULES.includes(e.rule) || !Number.isInteger(e.count) || e.count < 1 || !e.reason?.trim());
  if (bad) return `the exception for ${idOf(bad)} needs a known rule, a count and a reason`;
  const repeated = exceptions.find((e, i) => exceptions.findIndex((other) => idOf(other) === idOf(e)) !== i);
  return repeated ? `the exception for ${idOf(repeated)} is listed twice` : null;
}

export function evaluate({ files, findings }, exceptions = EXCEPTIONS) {
  const fault = files === 0 ? 'no tracked file to check' : exceptionFault(exceptions);
  if (fault) return abort(fault);
  const allowed = new Map(exceptions.map((e) => [idOf(e), e.count]));
  const seen = new Map();
  for (const finding of findings) seen.set(idOf(finding), (seen.get(idOf(finding)) ?? 0) + 1);

  const over = findings.filter((f) => seen.get(idOf(f)) > (allowed.get(idOf(f)) ?? 0));
  const stale = exceptions.filter((e) => (seen.get(idOf(e)) ?? 0) < e.count);
  if (over.length === 0 && stale.length === 0) return { code: 0, lines: [`SECURE_CODING_OK: ${files} files checked, ${findings.length} reviewed exception(s)`] };
  return {
    code: 1,
    lines: [
      ...over.map((f) => `SECURE_CODING_VIOLATION ${printable(f.file)}:${f.line} ${f.rule}: ${f.detail}; see ${ANCHOR}`),
      ...stale.map((e) => `SECURE_CODING_STALE ${idOf(e)}: ${e.count} reviewed, ${seen.get(idOf(e)) ?? 0} found; lower the count or drop the entry in tools/secure-coding-guard.mjs`),
      'SECURE_CODING_FAILED: fix the code; an exception needs a reason the reviewer accepts.',
    ],
  };
}

export function trackedFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ls-files failed (${r.error?.message ?? `exit ${r.status}`})`);
  return r.stdout.split('\0').filter(Boolean);
}

function run(root) {
  try { return evaluate(scan(root, trackedFiles(root))); } catch (err) { return abort(err.message); }
}

function main() {
  const root = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const result = root.status === 0 ? run(root.stdout.trim()) : abort('not in a git repository');
  for (const line of result.lines) console.log(line);
  // exitCode, not exit(): process.exit can truncate a piped stdout before it drains.
  process.exitCode = result.code;
}

// Real paths on both sides: through a link they differ, and a gate that then says nothing passes.
function isStarted() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isStarted()) main();
