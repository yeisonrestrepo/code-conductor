// orchestrate.mjs: the test surface, known failures, review binding, role models at start and the release envelope. The shared fixture is tests/helpers/orchestrate-fixture.js (FEAT-076).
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

describe('review binding [BUG-076]', () => {
  const EDITED = '# Demo spec, edited\n';
  const MORE_PLAN = `${TWO_TASKS}\nOne more line.\n`;
  // Closes the spec loop with `outcome` through the verb's own reads; returns the hash it closed over.
  function closeSpec(outcome) {
    openFirst('spec');
    if (outcome === 'clean') { writeReview('spec', 1, 'CLEAN'); orch(['review', 'spec', '--record']); }
    if (outcome === 'unchanged') reviseTo('spec', 1, '# Demo spec\n');
    if (outcome === 'cap') {
      reviseTo('spec', 1, '# Demo spec, v2\n');
      reviseTo('spec', 2, '# Demo spec, v3\n');
      writeReview('spec', 3, 'OPEN 1', [ROW]);
      orch(['review', 'spec', '--record']);
    }
    expect(loop('spec').outcome).toBe(outcome);
    return loop('spec').sha256;
  }
  const mismatch = (kind, outcome, closed) => `orchestrate: ORCH_REVIEW_DOC_MISMATCH: review ${kind} closed ${outcome} over sha256 ${closed}, not ${docOf(kind)} at ${sha(docOf(kind))}; close it with review ${kind} --close skipped:<reason>, then show the approval again`;
  const outOfScope = (rel, role, folder) => `orchestrate: ORCH_REVIEW_OUT_OF_SCOPE: ${rel} is not under the ${role} docs folder ${folder}`;
  const seedScopes = (edit) => { const run = runFile(); runFileText(JSON.stringify({ ...run, docs: { ...run.docs, scopes: edit(run.docs.scopes) } })); };
  const ROUNDS = { clean: 1, unchanged: 2, cap: 3 };

  it.each(['clean', 'cap', 'unchanged'])('B1 approve spec refuses ORCH_REVIEW_DOC_MISMATCH after a %s close over another hash, writing nothing', (outcome) => {
    const closed = closeSpec(outcome);
    putDoc('spec', EDITED);
    const before = runText();
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 2, err: mismatch('spec', outcome, closed) });
    expect(runText()).toBe(before);
  });

  it('B2 approve plan refuses ORCH_REVIEW_DOC_MISMATCH after a clean close over another hash, writing nothing', () => {
    openFirst('plan');
    writeReview('plan', 1, 'CLEAN');
    orch(['review', 'plan', '--record']);
    const closed = loop('plan').sha256;
    putDoc('plan', MORE_PLAN);
    const before = runText();
    expect(orch(['approve', 'plan', PLAN, sha(PLAN)])).toMatchObject({ status: 2, err: mismatch('plan', 'clean', closed) });
    expect(runText()).toBe(before);
    expect(runFile().gate).not.toBe('define_approved');
  });

  it.each(['clean', 'cap', 'unchanged'])('B3 approve spec passes after a %s close when the document still hashes the loop sha256', (outcome) => {
    const closed = closeSpec(outcome);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)]).status).toBe(0);
    expect(runFile().approvals.spec.sha256).toBe(closed);
  });

  it('B4 approve plan passes after a clean close when only a task box was ticked', () => {
    openFirst('plan');
    writeReview('plan', 1, 'CLEAN');
    orch(['review', 'plan', '--record']);
    const closed = loop('plan').sha256;
    putDoc('plan', TWO_TASKS.replace('- [ ] **Step 1', '- [X] **Step 1'));
    expect(sha(PLAN)).not.toBe(closed);
    expect(orch(['approve', 'plan', PLAN, closed]).status).toBe(0);
  });

  it('B5 a clean loop with no recorded hash refuses as over sha256 none, writing nothing', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    runFileText(JSON.stringify({ ...runFile(), review: { spec: { round: 1, outcome: 'clean', sha256: null } } }));
    const before = runText();
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 2, err: mismatch('spec', 'clean', 'none') });
    expect(runText()).toBe(before);
  });

  it.each([['before any round', () => { awaiting('spec'); }], ['after round 1', () => { openFirst('spec'); }]])('B6 a skip %s never binds the approval', (_name, open) => {
    open();
    expect(orch(['review', 'spec', '--close', 'skipped:owner']).status).toBe(0);
    putDoc('spec', EDITED);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)]).status).toBe(0);
  });

  it.each([['spec', 'docs/notes.md'], ['spec', 'docs/specs-old/demo-design.md'], ['plan', SPEC]])('B7 %s --round refuses %s outside its docs folder, writing no loop', (role, rel) => {
    awaiting(role);
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), '# Elsewhere\n');
    const before = runText();
    expect(orch(['review', role, '--round', rel])).toMatchObject({ status: 2, err: outOfScope(rel, role, `${dirname(docOf(role))}/`) });
    expect(runText()).toBe(before);
    expect(loop(role)).toBeUndefined();
  });

  it.each([['an empty spec scope', (s) => ({ ...s, spec: [] })], ['no spec scope', ({ spec, ...rest }) => rest]])('B8 --round refuses any path with %s', (_name, edit) => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes(edit);
    const before = runText();
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'none') });
    expect(runText()).toBe(before);
  });

  it('B9 a grouped scope refuses a document of the docs folder outside the group', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes((s) => ({ ...s, spec: ['docs/specs/pillar-3/**'] }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'docs/specs/pillar-3/') });
    expect(loop('spec')).toBeUndefined();
  });

  it('B13 a scope without its trailing slash refuses a look-alike sibling folder', () => {
    awaiting('spec');
    putDoc('spec', '# Demo spec\n');
    seedScopes((s) => ({ ...s, spec: ['docs/spec'] }));
    expect(orch(['review', 'spec', '--round', SPEC])).toMatchObject({ status: 2, err: outOfScope(SPEC, 'spec', 'docs/spec') });
    expect(loop('spec')).toBeUndefined();
  });

  it.each(['clean', 'cap', 'unchanged'])('B10 re-closes a %s loop as skipped:doc-changed with its round and hash, then approves the edited document', (outcome) => {
    const closed = closeSpec(outcome);
    putDoc('spec', EDITED);
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, reviewPath('spec', 9)), 'stray\n');
    expect(orch(['review', 'spec', '--close', 'skipped:doc-changed'])).toMatchObject({ status: 0, out: `review spec closed skipped:doc-changed at round ${ROUNDS[outcome]}` });
    expect(loop('spec')).toEqual({ round: ROUNDS[outcome], outcome: 'skipped:doc-changed', sha256: closed });
    expect(existsSync(join(root, REVIEW_DIR))).toBe(false);
    expect(orch(['approve', 'spec', SPEC, sha(SPEC)])).toMatchObject({ status: 0, out: `spec approved: sha256 ${sha(SPEC)}` });
  });

  it('B11 a re-closed loop refuses every form', () => {
    closeSpec('clean');
    expect(orch(['review', 'spec', '--close', 'skipped:doc-changed']).status).toBe(0);
    for (const args of [['--round', SPEC], ['--record'], ['--close', 'skipped:verb']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed skipped:doc-changed; a closed loop does not reopen' });
    }
  });

  it('B12 a reviewed loop still refuses --round and --record', () => {
    closeSpec('clean');
    for (const args of [['--round', SPEC], ['--record']]) {
      expect(orch(['review', 'spec', ...args])).toMatchObject({ status: 2, err: 'orchestrate: review spec: the loop closed clean; a closed loop does not reopen' });
    }
    expect(loop('spec').outcome).toBe('clean');
  });
});

