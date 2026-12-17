// Shell scan for the Codex guard adapter (FEAT-090, #504). Codex has no read tool, so every
// file read is a shell command, and on Windows that shell is PowerShell. This module reads a
// command and reports two things, without touching the file system:
//   - `denial`: a PowerShell mass read (Guard 3's job, for PowerShell), as a deny reason;
//   - `reads`: every plain read of a named file, with the range it asks for, which the
//     adapter then puts to the unchanged guard as a `Read` (Guards 1 and 4).
// It is a linear tokenizer and a small recursive parser, never a backtracking regex over the
// whole command, so its cost grows with the command's length only. What it cannot resolve
// (a variable, a glob, a substitution) is not a read it reports: Guard 3 still sees the
// command, and false positives cost more than misses on a harness whose only reader is the
// shell. A command it cannot scan at all (an encoded PowerShell command, shells or groups
// nested past its limits) is denied.

export const SHELL_READ_MAX_LINES = 150;
export const SHELL_READ_MAX_BYTES = 16384;
export const MAX_SHELL_READS = 16;
const MAX_SHELL_DEPTH = 3;
const MAX_GROUP_DEPTH = 64;

// ── Tokenizer ────────────────────────────────────────────────────────────────
// Words: { t: 'w', v, dyn, glob, qglob }. `dyn` marks text the shell would expand (a
// variable, a substitution, a PowerShell escape); `glob` an unquoted wildcard; `qglob` a
// quoted one, which PowerShell's -Path still expands. Operators: { t: 'op', v }, and
// redirections { t: 'redir', out, in, dup }.
const SEPARATORS = new Set([';', '\n', '&&', '||', '&']);
const GLOB_CHARS = new Set(['*', '?', '[']);

function newWord() {
  return { t: 'w', v: '', dyn: false, glob: false, qglob: false, started: false };
}

// One quoted run starting at src[i]; returns the index after the closing quote, or -1.
function readQuoted(src, i, word) {
  const q = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== q) {
    const c = src[j];
    if (q === '"' && (c === '$' || c === '`')) word.dyn = true;
    if (q === '"' && c === '\\' && src[j + 1] === '"') { word.v += '"'; j += 2; continue; }
    if (GLOB_CHARS.has(c)) word.qglob = true;
    word.v += c;
    j++;
  }
  return j < src.length ? j + 1 : -1;
}

// `>` and `>>` with an optional fd prefix (`2>`, `*>`, `&>`); `2>&1` names no file.
function readRedirect(src, i, word) {
  const fd = word.started && /^(?:\d|\*|&)$/.test(word.v) ? word.v : '';
  let j = i + 1;
  if (src[j] === '>' || src[j] === '|') j++;
  let dup = false;
  if (src[j] === '&') {
    dup = true;
    j++;
    while (j < src.length && /[0-9-]/.test(src[j])) j++;
  }
  const out = fd === '' || fd === '1' || fd === '*' || fd === '&';
  return { next: j, consumesFd: fd !== '', token: { t: 'redir', out, in: false, dup } };
}

