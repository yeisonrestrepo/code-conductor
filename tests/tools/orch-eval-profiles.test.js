import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// FEAT-084: the strict vs lean profile dimension on the FEAT-080 harness. Like
// tests/tools/orch-eval.test.js, this suite never invokes claude -p and never
// bills anyone: every dispatch is a stub and every report is built from fixtures.
import { main, countGuardVerdicts, parseSessionOutput, defaultDispatch } from '../../tools/orch-eval.mjs';
import {
  REPORT_HEADER,
  DEFAULT_RULE,
  MEAN_NOTE,
  RUN_COMMAND,
  summarizeProfiles,
  decideDefault,
  renderReport,
  readResults,
  main as reportMain,
} from '../../tools/orch-eval/profile-report.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REPORT_DOC = join(ROOT, 'docs', 'evals', 'feat084-strict-vs-lean.md');

const madeDirs = [];
afterEach(() => {
  while (madeDirs.length) rmSync(madeDirs.pop(), { recursive: true, force: true });
});
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  madeDirs.push(dir);
  return dir;
};

function validItem(id) {
  return {
    id,
    request: `Do the ${id} task in this workspace.`,
    workspace: { files: { 'README.md': `# ${id}\n` } },
    expected_route: 'answer',
    checks: [{ kind: 'file_contains', path: 'README.md', text: id }],
    rubric_focus: `A minimal, correct change for ${id}.`,
  };
}

async function capture(fn) {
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
  try {
    const code = await fn();
    return { code, out };
  } finally {
    restoreOut();
    restoreErr();
  }
}

// Runs main with stub seams; onTask lets a test shape each task session.
async function runEval(argv, { items, onTask, execute = true } = {}) {
  const corpusDir = tempDir('orch-eval-corpus-');
  for (const item of items) writeFileSync(join(corpusDir, `${item.id}.json`), JSON.stringify(item));
  const outDir = tempDir('orch-eval-out-');
  const calls = [];
  let tick = 0;
  const dispatch = async (call) => {
    calls.push(call);
    if (call.kind === 'judge') return { exitCode: 0, transcript: 'SCORE: 8\nREASON: fine.' };
    return onTask ? onTask(call) : { exitCode: 0, transcript: 'done' };
  };
  const seams = {
    dispatch,
    findClaude: () => '/stub/bin/claude',
    corpusDir,
    installWorkspace: (dir) => writeFileSync(join(dir, 'CLAUDE.md'), '# installed\n'),
    // Each call advances the clock by 1000 ms, so a task's wall time is measurable.
    now: () => new Date(Date.UTC(2026, 11, 17) + 1000 * tick++),
  };
  const args = execute ? ['--yes', '--out', outDir, ...argv] : argv;
  const { code, out } = await capture(() => main(args, seams));
  return { code, out, calls, outDir };
}