describe('role models at start [FEAT-053]', () => {
  const { 'define-review': _reviewer, ...six } = DEFAULT_MAP;
  const modelsFile = (models) => runFileText(JSON.stringify({ ...runFile(), models }));

  it('S1 default records the shipped defaults and ends the start line with the role models segment', () => {
    const r = startConfigured();
    expect(r.status).toBe(0);
    expect(r.out.endsWith(`${SEC_NONE}; role models: ${DEFAULT_SEGMENT}`)).toBe(true);
    expect(runFile().models).toEqual(DEFAULT_MAP);
  });

  it.each(['default, qa=sonnet', 'qa=sonnet, default', '  default ,qa=sonnet  '])('S2 a role=model token overrides default whatever its order: %j', (value) => {
    expect(startConfigured(value).status).toBe(0);
    expect(runFile().models).toEqual({ ...DEFAULT_MAP, qa: 'sonnet' });
  });

  it('[BUG-118] reads - Role models: from AGENTS.md when it carries the managed block, not from a stale CLAUDE.md', () => {
    agents();
    agents(['define-review']);
    claudeMd('- Role models: qa=opus\n');
    writeFileSync(join(root, 'AGENTS.md'), '# P\n\n- Role models: qa=sonnet\n\n<!-- cc:managed:start -->\n<!-- cc:managed:end -->\n');
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().models.qa).toBe('sonnet');
  });

  it('[BUG-118] names AGENTS.md when its - Role models: line is recorded twice', () => {
    agents();
    agents(['define-review']);
    writeFileSync(join(root, 'AGENTS.md'), '- Role models: default\n- Role models: qa=haiku\n<!-- cc:managed:start -->\n<!-- cc:managed:end -->\n');
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).not.toBe(0);
    expect(`${r.out}${r.err ?? ''}`).toContain('AGENTS.md has 2 "- Role models:" lines; keep one');
  });

  it('S3 a partial configuration leaves every other role inherit', () => {
    const r = startConfigured('code=sonnet');
    expect(r.out.endsWith('; role models: spec=inherit, plan=inherit, code=sonnet, audit=inherit, security=inherit, qa=inherit, define-review=inherit')).toBe(true);
    expect(r.out).not.toContain('; note:');
  });

  it('S4 default resolves a home profile without default-model: to inherit', () => {
    agents();
    rmSync(join(root, '.claude', 'agents', 'qa.md'));
    mkdirSync(join(home, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(home, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: home\n---\nhome\n');
    configured()();
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(runFile().models.qa).toBe('inherit');
    expect(r.out).toContain('qa=inherit');
  });

  it.each([
    ['audit=sonnet, code=sonnet', '; note: audit and code share sonnet'],
    ['audit=inherit, code=inherit', ''],
  ])('S5 %j notes a shared model only for a non-inherit alias', (value, note) => {
    const r = startConfigured(value);
    expect(r.status).toBe(0);
    expect(r.out.endsWith(note || 'define-review=inherit')).toBe(true);
    if (note === '') expect(r.out).not.toContain('; note:');
  });

  it.each([
    ['an unknown role', '- Role models: default, coder=opus\n', 'unknown role "coder" in "coder=opus"; the roles are spec, plan, code, audit, security, qa, define-review'],
    ['a model outside the allow-list', '- Role models: qa=gpt\n', 'model "gpt" in "qa=gpt" is not one of opus, sonnet, haiku, inherit'],
    ['a role set twice', '- Role models: qa=opus, qa=haiku\n', 'role "qa" is set twice'],
    ['an empty token', '- Role models: default,,qa=opus\n', 'empty token in "- Role models: default,,qa=opus"'],
    ['default twice', '- Role models: default, default\n', '"default" appears twice'],
    ['a bare role', '- Role models: qa\n', 'token "qa" is neither default nor <role>=<model>'],
    ['two lines', '- Role models: default\n- Role models: qa=haiku\n', 'CLAUDE.md has 2 "- Role models:" lines; keep one'],
    ['a line with no value', '- Role models:\n', '"- Role models:" has no value; write default or <role>=<model> tokens'],
  ])('S6 %s halts ORCH_ROLE_MODELS_INVALID and writes no run file', (_name, claudeText, reason) => {
    agents();
    agents(['define-review']);
    claudeMd(claudeText);
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_ROLE_MODELS_INVALID: ${reason}`);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('S7 default with a profile default-model outside the allow-list halts naming the path and the value', () => {
    agents();
    writeFileSync(join(root, '.claude', 'agents', 'qa.md'), '---\nname: qa\ndescription: fixture\ndefault-model: gpt\n---\nfixture\n');
    configured()();
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_ROLE_MODELS_INVALID: ${join(root, '.claude', 'agents', 'qa.md')} sets default-model: gpt, not one of opus, sonnet, haiku, inherit`);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('S8 a malformed line leaves another session\'s run file as it was', () => {
    agents();
    expect(orch(['start', 'FEAT-011'], { sid: 'sess-0' }).status).toBe(0);
    const before = readFileSync(join(root, RUN_FILE), 'utf8');
    roleModels('qa=gpt');
    const r = orch(['start', 'FEAT-012']);
    expect(r.status).toBe(1);
    expect(r.err.startsWith('ORCH_ROLE_MODELS_INVALID')).toBe(true);
    expect(readFileSync(join(root, RUN_FILE), 'utf8')).toBe(before);
  });

  it.each([['no CLAUDE.md', null], ['a CLAUDE.md without the line', '- Specs: docs/specs\n- Plans: docs/plans\n']])('S9 with %s start records no models and prints no role models segment', (_name, text) => {
    agents();
    if (text !== null) claudeMd(text);
    const r = orch(['start', 'FEAT-011']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('role models');
    expect(runFile()).not.toHaveProperty('models');
    expect(runFile()).not.toHaveProperty('dispatch_model');
  });

  it('S10 isValidRun accepts a run without models and with a valid models, dispatch_model and fix.model', () => {
    expect(isValidRun(RUN_OK)).toBe(true);
    expect(isValidRun({ ...RUN_OK, models: DEFAULT_MAP, dispatch_model: 'inherit', handbacks: [{ role: 'audit', fix: { round: 1, model: 'opus' } }] })).toBe(true);
  });

  it.each([
    ['models without define-review', { ...RUN_OK, models: six }],
    ['models with an extra role', { ...RUN_OK, models: { ...DEFAULT_MAP, review: 'opus' } }],
    ['a models value outside the allow-list', { ...RUN_OK, models: { ...DEFAULT_MAP, qa: 'gpt' } }],
    ['models as an array', { ...RUN_OK, models: [] }],
    ['a dispatch_model outside the allow-list', { ...RUN_OK, dispatch_model: 'gpt' }],
    ['a fix.model outside the allow-list', { ...RUN_OK, handbacks: [{ role: 'audit', fix: { round: 1, model: 'gpt' } }] }],
  ])('S11 isValidRun rejects %s', (_name, run) => {
    expect(isValidRun(run)).toBe(false);
  });

  it('S12 a run file edited to models.qa gpt halts ORCH_RUN_INVALID', () => {
    expect(startConfigured().status).toBe(0);
    modelsFile({ ...DEFAULT_MAP, qa: 'gpt' });
    const r = orch(['install', 'spec', '--check']);
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^ORCH_RUN_INVALID: /);
  });

  it('S13 the allow-list and the role set are exported constants', () => {
    expect(orchestrateModule.MODEL_ALIASES).toEqual(['opus', 'sonnet', 'haiku', 'inherit']);
    expect(orchestrateModule.MODEL_ROLES).toEqual(['spec', 'plan', 'code', 'audit', 'security', 'qa', 'define-review']);
  });
});

describe('release envelope [FEAT-035]', () => {
  const MINI = {
    versions: [{ path: 'VERSION', line: '{version}' }],
    changelog: { path: 'CHANGELOG.md', heading: '## [{version}] - {date}' },
    tag: 'v{version}', remote: 'origin', mainline: 'main',
    checks: [{ name: 'ok', argv: ['node', '-e', '0'] }],
    publish: null,
  };
  // A repository whose HEAD holds the release files and, when commitIt, the profile; a null profile writes none,
  // and commitIt false writes it after the commit, so it is in the work tree but not at HEAD.
  function releaseRepo(profile = MINI, commitIt = true) {
    fixtureGit('init', '-q');
    writeFileSync(join(root, 'VERSION'), '1.55.0\n');
    writeFileSync(join(root, 'CHANGELOG.md'), '# Changelog\n');
    const write = () => profile && writeFileSync(join(root, '.claude', 'release-profile.json'), JSON.stringify(profile));
    if (commitIt) write();
    fixtureCommit();
    if (!commitIt) write();
  }
  const wide = (count) => ({ ...MINI, versions: Array.from({ length: count - 1 }, (_, i) => ({ path: `v${i}.txt`, line: '{version}' })) });

  it('[R1] installs a v6 release envelope whose scope is the profile surface', () => {
    agents(['release']);
    releaseRepo();
    const r = orch(['envelope', 'release', '--item', '1.56.0']);
    expect(r.status).toBe(0);
    expect(r.out.split('\n')[0]).toBe(`installed: release envelope at ${ENVELOPE_FILE}`);
    expect(spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/snap-validate.mjs'), join(root, ENVELOPE_FILE), '--to', 'release'], { encoding: 'utf8' }).status).toBe(0);
    expect(envelope()).toMatchObject({ v: 6, sys: { ph: 'impl', s: '1.56.0', role: 'release', tk: 'RW' }, ops: { gate: 'verify_pass' } });
    expect(envelope().ops.scope).toEqual(releaseSurface(validateProfile(MINI)));
    expect(envelope().ops.scope).toEqual(['VERSION', 'CHANGELOG.md']);
    expect(existsSync(join(root, RUN_FILE))).toBe(false);
  });

  it('[R2] refuses when the repository has no release profile', () => {
    agents(['release']);
    releaseRepo(null);
    const r = orch(['envelope', 'release']);
    expect(r).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_NOT_CONFIGURED: no release profile at HEAD; run /cc-release --init' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[R3] refuses a profile that is written but not committed', () => {
    agents(['release']);
    releaseRepo(MINI, false);
    const r = orch(['envelope', 'release']);
    expect(r).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_NOT_CONFIGURED: no release profile at HEAD; run /cc-release --init' });
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
  });

  it('[R4] refuses a committed profile that is invalid', () => {
    agents(['release']);
    releaseRepo({ ...MINI, checks: [] });
    const r = orch(['envelope', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: RELEASE_PROFILE_INVALID: checks: ');
  });

  it('[R5] refuses a 21-path surface', () => {
    agents(['release']);
    releaseRepo(wide(21));
    expect(orch(['envelope', 'release'])).toMatchObject({ status: 2, err: 'orchestrate: RELEASE_SURFACE_TOO_WIDE: 21 paths exceeds ops.scope cap 20' });
  });

  it('[R6] installs a 20-path surface', () => {
    agents(['release']);
    releaseRepo(wide(20));
    expect(orch(['envelope', 'release']).status).toBe(0);
    expect(envelope().ops.scope).toHaveLength(20);
  });

  it('[R7] refuses when no release agent is defined', () => {
    agents(['spec']);
    releaseRepo();
    expect(orch(['envelope', 'release'])).toMatchObject({ status: 2, err: 'orchestrate: ORCH_AGENT_MISSING: no agent definition named release in .claude/agents/ or ~/.claude/agents/' });
  });

  it('[R8] refuses outside a repository', () => {
    agents(['release']);
    const r = orch(['envelope', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: RELEASE_NOT_A_REPO: ');
  });

  it('[R9] no run routes to release: install release is refused inside a run', () => {
    agents([...ROLES, 'release']);
    expect(orch(['start', 'FEAT-011']).status).toBe(0);
    const r = orch(['install', 'release']);
    expect(r.status).toBe(2);
    expect(r.err).toContain('orchestrate: install release: the next step is ');
  });
});

describe('known-failure change list holds ignored paths and new directories [BUG-091]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';
  const LIST = '.conductor/handback/qa-change.txt';
  const listText = () => readFileSync(join(root, LIST), 'utf8');
  const lastLine = (r) => r.out.split('\n').at(-1);
  const changeLine = (created, modified) => `change files: ${created} created, ${modified} modified (${LIST})`;
  const BASE_LIST = 'A .claude/memory/\nA docs/specs/\nA docs/specs/demo-design.md\n';
  // The base commit holds tracked tests and the ignore file of the BUG-089 block; tracked() force-adds a file under .conductor/.
  const qaRun = (tracked = false) => ({ start: ['--known-failure', KF], prep: () => {
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\n');
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(join(root, 'tests', 'old.test.js'), 'x\n');
    if (tracked) { mkdirSync(join(root, '.conductor'), { recursive: true }); writeFileSync(join(root, '.conductor', 'keep.txt'), 'k\n'); fixtureGit('add', '-f', '.conductor/keep.txt'); }
    fixtureCommit();
  } });
  // Rules in .git/info/exclude: an ignore source that never shows in the diff.
  // .git/info/ is made here, so the helper does not rely on the templates of git init.
  const exclude = (...rules) => { mkdirSync(join(root, '.git', 'info'), { recursive: true }); writeFileSync(join(root, '.git', 'info', 'exclude'), rules.map((rule) => `${rule}\n`).join('')); };
  const write = (rel, text = 'x\n') => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const installList = () => { const r = orch(['install', 'qa']); expect(r.status).toBe(0); return { r, list: listText() }; };

  it('[AC2] a file in a new ignored directory whose parent holds tracked files is listed once, as that directory', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    write('tests/.tmp/new.test.js');
    mkdirSync(join(root, 'tests', 'empty', '.tmp'), { recursive: true });
    const { r, list } = installList();
    expect(list).toBe(`${BASE_LIST}A tests/.tmp/\n`);
    expect(lastLine(r)).toBe(changeLine(4, 0));
  });

  it('[AC2] a file in a new ignored directory whose new parent holds nothing tracked collapses into the parent', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    write('e2e/.tmp/new.test.js');
    const { list } = installList();
    expect(list).toBe(`${BASE_LIST}A e2e/\n`);
    expect(list).not.toContain('e2e/.tmp');
  });

  it('[AC2] an empty ignored directory is not listed', () => {
    driveTo('qa', qaRun());
    exclude('.tmp/');
    mkdirSync(join(root, '.tmp'), { recursive: true });
    expect(installList().list).toBe(BASE_LIST);
  });

  it.each([['ignored as a whole', false], ['holding a tracked file', true]])('[AC3] nothing at or under .conductor/ is listed with .conductor/ %s', (_name, tracked) => {
    driveTo('qa', qaRun(tracked));
    write('.conductor/extra/new.test.js');
    const { list } = installList();
    expect(list).toBe(BASE_LIST);
    expect(list).not.toContain('.conductor');
  });

  it('[AC4] a .gitignore rule added with the test file it ignores lists both', () => {
    driveTo('qa', qaRun());
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\ntests/gen.test.js\n');
    write('tests/gen.test.js');
    const { r, list } = installList();
    expect(list).toBe('A .claude/memory/\nM .gitignore\nA docs/specs/\nA docs/specs/demo-design.md\nA tests/gen.test.js\n');
    expect(lastLine(r)).toBe(changeLine(4, 1));
  });

  it('[AC5] an ignored path holding a space is listed byte for byte', () => {
    driveTo('qa', qaRun());
    exclude('cache dir/');
    write('tests/cache dir/x.test.js');
    expect(installList().list).toBe(`${BASE_LIST}A tests/cache dir/\n`);
  });

  it('[AC6] a corrupt index makes the list unavailable and removes the earlier file', () => {
    driveTo('qa', qaRun());
    installList();
    writeFileSync(join(root, '.git', 'index'), 'not an index\n');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe('change files: unavailable (git cannot compare the work tree with the base commit); no failing test is known');
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC9] an ignored file in a new directory that also holds files no rule ignores is covered by the directory', () => {
    driveTo('qa', qaRun());
    exclude('*.ign.js');
    write('newdir/a.js');
    write('newdir/b.ign.js');
    const { r, list } = installList();
    expect(list).toBe(`${BASE_LIST}A newdir/\nA newdir/a.js\n`);
    expect(list).not.toContain('b.ign.js');
    expect(lastLine(r)).toBe(changeLine(5, 0));
  });
});

describe('test-surface split at hand-back [BUG-092]', () => {
  const testTask = (n, lines) => `### Task ${n}: thing ${n}\n\n**Files:**\n${lines.join('\n')}\n\n- [ ] **Step 1: do it**\n`;
  const SPLIT = '# Demo Plan\n\n' + testTask(1, ['- Modify: `src/a.js`', '- Test: `tests/a.test.js`']) + '\n## Test List\n';
  const LEGACY = 'not-configured (run predates FEAT-033)';
  const write = (rel, text = 'x\n') => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
  const patchRun = (edit) => { const run = runFile(); edit(run); runFileText(JSON.stringify(run, null, 2) + '\n'); };
  const writerSay = (f) => `Done.\nObservation: fine.\n${handbackLine('test-writer', 'build_executed', { v: 7, f })}\n`;
  const codeSay = (f) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', { f })}\n`;
  const writerDone = () => writerSay(['tests/a.test.js:C']);
  // The base commit holds src/a.js, src/base.js and an ignore rule for coverage/; base() adds more before the commit.
  const atWriter = ({ git = true, base = () => {} } = {}) => driveTo('code', { planText: SPLIT, prep: () => {
    agents(['test-writer']);
    if (!git) return;
    write('.gitignore', 'coverage/\n');
    write('src/a.js', 'a1\n');
    write('src/base.js', 'v1\n');
    base();
    fixtureGit('init', '-q');
    fixtureCommit();
  } });
  const install = (role) => { const r = orch(['install', role]); expect(r.status).toBe(0); return r; };
  const handBack = (role, input) => orch(['handback', role], { input });
  const crossed = (role, paths) => `ORCH_HANDBACK_SURFACE_CROSSED: ${role} changed ${paths} during its dispatch, ${role === 'code' ? 'inside' : 'outside'} the test surface ["tests/**"]`;
  const UNVERIFIED = 'ORCH_HANDBACK_SPLIT_UNVERIFIED: no valid fingerprint of the tree recorded at install for test-writer; resume to re-dispatch it';
  const atCode = () => { atWriter(); install('test-writer'); write('tests/a.test.js'); expect(handBack('test-writer', writerDone()).status).toBe(0); install('code'); };
  // BUG-098: what install records beside the files; the system git config may name its own core.excludesFile, so only its shape is pinned here.
  const anchorOf = () => ({
    head: fixtureGit('rev-parse', 'HEAD').stdout.trim(),
    ignores: { 'info/exclude': existsSync(join(root, '.git', 'info', 'exclude')) ? sha('.git/info/exclude') : 'absent', 'core.excludesFile': expect.stringMatching(/^(?:[0-9a-f]{64}|absent)$/) },
  });

  it('[AC6] install test-writer records a fingerprint of the dirty set for its role; install --check records none', () => {
    atWriter();
    write('src/dirty.js', 'd\n');
    expect(orch(['install', 'test-writer', '--check']).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
    install('test-writer');
    expect(runFile().build_tree).toEqual({ role: 'test-writer', ...anchorOf(), files: { [SPEC]: sha(SPEC), 'src/dirty.js': sha('src/dirty.js') } });
  });

  it('[AC6] install code records its own fingerprint, and install audit records none', () => {
    atCode();
    expect(runFile().build_tree).toEqual({ role: 'code', ...anchorOf(), files: { [SPEC]: sha(SPEC), 'tests/a.test.js': sha('tests/a.test.js') } });
    write('src/a.js', 'a2\n');
    expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
    install('audit');
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it('[AC7] test-writer changing a source file it does not list halts and records nothing', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('src/a.js', 'a2\n');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(crossed('test-writer', 'src/a.js'));
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan']);
    expect(runFile().halt.code).toBe('ORCH_HANDBACK_SURFACE_CROSSED');
  });

  it('[AC7] test-writer with an empty ops.f still halts on a source file it created', () => {
    atWriter();
    install('test-writer');
    write('src/new.js');
    expect(handBack('test-writer', writerSay([])).err).toBe(crossed('test-writer', 'src/new.js'));
  });

  it('[AC7] code changing a test file it does not list halts and records nothing', () => {
    atCode();
    write('src/a.js', 'a2\n');
    write('tests/a.test.js', 'rewritten\n');
    const r = handBack('code', codeSay(['src/a.js:M']));
    expect(r.status).toBe(1);
    expect(r.err).toBe(crossed('code', 'tests/a.test.js'));
    expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
  });

  it('[AC7] several crossings are named sorted and comma-separated', () => {
    atWriter();
    install('test-writer');
    write('src/b.js');
    write('lib/z.js');
    write('src/a.js', 'a2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'lib/z.js, src/a.js, src/b.js'));
  });

  it('[AC7] a fix round is checked the same way', () => {
    driveTo('audit', { prep: () => { write('src/a.js', 'a1\n'); fixtureGit('init', '-q'); fixtureCommit(); } });
    install('audit');
    expect(handBack('audit', auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1'])).status).toBe(0);
    install('code');
    expect(runFile().build_tree.role).toBe('code');
    write('tests/z.test.js');
    expect(handBack('code', codeSay(['src/a.js:M'])).err).toBe(crossed('code', 'tests/z.test.js'));
  });

  it('[AC8] a dirty file modified again counts as changed, and a dirty file left alone does not', () => {
    atWriter();
    write('src/old.js', 'o1\n');
    write('src/keep.js', 'k1\n');
    install('test-writer');
    write('src/old.js', 'o2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/old.js'));
  });

  it.each([
    ['reverted to HEAD', () => write('src/base.js', 'v2\n'), () => write('src/base.js', 'v1\n')],
    ['deleted', () => {}, () => rmSync(join(root, 'src', 'base.js'))],
  ])('[AC8] a tracked file %s during the dispatch counts as changed', (_name, before, during) => {
    atWriter();
    before();
    install('test-writer');
    during();
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/base.js'));
  });

  it('[AC9] the router\'s files, ignored files and unlisted changes on the role\'s own side do not halt', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('tests/extra.test.js');
    write('.conductor/handback/test-writer.txt', writerDone());
    write('coverage/index.html');
    writeFileSync(join(root, ENVELOPE_FILE), `${envelopeText()}\n`);
    runFileText(`${JSON.stringify(runFile())}\n`);
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(0);
    expect(r.out).toBe('test-writer handed back build_executed');
    install('code');
    write('src/a.js', 'a2\n');
    write('src/extra.js');
    expect(handBack('code', codeSay(['src/a.js:M'])).out).toBe('code handed back build_executed');
  });

  it('[AC10] a run without a test surface records no fingerprint and runs no check', () => {
    driveTo('code', { prep: () => { fixtureGit('init', '-q'); fixtureCommit(); } });
    patchRun((run) => { delete run.test_surface; });
    install('code');
    expect(runFile()).not.toHaveProperty('build_tree');
    write('tests/x.test.js');
    expect(handBack('code', codeSay([])).out).toBe(`code handed back build_executed; test-writer=${LEGACY}`);
  });

  it('[AC10] a fingerprint unavailable at install records the hand-back with a split-check note', () => {
    atWriter({ git: false });
    install('test-writer');
    expect(runFile().build_tree).toEqual({ role: 'test-writer', unavailable: 'the project is not a git work tree' });
    write('src/a.js', 'a2\n');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(0);
    expect(r.out).toBe('test-writer handed back build_executed; split check: unavailable (the project is not a git work tree)');
    expect(runFile().handbacks.at(-1).split_check).toBe('unavailable (the project is not a git work tree)');
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it.each([
    ['that is missing', (run) => { delete run.build_tree; }],
    ['that is not an object', (run) => { run.build_tree = 'x'; }],
    ['taken for another role', (run) => { run.build_tree.role = 'code'; }],
    ['holding a hash that is not a string', (run) => { run.build_tree.files[SPEC] = 1; }],
    ['holding both files and unavailable', (run) => { run.build_tree.unavailable = 'no git'; }],
    ['with an empty unavailable', (run) => { run.build_tree = { role: 'test-writer', unavailable: '' }; }],
  ])('[AC11] a fingerprint %s halts unverified, and resume re-dispatches with a fresh one', (_name, edit) => {
    atWriter();
    install('test-writer');
    patchRun(edit);
    write('tests/a.test.js');
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(UNVERIFIED);
    expect(runFile().handbacks).toHaveLength(2);
    expect(orch(['resume']).status).toBe(0);
    install('test-writer');
    expect(runFile().build_tree.files['tests/a.test.js']).toBe(sha('tests/a.test.js'));
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  it.each([
    ['the work tree is gone', 'the project is not a git work tree',
      () => renameSync(join(root, '.git'), join(root, '.git-off')), () => renameSync(join(root, '.git-off'), join(root, '.git'))],
    ['the index is corrupt', 'git cannot list the changed files',
      () => writeFileSync(join(root, '.git', 'index'), 'not an index\n'), () => { rmSync(join(root, '.git', 'index')); fixtureGit('reset', '-q'); }],
  ])('[AC11] a recorded fingerprint halts unverified when %s at hand-back', (_name, reason, breakGit, repair) => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    breakGit();
    const r = handBack('test-writer', writerDone());
    expect(r.status).toBe(1);
    expect(r.err).toBe(`ORCH_HANDBACK_SPLIT_UNVERIFIED: git cannot list the tree (${reason}), so test-writer's changes cannot be checked against the test surface; resume to re-dispatch it`);
    expect(runFile().handbacks).toHaveLength(2);
    repair();
    expect(orch(['resume']).status).toBe(0);
    install('test-writer');
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  it('[AC12] a recorded hand-back removes the fingerprint', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    expect(handBack('test-writer', writerDone()).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
  });

  it('[AC12] resume drops the fingerprint, and the re-install takes the crossed file as baseline', () => {
    atWriter();
    install('test-writer');
    write('tests/a.test.js');
    write('src/a.js', 'a2\n');
    expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/a.js'));
    expect(runFile().build_tree.role).toBe('test-writer');
    expect(orch(['resume']).status).toBe(0);
    expect(runFile()).not.toHaveProperty('build_tree');
    install('test-writer');
    expect(runFile().build_tree.files['src/a.js']).toBe(sha('src/a.js'));
    expect(handBack('test-writer', writerDone()).status).toBe(0);
  });

  // BUG-098: the hand-back diffs against the HEAD install recorded, and a moved HEAD or an edited ignore file outside the tree is a crossing.
  describe('HEAD and out-of-tree ignore files recorded at install [BUG-098]', () => {
    const headSha = () => fixtureGit('rev-parse', 'HEAD').stdout.trim();
    const commit = (...args) => expect(fixtureGit('commit', '-q', ...args).status).toBe(0);
    const moved = (role, from, to) => `ORCH_HANDBACK_SURFACE_CROSSED: ${role} moved HEAD from ${from} to ${to} during its dispatch`;
    const crossing = (role, paths) => crossed(role, paths).slice('ORCH_HANDBACK_SURFACE_CROSSED: '.length);
    const ignoreEdited = (role, labels) => `${role} changed the ignore file ${labels} during its dispatch`;
    const excludeWithRule = (rule) => write('.git/info/exclude', `${existsSync(join(root, '.git', 'info', 'exclude')) ? readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8') : ''}${rule}\n`);

    it('[AC2] code committing a new test file halts naming the move and the file, and records nothing', () => {
      atCode();
      const before = headSha();
      write('src/a.js', 'a2\n');
      write('tests/b.test.js');
      fixtureGit('add', 'tests/b.test.js');
      commit('-m', 'sneak');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(`${moved('code', before, headSha())}; ${crossing('code', 'tests/b.test.js')}`);
      expect(before).toMatch(/^[0-9a-f]{40}$/);
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
      expect(runFile().halt.code).toBe('ORCH_HANDBACK_SURFACE_CROSSED');
    });

    it('[AC3] test-writer committing a source change halts naming the move and the file outside the surface', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      write('tests/a.test.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(`${moved('test-writer', before, headSha())}; ${crossing('test-writer', 'src/a.js')}`);
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan']);
    });

    it('[AC4] code committing only a file on its own side halts naming the move and no path', () => {
      atCode();
      const before = headSha();
      write('src/a.js', 'a2\n');
      commit('-am', 'own side');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(moved('code', before, headSha()));
      expect(runFile().handbacks.map((h) => h.role)).toEqual(['spec', 'plan', 'test-writer']);
    });

    it('[AC5] code adding a rule to .git/info/exclude that hides a new test file halts naming info/exclude', () => {
      atCode();
      excludeWithRule('tests/hidden.test.js');
      write('tests/hidden.test.js');
      write('src/a.js', 'a2\n');
      const r = handBack('code', codeSay(['src/a.js:M']));
      expect(r.status).toBe(1);
      expect(r.err).toBe(`ORCH_HANDBACK_SURFACE_CROSSED: ${ignoreEdited('code', 'info/exclude')}`);
    });

    it('[AC5] test-writer editing a repository-level core.excludesFile halts naming core.excludesFile', () => {
      atWriter();
      expect(fixtureGit('config', 'core.excludesFile', join(root, '.git', 'cc-ignore')).status).toBe(0);
      write('.git/cc-ignore', 'coverage/\n');
      install('test-writer');
      expect(runFile().build_tree.ignores['core.excludesFile']).toBe(sha('.git/cc-ignore'));
      write('.git/cc-ignore', 'coverage/\nsrc/hidden.js\n');
      write('src/hidden.js');
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(`ORCH_HANDBACK_SURFACE_CROSSED: ${ignoreEdited('test-writer', 'core.excludesFile')}`);
    });

    it('[AC5] a move, an ignore edit and crossed paths are named in that order', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      excludeWithRule('src/hidden.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      write('src/new.js');
      const r = handBack('test-writer', writerDone());
      expect(r.err).toBe(`${moved('test-writer', before, headSha())}; ${ignoreEdited('test-writer', 'info/exclude')}; ${crossing('test-writer', 'src/a.js, src/new.js')}`);
    });

    it('[AC6] with no commit at install, a first commit during the dispatch halts naming the move from no commit', () => {
      driveTo('code', { planText: SPLIT, prep: () => { agents(['test-writer']); write('src/a.js', 'a1\n'); fixtureGit('init', '-q'); } });
      install('test-writer');
      expect(runFile().build_tree.head).toBeNull();
      write('tests/a.test.js');
      fixtureGit('add', 'tests/a.test.js');
      commit('-m', 'first');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(moved('test-writer', 'no commit', headSha()));
    });

    it.each([
      ['no head', (run) => { delete run.build_tree.head; }],
      ['no ignores', (run) => { delete run.build_tree.ignores; }],
      ['a head that is no object name', (run) => { run.build_tree.head = 'HEAD'; }],
      ['an ignores record missing a label', (run) => { delete run.build_tree.ignores['core.excludesFile']; }],
    ])('[AC7] a files fingerprint with %s halts unverified, and resume re-dispatches with a full one', (_name, edit) => {
      atWriter();
      install('test-writer');
      patchRun(edit);
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(UNVERIFIED);
      expect(runFile().handbacks).toHaveLength(2);
      expect(orch(['resume']).status).toBe(0);
      install('test-writer');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it('a HEAD moved and moved back is checked as an unmoved one, with BUG-092\'s message', () => {
      atWriter();
      install('test-writer');
      const before = headSha();
      write('tests/a.test.js');
      write('src/a.js', 'a2\n');
      commit('-am', 'sneak');
      expect(fixtureGit('reset', '-q', '--soft', before).status).toBe(0);
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/a.js'));
    });

    it('a recorded commit git cannot diff against halts unverified', () => {
      atWriter();
      install('test-writer');
      patchRun((run) => { run.build_tree.head = '0'.repeat(40); });
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe('ORCH_HANDBACK_SPLIT_UNVERIFIED: git cannot list the tree (git cannot list the changed files), so test-writer\'s changes cannot be checked against the test surface; resume to re-dispatch it');
    });
  });

  // BUG-097: a link is recorded by its target string and a non-regular file by its type, neither opened; a file over the cap by size and mtime.
  describe('links and non-regular files in the fingerprint [BUG-097]', () => {
    const POSIX_SYMLINK = process.platform !== 'win32' && CAN_SYMLINK;
    // The target string as the platform reads it back, since Windows may spell an absolute target its own way.
    const linkValue = (rel) => `symlink:${createHash('sha256').update(readlinkSync(join(root, rel))).digest('hex')}`;
    const mkfifo = (abs) => expect(spawnSync('mkfifo', [abs]).status).toBe(0);
    const toFifo = (rel) => { rmSync(join(root, rel)); mkfifo(join(root, rel)); };
    const outside = (name, text) => { const abs = join(home, name); writeFileSync(abs, text); return abs; };

    it.skipIf(!CAN_SYMLINK)('[AC1] an untracked link to a file outside the project is recorded by its target string, and an edit of that file is no change', () => {
      atWriter();
      const target = outside('outside.txt', 'secret\n');
      symlinkSync(target, join(root, 'src', 'out-link'));
      install('test-writer');
      const { files } = runFile().build_tree;
      expect(files['src/out-link']).toBe(linkValue('src/out-link'));
      expect(Object.values(files)).not.toContain(createHash('sha256').update('secret\n').digest('hex'));
      writeFileSync(target, 'changed\n');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!CAN_SYMLINK)('[AC1] repointing an untracked link outside the test surface halts naming it', () => {
      atWriter();
      symlinkSync(outside('one.txt', '1\n'), join(root, 'src', 'out-link'));
      install('test-writer');
      rmSync(join(root, 'src', 'out-link'));
      symlinkSync(outside('two.txt', '1\n'), join(root, 'src', 'out-link'));
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/out-link'));
    });

    it.skipIf(!POSIX_SYMLINK)('[AC2] an untracked link to /dev/zero is recorded by its target string, and install and handback return', () => {
      atWriter();
      mkdirSync(join(root, 'tests'), { recursive: true });
      symlinkSync('/dev/zero', join(root, 'tests', 'zero'));
      install('test-writer');
      expect(runFile().build_tree.files['tests/zero']).toBe(linkValue('tests/zero'));
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC3] a link to a FIFO and a tracked file replaced by a FIFO are recorded unopened, and install code and handback code return', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      install('test-writer');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
      const pipe = join(home, 'pipe');
      mkfifo(pipe);
      symlinkSync(pipe, join(root, 'src', 'pipe-link'));
      toFifo('src/stream');
      install('code');
      expect(runFile().build_tree.files).toMatchObject({ 'src/pipe-link': linkValue('src/pipe-link'), 'src/stream': 'special:fifo' });
      write('src/a.js', 'a2\n');
      expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC4] a FIFO and a link outside the test surface left unchanged during test-writer do not halt', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      toFifo('src/stream');
      symlinkSync('a.js', join(root, 'src', 'link'));
      install('test-writer');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
    });

    it.skipIf(!POSIX_SYMLINK)('[AC4] a FIFO and a link outside the test surface created during test-writer halt naming both', () => {
      atWriter({ base: () => write('src/stream', 's\n') });
      install('test-writer');
      toFifo('src/stream');
      symlinkSync('a.js', join(root, 'src', 'link'));
      write('tests/a.test.js');
      const r = handBack('test-writer', writerDone());
      expect(r.status).toBe(1);
      expect(r.err).toBe(crossed('test-writer', 'src/link, src/stream'));
    });

    it('[AC5] a regular file over 64 MiB is recorded by its size and mtime, and a new mtime counts as a change', () => {
      atWriter();
      const big = join(root, 'src', 'big.bin');
      writeFileSync(big, '');
      truncateSync(big, 64 * 1024 * 1024 + 1);
      utimesSync(big, 1700000000, 1700000000);
      install('test-writer');
      const st = statSync(big, { bigint: true });
      expect(runFile().build_tree.files['src/big.bin']).toBe(`large:${st.size}:${st.mtimeNs}`);
      utimesSync(big, 1700000100, 1700000100);
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe(crossed('test-writer', 'src/big.bin'));
    });

    it.skipIf(!POSIX_SYMLINK)('[AC7] a tracked directory replaced by a link elsewhere records its file as absent and the link by its target string', () => {
      atWriter({ base: () => write('lib/b.js', 'b1\n') });
      const elsewhere = join(home, 'elsewhere');
      mkdirSync(elsewhere);
      writeFileSync(join(elsewhere, 'b.js'), 'outside\n');
      rmSync(join(root, 'lib'), { recursive: true });
      symlinkSync(elsewhere, join(root, 'lib'));
      install('test-writer');
      const { files } = runFile().build_tree;
      expect(files).toMatchObject({ lib: linkValue('lib'), 'lib/b.js': 'absent' });
      expect(Object.values(files)).not.toContain(createHash('sha256').update('outside\n').digest('hex'));
    });

    it.skipIf(!CAN_SYMLINK)('[AC8] a symlinked core.excludesFile is hashed by its target, so an edit of the target halts naming core.excludesFile', () => {
      atWriter();
      const target = outside('ignore-target', 'coverage/\n');
      symlinkSync(target, join(root, '.git', 'cc-ignore'));
      expect(fixtureGit('config', 'core.excludesFile', join(root, '.git', 'cc-ignore')).status).toBe(0);
      install('test-writer');
      expect(runFile().build_tree.ignores['core.excludesFile']).toBe(createHash('sha256').update('coverage/\n').digest('hex'));
      writeFileSync(target, 'coverage/\nsrc/hidden.js\n');
      write('src/hidden.js');
      write('tests/a.test.js');
      expect(handBack('test-writer', writerDone()).err).toBe('ORCH_HANDBACK_SURFACE_CROSSED: test-writer changed the ignore file core.excludesFile during its dispatch');
    });

    it('[AC9] reads no fingerprinted path and no ignore file with readFileSync', () => {
      const src = readFileSync(SCRIPT, 'utf8');
      expect(src).not.toMatch(/\bcontentHash\b/);
      for (const name of ['treeFingerprint', 'treeAnchor', 'boundedHash', 'descriptorHash']) {
        const start = src.indexOf(`function ${name}(`);
        expect(start).toBeGreaterThan(-1);
        expect(src.slice(start, src.indexOf('\n}\n', start))).not.toContain('readFileSync');
      }
    });
  });

  // BUG-099: the fingerprint grows with the work tree, so install checks the run file's bound before it writes anything.
  describe('run-file bound at install [BUG-099]', () => {
    const ROOM = 8 * 1024;
    const runSize = () => statSync(join(root, RUN_FILE)).size;
    // Pads the recorded test-writer hand-back's stored SNAP until the run file is `room` bytes under the bound (over it when negative).
    const padRun = (room) => patchRun((run) => {
      const entry = run.handbacks.findLast((h) => h.role === 'test-writer');
      const fill = RUN_FILE_MAX_BYTES - room - Buffer.byteLength(JSON.stringify(run, null, 2) + '\n');
      entry.snap = entry.snap.replace('"pr":""', `"pr":"${'x'.repeat(fill)}"`);
    });
    const generate = (n) => { for (let i = 0; i < n; i++) write(`gen/f${String(i).padStart(3, '0')}.txt`, `${i}\n`); };
    const writerHandedBack = () => { atWriter(); install('test-writer'); write('tests/a.test.js'); expect(handBack('test-writer', writerDone()).status).toBe(0); };
    const FULL = /^ORCH_RUN_FILE_FULL: the run file would be (\d+) bytes with this code install, whose fingerprint lists 202 changed or untracked files, over the 8388608-byte bound that keeps it readable by the hooks; hide generated files behind an ignore rule, then resume, or end, then start$/;

    it('[AC1] install code halts ORCH_RUN_FILE_FULL when its fingerprint would carry the run file past the bound', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      const r = orch(['install', 'code']);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(FULL);
      expect(Number(r.err.match(FULL)[1])).toBeGreaterThan(RUN_FILE_MAX_BYTES);
    });

    it('[AC2] the halted install leaves the run file under the bound, without a fingerprint, and writes no envelope', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      const before = runFile();
      const envelope = envelopeText();
      expect(orch(['install', 'code']).status).toBe(1);
      const after = runFile();
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
      expect(after).not.toHaveProperty('build_tree');
      expect(after.role).toBe(before.role);
      expect(after.handbacks).toEqual(before.handbacks);
      expect(after.halt.code).toBe('ORCH_RUN_FILE_FULL');
      expect(envelopeText()).toBe(envelope);
    });

    it('[AC3] with the same padding and a smaller tree, install code succeeds under the bound', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(20);
      install('code');
      expect(runFile().role).toBe('code');
      expect(Object.keys(runFile().build_tree.files)).toHaveLength(22);
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
    });

    it('[AC4] an install that records no fingerprint halts on a run over the bound with the smaller-plan recovery', () => {
      writerHandedBack();
      install('code');
      write('src/a.js', 'a2\n');
      expect(handBack('code', codeSay(['src/a.js:M'])).status).toBe(0);
      padRun(-1024);
      const before = runFile();
      const envelope = envelopeText();
      const r = orch(['install', 'audit']);
      expect(r.status).toBe(1);
      expect(r.err).toMatch(/^ORCH_RUN_FILE_FULL: the run file would be \d+ bytes with this audit install, over the 8388608-byte bound that keeps it readable by the hooks; end, then start with a smaller plan$/);
      expect(runFile().role).toBe(before.role);
      expect(runFile().handbacks).toEqual(before.handbacks);
      expect(runFile().halt.code).toBe('ORCH_RUN_FILE_FULL');
      expect(envelopeText()).toBe(envelope);
    });

    it('[AC5] after the halt, resume and a reduced tree let the re-dispatch install and record its fingerprint', () => {
      writerHandedBack();
      padRun(ROOM);
      generate(200);
      expect(orch(['install', 'code']).err).toMatch(FULL);
      expect(orch(['resume']).out).toMatch(/after ORCH_RUN_FILE_FULL .*; next: install test-writer/);
      rmSync(join(root, 'gen'), { recursive: true });
      install('test-writer');
      expect(handBack('test-writer', writerDone()).status).toBe(0);
      install('code');
      expect(runFile()).toMatchObject({ role: 'code', build_tree: { role: 'code', files: { [SPEC]: sha(SPEC), 'tests/a.test.js': sha('tests/a.test.js') } } });
    });
  });
});
