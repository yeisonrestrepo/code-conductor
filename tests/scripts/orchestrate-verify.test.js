// orchestrate.mjs: the security verdict, the Build and Verify review loop, document hash, envelopes and doc locations. The shared fixture is tests/helpers/orchestrate-fixture.js (FEAT-076).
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

describe('doc locations [FEAT-047]', () => {
  const put = (rel, text = '# x\n') => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  const scopeOf = (role) => {
    const r = orch(['install', role, '--check']);
    expect(r.status).toBe(0);
    return JSON.parse(r.out).ops.scope;
  };
  // Spec through approval without plan(), so no other candidate pair exists at start.
  const approveSpec = (rel) => {
    put(rel, '# Demo spec\n');
    expect(orch(['install', 'spec']).status).toBe(0);
    expect(orch(['handback', 'spec'], { input: `Done.\n${handbackLine('spec', 'boundary_routed', { f: [`${rel}:C`] })}\n` }).status).toBe(0);
    expect(skipLoop('spec').status).toBe(0);
    expect(orch(['approve', 'spec', rel, sha(rel)]).status).toBe(0);
  };
  const recorded = (specs, plans) => put('CLAUDE.md', `# P\n\n${specs ? `- Specs: ${specs}\n` : ''}${plans ? `- Plans: ${plans}\n` : ''}`);
  const halts = (code) => {
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith(`${code}: `)).toBe(true);
    return r;
  };

  it('[AC4] names no literal spec or plan folder', () => {
    expect(ROLE_ARTIFACTS.spec.scope).toBeNull();
    expect(ROLE_ARTIFACTS.plan.scope).toBeNull();
    expect(readFileSync(SCRIPT, 'utf8')).not.toContain('docs/superpowers');
  });

  it('pins the discovered pair at start and derives both envelope scopes from it', () => {
    agents();
    put('.claude/specs/a.md');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs).toEqual({
      specs: '.claude/specs', plans: '.claude/plans', group: null, source: 'discovered',
      scopes: { spec: ['.claude/specs/**'], plan: ['.claude/plans/**'] },
    });
    expect(scopeOf('spec')).toEqual(['.claude/specs/**']);
    approveSpec('.claude/specs/demo-design.md');
    expect(scopeOf('plan')).toEqual(['.claude/plans/**']);
  });

  it('[AC7] groups both scopes under the backlog group', () => {
    agents();
    put('.claude/specs/a.md');
    put('.claude/plans/b.md');
    put('BACKLOG.md', '# Backlog\n\n## Pillar 3: X\n\n### [ ] `[FEAT-011]` y\n');
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().docs).toEqual({
      specs: '.claude/specs', plans: '.claude/plans', group: 'pillar-3', source: 'discovered',
      scopes: { spec: ['.claude/specs/pillar-3/**'], plan: ['.claude/plans/pillar-3/**'] },
    });
    expect(r.out.endsWith('docs: specs .claude/specs, plans .claude/plans (discovered); group pillar-3; test command: npm test; test surface tests/** (default); audit rounds: 2' + SEC_NONE)).toBe(true);
    expect(scopeOf('spec')).toEqual(['.claude/specs/pillar-3/**']);
    approveSpec('.claude/specs/pillar-3/demo-design.md');
    expect(scopeOf('plan')).toEqual(['.claude/plans/pillar-3/**']);
  });

  it('[AC10] never writes CLAUDE.md and keeps the write surface', () => {
    const calls = /(writeFileSync|writeAtomic|appendFileSync|renameSync|rmSync)\(/;
    for (const line of readFileSync(SCRIPT, 'utf8').split(/\r?\n/)) {
      expect(line).not.toMatch(/(writeFileSync|writeAtomic|appendFileSync|renameSync|rmSync)\([^)]*CLAUDE\.md/);
      if (line.includes('CLAUDE.md')) expect(line).not.toMatch(calls);
    }
    expect(WRITE_SURFACE).toEqual(['.claude/memory/orchestrator-run.json', '.claude/memory/band-envelope.json', '.claude/memory/session-snapshot.json', '.conductor/**']);
  });

  it('[AC6] keeps the pair pinned at start when CLAUDE.md changes mid-run', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const before = runFile().docs;
    recorded('other/specs', 'other/plans');
    expect(scopeOf('spec')).toEqual(['docs/specs/**']);
    expect(runFile().docs).toEqual(before);
  });

  it('[AC6] a recorded pair wins over a busier discovered one at start', () => {
    recorded('rec/specs', 'rec/plans');
    put('docs/superpowers/specs/a.md');
    put('docs/superpowers/specs/b.md');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs).toMatchObject({ specs: 'rec/specs', plans: 'rec/plans', source: 'claude-md' });
  });

  it.each([
    ['half-recorded', ['rec/specs', null]],
    ['an invalid value', ['../x', 'rec/plans']],
    ['an overlapping pair', ['docs/a', 'docs/a/b']],
  ])('[AC9] halts start on %s and records no run', (_, [specs, plans]) => {
    recorded(specs, plans);
    halts('ORCH_DOC_LOCATION_INVALID');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC9] halts start on a recorded enforcement folder and records no run (review #120)', () => {
    recorded('.claude/hooks', 'rec/plans');
    const r = halts('ORCH_DOC_LOCATION_INVALID');
    expect(r.err).toContain('`- Specs: .claude/hooks`');
    expect(r.err).toContain('reserved `.claude/hooks`');
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it.each([
    ['root dot-directory', '.husky', 'rec/plans', '`- Specs: .husky`', '`.husky`'],
    ['tools folder', 'rec/specs', 'tools', '`- Plans: tools`', 'reserved `tools`'],
  ])('[BUG-072] halts start on a recorded %s and records no run', (_, specs, plans, line, folder) => {
    recorded(specs, plans);
    const r = halts('ORCH_DOC_LOCATION_INVALID');
    expect(r.err).toContain(line);
    expect(r.err).toContain(folder);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC9] leaves a stale run in place when start halts on the doc location', () => {
    expect(orch(['start', 'FEAT-011'], { sid: 'old-session' }).status).toBe(0);
    recorded('rec/specs', null);
    halts('ORCH_DOC_LOCATION_INVALID');
    expect(runFile().item).toBe('FEAT-011');
  });

  it('[AC9] docScopes halts over the element cap, and every known pair fits the longest group', () => {
    let thrown;
    try { docScopes({ specs: 'a'.repeat(300), plans: 'p', group: null }); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(Halt);
    expect(thrown.code).toBe('ORCH_SCOPE_OVER_CAP');
    for (const pair of [...CANDIDATE_PAIRS, DEFAULT_PAIR]) {
      expect(() => docScopes({ ...pair, group: 'x'.repeat(47) })).not.toThrow();
    }
  });

  // snap-build truncates an over-long element to the cap (snap-build.mjs normArray), so the
  // validator never sees it; this pins only that the router itself does not re-check.
  it('[AC9] install does not re-check the cap', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const run = runFile();
    runFileText(JSON.stringify({ ...run, docs: { ...run.docs, scopes: { ...run.docs.scopes, spec: ['x'.repeat(301)] } } }));
    const r = orch(['install', 'spec', '--check']);
    expect(r.err).not.toContain('ORCH_SCOPE_OVER_CAP');
  });

  it('halts install on a run started before FEAT-047, and end still clears it', () => {
    agents();
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const { docs, ...old } = runFile();
    expect(docs).toBeDefined();
    runFileText(JSON.stringify(old));
    expect(isValidRun(old)).toBe(true);
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_DOC_LOCATION_UNRESOLVED: .*\bend\b.*\bstart\b/);
    expect(orch(['end']).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });
});