function resultRows(outDir) {
  const file = readdirSync(outDir).find((f) => f.endsWith('.jsonl'));
  return readFileSync(join(outDir, file), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

describe('--profiles flag (plan and dispatch)', () => {
  it('without --profiles the plan has no profile dimension and rows carry profile null', async () => {
    const { code, calls, outDir } = await runEval(['--arms', 'on', '--reps', '2'], { items: [validItem('c01-a')] });
    expect(code).toBe(0);
    expect(calls.filter((c) => c.kind === 'task').every((c) => c.profile === null)).toBe(true);
    expect(resultRows(outDir).every((r) => r.profile === null)).toBe(true);
  });

  it('runs the same items under every named profile and prints the profiles in the plan', async () => {
    const items = [validItem('c01-a'), validItem('c02-b')];
    const { code, out, calls } = await runEval(['--arms', 'on', '--reps', '2', '--profiles', 'strict,lean'], { items });
    expect(code).toBe(0);
    const tasks = calls.filter((c) => c.kind === 'task');
    // 2 items x 2 profiles x 1 arm x 2 reps.
    expect(tasks.length).toBe(8);
    for (const profile of ['strict', 'lean']) {
      expect(tasks.filter((c) => c.profile === profile).map((c) => c.itemId).sort()).toEqual(['c01-a', 'c01-a', 'c02-b', 'c02-b']);
    }
    expect(out).toContain('profiles: strict, lean');
    expect(out).toMatch(/dispatches: 16 total/);
  });

  it('the dry run counts the profile dimension in the estimate and dispatches nothing', async () => {
    const { code, out, calls } = await runEval(['--profiles', 'strict,lean'], { items: [validItem('c01-a')], execute: false });
    expect(code).toBe(0);
    expect(calls.length).toBe(0);
    // 1 item x 2 profiles x 2 arms x 3 reps = 12 task runs + 12 judge calls.
    expect(out).toMatch(/dispatches: 24 total/);
  });

  it.each([['strict,fast'], ['']])('rejects --profiles %j with usage exit 2', async (value) => {
    const { code, out, calls } = await runEval(['--profiles', value], { items: [validItem('c01-a')], execute: false });
    expect(code).toBe(2);
    expect(out).toContain('ORCH_EVAL_USAGE');
    expect(calls.length).toBe(0);
  });
});

describe('per-run measurements', () => {
  it('records tokens, wall time and guard denials on each row', async () => {
    const onTask = (call) => {
      const flow = [
        { verdict: 'deny', guard: 'G3' },
        { verdict: 'allow', guard: null },
        { verdict: 'deny', guard: 'G1' },
        { verdict: 'ask', guard: 'G3' },
      ].map((e) => JSON.stringify(e)).join('\n');
      mkdirSync(join(call.workspace, '.claude'), { recursive: true });
      writeFileSync(join(call.workspace, '.claude', '.flow-events.jsonl'), `\n${flow}`);
      return { exitCode: 0, transcript: 'done', tokens: call.profile === 'lean' ? 900 : 1500 };
    };
    const { outDir } = await runEval(['--arms', 'on', '--reps', '2', '--profiles', 'strict,lean'], { items: [validItem('c01-a')], onTask });
    const rows = resultRows(outDir);
    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect(row.guard_denials).toBe(2);
      expect(row.guard_asks).toBe(1);
      expect(row.guard_blocked).toBe(3);
      expect(row.wall_ms).toBe(1000);
      expect(row.tokens).toBe(row.profile === 'lean' ? 900 : 1500);
    }
  });

  it('a session that reports no tokens records tokens null, never zero', async () => {
    const { outDir } = await runEval(['--arms', 'on', '--reps', '2'], { items: [validItem('c01-a')] });
    expect(resultRows(outDir).every((r) => r.tokens === null && r.guard_denials === 0)).toBe(true);
  });

  it('writes a profile report beside the results when --profiles is set', async () => {
    const { out, outDir } = await runEval(['--arms', 'on', '--reps', '2', '--profiles', 'strict,lean'], { items: [validItem('c01-a')] });
    const report = readdirSync(outDir).find((f) => f.startsWith('profile-report-') && f.endsWith('.md'));
    expect(report).toBeTruthy();
    expect(readFileSync(join(outDir, report), 'utf8')).toContain(REPORT_HEADER);
    expect(out).toContain('profile report:');
  });
});

describe('A/B summary keyed by profile', () => {
  it('prints the on/off delta once per item and profile, never mixing strict with lean', async () => {
    const { out } = await runEval(['--reps', '2', '--profiles', 'strict,lean'], { items: [validItem('c01-a')] });
    expect(out).toMatch(/c01-a \[strict\]: on: .* \| off: .* \| delta \(on - off\)/);
    expect(out).toMatch(/c01-a \[lean\]: on: .* \| off: .* \| delta \(on - off\)/);
  });

  it('names the profile in the failed-run list', async () => {
    const onTask = (call) => {
      if (call.profile === 'lean') throw new Error('boom');
      return { exitCode: 0, transcript: 'done' };
    };
    const { code, out } = await runEval(['--arms', 'on', '--reps', '2', '--profiles', 'strict,lean'], { items: [validItem('c01-a')], onTask });
    expect(code).toBe(1);
    expect(out).toContain('c01-a/lean/on/rep1, c01-a/lean/on/rep2');
    expect(out).not.toContain('c01-a/strict/on/rep1');
  });
});

describe('countGuardVerdicts', () => {
  it('counts deny and ask apart, with blocked as their sum, skipping blank and torn lines', () => {
    const log = '\n{"verdict":"deny"}\n{"verdict":"ask"}\n{"verdict":"allow"}\n{"verd\n{"verdict":"deny"}';
    expect(countGuardVerdicts({ '.claude/.flow-events.jsonl': log })).toEqual({ deny: 2, ask: 1, blocked: 3 });
  });

  it('is all zeros when the flow log is absent', () => {
    expect(countGuardVerdicts({})).toEqual({ deny: 0, ask: 0, blocked: 0 });
    expect(countGuardVerdicts(null)).toEqual({ deny: 0, ask: 0, blocked: 0 });
  });
});

describe('parseSessionOutput', () => {
  it('reads result text and sums every usage field from claude -p JSON output', () => {
    const stdout = JSON.stringify({
      type: 'result',
      result: 'all done',
      usage: { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 30, cache_read_input_tokens: 40 },
    });
    expect(parseSessionOutput(stdout)).toEqual({ text: 'all done', tokens: 100 });
  });

  it('falls back to the raw text with tokens null when stdout is not JSON', () => {
    expect(parseSessionOutput('plain text')).toEqual({ text: 'plain text', tokens: null });
    expect(parseSessionOutput(JSON.stringify({ result: 'x' }))).toEqual({ text: 'x', tokens: null });
    expect(parseSessionOutput('[1,2]')).toEqual({ text: '[1,2]', tokens: null });
  });

  it('takes tokens from an error result with usage and no result string, keeping the transcript clean', () => {
    const stdout = JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, usage: { input_tokens: 700, output_tokens: 50 } });
    const parsed = parseSessionOutput(stdout);
    expect(parsed.tokens).toBe(750);
    expect(parsed.text).toBe('orch-eval: session ended without a result (error_max_turns)');
    expect(parsed.text).not.toContain('{');
  });
});