export function tokenize(src, { backslashEscapes = true } = {}) {
  const tokens = [];
  let word = newWord();
  const flush = () => { if (word.started) tokens.push(word); word = newWord(); };
  const push = (v) => { flush(); tokens.push({ t: 'op', v }); };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === ' ' || c === '\t' || c === '\r') { flush(); i++; continue; }
    if (c === '\n') { push('\n'); i++; continue; }
    if (c === '#' && !word.started) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === "'" || c === '"') {
      word.started = true;
      const next = readQuoted(src, i, word);
      if (next === -1) return { tokens, malformed: true };
      i = next;
      continue;
    }
    if (c === '\\' && backslashEscapes) {
      word.started = true;
      if (n !== undefined && n !== '\n') word.v += n;
      i += 2;
      continue;
    }
    if (c === '`') { word.started = true; word.dyn = true; i++; continue; }
    if (c === '|') { push(n === '|' ? '||' : '|'); i += n === '|' ? 2 : 1; continue; }
    if (c === '&' && n === '&') { push('&&'); i += 2; continue; }
    if (c === '&' && n === '>') { flush(); word.started = true; word.v = '&'; i++; continue; }
    if (c === '&' || c === ';' || c === '{' || c === '}') { push(c); i++; continue; }
    if (c === '(') {
      if (word.started && word.v === '$') word = newWord();
      push('(');
      i++;
      continue;
    }
    if (c === ')') {
      flush();
      tokens.push({ t: 'op', v: ')', member: n === '.' || n === '[' });
      i++;
      continue;
    }
    if (c === '>') {
      const { next, consumesFd, token } = readRedirect(src, i, word);
      if (consumesFd) word = newWord(); else flush();
      tokens.push(token);
      i = next;
      continue;
    }
    if (c === '<' && n === '#') {
      const end = src.indexOf('#>', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === '<') {
      flush();
      tokens.push({ t: 'redir', out: false, in: true, dup: n === '<' || n === '(' });
      i += n === '<' ? 2 : 1;
      continue;
    }
    word.started = true;
    if (c === '$') word.dyn = true;
    if (c === '~' && word.v === '') word.dyn = true;
    if (GLOB_CHARS.has(c)) word.glob = true;
    word.v += c;
    i++;
  }
  flush();
  return { tokens, malformed: false };
}

// ── Parser ───────────────────────────────────────────────────────────────────
// A sequence is a list of statements; a statement a list of stages joined by `|`; a stage
// { words, redirs, groups }, where groups are the sequences nested in ( ), $( ) or { }
// inside that stage, each with `member` set when `(...)` is followed by `.` or `[`.
function newStage() { return { words: [], redirs: [], groups: [] }; }

function parseSequence(tokens, start, closer, depth, state) {
  const statements = [];
  let stages = [newStage()];
  let i = start;
  while (i < tokens.length) {
    const tok = tokens[i];
    const stage = stages[stages.length - 1];
    if (tok.t === 'w') { stage.words.push(tok); i++; continue; }
    if (tok.t === 'redir') {
      const target = tokens[i + 1];
      const hasTarget = !tok.dup && target !== undefined && target.t === 'w';
      stage.redirs.push({ ...tok, target: hasTarget ? target : null });
      i += hasTarget ? 2 : 1;
      continue;
    }
    if (tok.v === closer) return { statements: [...statements, stages], next: i + 1, member: Boolean(tok.member) };
    if (tok.v === '(' || tok.v === '{') {
      if (depth >= MAX_GROUP_DEPTH) {
        state.tooDeep = true;
        return { statements: [...statements, stages], next: tokens.length, member: false };
      }
      const inner = parseSequence(tokens, i + 1, tok.v === '(' ? ')' : '}', depth + 1, state);
      stage.groups.push({ statements: inner.statements, member: inner.member });
      i = inner.next;
      continue;
    }
    if (tok.v === '|') stages.push(newStage());
    else if (SEPARATORS.has(tok.v)) { statements.push(stages); stages = [newStage()]; }
    i++; // a stray closer is ignored
  }
  return { statements: [...statements, stages], next: i, member: false };
}

