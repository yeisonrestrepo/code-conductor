// orchestrate.mjs: resume, known failures in changed files, audit verdict and the write surface. The shared fixture is tests/helpers/orchestrate-fixture.js (FEAT-076).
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

describe('write surface [FEAT-011 AC4]', () => {
  it('declares exactly the four entries the spec enumerates', () => {
    expect(WRITE_SURFACE).toEqual([
      '.claude/memory/orchestrator-run.json',
      '.claude/memory/band-envelope.json',
      '.claude/memory/session-snapshot.json',
      '.conductor/**',
    ]);
  });

  it('[BUG-080][BUG-081][BUG-085][BUG-118] CONTROL_PLANE declares exactly the control-plane entries the specs list', () => {
    expect(orchestrateModule.CONTROL_PLANE).toEqual([
      '.claude/hooks/**', 'project-template/.claude/hooks/**',
      '.opencode/plugin/**', 'project-template/.opencode/plugin/**',
      '.claude/settings.json', '.claude/settings.local.json', '.claude/review-loop.settings.json',
      'project-template/.claude/settings.json', 'project-template/.claude/settings.local.json', 'project-template/.claude/review-loop.settings.json',
      '.claude/memory/bash-scan-allowlist.txt', 'project-template/.claude/memory/bash-scan-allowlist.txt',
      '.claude/agents/**', 'project-template/.claude/agents/**',
      '.claude/commands/**', 'project-template/.claude/commands/**',
      '.claude/skills/**', 'project-template/.claude/skills/**',
      'claude.md', 'claude.local.md', '.claude/claude.md', 'project-template/claude.md',
      'agents.md', 'agents.override.md',
      'scripts/orchestrate.mjs', 'scripts/snap-contract.mjs', 'scripts/ticket.mjs', 'scripts/doc-locations.mjs', 'scripts/security-scan.mjs', 'scripts/docs-sync.mjs', 'scripts/release.mjs', 'scripts/instructions-file.mjs',
      '.claude/scripts/**',
      'scripts/child-process.mjs', 'scripts/session-env.mjs',
      '.git/**', '.husky/**', '.githooks/**', '.mcp.json', 'opencode.json', 'opencode.jsonc',
      '.claude/flow-status.mjs', 'project-template/.claude/flow-status.mjs', '.claude/release-profile.json',
      '.github/workflows/**', '.github/actions/**',
      'package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc',
      '.pre-commit-config.yaml',
      'lefthook.yml', 'lefthook.yaml', 'lefthook.json', 'lefthook.toml', '.lefthook.yml', '.lefthook.yaml', '.lefthook.json', '.lefthook.toml',
      'lefthook-local.yml', 'lefthook-local.yaml', 'lefthook-local.json', 'lefthook-local.toml',
      '.lefthook-local.yml', '.lefthook-local.yaml', '.lefthook-local.json', '.lefthook-local.toml',
      '.lefthook/**', '.lefthook-local/**', '.overcommit.yml',
      '.simple-git-hooks.json', '.simple-git-hooks.js', '.simple-git-hooks.cjs', '.simple-git-hooks.mjs',
      'simple-git-hooks.json', 'simple-git-hooks.js', 'simple-git-hooks.cjs', 'simple-git-hooks.mjs',
      '.huskyrc', '.huskyrc.json', '.huskyrc.yaml', '.huskyrc.yml', '.huskyrc.js', '.huskyrc.cjs', 'husky.config.js', 'husky.config.cjs',
      '.lintstagedrc', '.lintstagedrc.json', '.lintstagedrc.yaml', '.lintstagedrc.yml', '.lintstagedrc.js', '.lintstagedrc.cjs', '.lintstagedrc.mjs',
      'lint-staged.config.js', 'lint-staged.config.cjs', 'lint-staged.config.mjs',
      '.vscode/**', '.idea/**', '.zed/**', '.devcontainer/**', '.devcontainer.json', '.gitpod.yml',
      '.yarnrc', '.yarnrc.yml', 'yarn.lock', '.yarn/**', '.pnp.cjs', '.pnp.loader.mjs',
      'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.pnpmfile.cjs',
      'bunfig.toml', 'bun.lock', 'bun.lockb',
      'deno.json', 'deno.jsonc', 'deno.lock',
      'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'pipfile.lock',
      'poetry.lock', 'poetry.toml', 'uv.lock', 'uv.toml', 'pdm.lock',
      'gemfile', 'gemfile.lock', 'gems.rb', 'gems.locked', '.bundle/**',
      'composer.json', 'composer.lock',
      'cargo.toml', 'cargo.lock', '.cargo/**', 'rust-toolchain', 'rust-toolchain.toml', 'build.rs',
      'go.mod', 'go.work',
      '.mvn/**', 'mvnw', 'mvnw.cmd', 'pom.xml', 'gradle/**', 'gradlew', 'gradlew.bat', 'gradle.properties',
      'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts',
      'nuget.config', 'packages.lock.json', 'global.json', 'directory.build.props', 'directory.build.targets', 'directory.packages.props',
      '.gitlab-ci.yml', '.circleci/**', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.travis.yml', 'jenkinsfile',
      'bitbucket-pipelines.yml', '.buildkite/**', '.drone.yml', '.woodpecker.yml', '.woodpecker.yaml', '.woodpecker/**',
      'appveyor.yml', '.appveyor.yml', '.gitea/workflows/**', '.forgejo/workflows/**', '.cirrus.yml', '.cirrus.star', '.semaphore/**',
    ]);
  });

  it('[BUG-082][BUG-085][BUG-118] CONTROL_PLANE_NAMES declares exactly the file names that reach the control plane at any depth', () => {
    expect(orchestrateModule.CONTROL_PLANE_NAMES).toEqual([
        'claude.md', 'claude.local.md', 'agents.md', 'agents.override.md', 'package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc',
        '.yarnrc', '.yarnrc.yml', 'yarn.lock', '.pnp.cjs', '.pnp.loader.mjs',
        'pnpm-workspace.yaml', 'pnpm-lock.yaml', '.pnpmfile.cjs',
        'bunfig.toml', 'bun.lock', 'bun.lockb',
        'deno.json', 'deno.jsonc', 'deno.lock',
        'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pipfile', 'pipfile.lock',
        'poetry.lock', 'poetry.toml', 'uv.lock', 'uv.toml', 'pdm.lock',
        'gemfile', 'gemfile.lock', 'gems.rb', 'gems.locked',
        'composer.json', 'composer.lock',
        'cargo.toml', 'cargo.lock', 'rust-toolchain', 'rust-toolchain.toml', 'build.rs',
        'go.mod', 'go.work',
        'mvnw', 'mvnw.cmd', 'pom.xml', 'gradlew', 'gradlew.bat', 'gradle.properties',
        'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts',
        'nuget.config', 'packages.lock.json', 'global.json', 'directory.build.props', 'directory.build.targets', 'directory.packages.props',
    ]);
  });
});