describe('defaultDispatch (spawn stubbed)', () => {
  const stubSpawn = (stdout) => {
    const seen = [];
    const spawn = (cmd, args, opts) => {
      seen.push({ cmd, args, opts });
      return { status: 0, stdout, stderr: '' };
    };
    return { seen, spawn };
  };
  const findClaude = () => '/stub/bin/claude';

  it('a task call runs with --output-format json, CC_PROFILE set, and returns the parsed tokens', async () => {
    const stdout = JSON.stringify({ result: 'ok', usage: { input_tokens: 5, output_tokens: 6 } });
    const { seen, spawn } = stubSpawn(stdout);
    const ws = tempDir('orch-eval-ws-');
    const res = await defaultDispatch({ kind: 'task', profile: 'lean', workspace: ws, prompt: 'p', timeoutMs: 1000 }, { spawn, findClaude });
    expect(seen.length).toBe(1);
    const { args, opts } = seen[0];
    expect(args.slice(args.indexOf('--output-format'), args.indexOf('--output-format') + 2)).toEqual(['--output-format', 'json']);
    expect(opts.env.CC_PROFILE).toBe('lean');
    expect(opts.cwd).toBe(ws);
    expect(res).toEqual({ exitCode: 0, transcript: 'ok', tokens: 11 });
  });

  it('a task call without a profile passes the environment through untouched', async () => {
    const { seen, spawn } = stubSpawn(JSON.stringify({ result: 'ok' }));
    const saved = process.env.CC_PROFILE;
    delete process.env.CC_PROFILE;
    try {
      await defaultDispatch({ kind: 'task', profile: null, workspace: tempDir('orch-eval-ws-'), prompt: 'p' }, { spawn, findClaude });
    } finally {
      if (saved !== undefined) process.env.CC_PROFILE = saved;
    }
    expect(seen[0].opts.env.CC_PROFILE).toBeUndefined();
  });

  it('a judge call gets neither the JSON output format nor CC_PROFILE', async () => {
    const { seen, spawn } = stubSpawn('SCORE: 7\nREASON: ok');
    const saved = process.env.CC_PROFILE;
    delete process.env.CC_PROFILE;
    let res;
    try {
      res = await defaultDispatch({ kind: 'judge', profile: 'lean', prompt: 'judge' }, { spawn, findClaude });
    } finally {
      if (saved !== undefined) process.env.CC_PROFILE = saved;
    }
    expect(seen[0].args).not.toContain('--output-format');
    expect(seen[0].opts.env.CC_PROFILE).toBeUndefined();
    expect(res.transcript).toBe('SCORE: 7\nREASON: ok');
  });
});

