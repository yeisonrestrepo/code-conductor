// orchestrate.mjs: the security seat, hand-back claims, the Define review loop, role models at dispatch and the docs envelope. The shared fixture is tests/helpers/orchestrate-fixture.js (FEAT-076).
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { fakeGh, issue, pull } from '../helpers/fake-gh.js';
import { parseSnapshotHeader } from '../../scripts/ticket.mjs';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { cleanGitEnv } from '../helpers/git-env.js';
import * as orchestrateModule from '../../scripts/orchestrate.mjs';
import {
  ENVELOPE_FILE, HANDBACK_DIR, MAY_HAND_BACK, ROLE_ARTIFACTS, REVIEW_CAP, REVIEW_DIR, RUN_FILE, RUN_FILE_MAX_BYTES, SHELL_METACHARACTERS, WRITE_SURFACE,
  Halt, checkTestCommand, docScopes, documentHash, extractTasks, findAgent, forwardGate, isValidRun, nextStep, parseVerdict, recordHandback, taskScope,
} from '../../scripts/orchestrate.mjs';
import { CANDIDATE_PAIRS, DEFAULT_PAIR } from '../../scripts/doc-locations.mjs';
import { docSurface } from '../../scripts/docs-sync.mjs';
import { releaseSurface, validateProfile } from '../../scripts/release.mjs';
import {
  DEFAULT_MAP, DEFAULT_SEGMENT, FIXTURE_MODELS, OWNER_FILE, PKG, PLAN, REPO_ROOT, ROLES, ROW, RUN_OK, SCANS_NONE, SCRIPT, SEC_NONE, SPEC, START_USAGE, TWO_TASKS, USAGE, abandonedRecord, agents, approveArgs, auditReport, awaiting, blank, claudeMd, configured, docOf, driveTo, envelope, envelopeText, fixtureCommit, fixtureGit, handbackLine, hb, home, installedRepo, installedScope, lastLine, loop, norm, openFirst, orch, plan, putDoc, resetRoot, reviewPath, reviseTo, roleModels, root, runFile, runFileText, runText, say, script, securityPass, securityReport, sha, skipLoop, startConfigured, task, writeReview,
} from '../helpers/orchestrate-fixture.js';

describe('scope [FEAT-011 AC8]', () => {
  it('extracts the Files block of each task, strips line suffixes and adds the plan file', () => {
    const tasks = extractTasks(TWO_TASKS);
    expect(tasks.map((t) => t.id)).toEqual(['Task 1', 'Task 2']);
    expect(taskScope(tasks[0], PLAN)).toEqual(['src/a.js', 'src/a.test.js', PLAN]);
    expect(taskScope(tasks[1], PLAN)).toEqual(['src/b.js', PLAN]);
  });

  it('halts with ORCH_EMPTY_SCOPE on a task that declares no files', () => {
    expect(() => taskScope(extractTasks('### Task 1: nothing\n\n- [ ] **Step 1**\n')[0], PLAN)).toThrow('ORCH_EMPTY_SCOPE');
  });

  it('halts with ORCH_EMPTY_SCOPE on a plan with zero tasks, writing no gate', () => {
    driveTo('plan');
    plan('# Plan\n\nNo tasks here.\n');
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    const r = orch(approveArgs('plan'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_EMPTY_SCOPE: /);
    expect(runFile().gate).toBe('boundary_routed');
    expect(runFile().halt.code).toBe('ORCH_EMPTY_SCOPE');
  });

  it('[BUG-078] a plan task of 20 files still halts ORCH_SCOPE_OVER_CAP at approve plan', () => {
    driveTo('plan');
    plan(`# Plan\n\n${task(1, Array.from({ length: 20 }, (_, i) => `src/f${i}.js`))}`);
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    const r = orch(approveArgs('plan'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SCOPE_OVER_CAP: Task 1 needs 21 scope entries; the cap is 20');
    expect(runFile().halt.code).toBe('ORCH_SCOPE_OVER_CAP');
  });

  it.each([[19, 'passes'], [20, 'halts']])('a task with %i files plus the plan file %s at the cap of 20', (n, outcome) => {
    const files = Array.from({ length: n }, (_, i) => `src/f${i}.js`);
    const call = () => taskScope({ id: 'Task 1', files }, PLAN);
    if (outcome === 'passes') expect(call()).toHaveLength(20);
    else expect(call).toThrow('ORCH_SCOPE_OVER_CAP: Task 1 needs 21 scope entries; the cap is 20');
  });

  it('halts on a scope path past the 300-character element cap rather than truncating it', () => {
    expect(() => taskScope({ id: 'Task 1', files: ['src/' + 'x'.repeat(300)] }, PLAN)).toThrow(/^ORCH_SCOPE_OVER_CAP: Task 1 has a 304-character path/);
  });

  it('[#128] measures a backslash path as the validator does, so it halts here by name', () => {
    const path = 'src' + String.fromCharCode(92) + 'x'.repeat(296); // 300 characters, 301 escaped
    expect(() => taskScope({ id: 'Task 1', files: [path] }, PLAN)).toThrow('ORCH_SCOPE_OVER_CAP: Task 1 has a 301-character path; the cap is 300');
  });

  it('installs a code envelope holding RW and exactly the task scope', () => {
    driveTo('code');
    expect(orch(['install', 'code']).status).toBe(0);
    expect(envelope().sys).toMatchObject({ role: 'code', tk: 'RW', ph: 'impl' });
    expect(envelope().ops).toMatchObject({ scope: ['src/a.js', 'src/a.test.js', PLAN], gate: 'define_approved' });
  });
});

describe('every handoff is a validated envelope [FEAT-011 AC1, AC2]', () => {
  // A known envelope on disk, so "unchanged" is a byte comparison rather than an absence.
  function dispatched(role) {
    driveTo(role);
    orch(['install', role]);
    return envelopeText();
  }
  function expectHalt(r, code, before) {
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    expect(runFile().halt.code).toBe(code);
    expect(envelopeText()).toBe(before);
  }

  it('[AC1] install writes no envelope that fails snap-validate --to', () => {
    driveTo('spec');
    writeFileSync(join(root, RUN_FILE), JSON.stringify({ ...runFile(), gate: 'build_executed' }));
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[AC1] handback records nothing that fails snap-validate', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: 'SNAP_HANDBACK {"v":3}\n' });
    expect(r.status).toBe(1);
    expect(runFile().handbacks).toEqual([]);
    expect(envelopeText()).toBe(before);
  });

  it.each([['no', ''], ['two', `${handbackLine('spec', 'boundary_routed')}\n${handbackLine('spec', 'boundary_routed')}\n`]])(
    '[AC2] ORCH_HANDBACK_MISSING on %s SNAP_HANDBACK lines', (_, input) => {
      const before = dispatched('spec');
      expectHalt(orch(['handback', 'spec'], { input }), 'ORCH_HANDBACK_MISSING', before);
    });

  it('[AC2] ORCH_HANDBACK_INVALID quotes the validator verbatim', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: 'SNAP_HANDBACK {not json}\n' });
    expectHalt(r, 'ORCH_HANDBACK_INVALID', before);
    expect(r.err).toBe('ORCH_HANDBACK_INVALID: SNAP_ERROR: malformed JSON');
  });

  it('[AC2] ORCH_HANDBACK_INVALID on a valid envelope that is not v3', () => {
    const before = dispatched('spec');
    const v1 = 'SNAP_HANDBACK {"v":1,"sys":{"ph":"spec","c":"0000000","s":"FEAT-011"},"ops":{"n":[],"f":[]},"mem":{"d":[],"x":[]}}\n';
    const r = orch(['handback', 'spec'], { input: v1 });
    expectHalt(r, 'ORCH_HANDBACK_INVALID', before);
    expect(r.err).toBe('ORCH_HANDBACK_INVALID: a hand-back must be a v3 or v4 envelope, got v1');
  });

  it('[AC2] ORCH_HANDBACK_ROLE_MISMATCH when the hand-back names another role', () => {
    const before = dispatched('spec');
    expectHalt(orch(['handback', 'spec'], { input: say('plan', 'boundary_routed') }), 'ORCH_HANDBACK_ROLE_MISMATCH', before);
  });

  it('[AC2] ORCH_GATE_UNEARNED when spec claims define_approved, and plan is not dispatched', () => {
    const before = dispatched('spec');
    const r = orch(['handback', 'spec'], { input: say('spec', 'define_approved') });
    expectHalt(r, 'ORCH_GATE_UNEARNED', before);
    expect(r.err).toBe('ORCH_GATE_UNEARNED: spec may hand back boundary_routed, not define_approved');
    expect(orch(['install', 'plan']).status).toBe(2);
  });

  it('[AC2] ORCH_HANDBACK_CONFLICT on a second report for one position, keeping the first', () => {
    const before = dispatched('spec');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    const first = runFile().handbacks;
    const r = orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expectHalt(r, 'ORCH_HANDBACK_CONFLICT', before);
    expect(r.err).toBe('ORCH_HANDBACK_CONFLICT: spec already handed back for this position; a second report is not routed');
    expect(runFile().handbacks).toEqual(first);
  });

  it('[AC2] SNAP_GATE_MISMATCH halts install as the backstop behind the router', () => {
    const before = dispatched('spec');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    skipLoop('spec');
    orch(approveArgs('spec'));
    writeFileSync(join(root, RUN_FILE), JSON.stringify({ ...runFile(), gate: 'define_approved' }));
    const r = orch(['install', 'plan']);
    expectHalt(r, 'SNAP_GATE_MISMATCH', before);
    expect(r.err).toBe('SNAP_GATE_MISMATCH: SNAP_ERROR: SNAP_GATE_MISMATCH: plan expects boundary_routed, got define_approved');
  });
});

