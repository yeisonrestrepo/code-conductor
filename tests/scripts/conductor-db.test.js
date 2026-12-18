import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanGitEnv } from '../helpers/git-env.js';

const SCRIPT = fileURLToPath(new URL('../../scripts/conductor-db.mjs', import.meta.url));
const CHILD = fileURLToPath(new URL('../../scripts/child-process.mjs', import.meta.url));
const CONTRACT = fileURLToPath(new URL('../../scripts/snap-contract.mjs', import.meta.url));

// The runner's Node needs the experimental flag only on 22.5.x–22.x; adding it
// on >=22.5 is harmless (accepted no-op on 23+). `--no-warnings` suppresses the
// `ExperimentalWarning: SQLite ...` stderr line (emitted on 22.5–22.x) so exact
// stderr assertions below hold on every Node. Mirrors the cc-implement hook flags.
const [maj, min] = process.versions.node.split('.').map(Number);
const NEEDS_FLAG = maj > 22 || (maj === 22 && min >= 5);
const FLAG = NEEDS_FLAG ? ['--experimental-sqlite', '--no-warnings'] : [];

// node:sqlite present on this runner? If not, the whole suite is meaningless.
let HAS_SQLITE = false;
try { execFileSync(process.execPath, [...FLAG, '-e', "require('node:sqlite')"], { stdio: 'ignore' }); HAS_SQLITE = true; } catch { /* skip below */ }

const CLEAN_ENV = cleanGitEnv();
function runDb(args, { cwd, env, input } = {}) {
  return spawnSync(process.execPath, [...FLAG, SCRIPT, ...args], {
    cwd, encoding: 'utf8',
    env: env ?? CLEAN_ENV,
    input,
  });
}

const MAX_SNAP = 10 * 1024 * 1024;

// Reads rows back using an out-of-band DatabaseSync in the runner itself.
async function readRows(dbPath) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  try { return db.prepare('SELECT plan_file, task_id, state, updated_at FROM task_state ORDER BY task_id').all(); }
  finally { db.close(); }
}

