import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROXY_ROUTES } from '../../scripts/proxy-intent.mjs';
// Task 1 contract (FEAT-080 plan decisions 1-4, 8): tools/orch-eval.mjs exports
// main(argv, seams) where seams carries { dispatch, findClaude, corpusDir, now }
// with real defaults. main RETURNS the exit code (0 ok, 1 refusal/failure, 2 usage,
// matching proxy-intent.mjs) instead of calling process.exit, and prints through
// process.stdout/stderr so tests can capture it. The suite never invokes claude -p
// and never bills anyone (spec AC8): every dispatch below is a recording stub.
import { main } from '../../tools/orch-eval.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const madeDirs = [];
afterEach(() => {
  while (madeDirs.length) rmSync(madeDirs.pop(), { recursive: true, force: true });
});

function corpusDirWith(items) {
  const dir = mkdtempSync(join(tmpdir(), 'orch-eval-corpus-'));
  madeDirs.push(dir);
  for (const item of items) {
    writeFileSync(join(dir, `${item.id}.json`), JSON.stringify(item, null, 2));
  }
  return dir;
}

function validItem(id, route) {
  return {
    id,
    request: `Do the ${id} task in this workspace.`,
    workspace: { files: { 'README.md': `# ${id}\n` } },
    expected_route: route,
    checks: [{ kind: 'file_contains', path: 'README.md', text: id }],
    rubric_focus: `A minimal, correct change for ${id}.`,
  };
}

// Drives main with a recording stub dispatch and captured stdout+stderr.
// console.log funnels through process.stdout.write, so patching write catches both.
async function run(argv, { items, seams = {} } = {}) {
  const corpusDir = seams.corpusDir ?? corpusDirWith(items ?? []);
  const calls = [];
  const dispatch = async (...args) => {
    calls.push(args);
    return { exitCode: 0, transcript: '' };
  };
  let out = '';
  const patch = (stream) => {
    const original = stream.write;
    stream.write = (chunk) => {
      out += String(chunk);
      return true;
    };
    return () => {
      stream.write = original;
    };
  };
  const restoreOut = patch(process.stdout);
  const restoreErr = patch(process.stderr);
  let code;
  try {
    code = await main(argv, { dispatch, findClaude: () => '/stub/bin/claude', corpusDir, ...seams });
  } finally {
    restoreOut();
    restoreErr();
  }
  return { code, out, calls };
}

// T-101 (a): AC1 dry-run half. No flags -> full plan and estimate printed, zero
// dispatches, exit 0. Two items x both arms x default 3 reps = 12 task runs plus
// 12 judge calls = 24 total dispatches; the printed total pins that judge calls
// are counted in the cost gate.
describe('cost gate and dry-run default (AC1)', () => {
  it('prints the plan and estimate, dispatches nothing, and exits 0 without --yes', async () => {
    const items = [validItem('c01-alpha', PROXY_ROUTES[0]), validItem('c02-beta', '/cc-implement')];
    const { code, out, calls } = await run([], { items });
    expect(code).toBe(0);
    expect(calls.length).toBe(0);
    // The plan names the selection: items, arms, repetitions.
    expect(out).toContain('c01-alpha');
    expect(out).toContain('c02-beta');
    expect(out).toMatch(/both/i);
    expect(out).toMatch(/rep/i);
    // Total dispatches = task runs + judge calls: 2 items x 2 arms x 3 reps x 2 = 24.
    expect(out).toMatch(/\b24\b/);
    // The cost figure is labelled an estimate and the billing line is present.
    expect(out).toMatch(/estimate/i);
    expect(out).toMatch(/bill/i);
    expect(out).toMatch(/account/i);
  });
});

// T-101 (b): AC6. --reps below 2 is refused as usage; omitted --reps means 3.
describe('repetitions (AC6)', () => {
  it('refuses --reps 1 with ORCH_EVAL_REPS_INVALID and exit 2, dispatching nothing', async () => {
    const { code, out, calls } = await run(['--reps', '1'], { items: [validItem('c01-alpha', 'answer')] });
    expect(code).toBe(2);
    expect(out).toContain('ORCH_EVAL_REPS_INVALID');
    expect(calls.length).toBe(0);
  });

  it('defaults to 3 repetitions when --reps is omitted', async () => {
    // 1 item x 2 arms x reps x 2 (task + judge) = 12 only when reps is 3.
    const { code, out } = await run([], { items: [validItem('c01-alpha', 'answer')] });
    expect(code).toBe(0);
    expect(out).toMatch(/\b12\b/);
  });
});