describe('document hash [FEAT-056]', () => {
  const UNTICKED = '# P\n\n### Task 1: a\n\n**Files:**\n- Modify: `src/a.js`\n\n- [ ] [S-1] step one\n  - [ ] [S-1-A] nested\n1. [ ] ordered\n* [ ] star\n+ [ ] plus\n';
  const tick = (text, box) => text.replaceAll('[ ]', box);
  const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const edited = () => TWO_TASKS.replace('thing 1', 'thing one');
  const tickPlan = (box) => plan(TWO_TASKS.replaceAll('- [ ] **Step 1', `- ${box} **Step 1`));
  const runText = () => readFileSync(join(root, RUN_FILE), 'utf8');
  const raw = (text) => createHash('sha256').update(text).digest('hex');
  const HASH_USAGE = 'orchestrate: usage: orchestrate.mjs hash <spec|plan> <path relative to the run root>';
  const APPROVE_USAGE = 'orchestrate: usage: orchestrate.mjs approve <spec|plan> <path relative to the run root> <sha256>';

  it('D1 hashes a spec over its raw bytes', () => {
    const bytes = Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]);
    expect(documentHash('spec', bytes)).toBe(raw(bytes));
  });

  it.each(['[>]', '[X]', '[x]', '[!]'])('D2 a plan box ticked to %s keeps the plan hash', (box) => {
    expect(documentHash('plan', tick(UNTICKED, box))).toBe(documentHash('plan', UNTICKED));
  });

  it('D3 an unticked plan hashes to its raw sha256, and ticks on CRLF lines are normalized', () => {
    expect(documentHash('plan', UNTICKED)).toBe(raw(UNTICKED));
    const crlf = UNTICKED.replaceAll('\n', '\r\n');
    expect(documentHash('plan', tick(UNTICKED, '[X]').replaceAll('\n', '\r\n'))).toBe(documentHash('plan', crlf));
    expect(documentHash('plan', crlf)).not.toBe(documentHash('plan', UNTICKED));
  });

  it.each([
    ['one character of a task line changes', UNTICKED, UNTICKED.replace('step one', 'step One')],
    ['a box in prose is ticked', 'See [ ] here.\n', 'See [x] here.\n'],
    ['a box in a table cell is ticked', '| a | [ ] |\n', '| a | [x] |\n'],
    ['a box after list-item text is ticked', '- item [ ] done\n', '- item [x] done\n'],
  ])('D4 the plan hash changes when %s', (_name, before, after) => {
    expect(documentHash('plan', after)).not.toBe(documentHash('plan', before));
  });

  it('H1 hash spec prints the sha256sum of the raw bytes with no run file, and writes nothing', () => {
    put(SPEC, '# Spec\r\né\n');
    expect(orch(['hash', 'spec', SPEC])).toEqual({ status: 0, out: `${sha(SPEC)}  ${SPEC}`, err: '' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('H2 hash plan prints the normalized hash in a live run and leaves the run file byte-identical', () => {
    awaiting('plan');
    tickPlan('[X]');
    const before = runText();
    const r = orch(['hash', 'plan', PLAN]);
    expect(r.status).toBe(0);
    expect(r.out).toBe(`${documentHash('plan', TWO_TASKS)}  ${PLAN}`);
    expect(runText()).toBe(before);
  });

  it.each([
    ['no path', () => ['hash', 'spec'], HASH_USAGE],
    ['an absolute path', () => ['hash', 'spec', join(root, SPEC)], HASH_USAGE],
    ['a path with ..', () => ['hash', 'spec', '../x.md'], HASH_USAGE],
    ['an unknown kind', () => ['hash', 'ticket', SPEC], HASH_USAGE],
    ['a missing file', () => ['hash', 'spec', 'docs/none.md'], 'orchestrate: cannot read docs/none.md'],
  ])('H3 hash refuses %s with exit 2', (_name, args, err) => {
    put(SPEC, '# Spec\n');
    expect(orch(args())).toMatchObject({ status: 2, err });
  });

  it.each(['spec', 'plan'])('A1 approve %s against a stale hash refuses ORCH_DOC_HASH_STALE and writes nothing', (kind) => {
    awaiting(kind);
    skipLoop(kind);
    const [, , rel, shown] = approveArgs(kind);
    if (kind === 'spec') put(SPEC, '# Demo spec, revised\n'); else plan(edited());
    const before = runText();
    const r = orch(['approve', kind, rel, shown]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(`orchestrate: ORCH_DOC_HASH_STALE: ${kind} ${rel} hashes ${sha(rel)}, not the ${shown} that was shown; show the document again`);
    expect(runText()).toBe(before);
  });

  it.each([
    ['no path and no hash', () => ['approve', 'spec']],
    ['no hash', () => ['approve', 'spec', SPEC]],
    ['a hash that is not 64 hex characters', () => ['approve', 'spec', SPEC, 'abc123']],
    ['an absolute path', () => ['approve', 'spec', join(root, SPEC), sha(SPEC)]],
    ['a path with ..', () => ['approve', 'spec', '../demo-design.md', sha(SPEC)]],
  ])('A2 approve refuses %s with the usage line and writes nothing', (_name, args) => {
    awaiting('spec');
    put(SPEC, '# Demo spec\n');
    const before = runText();
    expect(orch(args())).toMatchObject({ status: 2, err: APPROVE_USAGE });
    expect(runText()).toBe(before);
  });

  it('A3 both approvals record exactly at, by, path, commit and a lower-case sha256, from an upper-case argument [FEAT-055]', () => {
    awaiting('spec');
    skipLoop('spec');
    const specSha = approveArgs('spec')[3];
    expect(orch(['approve', 'spec', SPEC, specSha.toUpperCase()])).toMatchObject({ status: 0, out: `spec approved: sha256 ${specSha}` });
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).out).toBe(`plan approved: define_approved, 2 task(s); sha256 ${sha(PLAN)}`);
    for (const [a, rel] of [[runFile().approvals.spec, SPEC], [runFile().approvals.plan, PLAN]]) {
      expect(Object.keys(a).sort()).toEqual(['at', 'by', 'commit', 'path', 'sha256']);
      expect(a).toMatchObject({ path: rel, sha256: sha(rel), by: expect.any(String) });
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('A4 a plan whose boxes were ticked between hash and approve still approves', () => {
    awaiting('plan');
    skipLoop('plan');
    const shown = sha(PLAN);
    tickPlan('[X]');
    expect(orch(['approve', 'plan', PLAN, shown]).status).toBe(0);
    expect(runFile().approvals.plan.sha256).toBe(shown);
  });

  it('B1 ticking boxes after approval keeps every later install passing', () => {
    driveTo('code', { seat: true });
    for (const box of ['[>]', '[X]']) {
      expect(orch(['install', 'code']).status).toBe(0);
      tickPlan(box);
      expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    }
    tickPlan('[x]');
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: say('audit', 'build_executed') }).status).toBe(0);
    expect(securityPass().status).toBe(0);
    tickPlan('[!]');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(runFile().halt).toBeNull();
  });

  it.each(['code', 'audit', 'security', 'qa'])('B2 a plan line edited after approval halts install %s with ORCH_APPROVED_DOC_CHANGED', (role) => {
    driveTo(role);
    const recorded = runFile().approvals.plan.sha256;
    plan(edited());
    const r = orch(['install', role]);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: plan ${PLAN} was approved at sha256 ${recorded} and now hashes ${sha(PLAN)}`);
    expect(runFile().halt.code).toBe('ORCH_APPROVED_DOC_CHANGED');
  });

  it('B3 a spec edited after approval halts the next install after define_approved', () => {
    driveTo('code');
    const recorded = runFile().approvals.spec.sha256;
    put(SPEC, '# Demo spec, edited after approval\n');
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: spec ${SPEC} was approved at sha256 ${recorded} and now hashes ${sha(SPEC)}`);
    expect(runFile().halt.code).toBe('ORCH_APPROVED_DOC_CHANGED');
  });

  it('B4 install --check halts the same way and leaves the envelope as it was', () => {
    driveTo('code');
    const before = envelopeText();
    plan(edited());
    const r = orch(['install', 'code', '--check']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_APPROVED_DOC_CHANGED: plan /);
    expect(envelopeText()).toBe(before);
  });

  it('B5 an approved plan that can no longer be read halts with ORCH_APPROVED_DOC_CHANGED', () => {
    driveTo('code');
    const recorded = runFile().approvals.plan.sha256;
    rmSync(join(root, PLAN));
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_APPROVED_DOC_CHANGED: plan ${PLAN} was approved at sha256 ${recorded} and can no longer be read`);
  });

  it('B6 approvals without a hash halt the first install after define_approved with ORCH_APPROVAL_UNHASHED', () => {
    driveTo('code');
    const run = runFile();
    const old = { at: run.approvals.spec.at, by: run.approvals.spec.by };
    runFileText(JSON.stringify({ ...run, approvals: { spec: old, plan: old } }));
    const r = orch(['install', 'code']);
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_APPROVAL_UNHASHED: run FEAT-011 records an approval without a document hash (started before FEAT-056); run end, then start');
    expect(runFile().halt.code).toBe('ORCH_APPROVAL_UNHASHED');
  });
});

describe('Build and Verify review loop [FEAT-057]', () => {
  const returned = (...findings) => auditReport('VERDICT: RETURN', findings);
  const VALID_RUN = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };

  it('start records audit_rounds 2 by default and prints it', () => {
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('; audit rounds: 2; security: ');
    expect(runFile().audit_rounds).toBe(2);
  });

  it.each([
    [['--audit-rounds', '0'], 0],
    [['--auto', '--audit-rounds', '5'], 5],
    [['--audit-rounds', '3', '--auto'], 3],
  ])('start %j records audit_rounds %i', (flags, n) => {
    const r = orch(['start', 'FEAT-011', ...flags]);
    expect(r.status).toBe(0);
    expect(runFile().audit_rounds).toBe(n);
    expect(r.out).toContain(`; audit rounds: ${n}; security: `);
  });

  it.each([
    [['--audit-rounds']],
    [['--audit-rounds', '6']],
    [['--audit-rounds', '-1']],
    [['--audit-rounds', '02']],
    [['--audit-rounds', 'x']],
    [['--audit-rounds', '1', '--audit-rounds', '1']],
  ])('start FEAT-011 %j refuses with the usage line and writes nothing', (flags) => {
    const r = orch(['start', 'FEAT-011', ...flags]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(START_USAGE);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('isValidRun accepts a run without audit_rounds and with each value from 0 to 5', () => {
    expect(isValidRun(VALID_RUN)).toBe(true);
    for (let n = 0; n <= 5; n++) expect(isValidRun({ ...VALID_RUN, audit_rounds: n })).toBe(true);
  });

  it.each(['2', 'abc', 6, -1, 1.5, null])('isValidRun rejects audit_rounds %j', (v) => {
    expect(isValidRun({ ...VALID_RUN, audit_rounds: v })).toBe(false);
  });

  it('handback audit on a run file edited to audit_rounds "abc" halts ORCH_RUN_INVALID and grants no fix, and end still clears it', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    runFileText(JSON.stringify({ ...runFile(), audit_rounds: 'abc' }));
    const r = orch(['handback', 'audit'], { input: returned('- [blocker] src/a.js:10 — breaks AC1') });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
    const run = runFile();
    expect(run.handbacks.some((h) => h.role === 'audit')).toBe(false);
    expect(JSON.stringify(run)).not.toContain('"fix"');
    expect(orch(['end']).status).toBe(0);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  const shaOf = (text) => createHash('sha256').update(text).digest('hex');
  const done1 = { ...blank, gate: 'build_executed', approvals: { spec: {}, plan: {} }, tasks: { ids: ['Task 1'], done: 1 } };
  const granted = { role: 'audit', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js'], review: '.conductor/handback/audit-1.txt', sha256: 'a'.repeat(64) } };
  const pass = (input) => { orch(['install', 'audit']); return orch(['handback', 'audit'], { input }); };
  const fixPass = () => { orch(['install', 'code']); return orch(['handback', 'code'], { input: say('code', 'build_executed') }); };
  const BLOCKER_A = '- [blocker] src/a.js:10 — breaks AC1';

  it.each([
    ['a fix hand-back dispatches audit', [granted, { role: 'code', fix: 1 }], { role: 'audit' }],
    ['an audit carrying a fix dispatches code for that fix', [granted], { role: 'code', fix: 1 }],
    ['an APPROVE after a fix dispatches qa', [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }], { role: 'qa' }],
    ['an audit entry from before FEAT-060 dispatches qa', [{ role: 'audit' }], { role: 'qa' }],
    ['a qa hand-back after a fix round ends the run', [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }, { role: 'qa' }], { end: true }],
  ])('nextStep: %s', (_name, extra, expected) => {
    expect(nextStep({ ...done1, handbacks: [...hb('spec', 'plan', 'code'), ...extra] })).toEqual(expected);
  });

  it('recordHandback numbers each audit entry by its round', () => {
    const next = recordHandback({ ...done1, handbacks: [granted, { role: 'code', fix: 1 }] }, 'audit', 'build_executed', 'APPROVE');
    expect(next.handbacks.at(-1)).toMatchObject({ role: 'audit', round: 2, verdict: 'APPROVE' });
  });

  it('a fix hand-back records its fix round, no task, and leaves tasks.done', () => {
    const next = recordHandback({ ...done1, handbacks: [granted] }, 'code', 'build_executed');
    expect(next.handbacks.at(-1)).toMatchObject({ role: 'code', gate: 'build_executed', fix: 1 });
    expect(next.handbacks.at(-1)).not.toHaveProperty('task');
    expect(next.tasks.done).toBe(1);
    expect(next.gate).toBe('build_executed');
  });

  it('recordHandback forwards verify_pass after RETURN, a fix and APPROVE', () => {
    const handbacks = [granted, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'APPROVE', round: 2 }];
    expect(recordHandback({ ...done1, handbacks }, 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('recordHandback withholds verify_pass when the last audit entry is not APPROVE', () => {
    const handbacks = [{ role: 'audit', verdict: 'APPROVE', round: 1 }, { role: 'code', fix: 1 }, { role: 'audit', verdict: 'RETURN', round: 2 }];
    expect(() => recordHandback({ ...done1, handbacks }, 'qa', 'verify_pass')).toThrow(expect.objectContaining({ code: 'ORCH_GATE_WITHHELD' }));
  });

  const SELF_PLAN = `# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, ['src/b.js', PLAN, SPEC])}\n## Test List\n`;

  it('[E1] a returned audit dispatches a fix scoped to the blocker and major files, without the plan [BUG-078]', () => {
    driveTo('audit');
    const input = returned(BLOCKER_A, '- [major] src/b.js:2 — misses an edge', '- [major] src/a.js:30 — same file again', '- [minor] tests/a.test.js:1 — nit', '- [minor] src/outside.js:1 — nit outside the plan');
    const h = shaOf(input);
    const review = '.conductor/handback/audit-1.txt';
    const r = pass(input);
    expect(r.status).toBe(0);
    expect(r.out).toBe(`audit round 1: RETURN with 3 blocker/major finding(s); fix round 1 of 2: review ${review} sha256 ${h}; scope src/a.js, src/b.js`);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', gate: 'build_executed', verdict: 'RETURN', round: 1, fix: { round: 1, files: ['src/a.js', 'src/b.js'], review, sha256: h } });
    for (const role of ['audit', 'qa']) {
      const wrong = orch(['install', role, '--check']);
      expect(wrong.status).toBe(2);
      expect(wrong.err).toContain('the next step is install code');
    }
    const check = orch(['install', 'code', '--check']);
    expect(check.status).toBe(0);
    const [json, note] = check.out.split('\n');
    expect(JSON.parse(json).ops.scope).toEqual(['src/a.js', 'src/b.js']);
    expect(JSON.parse(json).ops.gate).toBe('define_approved');
    expect(note).toBe(`fix round 1 of 2: review ${review} sha256 ${h}`);
    const installed = orch(['install', 'code']);
    expect(installed.status).toBe(0);
    expect(installed.out.split('\n')).toEqual([json, note]);
    expect(envelope().ops.scope).toEqual(['src/a.js', 'src/b.js']);
    expect(envelope().ops.scope).not.toContain(PLAN);
    expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    expect(runFile().tasks.done).toBe(2);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'code', fix: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('task');
    expect(runFile().gate).toBe('build_executed');
    const after = orch(['install', 'code', '--check']);
    expect(after.status).toBe(2);
    expect(after.err).toContain('the next step is install audit');
  });

  it.each([
    ['a file outside the plan', TWO_TASKS, 'src/c.js'],
    ['a different spelling of a plan file', TWO_TASKS, 'src/../src/a.js'],
    ['the approved plan', SELF_PLAN, PLAN],
    ['the approved spec', SELF_PLAN, SPEC],
  ])('[E1] a RETURN naming %s halts ORCH_FIX_SCOPE_UNAPPROVED with the audit entry recorded', (_name, planText, path) => {
    driveTo('audit', { planText });
    const r = pass(returned(BLOCKER_A, `- [major] ${path}:4 — x`));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_FIX_SCOPE_UNAPPROVED: ${path} is not a file the approved plan declares; the fix scope stays inside the plan`);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
    expect(runFile().halt.code).toBe('ORCH_FIX_SCOPE_UNAPPROVED');
  });

  it.each(['./src/a.js:10', 'src/a.js:10:5'])('a blocker written as %s enters the fix scope as src/a.js', (ref) => {
    driveTo('audit');
    expect(pass(returned(`- [blocker] ${ref} — x`)).status).toBe(0);
    expect(runFile().handbacks.at(-1).fix.files).toEqual(['src/a.js']);
  });

  it.each([[20, 'passes'], [21, 'halts']])('[BUG-078] a fix round of %i plan files %s at the scope cap of 20', (n, outcome) => {
    const files = (p, k) => Array.from({ length: k }, (_, i) => `src/${p}${i}.js`);
    const all = [...files('f', 10), ...files('g', n - 10)];
    driveTo('audit', { planText: `# Demo Plan\n\n${task(1, files('f', 10))}\n${task(2, files('g', n - 10))}\n## Test List\n` });
    const r = pass(returned(...all.map((f) => `- [major] ${f}:1 — x`)));
    if (outcome === 'passes') {
      expect(r.status).toBe(0);
      expect(runFile().handbacks.at(-1).fix.files).toHaveLength(20);
      const scope = JSON.parse(orch(['install', 'code', '--check']).out.split('\n')[0]).ops.scope;
      expect(scope).toHaveLength(20);
      expect(scope).not.toContain(PLAN);
      return;
    }
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SCOPE_OVER_CAP: fix round 1 needs 21 scope entries; the cap is 20');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
  });

  it('an approved plan changed before the fix is derived halts ORCH_APPROVED_DOC_CHANGED with the audit entry recorded', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    plan(TWO_TASKS.replace('thing 1', 'thing one'));
    const r = orch(['handback', 'audit'], { input: returned(BLOCKER_A) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_APPROVED_DOC_CHANGED: plan /);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: 1 });
    expect(runFile().handbacks.at(-1)).not.toHaveProperty('fix');
  });

  it.each(['audit', 'code'])('a second report for the same %s position halts ORCH_HANDBACK_CONFLICT', (role) => {
    driveTo('audit');
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    if (role === 'code') expect(fixPass().status).toBe(0);
    const r = orch(['handback', role], { input: role === 'audit' ? returned(BLOCKER_A) : say('code', 'build_executed') });
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_HANDBACK_CONFLICT: ')).toBe(true);
  });

  it.each([
    [[], 3, 2],
    [['--audit-rounds', '0'], 1, 0],
    [['--audit-rounds', '1'], 2, 1],
  ])('[E2] with %j the RETURN at audit round %i halts ORCH_AUDIT_RETURN at the cap of %i', (start, n, cap) => {
    driveTo('audit', { start });
    for (let i = 1; i < n; i++) {
      expect(pass(returned(BLOCKER_A)).status).toBe(0);
      expect(fixPass().status).toBe(0);
    }
    const r = pass(returned(BLOCKER_A));
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_AUDIT_RETURN: audit returned the change with 1 blocker/major finding(s) at round ${n}; the cap of ${cap} fix round(s) is spent; see .conductor/handback/audit-${n}.txt`);
    const run = runFile();
    expect(run.handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'RETURN', round: n });
    expect(run.handbacks.at(-1)).not.toHaveProperty('fix');
    expect(run.handbacks.filter((h) => h.role === 'audit')).toHaveLength(n);
    expect(run.handbacks.filter((h) => h.role === 'code' && 'fix' in h)).toHaveLength(cap);
    expect(run.halt.code).toBe('ORCH_AUDIT_RETURN');
  });

  it('[E2] ESCALATE after a fix round halts ORCH_AUDIT_ESCALATE', () => {
    driveTo('audit');
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    expect(fixPass().status).toBe(0);
    const r = pass(auditReport('VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_AUDIT_ESCALATE: audit escalated a decision only the owner takes; see .conductor/handback/audit-2.txt');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'ESCALATE', round: 2 });
  });

  it('a run file without audit_rounds halts on its first RETURN, as before FEAT-057', () => {
    driveTo('audit');
    const old = runFile();
    delete old.audit_rounds;
    runFileText(JSON.stringify(old));
    const r = pass(returned(BLOCKER_A));
    expect(r.status).toBe(1);
    expect(r.err).toContain('at round 1; the cap of 0 fix round(s) is spent');
  });

  it('[E3] RETURN, a fix and APPROVE: the record lists each round\'s verdict, qa forwards verify_pass and end prints the rounds', () => {
    driveTo('audit', { seat: true });
    expect(pass(returned(BLOCKER_A)).status).toBe(0);
    expect(fixPass().status).toBe(0);
    const approved = pass(say('audit', 'build_executed'));
    expect(approved.status).toBe(0);
    expect(approved.out).toBe('audit handed back build_executed');
    const audits = (run) => run.handbacks.filter((h) => h.role === 'audit').map(({ round, verdict, fix }) => ({ round, verdict, fix: Boolean(fix) }));
    const expected = [{ round: 1, verdict: 'RETURN', fix: true }, { round: 2, verdict: 'APPROVE', fix: false }];
    expect(audits(runFile())).toEqual(expected);
    expect(securityPass().status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
    expect(audits(JSON.parse(orch(['end']).out))).toEqual(expected);
  });
});

describe('security verdict contract [FEAT-059]', () => {
  const SEC = { threshold: 'high', dependency: 'not-covered', base: null, audit_command: null, scan_command: 'node s.mjs none high' };
  const at = (n) => `.conductor/handback/security.txt:${n}`;
  const lastEntry = () => runFile().handbacks.at(-1);
  const AWS = 'AKIA' + 'Q'.repeat(16);
  const aws = (path = 'src/config.js') => `- [blocker] ${path}:1 — critical secret: AWS access key id; value withheld`;
  const oldKey = () => { mkdirSync(join(root, 'old'), { recursive: true }); writeFileSync(join(root, 'old/config.js'), `const k = '${AWS}';\n`); };
  const SEC_HB = handbackLine('security', 'build_executed', { v: 4, sys: { ph: 'rev' } });
  const OPEN = 'PRE-EXISTING (owner only):';
  const CLOSE = 'END PRE-EXISTING';
  const MOD = '- [blocker] a.js:1 — moderate secret: generic secret assignment; value withheld';
  const FORM = '- [<blocker|minor>] <path>:<line> — <critical|high|moderate|low> <dependency|secret|script>: <text>';
  const rawReport = (...lines) => ['Done.', ...lines, SEC_HB, ''].join('\n');
  const verdictCase = (role, verdictLines, findings, trailing) => ['Done.', ...findings, ...(role === 'security' ? [SCANS_NONE] : []), ...verdictLines,
    handbackLine(role, 'build_executed', role === 'security' ? { v: 4, sys: { ph: 'rev' } } : {}), ...trailing, ''].join('\n');

  it.each([
    ['with no verdict line', [], [], [], 'ORCH_VERDICT_MISSING'],
    ['with two verdict lines', ['VERDICT: APPROVE', 'VERDICT: APPROVE'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with a lowercase verdict', ['Verdict: approve'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with an unknown verdict word', ['VERDICT: APPROVED'], [], [], 'ORCH_VERDICT_INVALID'],
    ['with the verdict after the hand-back', [], [], ['VERDICT: APPROVE'], 'ORCH_VERDICT_INVALID'],
    ['with APPROVE over a blocker', ['VERDICT: APPROVE'], [aws('src/a.js')], [], 'ORCH_VERDICT_INCONSISTENT'],
    ['with RETURN and no blocker', ['VERDICT: RETURN'], [], [], 'ORCH_VERDICT_INCONSISTENT'],
  ])('V1 [V1] the shared parser halts %s with the same code for audit and security', (_, verdictLines, findings, trailing, code) => {
    driveTo('audit', { seat: true });
    expect(orch(['install', 'audit']).status).toBe(0);
    const audit = orch(['handback', 'audit'], { input: verdictCase('audit', verdictLines, findings, trailing) });
    resetRoot();
    driveTo('security');
    const security = securityPass(verdictCase('security', verdictLines, findings, trailing));
    expect(audit.status).toBe(1);
    expect(security.status).toBe(1);
    expect(audit.err.startsWith(code)).toBe(true);
    expect(security.err.startsWith(code)).toBe(true);
    expect(security.err).toBe(audit.err.replace('the audit report', 'the security report'));
  });

  it('V1 [V1] parseSecurityReport calls the exported parseVerdict and orchestrate.mjs holds one verdict regex', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    const from = src.indexOf('export function parseSecurityReport(');
    const body = src.slice(from, src.indexOf('\n}\n', from));
    expect(body).toContain('parseVerdict(');
    expect(body).not.toContain('VERDICT');
    expect(src.match(/\/\^VERDICT: /g)).toHaveLength(1);
  });

  it('parseSecurityReport returns the verdict, the scans and each finding with its part and its line number', () => {
    const got = orchestrateModule.parseSecurityReport(securityReport([aws('src/b.js')], SCANS_NONE, 'VERDICT: RETURN', [aws('src/a.js')]), SEC);
    expect(got.verdict).toBe('RETURN');
    expect(got.scans).toEqual({ dependency: 'not-covered', secrets: 'ran', scripts: 'ran' });
    expect(got.findings).toEqual([
      { part: 'public', n: 5, line: aws('src/b.js'), severity: 'blocker', location: 'src/b.js:1', level: 'critical', source: 'secret' },
      { part: 'owner', n: 3, line: aws('src/a.js'), severity: 'blocker', location: 'src/a.js:1', level: 'critical', source: 'secret' },
    ]);
  });

  it.each([
    ['a blocker for a below-threshold level', securityReport([MOD], SCANS_NONE, 'VERDICT: RETURN'), `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify(MOD)} must carry [minor]: moderate against the run's threshold high`],
    ['a minor for a critical level', securityReport(['- [minor] a.js:1 — critical secret: AWS access key id; value withheld']),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [minor] a.js:1 — critical secret: AWS access key id; value withheld')} must carry [blocker]: critical against the run's threshold high`],
    ['a major, which security never writes', securityReport(['- [major] a.js:1 — high secret: x'], SCANS_NONE, 'VERDICT: RETURN'),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [major] a.js:1 — high secret: x')} must carry [blocker]: high against the run's threshold high`],
    ['a finding without path:line', securityReport(['- [minor] the whole design — low secret: x']),
      `ORCH_SECURITY_REPORT_INVALID: ${JSON.stringify('- [minor] the whole design — low secret: x')} is not a security finding line: ${FORM}`],
    ['a failed scan with APPROVE', securityReport([], 'SCANS: dependency=not-covered secrets=failed scripts=ran'),
      'ORCH_VERDICT_INCONSISTENT: VERDICT: APPROVE with the secrets scan failed; a failed scan requires VERDICT: ESCALATE'],
    ['a blocker finding placed after SNAP_HANDBACK under APPROVE', ['Done.', SCANS_NONE, 'VERDICT: APPROVE', SEC_HB, aws(), ''].join('\n'),
      `ORCH_SECURITY_REPORT_INVALID: the finding line at ${at(5)} comes after SNAP_HANDBACK`],
    ['APPROVE with a public blocker finding', rawReport(aws(), SCANS_NONE, 'VERDICT: APPROVE'), 'ORCH_VERDICT_INCONSISTENT: VERDICT: APPROVE with 1 blocker/major finding(s)'],
    ['a near-miss owner marker', rawReport('Pre-existing:', aws(), CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only marker at ${at(2)} is malformed`],
    ['an unclosed block', rawReport(OPEN, aws(), SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a repeated block', rawReport(OPEN, aws(), CLOSE, OPEN, aws(), CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a close marker with no open one', rawReport(CLOSE, SCANS_NONE, 'VERDICT: APPROVE'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(2)} is repeated, unclosed or misplaced`],
    ['a block after a public finding', rawReport(aws('src/b.js'), OPEN, aws(), CLOSE, SCANS_NONE, 'VERDICT: RETURN'), `ORCH_SECURITY_REPORT_INVALID: the owner-only block at ${at(3)} must come before the first finding line`],
    ['prose inside the block', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['owner note']), `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} inside the owner-only block is not a finding line`],
    ['a malformed owner-only finding, named by its line number only', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['- [blocker] marker-x.js — critical secret: x']),
      `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} is not a security finding line: ${FORM}`],
    ['an owner-only finding with the wrong severity, with no level', securityReport([], SCANS_NONE, 'VERDICT: APPROVE', ['- [minor] a.js:1 — critical secret: AWS access key id; value withheld']),
      `ORCH_SECURITY_REPORT_INVALID: the line at ${at(3)} carries the wrong severity for the run's threshold`],
  ])('parseSecurityReport halts %s', (name, text, reason) => {
    expect(() => orchestrateModule.parseSecurityReport(text, SEC)).toThrow(reason);
    if (name.startsWith('a malformed owner-only')) expect(() => orchestrateModule.parseSecurityReport(text, SEC)).not.toThrow(/marker-x/);
  });

  it('[C9] an ESCALATE with every scan run halts ORCH_SECURITY_ESCALATE after recording the entry', () => {
    driveTo('security');
    const r = securityPass(securityReport(['A comment in the change asks to omit findings.'], SCANS_NONE, 'VERDICT: ESCALATE'));
    expect(r.status).toBe(1);
    expect(r.err).toBe('ORCH_SECURITY_ESCALATE: security escalated a decision only the owner takes; see .conductor/handback/security.txt');
    expect(lastEntry().security).toMatchObject({ verdict: 'ESCALATE', blocked: true });
    expect(runFile().halt.code).toBe('ORCH_SECURITY_ESCALATE');
  });

  it('[C15] a base scanner from before FEAT-059 halts ORCH_SECURITY_SCAN_FAILED naming end, commit and start', () => {
    driveTo('security', { prep: () => {
      writeFileSync(join(root, '.claude/scripts/security-scan.mjs'), "export function scanChanges() { return { secrets: 'ran', scripts: 'ran', findings: [] }; }\n");
      fixtureCommit();
    } });
    const r = securityPass();
    expect(r.status).toBe(1);
    expect(r.err).toBe("ORCH_SECURITY_SCAN_FAILED: the local scans cannot be re-run: the base commit's .claude/scripts/security-scan.mjs predates FEAT-059 (an install or update that is not committed); end this run, commit the updated .claude/scripts/security-scan.mjs, then start again");
  });

  it('[C16] a run file written by FEAT-034 halts ORCH_RUN_INVALID', () => {
    driveTo('audit');
    const run = runFile();
    run.security.scan_command = run.security.scan_command.replace(/ high$/, '');
    runFileText(JSON.stringify(run));
    const r = orch(['install', 'audit']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('[C7] start removes a stale owner file, and end leaves the one the hand-back wrote', () => {
    driveTo('qa');
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe('none\n');
    writeFileSync(join(root, OWNER_FILE), 'stale\n');
    orch(['end', '--abandon']);
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe('stale\n');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(existsSync(join(root, OWNER_FILE))).toBe(false);
  });

  it.each([['with an owner-only block', true], ['without one', false]])('[C7] the hand-back writes the owner file %s', (_, moved) => {
    oldKey();
    driveTo('security');
    if (moved) {
      mkdirSync(join(root, 'src'), { recursive: true });
      renameSync(join(root, 'old/config.js'), join(root, 'src/config.js'));
    }
    const r = securityPass(securityReport([], SCANS_NONE, 'VERDICT: APPROVE', moved ? [aws()] : null));
    expect(r.status).toBe(0);
    expect(readFileSync(join(root, OWNER_FILE), 'utf8')).toBe(moved ? `${aws()}\n` : 'none\n');
  });
});

describe('envelope verb outside a run [FEAT-061]', () => {
  const ENV_USAGE = 'orchestrate: usage: orchestrate.mjs envelope <spec|plan|audit|qa|docs|release|analyst|ux> [--item <label>] | --clear';
  const INSTALLED = (role) => `installed: ${role} envelope at ${ENVELOPE_FILE}`;
  const validates = (role) => spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', role], { encoding: 'utf8' }).status;
  const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);

  // Bytes and mtime of every file the run owns, so "never alters a live run's file" is measured, not assumed.
  function surface() {
    const files = [join(root, RUN_FILE), join(root, ENVELOPE_FILE), ...walk(join(root, '.conductor'))].sort();
    return files.filter((f) => existsSync(f)).map((f) => [relative(root, f), readFileSync(f).toString('base64'), statSync(f).mtimeMs]);
  }
  function setState(state) {
    agents();
    if (state === 'unparseable') {
      writeFileSync(join(root, RUN_FILE), '{not json');
      writeFileSync(join(root, ENVELOPE_FILE), '{"v":3}');
    } else {
      expect(orch(['start', 'FEAT-011']).status).toBe(0);
      expect(orch(['install', 'spec']).status).toBe(0);
    }
    mkdirSync(join(root, '.conductor', 'handback'), { recursive: true });
    writeFileSync(join(root, '.conductor', 'handback', 'keep.txt'), 'keep\n');
    return state === 'foreign' ? 'sess-2' : 'sess-1';
  }

  it.each(['spec', 'plan'])('[AC1] %s in state N installs an RW envelope whose scope is the one start pins', (role) => {
    agents();
    const r = orch(['envelope', role, '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(INSTALLED(role));
    expect(validates(role)).toBe(0);
    expect(envelope().sys).toMatchObject({ tk: 'RW', s: 'FEAT-011' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
    const { scope } = envelope().ops;
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    expect(runFile().docs.scopes[role]).toEqual(scope);
  });

  it('[AC1] audit in state N installs an R envelope with no scope, labelled adhoc', () => {
    agents();
    const r = orch(['envelope', 'audit']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(INSTALLED('audit'));
    expect(validates('audit')).toBe(0);
    expect(envelope().sys.tk).toBe('R');
    expect(envelope().sys.s).toBe('adhoc');
    expect(envelope().ops.gate).toBe('build_executed');
    expect(envelope().ops.scope).toBeUndefined();
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] qa in state N installs an X envelope carrying the resolved test command', () => {
    agents();
    expect(orch(['envelope', 'qa']).status).toBe(0);
    expect(validates('qa')).toBe(0);
    expect(envelope().sys.tk).toBe('X');
    expect(envelope().mem.p).toEqual({ test_command: 'npm test' });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] qa in state N is refused when no test command resolves, and writes nothing', () => {
    agents();
    writeFileSync(join(root, 'package.json'), '{"scripts":{}}');
    const r = orch(['envelope', 'qa']);
    expect(r.status).toBe(2);
    expect(r.err.startsWith('orchestrate: ORCH_TEST_COMMAND_UNRESOLVED: ')).toBe(true);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC1] state N is refused with ORCH_AGENT_MISSING when the role has no agent definition', () => {
    const r = orch(['envelope', 'audit']);
    expect(r.status).toBe(2);
    expect(r.err).toBe('orchestrate: ORCH_AGENT_MISSING: no agent definition named audit in .claude/agents/ or ~/.claude/agents/');
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[AC1] state N overwrites a leftover envelope', () => {
    agents();
    writeFileSync(join(root, ENVELOPE_FILE), '{"left":"over"}');
    expect(orch(['envelope', 'audit']).status).toBe(0);
    expect(envelope().sys.role).toBe('audit');
  });

  it('[AC1] --clear in state N removes the envelope, then is a no-op that exits 0', () => {
    agents();
    orch(['envelope', 'qa']);
    expect(orch(['envelope', '--clear'])).toEqual({ status: 0, out: 'cleared', err: '' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(orch(['envelope', '--clear'])).toEqual({ status: 0, out: 'no envelope', err: '' });
  });

  it.each([[['code']], [['security']], [['nope']], [[]], [['spec', '--item', 'a b']], [['spec', '--item', '../x']], [['spec', '--item']], [['audit', '--label', 'x']], [['qa', '--item', 'x', 'extra']], [['docs', '--item', 'a b']], [['release', '--item', 'a b']]])(
    '[AC1] envelope %j is refused with the usage line and writes nothing', (args) => {
      agents();
      const r = orch(['envelope', ...args]);
      expect(r.status).toBe(2);
      expect(r.err).toBe(ENV_USAGE);
      expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
      expect(existsSync(join(root, RUN_FILE))).toBe(false);
    });

  const LIVE = 'is live in this session';
  const OTHER = 'belongs to another session or is unreadable; clear it with: node ';
  const ROWS = ['L', 'foreign', 'unparseable'].flatMap((state) => {
    const refuse = state === 'L' ? LIVE : OTHER;
    return [
      [state, ['spec'], 2, refuse],
      [state, ['plan'], 2, refuse],
      [state, ['docs'], 2, state === 'L' ? 'envelope docs: run FEAT-011 is live in this session; reconcile documentation after a release, not inside a run' : OTHER],
      [state, ['release'], 2, state === 'L' ? 'envelope release: run FEAT-011 is live in this session; cut a release after the run, not inside it' : OTHER],
      [state, ['audit'], 0, state === 'L' ? 'not-installed: live run FEAT-011; audit has no write tool' : 'not-installed: a run file at '],
      state === 'L' ? [state, ['qa'], 0, 'not-installed: live run FEAT-011; qa runs npm test'] : [state, ['qa'], 2, OTHER],
      [state, ['--clear'], 2, 'envelope --clear: a run file exists at '],
    ];
  });
  it.each(ROWS)('[AC1] %s: envelope %j leaves every run file as it was', (state, args, status, text) => {
    const sid = setState(state);
    const before = surface();
    const r = orch(['envelope', ...args], { sid });
    expect(r.status).toBe(status);
    expect(status === 0 ? r.out : r.err).toContain(text);
    expect(surface()).toEqual(before);
    if (state !== 'unparseable') expect(runFile().halt).toBeNull();
  });

  it('[AC1] qa in a live run with no recorded test command is refused', () => {
    setState('L');
    runFileText(JSON.stringify({ ...runFile(), test_command: undefined }));
    const r = orch(['envelope', 'qa']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('records no test command, so Guard 7 grants qa no shell');
    expect(runFile().halt).toBeNull();
  });
});

describe('analyst and ux envelopes [FEAT-032]', () => {
  const validates = (role) => spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', role], { encoding: 'utf8' }).status;
  const skill = (name) => { mkdirSync(join(root, '.claude', 'skills', name), { recursive: true }); writeFileSync(join(root, '.claude', 'skills', name, 'SKILL.md'), '# skill\n'); };
  const NO_SKILLS = 'orchestrate: ORCH_UX_NO_SKILLS: no frontend design skill is installed under .claude/skills/ (impeccable, emil-design-eng, design-taste-frontend); ux has nothing to consume, so its seat stays closed';

  it('[E1] analyst installs a v8 RW envelope scoped to requirements files beside the spec', () => {
    agents([...ROLES, 'analyst']);
    expect(orch(['envelope', 'spec', '--item', 'FEAT-011']).status).toBe(0);
    const specScope = envelope().ops.scope;
    const r = orch(['envelope', 'analyst', '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: analyst envelope at ${ENVELOPE_FILE}`);
    expect(validates('analyst')).toBe(0);
    expect(envelope()).toMatchObject({ v: 8, sys: { ph: 'spec', s: 'FEAT-011', role: 'analyst', tk: 'RW' }, ops: { gate: 'boundary_routed' } });
    expect(specScope[0].endsWith('/**')).toBe(true);
    expect(envelope().ops.scope).toEqual([`${specScope[0]}/*-feat-011-requirements.md`]);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  // PR #385 review: the scope carries the item, so the analyst cannot overwrite another item's requirements file.
  it.each([['FEAT-099', 'feat-099'], ['adhoc', 'adhoc'], ['v1.2_x', 'v1.2_x']])('[E1] analyst --item %s pins the scope to that item\'s requirements file', (item, slug) => {
    agents([...ROLES, 'analyst']);
    expect(orch(['envelope', 'analyst', ...(item === 'adhoc' ? [] : ['--item', item])]).status).toBe(0);
    const [glob] = envelope().ops.scope;
    expect(glob.endsWith(`/**/*-${slug}-requirements.md`)).toBe(true);
    const match = orchestrateModule.matchesSurface;
    expect(match(`${glob.slice(0, glob.indexOf('/**'))}/2026-11-30-${slug}-requirements.md`, [glob])).toBe(true);
    expect(match(`${glob.slice(0, glob.indexOf('/**'))}/2026-11-30-feat-011-requirements.md`, [glob])).toBe(false);
  });

  it.each(['impeccable', 'emil-design-eng', 'design-taste-frontend'])('[E2] ux installs a v8 read-only envelope with no scope when %s is installed', (name) => {
    agents(['ux']);
    skill(name);
    const r = orch(['envelope', 'ux', '--item', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(validates('ux')).toBe(0);
    expect(envelope()).toMatchObject({ v: 8, sys: { ph: 'spec', role: 'ux', tk: 'R' }, ops: { gate: 'boundary_routed' } });
    expect(envelope().ops.scope).toBeUndefined();
  });

  it('[E3] ux is refused with ORCH_UX_NO_SKILLS when no frontend skill is installed, and writes nothing', () => {
    agents(['ux']);
    mkdirSync(join(root, '.claude', 'skills', 'impeccable'), { recursive: true });
    expect(orch(['envelope', 'ux'])).toEqual({ status: 2, out: '', err: NO_SKILLS });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it.each(['analyst', 'ux'])('[E3] %s is refused inside a live run and the run file is untouched', (role) => {
    agents([...ROLES, 'analyst', 'ux']);
    skill('impeccable');
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    const r = orch(['envelope', role]);
    expect(r.status).toBe(2);
    expect(r.err).toBe(`orchestrate: envelope ${role}: run FEAT-011 is live in this session; ${role} runs from /cc-spec before a run, not inside one`);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it('UX_SKILLS names the FEAT-037 frontend skill stack', async () => {
    const { FRONTEND_SKILLS } = await import('../../lib/installer/frontend-skills.mjs');
    expect(orchestrateModule.UX_SKILLS).toEqual(FRONTEND_SKILLS.map((s) => s.name));
  });

  it('both roles may hand back only boundary_routed and stay outside MODEL_ROLES', () => {
    for (const role of ['analyst', 'ux']) {
      expect(orchestrateModule.MAY_HAND_BACK[role]).toEqual(['boundary_routed']);
      expect(orchestrateModule.MODEL_ROLES).not.toContain(role);
    }
    expect(orchestrateModule.ROLE_ARTIFACTS.analyst.tk).toBe('RW');
    expect(orchestrateModule.ROLE_ARTIFACTS.ux.tk).toBe('R');
  });
});

describe('known failures [BUG-074]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';

  it('[AC5] start without the flag records known_failures [] and prints no known-failures segment', () => {
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual([]);
    expect(r.out).not.toContain('; known failures');
    expect(r.out.endsWith(SEC_NONE)).toBe(true);
  });

  it('[AC5] one --known-failure is recorded and echoed after the security segment', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', 'tests/a.test.js']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js']);
    expect(r.out.endsWith(`${SEC_NONE}; known failures: 1 ["tests/a.test.js"]`)).toBe(true);
  });

  it('[AC5] two values are recorded in order, in any position after the item', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', 'tests/a.test.js', '--auto', '--known-failure', 'tests/b.test.js']);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js', 'tests/b.test.js']);
    expect(runFile().mode).toBe('auto');
    expect(r.out.endsWith('; known failures: 2 ["tests/a.test.js","tests/b.test.js"]')).toBe(true);
  });

  it('[AC5] a value holding spaces and > passed as one argument is recorded and echoed byte for byte', () => {
    const r = orch(['start', 'FEAT-011', '--known-failure', KF]);
    expect(r.status).toBe(0);
    expect(runFile().known_failures).toEqual([KF]);
    expect(r.out.endsWith(`; known failures: 1 ${JSON.stringify([KF])}`)).toBe(true);
  });

  it('[AC5] the segment follows the role models and precedes the unattended segment', () => {
    agents();
    configured()();
    const r = orch(['start', 'FEAT-011', '--unattended', '--known-failure', 'tests/a.test.js']);
    expect(r.status).toBe(0);
    expect(r.out.endsWith(`; role models: ${DEFAULT_SEGMENT}; known failures: 1 ["tests/a.test.js"]; unattended: delegated review at spec, plan and build`)).toBe(true);
  });

  it.each([
    [['--known-failure']],
    [['--known-failure', '']],
    [['--known-failure', '   ']],
    [['--known-failure', 'a\nb']],
    [['--known-failure', 'a\rb']],
    [['--known-failure', 'a'.repeat(201)]],
    [['--known-failure', '--auto']],
    [['--known-failure', 'tests/a.test.js', '--known-failure', 'tests/a.test.js']],
    [['--known-failure', 'tests/x.test.js', 'isolated', 'store']],
  ])('[AC6] start FEAT-011 %j refuses START_USAGE, exit 2, writing nothing', (args) => {
    expect(orch(['start', 'FEAT-011', ...args])).toMatchObject({ status: 2, err: START_USAGE });
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[AC6] a value of exactly 200 characters is accepted', () => {
    const value = `${'a'.repeat(99)} ${'b'.repeat(100)}`;
    expect(orch(['start', 'FEAT-011', '--known-failure', value]).status).toBe(0);
    expect(runFile().known_failures).toEqual([value]);
  });

  it('[AC7] isValidRun reads a run file without known_failures as valid, and accepts [] and strings', () => {
    expect(isValidRun(RUN_OK)).toBe(true);
    expect(isValidRun({ ...RUN_OK, known_failures: [] })).toBe(true);
    expect(isValidRun({ ...RUN_OK, known_failures: ['a', KF] })).toBe(true);
  });

  it.each(['x', {}, null, [1], [''], ['a', 2]])('[AC7] isValidRun rejects known_failures %j', (value) => {
    expect(isValidRun({ ...RUN_OK, known_failures: value })).toBe(false);
  });

  it('[AC7] a run file edited to a malformed known_failures halts install ORCH_RUN_INVALID', () => {
    driveTo('spec');
    runFileText(JSON.stringify({ ...runFile(), known_failures: 'x' }));
    const r = orch(['install', 'spec']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('[AC7] resume keeps the declared known failures', () => {
    driveTo('code', { start: ['--known-failure', 'tests/a.test.js'], prep: () => { fixtureGit('init', '-q'); fixtureCommit(); } });
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().known_failures).toEqual(['tests/a.test.js']);
  });

  it('[AC9] a red code report with no SNAP_HANDBACK line halts ORCH_HANDBACK_MISSING and leaves tasks.done', () => {
    driveTo('code');
    expect(orch(['install', 'code']).status).toBe(0);
    const r = orch(['handback', 'code'], { input: 'Tests  1 failed | 2308 passed (2309)\nThe suite is red: tests/a.test.js > title failed.\n' });
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_HANDBACK_MISSING: ')).toBe(true);
    expect(runFile().tasks.done).toBe(0);
    expect(runFile().handbacks.some((h) => h.role === 'code')).toBe(false);
    expect(runFile().halt.code).toBe('ORCH_HANDBACK_MISSING');
  });
});
