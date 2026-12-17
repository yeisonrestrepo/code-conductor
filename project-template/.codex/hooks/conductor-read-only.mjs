// code-conductor read-only shell grammar for Codex band roles, FEAT-089.
// Codex has no Read, Grep or Glob tool: a role reads through the shell or not at all. A role
// without a shell in its Claude Code tool list may run one command this grammar accepts, and
// the Codex adapter then asks the unchanged guard about the Read, Grep or Glob call returned
// here instead of the shell call. Anything else returns null and stays a shell call, which
// Guard 7 denies to such a role. This is a security boundary: it accepts a small fixed set of
// forms and rejects everything it does not recognise. Pure: no I/O, no imports.

const MAX_COMMAND = 2048;
// Bare words: no quote, glob, expansion, redirection, chaining, drive or escape character.
const BARE = /^[A-Za-z0-9._/-]+$/;
// A file operand, after quotes: relative, no `..` segment, no option, drive, glob or escape.
const PATH = /^[A-Za-z0-9._/ -]+$/;
const COUNT = /^[1-9][0-9]{0,5}$/;
const SED_RANGE = /^([1-9][0-9]{0,5}),([1-9][0-9]{0,5})p$/;
// No -R: it follows symbolic links out of the project.
const GREP_FLAGS = /^-[rniwlcFEHhsv]+$/;
const RG_FLAGS = /^-[niwlcFsSH]+$/;
const LS_FLAGS = /^-[1aAlhRt]+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

// Splits on spaces and tabs. A word is bare or wholly single-quoted, never a mix, so the
// shell sees exactly the words seen here. Returns null on anything else.
function words(command) {
  if (command.length > MAX_COMMAND || command.trim() === '') return null;
  const out = [];
  let rest = command;
  while ((rest = rest.replace(/^[ \t]+/, '')) !== '') {
    const m = /^(?:'([^']*)'|([^ \t']+))(?=[ \t]|$)/.exec(rest);
    if (!m) return null;
    const quoted = m[1] !== undefined;
    const value = quoted ? m[1] : m[2];
    if (CONTROL.test(value) || (!quoted && !BARE.test(value))) return null;
    out.push({ value, quoted });
    rest = rest.slice(m[0].length);
  }
  return out;
}

function filePath(word) {
  if (!word) return null;
  const p = word.value;
  if (!PATH.test(p) || p.startsWith('-') || p.startsWith('/') || p.trim() !== p) return null;
  if (p.split('/').includes('..')) return null;
  return p;
}

const read = (file_path, extra = {}) => ({ tool_name: 'Read', tool_input: { file_path, ...extra } });

function cat(args) {
  const file = args.length === 1 ? filePath(args[0]) : null;
  return file ? read(file) : null;
}

function head(args) {
  if (args.length !== 3 || args[0].value !== '-n' || !COUNT.test(args[1].value)) return null;
  const file = filePath(args[2]);
  return file ? read(file, { offset: 1, limit: Number(args[1].value) }) : null;
}

function sed(args) {
  if (args.length !== 3 || args[0].value !== '-n') return null;
  const m = SED_RANGE.exec(args[1].value);
  const file = filePath(args[2]);
  if (!m || !file || Number(m[2]) < Number(m[1])) return null;
  return read(file, { offset: Number(m[1]), limit: Number(m[2]) - Number(m[1]) + 1 });
}

// <flags...> <pattern> <path>: the path is required, because without one grep and rg read stdin.
function search(flagRule) {
  return (args) => {
    let i = 0;
    while (i < args.length && !args[i].quoted && flagRule.test(args[i].value)) i += 1;
    if (args.length - i !== 2) return null;
    const pattern = args[i].value;
    const path = filePath(args[i + 1]);
    if (pattern === '' || pattern.startsWith('-') || !path) return null;
    return { tool_name: 'Grep', tool_input: { pattern, path } };
  };
}

function rg(args) {
  if (args[0]?.value !== '--files' || args[0].quoted) return search(RG_FLAGS)(args);
  if (args.length > 2) return null;
  const path = args.length === 2 ? filePath(args[1]) : '.';
  return path ? { tool_name: 'Glob', tool_input: { pattern: '**/*', path } } : null;
}

function ls(args) {
  const flags = args.length > 0 && !args[0].quoted && LS_FLAGS.test(args[0].value) ? args[0].value : '';
  const rest = flags ? args.slice(1) : args;
  if (rest.length > 1) return null;
  const path = rest.length === 1 ? filePath(rest[0]) : '.';
  if (!path) return null;
  return { tool_name: 'Glob', tool_input: { pattern: flags.includes('R') ? '**/*' : '*', path } };
}

const READERS = { cat, head, sed, grep: search(GREP_FLAGS), rg, ls };

// The forms a role is told about; each is accepted by readOnlyCall.
export const READ_ONLY_FORMS = [
  'cat <file>',
  'head -n <N> <file>',
  "sed -n '<A>,<B>p' <file>",
  'grep [-rniwlcFE] <pattern> <path>',
  'rg [-niwlcF] <pattern> <path>',
  'rg --files [<path>]',
  'ls [-la] [<path>]',
];

// Returns { tool_name, tool_input } for the Read, Grep or Glob call the command stands for,
// or null when the command is not exactly one accepted read.
export function readOnlyCall(command) {
  if (typeof command !== 'string') return null;
  const parsed = words(command);
  if (!parsed || parsed.length === 0 || parsed[0].quoted) return null;
  const reader = Object.hasOwn(READERS, parsed[0].value) ? READERS[parsed[0].value] : null;
  return reader ? reader(parsed.slice(1)) : null;
}