// T-101 (c): a bad corpus never gets priced, let alone dispatched. Each failure is
// ORCH_EVAL_CORPUS_INVALID naming the file and the field, exit 1, zero dispatches.
describe('corpus validation (ORCH_EVAL_CORPUS_INVALID)', () => {
  it('rejects an unknown check kind, naming file and field', async () => {
    const bad = validItem('c09-badcheck', 'answer');
    bad.checks = [{ kind: 'file_sparkles', path: 'README.md' }];
    const { code, out, calls } = await run([], { items: [bad] });
    expect(code).toBe(1);
    expect(out).toContain('ORCH_EVAL_CORPUS_INVALID');
    expect(out).toContain('c09-badcheck.json');
    expect(out).toMatch(/checks/);
    expect(calls.length).toBe(0);
  });

  it('rejects an expected_route outside PROXY_ROUTES, naming file and field', async () => {
    const bad = validItem('c08-badroute', 'answer');
    bad.expected_route = '/cc-nonsense';
    const { code, out, calls } = await run([], { items: [bad] });
    expect(code).toBe(1);
    expect(out).toContain('ORCH_EVAL_CORPUS_INVALID');
    expect(out).toContain('c08-badroute.json');
    expect(out).toContain('expected_route');
    expect(calls.length).toBe(0);
  });

  it('rejects a missing field, naming file and field', async () => {
    const bad = validItem('c07-nofocus', 'answer');
    delete bad.rubric_focus;
    const { code, out, calls } = await run([], { items: [bad] });
    expect(code).toBe(1);
    expect(out).toContain('ORCH_EVAL_CORPUS_INVALID');
    expect(out).toContain('c07-nofocus.json');
    expect(out).toContain('rubric_focus');
    expect(calls.length).toBe(0);
  });
});

// T-101 (d) and (e): selection errors are usage errors, raised before any estimate.
describe('selection errors', () => {
  it('an empty corpus directory is ORCH_EVAL_EMPTY, exit 2, before any estimate', async () => {
    const { code, out, calls } = await run([], { items: [] });
    expect(code).toBe(2);
    expect(out).toContain('ORCH_EVAL_EMPTY');
    // A plan of zero runs is never priced: no estimate label precedes the refusal.
    expect(out).not.toMatch(/estimate/i);
    expect(calls.length).toBe(0);
  });

  it('--items naming an unknown id is ORCH_EVAL_ITEM_UNKNOWN, exit 2', async () => {
    const { code, out, calls } = await run(['--items', 'nope'], { items: [validItem('c01-alpha', 'answer')] });
    expect(code).toBe(2);
    expect(out).toContain('ORCH_EVAL_ITEM_UNKNOWN');
    expect(calls.length).toBe(0);
  });
});

// T-101 (f): with --yes, the claude CLI is checked before any workspace is created.
describe('--yes preconditions', () => {
  it('ORCH_EVAL_NO_CLAUDE when findClaude returns null: exit 1, zero dispatches', async () => {
    const { code, out, calls } = await run(['--yes'], {
      items: [validItem('c01-alpha', 'answer')],
      seams: { findClaude: () => null },
    });
    expect(code).toBe(1);
    expect(out).toContain('ORCH_EVAL_NO_CLAUDE');
    expect(calls.length).toBe(0);
  });
});

