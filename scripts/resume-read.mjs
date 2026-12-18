// scripts/resume-read.mjs
// ARCH-008-B: phase-entry resume reader. Zero-dep. Node-14 syntax only.
// Exit 0 = hit (RESUME_HIT block on stdout), 3 = clean miss (zero bytes), 4 = corrupt handoff halt.
import { existsSync, readFileSync, writeFileSync, appendFileSync, unlinkSync, mkdirSync } from 'node:fs';
import { runChild } from './child-process.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, basename, join } from 'node:path';

const SENTINEL = '0000000';
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

let rootTier = 1; // 1 = git toplevel, 2 = .git upward walk, 3 = script-parent
function resolveRoot() {
  const git = runChild('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 2000, env: process.env });
  const top = git.status === 0 ? git.stdout.trim() : '';
  if (top) { rootTier = 1; return top; }
  let dir = process.cwd();
  for (let i = 0; i < 40; i++) {
    if (existsSync(join(dir, '.git'))) { rootTier = 2; return dir; }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  rootTier = 3;
  // this script lives at <root>/scripts/resume-read.mjs (dev checkout) or
  // <root>/.claude/scripts/resume-read.mjs (deployed project).
  const parent = join(SCRIPT_DIR, '..');
  return basename(parent) === '.claude' ? join(parent, '..') : parent;
}

const root = resolveRoot();
const COND = join(root, '.conductor');
const LOG = join(COND, 'last-write.log');
const HANDOFF = join(root, '.claude/memory/session-snapshot.json');
const LEGACY_MD = join(root, '.claude/memory/session-snapshot.md');
const VALIDATE = join(SCRIPT_DIR, 'snap-validate.mjs');
const CONDUCTOR_DB = join(SCRIPT_DIR, 'conductor-db.mjs');

function trace(token) {
  try {
    mkdirSync(COND, { recursive: true });
    appendFileSync(LOG, new Date().toISOString() + ' resume: ' + token + '\n', { encoding: 'utf8', flag: 'a' });
  } catch {}
}

function tryUnlink(p) { try { unlinkSync(p); } catch {} }
function parseJson(s) { try { return JSON.parse(s); } catch { return undefined; } }

function resolveHash() {
  const git = runChild('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 2000, env: process.env });
  const out = git.status === 0 ? git.stdout.trim().toLowerCase() : '';
  return /^[0-9a-f]{7,64}$/.test(out) ? out : SENTINEL;
}

// snap-validate writes one `SNAP_ERROR: ...` line per rejection; the first is the cause.
function reasonOf(r) {
  const first = String(r.stderr || '').trim().split('\n')[0];
  // FEAT-088: an error means the validator did not start, for example with no writable temporary directory.
  return first || (r.error ? 'validator did not run: ' + r.error.message : 'validator exit ' + r.status);
}

// Validate an existing file path via snap-validate. Returns the verdict AND the
// validator's own reason, so a degrade can name what was wrong (BUG-038).
function validateFile(p) {
  const r = runChild(process.execPath, [VALIDATE, p], { encoding: 'utf8', env: process.env });
  return { ok: r.status === 0, reason: reasonOf(r) };
}

// Probe how to launch node:sqlite. Returns [] (no flag), ['--experimental-sqlite','--no-warnings'], or null (unavailable).
function probeSqliteFlags() {
  const opts = { encoding: 'utf8', timeout: 2000, env: process.env };
  if (runChild(process.execPath, ['--no-warnings', '-e', "require('node:sqlite')"], opts).status === 0) return [];
  if (runChild(process.execPath, ['--experimental-sqlite', '--no-warnings', '-e', "require('node:sqlite')"], opts).status === 0) {
    return ['--experimental-sqlite', '--no-warnings'];
  }
  return null;
}

// Validate an in-memory blob by bridging it through the path-only snap-validate via a pid-unique temp.
function validateBlob(blob) {
  const tmp = join(COND, 'resume-validate.' + process.pid + '.tmp.json');
  try { mkdirSync(COND, { recursive: true }); writeFileSync(tmp, blob, 'utf8'); }
  catch { return { ok: false, reason: 'temp write failed' }; } // FS write error, blob unusable
  try {
    const r = runChild(process.execPath, [VALIDATE, tmp], { encoding: 'utf8', env: process.env });
    return { ok: r.status === 0, reason: reasonOf(r) };
  } finally { tryUnlink(tmp); }
}

// DB branch - returns a validated snap object on a hit, or null to fall through to the file branch.
function queryDb(hash) {
  if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(hash)) {
    trace(hash === SENTINEL ? 'sentinel-bypass' : 'nonfull-hash-bypass');
    return null;
  }
  const flags = probeSqliteFlags();
  if (flags === null) { trace('db-unavailable degrade: node:sqlite absent'); return null; }
  const args = flags.concat([CONDUCTOR_DB, 'get-snapshot', hash]);
  const r = runChild(process.execPath, args, { encoding: 'utf8', timeout: 5000, env: process.env });
  if (r.status !== 0) { trace('db-query degrade: get-snapshot exit ' + r.status); return null; }
  if (!r.stdout) return null; // no row for this hash is an ordinary miss, not a rejection
  const blob = r.stdout.trim();
  if (blob === '') return null;
  const verdict = validateBlob(blob);
  if (!verdict.ok) { trace('db-invalid degrade: ' + verdict.reason); return null; }
  const snap = parseJson(blob);
  if (snap === undefined) { trace('db-invalid degrade: unparseable after validation'); return null; }
  return snap;
}

function buildHit(source, snap, hash) {
  const proseAvail = typeof snap.pr === 'string' && snap.pr.length > 0;
  const lines = [
    'RESUME_HIT',
    'source: ' + source,
    'commit: ' + hash,
    'phase: ' + snap.sys.ph,
    'spec: ' + snap.sys.s,
    'version: ' + snap.v,
    'prose: ' + (proseAvail ? 'available' : 'none'),
    'pending:'
  ];
  const pend = (snap.ops && Array.isArray(snap.ops.n)) ? snap.ops.n : [];
  for (const item of pend) lines.push('- ' + item);
  return lines.join('\n') + '\n';
}

function main() {
  // Tier-2/tier-3 root fallbacks are diagnostically traced (git was absent or not a repo).
  if (rootTier === 2) trace('root-tier2-gitwalk');
  else if (rootTier === 3) trace('root-tier3-scriptparent');
  // Legacy .md sweep - unread, best-effort.
  if (existsSync(LEGACY_MD)) { tryUnlink(LEGACY_MD); trace('legacy-md-swept'); }

  const hash = resolveHash();

  // DB branch (authoritative when present + valid).
  const dbSnap = queryDb(hash);
  if (dbSnap) {
    if (existsSync(HANDOFF)) tryUnlink(HANDOFF); // superseded
    trace('db-hit @' + hash);
    return { code: 0, out: buildHit('db', dbSnap, hash) };
  }

  // Handoff-file branch.
  if (!existsSync(HANDOFF)) { trace('miss'); return { code: 3, out: '' }; }
  let content;
  try { content = readFileSync(HANDOFF, 'utf8'); }
  catch (e) { trace('file-unreadable degrade: ' + ((e && e.code) || 'unknown')); return { code: 3, out: '' }; } // leave file on disk
  if (content.trim() === '') { trace('file-empty degrade'); tryUnlink(HANDOFF); return { code: 3, out: '' }; }
  const fileVerdict = validateFile(HANDOFF);
  if (!fileVerdict.ok) { trace('file-invalid halt: ' + fileVerdict.reason); return { code: 4, out: '' }; } // leave on disk
  const snap = parseJson(content);
  if (snap === undefined) { trace('file-invalid halt: unparseable after validation'); return { code: 4, out: '' }; }
  if (snap.sys.c !== hash) { trace('file-stale-hash degrade: ' + snap.sys.c + ' != ' + hash); tryUnlink(HANDOFF); return { code: 3, out: '' }; }
  // valid + hash matches → bind (content already captured), then unlink.
  const out = buildHit('file', snap, hash);
  trace('file-bind+unlink');
  tryUnlink(HANDOFF);
  return { code: 0, out: out };
}

let res;
try { res = main(); } catch { res = { code: 3, out: '' }; }
if (res.out) { process.stdout.write(res.out, () => process.exit(res.code)); }
else { process.exit(res.code); }