// ── Command words ────────────────────────────────────────────────────────────
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'sudo', 'env', 'nice', '&', '.']);
const WRAPPERS_WITH_OPTIONS = new Set(['env', 'nice', 'sudo']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

function commandName(word) {
  if (!word || word.dyn || word.glob) return '';
  const base = word.v.split(/[\\/]/).pop().toLowerCase();
  return base.endsWith('.exe') ? base.slice(0, -4) : base;
}

// The stage's command name and its arguments, past assignments and wrappers.
function splitCommand(words) {
  let k = 0;
  while (k < words.length) {
    const w = words[k];
    const name = commandName(w);
    if (!w.dyn && ASSIGNMENT.test(w.v)) { k++; continue; }
    if (!WRAPPERS.has(name)) return { name, args: words.slice(k + 1) };
    k++;
    if (!WRAPPERS_WITH_OPTIONS.has(name)) continue;
    while (k < words.length && (words[k].v.startsWith('-') || ASSIGNMENT.test(words[k].v))) k++;
  }
  return { name: '', args: [] };
}

// PowerShell parameter resolution: exact name or alias, else a unique prefix of a name.
function resolveParam(arg, table) {
  if (arg.dyn || !/^-[A-Za-z]/.test(arg.v)) return null;
  const raw = arg.v.slice(1);
  const colon = raw.indexOf(':');
  const name = (colon === -1 ? raw : raw.slice(0, colon)).toLowerCase();
  const inline = colon === -1 ? null : raw.slice(colon + 1);
  for (const [canon, spec] of Object.entries(table)) {
    if (canon === name || (spec.aliases || []).includes(name)) return { canon, spec, inline };
  }
  const hits = Object.keys(table).filter((canon) => canon.startsWith(name));
  return hits.length === 1 ? { canon: hits[0], spec: table[hits[0]], inline } : { canon: null, spec: { value: false }, inline };
}

const COMMON_PARAMS = {
  erroraction: { value: true, aliases: ['ea'] }, warningaction: { value: true, aliases: ['wa'] },
  informationaction: { value: true, aliases: ['infa'] }, errorvariable: { value: true, aliases: ['ev'] },
  warningvariable: { value: true, aliases: ['wv'] }, informationvariable: { value: true, aliases: ['iv'] },
  outvariable: { value: true, aliases: ['ov'] }, outbuffer: { value: true, aliases: ['ob'] },
  pipelinevariable: { value: true, aliases: ['pv'] }, progressaction: { value: true, aliases: ['proga'] },
  verbose: { value: false, aliases: ['vb'] }, debug: { value: false, aliases: ['db'] },
};

const GET_CONTENT_PARAMS = {
  ...COMMON_PARAMS,
  path: { value: true, role: 'path' },
  literalpath: { value: true, role: 'literal', aliases: ['pspath', 'lp'] },
  totalcount: { value: true, role: 'bound', aliases: ['head', 'first'] },
  tail: { value: true, role: 'bound', aliases: ['last'] },
  readcount: { value: true }, encoding: { value: true }, delimiter: { value: true },
  filter: { value: true, role: 'mass' }, include: { value: true, role: 'mass' }, exclude: { value: true },
  credential: { value: true }, stream: { value: true },
  raw: { value: false }, wait: { value: false }, force: { value: false }, asbytestream: { value: false },
};

const GET_CHILD_ITEM_PARAMS = ['path', 'literalpath', 'filter', 'include', 'exclude', 'recurse', 'depth', 'force',
  'name', 'file', 'directory', 'hidden', 'attributes', 'followsymlink', 'system', 'readonly'];

// ── Readers ──────────────────────────────────────────────────────────────────
// Each reader returns [{ word, offset?, limit?, unbounded? }], or null when the stage is
// not a read this module judges.
const UNIX_FULL = new Set(['cat', 'tac', 'nl', 'more', 'less']);
const PS_ONLY_READERS = new Set(['get-content', 'gc', 'type']);
const AMBIGUOUS_READERS = new Set(['cat']);
const PS_LISTERS = new Set(['get-childitem', 'gci', 'get-item', 'gi']);
const AMBIGUOUS_LISTERS = new Set(['ls', 'dir']);

const plainNumber = (w) => (w && !w.dyn && /^\d+$/.test(w.v) ? Number(w.v) : null);
const valueOf = (w) => (w && !w.dyn ? w.v : '');

// A range wider than SHELL_READ_MAX_LINES is asked about as an unbounded read, so the
// guard judges it by the file's size: `sed -n '1,400p'` of a 400-line file is a full read.
function boundedRead(lines) {
  return lines !== null && lines <= SHELL_READ_MAX_LINES ? { limit: lines } : { unbounded: true };
}

function unixFullRead(args) {
  const files = [];
  let options = true;
  for (const a of args) {
    if (options && a.v === '--' && !a.dyn) { options = false; continue; }
    if (options && a.v.startsWith('-') && a.v !== '-') continue;
    if (a.v !== '-') files.push({ word: a, unbounded: true });
  }
  return files;
}

// head and tail: -n N, -nN, --lines=N, -N, +N (tail), -c N (bytes). Default 10 lines.
function headTailRead(args, isTail) {
  let range = { limit: 10 };
  const files = [];
  let options = true;
  const lines = (v) => {
    if (isTail && /^\+\d+$/.test(v)) return { offset: Number(v.slice(1)), unbounded: true };
    return /^\d+$/.test(v) ? boundedRead(Number(v)) : { unbounded: true };
  };
  const bytes = (v) => (/^\d+$/.test(v) && Number(v) <= SHELL_READ_MAX_BYTES ? { limit: 1 } : { unbounded: true });
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const v = a.v;
    const isOption = v.startsWith('-') || (isTail && /^\+\d+$/.test(v));
    if (!options || a.dyn || v === '-' || !isOption) { files.push(a); continue; }
    if (v === '--') options = false;
    else if (v === '-n' || v === '--lines') range = lines(valueOf(args[++k]));
    else if (v === '-c' || v === '--bytes') range = bytes(valueOf(args[++k]));
    else if (v.startsWith('--lines=')) range = lines(v.slice(8));
    else if (v.startsWith('--bytes=')) range = bytes(v.slice(8));
    else if (/^-n[+\d]/.test(v)) range = lines(v.slice(2));
    else if (/^-c\d/.test(v)) range = bytes(v.slice(2));
    else if (/^-\d+$/.test(v)) range = lines(v.slice(1));
    else if (/^\+\d+$/.test(v)) range = lines(v);
  }
  return files.map((word) => ({ word, ...range }));
}