describe('audit verdict [FEAT-060]', () => {
  const minor = ['- [minor] src/a.js:3 — a nit', '- [minor] src/b.js:4 — another nit'];
  const severe = ['- [blocker] src/a.js:10 — breaks AC1', '- [major] src/b.js:2 — misses an edge'];
  const noCode = (code) => (text) => { try { parseVerdict(text); } catch (e) { return e.code === code; } return false; };

  it.each([
    ['APPROVE with no findings', auditReport('VERDICT: APPROVE'), 'APPROVE', 0, []],
    ['APPROVE with only minor findings', auditReport('VERDICT: APPROVE', minor), 'APPROVE', 0, []],
    ['RETURN with a blocker and a major', auditReport('VERDICT: RETURN', severe), 'RETURN', 2, ['src/a.js', 'src/b.js']],
    ['ESCALATE with no findings', auditReport('VERDICT: ESCALATE'), 'ESCALATE', 0, []],
    ['ESCALATE with a major finding', auditReport('VERDICT: ESCALATE', ['- [major] src/a.js:1 — needs a new dependency']), 'ESCALATE', 1, ['src/a.js']],
    ['a CRLF report', auditReport('VERDICT: APPROVE').replace(/\n/g, '\r\n'), 'APPROVE', 0, []],
    ['blank lines between the verdict and SNAP_HANDBACK', ['Done.', 'VERDICT: APPROVE', '', '', handbackLine('audit', 'build_executed'), ''].join('\n'), 'APPROVE', 0, []],
    ['prose that names the verdict mid-line', auditReport('VERDICT: APPROVE', ['The verdict depends on the plan.']), 'APPROVE', 0, []],
  ])('parseVerdict accepts %s', (_name, text, verdict, blockers, paths) => {
    expect(parseVerdict(text)).toEqual({ verdict, blockers, paths });
  });

  const between = ['Done.', 'VERDICT: RETURN', '- [blocker] src/a.js:10 — x', handbackLine('audit', 'build_executed'), ''].join('\n');
  const after = ['Done.', handbackLine('audit', 'build_executed'), 'VERDICT: APPROVE', ''].join('\n');
  it.each([
    ['no verdict line', auditReport(null), 'ORCH_VERDICT_MISSING'],
    ['only prose naming the verdict mid-line', auditReport(null, ['The verdict depends on the plan.']), 'ORCH_VERDICT_MISSING'],
    ['two VERDICT lines', auditReport('VERDICT: APPROVE', ['VERDICT: APPROVE']), 'ORCH_VERDICT_INVALID', 'found 2'],
    ['Verdict: approve', auditReport('Verdict: approve'), 'ORCH_VERDICT_INVALID'],
    ['VERDICT:APPROVE with a trailing space', auditReport('VERDICT:APPROVE '), 'ORCH_VERDICT_INVALID'],
    ['VERDICT: APPROVED', auditReport('VERDICT: APPROVED'), 'ORCH_VERDICT_INVALID'],
    ['the template copied', auditReport('VERDICT: APPROVE | RETURN | ESCALATE'), 'ORCH_VERDICT_INVALID'],
    ['a finding line between the verdict and SNAP_HANDBACK', between, 'ORCH_VERDICT_INVALID', 'immediately precede'],
    ['the verdict after SNAP_HANDBACK', after, 'ORCH_VERDICT_INVALID', 'immediately precede'],
    ['APPROVE with a blocker', auditReport('VERDICT: APPROVE', ['- [blocker] src/a.js:1 — x']), 'ORCH_VERDICT_INCONSISTENT'],
    ['APPROVE with a major', auditReport('VERDICT: APPROVE', ['- [major] src/a.js:1 — x']), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN with only minor findings', auditReport('VERDICT: RETURN', minor), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN with no findings', auditReport('VERDICT: RETURN'), 'ORCH_VERDICT_INCONSISTENT'],
    ['RETURN whose only blocker carries no file:line', auditReport('VERDICT: RETURN', ['- [blocker] the whole design — x']), 'ORCH_VERDICT_INCONSISTENT'],
  ])('parseVerdict halts %s with %s', (_name, text, code, fragment) => {
    expect(noCode(code)(text)).toBe(true);
    if (fragment) expect(() => parseVerdict(text)).toThrow(fragment);
  });

  it('parseVerdict quotes a malformed line capped at 120 characters', () => {
    const line = `VERDICT: ${'X'.repeat(300)}`;
    let halt;
    try { parseVerdict(auditReport(line)); } catch (e) { halt = e; }
    expect(halt).toBeInstanceOf(Halt);
    expect(halt.reason).toContain(JSON.stringify(line.slice(0, 120)));
    expect(halt.reason).not.toContain(line.slice(0, 121));
  });

  it('[FEAT-059] parseVerdict names the role in ORCH_VERDICT_MISSING and keeps the audit text by default', () => {
    expect(() => parseVerdict(auditReport(null))).toThrow('ORCH_VERDICT_MISSING: the audit report has no VERDICT: APPROVE | RETURN | ESCALATE line');
    expect(() => parseVerdict(auditReport(null), 'security')).toThrow('ORCH_VERDICT_MISSING: the security report has no VERDICT: APPROVE | RETURN | ESCALATE line');
  });

  it('APPROVE with minor findings records the verdict and lets qa forward verify_pass', () => {
    driveTo('audit', { seat: true });
    expect(orch(['install', 'audit']).status).toBe(0);
    expect(orch(['handback', 'audit'], { input: auditReport('VERDICT: APPROVE', ['- [minor] src/a.js:3 — nit']) }).status).toBe(0);
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: 'APPROVE' });
    expect(securityPass().status).toBe(0);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(orch(['handback', 'qa'], { input: say('qa', 'verify_pass') }).status).toBe(0);
    expect(runFile().gate).toBe('verify_pass');
  });

  it.each([
    ['VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1'], 'ORCH_AUDIT_RETURN', ['--audit-rounds', '0']],
    ['VERDICT: ESCALATE', [], 'ORCH_AUDIT_ESCALATE', []],
  ])('a valid %s halts %s after recording the audit entry, and install qa is refused', (line, findings, code, start) => {
    driveTo('audit', { start });
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input: auditReport(line, findings) });
    expect(r.status).toBe(1);
    expect(r.err).toMatch(new RegExp(`^${code}: `));
    expect(r.err).toContain('.conductor/handback/audit-1.txt');
    expect(runFile().handbacks.at(-1)).toMatchObject({ role: 'audit', verdict: line.slice('VERDICT: '.length) });
    expect(runFile().halt.code).toBe(code);
    expect(orch(['install', 'qa']).status).toBe(2);
  });

  it.each([
    ['ORCH_VERDICT_MISSING', auditReport(null)],
    ['ORCH_VERDICT_INVALID', auditReport('VERDICT: approved')],
    ['ORCH_VERDICT_INVALID', auditReport('VERDICT: APPROVE', ['VERDICT: APPROVE'])],
    ['ORCH_VERDICT_INVALID', ['Done.', 'VERDICT: RETURN', '- [blocker] src/a.js:10 — x', handbackLine('audit', 'build_executed'), ''].join('\n')],
    ['ORCH_VERDICT_INCONSISTENT', auditReport('VERDICT: APPROVE', ['- [major] src/a.js:1 — x'])],
  ])('handback audit halts %s through the CLI, recording no audit entry', (code, input) => {
    driveTo('audit');
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input });
    expect(r.status).toBe(1);
    expect(r.err.startsWith(code)).toBe(true);
    expect(runFile().halt.code).toBe(code);
    expect(runFile().handbacks.some((h) => h.role === 'audit')).toBe(false);
  });

  it('the existing hand-back checks run first: a wrong gate with no verdict halts ORCH_GATE_UNEARNED', () => {
    driveTo('audit');
    orch(['install', 'audit']);
    const r = orch(['handback', 'audit'], { input: `Done.\n${handbackLine('audit', 'verify_pass')}\n` });
    expect(r.status).toBe(1);
    expect(r.err).toContain('ORCH_GATE_UNEARNED');
  });

  const withAudit = (verdict) => ({ ...blank, gate: 'build_executed', handbacks: [{ role: 'audit', ...(verdict ? { verdict } : {}) }] });
  it.each(['RETURN', 'ESCALATE', undefined])('recordHandback refuses qa verify_pass after an audit verdict of %s', (v) => {
    expect(() => recordHandback(withAudit(v), 'qa', 'verify_pass')).toThrow('ORCH_GATE_WITHHELD');
  });

  it('recordHandback forwards qa verify_pass after APPROVE', () => {
    expect(recordHandback(withAudit('APPROVE'), 'qa', 'verify_pass').gate).toBe('verify_pass');
  });

  it('recordHandback writes a verdict on the entry only when given one', () => {
    const run = { ...blank, gate: 'build_executed' };
    expect(recordHandback(run, 'audit', 'build_executed', 'RETURN').handbacks.at(-1).verdict).toBe('RETURN');
    expect(recordHandback(run, 'audit', 'build_executed').handbacks.at(-1)).not.toHaveProperty('verdict');
  });

  it('isValidRun accepts audit entries with and without a verdict', () => {
    driveTo('qa');
    const run = runFile();
    expect(isValidRun(run)).toBe(true);
    delete run.handbacks.find((h) => h.role === 'audit').verdict;
    expect(isValidRun(run)).toBe(true);
  });
});