describe('review loop over review files [FEAT-058]', () => {
  it('R1 refuses --round outside the await window, writing nothing', () => {
    driveTo('spec');
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the next step is install spec' });
    expect(runText()).toBe(before);
  });

  it('R2 opens round 1 on the document, recording its hash, its path and the reviewer pass', () => {
    expect(openFirst('spec')).toMatchObject({ status: 0, out: `review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('R3 refuses --round while the reviewer pass is unrecorded, writing nothing', () => {
    openFirst('spec');
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: round 1 awaits its review record' });
    expect(runText()).toBe(before);
  });

  it('R4 refuses --record unless a reviewer pass is open', () => {
    awaiting('spec');
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
    putDoc('spec', '# Demo spec\n');
    orch(['review', 'spec', '--round', SPEC]);
    writeReview('spec', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record']).status).toBe(0);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
  });

  it('[E2] R5 --record on CLEAN closes clean, keeps only the outcome and removes .conductor/review', () => {
    openFirst('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 0, out: 'review spec closed clean at round 1' });
    expect(loop('spec')).toEqual({ round: 1, outcome: 'clean', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('[E1] R6 --record on OPEN below the cap prints the document and review paths with their hashes', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    const r1 = writeReview('spec', 1, 'OPEN 2', [ROW, '- [CR] the boundary case is not addressed (absent)']);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({
      status: 0, out: `review spec round 1: OPEN 2; revise ${SPEC} sha256 ${h1} from .conductor/review/spec-1.md sha256 ${r1}`,
    });
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: h1, doc: SPEC, await: 'revision' });
    expect(existsSync(join(root, reviewPath('spec', 1)))).toBe(true);
  });

  it('[E2][E3] R7 a revision that leaves the spec unchanged closes the loop unchanged at the next round, exit 0', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    expect(reviseTo('spec', 1, '# Demo spec\n')).toMatchObject({ status: 0, out: `review spec closed unchanged at round 2: ${SPEC} still hashes ${h1}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: 'unchanged', sha256: h1 });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(runFile().halt).toBeNull();
  });

  it('[E3] R8 a plan revision that only ticks checkboxes is unchanged', () => {
    openFirst('plan');
    const h1 = documentHash('plan', TWO_TASKS);
    const ticked = TWO_TASKS.replaceAll('- [ ] **Step 1', '- [X] **Step 1');
    expect(reviseTo('plan', 1, ticked).out).toBe(`review plan closed unchanged at round 2: ${PLAN} still hashes ${h1}`);
    expect(loop('plan')).toEqual({ round: 2, outcome: 'unchanged', sha256: h1 });
  });

  it('[E3] R9 a changed document opens the next round and records its new hash', () => {
    openFirst('spec');
    expect(reviseTo('spec', 1, '# Demo spec, revised\n')).toMatchObject({ status: 0, out: `review spec round 2 of 3: ${SPEC} sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('[E2] R10 an OPEN record at round 3 closes cap, prints the rows and removes .conductor/review', () => {
    openFirst('spec');
    reviseTo('spec', 1, '# Demo spec, revision 1\n');
    reviseTo('spec', 2, '# Demo spec, revision 2\n');
    writeReview('spec', 3, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 0, out: `review spec closed cap at round 3\n${ROW}` });
    expect(loop('spec')).toEqual({ round: 3, outcome: 'cap', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each([
    ['a missing file', null],
    ['a bad last line', ['Review.', 'REVIEW spec round 1: DONE']],
    ['a verdict that is not the last non-blank line', ['REVIEW spec round 1: CLEAN', 'trailing prose']],
    ['the wrong role', ['REVIEW plan round 1: CLEAN']],
    ['the wrong round', ['REVIEW spec round 2: CLEAN']],
    ['OPEN with fewer rows than k', [ROW, 'REVIEW spec round 1: OPEN 2']],
    ['CLEAN with a row line', [ROW, 'REVIEW spec round 1: CLEAN']],
    ['OPEN 0', ['REVIEW spec round 1: OPEN 0']],
  ])('R11 --record refuses ORCH_REVIEW_UNPARSED on %s, writing nothing', (_name, lines) => {
    openFirst('spec');
    if (lines) {
      mkdirSync(join(root, REVIEW_DIR), { recursive: true });
      writeFileSync(join(root, reviewPath('spec', 1)), lines.join('\n') + '\n');
    }
    const before = runText();
    const r = orch(['review', 'spec', '--record']);
    expect(r.status).toBe(2);
    expect(r.err.startsWith('orchestrate: ORCH_REVIEW_UNPARSED: .conductor/review/spec-1.md ')).toBe(true);
    expect(runText()).toBe(before);
  });

  it('R12 --record refuses ORCH_REVIEW_DOC_MOVED when the document changed during the pass, writing nothing', () => {
    openFirst('spec');
    const h1 = sha(SPEC);
    putDoc('spec', '# Demo spec, edited mid-review\n');
    writeReview('spec', 1, 'CLEAN');
    const before = runText();
    expect(orch(['review', 'spec', '--record'])).toMatchObject({
      status: 2, err: `orchestrate: ORCH_REVIEW_DOC_MOVED: ${SPEC} no longer hashes ${h1}; the review describes a document that is gone`,
    });
    expect(runText()).toBe(before);
  });

  it('[E2] R13 --close skipped:<reason> removes .conductor/review at round 0 and at an open round', () => {
    awaiting('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(orch(['review', 'spec', '--close', 'skipped:dispatch'])).toMatchObject({ status: 0, out: 'review spec closed skipped:dispatch at round 0' });
    expect(loop('spec')).toEqual({ round: 0, outcome: 'skipped:dispatch', sha256: null });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(orch(approveArgs('spec')).status).toBe(0);
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    orch(['review', 'plan', '--round', PLAN]);
    writeReview('plan', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'plan', '--close', 'skipped:blocked']).out).toBe('review plan closed skipped:blocked at round 1');
    expect(loop('plan')).toEqual({ round: 1, outcome: 'skipped:blocked', sha256: sha(PLAN) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each(['clean', 'cap', 'unchanged', 'skipped:', 'skipped:Denied', 'skipped:a b', `skipped:${'a'.repeat(41)}`, 'done'])('R14 --close %j refuses with the usage line, writing nothing', (outcome) => {
    awaiting('spec');
    expect(orch(['review', 'spec', '--close', outcome])).toMatchObject({ status: 2, err: USAGE });
    expect(loop('spec')).toBeUndefined();
  });

  it('R15 refuses a malformed call with the usage line', () => {
    awaiting('spec');
    const calls = [['spec'], ['spec', '--open'], ['spec', '--round'], ['spec', '--round', SPEC, 'x'], ['spec', '--record', 'x'], ['spec', '--close'], ['spec', '--close', 'skipped:verb', 'x']];
    for (const args of calls) expect(orch(['review', ...args])).toMatchObject({ status: 2, err: USAGE });
    expect(loop('spec')).toBeUndefined();
  });

  it('R16 a closed loop refuses every form', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    orch(['review', 'spec', '--close', 'skipped:verb']);
    for (const args of [['--round', SPEC], ['--record'], ['--close', 'skipped:verb']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed skipped:verb; a closed loop does not reopen' });
    }
  });

  it('R17 refuses a fourth round with ORCH_REVIEW_CAP, a refusal that sets no halt', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    const seeded = { round: 3, outcome: null, sha256: 'a'.repeat(64), doc: SPEC, await: 'revision' };
    runFileText(JSON.stringify({ ...runFile(), review: { spec: seeded } }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({
      status: 2, err: 'orchestrate: ORCH_REVIEW_CAP: review spec has run 3 rounds; close it with --close skipped:<reason>',
    });
    expect(runFile().halt).toBeNull();
    expect(loop('spec')).toEqual(seeded);
  });

  it.each([
    ['an absolute path', () => join(root, SPEC), USAGE],
    ['a path with ..', () => '../demo-design.md', USAGE],
    ['a missing file', () => 'docs/none.md', 'orchestrate: cannot read docs/none.md'],
  ])('R18 --round refuses %s, writing nothing', (_name, rel, err) => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', rel()])).toMatchObject({ status: 2, err });
    expect(loop('spec')).toBeUndefined();
  });

  it('R19 runs a separate loop for plan in its own window, and refuses spec there', () => {
    openFirst('plan');
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the next step is approve plan' });
    expect(Object.keys(runFile().review)).toEqual(['spec', 'plan']);
    expect(loop('plan')).toMatchObject({ round: 1, outcome: null, await: 'review' });
  });

  it('R20 a loop opened before FEAT-058 refuses --record and closes as an explicit skip', () => {
    awaiting('spec');
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 1, outcome: null } } }));
    expect(orch(['review', 'spec', '--record'])).toMatchObject({ status: 2, err: 'orchestrate: review spec --record: no reviewer pass is open' });
    expect(orch(['review', 'spec', '--close', 'skipped:verb']).status).toBe(0);
    expect(loop('spec')).toEqual({ round: 1, outcome: 'skipped:verb', sha256: null });
    expect(orch(approveArgs('spec')).status).toBe(0);
  });

  it('M1 the main path: OPEN, a revision, CLEAN, then the approval of the revised hash', () => {
    openFirst('spec');
    expect(reviseTo('spec', 1, '# Demo spec, revised\n').out).toBe(`review spec round 2 of 3: ${SPEC} sha256 ${sha(SPEC)}`);
    writeReview('spec', 2, 'CLEAN');
    expect(orch(['review', 'spec', '--record']).out).toBe('review spec closed clean at round 2');
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 0, out: `spec approved: sha256 ${sha(SPEC)}` });
    expect(loop('spec')).toEqual({ round: 2, outcome: 'clean', sha256: sha(SPEC) });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it.each(['spec', 'plan'])('P1 approve %s refuses ORCH_REVIEW_OPEN when the loop never ran, writing nothing', (kind) => {
    awaiting(kind);
    const args = approveArgs(kind);
    const before = runText();
    expect(orch(args)).toMatchObject({ status: 2, err: `orchestrate: ORCH_REVIEW_OPEN: review ${kind} is not run; close it before the approval` });
    expect(runText()).toBe(before);
  });

  it.each(['spec', 'plan'])('P2 approve %s refuses ORCH_REVIEW_OPEN while the loop is open, writing nothing', (kind) => {
    openFirst(kind);
    const args = approveArgs(kind);
    const before = runText();
    expect(orch(args)).toMatchObject({ status: 2, err: `orchestrate: ORCH_REVIEW_OPEN: review ${kind} is open at round 1; close it before the approval` });
    expect(runText()).toBe(before);
  });

  it.each(['clean', 'unchanged', 'skipped:owner'])('P3 approve spec passes once the loop closed %s', (outcome) => {
    openFirst('spec');
    if (outcome === 'clean') { writeReview('spec', 1, 'CLEAN'); orch(['review', 'spec', '--record']); }
    if (outcome === 'unchanged') reviseTo('spec', 1, '# Demo spec\n');
    if (outcome === 'skipped:owner') orch(['review', 'spec', '--close', outcome]);
    expect(loop('spec').outcome).toBe(outcome);
    expect(orch(approveArgs('spec')).status).toBe(0);
  });

  it('isValidRun accepts a run with and without review, unchanged', () => {
    const run = { v: 1, session_id: 's', item: 'FEAT-041', ...blank };
    expect(isValidRun(run)).toBe(true);
    expect(isValidRun({ ...run, review: { spec: { round: 1, outcome: 'clean', sha256: 'a'.repeat(64) } } })).toBe(true);
    expect(isValidRun({ ...run, review: { spec: { round: 1, outcome: null, sha256: 'a'.repeat(64), doc: SPEC, await: 'review' } } })).toBe(true);
  });

  it('[E2] end prints the review record and removes .conductor/review', () => {
    openFirst('spec');
    writeReview('spec', 1, 'CLEAN');
    expect(abandonedRecord(orch(['end', '--abandon']).out).review).toEqual({ spec: { round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' } });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('a start over a stale run clears .conductor/review', () => {
    orch(['start', 'FEAT-011'], { sid: 'old-session' });
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, reviewPath('spec', 1)), 'stale\n');
    expect(orch(['start', 'FEAT-012']).status).toBe(0);
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
  });

  it('refuses on a halted run, writing nothing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    runFileText(JSON.stringify({ ...runFile(), halt: { code: 'SNAP_ERROR', reason: 'x', at: 'y' } }));
    const r = orch(['review', 'spec', '--round', SPEC]);
    expect(r.status).toBe(2);
    expect(r.err).toContain('halted with SNAP_ERROR');
    expect(loop('spec')).toBeUndefined();
  });

  it('[RF2] starts fresh over a corrupt review field instead of crashing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    const opened = `review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}`;
    runFileText(JSON.stringify({ ...runFile(), review: 'corrupt' }));
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(opened);
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 'two', outcome: null } } }));
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(opened);
    expect(loop('spec')).toEqual({ round: 1, outcome: null, sha256: sha(SPEC), doc: SPEC, await: 'review' });
  });

  it('[FEAT-061, FEAT-055, FEAT-054] names review, resume and envelope in the usage line', () => {
    expect(orch(['nope']).err).toBe('orchestrate: usage: orchestrate.mjs start|install|handback|approve|hash|review|delegate|resume|envelope|end');
  });
});

describe('approve spec binds the spec hand-back [BUG-077]', () => {
  const OTHER = 'docs/specs/other-design.md';
  const put = (rel, text = '# Demo spec\n') => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const handBack = (f) => {
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: `Done.\n${handbackLine('spec', 'boundary_routed', { f })}\n` }).status).toBe(0);
    expect(skipLoop('spec').status).toBe(0);
  };
  const handedBack = (f) => { driveTo('spec'); handBack(f); };
  const notNamed = (rel, named, folder = 'docs/specs/') =>
    `orchestrate: ORCH_SPEC_NOT_HANDED_BACK: approve spec: ${rel} is not a document the spec hand-back names under ${folder} (${named}); show the approval for a named document`;
  const refuses = (rel, named, folder) => {
    const before = runText();
    const r = orch(['approve', 'spec', rel, sha(rel)]);
    expect({ status: r.status, err: r.err }).toEqual({ status: 2, err: notNamed(rel, named, folder) });
    expect(runText()).toBe(before);
  };

  it('B1 [AC1] the one named document approves as before', () => {
    handedBack([`${SPEC}:C`]);
    put(SPEC);
    const r = orch(approveArgs('spec'));
    expect(r.status).toBe(0);
    expect(r.out).toContain(`spec approved: sha256 ${sha(SPEC)}`);
    expect(runFile().approvals.spec).toMatchObject({ path: SPEC, sha256: sha(SPEC) });
  });

  it('B2 [AC2] a readable document the hand-back does not name refuses and writes nothing', () => {
    handedBack([`${SPEC}:C`]);
    put(SPEC);
    put(OTHER, '# Other\n');
    refuses(OTHER, SPEC);
  });

  // BUG-075: the hand-back itself halts on a path outside the folder, so only an edited run file still reaches approve with one.
  const storedSpecFiles = (f) => {
    const run = runFile();
    const entry = run.handbacks.findLast((h) => h.role === 'spec');
    const env = JSON.parse(entry.snap);
    entry.snap = JSON.stringify({ ...env, ops: { ...env.ops, f } });
    runFileText(JSON.stringify(run, null, 2) + '\n');
  };

  it('B3 [AC3] a named document outside the spec folder refuses', () => {
    handedBack([`${SPEC}:C`]);
    storedSpecFiles([`${SPEC}:C`, 'README.md:M']);
    put(SPEC);
    put('README.md', '# Readme\n');
    refuses('README.md', SPEC);
  });

  it.each([SPEC, OTHER])('B4 [AC6] either of two named documents approves: %s', (rel) => {
    handedBack([`${SPEC}:C`, `${OTHER}:M`]);
    put(SPEC);
    put(OTHER, '# Other\n');
    expect(orch(['approve', 'spec', rel, sha(rel)]).status).toBe(0);
  });

  it.each([[[]], [[`${SPEC}:D`]]])('B5 [AC7] a hand-back naming no usable document refuses with none: %j', (f) => {
    handedBack(f);
    put(SPEC);
    refuses(SPEC, 'none');
  });

  it('B6 [AC4] a missing file keeps the cannot-read refusal', () => {
    handedBack([`${SPEC}:C`]);
    const r = orch(['approve', 'spec', 'docs/specs/none.md', '0'.repeat(64)]);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: cannot read docs/specs/none.md');
  });

  it('B7 [AC5] with a group pinned, a path outside the group folder refuses', () => {
    agents();
    put('.claude/specs/a.md', '# x\n');
    put('BACKLOG.md', '# Backlog\n\n## Pillar 3: X\n\n### [ ] `[FEAT-011]` y\n');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    handBack([]);
    storedSpecFiles(['.claude/specs/b-design.md:C']);
    put('.claude/specs/b-design.md', '# B\n');
    refuses('.claude/specs/b-design.md', 'none', '.claude/specs/pillar-3/');
  });
});

describe('hand-back claims, end and approver [BUG-075]', () => {
  const TASK1 = ['src/a.js', 'src/a.test.js', PLAN];
  const codeSay = (extra) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', extra)}\n`;
  const atCode = () => { driveTo('code'); expect(orch(['install', 'code']).status).toBe(0); };
  // A refused claim halts with its code and leaves the record as it was, apart from the halt.
  const haltsUnrecorded = (role, input, err) => {
    const before = runFile();
    const r = orch(['handback', role], { input });
    expect({ status: r.status, err: r.err }).toEqual({ status: 1, err });
    const after = runFile();
    expect(after.halt.code).toBe(err.split(':')[0]);
    expect(after.handbacks).toEqual(before.handbacks);
    expect(after.tasks).toEqual(before.tasks);
  };
  const mismatch = (role, expected, claimed) => `ORCH_HANDBACK_SCOPE_MISMATCH: ${role} was installed with scope ${expected}, the hand-back names ${claimed}`;
  const outside = (role, path, scope) => `ORCH_HANDBACK_OUT_OF_SCOPE: ${role} lists ${path} in ops.f, outside its scope ${scope}`;
  const unverified = (next) => `orchestrate: ORCH_END_UNVERIFIED: run FEAT-011 is at ${next} with no verify_pass; end it only after qa, after a halt, or with end --abandon on the owner's word`;
  const verified = () => {
    driveTo('qa');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
  };

  it('C1 [AC1] a code hand-back naming scope ["**"] halts ORCH_HANDBACK_SCOPE_MISMATCH and records nothing', () => {
    atCode();
    haltsUnrecorded('code', codeSay({ scope: ['**'], f: ['../x:M'] }), mismatch('code', JSON.stringify(TASK1), '["**"]'));
  });

  it.each(['src/b.js:M', 'README.md:M', '../x:M', '/abs:M', 'a/./b:M', 'a//b:M', 'C:/x:M', 'src/a.js/:M'])('C2 [AC2] ops.f entry %s halts ORCH_HANDBACK_OUT_OF_SCOPE', (entry) => {
    atCode();
    haltsUnrecorded('code', codeSay({ f: ['src/a.js:M', entry] }), outside('code', entry.slice(0, -2), JSON.stringify(TASK1)));
  });

  it('C3 [AC3] the installed scope in another order halts ORCH_HANDBACK_SCOPE_MISMATCH', () => {
    atCode();
    const reversed = [...TASK1].reverse();
    haltsUnrecorded('code', codeSay({ scope: reversed }), mismatch('code', JSON.stringify(TASK1), JSON.stringify(reversed)));
  });

  it('C4 [AC4] a conforming code hand-back is recorded as before', () => {
    atCode();
    const r = orch(['handback', 'code'], { input: codeSay({ f: ['src/a.js:M', 'src/a.test.js:C', `${PLAN}:M`] }) });
    // BUG-092: the fixture is no git work tree, so install recorded the split check as unavailable.
    expect(r).toMatchObject({ status: 0, out: 'code handed back build_executed; split check: unavailable (the project is not a git work tree)' });
    expect(runFile().tasks.done).toBe(1);
    expect(runFile().halt).toBeNull();
  });

  it('C5 [AC4] a fix round is checked against its fix scope', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    expect(envelope().ops.scope).toEqual(['src/a.js']);
    const done = runFile().tasks.done;
    expect(orch(['handback', 'code'], { input: codeSay({ f: ['src/a.js:M'] }) }).status).toBe(0);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
    expect(runFile().tasks.done).toBe(done);
  });

  it('C5b [BUG-078] a fix-round hand-back naming the plan in ops.f halts ORCH_HANDBACK_OUT_OF_SCOPE', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltsUnrecorded('code', codeSay({ f: ['src/a.js:M', `${PLAN}:M`] }), outside('code', PLAN, JSON.stringify(['src/a.js'])));
  });

  it('C6 [AC4] a fix-round hand-back naming a plan file outside the fix scope halts', () => {
    driveTo('audit');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']) }).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltsUnrecorded('code', codeSay({ f: ['src/b.js:M'] }), outside('code', 'src/b.js', JSON.stringify(['src/a.js'])));
  });

  it.each([
    ['spec', 'README.md:M', '["docs/specs/**"]'],
    ['spec', 'docs/specs/../x.md:C', '["docs/specs/**"]'],
    ['plan', `${SPEC}:C`, '["docs/plans/**"]'],
  ])('C7 [AC5] a %s hand-back naming %s halts ORCH_HANDBACK_OUT_OF_SCOPE', (role, entry, scope) => {
    driveTo(role);
    expect(orch(['install', role]).status).toBe(0);
    const f = role === 'spec' ? [`${SPEC}:C`, entry] : [`${PLAN}:C`, entry];
    haltsUnrecorded(role, `Done.\n${handbackLine(role, 'boundary_routed', { f })}\n`, outside(role, entry.slice(0, -2), scope));
  });

  it('C8 [AC5] a plan hand-back naming its document under the plan folder is recorded', () => {
    driveTo('plan');
    expect(orch(['install', 'plan']).status).toBe(0);
    expect(orch(['handback', 'plan'], { input: `Done.\n${handbackLine('plan', 'boundary_routed', { f: [`${PLAN}:C`] })}\n` }).status).toBe(0);
    expect(runFile().handbacks.at(-1).role).toBe('plan');
  });

  it.each(['audit', 'qa', 'security'])('C9 [AC6] a %s hand-back carrying ops.scope halts ORCH_HANDBACK_SCOPE_MISMATCH', (role) => {
    driveTo(role);
    expect(orch(['install', role]).status).toBe(0);
    const extra = { scope: ['src/a.js'], ...(role === 'security' ? { v: 4, sys: { ph: 'rev' } } : {}) };
    const line = handbackLine(role, role === 'qa' ? 'verify_pass' : 'build_executed', extra);
    const input = role === 'security' ? securityReport().replace(/^SNAP_HANDBACK .*$/m, line) : role === 'audit' ? `Done.\nVERDICT: APPROVE\n${line}\n` : `Done.\n${line}\n`;
    haltsUnrecorded(role, input, mismatch(role, 'none', '["src/a.js"]'));
  });

  it('C10 [AC7] the scope is recomputed, never read back from the envelope file', () => {
    atCode();
    const env = envelope();
    writeFileSync(join(root, ENVELOPE_FILE), JSON.stringify({ ...env, ops: { ...env.ops, scope: ['**'] } }) + '\n');
    haltsUnrecorded('code', codeSay({ scope: ['**'] }), mismatch('code', JSON.stringify(TASK1), '["**"]'));
  });

  it('E1 [AC8] end on a live run with no verify_pass refuses and removes nothing', () => {
    atCode();
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orch(['end']);
    expect({ status: r.status, err: r.err, out: r.out }).toEqual({ status: 2, err: unverified('install code'), out: '' });
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(true);
  });

  it('E2 [AC9] end after qa\'s verify_pass prints the record byte for byte', () => {
    verified();
    const record = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end'])).toMatchObject({ status: 0, out: record });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('E3 [AC9] end on a halted run, an invalid run file and no run file behaves as before', () => {
    atCode();
    expect(orch(['handback', 'code'], { input: 'Done.\n' }).status).toBe(1);
    const halted = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end'])).toMatchObject({ status: 0, out: halted });
    runFileText('{not json');
    expect(orch(['end'])).toMatchObject({ status: 0, out: '{not json' });
    expect(orch(['end'])).toMatchObject({ status: 0, out: 'no run file' });
  });

  it('E4 [AC10] end --abandon drops a live unverified run under its abandon line, and prints a verified one alone', () => {
    atCode();
    const record = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    const r = orch(['end', '--abandon']);
    expect(r).toMatchObject({ status: 0, out: `run FEAT-011 abandoned at define_approved before verify_pass\n${record}` });
    for (const f of [RUN_FILE, ENVELOPE_FILE]) expect(existsSync(join(root, f))).toBe(false);
    rmSync(join(root, PLAN));
    verified();
    const done = readFileSync(join(root, RUN_FILE), 'utf8').trim();
    expect(orch(['end', '--abandon'])).toMatchObject({ status: 0, out: done });
  });

  it.each([[['--force']], [['--abandon', 'x']]])('E5 end with arguments %j refuses with its usage', (args) => {
    atCode();
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    expect(orch(['end', ...args])).toMatchObject({ status: 2, err: 'orchestrate: usage: orchestrate.mjs end [--abandon]' });
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it.each([['set', true], ['unset', false]])('A1 [AC11] approve records by "owner" with git user.name %s', (_, named) => {
    driveTo('code', { prep: () => { fixtureGit('init', '-q'); if (named) fixtureGit('config', 'user.name', 'Someone Else'); } });
    expect(runFile().approvals.spec.by).toBe('owner');
    expect(runFile().approvals.plan.by).toBe('owner');
  });
});

describe('security seat [FEAT-034]', () => {
  const lockfile = () => writeFileSync(join(root, 'package-lock.json'), '{}');
  const AWS = 'AKIA' + 'Q'.repeat(16);
  const DEP_HIGH = '- [blocker] package-lock.json:1 — high dependency: left-pad@<1.3.0; prototype pollution';
  const SCANS_RAN = 'SCANS: dependency=ran secrets=ran scripts=ran';
  const SEC = { threshold: 'high', dependency: 'audit', base: null, audit_command: 'npm audit --json', scan_command: 'node s.mjs none high' };
  const base3 = { ...blank, gate: 'build_executed', approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } };
  const audited = [...hb('spec', 'plan', 'code'), { role: 'audit', verdict: 'APPROVE', round: 1 }];
  const withSec = (...extra) => ({ ...base3, security: SEC, handbacks: [...audited, ...extra] });
  const lastEntry = () => runFile().handbacks.at(-1);
  const aws = (path = 'src/config.js') => `- [blocker] ${path}:1 — critical secret: AWS access key id; value withheld`;
  const writeSecret = () => { mkdirSync(join(root, 'src'), { recursive: true }); writeFileSync(join(root, 'src/config.js'), `const k = '${AWS}';\n`); };

  it.each([
    ['after the last audit a run with a security object dispatches security', withSec().handbacks, SEC, { role: 'security' }],
    ['an unblocked security entry dispatches qa', withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }).handbacks, SEC, { role: 'qa' }],
    ['a qa entry after security ends the run', withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }, { role: 'qa' }).handbacks, SEC, { end: true }],
    ['an ESCALATE entry ends the run', withSec({ role: 'security', security: { verdict: 'ESCALATE', blocked: true } }).handbacks, SEC, { end: true }],
    ['a FEAT-034 entry without a verdict ends the run', withSec({ role: 'security', security: { blocked: false } }).handbacks, SEC, { end: true }],
    ['a granted fix still dispatches code, not security', [...hb('spec', 'plan', 'code'), { role: 'audit', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js'], review: 'r', sha256: 'a'.repeat(64) } }], SEC, { role: 'code', fix: 1 }],
  ])('N1 %s', (_, handbacks, security, expected) => {
    expect(nextStep({ ...base3, security, handbacks })).toEqual(expected);
  });

  it.each([
    ['absent', 'no security entry', []],
    ['RETURN', 'a RETURN entry', [{ role: 'security', security: { verdict: 'RETURN', blocked: true } }]],
    ['absent', 'a FEAT-034 entry without a verdict', [{ role: 'security', security: { blocked: false } }]],
  ])('R1 recordHandback refuses qa verify_pass ORCH_GATE_WITHHELD on %s (%s)', (state, _, extra) => {
    expect(() => recordHandback(withSec(...extra), 'qa', 'verify_pass')).toThrow(`ORCH_GATE_WITHHELD: qa may not forward verify_pass: the security verdict is ${state}`);
  });

  it('R2 recordHandback forwards qa verify_pass over an unblocked security entry', () => {
    expect(recordHandback(withSec({ role: 'security', security: { verdict: 'APPROVE', blocked: false } }), 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('R3 [C13] recordHandback on a run without security forwards verify_pass over the audit alone and records not-configured on the qa entry', () => {
    const run = { ...base3, handbacks: audited };
    const next = recordHandback(run, 'qa', 'verify_pass');
    expect(next.gate).toBe('verify_pass');
    expect(next.handbacks.at(-1).security).toBe('not-configured (run predates FEAT-034)');
  });

  const findings = [DEP_HIGH, '- [minor] a.js:3 — low secret: generic secret assignment; value withheld'];
  const withScans = (scans, lines = [], verdict = 'VERDICT: RETURN') => ['Done.', ...lines, scans, verdict, handbackLine('security', 'build_executed', { v: 4 }), ''].join('\n');

  it('P1 parseSecurityReport returns the findings and the scans', () => {
    const got = orchestrateModule.parseSecurityReport(withScans(SCANS_RAN, findings), SEC);
    expect(got.scans).toEqual({ dependency: 'ran', secrets: 'ran', scripts: 'ran' });
    expect(got.verdict).toBe('RETURN');
    expect(got.findings).toEqual([
      { part: 'public', n: 2, line: findings[0], severity: 'blocker', location: 'package-lock.json:1', level: 'high', source: 'dependency' },
      { part: 'public', n: 3, line: findings[1], severity: 'minor', location: 'a.js:3', level: 'low', source: 'secret' },
    ]);
  });

  const NOT_COVERED = 'SCANS: dependency=not-covered secrets=ran scripts=ran';
  it.each([
    ['with no SCANS line', 'ORCH_SECURITY_REPORT_MISSING', ['Done.', 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with two SCANS lines', 'ORCH_SECURITY_REPORT_INVALID', ['Done.', SCANS_RAN, SCANS_RAN, 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with a lowercase scans line', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN.replace('SCANS', 'scans'), [], 'VERDICT: APPROVE'), SEC],
    ['with prose between the SCANS and VERDICT lines', 'ORCH_SECURITY_REPORT_INVALID', ['Done.', SCANS_RAN, 'trailing text', 'VERDICT: APPROVE', handbackLine('security', 'build_executed', { v: 4 })].join('\n'), SEC],
    ['with an unknown severity', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, ['- [urgent] a.js:1 — low secret: x'], 'VERDICT: APPROVE'), SEC],
    ['with an unknown source', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, ['- [minor] a:1 — low license: x'], 'VERDICT: APPROVE'), SEC],
    ['when the run is audit and the report says not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [], 'VERDICT: APPROVE'), SEC],
    ['when the run is not-covered and the report says ran', 'ORCH_SECURITY_REPORT_INVALID', withScans(SCANS_RAN, [], 'VERDICT: APPROVE'), { ...SEC, dependency: 'not-covered', audit_command: null }],
    ['when the run is disabled and the report says not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [], 'VERDICT: APPROVE'), { ...SEC, dependency: 'disabled', audit_command: null }],
    ['with a dependency finding under dependency=not-covered', 'ORCH_SECURITY_REPORT_INVALID', withScans(NOT_COVERED, [DEP_HIGH]), { ...SEC, dependency: 'not-covered', audit_command: null }],
  ])('P2 parseSecurityReport halts %s: %s', (_, code, text, security) => {
    expect(() => orchestrateModule.parseSecurityReport(text, security)).toThrow(new RegExp(`^${code}: `));
  });

  it('E2a [E2] a finding at the threshold halts ORCH_SECURITY_BLOCKED quoting it; the entry records blocked and nothing routes to qa', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport([DEP_HIGH], SCANS_RAN, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_SECURITY_BLOCKED: security found 1 finding(s) at or above high; first: ${DEP_HIGH}`);
    expect(lastEntry().security).toEqual({ scans: { dependency: 'ran', secrets: 'ran', scripts: 'ran' }, counts: { critical: 0, high: 1, moderate: 0, low: 0 }, threshold: 'high', verdict: 'RETURN', blocked: true });
    expect(nextStep(runFile())).toEqual({ end: true });
    expect(orch(['install', 'qa', '--check']).status).toBe(2);
    expect(() => recordHandback(runFile(), 'qa', 'verify_pass')).toThrow('ORCH_GATE_WITHHELD');
  });

  it('E2b [E2] findings below the threshold are counted, blocked is false, qa forwards verify_pass, and end prints the entry', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport(['- [minor] package-lock.json:1 — moderate dependency: a@<2; x', '- [minor] package-lock.json:1 — low dependency: b@<3; y'], SCANS_RAN));
    expect(r.status).toBe(0);
    expect(r.out).toBe('security handed back build_executed; VERDICT: APPROVE; 2 finding(s) below high recorded; dependency=ran; pre-existing findings, if any, are in .conductor/security-pre-existing.txt (owner only)');
    expect(Object.keys(lastEntry())).toEqual(['role', 'gate', 'at', 'security']);
    expect(lastEntry().security).toMatchObject({ counts: { critical: 0, high: 0, moderate: 1, low: 1 }, verdict: 'APPROVE', blocked: false });
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
    expect(JSON.parse(orch(['end']).out).handbacks.find((h) => h.role === 'security').security.blocked).toBe(false);
  });

  it.each([
    ['unchanged run file', false, /^ORCH_SECURITY_BLOCKED: /],
    ['run file edited to critical', true, /^ORCH_SECURITY_REPORT_INVALID: "- \[blocker\] package-lock\.json:1 — high dependency: left-pad@<1\.3\.0; prototype pollution" must carry \[minor\]: high against the run's threshold critical$/],
  ])('E2c [E2] the severity is checked against the run file\'s threshold, not the report: %s', (_, edit, pattern) => {
    lockfile();
    driveTo('security');
    if (edit) {
      const security = { ...runFile().security, threshold: 'critical' };
      runFileText(JSON.stringify({ ...runFile(), security: { ...security, scan_command: security.scan_command.replace(/ high$/, ' critical') } }));
    }
    const r = securityPass(securityReport(['Threshold: critical, as the owner asked.', DEP_HIGH], SCANS_RAN, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(pattern);
  });

  it('L1 [D2] a local secret finding copied into the report blocks at critical, and the key is in no file the run wrote', () => {
    driveTo('security');
    writeSecret();
    const r = securityPass(securityReport([aws()], SCANS_NONE, 'VERDICT: RETURN'));
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_SECURITY_BLOCKED: /);
    expect(r.err).not.toContain(AWS);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).not.toContain(AWS);
  });

  it('L2 [D4] a report that omits a local finding halts ORCH_SECURITY_REPORT_INCOMPLETE naming it, recording no security entry', () => {
    driveTo('security');
    writeSecret();
    const r = securityPass(securityReport());
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_REPORT_INCOMPLETE: the report does not match the base scanner's local findings");
    expect(runFile().handbacks.some((h) => h.role === 'security')).toBe(false);
  });

  it('L3 [D4] the re-run uses the base scanner: a work-tree scanner edited to report nothing still halts INCOMPLETE', () => {
    driveTo('security');
    writeSecret();
    writeFileSync(join(root, '.claude/scripts/security-scan.mjs'), "export function scanChanges() { return { secrets: 'ran', scripts: 'ran', findings: [] }; }\n");
    const r = securityPass(securityReport());
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_REPORT_INCOMPLETE: the report does not match the base scanner's local findings");
  });

  it('L4 [D4] a base that does not track the scanner halts ORCH_SECURITY_SCAN_FAILED', () => {
    driveTo('security', { prep: () => { fixtureGit('rm', '-q', '--cached', '.claude/scripts/security-scan.mjs'); fixtureGit('commit', '-qm', 'untrack'); } });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: .claude/scripts/security-scan.mjs is not committed at the base');
  });

  it('L4b [FEAT-088] a base that tracks the scanner but not child-process.mjs halts ORCH_SECURITY_SCAN_FAILED naming it', () => {
    driveTo('security', { prep: () => { fixtureGit('rm', '-q', '--cached', '.claude/scripts/child-process.mjs'); fixtureGit('commit', '-qm', 'untrack'); } });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: the base commit's .claude/scripts/security-scan.mjs imports a file that is not committed beside it; end this run, commit the updated .claude/scripts/child-process.mjs, then start again");
  });

  it('L4c [FEAT-088] the re-run takes child-process.mjs from the base too: an edited work-tree copy changes nothing', () => {
    driveTo('security');
    const helper = join(root, '.claude/scripts/child-process.mjs');
    const before = readFileSync(helper, 'utf8');
    writeSecret();
    const head = 'export function runChild(file, args = [], options = {}) {';
    writeFileSync(helper, before.replace(head, `${head}\n  if (args.includes('diff')) return { status: 0, signal: null, stdout: '', stderr: '' };`));
    expect(readFileSync(helper, 'utf8')).not.toBe(before);
    const r = securityPass(securityReport());
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_SECURITY_REPORT_INCOMPLETE: /);
  });

  it('L5 [D4] a status that disagrees with the re-run halts INCOMPLETE', () => {
    driveTo('security');
    const r = securityPass(securityReport([], 'SCANS: dependency=not-covered secrets=failed scripts=ran', 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_REPORT_INCOMPLETE: the report says secrets=failed; the local re-run says ran');
  });

  it('F1 [C12] a failed dependency scan halts ORCH_SECURITY_SCAN_FAILED after recording a blocked entry', () => {
    lockfile();
    driveTo('security');
    const r = securityPass(securityReport([], 'SCANS: dependency=failed secrets=ran scripts=ran', 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the dependency scan did not complete; scans clean is the Verify exit, see .conductor/handback/security.txt');
    expect(lastEntry().security.blocked).toBe(true);
    expect(lastEntry().security.verdict).toBe('ESCALATE');
  });

  it('F2 [C12] a run with no base commit halts ORCH_SECURITY_SCAN_FAILED at the re-run', () => {
    driveTo('security', { seat: false });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: the run recorded no base commit');
  });

  it.each([['not-covered', false], ['disabled', true]])('Q1 [Q2] a %s run prints dependency=%s on the handback line and records it', (state, disabled) => {
    if (disabled) lockfile();
    driveTo('security', { start: disabled ? ['--no-dependency-audit'] : [] });
    const r = securityPass(securityReport([], `SCANS: dependency=${state} secrets=ran scripts=ran`));
    expect(r.status).toBe(0);
    expect(r.out).toBe(`security handed back build_executed; VERDICT: APPROVE; 0 finding(s) below high recorded; dependency=${state}; pre-existing findings, if any, are in .conductor/security-pre-existing.txt (owner only)`);
    expect(lastEntry().security.scans.dependency).toBe(state);
  });

  it('C1 [C13] a run file without security skips the seat: qa forwards verify_pass, records not-configured and prints it', () => {
    driveTo('audit');
    const { security: _, ...without } = runFile();
    runFileText(JSON.stringify(without));
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: say('audit', 'build_executed') }).status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    const r = orch(['handback', 'qa'], { input: say('qa', 'verify_pass') });
    expect(r.out).toBe('qa handed back verify_pass; security=not-configured (run predates FEAT-034)');
    expect(lastEntry().security).toBe('not-configured (run predates FEAT-034)');
  });

  it('V1 [C14] install security installs a v4 envelope: ph rev, tk X, gate build_executed, no scope', () => {
    driveTo('security');
    expect(orch(['install', 'security']).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 4, sys: { ph: 'rev', role: 'security', tk: 'X' }, ops: { gate: 'build_executed' } });
    expect(envelope().ops.scope).toBeUndefined();
  });

  it('V2 a v3 hand-back naming security halts ORCH_HANDBACK_INVALID', () => {
    driveTo('security');
    orch(['install', 'security']);
    const text = ['Done.', SCANS_NONE, handbackLine('security', 'build_executed'), ''].join('\n');
    const r = orch(['handback', 'security'], { input: text });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_HANDBACK_INVALID: /);
  });

  it('V3 install security halts ORCH_AGENT_MISSING without a security agent definition', () => {
    driveTo('security');
    rmSync(join(root, '.claude/agents/security.md'));
    const r = orch(['install', 'security']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_AGENT_MISSING: /);
  });
});

describe('role models at dispatch [FEAT-053]', () => {
  it('D1 install --check prints model: last and writes nothing; install records dispatch_model; handback copies it into the entry', () => {
    driveTo('spec', { prep: configured() });
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const check = orch(['install', 'spec', '--check']);
    expect(check.status).toBe(0);
    expect(lastLine(check.out)).toBe('model: opus');
    expect(JSON.parse(check.out.split('\n')[0]).sys.role).toBe('spec');
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
    const installed = orch(['install', 'spec']);
    expect(installed.out).toBe(check.out);
    expect(runFile().dispatch_model).toBe('opus');
    const back = orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expect(back.status).toBe(0);
    expect(back.out).toBe('spec handed back boundary_routed');
    expect(runFile().handbacks[0].model).toBe('opus');
  });

  it('D2 every role dispatches on its configured model and each entry records it', () => {
    driveTo('security', { prep: configured() });
    expect(runFile().handbacks.map((h) => h.model)).toEqual(['opus', 'opus', 'sonnet', 'sonnet', 'opus']);
    expect(lastLine(orch(['install', 'security', '--check']).out)).toBe('model: opus');
    expect(securityPass().status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe('opus');
    expect(lastLine(orch(['install', 'qa', '--check']).out)).toBe('model: haiku');
    orch(['install', 'qa']);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().handbacks.at(-1).model).toBe('haiku');
  });

  it('D3 a role=model token overrides default at dispatch', () => {
    driveTo('code', { prep: configured('default, code=haiku') });
    expect(lastLine(orch(['install', 'code', '--check']).out)).toBe('model: haiku');
  });

  it('D4 an uncovered role prints model: inherit, and the run records inherit', () => {
    driveTo('spec', { prep: configured('code=sonnet') });
    expect(lastLine(orch(['install', 'spec', '--check']).out)).toBe('model: inherit');
    orch(['install', 'spec']);
    expect(runFile().dispatch_model).toBe('inherit');
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    expect(runFile().handbacks[0].model).toBe('inherit');
  });

  it('D5 review --round names the define-review model and the OPEN line the author\'s model', () => {
    driveTo('spec', { prep: configured('default, spec=sonnet') });
    orch(['install', 'spec']);
    orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') });
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(`review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}; model opus`);
    const r1 = writeReview('spec', 1, 'OPEN 1', [ROW]);
    expect(orch(['review', 'spec', '--record']).out).toBe(`review spec round 1: OPEN 1; revise ${SPEC} sha256 ${sha(SPEC)} from ${reviewPath('spec', 1)} sha256 ${r1}; model sonnet`);
  });

  it('D6 without the line no install, handback or review output carries model text and no record holds a model', () => {
    driveTo('spec');
    expect(orch(['install', 'spec', '--check']).out).not.toContain('model');
    orch(['install', 'spec']);
    expect(orch(['handback', 'spec'], { input: say('spec', 'boundary_routed') }).out).toBe('spec handed back boundary_routed');
    putDoc('spec', '# Demo spec\n');
    expect(orch(['review', 'spec', '--round', SPEC]).out).toBe(`review spec round 1 of 3: ${SPEC} sha256 ${sha(SPEC)}`);
    expect(runFile()).not.toHaveProperty('models');
    expect(runFile()).not.toHaveProperty('dispatch_model');
    expect(runFile().handbacks[0]).not.toHaveProperty('model');
  });
});

describe('docs envelope [FEAT-036]', () => {
  // A repository whose HEAD tracks the given files plus a README and one top-level doc.
  function docsRepo(files = {}) {
    fixtureGit('init', '-q');
    writeFileSync(join(root, 'README.md'), '# Demo\n');
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(join(root, 'docs', 'a.md'), '# A\n');
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    fixtureCommit();
  }
  // An in-process docSurface call must not reach a GIT_DIR a hook exported (BUG-053).
  function scrubbed(fn) {
    const saved = { ...process.env };
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, cleanGitEnv(saved));
    try { return fn(); } finally {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  }

  it('[O1] installs a v5 docs envelope whose scope is the documentation surface', () => {
    agents(['docs']);
    docsRepo();
    const r = orch(['envelope', 'docs', '--item', 'v1.54.0']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: docs envelope at ${ENVELOPE_FILE}`);
    expect(spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', 'docs'], { encoding: 'utf8' }).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 5, sys: { ph: 'rev', s: 'v1.54.0', role: 'docs', tk: 'RW' }, ops: { gate: 'verify_pass' } });
    expect(envelope().ops.scope).toEqual(scrubbed(() => docSurface(root)));
    expect(envelope().ops.scope).toEqual(['README.md', 'docs/*.md']);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[O2] refuses a directory that is not a repository', () => {
    agents(['docs']);
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: DOCS_NOT_A_REPO: /);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[O3] refuses a repository that tracks no documentation', () => {
    agents(['docs']);
    fixtureGit('init', '-q');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.js'), 'a\n');
    fixtureCommit();
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: DOCS_NO_SURFACE: /);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[O4] forwards a malformed recorded spec or plan folder', () => {
    agents(['docs']);
    docsRepo({ 'CLAUDE.md': '- Specs: docs/specs\n' });
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: ORCH_DOC_LOCATION_INVALID: /);
  });

  it('[O5] refuses without a docs agent definition', () => {
    docsRepo();
    const r = orch(['envelope', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: ORCH_AGENT_MISSING: no agent definition named docs in .claude/agents/ or ~/.claude/agents/');
  });

  it('[O6] install docs inside a run is refused: no run routes to docs', () => {
    agents([...ROLES, 'docs']);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const r = orch(['install', 'docs']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: install docs: the next step is /);
  });
});