const SED_PRINT = /^(\d+)(?:,(\d+|\$))?p$/;
const SED_QUIT = /^(\d+)q$/;

// sed's options: -n (quiet), -i (in place), -e/--expression (script), -f/--file (script file).
function sedOptions(args) {
  const o = { quiet: false, inPlace: false, scriptFile: false, scripts: [], operands: [] };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const v = a.v;
    if (a.dyn || !v.startsWith('-') || v === '-') { o.operands.push(a); continue; }
    if (v === '--quiet' || v === '--silent') o.quiet = true;
    else if (v.startsWith('--in-place')) o.inPlace = true;
    else if (v.startsWith('--expression=')) o.scripts.push({ v: v.slice(13), dyn: false });
    else if (v === '--expression') o.scripts.push(args[++k]);
    else if (v === '--file' || v.startsWith('--file=')) o.scriptFile = true;
    else if (!v.startsWith('--')) k = sedShortCluster(v, args, k, o);
  }
  return o;
}

function sedShortCluster(v, args, k, o) {
  for (let p = 1; p < v.length; p++) {
    const f = v[p];
    if (f === 'n') o.quiet = true;
    else if (f === 'i') { o.inPlace = true; return k; }
    else if (f === 'f') { o.scriptFile = true; return k; }
    else if (f === 'e') {
      if (p + 1 < v.length) { o.scripts.push({ v: v.slice(p + 1), dyn: false }); return k; }
      o.scripts.push(args[k + 1]);
      return k + 1;
    }
  }
  return k;
}

// sed -n 'A,Bp' / 'Ap' / 'A,$p', or sed 'Nq'. Any other script is not judged.
function sedRead(args) {
  const o = sedOptions(args);
  if (o.inPlace || o.scriptFile) return null;
  if (o.scripts.length === 0 && o.operands.length > 0) o.scripts.push(o.operands.shift());
  if (o.scripts.length !== 1 || !o.scripts[0] || o.scripts[0].dyn || o.operands.length === 0) return null;
  const script = o.scripts[0].v.trim();
  const print = SED_PRINT.exec(script);
  const quit = SED_QUIT.exec(script);
  let range = null;
  if (o.quiet && print) {
    const from = Number(print[1]);
    if (print[2] === '$') range = { offset: from, unbounded: true };
    else range = { offset: from, ...boundedRead(print[2] === undefined ? 1 : Math.max(Number(print[2]) - from + 1, 1)) };
  } else if (!o.quiet && quit) {
    range = boundedRead(Number(quit[1]));
  }
  return range ? o.operands.map((word) => ({ word, ...range })) : null;
}

