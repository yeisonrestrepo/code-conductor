import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRE_PARSE_MAX_BYTES, ROLES, TOOL_KINDS, WRITE_TOOLS } from '../../scripts/snap-contract.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOOK = join(REPO_ROOT, '.claude/hooks/pre-tool-use.mjs');
const TEMPLATE_HOOK = join(REPO_ROOT, 'project-template/.claude/hooks/pre-tool-use.mjs');

// The keys the 2026-09-30 spike measured on a subagent's Write (claude 2.1.286). The main
// session sends the same set without agent_id and agent_type.
function payload(tool, filePath, { cwd, agent } = {}) {
  return {
    session_id: 'sess-1', transcript_path: '/tmp/t.jsonl', cwd, prompt_id: 'prompt-1',
    permission_mode: 'default', effort: 'high', hook_event_name: 'PreToolUse',
    tool_name: tool, tool_input: { file_path: filePath, content: 'x' }, tool_use_id: 'toolu_1',
    ...(agent ? { agent_id: 'afb1811e0bd10da56', agent_type: agent } : {}),
  };
}

// Through the hook's real contract: JSON on stdin, a decision on stdout, exit 0 always.
function fire(p) { return fireWith(HOOK, p); }
function fireWith(hook, p) {
  const r = spawnSync(process.execPath, [hook], { input: JSON.stringify(p), cwd: p.cwd, encoding: 'utf8', timeout: 15000 });
  if (r.error) throw new Error(`hook spawn failed: ${r.error.message}`);
  expect(r.status).toBe(0);
  return r.stdout.trim() === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
}