let repo;
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), `cc-db-${randomUUID()}-`));
  execFileSync('git', ['init', '-q'], { cwd: repo, env: cleanGitEnv() });
});
afterEach(() => {
  // On Windows the db + `-wal`/`-shm` sidecars can stay briefly locked after the
  // child exits (delayed handle release), so a bare rmSync races and throws
  // EBUSY/EPERM. `maxRetries`/`retryDelay` (Node fs) back off, and the try/catch
  // makes teardown best-effort — a stuck temp dir must never fail an otherwise
  // green test. `os.tmpdir()` is reaped by the OS regardless.
  try {
    rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch { /* leave it for the OS temp reaper; do not fail the suite */ }
});

describe.skipIf(!HAS_SQLITE)('conductor-db record (happy path)', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('creates the db and records one row', async () => {
    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(existsSync(dbPath())).toBe(true);
    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ plan_file: 'plan.md', task_id: 'T-001', state: 'X' });
  });

  it('upserts: second record for same key replaces state, no duplicate row', async () => {
    runDb(['record', 'plan.md', 'T-001', '>'], { cwd: repo });
    runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('X');
  });

  it('updated_at is full-millisecond ISO-8601 UTC', async () => {
    runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    const [row] = await readRows(dbPath());
    expect(row.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('WAL journal_mode and user_version=2 are set', async () => {
    runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath());
    try {
      expect(db.prepare('PRAGMA user_version').get().user_version).toBe(2);
      expect(String(db.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase()).toBe('wal');
    } finally { db.close(); }
  });

  it('stores a single-quote in plan_file/task_id verbatim (parameter-bound, no panic)', async () => {
    const r = runDb(['record', "it's-plan.md", "T-001'; DROP TABLE task_state;--", 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].plan_file).toBe("it's-plan.md");
    expect(rows[0].task_id).toBe("T-001'; DROP TABLE task_state;--");   // stored literally, not executed
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db record (input validation)', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('rejects a state outside the enum: exit 0, warns, writes nothing', async () => {
    const r = runDb(['record', 'plan.md', 'T-001', 'Z'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(r.stderr.toLowerCase()).toContain('state');
    expect(existsSync(dbPath()) ? await readRows(dbPath()) : []).toHaveLength(0);
  });

  it('rejects a multi-character state before the SQL CHECK (exact Set membership)', async () => {
    const r = runDb(['record', 'plan.md', 'T-001', 'XX'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(r.stderr.toLowerCase()).toContain('state');
    expect(existsSync(dbPath()) ? await readRows(dbPath()) : []).toHaveLength(0);
  });

  it('rejects empty / whitespace-only task_id', async () => {
    const r = runDb(['record', 'plan.md', '   ', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(existsSync(dbPath()) ? await readRows(dbPath()) : []).toHaveLength(0);
  });

  it('rejects a plan_file longer than 512 chars (not truncated)', async () => {
    const huge = 'a'.repeat(600);
    const r = runDb(['record', huge, 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(existsSync(dbPath()) ? await readRows(dbPath()) : []).toHaveLength(0);
  });

  it('trims a valid task_id before storing', async () => {
    runDb(['record', 'plan.md', '  T-007  ', 'X'], { cwd: repo });
    const rows = await readRows(dbPath());
    expect(rows[0].task_id).toBe('T-007');
  });

  it('applies the 512 cap AFTER trimming (surrounding whitespace does not count)', async () => {
    const padded = '  ' + 'T'.repeat(512) + '  ';   // 516 raw chars, 512 after trim
    const r = runDb(['record', 'plan.md', padded, 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].task_id.length).toBe(512);        // trimmed to exactly the cap, accepted
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db CLI discipline', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('unknown subcommand: exit 0, one exact usage line, no db', async () => {
    const r = runDb(['frobnicate'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    // Exactly one line, exact text (the token is JSON.stringify'd so it is quoted).
    expect(r.stderr).toBe(
      'CONDUCTOR_DB: unknown subcommand "frobnicate"; ' +
      'usage: conductor-db.mjs record <plan_file> <task_id> <state> | init\n'
    );
    expect(existsSync(dbPath())).toBe(false);
  });

  it('no subcommand at all: exit 0, usage line naming the empty subcommand', async () => {
    const r = runDb([], { cwd: repo });
    expect(r.status).toBe(0);
    // sub is undefined -> `sub ?? ''` -> JSON.stringify('') -> the empty quoted token.
    expect(r.stderr).toBe(
      'CONDUCTOR_DB: unknown subcommand ""; ' +
      'usage: conductor-db.mjs record <plan_file> <task_id> <state> | init\n'
    );
  });

  it('subcommand matching is case-sensitive: RECORD is unknown, not dispatched', async () => {
    const r = runDb(['RECORD', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe(
      'CONDUCTOR_DB: unknown subcommand "RECORD"; ' +
      'usage: conductor-db.mjs record <plan_file> <task_id> <state> | init\n'
    );
    expect(existsSync(dbPath())).toBe(false);   // never reached record's body
  });

  it('record with too few args: exit 0, usage warning, writes nothing', async () => {
    const r = runDb(['record', 'plan.md'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(existsSync(dbPath()) ? await readRows(dbPath()) : []).toHaveLength(0);
  });

  it('record with too many args: exit 0, exact usage line, no db created', async () => {
    const r = runDb(['record', 'plan.md', 'T-001', 'X', 'extra'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    // Strict `!== 3` reject, symmetric with init's `!== 0`; runs before any db work.
    expect(r.stderr).toBe(
      'CONDUCTOR_DB: usage: conductor-db.mjs record <plan_file> <task_id> <state> | init\n'
    );
    expect(existsSync(dbPath())).toBe(false);
  });

  it('init is silent on success and creates the db', async () => {
    const r = runDb(['init'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe('');
    expect(existsSync(dbPath())).toBe(true);
  });

  it('init with any trailing arg: exit 0, exact usage line, no db created', async () => {
    const r = runDb(['init', 'oops'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe(
      'CONDUCTOR_DB: usage: conductor-db.mjs record <plan_file> <task_id> <state> | init\n'
    );
    // The arg-count guard runs BEFORE resolveRoot/withDb, so nothing is created.
    expect(existsSync(dbPath())).toBe(false);
  });
});

import { mkdirSync, realpathSync } from 'node:fs';

describe.skipIf(!HAS_SQLITE)('conductor-db plan_file normalization', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('same plan from two different CWDs yields exactly one row', async () => {
    const nested = join(repo, 'a', 'b', 'c');
    mkdirSync(nested, { recursive: true });
    // Canonicalize the root: on macOS os.tmpdir() is the /var symlink while git's
    // toplevel (and the child's process.cwd()) are the physical /private/var path.
    // An absolute plan arg in symlink form would not be realpath'd by path.resolve,
    // producing a cross-namespace key that never dedups. The real hook passes
    // repo-relative paths (always physical via cwd), so this only affects the test.
    // The native realpath also expands a Windows 8.3 tmpdir (RUNNER~1) [BUG-058].
    const plan = join(realpathSync.native(repo), 'docs', 'plan.md');

    // Absolute path from repo root, then the same plan referenced from a deep CWD.
    runDb(['record', plan, 'T-001', '>'], { cwd: repo });
    runDb(['record', '../../../docs/plan.md', 'T-001', 'X'], { cwd: nested });

    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].plan_file).toBe('docs/plan.md');   // repo-relative POSIX
    expect(rows[0].state).toBe('X');
  });

  it('a plan resolving outside the root is stored verbatim (../ key), not rejected', async () => {
    // Reference a file one level above the repo root: normalization yields a
    // leading `../`. Per the outside-root constraint this is accepted and stored,
    // subject only to the empty/512-char caps.
    const r = runDb(['record', '../outside-plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    const rows = await readRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].plan_file.startsWith('../')).toBe(true);
  });
});

import { cpSync } from 'node:fs';

const NO_GIT_ENV = { ...process.env, PATH: '' };

describe.skipIf(!HAS_SQLITE)('conductor-db root resolution fallbacks', () => {
  it('Fallback A: finds repo root via .git walk when git is unavailable', async () => {
    // repo already has a real .git (from beforeEach git init). Disable git and
    // run from a deep subdir; the walk must climb to `repo`.
    const nested = join(repo, 'x', 'y');
    mkdirSync(nested, { recursive: true });
    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: nested, env: NO_GIT_ENV });
    expect(r.status).toBe(0);
    expect(existsSync(join(repo, '.conductor', 'cache.db'))).toBe(true);
  });

  it('Fallback B: script-dir parent is root when git fails and no .git exists', async () => {
    // Copy the script into an isolated tree with NO .git anywhere, so both git
    // and the .git-walk fail and only the script-dir fallback remains.
    const tree = mkdtempSync(join(tmpdir(), `cc-db-nogit-${randomUUID()}-`));
    try {
      const scriptsDir = join(tree, 'scripts');
      mkdirSync(scriptsDir, { recursive: true });
      cpSync(SCRIPT, join(scriptsDir, 'conductor-db.mjs'));
      cpSync(CONTRACT, join(scriptsDir, 'snap-contract.mjs'));
      cpSync(CHILD, join(scriptsDir, 'child-process.mjs'));
      const r = spawnSync(process.execPath,
        [...FLAG, join(scriptsDir, 'conductor-db.mjs'), 'record', 'plan.md', 'T-001', 'X'],
        { cwd: scriptsDir, encoding: 'utf8', env: NO_GIT_ENV });
      expect(r.status).toBe(0);
      // <root> = scripts/.. = tree ; db lands at tree/.conductor/cache.db
      expect(existsSync(join(tree, '.conductor', 'cache.db'))).toBe(true);
    } finally {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  it('Fallback B: goes up one extra level when deployed under .claude/scripts', () => {
    // Same as above, but scripts/ is nested one level deeper under .claude/, as
    // a real deployProject() output would produce - the fallback must not stop
    // at .claude/ and mistake it for the project root.
    const tree = mkdtempSync(join(tmpdir(), `cc-db-nogit-claude-${randomUUID()}-`));
    try {
      const scriptsDir = join(tree, '.claude', 'scripts');
      mkdirSync(scriptsDir, { recursive: true });
      cpSync(SCRIPT, join(scriptsDir, 'conductor-db.mjs'));
      cpSync(CONTRACT, join(scriptsDir, 'snap-contract.mjs'));
      cpSync(CHILD, join(scriptsDir, 'child-process.mjs'));
      const r = spawnSync(process.execPath,
        [...FLAG, join(scriptsDir, 'conductor-db.mjs'), 'record', 'plan.md', 'T-001', 'X'],
        { cwd: scriptsDir, encoding: 'utf8', env: NO_GIT_ENV });
      expect(r.status).toBe(0);
      // <root> = .claude/scripts/../.. = tree ; db lands at tree/.conductor/cache.db
      expect(existsSync(join(tree, '.conductor', 'cache.db'))).toBe(true);
      expect(existsSync(join(tree, '.claude', '.conductor'))).toBe(false);
    } finally {
      rmSync(tree, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db node:sqlite unavailable', () => {
  const BLOCK = new URL('./fixtures/block-sqlite.mjs', import.meta.url).href;

  it('exits 0 with exactly one CONDUCTOR_DB stderr line, nothing on stdout, no db', () => {
    const r = spawnSync(process.execPath,
      [...FLAG, '--import', BLOCK, SCRIPT, 'record', 'plan.md', 'T-001', 'X'],
      { cwd: repo, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(r.stderr.toLowerCase()).toContain('node:sqlite');
    // The intentional degradation message — distinguishes the handled branch from
    // the generic `main().catch` "unexpected:" fallthrough (which also mentions node:sqlite).
    expect(r.stderr).toContain('skipping cache write');
    expect(existsSync(join(repo, '.conductor', 'cache.db'))).toBe(false);
  });
});

import { writeFileSync, readdirSync, readFileSync } from 'node:fs';

describe.skipIf(!HAS_SQLITE)('conductor-db corrupt-db recovery', () => {
  const conductorDir = () => join(repo, '.conductor');
  const dbPath = () => join(conductorDir(), 'cache.db');

  it('backs up a corrupt db aside (colon-free name), clears stale sidecars, recreates it', async () => {
    mkdirSync(conductorDir(), { recursive: true });
    writeFileSync(dbPath(), 'this is not a sqlite database');   // garbage main file
    writeFileSync(`${dbPath()}-wal`, 'stale wal');              // orphaned sidecars whose
    writeFileSync(`${dbPath()}-shm`, 'stale shm');              // headers would panic a fresh open
    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);

    const backups = readdirSync(conductorDir()).filter((f) => f.startsWith('cache.db.corrupt.'));
    expect(backups).toHaveLength(1);
    expect(backups[0]).not.toContain(':');          // Windows-safe
    // The stale sidecars were cleared. (The fresh db may create its own `-wal`/
    // `-shm`; assert only that no sidecar still carries the OLD 'stale' bytes,
    // which avoids coupling to the script's own WAL lifecycle across platforms.)
    for (const suffix of ['-wal', '-shm']) {
      const p = `${dbPath()}${suffix}`;
      if (existsSync(p)) expect(readFileSync(p, 'utf8')).not.toContain('stale');
    }
    const rows = await readRows(dbPath());           // fresh db opened cleanly, write succeeded
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('X');
  });

  it.skipIf(process.platform === 'win32')('degrades to exit 0 without throwing when the db dir is read-only', () => {
    // Force every recovery hop (rename/unlink/create) to fail; the script must
    // still exit 0 and never throw. (Skipped on win32: chmod there, Git's included, does
    // not make a directory read-only, so the guard below would not fire.)
    mkdirSync(conductorDir(), { recursive: true });
    writeFileSync(dbPath(), 'not a database');
    let readonly = false;
    try { execFileSync('chmod', ['555', conductorDir()]); readonly = true; } catch { /* skip */ }
    if (!readonly) return;
    try {
      const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
      expect(r.status).toBe(0);
      expect(r.stderr).toContain('CONDUCTOR_DB:');
    } finally {
      execFileSync('chmod', ['755', conductorDir()]);   // let afterEach clean up
    }
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db non-regular file at db path', () => {
  const conductorDir = () => join(repo, '.conductor');
  const dbPath = () => join(conductorDir(), 'cache.db');

  it('renames a directory-at-path aside (never rm -r) and creates a fresh db', async () => {
    mkdirSync(dbPath(), { recursive: true });                  // cache.db is a DIRECTORY
    writeFileSync(join(dbPath(), 'keep.txt'), 'sentinel');     // proves no rm -r
    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);

    const moved = readdirSync(conductorDir()).filter((f) => f.startsWith('cache.db.corrupt.'));
    expect(moved).toHaveLength(1);
    expect(existsSync(join(conductorDir(), moved[0], 'keep.txt'))).toBe(true);   // contents survived the move
    const rows = await readRows(dbPath());                      // cache.db is now a real db
    expect(rows).toHaveLength(1);
  });

  it('moves a .conductor squatting FILE aside and creates the directory', async () => {
    writeFileSync(conductorDir(), 'i am a file, not a directory');   // .conductor is a regular file
    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    // The squatting file was renamed aside (never deleted); .conductor is now a dir.
    const moved = readdirSync(repo).filter((f) => f.startsWith('.conductor.corrupt.'));
    expect(moved).toHaveLength(1);
    const rows = await readRows(dbPath());                            // fresh db created inside the new dir
    expect(rows).toHaveLength(1);
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db forward compatibility', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('does not write or downgrade a db whose user_version is newer than the supported schema', async () => {
    // Simulate a FUTURE schema: valid sqlite file, user_version = 3, no task_state table.
    const { DatabaseSync } = await import('node:sqlite');
    mkdirSync(join(repo, '.conductor'), { recursive: true });
    const seed = new DatabaseSync(dbPath());
    seed.exec('PRAGMA user_version = 3;');
    seed.close();

    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('CONDUCTOR_DB:');
    expect(r.stderr.toLowerCase()).toContain('newer');

    const check = new DatabaseSync(dbPath());
    try {
      expect(check.prepare('PRAGMA user_version').get().user_version).toBe(3);   // not downgraded
      const t = check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='task_state'").get();
      expect(t).toBeUndefined();                                                 // no table created, no write
    } finally { check.close(); }
  });
});

// Pinned regression: the table-existence self-heal (added in T-001's openReady
// via `|| !tableExists(db)`) must survive later edits. Passes from T-001 onward.
describe.skipIf(!HAS_SQLITE)('conductor-db schema self-heal', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  it('self-heals an interrupted state: user_version=1 but task_state table missing', async () => {
    // Simulate a crash between the version bump and CREATE (or a later DROP):
    // the header claims v1 yet the table is absent. openReady must detect this
    // via tableExists (independent of user_version) and re-apply the schema.
    const { DatabaseSync } = await import('node:sqlite');
    mkdirSync(join(repo, '.conductor'), { recursive: true });
    const seed = new DatabaseSync(dbPath());
    seed.exec('PRAGMA user_version = 1;');   // header says v1, but no table created
    seed.close();

    const r = runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    expect(r.status).toBe(0);
    const rows = await readRows(dbPath());   // table recreated, write landed — no "no such table" crash
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('X');
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db v2 migration', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');
  async function tables(p) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(p);
    try {
      return db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
    } finally { db.close(); }
  }

  it('init creates all four tables, two indexes, and user_version=2', async () => {
    runDb(['init'], { cwd: repo });
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath());
    try {
      expect(db.prepare('PRAGMA user_version').get().user_version).toBe(2);
      const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
      expect(t).toEqual(expect.arrayContaining(['raw_history', 'sessions', 'snapshots', 'task_state']));
      const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name").all().map((r) => r.name);
      expect(idx).toEqual(['idx_raw_history_session', 'idx_snapshots_hash']);
    } finally { db.close(); }
  });

  it('migrates a pre-existing v1 db in place, preserving task_state rows', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    mkdirSync(join(repo, '.conductor'), { recursive: true });
    const seed = new DatabaseSync(dbPath());
    seed.exec('PRAGMA user_version = 1;');
    seed.exec("CREATE TABLE task_state (plan_file TEXT NOT NULL, task_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN (' ','>','X','!')), updated_at TEXT NOT NULL, PRIMARY KEY (plan_file, task_id)) WITHOUT ROWID;");
    seed.prepare('INSERT INTO task_state VALUES (?,?,?,?)').run('legacy.md', 'T-000', 'X', '2026-01-01T00:00:00.000Z');
    seed.close();

    const r = runDb(['init'], { cwd: repo });
    expect(r.status).toBe(0);
    const check = new DatabaseSync(dbPath());
    try {
      expect(check.prepare('PRAGMA user_version').get().user_version).toBe(2);
      const row = check.prepare("SELECT state FROM task_state WHERE plan_file='legacy.md' AND task_id='T-000'").get();
      expect(row.state).toBe('X');                                  // pre-existing row survived
      expect(check.prepare("SELECT count(*) c FROM sqlite_master WHERE type='table' AND name='sessions'").get().c).toBe(1);
    } finally { check.close(); }
  });

  it('DROP-free: a pre-existing third-party index on task_state survives the migration', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    mkdirSync(join(repo, '.conductor'), { recursive: true });
    const seed = new DatabaseSync(dbPath());
    seed.exec('PRAGMA user_version = 1;');
    seed.exec("CREATE TABLE task_state (plan_file TEXT NOT NULL, task_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN (' ','>','X','!')), updated_at TEXT NOT NULL, PRIMARY KEY (plan_file, task_id)) WITHOUT ROWID;");
    seed.exec('CREATE INDEX idx_thirdparty ON task_state (updated_at);');
    seed.close();

    runDb(['init'], { cwd: repo });
    const check = new DatabaseSync(dbPath());
    try {
      expect(check.prepare("SELECT count(*) c FROM sqlite_master WHERE type='index' AND name='idx_thirdparty'").get().c).toBe(1);
    } finally { check.close(); }
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db session / get-session', () => {
  it('creates a session and reads it back as fixed-key single-line JSON', async () => {
    runDb(['session', 's1', 'impl', 'my-spec', '0000000'], { cwd: repo });
    const r = runDb(['get-session', 's1'], { cwd: repo });
    expect(r.status).toBe(0);
    const obj = JSON.parse(r.stdout);
    expect(Object.keys(obj)).toEqual(['session_id', 'started_at', 'updated_at', 'phase', 'spec', 'git_commit_hash']);
    expect(obj).toMatchObject({ session_id: 's1', phase: 'impl', spec: 'my-spec', git_commit_hash: '0000000' });
    expect(r.stdout.endsWith('\n')).toBe(true);
    expect(r.stdout.trim().split('\n')).toHaveLength(1);
  });

  it('upsert preserves started_at and updates the mutable columns', async () => {
    runDb(['session', 's2', 'spec', 'a', '0000000'], { cwd: repo });
    const first = JSON.parse(runDb(['get-session', 's2'], { cwd: repo }).stdout);
    await new Promise((res) => setTimeout(res, 5));
    runDb(['session', 's2', 'impl', 'b', 'abc123'], { cwd: repo });
    const second = JSON.parse(runDb(['get-session', 's2'], { cwd: repo }).stdout);
    expect(second.started_at).toBe(first.started_at);          // creation time preserved
    expect(second.updated_at >= first.updated_at).toBe(true);   // refreshed
    expect(second).toMatchObject({ phase: 'impl', spec: 'b', git_commit_hash: 'abc123' });
  });

  it('empty optional fields serialize as "" never null; CR stays single-line', async () => {
    runDb(['session', 's3', '', 'has\rcr', '0000000'], { cwd: repo });
    const r = runDb(['get-session', 's3'], { cwd: repo });
    expect(r.stdout.trim().split('\n')).toHaveLength(1);        // \r escaped, one line
    const obj = JSON.parse(r.stdout);
    expect(obj.phase).toBe('');
    expect(obj.spec).toBe('has\rcr');
  });

  it('get-session miss writes zero bytes, exit 0', () => {
    const r = runDb(['get-session', 'nope'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });

  it('rejects whitespace-only session_id as empty', () => {
    const r = runDb(['session', '   ', 'p', 's', '0000000'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('session_id is empty');
    expect(r.stdout).toBe('');
  });

  it('accepts a non-whitespace control-char session_id as an opaque key (not rejected by trim)', () => {
    const key = '\x01\x02ctrl';                    // C0 controls: trim leaves them intact
    const w = runDb(['session', key, 'p', 's', '0000000'], { cwd: repo });
    expect(w.status).toBe(0);
    expect(w.stderr).toBe('');                          // accepted, no rejection line
    const r = runDb(['get-session', key], { cwd: repo });
    expect(JSON.parse(r.stdout).session_id).toBe(key);  // stored + read back verbatim
  });

  it('rejects wrong arg count (too few AND over-supply) with the usage line', () => {
    const few = runDb(['session', 's1', 'impl'], { cwd: repo });
    expect(few.stderr).toBe(`CONDUCTOR_DB: ${'usage: conductor-db.mjs session <session_id> <phase> <spec> <git_commit_hash>'}\n`);
    const many = runDb(['get-session', 's1', 'extra'], { cwd: repo });
    expect(many.stderr).toBe(`CONDUCTOR_DB: ${'usage: conductor-db.mjs get-session <session_id>'}\n`);
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db snapshot / get-snapshot', () => {
  it('stores a snapshot from stdin and returns it byte-for-byte (+ one \\n)', () => {
    const payload = '{"v":1,"note":"hello"}';
    const w = runDb(['snapshot', 'deadbee'], { cwd: repo, input: payload });
    expect(w.status).toBe(0);
    expect(w.stdout).toBe('');
    const r = runDb(['get-snapshot', 'deadbee'], { cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(payload + '\n');
  });

  it('get-snapshot returns the NEWEST blob for a hash (ORDER BY id DESC)', () => {
    runDb(['snapshot', 'h1'], { cwd: repo, input: 'first' });
    runDb(['snapshot', 'h1'], { cwd: repo, input: 'second' });
    const r = runDb(['get-snapshot', 'h1'], { cwd: repo });
    expect(r.stdout).toBe('second\n');
  });

  it('round-trips a >128 KiB payload (proves no ARG_MAX ceiling — payload via stdin)', () => {
    const big = 'x'.repeat(200 * 1024);
    runDb(['snapshot', 'bigh'], { cwd: repo, input: big });
    const r = runDb(['get-snapshot', 'bigh'], { cwd: repo });
    expect(r.stdout).toBe(big + '\n');
  });

  it('rejects a payload over 10 MiB without writing (message cites the limit)', () => {
    const over = Buffer.alloc(MAX_SNAP + 1, 0x61);   // 10 MiB + 1 byte of 'a'
    const w = runDb(['snapshot', 'toobig'], { cwd: repo, input: over });
    expect(w.status).toBe(0);
    expect(w.stderr).toContain('snap_json exceeds 10485760 bytes (10 MiB); rejected');
    expect(runDb(['get-snapshot', 'toobig'], { cwd: repo }).stdout).toBe('');   // nothing stored
  });

  it('rejects an empty stdin stream as an argument violation', () => {
    const w = runDb(['snapshot', 'emptyh'], { cwd: repo, input: '' });
    expect(w.status).toBe(0);
    expect(w.stderr).toContain('snap_json is empty');
    expect(runDb(['get-snapshot', 'emptyh'], { cwd: repo }).stdout).toBe('');
  });

  it('rejects malformed UTF-8 (fatal decoder), never storing U+FFFD', () => {
    const bad = Buffer.from([0xff, 0xfe, 0x00, 0x80]);   // invalid UTF-8
    const w = runDb(['snapshot', 'badutf'], { cwd: repo, input: bad });
    expect(w.status).toBe(0);
    expect(w.stderr).toContain('snap_json is not valid UTF-8; rejected');
    expect(runDb(['get-snapshot', 'badutf'], { cwd: repo }).stdout).toBe('');
  });

  it('does not hang when stdin is closed with no data (spawnSync timeout guard)', () => {
    const w = spawnSync(process.execPath, [...FLAG, SCRIPT, 'snapshot', 'nohang'],
      { cwd: repo, encoding: 'utf8', timeout: 5000 });   // no `input` -> stdin closed at EOF
    expect(w.signal).toBe(null);          // not killed by timeout
    expect(w.status).toBe(0);
    expect(w.stderr).toContain('snap_json is empty');
  });

  it('rejects arg over-supply and whitespace-only hash', () => {
    expect(runDb(['snapshot', 'h', 'extra'], { cwd: repo, input: 'x' }).stderr)
      .toBe('CONDUCTOR_DB: usage: conductor-db.mjs snapshot <git_commit_hash>\n');
    expect(runDb(['snapshot', '   '], { cwd: repo, input: 'x' }).stderr)
      .toContain('git_commit_hash is empty');
  });

  it('get-snapshot miss writes zero bytes', () => {
    expect(runDb(['get-snapshot', 'absent'], { cwd: repo }).stdout).toBe('');
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db history', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');
  async function historyRows(p) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(p);
    try { return db.prepare('SELECT session_id, kind, content FROM raw_history ORDER BY id').all(); }
    finally { db.close(); }
  }

  it('appends rows from stdin (no query subcommand exists — read out-of-band)', async () => {
    runDb(['history', 's1', 'stdout'], { cwd: repo, input: 'line one' });
    runDb(['history', 's1', 'stderr'], { cwd: repo, input: 'line two' });
    const rows = await historyRows(dbPath());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ session_id: 's1', kind: 'stdout', content: 'line one' });
    expect(rows[1]).toMatchObject({ session_id: 's1', kind: 'stderr', content: 'line two' });
  });

  it('accepts an empty kind (optional) but rejects empty content', async () => {
    runDb(['history', 's2', ''], { cwd: repo, input: 'body' });
    const rows = await historyRows(dbPath());
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('');
    const w = runDb(['history', 's2', 'k'], { cwd: repo, input: '' });
    expect(w.stderr).toContain('content is empty');
  });

  it('rejects content over 1 MiB (message cites the limit)', () => {
    const over = Buffer.alloc(1024 * 1024 + 1, 0x62);
    const w = runDb(['history', 's3', 'k'], { cwd: repo, input: over });
    expect(w.status).toBe(0);
    expect(w.stderr).toContain('content exceeds 1048576 bytes (1 MiB); rejected');
  });

  it('rejects wrong arg count and whitespace-only session_id', () => {
    expect(runDb(['history', 's1'], { cwd: repo, input: 'x' }).stderr)
      .toBe('CONDUCTOR_DB: usage: conductor-db.mjs history <session_id> <kind>\n');
    expect(runDb(['history', 's1', 'k', 'extra'], { cwd: repo, input: 'x' }).stderr)
      .toBe('CONDUCTOR_DB: usage: conductor-db.mjs history <session_id> <kind>\n');
    expect(runDb(['history', '   ', 'k'], { cwd: repo, input: 'x' }).stderr)
      .toContain('session_id is empty');
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db query degradation + isolation', () => {
  const BLOCK = new URL('./fixtures/block-sqlite.mjs', import.meta.url).href;

  it('a query with node:sqlite absent writes zero bytes + one stderr line, exit 0', () => {
    // Seed a real session first (with sqlite present), then query with sqlite blocked.
    runDb(['session', 's1', 'p', 's', '0000000'], { cwd: repo });
    const r = spawnSync(process.execPath, [...FLAG, '--import', BLOCK, SCRIPT, 'get-session', 's1'],
      { cwd: repo, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');                       // zero bytes, not {} or null
    expect(r.stderr).toContain('node:sqlite unavailable, skipping cache write');
  });

  it('a payload subcommand still validates stdin before the node:sqlite import fails', () => {
    const r = spawnSync(process.execPath, [...FLAG, '--import', BLOCK, SCRIPT, 'snapshot', 'h'],
      { cwd: repo, encoding: 'utf8', input: '' });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain('snap_json is empty');   // stdin validated (read precedes withDb)
  });

  it('isolation guard: subcommands honor cwd and never touch the real project cache', () => {
    // Every runDb here targets the temp `repo`; assert the write landed there and
    // that nothing resolved to a different root. (Real-root protection is structural:
    // resolveRoot uses git toplevel / .git walk from cwd=repo.)
    runDb(['session', 'guard', 'p', 's', '0000000'], { cwd: repo });
    expect(existsSync(join(repo, '.conductor', 'cache.db'))).toBe(true);
    const outside = join(repo, '..', '.conductor', 'cache.db');
    expect(existsSync(outside)).toBe(false);            // parent dir untouched
  });

  it('migration-failure recovery: corrupt bytes at the db path rebuild a fresh v2 db', async () => {
    const conductorDir = join(repo, '.conductor');
    const dbPath = join(conductorDir, 'cache.db');
    mkdirSync(conductorDir, { recursive: true });
    writeFileSync(dbPath, 'notadb corrupt bytes');   // fd opened+written+CLOSED synchronously here

    const r = runDb(['session', 's1', 'p', 's', '0000000'], { cwd: repo });
    expect(r.status).toBe(0);                          // fail-open
    expect(r.stderr).toBe('');                         // successful backupAside recovery is SILENT (zero CONDUCTOR_DB lines)

    const moved = readdirSync(conductorDir).filter((f) => f.startsWith('cache.db.corrupt.'));
    expect(moved).toHaveLength(1);                     // bad file moved aside, never rm -r'd

    const { DatabaseSync } = await import('node:sqlite');
    const check = new DatabaseSync(dbPath);            // fresh db opened cleanly
    try {
      expect(check.prepare('PRAGMA user_version').get().user_version).toBe(2);   // rebuilt at v2
      const t = check.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((x) => x.name);
      expect(t).toEqual(expect.arrayContaining(['raw_history', 'sessions', 'snapshots', 'task_state']));
      expect(check.prepare("SELECT session_id FROM sessions WHERE session_id='s1'").get().session_id).toBe('s1');  // write landed
    } finally { check.close(); }
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db retention purge', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');

  // Boundary cases need hundreds of rows. Driving that through the CLI is
  // hundreds of process spawns, so rows are bulk inserted on the runner's own
  // connection and ONE real CLI write then triggers the purge. Every seed count
  // below is stated net of that write.
  async function withRunnerDb(fn) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath());
    try { return fn(db); } finally { db.close(); }
  }

  const seedSnapshots = (hashes, createdAt = new Date().toISOString()) => withRunnerDb((db) => {
    db.exec('BEGIN');
    const st = db.prepare('INSERT INTO snapshots (git_commit_hash, created_at, snap_json) VALUES (?, ?, ?)');
    for (const h of hashes) st.run(h, createdAt, `seed-${h}`);
    db.exec('COMMIT');
  });

  const seedHistory = (sessions) => withRunnerDb((db) => {
    db.exec('BEGIN');
    const st = db.prepare("INSERT INTO raw_history (session_id, created_at, kind, content) VALUES (?, ?, 'k', 'c')");
    for (const s of sessions) st.run(s, new Date().toISOString());
    db.exec('COMMIT');
  });

  const countOf = (table) => withRunnerDb((db) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  const distinctHashes = () => withRunnerDb((db) =>
    db.prepare('SELECT COUNT(DISTINCT git_commit_hash) AS n FROM snapshots').get().n);
  const rowsForHash = (h) => withRunnerDb((db) =>
    db.prepare('SELECT snap_json FROM snapshots WHERE git_commit_hash = ? ORDER BY id').all(h));

  beforeEach(() => { runDb(['init'], { cwd: repo }); });   // schema must exist before out-of-band seeding

  it('bound 1 boundary: 2 seeded + 1 write = 3 rows on one hash, nothing deleted', async () => {
    await seedSnapshots(['h1', 'h1']);
    const w = runDb(['snapshot', 'h1'], { cwd: repo, input: 'newest' });
    expect(w.status).toBe(0);
    expect(await countOf('snapshots')).toBe(3);
  });

  it('bound 1 boundary: 3 seeded + 1 write = 4 rows, trimmed to the newest 3', async () => {
    await seedSnapshots(['h1', 'h1', 'h1']);
    runDb(['snapshot', 'h1'], { cwd: repo, input: 'newest' });
    const rows = await rowsForHash('h1');
    expect(rows.map(r => r.snap_json)).toEqual(['seed-h1', 'seed-h1', 'newest']);
  });

  it('never deletes the row the current command inserted', async () => {
    await seedSnapshots(Array(10).fill('h1'));
    runDb(['snapshot', 'h1'], { cwd: repo, input: 'newest' });
    expect(await countOf('snapshots')).toBe(3);
    expect(runDb(['get-snapshot', 'h1'], { cwd: repo }).stdout).toBe('newest\n');
  });

  it('get-snapshot is unaffected for every hash that still has a row', async () => {
    await seedSnapshots(['a', 'a', 'a', 'b']);
    runDb(['snapshot', 'a'], { cwd: repo, input: 'a-new' });
    expect(runDb(['get-snapshot', 'a'], { cwd: repo }).stdout).toBe('a-new\n');
    expect(runDb(['get-snapshot', 'b'], { cwd: repo }).stdout).toBe('seed-b\n');
  });

  it('ignores the clock: 1970-stamped rows under every bound survive', async () => {
    await seedSnapshots(['c1', 'c2', 'c3'], '1970-01-01T00:00:00.000Z');
    runDb(['snapshot', 'c4'], { cwd: repo, input: 'now' });
    expect(await countOf('snapshots')).toBe(4);
  });

  it('a purge failure exits 0, keeps the inserted row, and warns exactly once', async () => {
    // A BEFORE DELETE trigger fires per row, so the fixture must seed PAST a
    // bound: 3 rows on one hash make the CLI write a 4th and give bound 1 a row
    // to delete. A 2-row fixture produces a DELETE that matches nothing, a
    // trigger that never fires, and a green test that asserted nothing.
    await seedSnapshots(['boom', 'boom', 'boom']);
    await withRunnerDb((db) => db.exec(
      "CREATE TRIGGER purge_boom BEFORE DELETE ON snapshots BEGIN SELECT RAISE(ABORT, 'boom'); END;"
    ));
    const w = runDb(['snapshot', 'boom'], { cwd: repo, input: 'survivor' });
    expect(w.status).toBe(0);
    expect(w.stdout).toBe('');
    // Scoped count: other legitimate non-fatal warns may co-occur on some hosts.
    const hits = w.stderr.split('\n').filter(l => l.includes('retention purge skipped (snapshots):'));
    expect(hits).toHaveLength(1);
    expect(await countOf('snapshots')).toBe(4);           // insert committed, nothing deleted
    expect(runDb(['get-snapshot', 'boom'], { cwd: repo }).stdout).toBe('survivor\n');
  });

  it('bound 2 boundary: 199 seeded + 1 write = 200 rows, nothing deleted', async () => {
    const seed = [];
    for (let i = 0; i < 99; i++) seed.push(`s${i}`, `s${i}`);   // 198 rows over 99 hashes
    seed.push('s99');                                           // 199 rows over 100 hashes
    await seedSnapshots(seed);
    runDb(['snapshot', 'fresh'], { cwd: repo, input: 'n' });
    expect(await countOf('snapshots')).toBe(200);
  });

  it('bound 2 boundary: 200 seeded + 1 write = 201 rows, trimmed to the soft cap', async () => {
    const seed = [];
    for (let i = 0; i < 100; i++) seed.push(`s${i}`, `s${i}`);  // 200 rows over 100 hashes
    await seedSnapshots(seed);
    runDb(['snapshot', 'fresh'], { cwd: repo, input: 'n' });
    expect(await countOf('snapshots')).toBe(200);
    expect(await distinctHashes()).toBe(101);                   // every hash keeps its floor row
  });

  it('bound 2 settles at max(softCap, distinctKeys) when every row is a floor', async () => {
    const seed = [];
    for (let i = 0; i < 299; i++) seed.push(`k${i}`);           // 299 single-row hashes
    await seedSnapshots(seed);
    runDb(['snapshot', 'k299'], { cwd: repo, input: 'n' });     // 300 rows, 300 hashes
    expect(await countOf('snapshots')).toBe(300);               // NOT 200 — the floor protects all of them
  });

  it('bound 3 boundary: 499 single-row hashes + 1 write = 500 rows, nothing deleted', async () => {
    const seed = [];
    for (let i = 0; i < 499; i++) seed.push(`m${String(i).padStart(4, '0')}`);
    await seedSnapshots(seed);
    runDb(['snapshot', 'm9999'], { cwd: repo, input: 'newest' });
    expect(await countOf('snapshots')).toBe(500);
  });

  it('bound 3 trims a floor-saturated table to exactly hardMax, oldest-first', async () => {
    const seed = [];
    for (let i = 0; i < 600; i++) seed.push(`m${String(i).padStart(4, '0')}`);
    await seedSnapshots(seed);
    runDb(['snapshot', 'm9999'], { cwd: repo, input: 'newest' });   // 601 rows, 601 hashes
    expect(await countOf('snapshots')).toBe(500);
    expect(runDb(['get-snapshot', 'm9999'], { cwd: repo }).stdout).toBe('newest\n');   // newest survives
    expect(runDb(['get-snapshot', 'm0000'], { cwd: repo }).stdout).toBe('');           // oldest evicted
  });

  it('raw_history keeps every row of a session: bound 1 is disabled', async () => {
    await seedHistory(Array(10).fill('s1'));
    runDb(['history', 's1', 'k'], { cwd: repo, input: 'tail' });
    expect(await countOf('raw_history')).toBe(11);   // an ordered log is never thinned in place
  });

  it('raw_history bound 2 boundary: 999 seeded + 1 write = 1000 rows, nothing deleted', async () => {
    await seedHistory(Array(999).fill('s1'));
    runDb(['history', 's1', 'k'], { cwd: repo, input: 'tail' });
    expect(await countOf('raw_history')).toBe(1000);
  });

  it('raw_history bound 2 boundary: 1000 seeded + 1 write = 1001 rows, oldest end truncated', async () => {
    await seedHistory(Array(1000).fill('s1'));
    runDb(['history', 's1', 'k'], { cwd: repo, input: 'tail' });
    expect(await countOf('raw_history')).toBe(1000);
    const newest = await withRunnerDb((db) =>
      db.prepare('SELECT content FROM raw_history ORDER BY id DESC LIMIT 1').get());
    expect(newest.content).toBe('tail');
  });

  it('raw_history bound 3 trims a floor-saturated table to hardMax', async () => {
    await seedHistory(Array.from({ length: 2000 }, (_, i) => `s${i}`));   // 2000 distinct sessions
    runDb(['history', 's2000', 'k'], { cwd: repo, input: 'tail' });       // 2001 rows, all floors
    expect(await countOf('raw_history')).toBe(2000);
  });

  it('cross-table isolation: a snapshots purge deletes from no other table', async () => {
    await seedSnapshots(['x', 'x', 'x']);
    await seedHistory(['s1', 's1']);
    runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    runDb(['session', 'sess', 'plan', 'spec', 'x'], { cwd: repo });
    runDb(['snapshot', 'x'], { cwd: repo, input: 'n' });   // fires bound 1
    expect(await countOf('snapshots')).toBe(3);
    expect(await countOf('raw_history')).toBe(2);
    expect(await countOf('sessions')).toBe(1);
    expect(await countOf('task_state')).toBe(1);
  });

  it('cross-table isolation: a raw_history purge deletes from no other table', async () => {
    await seedSnapshots(['y', 'y']);
    await seedHistory(Array(1000).fill('s1'));
    runDb(['record', 'plan.md', 'T-001', 'X'], { cwd: repo });
    runDb(['session', 'sess', 'plan', 'spec', 'y'], { cwd: repo });
    runDb(['history', 's1', 'k'], { cwd: repo, input: 'tail' });   // fires bound 2
    expect(await countOf('raw_history')).toBe(1000);
    expect(await countOf('snapshots')).toBe(2);
    expect(await countOf('sessions')).toBe(1);
    expect(await countOf('task_state')).toBe(1);
  });
});

// FEAT-030: purgeTable is driven in-process, because an end-to-end test of the real
// 256 MiB budget would have to write over 256 MiB. Small budgets exercise the same SQL.
const SCRIPT_URL = pathToFileURL(SCRIPT).href;
const SNAPSHOTS_DDL = 'CREATE TABLE snapshots (id INTEGER PRIMARY KEY, git_commit_hash TEXT NOT NULL, created_at TEXT NOT NULL, snap_json TEXT NOT NULL);';

describe('conductor-db module surface [FEAT-030]', () => {
  it('SNAPSHOT_RETENTION pins the snapshots call site: a 256 MiB budget over PRE_PARSE_MAX_BYTES rows', async () => {
    const { SNAPSHOT_RETENTION } = await import(SCRIPT_URL);
    const { PRE_PARSE_MAX_BYTES } = await import(pathToFileURL(CONTRACT).href);
    expect(SNAPSHOT_RETENTION).toEqual({
      table: 'snapshots', key: 'git_commit_hash', keepPerKey: 3, softCap: 200, hardMax: 500,
      byteBound: { column: 'snap_json', budget: 256 * 1024 * 1024, maxRowBytes: PRE_PARSE_MAX_BYTES },
    });
  });

  it('importing the module does not run the CLI', () => {
    const r = spawnSync(process.execPath, [...FLAG, '--input-type=module', '-e', `await import(${JSON.stringify(SCRIPT_URL)});`], {
      cwd: repo, encoding: 'utf8', env: CLEAN_ENV,
    });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');   // an unguarded main() would warn `unknown subcommand ""`
    expect(r.stdout).toBe('');
    expect(existsSync(join(repo, '.conductor'))).toBe(false);
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db byte budget [FEAT-030]', () => {
  let db, purgeTable, seen;
  beforeEach(async () => {
    ({ purgeTable } = await import(SCRIPT_URL));
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(':memory:');
    db.exec(SNAPSHOTS_DDL);
    seen = [];
  });
  afterEach(() => { db.close(); });

  // Rows are [hash, snap_json] in insertion (id) order.
  const seed = (rows) => {
    const st = db.prepare("INSERT INTO snapshots (git_commit_hash, created_at, snap_json) VALUES (?, 'c', ?)");
    for (const [h, j] of rows) st.run(h, j);
  };
  // Records every statement purgeTable prepares; `failOn` makes the matching one throw.
  const spy = (failOn) => ({
    prepare(sql) {
      seen.push(sql);
      if (failOn && sql.includes(failOn)) throw new Error('boom');
      return db.prepare(sql);
    },
  });
  const opts = (budget, maxRowBytes, rowBounds = {}) => ({
    table: 'snapshots', key: 'git_commit_hash', keepPerKey: null, softCap: 1000, hardMax: 1000,
    ...rowBounds, byteBound: { column: 'snap_json', budget, maxRowBytes },
  });
  const ids = () => db.prepare('SELECT id FROM snapshots ORDER BY id').all().map((r) => r.id);
  const byteSum = () => db.prepare('SELECT SUM(LENGTH(CAST(snap_json AS BLOB))) AS s FROM snapshots').get().s;
  const charSum = () => db.prepare('SELECT SUM(LENGTH(snap_json)) AS s FROM snapshots').get().s;
  const sizeQueries = () => seen.filter((sql) => sql.includes('CAST(snap_json AS BLOB)'));
  const x = (n) => 'x'.repeat(n);

  it('over the budget: the shortest oldest-first non-floor prefix goes and the sum ends at or under it', () => {
    seed([['a', x(30)], ['a', x(30)], ['a', x(30)], ['a', x(30)], ['a', x(30)], ['b', x(20)]]);   // 170 bytes; floors are ids 5 and 6
    purgeTable(db, opts(100, 40));
    expect(ids()).toEqual([4, 5, 6]);   // ids 1-3 cover the 70-byte excess; without id 3 the sum would be 110
    expect(byteSum()).toBe(80);
  });

  it('floor rows alone over the budget: every non-floor row goes, every hash keeps its newest row', () => {
    seed([['a', x(50)], ['a', x(50)], ['b', x(50)], ['c', x(50)]]);
    purgeTable(db, opts(100, 50));
    expect(ids()).toEqual([2, 3, 4]);
    expect(byteSum()).toBe(150);   // still over: the floor is never byte-bounded
  });

  it('a sum exactly at the budget deletes nothing', () => {
    seed([['a', x(25)], ['a', x(25)], ['a', x(25)], ['a', x(25)]]);
    purgeTable(spy(), opts(100, 50));
    expect(sizeQueries()).toHaveLength(1);   // the sum was measured, then left alone
    expect(ids()).toEqual([1, 2, 3, 4]);
  });

  it('size is counted in UTF-8 bytes, not characters', () => {
    const e = 'é'.repeat(20);   // 20 characters, 40 bytes
    seed([['a', e], ['a', e], ['a', e], ['b', x(10)]]);   // 130 bytes, 70 characters
    purgeTable(db, opts(100, 40));
    expect(ids()).toEqual([2, 3, 4]);
    expect(byteSum()).toBe(90);
    expect(charSum()).toBeLessThanOrEqual(100);
  });

  it('row count at the precondition threshold: no size query runs and an over-budget table is untouched', () => {
    seed(Array.from({ length: 10 }, (_, i) => [`h${i}`, x(50)]));   // 500 bytes, but 10 rows x 10 = 100
    purgeTable(spy(), opts(100, 10));
    expect(sizeQueries()).toEqual([]);
    expect(ids()).toHaveLength(10);
  });

  it('one row past the precondition threshold: the size query runs and the bound applies', () => {
    seed([...Array.from({ length: 10 }, () => ['a', x(50)]), ['b', x(50)]]);   // 11 rows x 10 = 110
    purgeTable(spy(), opts(100, 10));
    expect(sizeQueries().length).toBeGreaterThan(0);
    expect(byteSum()).toBe(100);   // ids 1-9 go, the floors of a and b stay
  });

  it('without byteBound, purgeTable never measures size (the raw_history shape)', () => {
    seed(Array.from({ length: 30 }, (_, i) => [`h${i}`, x(1000)]));
    const { byteBound, ...rowOnly } = opts(1, 1);
    purgeTable(spy(), rowOnly);
    expect(byteBound).toBeDefined();
    expect(sizeQueries()).toEqual([]);
    expect(ids()).toHaveLength(30);
  });

  it("a throw in the byte bound leaves purgeTable and keeps the row bounds' deletions", () => {
    seed([['a', x(10)], ['a', x(10)], ['a', x(10)], ['a', x(10)], ['a', x(10)]]);
    expect(() => purgeTable(spy('CAST('), opts(1, 10, { keepPerKey: 3 }))).toThrow('boom');
    expect(ids()).toEqual([3, 4, 5]);   // bound 1 ran and its DELETE stands
  });
});

describe.skipIf(!HAS_SQLITE)('conductor-db byte budget through the CLI [FEAT-030]', () => {
  const dbPath = () => join(repo, '.conductor', 'cache.db');
  async function withRunnerDb(fn) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbPath());
    try { return fn(db); } finally { db.close(); }
  }
  // The real budget cannot be reached cheaply, so `snapshots` becomes a view whose
  // `snap_json` is json() of a non-JSON value: only the byte bound reads that column,
  // so only the byte bound throws ("malformed JSON"). Rows live in `snap_store`.
  const seedThrowingView = (count) => withRunnerDb((db) => {
    db.exec(
      'ALTER TABLE snapshots RENAME TO snap_store;' +
      'CREATE VIEW snapshots AS SELECT id, git_commit_hash, created_at, json(snap_json) AS snap_json FROM snap_store;' +
      'CREATE TRIGGER snap_ins INSTEAD OF INSERT ON snapshots BEGIN ' +
      'INSERT INTO snap_store (git_commit_hash, created_at, snap_json) VALUES (NEW.git_commit_hash, NEW.created_at, NEW.snap_json); END;' +
      'CREATE TRIGGER snap_del INSTEAD OF DELETE ON snapshots BEGIN DELETE FROM snap_store WHERE id = OLD.id; END;'
    );
    const st = db.prepare("INSERT INTO snap_store (git_commit_hash, created_at, snap_json) VALUES (?, 'c', 'not json')");
    for (let i = 0; i < count; i++) st.run(`v${i}`);
  });
  const stored = () => withRunnerDb((db) => db.prepare('SELECT git_commit_hash, snap_json FROM snap_store ORDER BY id').all());
  const purgeWarns = (stderr) => stderr.split('\n').filter((l) => l.includes('retention purge skipped (snapshots):'));

  beforeEach(() => { runDb(['init'], { cwd: repo }); });

  it('CLI: 25 rows after the write stay under the threshold, so no size query and no warning', async () => {
    await seedThrowingView(24);
    const w = runDb(['snapshot', 'last'], { cwd: repo, input: 'survivor' });
    expect(w.status).toBe(0);
    expect(purgeWarns(w.stderr)).toEqual([]);   // 25 x 10 MiB is under 256 MiB
    expect(await stored()).toHaveLength(25);
  });

  it('CLI: a byte-bound failure at 26 rows exits 0, keeps the inserted row, and warns exactly once', async () => {
    await seedThrowingView(25);
    const w = runDb(['snapshot', 'last'], { cwd: repo, input: 'survivor' });
    expect(w.status).toBe(0);
    expect(w.stdout).toBe('');
    expect(purgeWarns(w.stderr)).toHaveLength(1);   // 26 x 10 MiB is over 256 MiB
    const rows = await stored();
    expect(rows).toHaveLength(26);
    expect(rows.at(-1)).toEqual({ git_commit_hash: 'last', snap_json: 'survivor' });
  });
});