// Get-Content and its aliases: the path is positional, -Path or -LiteralPath; -TotalCount,
// -Head, -First, -Tail and -Last bound it. -1 and other non-positive counts read everything.
function getContentRead(args) {
  const files = [];
  let range = { unbounded: true };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const p = resolveParam(a, GET_CONTENT_PARAMS);
    if (!p) { files.push(a); continue; }
    if (!p.spec.value) continue;
    const value = p.inline !== null ? { v: p.inline, dyn: false } : args[++k];
    if (!value) continue;
    if (p.spec.role === 'path' || p.spec.role === 'literal') files.push(value);
    if (p.spec.role === 'bound') {
      const n = plainNumber(value);
      range = n !== null && n > 0 ? boundedRead(n) : { unbounded: true };
    }
  }
  return files.map((word) => ({ word, ...range }));
}

const looksLikePsParam = (args, table) =>
  args.some((a) => /^-[A-Za-z]{2,}/.test(a.v) && resolveParam(a, table)?.canon);

// The reads one stage makes: [{ word, offset, limit, unbounded, family }]. `family` picks
// the alternative the denial names: 'unix', 'ps', or 'both' for `cat`, a PowerShell alias.
function stageReads(stage) {
  const { name, args } = splitCommand(stage.words);
  let reads = null;
  let family = 'unix';
  if (PS_ONLY_READERS.has(name) || (AMBIGUOUS_READERS.has(name) && looksLikePsParam(args, GET_CONTENT_PARAMS))) {
    reads = getContentRead(args);
    family = name === 'cat' ? 'both' : 'ps';
  } else if (UNIX_FULL.has(name)) {
    reads = unixFullRead(args);
    family = name === 'cat' ? 'both' : 'unix';
  } else if (name === 'head' || name === 'tail') {
    reads = headTailRead(args, name === 'tail');
  } else if (name === 'sed') {
    reads = sedRead(args);
  }
  if (!reads) return [];
  const input = stage.redirs.find((r) => r.in && r.target);
  if (reads.length === 0 && input && UNIX_FULL.has(name)) reads = [{ word: input.target, unbounded: true }];
  return reads.map((r) => ({ ...r, family }));
}

// A stage that passes its input to its output unchanged, so content read upstream still
// reaches the model: `cat big.txt | cat`, `gc big.txt | Out-String`. Anything else that
// reads the pipe (`wc -l`, `Select-Object -First 20`, `grep`) ends the read.
const PASS_THROUGH = new Set(['cat', 'tee', 'more', 'less', 'out-host', 'oh', 'out-string', 'write-output', 'out-default']);

function isPassThrough(stage) {
  const { name, args } = splitCommand(stage.words);
  if (!PASS_THROUGH.has(name) || stage.redirs.some((r) => r.out && !r.dup)) return false;
  return name === 'tee' || args.every((a) => a.v.startsWith('-'));
}

// ── Nested shells ────────────────────────────────────────────────────────────
// `powershell -Command "..."`, `bash -c '...'`, `cmd /c ...`: the script they run.
const PWSH_VALUE_FLAGS = ['executionpolicy', 'ep', 'ex', 'windowstyle', 'w', 'inputformat', 'if', 'outputformat', 'of',
  'version', 'v', 'configurationname', 'config', 'workingdirectory', 'wd', 'settingsfile', 'custompipename'];

const isPrefixOf = (name, full, min) => name.length >= min && full.startsWith(name);