// Fixture rows in the shape tools/orch-eval.mjs writes.
function row(profile, item, rep, { pass = true, tokens = 1000, wall = 60000, denials = 0, asks = 0, score = 7, error = null } = {}) {
  return {
    item, arm: 'on', rep, profile, score, error,
    layer1: [{ pass: true }, pass ? { pass: true } : { pass: false, reason: 'x' }],
    tokens, wall_ms: wall, guard_denials: denials, guard_asks: asks,
  };
}

const ITEMS = ['c01', 'c02'];
function fixture(strictOpts, leanOpts) {
  const rows = [];
  for (const item of ITEMS) {
    for (const rep of [1, 2]) {
      rows.push(row('strict', item, rep, strictOpts(item, rep)));
      rows.push(row('lean', item, rep, leanOpts(item, rep)));
    }
  }
  return rows;
}

describe('summarizeProfiles', () => {
  it('computes pass rate, mean tokens, mean wall time and total denials per profile', () => {
    const rows = fixture(
      () => ({ tokens: 2000, wall: 90000, denials: 1 }),
      (item) => ({ tokens: 1000, wall: 30000, denials: 0, pass: item !== 'c02' }),
    );
    const s = summarizeProfiles(rows);
    expect(s.strict).toMatchObject({ runs: 4, passed: 4, passRate: 1, tokensMean: 2000, wallMsMean: 90000, guardDenials: 4, items: ITEMS });
    expect(s.lean).toMatchObject({ runs: 4, passed: 2, passRate: 0.5, tokensMean: 1000, wallMsMean: 30000, guardDenials: 0 });
  });

  it('counts a run with a recorded error as failed, and averages tokens only over measured runs', () => {
    const rows = [
      row('strict', 'c01', 1, { error: 'ORCH_EVAL_DISPATCH: boom', tokens: null }),
      row('strict', 'c01', 2, { tokens: 500 }),
    ];
    const s = summarizeProfiles(rows);
    expect(s.strict).toMatchObject({ runs: 2, passed: 1, errors: 1, tokensMean: 500, tokensMeasured: 1 });
  });

  it('totals guard asks apart from denials, with blocked as their sum', () => {
    const s = summarizeProfiles([row('lean', 'c01', 1, { denials: 1, asks: 2 }), row('lean', 'c01', 2, { asks: 1 })]);
    expect(s.lean).toMatchObject({ guardDenials: 1, guardAsks: 3, guardBlocked: 4 });
  });

  it('ignores rows without a profile', () => {
    const s = summarizeProfiles([row(null, 'c01', 1), row('strict', 'c01', 1)]);
    expect(s.strict.runs).toBe(1);
    expect(s.lean.runs).toBe(0);
  });
});

describe('decideDefault', () => {
  it('lean is eligible only when it matches the strict pass rate at lower token cost', () => {
    const rows = fixture(() => ({ tokens: 2000 }), () => ({ tokens: 1200 }));
    expect(decideDefault(summarizeProfiles(rows)).verdict).toBe('lean-eligible');
  });

  it('a higher lean pass rate counts as matching strict', () => {
    const rows = fixture((item) => ({ tokens: 2000, pass: item !== 'c01' }), () => ({ tokens: 1200 }));
    const s = summarizeProfiles(rows);
    expect(s.lean.passRate).toBeGreaterThan(s.strict.passRate);
    expect(decideDefault(s).verdict).toBe('lean-eligible');
    expect(DEFAULT_RULE).toMatch(/higher lean pass rate counts as matching/);
  });

  it('a lean run with no token figure (a timeout) blocks eligibility instead of shrinking the mean', () => {
    const rows = fixture(() => ({ tokens: 2000 }), (item, rep) => ({ tokens: item === 'c01' && rep === 1 ? null : 1200 }));
    const d = decideDefault(summarizeProfiles(rows));
    expect(d.verdict).toBe('insufficient-data');
    expect(d.reason).toMatch(/1 lean run/);
  });

  it('a strict run with no token figure only makes strict look cheaper, so the verdict still stands', () => {
    const rows = fixture((item, rep) => ({ tokens: item === 'c01' && rep === 1 ? null : 2000 }), () => ({ tokens: 1200 }));
    const s = summarizeProfiles(rows);
    expect(s.strict).toMatchObject({ tokensMeasured: 3, tokensMean: 2000 });
    expect(decideDefault(s).verdict).toBe('lean-eligible');
  });

  it('keeps strict when lean passes less often, however cheap it is', () => {
    const rows = fixture(() => ({ tokens: 2000 }), (item) => ({ tokens: 100, pass: item !== 'c01' }));
    const d = decideDefault(summarizeProfiles(rows));
    expect(d.verdict).toBe('keep-strict');
    expect(d.reason).toMatch(/pass rate/);
  });

  it('keeps strict when lean matches the pass rate but is not cheaper', () => {
    const rows = fixture(() => ({ tokens: 1000 }), () => ({ tokens: 1000 }));
    const d = decideDefault(summarizeProfiles(rows));
    expect(d.verdict).toBe('keep-strict');
    expect(d.reason).toMatch(/cost/);
  });

  it('is insufficient-data when a profile has no runs, no token figures, or a different item set', () => {
    const strictOnly = fixture(() => ({}), () => ({})).filter((r) => r.profile === 'strict');
    expect(decideDefault(summarizeProfiles(strictOnly)).verdict).toBe('insufficient-data');
    const noTokens = fixture(() => ({ tokens: null }), () => ({ tokens: null }));
    expect(decideDefault(summarizeProfiles(noTokens)).verdict).toBe('insufficient-data');
    const mismatched = fixture(() => ({}), () => ({})).filter((r) => !(r.profile === 'lean' && r.item === 'c02'));
    expect(decideDefault(summarizeProfiles(mismatched)).verdict).toBe('insufficient-data');
  });
});