let root, sub;
beforeEach(() => {
  // realpath: the macOS tmpdir is a symlink, and Guard 5 compares paths without resolving links.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cc-guard5-')));
  sub = join(root, 'sub');
  mkdirSync(join(root, '.claude', 'memory'), { recursive: true });
  mkdirSync(join(sub, 'src'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const envelopePath = (at = root) => join(at, '.claude', 'memory', 'band-envelope.json');
function envelope({ sys = {}, ops = {} } = {}, at = root) {
  writeFileSync(envelopePath(at), JSON.stringify({
    v: 3,
    sys: { ph: 'impl', c: 'abc1234', s: 'arch010', role: 'code', tk: 'RW', ...sys },
    ops: { n: [], f: [], scope: ['sub/src/**'], gate: 'define_approved', ...ops },
    mem: { d: [], x: [] },
  }));
}
const asCode = (tool, file) => fire(payload(tool, file, { cwd: sub, agent: 'code' }));
const violation = (path, globs) => `Guard 5: BAND_SCOPE_VIOLATION: ${path} is outside the declared scope [${globs}]`;

describe('Guard 5: band scope for role agents [ARCH-010]', () => {
  it('[A] leaves the main session alone even under a restrictive envelope', () => {
    envelope({ ops: { scope: [] } });
    expect(fire(payload('Write', join(root, 'anywhere.txt'), { cwd: sub }))).toBeNull();
  });

  it('[A] leaves an agent whose agent_type is not a role alone', () => {
    envelope({ ops: { scope: [] } });
    expect(fire(payload('Write', join(root, 'x.txt'), { cwd: sub, agent: 'probe-writer' }))).toBeNull();
  });

  // ARCH-010 T-001 measured this shape in interactive mode (claude 2.1.286): a main-session Bash
  // carried agent_id with no agent_type. Guard 5 keys on agent_type alone, so it is Case A.
  it('[A] leaves a payload carrying agent_id without agent_type alone', () => {
    envelope({ ops: { scope: [] } });
    const p = { ...payload('Write', join(root, 'x.txt'), { cwd: sub }), agent_id: 'adcc0758336c23e70' };
    expect(fire(p)).toBeNull();
  });

  it('[B] allows a role agent when no envelope exists above cwd (AC9)', () => {
    const lone = realpathSync(mkdtempSync(join(tmpdir(), 'cc-guard5-lone-')));
    try {
      expect(fire(payload('Write', join(lone, 'x.txt'), { cwd: lone, agent: 'code' }))).toBeNull();
    } finally { rmSync(lone, { recursive: true, force: true }); }
  });

  it.each([
    ['malformed JSON', '{not json'],
    ['a v2 envelope', JSON.stringify({ v: 2, sys: { ph: 'impl', c: 'abc1234', s: 'x' }, ops: { n: [], f: [] }, mem: { d: [], x: [] }, pr: '' })],
    ['a v3 envelope with no role', JSON.stringify({ v: 3, sys: { ph: 'impl', c: 'abc1234', s: 'x', tk: 'RW' }, ops: { n: [], f: [], scope: ['**'], gate: 'define_approved' }, mem: { d: [], x: [] } })],
  ])('[C] denies a role agent on %s, naming the file', (_, text) => {
    writeFileSync(envelopePath(), text);
    const d = asCode('Write', join(sub, 'src', 'a.js'));
    expect(d.permissionDecision).toBe('deny');
    expect(d.permissionDecisionReason).toBe(`Guard 5: BAND_ENVELOPE_INVALID: ${envelopePath()} is unreadable or not a valid v3 band envelope.`);
  });

  it('[C] denies on an envelope larger than the pre-parse ceiling', () => {
    writeFileSync(envelopePath(), ' '.repeat(PRE_PARSE_MAX_BYTES + 1));
    expect(asCode('Write', join(sub, 'src', 'a.js')).permissionDecisionReason).toContain('BAND_ENVELOPE_INVALID');
  });

  it('[D] denies a role agent that is not the envelope role', () => {
    envelope();
    const d = fire(payload('Write', join(sub, 'src', 'a.js'), { cwd: sub, agent: 'qa' }));
    expect(d.permissionDecision).toBe('deny');
    expect(d.permissionDecisionReason).toBe("Guard 5: BAND_ROLE_MISMATCH: agent qa is not the envelope's role code.");
  });

  it.each(['R', 'X'])('[E] denies a write under tk %s', (tk) => {
    envelope({ sys: { tk }, ops: { scope: undefined } });
    const d = asCode('Write', join(sub, 'src', 'a.js'));
    expect(d.permissionDecision).toBe('deny');
    expect(d.permissionDecisionReason).toBe(`Guard 5: BAND_READ_ONLY: role code holds tk ${tk}, not RW.`);
  });

  it('[F] anchors scope globs at the band root, not at cwd', () => {
    envelope({ ops: { scope: ['src/**'] } });
    const file = join(sub, 'src', 'a.js');
    expect(asCode('Write', file).permissionDecisionReason).toBe(violation(file, 'src/**'));
  });

  it('[F] denies a target above the band root', () => {
    envelope({ ops: { scope: ['**'] } });
    const file = join(dirname(root), 'escaped.txt');
    expect(asCode('Write', file).permissionDecisionReason).toBe(violation(file, '**'));
  });

  it('[F] gates Edit, which no other guard covers', () => {
    envelope();
    const file = join(root, 'README.md');
    expect(asCode('Edit', file).permissionDecisionReason).toBe(violation(file, 'sub/src/**'));
  });

  it('[F] an empty scope denies every write', () => {
    envelope({ ops: { scope: [] } });
    const file = join(sub, 'src', 'a.js');
    expect(asCode('Write', file).permissionDecisionReason).toBe(violation(file, ''));
  });

  it('[G] allows an absolute in-scope target from a subdirectory cwd', () => {
    envelope();
    expect(asCode('Write', join(sub, 'src', 'deep', 'a.js'))).toBeNull();
  });

  it('[G] resolves a relative target against the payload cwd', () => {
    envelope();
    expect(asCode('Write', 'src/a.js')).toBeNull();
  });

  it('[G] still lets Guard 2 ask about an existing in-scope file', () => {
    envelope();
    const file = join(sub, 'src', 'exists.js');
    writeFileSync(file, 'y\n');
    expect(asCode('Write', file).permissionDecision).toBe('ask');
  });

  it('[G] allows an in-scope Edit', () => {
    envelope();
    expect(asCode('Edit', join(sub, 'src', 'a.js'))).toBeNull();
  });

  it('keeps a single * inside one path segment', () => {
    envelope({ ops: { scope: ['sub/*.js'] } });
    expect(asCode('Write', join(sub, 'a.js'))).toBeNull();
    expect(asCode('Write', join(sub, 'src', 'a.js')).permissionDecision).toBe('deny');
  });

  it('lets **/ match zero or more directories', () => {
    envelope({ ops: { scope: ['**/*.md'] } });
    expect(asCode('Write', join(root, 'top.md'))).toBeNull();
    expect(asCode('Write', join(sub, 'a', 'b', 'x.md'))).toBeNull();
    expect(asCode('Write', join(root, 'top.txt')).permissionDecision).toBe('deny');
  });

  it('treats a file name that starts with .. as inside the band root', () => {
    envelope({ ops: { scope: ['**'] } });
    expect(asCode('Write', join(root, '..notes.md'))).toBeNull();
  });

  it('uses the nearest envelope above cwd as the band root', () => {
    envelope();
    mkdirSync(join(sub, '.claude', 'memory'), { recursive: true });
    envelope({ sys: { role: 'qa', tk: 'X' }, ops: { scope: undefined, gate: 'build_executed' } }, sub);
    expect(asCode('Write', join(sub, 'src', 'a.js')).permissionDecisionReason)
      .toBe("Guard 5: BAND_ROLE_MISMATCH: agent code is not the envelope's role qa.");
  });

  // A regression pin, not a red-first case: Guard 5 already reads whatever scope the router
  // derived, so a resolved spec folder needs no hook change (FEAT-047 AC5).
  it('[FEAT-047 AC5] holds a spec agent to the resolved spec folder', () => {
    envelope({ sys: { role: 'spec', ph: 'spec', tk: 'RW' }, ops: { scope: ['.claude/specs/**'], gate: 'boundary_routed' } });
    const asSpec = (file) => fire(payload('Write', file, { cwd: root, agent: 'spec' }));
    expect(asSpec(join(root, '.claude', 'specs', 'x.md'))).toBeNull();
    const outside = join(root, 'docs', 'superpowers', 'specs', 'x.md');
    expect(asSpec(outside).permissionDecisionReason).toBe(violation(outside, '.claude/specs/**'));
  });

  it('[FEAT-034] denies a security Write under a v4 tk X envelope BAND_READ_ONLY, not BAND_ENVELOPE_INVALID', () => {
    writeFileSync(envelopePath(), JSON.stringify({
      v: 4,
      sys: { ph: 'rev', c: 'abc1234', s: 'feat034', role: 'security', tk: 'X' },
      ops: { n: [], f: [], gate: 'build_executed' },
      mem: { d: [], x: [] },
    }));
    const d = fire(payload('Write', join(sub, 'src', 'a.js'), { cwd: sub, agent: 'security' }));
    expect(d.permissionDecision).toBe('deny');
    expect(d.permissionDecisionReason).toBe('Guard 5: BAND_READ_ONLY: role security holds tk X, not RW.');
  });

  describe('[FEAT-036] the docs role under a v5 envelope', () => {
    const docsEnvelope = () => writeFileSync(envelopePath(), JSON.stringify({
      v: 5,
      sys: { ph: 'rev', c: 'abc1234', s: 'v1.54.0', role: 'docs', tk: 'RW' },
      ops: { n: [], f: [], scope: ['README.md', 'docs/*.md'], gate: 'verify_pass' },
      mem: { d: [], x: [] },
    }));
    const asDocs = (file) => fire(payload('Edit', file, { cwd: root, agent: 'docs' }));

    it('[G5-1] allows an Edit inside the documentation surface', () => {
      docsEnvelope();
      expect(asDocs(join(root, 'docs', 'guide.md'))).toBeNull();
    });

    it('[G5-2] denies an Edit outside the documentation surface', () => {
      docsEnvelope();
      const outside = join(root, 'CHANGELOG.md');
      expect(asDocs(outside).permissionDecisionReason).toBe(violation(outside, 'README.md, docs/*.md'));
    });
  });

  describe('[FEAT-035] the release role under a v6 envelope', () => {
    const releaseEnvelope = () => writeFileSync(envelopePath(), JSON.stringify({
      v: 6,
      sys: { ph: 'impl', c: 'abc1234', s: '1.56.0', role: 'release', tk: 'RW' },
      ops: { n: [], f: [], scope: ['VERSION', 'CHANGELOG.md'], gate: 'verify_pass' },
      mem: { d: [], x: [] },
    }));
    const asRelease = (file) => fire(payload('Edit', file, { cwd: root, agent: 'release' }));

    it('[G5-1] allows an Edit inside the release surface', () => {
      releaseEnvelope();
      expect(asRelease(join(root, 'VERSION'))).toBeNull();
    });

    it('[G5-2] denies an Edit of the release profile, which is never on the surface', () => {
      releaseEnvelope();
      const profile = join(root, '.claude', 'release-profile.json');
      expect(asRelease(profile).permissionDecisionReason).toBe(violation(profile, 'VERSION, CHANGELOG.md'));
    });
  });

  describe('[FEAT-033] the test-writer role under a v7 envelope', () => {
    const writerEnvelope = (scope = ['tests/a.test.js']) => writeFileSync(envelopePath(), JSON.stringify({
      v: 7,
      sys: { ph: 'impl', c: 'abc1234', s: 'FEAT-033', role: 'test-writer', tk: 'RW' },
      ops: { n: [], f: [], scope, gate: 'define_approved' },
      mem: { d: [], x: [] },
    }));
    const liveRun = (fields = {}) => writeFileSync(join(root, '.claude', 'memory', 'orchestrator-run.json'), JSON.stringify({
      v: 1, session_id: 'sess-1', item: 'FEAT-033', started: '2026-11-24T00:00:00.000Z', gate: 'define_approved', test_command: 'npm test', test_surface: ['tests/**'], ...fields,
    }));
    const asWriter = (tool, file) => fire(payload(tool, file, { cwd: root, agent: 'test-writer' }));

    it('[G5-1] allows a Write inside the writer\'s scope and the test surface', () => {
      writerEnvelope();
      liveRun();
      expect(asWriter('Write', join(root, 'tests', 'a.test.js'))).toBeNull();
    });

    it('[G5-2] denies a Write inside the surface but outside the writer\'s scope', () => {
      writerEnvelope();
      liveRun();
      const outside = join(root, 'tests', 'b.test.js');
      expect(asWriter('Write', outside).permissionDecisionReason).toBe(violation(outside, 'tests/a.test.js'));
    });

    // The run's test surface splits Build by path, whatever the envelope's scope lists.
    const codeEnvelope = (scope) => envelope({ ops: { scope } });
    const writerScope = (scope) => writerEnvelope(scope);
    const as = (role, tool, file, hook = HOOK) => fireWith(hook, payload(tool, file, { cwd: root, agent: role }));
    const reason = (d) => d?.permissionDecisionReason;
    const SURFACE_CODE = (p, g) => `Guard 5: BAND_TEST_SURFACE: code may not write ${p}; files in the test surface [${g}] are the test-writer's`;
    const SURFACE_WRITER = (p, g) => `Guard 5: BAND_TEST_SURFACE: test-writer may write only in the test surface [${g}], not ${p}`;
    const NO_SURFACE = 'Guard 5: BAND_TEST_SURFACE: test-writer has no recorded test surface';
    const BAD_SURFACE = 'Guard 5: BAND_TEST_SURFACE: the test_surface of .claude/memory/orchestrator-run.json is not a list of globs';
    const at = (rel) => join(root, ...rel.split('/'));

    it.each(WRITE_TOOLS)('[S1] denies code a %s of a file inside the test surface', (tool) => {
      liveRun();
      codeEnvelope(['tests/a.test.js', 'src/a.js']);
      expect(reason(as('code', tool, at('tests/a.test.js')))).toBe(SURFACE_CODE('tests/a.test.js', 'tests/**'));
    });

    it('[S2] allows code a file outside the test surface', () => {
      liveRun();
      codeEnvelope(['tests/a.test.js', 'src/a.js']);
      expect(as('code', 'Write', at('src/a.js'))).toBeNull();
    });

    it('[S3] denies test-writer a file outside the test surface, though its scope lists it', () => {
      liveRun();
      writerScope(['tests/a.test.js', 'src/a.js']);
      expect(reason(as('test-writer', 'Write', at('src/a.js')))).toBe(SURFACE_WRITER('src/a.js', 'tests/**'));
    });

    it('[S4] denies test-writer the plan, though its scope lists it', () => {
      liveRun();
      writerScope(['docs/plans/demo.md']);
      expect(reason(as('test-writer', 'Write', at('docs/plans/demo.md')))).toBe(SURFACE_WRITER('docs/plans/demo.md', 'tests/**'));
    });

    it('[S5] allows test-writer a file in its scope inside the test surface', () => {
      liveRun();
      writerScope(['tests/a.test.js']);
      expect(as('test-writer', 'Write', at('tests/a.test.js'))).toBeNull();
    });

    it('[S6] reads a recorded surface from the run file, not a constant', () => {
      liveRun({ test_surface: ['src/**/*.test.ts'] });
      const scope = ['src/a.test.ts', 'tests/x.test.js'];
      codeEnvelope(scope);
      expect(reason(as('code', 'Write', at('src/a.test.ts')))).toBe(SURFACE_CODE('src/a.test.ts', 'src/**/*.test.ts'));
      expect(as('code', 'Write', at('tests/x.test.js'))).toBeNull();
      writerScope(scope);
      expect(as('test-writer', 'Write', at('src/a.test.ts'))).toBeNull();
      expect(reason(as('test-writer', 'Write', at('tests/x.test.js')))).toBe(SURFACE_WRITER('tests/x.test.js', 'src/**/*.test.ts'));
    });

    it('[S7] folds the case of the path, as a case-insensitive file system does', () => {
      liveRun();
      codeEnvelope(['Tests/A.test.js']);
      expect(reason(as('code', 'Write', at('Tests/A.test.js')))).toBe(SURFACE_CODE('Tests/A.test.js', 'tests/**'));
    });

    it('[S8] a run before FEAT-033 leaves code alone and gives the writer nothing', () => {
      liveRun({ test_surface: undefined });
      codeEnvelope(['tests/a.test.js']);
      expect(as('code', 'Write', at('tests/a.test.js'))).toBeNull();
      writerScope(['tests/a.test.js']);
      expect(reason(as('test-writer', 'Write', at('tests/a.test.js')))).toBe(NO_SURFACE);
    });

    it('[S9] with no run file code is unchecked and the writer has no surface', () => {
      codeEnvelope(['tests/a.test.js']);
      expect(as('code', 'Write', at('tests/a.test.js'))).toBeNull();
      writerScope(['tests/a.test.js']);
      expect(reason(as('test-writer', 'Write', at('tests/a.test.js')))).toBe(NO_SURFACE);
    });

    it('[S10] a run of another session gives the writer no surface', () => {
      liveRun({ session_id: 'other' });
      writerScope(['tests/a.test.js']);
      expect(reason(as('test-writer', 'Write', at('tests/a.test.js')))).toBe(NO_SURFACE);
    });

    it('[S11] a test_surface that is not a list denies both roles', () => {
      liveRun({ test_surface: 'tests/**' });
      codeEnvelope(['src/a.js']);
      expect(reason(as('code', 'Write', at('src/a.js')))).toBe(BAD_SURFACE);
      writerScope(['tests/a.test.js']);
      expect(reason(as('test-writer', 'Write', at('tests/a.test.js')))).toBe(BAD_SURFACE);
    });

    // BUG-102: a present but unreadable run file may hide a live run, so both roles fail closed.
    const UNREADABLE_RUNS = [
      ['invalid JSON', '{not json'],
      ['a missing session_id', JSON.stringify({ v: 1, item: 'FEAT-033', test_surface: ['tests/**'] })],
      ['a file over the read cap', JSON.stringify({ v: 1, session_id: 'sess-1', item: 'FEAT-033', test_surface: ['tests/**'], pad: 'x'.repeat(10485760) })],
    ];
    const UNREADABLE = /^Guard 5: BAND_TEST_SURFACE: the test surface cannot be read: \.claude\/memory\/orchestrator-run\.json is unreadable or not a valid run file\. Clear it with: node scripts\/orchestrate\.mjs end$/;
    it.each(UNREADABLE_RUNS)('[S13] %s denies code and test-writer writes, on both hook copies', (_, text) => {
      writeFileSync(join(root, '.claude', 'memory', 'orchestrator-run.json'), text);
      for (const hook of [HOOK, TEMPLATE_HOOK]) {
        codeEnvelope(['tests/a.test.js', 'src/a.js']);
        expect(reason(as('code', 'Write', at('tests/a.test.js'), hook))).toMatch(UNREADABLE);
        expect(reason(as('code', 'Write', at('src/a.js'), hook))).toMatch(UNREADABLE);
        writerScope(['tests/a.test.js']);
        expect(reason(as('test-writer', 'Write', at('tests/a.test.js'), hook))).toMatch(UNREADABLE);
      }
    });

    it('[S12] the installed hook copy denies the same writes', () => {
      liveRun();
      codeEnvelope(['tests/a.test.js', 'src/a.js']);
      expect(reason(as('code', 'Write', at('tests/a.test.js'), TEMPLATE_HOOK))).toBe(SURFACE_CODE('tests/a.test.js', 'tests/**'));
      writerScope(['tests/a.test.js', 'src/a.js']);
      expect(reason(as('test-writer', 'Write', at('src/a.js'), TEMPLATE_HOOK))).toBe(SURFACE_WRITER('src/a.js', 'tests/**'));
    });
  });

  describe('[FEAT-032] the analyst and ux roles under a v8 envelope', () => {
    const REQ = 'docs/specs/**/*-requirements.md';
    const v8 = (role, tk, ops = {}) => writeFileSync(envelopePath(), JSON.stringify({
      v: 8,
      sys: { ph: 'spec', c: 'abc1234', s: 'FEAT-032', role, tk },
      ops: { n: [], f: [], gate: 'boundary_routed', ...ops },
      mem: { d: [], x: [] },
    }));
    const at = (rel) => join(root, ...rel.split('/'));
    const as = (role, tool, file, hook = HOOK) => fireWith(hook, payload(tool, file, { cwd: root, agent: role }));

    it.each([HOOK, TEMPLATE_HOOK])('[E1] %s allows analyst a requirements file and denies it the spec', (hook) => {
      v8('analyst', 'RW', { scope: [REQ] });
      expect(as('analyst', 'Write', at('docs/specs/2026-11-30-x-requirements.md'), hook)).toBeNull();
      const spec = at('docs/specs/2026-11-30-x-design.md');
      expect(as('analyst', 'Write', spec, hook).permissionDecisionReason).toBe(violation(spec, REQ));
    });

    it.each([HOOK, TEMPLATE_HOOK].flatMap((h) => WRITE_TOOLS.map((t) => [h, t])))('[E2] %s denies ux a %s under its read-only envelope', (hook, tool) => {
      v8('ux', 'R');
      expect(as('ux', tool, at('src/App.tsx'), hook).permissionDecisionReason).toBe('Guard 5: BAND_READ_ONLY: role ux holds tk R, not RW.');
    });
  });

  it('[AC10] carries band constants equal to scripts/snap-contract.mjs (D7)', () => {
    const text = readFileSync(HOOK, 'utf8');
    const list = (name) => JSON.parse(text.match(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`))[1].replace(/'/g, '"'));
    expect(list('BAND_ROLES')).toEqual(ROLES);
    expect(list('BAND_TOOL_KINDS')).toEqual(TOOL_KINDS);
    expect(list('BAND_WRITE_TOOLS')).toEqual(WRITE_TOOLS);
    expect(Number(text.match(/const BAND_ENVELOPE_MAX_BYTES = (\d+);/)[1])).toBe(PRE_PARSE_MAX_BYTES);
  });
});