function pwshScript(name, args) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.dyn) return { skip: true };
    if (!/^[-/]/.test(a.v)) return name === 'pwsh' ? { skip: true } : { script: args.slice(k) };
    const flag = a.v.slice(1).toLowerCase();
    if (flag === 'c' || isPrefixOf(flag, 'command', 3)) return { script: args.slice(k + 1) };
    if (flag === 'e' || flag === 'ec' || isPrefixOf(flag, 'encodedcommand', 3)) return { encoded: true };
    if (flag === 'f' || isPrefixOf(flag, 'file', 2)) return { skip: true };
    if (PWSH_VALUE_FLAGS.some((f) => flag === f || isPrefixOf(flag, f, 3))) k++;
  }
  return { skip: true };
}

function posixShellScript(args) {
  for (let k = 0; k < args.length; k++) {
    const v = args[k].v;
    if (args[k].dyn || !v.startsWith('-')) return { skip: true };
    if (v.startsWith('--')) continue;
    if (v === '-o') { k++; continue; }
    if (v.slice(1).includes('c')) return { script: args.slice(k + 1, k + 2) };
  }
  return { skip: true };
}

function cmdScript(args) {
  const k = args.findIndex((a) => /^\/[ck]$/i.test(a.v));
  return k === -1 ? { skip: true } : { script: args.slice(k + 1) };
}

const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);

function nestedShell(stage) {
  const { name, args } = splitCommand(stage.words);
  if (name === 'powershell' || name === 'pwsh') return { ...pwshScript(name, args), backslashEscapes: false, psShell: true };
  if (POSIX_SHELLS.has(name)) return { ...posixShellScript(args), backslashEscapes: true, psShell: false };
  if (name === 'cmd') return { ...cmdScript(args), backslashEscapes: false, psShell: false };
  return null;
}

// ── PowerShell mass reads (Guard 3 for PowerShell) ───────────────────────────
// PS1: a content reader given a wildcard path, -Filter or -Include.
// PS2: a listing piped into a content reader.
// PS3: a content reader given a listing as its argument: Get-Content (Get-ChildItem ...).
// PS4: an encoded PowerShell command, which cannot be scanned.
// PS5: shells or groups nested deeper than the scanner follows.
//
// Inside a script handed to powershell or pwsh every reader and lister name is PowerShell's.
// Elsewhere `cat` and `ls` count as PowerShell only with a PowerShell parameter, so a Unix
// `cat *.log` stays Guard 3's to judge, its allowlist included.
function isReader(stage, psShell) {
  const { name, args } = splitCommand(stage.words);
  if (PS_ONLY_READERS.has(name)) return { ps: true, args };
  if (AMBIGUOUS_READERS.has(name)) return { ps: psShell || looksLikePsParam(args, GET_CONTENT_PARAMS), args };
  return null;
}

function isLister(stage, psShell) {
  const { name, args } = splitCommand(stage.words);
  if (PS_LISTERS.has(name) || (psShell && AMBIGUOUS_LISTERS.has(name))) return { ps: true };
  if (!AMBIGUOUS_LISTERS.has(name)) return null;
  const psParam = args.some((a) => /^-[A-Za-z]{2,}$/.test(a.v) &&
    GET_CHILD_ITEM_PARAMS.some((p) => p.startsWith(a.v.slice(1).toLowerCase())));
  return { ps: psParam };
}

// PowerShell expands a wildcard in -Path even when it is quoted; -LiteralPath never does.
function readerHasWildcard({ args }) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const p = resolveParam(a, GET_CONTENT_PARAMS);
    if (!p) { if (a.glob || a.qglob) return true; continue; }
    if (p.spec.role === 'mass') return true;
    if (!p.spec.value) continue;
    const isPath = p.spec.role === 'path';
    if (p.inline !== null) {
      if (isPath && [...p.inline].some((c) => GLOB_CHARS.has(c))) return true;
      continue;
    }
    const value = args[++k];
    if (value && isPath && (value.glob || value.qglob)) return true;
  }
  return false;
}

const anyStage = (sequence, test) => sequence.statements.some((stages) => stages.some((s) =>
  test(s) || s.groups.some((g) => anyStage(g, test))));