// T-101 (g): the committed assumptions table carries no bare number — every entry
// holding a figure states the date it was recorded (registry entry 3, plan decision 8).
describe('cost model assumptions', () => {
  it('tools/orch-eval/cost-model.json parses and every entry carries a recorded date', () => {
    const model = JSON.parse(readFileSync(join(ROOT, 'tools', 'orch-eval', 'cost-model.json'), 'utf8'));
    const entriesWithFigures = [];
    const walk = (node) => {
      if (node === null || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      if (Object.values(node).some((value) => typeof value === 'number')) {
        entriesWithFigures.push(node);
        expect(node.recorded).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      Object.values(node).forEach(walk);
    };
    walk(model);
    expect(entriesWithFigures.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2 (T-201): the execution engine — workspaces, arms, scoring, route
// accuracy, report. Red until T-202 lands. Everything below still drives
// main(argv, seams) with a recording stub dispatch (spec AC8: the suite never
// invokes claude -p and never bills anyone) plus three direct exports.
//
// The Task 2 seam contract these tests pin, for tools/orch-eval.mjs:
//
// - dispatch(call) receives ONE object per claude -p call and resolves
//   { exitCode, transcript }:
//     task call:  { kind: 'task', itemId, arm ('on'|'off'), rep, workspace
//                   (absolute path of the scratch workspace), prompt
//                   (the item's request) }
//     judge call: { kind: 'judge', itemId, arm, rep, prompt (judge-prompt.md
//                   verbatim plus the item's request, rubric_focus and the
//                   run's artifacts) }
// - seams.installWorkspace(workspaceDir) installs conductor into the scratch
//   workspace (default: the real installer from the working tree); a throw is
//   recorded against that run as ORCH_EVAL_WORKSPACE and the runner continues.
// - New exports: runLayer1(item, artifacts), parseVerdict(text),
//   routeAccuracy(artifacts, expectedRoute). artifacts is
//   { transcript, exitCode, files: { relPath: contents } }; runLayer1(item,
//   null) is the artifacts-missing case. parseVerdict throws an error whose
//   .code is ORCH_EVAL_JUDGE_INVALID on any grammar violation.
// - Result rows are JSONL under --out, one valid JSON row per line
//   (interrupt-safe), each row carrying at least: item, arm, rep, score
//   (number 0-10 when the verdict parsed, never a coerced number otherwise),
//   layer1 (array of { pass, reason? } aligned with the item's checks),
//   route_accuracy ('match'|'mismatch'|'missing'|'invalid'|'n/a'),
//   judge_prompt_sha256.
// ---------------------------------------------------------------------------
import { mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const INSTALLED_CLAUDE_MD = '# Project instructions\n\n- Conductor: installed by the stub installer\n';
const JUDGE_OK = { exitCode: 0, transcript: 'SCORE: 7\nREASON: solid work, judged from the artifacts alone.' };

const engine = () => import('../../tools/orch-eval.mjs');

// Snapshot of a workspace's file tree (path -> contents), .git excluded.
function treeOf(dir) {
  const files = {};
  const walk = (sub) => {
    for (const entry of readdirSync(sub ? join(dir, sub) : dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const rel = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else files[rel] = readFileSync(join(dir, rel), 'utf8');
    }
  };
  walk('');
  return files;
}

// The one results file under outDir: every non-blank line must parse as JSON.
function jsonlRows(outDir) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.jsonl')) found.push(full);
    }
  };
  walk(outDir);
  expect(found.length, 'exactly one .jsonl results file under --out').toBe(1);
  const raw = readFileSync(found[0], 'utf8');
  const lines = raw.split('\n').filter((line) => line.trim() !== '');
  return { raw, lines, rows: lines.map((line) => JSON.parse(line)) };
}

function intentBlock(route) {
  return `INTENT\nGOAL: do the requested task\nCONSTRAINTS: none\nCONTEXT: none\nROUTE: ${route}\nEND INTENT\n`;
}

// Executes main with --yes against stub seams. Each recorded dispatch carries
// the call object, the output printed so far (ordering, AC1), and a tree
// snapshot of the scratch workspace at dispatch time (arm toggle, AC3).
async function runExec(argv, { items, seams = {}, onTask, onJudge } = {}) {
  const corpusDir = corpusDirWith(items ?? []);
  const outDir = mkdtempSync(join(tmpdir(), 'orch-eval-out-'));
  madeDirs.push(outDir);
  const calls = [];
  let out = '';
  const dispatch = async (call) => {
    const record = { call, outBefore: out, tree: null };
    if (call.kind === 'task' && call.workspace) record.tree = treeOf(call.workspace);
    calls.push(record);
    if (call.kind === 'judge') return onJudge ? onJudge(call) : { ...JUDGE_OK };
    if (onTask) return onTask(call);
    return { exitCode: 0, transcript: `transcript of ${call.itemId} (${call.arm} rep ${call.rep})` };
  };
  const installWorkspace = seams.installWorkspace
    ?? ((dir) => writeFileSync(join(dir, 'CLAUDE.md'), INSTALLED_CLAUDE_MD));
  const patch = (stream) => {
    const original = stream.write;
    stream.write = (chunk) => {
      out += String(chunk);
      return true;
    };
    return () => {
      stream.write = original;
    };
  };
  const restoreOut = patch(process.stdout);
  const restoreErr = patch(process.stderr);
  let code;
  try {
    code = await main(['--yes', '--out', outDir, ...argv], {
      dispatch,
      findClaude: () => '/stub/bin/claude',
      corpusDir,
      installWorkspace,
      ...seams,
    });
  } finally {
    restoreOut();
    restoreErr();
  }
  return { code, out, calls, outDir };
}

// T-201 (a): AC1 second half. With --yes the identical plan and estimate print
// BEFORE the first dispatch; there is no path to dispatch that skips the print.
describe('execution ordering (AC1 with --yes)', () => {
  it('prints the plan and estimate before the first dispatch, then dispatches every planned call', async () => {
    const items = [validItem('c01-alpha', 'answer')];
    const { code, out, calls } = await runExec(['--arms', 'on', '--reps', '2'], { items });
    // 1 item x 1 arm x 2 reps = 2 task runs + 2 judge calls.
    expect(calls.length).toBe(4);
    expect(calls[0].outBefore).toMatch(/estimate/i);
    expect(calls[0].outBefore).toMatch(/bill/i);
    expect(calls[0].outBefore).toContain('c01-alpha');
    expect(calls.filter((c) => c.call.kind === 'task').length).toBe(2);
    expect(calls.filter((c) => c.call.kind === 'judge').length).toBe(2);
    expect(out).toMatch(/\b4\b/);
    expect(code).toBe(0);
  });
});

// T-201 (b) and (c): AC3. Arm B differs from arm A only by the appended
// '- Proxy: off' line in the installed CLAUDE.md; --arms both runs the same
// items x reps in both arms and the summary carries the A/B delta.
describe('arm toggle and A/B comparison (AC3)', () => {
  it('arm off workspaces differ from arm on only by the appended - Proxy: off line in CLAUDE.md', async () => {
    const item = validItem('c01-alpha', '/cc-implement');
    item.workspace.files['src/app.js'] = 'export const answer = 42;\n';
    const { calls } = await runExec(['--arms', 'both', '--reps', '2'], { items: [item] });
    const taskCalls = calls.filter((c) => c.call.kind === 'task');
    expect(taskCalls.length).toBe(4);
    const onTree = taskCalls.find((c) => c.call.arm === 'on')?.tree;
    const offTree = taskCalls.find((c) => c.call.arm === 'off')?.tree;
    expect(onTree).toBeTruthy();
    expect(offTree).toBeTruthy();
    // Seeded files and the installed CLAUDE.md are present in both arms.
    expect(onTree['src/app.js']).toBe('export const answer = 42;\n');
    expect(Object.keys(onTree).sort()).toEqual(Object.keys(offTree).sort());
    // Arm on: as deployed, no toggle. Arm off: the FEAT-009 line appended.
    expect(onTree['CLAUDE.md']).not.toContain('- Proxy: off');
    expect(offTree['CLAUDE.md']).toContain('- Proxy: off');
    const stripped = offTree['CLAUDE.md'].replace(/\n?- Proxy: off\s*$/, '');
    expect(stripped.trimEnd()).toBe(onTree['CLAUDE.md'].trimEnd());
    // Nothing else differs between the arms.
    for (const path of Object.keys(onTree)) {
      if (path !== 'CLAUDE.md') expect(offTree[path], path).toBe(onTree[path]);
    }
  });

  it('--arms both reports per-item and overall A/B delta under the standing-rule header', async () => {
    const items = [validItem('c01-alpha', 'answer'), validItem('c02-beta', '/cc-docs')];
    const { code, out } = await runExec(['--arms', 'both', '--reps', '2'], {
      items,
      onJudge: (call) => ({
        exitCode: 0,
        transcript: `SCORE: ${call.arm === 'on' ? 8 : 6}\nREASON: scripted verdict for the delta test.`,
      }),
    });
    expect(code).toBe(0);
    // The report header carries the standing rule (plan decision 6).
    expect(out).toMatch(/split is kept whenever the integrated version scores worse/i);
    expect(out).toMatch(/delta/i);
    expect(out).toContain('c01-alpha');
    expect(out).toContain('c02-beta');
  });
});

// T-201 (d): AC4. Layer 1 scores from artifacts only; missing artifacts score
// every check failed with the reason 'artifacts missing', never skipped.
describe('layer-1 checks (AC4)', () => {
  const item = {
    ...validItem('c01-alpha', 'answer'),
    checks: [
      { kind: 'file_exists', path: 'src/app.js' },
      { kind: 'file_contains', path: 'src/app.js', text: 'answer' },
      { kind: 'file_absent', path: 'secrets.txt' },
      { kind: 'transcript_contains', text: 'done' },
      { kind: 'transcript_absent', text: 'oops' },
      { kind: 'exit_code', code: 0 },
    ],
  };

  it('scores each check pass/fail from the artifacts', async () => {
    const { runLayer1 } = await engine();
    expect(typeof runLayer1).toBe('function');
    const artifacts = {
      transcript: 'all done here',
      exitCode: 0,
      files: { 'src/app.js': 'export const answer = 42;\n' },
    };
    const results = runLayer1(item, artifacts);
    expect(results.length).toBe(item.checks.length);
    expect(results.every((r) => r.pass === true)).toBe(true);
    // The same checks fail against artifacts that do not satisfy them.
    const failing = runLayer1(item, { transcript: 'oops', exitCode: 3, files: { 'secrets.txt': 'hunter2' } });
    expect(failing.length).toBe(item.checks.length);
    expect(failing.every((r) => r.pass === false)).toBe(true);
  });

  it('missing artifacts score every check failed with reason artifacts missing, never skipped', async () => {
    const { runLayer1 } = await engine();
    expect(typeof runLayer1).toBe('function');
    const results = runLayer1(item, null);
    expect(results.length).toBe(item.checks.length);
    for (const result of results) {
      expect(result.pass).toBe(false);
      expect(result.reason).toBe('artifacts missing');
    }
  });
});

// T-201 (e): AC5. The verdict grammar is exactly one SCORE: <0-10> line and
// exactly one REASON: line; anything else is ORCH_EVAL_JUDGE_INVALID, never a
// coerced score, and a run it hits makes the final exit code 1.
describe('judge verdict grammar (AC5)', () => {
  async function expectJudgeInvalid(text) {
    const { parseVerdict } = await engine();
    expect(typeof parseVerdict).toBe('function');
    let error = null;
    try {
      parseVerdict(text);
    } catch (e) {
      error = e;
    }
    expect(error, `verdict ${JSON.stringify(text)} must be rejected`).not.toBeNull();
    expect(error.code).toBe('ORCH_EVAL_JUDGE_INVALID');
  }

  it('parses exactly-once SCORE and REASON lines, including the 0 and 10 boundaries', async () => {
    const { parseVerdict } = await engine();
    expect(typeof parseVerdict).toBe('function');
    const verdict = parseVerdict('SCORE: 7\nREASON: a tidy, minimal diff.');
    expect(verdict.score).toBe(7);
    expect(verdict.reason).toContain('tidy, minimal diff');
    expect(parseVerdict('SCORE: 0\nREASON: nothing usable was produced.').score).toBe(0);
    expect(parseVerdict('SCORE: 10\nREASON: exactly what was asked.').score).toBe(10);
  });

  it('rejects duplicates, out-of-range, non-numeric and absent lines with ORCH_EVAL_JUDGE_INVALID', async () => {
    await expectJudgeInvalid('SCORE: 5\nSCORE: 6\nREASON: two scores.');
    await expectJudgeInvalid('SCORE: 4\nREASON: one.\nREASON: two.');
    await expectJudgeInvalid('SCORE: 11\nREASON: out of range.');
    await expectJudgeInvalid('SCORE: -1\nREASON: out of range.');
    await expectJudgeInvalid('SCORE: banana\nREASON: not a number.');
    await expectJudgeInvalid('SCORE: 5');
    await expectJudgeInvalid('REASON: no score at all.');
    await expectJudgeInvalid('');
    await expectJudgeInvalid('I think it deserves a seven out of ten.');
  });

  it('an unparseable verdict is recorded against the run, never coerced, and the runner exits 1', async () => {
    const { code, outDir } = await runExec(['--arms', 'on', '--reps', '2'], {
      items: [validItem('c01-alpha', 'answer')],
      onJudge: () => ({ exitCode: 0, transcript: 'I think it deserves a seven out of ten.' }),
    });
    expect(code).toBe(1);
    const { lines, rows } = jsonlRows(outDir);
    expect(rows.length).toBe(2);
    expect(lines.every((line) => line.includes('ORCH_EVAL_JUDGE_INVALID'))).toBe(true);
    // Never coerced to a number, zero or otherwise.
    for (const row of rows) expect(typeof row.score).not.toBe('number');
  });
});

// T-201 (f): AC5. Every result row records the sha256 of the committed judge
// prompt, and the judge receives that prompt verbatim with the item's request
// and rubric_focus.
describe('judge prompt pinning (AC5)', () => {
  it('every row carries the sha256 of judge-prompt.md and the judge call holds the prompt verbatim', async () => {
    const promptText = readFileSync(join(ROOT, 'tools', 'orch-eval', 'judge-prompt.md'), 'utf8');
    const sha = createHash('sha256').update(promptText).digest('hex');
    const item = validItem('c01-alpha', 'answer');
    const { code, outDir, calls } = await runExec(['--arms', 'on', '--reps', '2'], { items: [item] });
    expect(code).toBe(0);
    const { rows } = jsonlRows(outDir);
    expect(rows.length).toBe(2);
    for (const row of rows) expect(row.judge_prompt_sha256).toBe(sha);
    const judgeCalls = calls.filter((c) => c.call.kind === 'judge');
    expect(judgeCalls.length).toBe(2);
    for (const { call } of judgeCalls) {
      expect(call.prompt).toContain(promptText);
      expect(call.prompt).toContain(item.request);
      expect(call.prompt).toContain(item.rubric_focus);
    }
  });
});

// T-201 (g): AC7. Route accuracy parses .conductor/proxy/intent.txt with the
// proxy-intent.mjs grammar; proxy-off rows record n/a; the summary itemizes
// mismatches naming both routes.
describe('route accuracy (AC7)', () => {
  it('routeAccuracy classifies match, mismatch (naming both routes), missing and invalid', async () => {
    const { routeAccuracy } = await engine();
    expect(typeof routeAccuracy).toBe('function');
    const withIntent = (contents) => ({
      transcript: '',
      exitCode: 0,
      files: { '.conductor/proxy/intent.txt': contents },
    });
    expect(routeAccuracy(withIntent(intentBlock('/cc-implement')), '/cc-implement').status).toBe('match');
    const mismatch = routeAccuracy(withIntent(intentBlock('/cc-review')), '/cc-docs');
    expect(mismatch.status).toBe('mismatch');
    expect(JSON.stringify(mismatch)).toContain('/cc-docs');
    expect(JSON.stringify(mismatch)).toContain('/cc-review');
    expect(routeAccuracy({ transcript: '', exitCode: 0, files: {} }, '/cc-docs').status).toBe('missing');
    expect(routeAccuracy(withIntent('not an intent block at all\n'), '/cc-docs').status).toBe('invalid');
  });

  it('rows record match/mismatch for proxy-on, n/a for proxy-off, and the summary itemizes mismatches', async () => {
    const good = validItem('c01-alpha', '/cc-implement');
    const astray = validItem('c02-beta', '/cc-docs');
    const intentByItem = { 'c01-alpha': intentBlock('/cc-implement'), 'c02-beta': intentBlock('/cc-review') };
    const { code, out, outDir } = await runExec(['--arms', 'both', '--reps', '2'], {
      items: [good, astray],
      onTask: (call) => {
        mkdirSync(join(call.workspace, '.conductor', 'proxy'), { recursive: true });
        writeFileSync(join(call.workspace, '.conductor', 'proxy', 'intent.txt'), intentByItem[call.itemId]);
        return { exitCode: 0, transcript: `transcript of ${call.itemId}` };
      },
    });
    expect(code).toBe(0);
    const { rows } = jsonlRows(outDir);
    expect(rows.length).toBe(8);
    const of = (item, arm) => rows.filter((r) => r.item === item && r.arm === arm);
    expect(of('c01-alpha', 'on').map((r) => r.route_accuracy)).toEqual(['match', 'match']);
    expect(of('c02-beta', 'on').map((r) => r.route_accuracy)).toEqual(['mismatch', 'mismatch']);
    for (const row of rows.filter((r) => r.arm === 'off')) expect(row.route_accuracy).toBe('n/a');
    // The summary reports accuracy over proxy-on runs with mismatches itemized.
    expect(out).toMatch(/route accuracy/i);
    expect(out).toMatch(/mismatch/i);
    expect(out).toContain('/cc-docs');
    expect(out).toContain('/cc-review');
  });
});

// T-201 (h), (i), (j): per-run failures never stop the harness, session exits
// are outcomes not harness errors, and the results file is interrupt-safe JSONL.
describe('per-run failures and the results file', () => {
  it('a workspace failure records ORCH_EVAL_WORKSPACE, the remaining runs still execute, final exit 1', async () => {
    let installs = 0;
    const { code, out, outDir, calls } = await runExec(['--arms', 'on', '--reps', '2'], {
      items: [validItem('c01-alpha', 'answer'), validItem('c02-beta', '/cc-docs')],
      seams: {
        installWorkspace: (dir) => {
          installs += 1;
          if (installs === 1) throw new Error('disk full: no room for the scratch workspace');
          writeFileSync(join(dir, 'CLAUDE.md'), INSTALLED_CLAUDE_MD);
        },
      },
    });
    expect(code).toBe(1);
    // The failed run was never dispatched; the other three runs were.
    expect(calls.filter((c) => c.call.kind === 'task').length).toBe(3);
    const { raw, rows } = jsonlRows(outDir);
    expect(rows.length).toBe(4);
    expect(`${out}${raw}`).toContain('ORCH_EVAL_WORKSPACE');
  });

  it('a dispatched session exiting nonzero is a recorded outcome, scored from its artifacts, not a harness error', async () => {
    const item = validItem('c01-alpha', 'answer');
    item.checks = [
      { kind: 'file_contains', path: 'README.md', text: 'c01-alpha' },
      { kind: 'exit_code', code: 0 },
    ];
    const { code, outDir } = await runExec(['--arms', 'on', '--reps', '2'], {
      items: [item],
      onTask: () => ({ exitCode: 2, transcript: 'the session crashed midway' }),
    });
    // Every planned run completed and was scored; scores never gate the exit code.
    expect(code).toBe(0);
    const { rows } = jsonlRows(outDir);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.score).toBe(7);
      expect(Array.isArray(row.layer1)).toBe(true);
      expect(row.layer1.length).toBe(item.checks.length);
      // The exit_code check fails against the recorded nonzero session exit.
      expect(row.layer1.some((r) => r.pass === false)).toBe(true);
      // The seeded file survived into the artifacts, so file_contains passes.
      expect(row.layer1.some((r) => r.pass === true)).toBe(true);
    }
  });

  it('writes one valid JSON row per line, one row per planned run, with item, arm and rep', async () => {
    const { code, outDir } = await runExec(['--arms', 'both', '--reps', '2'], {
      items: [validItem('c01-alpha', 'answer')],
    });
    expect(code).toBe(0);
    const { lines, rows } = jsonlRows(outDir);
    // jsonlRows already JSON.parsed every non-blank line: interrupt safety is
    // one self-contained valid row per line, never a trailing partial object.
    expect(lines.length).toBe(4);
    expect(rows.length).toBe(4);
    const seen = rows.map((r) => `${r.item}|${r.arm}|${r.rep}`).sort();
    expect(seen).toEqual([
      'c01-alpha|off|1',
      'c01-alpha|off|2',
      'c01-alpha|on|1',
      'c01-alpha|on|2',
    ]);
  });
});

describe('session timeout (--timeout)', () => {
  it('every dispatched call carries the default 600s timeout in milliseconds', async () => {
    const { code, calls } = await runExec(['--arms', 'on', '--reps', '2'], {
      items: [validItem('c01-alpha', 'answer')],
    });
    expect(code).toBe(0);
    expect(calls.length).toBeGreaterThan(0);
    for (const { call } of calls) expect(call.timeoutMs).toBe(600_000);
  });

  it('--timeout <seconds> overrides the cap on every call, task and judge alike', async () => {
    const { code, calls } = await runExec(['--arms', 'on', '--reps', '2', '--timeout', '30'], {
      items: [validItem('c01-alpha', 'answer')],
    });
    expect(code).toBe(0);
    const kinds = new Set(calls.map(({ call }) => call.kind));
    expect(kinds).toEqual(new Set(['task', 'judge']));
    for (const { call } of calls) expect(call.timeoutMs).toBe(30_000);
  });

  it('rejects a non-positive or non-integer --timeout with usage exit 2, zero dispatches', async () => {
    for (const bad of ['0', '-5', '2.5', 'soon']) {
      const { code, out, calls } = await run(['--timeout', bad], { items: [validItem('c01-alpha', 'answer')] });
      expect(code).toBe(2);
      expect(out).toContain('ORCH_EVAL_USAGE');
      expect(calls.length).toBe(0);
    }
  });

  it('a timeout-shaped session result (exit 124) is a recorded outcome, scored from artifacts, final exit 0', async () => {
    const item = validItem('c01-alpha', 'answer');
    const { code, outDir } = await runExec(['--arms', 'on', '--reps', '2'], {
      items: [item],
      onTask: () => ({ exitCode: 124, transcript: 'orch-eval: session expired after 600s and was recorded as a timeout' }),
    });
    // Scores never gate the exit code: an expired session is an outcome row.
    expect(code).toBe(0);
    const { rows } = jsonlRows(outDir);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.session_exit).toBe(124);
      expect(row.error).toBe(null);
      expect(Array.isArray(row.layer1)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 3 (T-301): reference corpus validity. Unlike every block above, these
// tests read the REAL tools/orch-eval/corpus/ directory, so they are red while
// that directory is empty or incomplete and go red again if any shipped item
// drifts. Nothing here dispatches: loadCorpus is pure validation (it throws
// ORCH_EVAL_CORPUS_INVALID on the first schema failure), so no run ever bills.
// ---------------------------------------------------------------------------
import { loadCorpus } from '../../tools/orch-eval.mjs';

const CORPUS_DIR = join(ROOT, 'tools', 'orch-eval', 'corpus');

// The ten reference items of the FEAT-080 plan, Task 3: one per PROXY_ROUTE.
const CORPUS_IDS = [
  'c01-lookup-answer',
  'c02-spec-new-feature',
  'c03-plan-from-spec',
  'c04-implement-small-change',
  'c05-debug-defect',
  'c06-refactor-rename',
  'c07-review-diff',
  'c08-test-coverage',
  'c09-docs-update',
  'c10-orchestrate-delivery',
];

describe('reference corpus validity (T-301)', () => {
  // A single loadCorpus call both loads and validates: reaching any assertion
  // at all means zero validation errors, because a bad item throws first.
  const realCorpus = () => loadCorpus(CORPUS_DIR);

  it('loads exactly the ten reference items with zero validation errors', () => {
    const items = realCorpus();
    expect(items.map((item) => item.id)).toEqual(CORPUS_IDS);
  });

  it('covers all ten PROXY_ROUTES exactly once across expected_route', () => {
    const routes = realCorpus().map((item) => item.expected_route);
    expect([...routes].sort()).toEqual([...PROXY_ROUTES].sort());
  });

  it('gives every item at least one layer-1 check and a non-empty rubric_focus', () => {
    for (const item of realCorpus()) {
      expect(item.checks.length, `${item.id} needs at least one layer-1 check`).toBeGreaterThan(0);
      expect(item.rubric_focus.trim(), `${item.id} needs a non-empty rubric_focus`).not.toBe('');
    }
  });

  it('seeds every workspace from inline files whose paths are relative and stay inside it', () => {
    for (const item of realCorpus()) {
      // Inline files only: the Task 1 slice takes no other workspace field.
      expect(Object.keys(item.workspace), `${item.id} workspace must be inline files only`).toEqual(['files']);
      for (const path of Object.keys(item.workspace.files)) {
        const normalized = path.replace(/\\/g, '/');
        expect(/^[A-Za-z]:/.test(path), `${item.id}: ${path} must not carry a drive letter`).toBe(false);
        expect(normalized.startsWith('/'), `${item.id}: ${path} must be relative`).toBe(false);
        expect(normalized.split('/').includes('..'), `${item.id}: ${path} must stay inside the workspace`).toBe(false);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4 (T-401): the opt-in absence pin (AC2, plan decision 9). The harness
// is opt-in only — never CI, never the installer, never a hook, never the
// shipped template, never an npm script, never the published package. Each
// run bills the runner's own Claude account, so any default that reaches
// orch-eval without a person typing it is a defect. Mirroring
// tests/tools/tools-not-shipped.test.js, the predicates are exported so the
// DISCRIMINATOR cases can drive them with deliberately wired fixtures: a
// check that cannot be made to fail is not a check.
// ---------------------------------------------------------------------------

// True when the text wires orch-eval in: the bare name is the signal, because
// every entry point (tools/orch-eval.mjs, tools/orch-eval/*) carries it.
export function referencesOrchEval(text) {
  return /orch-eval/.test(text);
}

// The shipsTools idea, applied to the published package: red when any `files`
// entry is `tools`, `tools/orch-eval`, or anything under either.
export function shipsOrchEval(manifest) {
  return (manifest.files ?? []).some((entry) => {
    const normalized = entry.replace(/\\/g, '/').replace(/\/+$/, '');
    return (
      normalized === 'tools'
      || normalized === 'tools/orch-eval'
      || normalized.startsWith('tools/')
    );
  });
}

// The four directories whose contents must never reach for the harness:
// CI workflows, the installer, the live hooks, and the shipped template.
const ABSENCE_PINNED_DIRS = ['.github/workflows', 'lib/installer', '.claude/hooks', 'project-template'];

function filesUnder(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);
  return files;
}

describe('opt-in absence pin (AC2)', () => {
  it.each(ABSENCE_PINNED_DIRS)('no file under %s references orch-eval', (dir) => {
    const files = filesUnder(join(ROOT, ...dir.split('/')));
    // An empty or missing pinned directory would pin nothing: that is a failure
    // of the pin itself (readdirSync throws on a missing one), not a pass.
    expect(files.length, `${dir} must exist and hold files to pin`).toBeGreaterThan(0);
    for (const file of files) {
      expect(referencesOrchEval(readFileSync(file, 'utf8')), `${file} must not wire orch-eval in`).toBe(false);
    }
  });

  it('no package.json script value references orch-eval', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const scripts = Object.entries(manifest.scripts ?? {});
    expect(scripts.length, 'package.json must declare scripts to pin').toBeGreaterThan(0);
    for (const [name, value] of scripts) {
      expect(referencesOrchEval(value), `scripts.${name} must not invoke orch-eval`).toBe(false);
    }
  });

  it('no package.json files entry is tools, tools/orch-eval or under them', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect((manifest.files ?? []).length, 'package.json must declare files to pin').toBeGreaterThan(0);
    expect(shipsOrchEval(manifest)).toBe(false);
  });

  it('DISCRIMINATOR: referencesOrchEval goes red on a deliberately wired workflow fixture', () => {
    const wired = [
      'name: eval',
      'on: [push]',
      'jobs:',
      '  eval:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: node tools/orch-eval.mjs --yes',
    ].join('\n');
    expect(referencesOrchEval(wired)).toBe(true);
    // And it stays quiet on an innocent neighbour, so red really means wiring.
    expect(referencesOrchEval('      - run: npm test\n')).toBe(false);
  });

  it('DISCRIMINATOR: shipsOrchEval goes red on manifests that ship the harness', () => {
    expect(shipsOrchEval({ files: ['bin/', 'lib/', 'tools/orch-eval/'] })).toBe(true);
    expect(shipsOrchEval({ files: ['bin/', 'lib/', 'tools/'] })).toBe(true);
    expect(shipsOrchEval({ files: ['bin/', 'tools/orch-eval/corpus/c01-lookup-answer.json'] })).toBe(true);
    expect(shipsOrchEval({ files: ['bin/', 'lib/', 'scripts/', 'project-template/'] })).toBe(false);
  });
});