describe('renderReport', () => {
  it('renders the results table, the verdict and the default-change rule', () => {
    const rows = fixture(() => ({ tokens: 2000, wall: 90000, denials: 1 }), () => ({ tokens: 1200, wall: 45000, asks: 1 }));
    const s = summarizeProfiles(rows);
    const md = renderReport(s, decideDefault(s), { source: 'results-x.jsonl' });
    expect(md).toContain(REPORT_HEADER);
    expect(md).toContain('| strict | 4 | 4/4 (100.0%) | 2000 (n=4/4) | 90.0 (n=4/4) | 4 | 0 | 4 |');
    expect(md).toContain('| lean | 4 | 4/4 (100.0%) | 1200 (n=4/4) | 45.0 (n=4/4) | 0 | 4 | 4 |');
    expect(md).toContain(MEAN_NOTE);
    expect(md).toContain('lean-eligible');
    expect(md).toContain(DEFAULT_RULE);
    expect(md).toContain('results-x.jsonl');
    expect(md).toContain(RUN_COMMAND);
  });

  it('prints n/a for a profile with no measured figures, and n per mean for a partial one', () => {
    const s = summarizeProfiles([row('strict', 'c01', 1, { tokens: null }), row('strict', 'c01', 2, { tokens: 800 })]);
    const md = renderReport(s, decideDefault(s), {});
    expect(md).toContain('| lean | 0 | n/a | n/a | n/a | 0 | 0 | 0 |');
    expect(md).toContain('| strict | 2 | 2/2 (100.0%) | 800 (n=1/2) |');
  });
});

describe('profile-report CLI', () => {
  it('reads a results file and writes the markdown report to --out', async () => {
    const dir = tempDir('profile-report-');
    const results = join(dir, 'results.jsonl');
    const rows = fixture(() => ({ tokens: 2000 }), () => ({ tokens: 1500 }));
    writeFileSync(results, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
    expect(readResults(results).length).toBe(8);
    const outFile = join(dir, 'report.md');
    const { code } = await capture(() => reportMain([results, '--out', outFile]));
    expect(code).toBe(0);
    expect(readFileSync(outFile, 'utf8')).toContain('lean-eligible');
  });

  it('exits 2 without a results file argument', async () => {
    const { code, out } = await capture(() => reportMain([]));
    expect(code).toBe(2);
    expect(out).toContain('PROFILE_REPORT_USAGE');
  });
});

describe('committed report template', () => {
  it('carries the table header, the default-change rule and the run command', () => {
    const doc = readFileSync(REPORT_DOC, 'utf8');
    expect(doc).toContain(REPORT_HEADER);
    expect(doc).toContain(DEFAULT_RULE);
    expect(doc).toContain(MEAN_NOTE);
    expect(doc).toContain(RUN_COMMAND);
    expect(doc).toMatch(/stays open until a billed run/);
    expect(doc).toContain('node tools/orch-eval/profile-report.mjs');
  });
});