function readersIn(stage, psShell) {
  const found = [];
  const own = isReader(stage, psShell);
  if (own) found.push(own);
  for (const g of stage.groups) anyStage(g, (s) => { const r = isReader(s, psShell); if (r) found.push(r); return false; });
  return found;
}

function powershellIds(sequence, ids, psShell) {
  for (const stages of sequence.statements) {
    let listerSeen = null;
    for (const stage of stages) {
      const reader = isReader(stage, psShell);
      if (reader?.ps && readerHasWildcard(reader)) ids.add('PS1');
      const listing = (s) => { const l = isLister(s, psShell); return Boolean(l && (l.ps || reader.ps)); };
      if (reader && stage.groups.some((g) => anyStage(g, listing))) ids.add('PS3');
      if (listerSeen && readersIn(stage, psShell).some((r) => r.ps || listerSeen.ps)) ids.add('PS2');
      const lister = isLister(stage, psShell);
      if (lister) listerSeen = { ps: Boolean(listerSeen?.ps) || lister.ps };
      for (const g of stage.groups) powershellIds(g, ids, psShell);
    }
  }
}

// ── Walk ─────────────────────────────────────────────────────────────────────
const CD_COMMANDS = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd']);

// The directory after a stage: unchanged, the literal target of a cd, or null when unknown.
function directoryAfter(stage, cwd, resolvePath) {
  const { name, args } = splitCommand(stage.words);
  if (!CD_COMMANDS.has(name)) return cwd;
  const target = args.find((a) => !a.v.startsWith('-'));
  if (!target || target.dyn || target.glob || cwd === null) return null;
  return resolvePath(cwd, target.v);
}

function recordReads(stage, ctx, here) {
  for (const read of stageReads(stage)) {
    const { word } = read;
    if (word.dyn || word.glob) continue;
    // PowerShell reads `a,b` as two paths; any other shell as one name. Both are asked.
    for (const part of new Set([word.v, ...word.v.split(',').filter(Boolean)])) {
      const path = here === null ? (ctx.isAbsolute(part) ? part : null) : ctx.resolvePath(here, part);
      if (!path) continue;
      ctx.reads.push({ path, family: read.family, offset: read.offset, limit: read.unbounded ? undefined : read.limit });
    }
  }
}

function walkStage(stages, k, ctx, here, depth) {
  const stage = stages[k];
  const nested = nestedShell(stage);
  if (nested && !nested.skip) {
    if (nested.encoded) { ctx.ids.add('PS4'); return; }
    if (depth >= MAX_SHELL_DEPTH) { ctx.ids.add('PS5'); return; }
    if (nested.script.some((w) => w.dyn)) return;
    scan(nested.script.map((w) => w.v).join(' '), ctx, here, depth + 1, nested);
    return;
  }
  for (const g of stage.groups) if (!g.member) walk(g, ctx, here, depth);
  if (stage.redirs.some((r) => r.out && !r.dup)) return;
  if (!stages.slice(k + 1).every(isPassThrough)) return;
  recordReads(stage, ctx, here);
}

function walk(sequence, ctx, cwd, depth) {
  let here = cwd;
  for (const stages of sequence.statements) {
    for (let k = 0; k < stages.length; k++) walkStage(stages, k, ctx, here, depth);
    for (const stage of stages) here = directoryAfter(stage, here, ctx.resolvePath);
  }
}

function scan(command, ctx, cwd, depth, { backslashEscapes, psShell }) {
  const { tokens, malformed } = tokenize(command, { backslashEscapes });
  if (malformed) return; // Guard 3 already denies an unclosed quote at the top level
  const state = { tooDeep: false };
  const sequence = { statements: parseSequence(tokens, 0, null, 0, state).statements };
  if (state.tooDeep) ctx.ids.add('PS5');
  powershellIds(sequence, ctx.ids, psShell);
  walk(sequence, ctx, cwd, depth);
}