describe('resume verb [FEAT-055]', () => {
  const THREE_TASKS = `# Demo Plan\n\n${task(1, ['src/a.js'])}\n${task(2, ['src/b.js'])}\n${task(3, ['src/c.js'])}\n## Test List\n`;
  const gitRoot = () => { fixtureGit('init', '-q'); fixtureCommit(); };
  const head = () => fixtureGit('rev-parse', 'HEAD').stdout.trim();
  const snapOf = (line) => line.slice('SNAP_HANDBACK '.length);
  const anchoredSay = (c) => `Done.\nObservation: fine.\n${handbackLine('code', 'build_executed', { sys: { c } })}\n`;
  // A task hand-back as the contract asks: sys.c is the c of the envelope the agent was dispatched with.
  const codePass = () => { expect(orch(['install', 'code']).status).toBe(0); return orch(['handback', 'code'], { input: anchoredSay(envelope().sys.c) }); };
  function built(done, { planText = THREE_TASKS, start = [] } = {}) {
    driveTo('code', { planText, start, prep: gitRoot });
    for (let i = 0; i < done; i++) expect(codePass().status).toBe(0);
  }
  // A halt with role null that lands on no entry; the agents come back so the resumed run can dispatch.
  const haltAgentMissing = () => {
    rmSync(join(root, '.claude', 'agents', 'code.md'));
    expect(orch(['install', 'code']).err).toMatch(/^ORCH_AGENT_MISSING: /);
    agents();
  };
  const haltInvalid = () => expect(orch(['handback', 'code'], { input: 'Done.\nSNAP_HANDBACK {"v":3}\n' }).err).toMatch(/^ORCH_HANDBACK_INVALID: /);
  const editRun = (edit) => { const run = runFile(); edit(run); runFileText(JSON.stringify(run, null, 2) + '\n'); };
  // A real commit object that HEAD no longer descends from.
  const droppedCommit = () => { fixtureGit('commit', '-q', '--allow-empty', '-m', 'dropped'); const c = head(); fixtureGit('reset', '-q', 'HEAD~1'); return c; };
  const runBytes = () => (existsSync(join(root, RUN_FILE)) ? readFileSync(join(root, RUN_FILE), 'utf8') : null);
  const resumed = (code, gate, kept, dropped, next) => `run FEAT-011 resumed after ${code} from ${gate}: kept ${kept} record(s), dropped ${dropped}; next: ${next}`;
  const roles = () => runFile().handbacks.map((h) => (h.task ? `${h.role}:${h.task}` : h.role));

  it('RS1 approve records HEAD as each approval\'s commit in a git repository', () => {
    driveTo('code', { prep: gitRoot });
    expect(head()).toMatch(/^[0-9a-f]{40}$/);
    expect(runFile().approvals.spec.commit).toBe(head());
    expect(runFile().approvals.plan.commit).toBe(head());
  });

  it('RS2 approve records a null commit outside a git repository', () => {
    driveTo('code');
    expect(runFile().approvals.spec.commit).toBeNull();
    expect(runFile().approvals.plan.commit).toBeNull();
  });

  it('RS3 handback stores the validated SNAP line verbatim as snap', () => {
    driveTo('code');
    expect(runFile().handbacks[0].snap).toBe(snapOf(handbackLine('spec', 'boundary_routed', { scope: ['docs/specs/**'] })));
    expect(runFile().handbacks[1].snap).toBe(snapOf(handbackLine('plan', 'boundary_routed', { scope: ['docs/plans/**'] })));
    orch(['install', 'code']);
    orch(['handback', 'code'], { input: say('code', 'build_executed') });
    expect(runFile().handbacks[2].snap).toBe(snapOf(handbackLine('code', 'build_executed')));
  });

  it('RS3b an oversized but otherwise valid SNAP halts and is not written into the run file', () => {
    driveTo('code');
    orch(['install', 'code']);
    const big = handbackLine('code', 'build_executed').replace('"pr":""', `"pr":"${'x'.repeat(70 * 1024)}"`);
    expect(big).toContain('xxxx');
    const r = orch(['handback', 'code'], { input: `Done.\n${big}\n` });
    expect(r.err).toMatch(/^ORCH_HANDBACK_INVALID: .*larger than 65536 bytes/);
    const run = runFile();
    expect(run.handbacks.some((h) => h.role === 'code' && h.snap)).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(run))).toBeLessThan(64 * 1024);
  });

  // BUG-079: the hooks' read cap on the run file, and a code SNAP at the 64 KiB cap whose pr is all \" pairs, so its escaped stored copy is about twice that.
  const HOOK_READ_CAP = 10485760;
  const MANY_TASKS = `# Demo Plan\n\n${Array.from({ length: 80 }, (_, i) => task(i + 1, [`src/t${i + 1}.js`])).join('\n')}\n## Test List\n`;
  const runSize = () => statSync(join(root, RUN_FILE)).size;
  function maxSay() {
    const line = handbackLine('code', 'build_executed');
    const room = 64 * 1024 - Buffer.byteLength(snapOf(line));
    return `Done.\n${line.replace('"pr":""', `"pr":"${'\\"'.repeat(Math.floor(room / 2))}"`)}\n`;
  }
  const maxPass = () => { expect(orch(['install', 'code']).status).toBe(0); return orch(['handback', 'code'], { input: maxSay() }); };
  // One real max-size hand-back, then copies of it seeded up to one entry below the bound, so the last ones run through the verb.
  function nearBound() {
    driveTo('code', { planText: MANY_TASKS });
    expect(maxPass().status).toBe(0);
    const entry = runFile().handbacks.at(-1);
    expect(Buffer.byteLength(JSON.stringify(entry.snap))).toBeGreaterThan(120 * 1024);
    const entryBytes = Buffer.byteLength(JSON.stringify(entry, null, 2)) + 8;
    const seeded = Math.floor((RUN_FILE_MAX_BYTES - runSize()) / entryBytes) - 1;
    editRun((run) => {
      const ids = run.tasks.ids.slice(run.tasks.done, run.tasks.done + seeded);
      run.handbacks.push(...ids.map((task) => ({ ...entry, task })));
      run.tasks.done += seeded;
    });
  }

  it('RS3c[BUG-079 AC1] many max-size hand-backs keep the run file under the hooks\' cap until one halts ORCH_RUN_FILE_FULL', () => {
    nearBound();
    let last;
    let accepted = 0;
    for (let i = 0; i < 5; i++) {
      last = maxPass();
      expect(runSize()).toBeLessThanOrEqual(RUN_FILE_MAX_BYTES);
      expect(runSize()).toBeLessThan(HOOK_READ_CAP);
      if (last.status !== 0) break;
      accepted++;
    }
    expect(accepted).toBeGreaterThanOrEqual(1);
    expect(last.status).toBe(1);
    expect(last.err).toMatch(/^ORCH_RUN_FILE_FULL: /);
  });

  it('RS3d[BUG-079 AC2] the halting hand-back is not recorded and the halt names the size, the bound and the recovery', () => {
    nearBound();
    let before;
    let last;
    for (let i = 0; i < 5; i++) {
      before = runFile().handbacks;
      last = maxPass();
      if (last.status !== 0) break;
    }
    expect(last.status).toBe(1);
    expect(runFile().halt.code).toBe('ORCH_RUN_FILE_FULL');
    expect(last.err).toMatch(/^ORCH_RUN_FILE_FULL: the run file would be \d+ bytes with this code hand-back, over the 8388608-byte bound that keeps it readable by the hooks; end, then start with a smaller plan$/);
    expect(Number(last.err.match(/would be (\d+) bytes/)[1])).toBeGreaterThan(RUN_FILE_MAX_BYTES);
    expect(runFile().handbacks).toEqual(before);
    expect(runSize()).toBeLessThanOrEqual(HOOK_READ_CAP);
  });

  it('RS3e[BUG-079 AC4] the run file bound sits at least 1 MiB below both hooks\' read cap', () => {
    for (const hook of ['.claude/hooks/pre-tool-use.mjs', 'project-template/.claude/hooks/pre-tool-use.mjs']) {
      const cap = Number(readFileSync(join(REPO_ROOT, hook), 'utf8').match(/^const BAND_ENVELOPE_MAX_BYTES = (\d+);$/m)[1]);
      expect(RUN_FILE_MAX_BYTES).toBeLessThanOrEqual(cap - 1024 * 1024);
    }
  });

  // Entry acceptance criteria.
  it('RS4[AC1] a conflict on task 2 of 3 keeps both approvals and re-dispatches task 2', () => {
    built(2);
    expect(orch(['handback', 'code'], { input: anchoredSay(head()) }).err).toMatch(/^ORCH_HANDBACK_CONFLICT: /);
    const approvals = JSON.stringify(runFile().approvals);
    const r = orch(['resume']);
    expect(r).toEqual({ status: 0, out: resumed('ORCH_HANDBACK_CONFLICT', 'define_approved', 5, 1, 'install code (task 2 of 3)'), err: '' });
    expect(JSON.stringify(runFile().approvals)).toBe(approvals);
    expect(runFile()).toMatchObject({ halt: null, role: null, gate: 'define_approved', tasks: { done: 1 } });
    expect(roles()).toEqual(['spec', 'plan', 'code:Task 1']);
    expect(JSON.parse(orch(['install', 'code', '--check']).out).ops.scope).toEqual(['src/b.js', PLAN]);
  });

  it('RS5 [AC1] a halt with code dispatched on task 2 keeps both approvals and re-dispatches task 2', () => {
    built(1);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    expect(runFile().role).toBe('code');
    expect(orch(['resume']).out).toBe(resumed('ORCH_HANDBACK_INVALID', 'define_approved', 5, 0, 'install code (task 2 of 3)'));
    expect(runFile()).toMatchObject({ halt: null, role: null, tasks: { done: 1 } });
    expect(JSON.parse(orch(['install', 'code', '--check']).out).ops.scope).toEqual(['src/b.js', PLAN]);
  });

  it.each([
    ['spec', 'install plan', 'boundary_routed', 2],
    ['plan', 'install code (task 1 of 2)', 'define_approved', 4],
  ])('RS6 [AC1] a conflict on the approved %s keeps its entry and continues with %s', (kind, next, gate, kept) => {
    driveTo(kind === 'spec' ? 'plan' : 'code', { prep: gitRoot });
    expect(orch(['handback', kind], { input: say(kind, 'boundary_routed') }).err).toMatch(/^ORCH_HANDBACK_CONFLICT: /);
    const approvals = JSON.stringify(runFile().approvals);
    expect(orch(['resume']).out).toBe(resumed('ORCH_HANDBACK_CONFLICT', gate, kept, 0, next));
    expect(runFile().gate).toBe(gate);
    expect(roles().at(-1)).toBe(kind);
    expect(JSON.stringify(runFile().approvals)).toBe(approvals);
    expect(orch(['install', kind === 'spec' ? 'plan' : 'code', '--check']).status).toBe(0);
  });

  it.each([
    ['spec', () => writeFileSync(join(root, SPEC), '# Demo spec, revised\n')],
    ['plan', () => plan(THREE_TASKS.replace('thing 2', 'thing two'))],
  ])('RS7 [AC2] an edited approved %s refuses ORCH_APPROVED_DOC_CHANGED and writes nothing', (kind, edit) => {
    built(1);
    haltAgentMissing();
    edit();
    const before = runBytes();
    const env = envelopeText();
    const r = orch(['resume']);
    expect(r.status).toBe(2);
    expect(r.err).toMatch(new RegExp(`^orchestrate: ORCH_APPROVED_DOC_CHANGED: ${kind} `));
    expect(r.err.endsWith('; recover with end, then start')).toBe(true);
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  it('RS8 [AC2] a ticked plan checkbox is not a change: the resume succeeds', () => {
    built(1);
    haltAgentMissing();
    plan(THREE_TASKS.replace('- [ ] **Step 1', '- [X] **Step 1'));
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().halt).toBeNull();
  });

  it('RS9 [AC3] start in the run\'s own session still refuses ORCH_RUN_ACTIVE on a halted run', () => {
    built(1);
    haltAgentMissing();
    const before = runBytes();
    expect(orch(['start', 'FEAT-011'])).toMatchObject({ status: 1, err: 'ORCH_RUN_ACTIVE: run FEAT-011 is live in this session; end it first' });
    expect(runBytes()).toBe(before);
  });

  it('RS10 [AC3] end on a resumed and re-halted run prints the record and removes every run file', () => {
    built(1);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    mkdirSync(join(root, HANDBACK_DIR), { recursive: true });
    writeFileSync(join(root, HANDBACK_DIR, 'code-2.txt'), 'x');
    mkdirSync(join(root, REVIEW_DIR), { recursive: true });
    writeFileSync(join(root, REVIEW_DIR, 'spec-1.md'), 'x');
    const r = orch(['end']);
    expect(r.status).toBe(0);
    const record = JSON.parse(r.out);
    expect(record).toMatchObject({ item: 'FEAT-011', halt: { code: 'ORCH_HANDBACK_INVALID' } });
    expect(record.resumes).toHaveLength(1);
    expect(record.resumes[0].halt.code).toBe('ORCH_AGENT_MISSING');
    for (const f of [RUN_FILE, ENVELOPE_FILE, HANDBACK_DIR, REVIEW_DIR]) expect(existsSync(join(root, f))).toBe(false);
  });

  // Issue #185's validation.
  it.each([
    ['a corrupted snap on task 2', 3, (h) => { h.snap = '{"v":3}'; }, 1, 5, 1, 'install code (task 2 of 3)'],
    ['a corrupted snap on task 1', 2, (h) => { h.snap = '{"v":3}'; }, 0, 4, 2, 'install code (task 1 of 3)'],
    ['a task entry with no snap (written before FEAT-055)', 3, (h) => { delete h.snap; }, 1, 5, 1, 'install code (task 2 of 3)'],
  ])('RS11 [AC4] %s cuts the sequence there', (_, index, edit, done, kept, dropped, next) => {
    built(2);
    haltAgentMissing();
    editRun((run) => edit(run.handbacks[index]));
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', kept, dropped, next));
    expect(runFile().tasks.done).toBe(done);
    expect(runFile().resumes[0]).toMatchObject({ kept, dropped });
  });

  it.each([
    ['a stored scope of ["**"]', (env) => ({ ...env, ops: { ...env.ops, scope: ['**'] } })],
    ['a stored ops.f path outside the task', (env) => ({ ...env, ops: { ...env.ops, f: ['../x:M'] } })],
  ])('RS21 [BUG-075 AC12] %s on task 2 cuts the sequence there', (_, edit) => {
    built(2);
    haltAgentMissing();
    editRun((run) => { run.handbacks[3].snap = JSON.stringify(edit(JSON.parse(run.handbacks[3].snap))); });
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 5, 1, 'install code (task 2 of 3)'));
    expect(runFile().tasks.done).toBe(1);
  });

  it('RS12 [AC5] a task entry whose sys.c HEAD does not descend from is cut', () => {
    built(0);
    expect(orch(['install', 'code']).status).toBe(0);
    const c = droppedCommit();
    expect(orch(['handback', 'code'], { input: anchoredSay(c) }).status).toBe(0);
    haltAgentMissing();
    expect(orch(['resume']).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 4, 1, 'install code (task 1 of 3)'));
    expect(runFile().tasks.done).toBe(0);
  });

  it('RS13 [AC5] a task entry whose sys.c is the c of the envelope install code wrote is kept', () => {
    built(0);
    expect(orch(['install', 'code']).status).toBe(0);
    const c = envelope().sys.c;
    expect(c).toBe(head());
    expect(orch(['handback', 'code'], { input: anchoredSay(c) }).status).toBe(0);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().tasks.done).toBe(1);
    expect(JSON.parse(runFile().handbacks[2].snap).sys.c).toBe(c);
  });

  it('RS14 [AC5] HEAD reset to before the plan approval\'s commit refuses ORCH_RESUME_HISTORY_REWRITTEN', () => {
    driveTo('plan', { prep: gitRoot });
    const base = head();
    fixtureGit('commit', '-q', '--allow-empty', '-m', 'later');
    const later = head();
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).status).toBe(0);
    expect(runFile().approvals.plan.commit).toBe(later);
    haltAgentMissing();
    fixtureGit('reset', '-q', 'HEAD~1');
    const before = runBytes();
    const env = envelopeText();
    expect(orch(['resume'])).toMatchObject({
      status: 2,
      err: `orchestrate: ORCH_RESUME_HISTORY_REWRITTEN: HEAD ${base} does not descend from the plan approval's commit ${later}; recover with end, then start`,
    });
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  // Anything after the gate is redone.
  it('RS15 [AC6] a Verify halt keeps every task, drops every audit and fix entry, and redoes Verify', () => {
    built(2, { planText: TWO_TASKS, start: ['--audit-rounds', '1'] });
    const returned = auditReport('VERDICT: RETURN', ['- [blocker] src/a.js:10 — breaks AC1']);
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: returned }).status).toBe(0);
    orch(['install', 'code']);
    expect(orch(['handback', 'code'], { input: say('code', 'build_executed') }).status).toBe(0);
    orch(['install', 'audit']);
    expect(orch(['handback', 'audit'], { input: returned }).err).toMatch(/^ORCH_AUDIT_RETURN: /);
    expect(orch(['resume']).out).toBe(resumed('ORCH_AUDIT_RETURN', 'build_executed', 6, 3, 'install audit'));
    expect(runFile()).toMatchObject({ gate: 'build_executed', tasks: { done: 2 } });
    expect(roles()).toEqual(['spec', 'plan', 'code:Task 1', 'code:Task 2']);
    expect(orch(['install', 'audit', '--check']).status).toBe(0);
  });

  it('RS16 [AC6] a Define halt after the spec approval drops the plan entry and its loop and redoes the plan', () => {
    driveTo('plan', { prep: gitRoot });
    plan('# Plan\n\nNo tasks here.\n');
    orch(['install', 'plan']);
    orch(['handback', 'plan'], { input: say('plan', 'boundary_routed') });
    skipLoop('plan');
    expect(orch(approveArgs('plan')).err).toMatch(/^ORCH_EMPTY_SCOPE: /);
    expect(orch(['resume']).out).toBe(resumed('ORCH_EMPTY_SCOPE', 'boundary_routed', 2, 1, 'install plan'));
    expect(runFile()).toMatchObject({ gate: 'boundary_routed', approvals: { plan: null } });
    expect(roles()).toEqual(['spec']);
    expect(Object.keys(runFile().review)).toEqual(['spec']);
    expect(orch(['install', 'plan', '--check']).status).toBe(0);
  });

  // Refusals write nothing.
  it.each([
    ['an argument after resume', () => {}, ['resume', 'now'], 'sess-1', 'orchestrate: usage: orchestrate.mjs resume'],
    ['ORCH_RESUME_NO_RUN with no run file', () => rmSync(join(root, RUN_FILE)), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_RUN: '],
    ['ORCH_RESUME_NO_RUN with an invalid run file', () => runFileText('{"v":1}\n'), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_RUN: '],
    ['ORCH_RESUME_NOT_HALTED', () => editRun((r) => { r.halt = null; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_NOT_HALTED: run FEAT-011 is not halted; continue with install code'],
    ['ORCH_NO_SESSION_ID with no id', () => {}, ['resume'], null, 'orchestrate: ORCH_NO_SESSION_ID: '],
    ['ORCH_NO_SESSION_ID with an empty id', () => {}, ['resume'], '', 'orchestrate: ORCH_NO_SESSION_ID: '],
    ['ORCH_RESUME_NO_GATE', () => editRun((r) => { r.approvals = { spec: null, plan: null }; }), ['resume'], 'sess-1', 'orchestrate: ORCH_RESUME_NO_GATE: '],
    ['ORCH_APPROVAL_UNHASHED', () => editRun((r) => { delete r.approvals.spec.sha256; }), ['resume'], 'sess-1', 'orchestrate: ORCH_APPROVAL_UNHASHED: '],
    ['ORCH_RESUME_UNANCHORED with no commit', () => editRun((r) => { delete r.approvals.plan.commit; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the plan approval records no commit'],
    ['ORCH_RESUME_UNANCHORED with a null commit', () => editRun((r) => { r.approvals.spec.commit = null; }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the spec approval records a null commit'],
    ['ORCH_RESUME_UNANCHORED when git cannot answer', () => editRun((r) => { r.approvals.plan.commit = 'f'.repeat(40); }), ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_UNANCHORED: the plan approval commit '],
    ['ORCH_APPROVED_DOC_CHANGED', () => writeFileSync(join(root, SPEC), '# Changed\n'), ['resume'], 'sess-1', 'orchestrate: ORCH_APPROVED_DOC_CHANGED: spec '],
    ['ORCH_RESUME_HISTORY_REWRITTEN', () => { const c = droppedCommit(); editRun((r) => { r.approvals.plan.commit = c; }); }, ['resume'], 'sess-1',
      'orchestrate: ORCH_RESUME_HISTORY_REWRITTEN: '],
  ])('RS17 [AC7] %s refuses with exit 2 and writes nothing', (_, setup, args, sid, prefix) => {
    built(1);
    haltAgentMissing();
    setup();
    const before = runBytes();
    const env = envelopeText();
    const r = orch(args, { sid });
    expect(r.status).toBe(2);
    expect(r.err.startsWith(prefix)).toBe(true);
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  it('[#538] resume refuses two different ids with exit 2 and writes nothing', () => {
    built(1);
    haltAgentMissing();
    const before = runBytes();
    const env = envelopeText();
    const r = orch(['resume'], { sid: 'sess-1', env: { CODEX_SESSION_ID: 'codex-1' } });
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^orchestrate: ORCH_SESSION_ID_CONFLICT: /);
    expect(runBytes()).toBe(before);
    expect(envelopeText()).toBe(env);
  });

  it.each([
    ['only the Claude Code id', 'sess-1', {}, 'sess-1'],
    ['only the Codex id', null, { CODEX_SESSION_ID: 'codex-1' }, 'codex-1'],
    ['[FEAT-099] only the Antigravity id', null, { ANTIGRAVITY_ROOT_CONVERSATION_ID: 'ag-2' }, 'ag-2'],
    ['equal ids', 'same', { CODEX_SESSION_ID: 'same' }, 'same'],
    ['an empty Codex id', 'sess-1', { CODEX_SESSION_ID: '' }, 'sess-1'],
    ['an empty Claude Code id', '', { CODEX_SESSION_ID: 'codex-1' }, 'codex-1'],
  ])('[#538] resume binds the run with %s', (_, sid, env, bound) => {
    built(1);
    haltAgentMissing();
    const r = orch(['resume'], { sid, env });
    expect([r.status, r.err]).toEqual([0, '']);
    expect(runFile().session_id).toBe(bound);
  });

  // The record.
  it('RS18 [AC8] a resume records itself, binds the caller\'s session and removes the envelope', () => {
    built(1);
    haltAgentMissing();
    const halt = runFile().halt;
    expect(orch(['resume'], { sid: 'sess-2' }).out).toBe(resumed('ORCH_AGENT_MISSING', 'define_approved', 5, 0, 'install code (task 2 of 3)'));
    expect(runFile().session_id).toBe('sess-2');
    expect(runFile().resumes).toEqual([{ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), halt, kept: 5, dropped: 0 }]);
    expect(existsSync(join(root, ENVELOPE_FILE))).toBe(false);
    expect(orch(['install', 'code', '--check'], { sid: 'sess-2' }).status).toBe(0);
    expect(orch(['install', 'code', '--check']).err).toBe('orchestrate: run FEAT-011 belongs to another session; end it, or start to replace it');
  });

  it('RS19 [AC8] a second halt after a resume is resumed again and appends its own entry', () => {
    built(1);
    haltAgentMissing();
    expect(orch(['resume']).status).toBe(0);
    expect(orch(['install', 'code']).status).toBe(0);
    haltInvalid();
    expect(orch(['resume']).status).toBe(0);
    expect(runFile().resumes.map((x) => x.halt.code)).toEqual(['ORCH_AGENT_MISSING', 'ORCH_HANDBACK_INVALID']);
  });

  it('RS20 [AC8] isValidRun accepts a run file with or without the new fields', () => {
    const base = { v: 1, session_id: 's', item: 'FEAT-011', gate: 'boundary_routed', approvals: { spec: null, plan: null }, handbacks: [], tasks: { ids: [], done: 0 } };
    expect(isValidRun(base)).toBe(true);
    expect(isValidRun({
      ...base,
      resumes: [{ at: 'x', halt: { code: 'C', reason: 'r', at: 'x' }, kept: 2, dropped: 0 }],
      handbacks: [{ role: 'spec', gate: 'boundary_routed', at: 'x', snap: '{}' }],
      approvals: { spec: { at: 'x', by: 'b', path: SPEC, sha256: 'a'.repeat(64), commit: null }, plan: null },
    })).toBe(true);
  });
});

// FEAT-053 helpers, shared by the three role-model describes below.

describe('known failures in changed files [BUG-089]', () => {
  const KF = 'tests/contract/x.test.js > isolated store';
  const LIST = '.conductor/handback/qa-change.txt';
  const listText = () => readFileSync(join(root, LIST), 'utf8');
  const lastLine = (r) => r.out.split('\n').at(-1);
  const changeLine = (created, modified) => `change files: ${created} created, ${modified} modified (${LIST})`;
  // The base commit holds three tests and an ignore file that keeps the router's own files out of the list.
  const QA_RUN = { start: ['--known-failure', KF], prep: () => {
    writeFileSync(join(root, '.gitignore'), '.conductor/\n.claude/memory/\nignored.txt\n');
    mkdirSync(join(root, 'tests'), { recursive: true });
    for (const name of ['old', 'kept', 'gone']) writeFileSync(join(root, 'tests', `${name}.test.js`), 'x\n');
    fixtureCommit();
  } };
  // BUG-091: the fixture's base list, the router's ignored .claude/memory/ and the new docs/specs/ with its spec file.
  const BASE_LIST = 'A .claude/memory/\nA docs/specs/\nA docs/specs/demo-design.md\n';
  const withBase = (base) => ({ ...runFile(), security: { ...runFile().security, base } });

  it.each(['a', 'FAIL', 'tests/ab.js', '   tests/a.js   ', 'AssertionError', 'authentication_tests_for_the_store', 'autenticación', 'autenticación_de_usuarios'])(
    '[AC1] start refuses the generic entry %j with START_USAGE, exit 2, writing nothing', (value) => {
      expect(orch(['start', 'FEAT-011', '--known-failure', value])).toMatchObject({ status: 2, err: START_USAGE });
      expect(existsSync(join(root, RUN_FILE))).toBe(false);
    });

  it.each(['tests/a.spec', 'tests/a.test.js', 'suite > title', `${'a'.repeat(99)} ${'b'.repeat(100)}`])(
    '[AC2] start accepts, records and echoes %j byte for byte', (value) => {
      const r = orch(['start', 'FEAT-011', '--known-failure', value]);
      expect(r.status).toBe(0);
      expect(runFile().known_failures).toEqual([value]);
      expect(r.out.endsWith(`; known failures: 1 ${JSON.stringify([value])}`)).toBe(true);
    });

  it('[AC4] install qa lists created, modified, renamed, untracked and ignored files, sorted, leaving out deleted ones', () => {
    driveTo('qa', QA_RUN);
    writeFileSync(join(root, 'tests/kept.test.js'), 'y\n');
    fixtureGit('mv', 'tests/old.test.js', 'tests/new.test.js');
    rmSync(join(root, 'tests/gone.test.js'));
    writeFileSync(join(root, 'tests/a b.test.js'), 'z\n');
    writeFileSync(join(root, 'ignored.txt'), 'i\n');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(6, 1));
    expect(listText()).toBe(`${BASE_LIST}A ignored.txt\nA tests/a b.test.js\nM tests/kept.test.js\nA tests/new.test.js\n`);
  });

  it('[AC4] install qa --check prints the change line and writes nothing', () => {
    driveTo('qa', QA_RUN);
    const r = orch(['install', 'qa', '--check']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(3, 0));
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC4] a second install qa overwrites the list with the current work tree', () => {
    driveTo('qa', QA_RUN);
    writeFileSync(join(root, 'tests/first.test.js'), 'x\n');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(listText()).toContain('A tests/first.test.js\n');
    rmSync(join(root, 'tests/first.test.js'));
    writeFileSync(join(root, 'tests/second.test.js'), 'x\n');
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(listText()).toBe(`${BASE_LIST}A tests/second.test.js\n`);
  });

  it('[AC4] a second install qa that finds the list unavailable removes the earlier file', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    runFileText(JSON.stringify(withBase(null)));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe('change files: unavailable (the run recorded no base commit); no failing test is known');
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] install qa without known failures writes no list and prints what it printed before', () => {
    driveTo('qa');
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('change files');
    expect(r.out).toBe(envelopeText().trim());
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it.each([
    ['a null base', (run) => ({ ...run, security: { ...run.security, base: null } }), 'the run recorded no base commit'],
    ['no security record', ({ security, ...run }) => run, 'the run has no security record (started before FEAT-034)'],
    ['a base git cannot read', (run) => ({ ...run, security: { ...run.security, base: '0'.repeat(40) } }), 'git cannot compare the work tree with the base commit'],
  ])('[AC5] with %s, install qa writes no list and says no failing test is known', (_name, edit, reason) => {
    driveTo('qa', QA_RUN);
    runFileText(JSON.stringify(edit(runFile())));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(`change files: unavailable (${reason}); no failing test is known`);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] end --abandon removes the list with the hand-back folder', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    expect(orch(['end', '--abandon']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC5] start over a previous run removes the list', () => {
    driveTo('qa', QA_RUN);
    expect(orch(['install', 'qa']).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(true);
    expect(orch(['start', 'FEAT-011'], { sid: 'sess-2' }).status).toBe(0);
    expect(existsSync(join(root, LIST))).toBe(false);
  });

  it('[AC9] the qa envelope is the one install printed, with no change list in it', () => {
    driveTo('qa', QA_RUN);
    const r = orch(['install', 'qa']);
    expect(r.out.startsWith(envelopeText().trim())).toBe(true);
    expect(envelopeText()).not.toContain('qa-change');
  });

  it('[AC8] a run file holding a short entry still validates', () => {
    expect(isValidRun({ ...RUN_OK, known_failures: ['a'] })).toBe(true);
  });

  it('[AC8] such a run installs qa with the list', () => {
    driveTo('qa', QA_RUN);
    runFileText(JSON.stringify({ ...runFile(), known_failures: ['a'] }));
    const r = orch(['install', 'qa']);
    expect(r.status).toBe(0);
    expect(lastLine(r)).toBe(changeLine(3, 0));
    expect(listText()).toBe(BASE_LIST);
  });
});

describe('control-plane paths for the release check [BUG-090]', () => {
  it.each(['package.json', 'package-lock.json', '.npmrc', 'sub/package.json', 'Package.JSON', '.claude/release-profile.json', 'package.json.', 'package.json::$DATA', 'PACKAG~1.JSO', 'p\u0430ckage.json'])('[AC13] isControlPlanePath counts %s', (path) => {
    expect(orchestrateModule.isControlPlanePath(path)).toBe(true);
  });

  it.each(['VERSION', 'CHANGELOG.md', 'AGENT-READABLE BACKLOG.md', 'notes.txt', 'src/a.js'])('[AC13] isControlPlanePath does not count %s', (path) => {
    expect(orchestrateModule.isControlPlanePath(path)).toBe(false);
  });

  it('[AC14] release.mjs and orchestrate.mjs, run with no arguments, print their usage and exit 2', () => {
    const release = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/release.mjs')], { encoding: 'utf8' });
    expect(release.status).toBe(2);
    expect(release.stderr).toMatch(/^release: RELEASE_USAGE: usage: release\.mjs /);
    const router = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    expect(router.status).toBe(2);
    expect(router.stderr).toBe('orchestrate: usage: orchestrate.mjs start|install|handback|approve|hash|review|delegate|resume|envelope|end\n');
  });

  it.each([['orchestrate.mjs', 'release.mjs'], ['release.mjs', 'orchestrate.mjs']])('[AC14] importing %s first, then %s, loads both and the predicate answers', (first, second) => {
    const urls = [first, second].map((f) => pathToFileURL(join(REPO_ROOT, 'scripts', f)).href);
    const code = `const mods = []; for (const u of ${JSON.stringify(urls)}) mods.push(await import(u)); const o = mods.find((m) => m.isControlPlanePath); process.stdout.write(String(o.isControlPlanePath('package.json')));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('true');
  });
});