// command: the shell text Codex is about to run. cwd: where it runs. resolvePath and
// isAbsolute come from node:path (injected, so this module does no I/O of its own).
// Backslash is an escape everywhere but Windows, where it is the path separator.
// Returns { denial: string | null, reads: [{ path, family, offset?, limit? }] }.
export function analyzeShell(command, { cwd, platform = process.platform, resolvePath, isAbsolute }) {
  const ctx = { ids: new Set(), reads: [], resolvePath, isAbsolute };
  scan(command, ctx, cwd, 0, { backslashEscapes: platform !== 'win32', psShell: false });
  if (ctx.ids.size > 0) return { denial: powershellDenial([...ctx.ids].sort()), reads: [] };
  if (ctx.reads.length > MAX_SHELL_READS) return { denial: tooManyReadsDenial(ctx.reads.length), reads: [] };
  return { denial: null, reads: ctx.reads };
}

// ── Denial text ──────────────────────────────────────────────────────────────
// Codex has no Grep, Glob or Read tool, so every remedy names a shell form.
const RANGE_UNIX = "sed -n '1,120p' <file> or head -n 120 <file>";
const RANGE_PS = 'Get-Content <file> -TotalCount 120, or Get-Content <file> | Select-Object -Skip 120 -First 120';
const SEARCH_UNIX = 'grep -n <pattern> <file>';
const SEARCH_PS = 'Select-String -Pattern <pattern> -Path <file>';

const PS_DETAIL = {
  PS1: 'PS1: a content reader with a wildcard path, -Filter or -Include reads every match.',
  PS2: 'PS2: a listing piped into a content reader reads every listed file.',
  PS3: 'PS3: a content reader given a listing reads every listed file.',
  PS4: 'PS4: an encoded command (-EncodedCommand) cannot be scanned; pass the script as text with -Command.',
  PS5: 'PS5: shells or groups nested this deep cannot be scanned; run the inner command directly.',
};

export function powershellDenial(ids) {
  return `SHELL SCAN BLOCKED (Guard 3, PowerShell). Pattern ids: ${ids.join(' ')}. ` +
    `${ids.map((id) => PS_DETAIL[id]).join(' ')} ` +
    `Read one file at a time with a bound: ${RANGE_PS}; or ${RANGE_UNIX}. ` +
    `List paths without content: Get-ChildItem -Name, or ls. Search: ${SEARCH_PS}, or ${SEARCH_UNIX}.`;
}

function tooManyReadsDenial(count) {
  return `SHELL SCAN BLOCKED (Guards 1 and 4). The command reads ${count} files; at most ${MAX_SHELL_READS} ` +
    'are checked in one command. Read fewer files per command.';
}

const CLAUDE_TOOL_REMEDIES = [' Follow the orchestrator lookup chain', ' Use Glob for existence checks'];

// The guard's own reason, cut before the remedy that names Claude Code tools, plus the
// shell form that works for the kind of command that was used.
export function shellReadDenial(guardReason, read) {
  const cut = CLAUDE_TOOL_REMEDIES.map((s) => guardReason.indexOf(s)).filter((n) => n !== -1);
  const base = cut.length ? guardReason.slice(0, Math.min(...cut)) : guardReason;
  const ps = read.family !== 'unix';
  const unix = read.family !== 'ps';
  if (base.startsWith('Guard 4: direct reads of node_modules')) {
    const exists = [unix && 'ls <dir>', ps && 'Test-Path <path>'].filter(Boolean).join(' or ');
    return `${base} Check that a path exists with ${exists}, without reading it.`;
  }
  if (!base.startsWith('Guard 1:')) return base;
  const range = [unix && RANGE_UNIX, ps && RANGE_PS].filter(Boolean).join('; or ');
  const search = [unix && SEARCH_UNIX, ps && SEARCH_PS].filter(Boolean).join(', or ');
  return `${base} Codex reads files through the shell: read at most ${SHELL_READ_MAX_LINES} lines at a time with ` +
    `${range}. Search with ${search}.`;
}
