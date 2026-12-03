import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const raw = readFileSync(join(root, '.github', 'workflows', 'publish.yml'), 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));

// Comment lines are prose and may name what a job must NOT do; every assertion reads
// the YAML without them. [BUG-073]
const wf = raw.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const jobsAt = wf.search(/^jobs:\s*$/m);
const header = wf.slice(0, jobsAt);
const jobsText = wf.slice(jobsAt);

// Job keys are the two-space-indented keys under `jobs:`. A job's block runs to the next
// such key or the end of the file. No YAML dependency: the shape is fixed and small.
const JOB_KEY = /^ {2}([A-Za-z0-9_-]+):\s*$/gm;
const jobNames = [...jobsText.matchAll(JOB_KEY)].map((m) => m[1]);
function job(name) {
  const keys = [...jobsText.matchAll(JOB_KEY)];
  const i = keys.findIndex((m) => m[1] === name);
  if (i < 0) return '';
  const end = i + 1 < keys.length ? keys[i + 1].index : jobsText.length;
  return jobsText.slice(keys[i].index, end);
}
const runs = (block) => [...block.matchAll(/^\s*-?\s*run:\s*(.*)$/gm)].map((m) => m[1].trim());
const uses = (block) => [...block.matchAll(/uses:\s*([^@\s]+)@/g)].map((m) => m[1]);
// The job-level `permissions:` map: its indented lines, until the next job-level key.
function permissions(block) {
  const m = block.match(/^ {4}permissions:[ \t]*(\{\})?[ \t]*\n((?: {6}\S.*\n)*)/m);
  if (!m) return null;
  if (m[1]) return {};
  return Object.fromEntries(m[2].trim().split('\n').filter(Boolean).map((l) => l.trim().split(/:\s*/)));
}
// One step of a job: from its `- uses: <action>@` line to the next step, or '' if absent. [BUG-083]
function step(block, action) {
  const lines = block.split('\n');
  const i = lines.findIndex((l) => l.startsWith(`      - uses: ${action}@`));
  if (i < 0) return '';
  const j = lines.findIndex((l, k) => k > i && l.startsWith('      - '));
  return lines.slice(i, j < 0 ? lines.length : j).join('\n');
}

const verify = job('verify');
const publish = job('publish');

describe('publish workflow', () => {
  it('triggers on published releases', () => { expect(header).toMatch(/release:\s*\n\s*types:\s*\[\s*published\s*\]/); });
  it('denies every permission at the workflow level [BUG-073]', () => {
    expect(header).toMatch(/^permissions:[ \t]*\{\}[ \t]*$/m);
  });
  it('has exactly the verify and publish jobs, in that order [BUG-073]', () => {
    expect(jobNames).toEqual(['verify', 'publish']);
  });
  it('pins ubuntu-latest on both jobs', () => {
    expect(verify).toMatch(/^ {4}runs-on:\s*ubuntu-latest\s*$/m);
    expect(publish).toMatch(/^ {4}runs-on:\s*ubuntu-latest\s*$/m);
  });
  it('authenticates via OIDC trusted publishing, not a stored token', () => {
    expect(wf).not.toMatch(/NODE_AUTH_TOKEN/);
    expect(wf).not.toMatch(/secrets\./);
  });
  it('carries no dependency-audit step, so a dev advisory never blocks a publish [BUG-073]', () => {
    expect(wf).not.toMatch(/npm audit/);
  });
  it('checks out the release commit in both jobs (no ref override) [BUG-073]', () => {
    expect(wf).not.toMatch(/^\s*ref:/m);
  });
});

describe('publish workflow: verify job [BUG-073]', () => {
  it('holds contents:read only, no id-token and no environment', () => {
    expect(permissions(verify)).toEqual({ contents: 'read' });
    expect(verify).not.toMatch(/id-token/);
    expect(verify).not.toMatch(/environment:/);
  });
  it('installs the locked dev dependencies and runs the suite', () => {
    expect(runs(verify)).toContain('npm ci');
    expect(runs(verify)).toContain('npx vitest run');
  });
  it('guards version==tag and blocks a duplicate publish', () => {
    expect(verify).toMatch(/name: Verify package version matches the release tag/);
    expect(verify).toMatch(/release\.tag_name/);
    expect(verify).toMatch(/name: Guard against re-publishing an existing version/);
    expect(verify).toMatch(/npm view "@yeison\.restrepo\.r\/code-conductor@/);
  });
  it('never publishes', () => { expect(verify).not.toMatch(/npm publish/); });
});

describe('publish workflow: publish job [BUG-073]', () => {
  it('runs only after verify, in the protected environment', () => {
    expect(publish).toMatch(/^ {4}needs:\s*verify\s*$/m);
    expect(publish).toMatch(/^ {4}environment:\s*npm-publish\s*$/m);
  });
  it('holds id-token:write and contents:read, nothing else', () => {
    expect(permissions(publish)).toEqual({ 'id-token': 'write', 'contents': 'read' });
  });
  it('uses only checkout and setup-node', () => {
    expect(uses(publish)).toEqual(['actions/checkout', 'actions/setup-node']);
  });
  it('does not persist the checkout credential', () => {
    expect(publish).toMatch(/persist-credentials:\s*false/);
  });
  it('targets the npm registry and disables the package-manager cache explicitly [BUG-083]', () => {
    const node = step(publish, 'actions/setup-node');
    expect(node).toMatch(/registry-url:\s*'https:\/\/registry\.npmjs\.org'/);
    expect((publish.match(/package-manager-cache:/g) ?? []).length).toBe(1);
    expect(node).toMatch(/^ {8}with:\n(?: {10}\S.*\n)* {10}package-manager-cache: false$/m);
    expect(publish).not.toMatch(/^[ -]*cache:/m);
    expect(publish).not.toMatch(/^[ -]*cache-dependency-path:/m);
  });
  it('runs exactly the npm self-upgrade and the publish, both without lifecycle scripts', () => {
    expect(runs(publish)).toEqual([
      'npm install -g npm@^11.5.1 --ignore-scripts',
      'npm publish --provenance --access public --ignore-scripts',
    ]);
  });
  it('installs and runs no project dependency', () => {
    for (const bad of [/npm ci/, /npm test/, /npm run/, /npx /, /vitest/, /npm install(?! -g npm@)/]) {
      expect(publish).not.toMatch(bad);
    }
  });
});

// The dev toolchain the verify job installs. 4.1.12 is the first vitest without the
// advisories BUG-073 names (tinypool is gone, @vitest/mocker is past 4.1.11); 5.x drops
// the Node 20 floor (engines ^22.12.0), so the line stays below 5.0.0. [BUG-073]
const MIN = [4, 1, 12];
const NEXT_MAJOR = 5;
function inSupportedLine(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  if (!m) return false;
  const v = m.slice(1).map(Number);
  if (v[0] >= NEXT_MAJOR) return false;
  for (let i = 0; i < 3; i++) {
    if (v[i] !== MIN[i]) return v[i] > MIN[i];
  }
  return true;
}
const locked = (name) => lock.packages?.[`node_modules/${name}`]?.version;

describe('publish verify toolchain [BUG-073]', () => {
  it.each([
    ['4.1.11', false], ['4.1.12', true], ['4.1.13', true], ['4.2.0', true], ['4.99.99', true],
    ['5.0.0', false], ['5.1.0', false], ['3.2.6', false], ['4.1.12-beta.1', false], [undefined, false],
  ])('inSupportedLine(%s) is %s', (v, ok) => { expect(inSupportedLine(v)).toBe(ok); });

  it('gives vitest and @vitest/coverage-v8 the same range', () => {
    expect(pkg.devDependencies['@vitest/coverage-v8']).toBe(pkg.devDependencies.vitest);
  });
  it('locks vitest, @vitest/coverage-v8 and @vitest/mocker to one version in the supported line', () => {
    const v = locked('vitest');
    expect(inSupportedLine(v)).toBe(true);
    expect(locked('@vitest/coverage-v8')).toBe(v);
    expect(locked('@vitest/mocker')).toBe(v);
  });
  it('has no runtime dependencies and no pack or publish lifecycle script', () => {
    expect(pkg.dependencies ?? {}).toEqual({});
    for (const s of ['prepare', 'prepack', 'postpack', 'prepublish', 'prepublishOnly', 'publish', 'postpublish']) {
      expect(pkg.scripts?.[s]).toBeUndefined();
    }
  });
});

// Every action in every workflow is pinned to a full commit SHA with its release as a
// trailing comment, and one action resolves to one commit everywhere. A tag can be
// moved; a SHA cannot. Reading the directory makes a new workflow inherit the rule. [BUG-070]
describe('[BUG-070] action pins across .github/workflows', () => {
  const dir = join(root, '.github', 'workflows');
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  const lines = files.flatMap((f) =>
    readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').split('\n')
      .filter((l) => /^\s*(?:-\s+)?uses:/.test(l))
      .map((l) => ({ file: f, line: l.trim() })));
  // A path after owner/repo (github/codeql-action/init) is allowed but not captured, so
  // sibling sub-actions of one repository must share one commit. [FEAT-078]
  const PIN = /^(?:-\s+)?uses: ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_./-]+)?@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/;

  it('pins every action to a full commit SHA with its release as a comment', () => {
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((l) => !PIN.test(l.line)).map((l) => `${l.file}: ${l.line}`)).toEqual([]);
  });

  it('accepts an owner/repo/path action and groups it by owner/repo [FEAT-078]', () => {
    const sha = '915412ff23e8b7659517e607487dbeae018f2934';
    expect(`- uses: github/codeql-action/init@${sha} # v4.39.5`.match(PIN)?.[1]).toBe('github/codeql-action');
    expect(PIN.test('- uses: github/codeql-action/init@v4 # v4.39.5')).toBe(false);
    expect(PIN.test(`- uses: github/codeql-action/init@${sha}`)).toBe(false);
  });

  it('resolves each action to one SHA across all workflows', () => {
    const pairs = {};
    for (const { line } of lines) {
      const m = line.match(PIN);
      if (m) (pairs[m[1]] ??= new Set()).add(`${m[2]} # ${m[3]}`);
    }
    expect(Object.keys(pairs).length).toBeGreaterThan(0);
    expect(Object.entries(pairs).filter(([, s]) => s.size > 1).map(([a, s]) => `${a}: ${[...s].join(', ')}`)).toEqual([]);
  });
});

// The security workflows are read the same way as publish.yml: text, comment lines
// stripped, no YAML dependency. A missing file reads as '' so each case fails on its own
// assertion instead of failing the whole file at collection. [FEAT-078]
function readWorkflow(name) {
  try {
    const text = readFileSync(join(root, '.github', 'workflows', name), 'utf8').replace(/\r\n/g, '\n');
    return text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  } catch { return ''; }
}
const headerOf = (text) => text.slice(0, Math.max(0, text.search(/^jobs:\s*$/m)));
const CODEQL_SHA = '915412ff23e8b7659517e607487dbeae018f2934';

describe('codeql workflow [FEAT-078]', () => {
  const cq = readWorkflow('codeql.yml');
  const head = headerOf(cq);

  it('runs on push and pull_request to main and on a weekly schedule', () => {
    expect(head).toMatch(/push:\s*\n\s*branches:\s*\[\s*main\s*\]/);
    expect(head).toMatch(/pull_request:\s*\n\s*branches:\s*\[\s*main\s*\]/);
    expect(head).toMatch(/schedule:\s*\n\s*- cron:\s*"\d+ \d+ \* \* [0-6]"/);
  });
  it('denies every permission at the workflow level', () => {
    expect(head).toMatch(/^permissions:\s*\{\}\s*$/m);
  });
  it('gives the job exactly actions:read, contents:read and security-events:write', () => {
    expect(permissions(cq)).toEqual({ actions: 'read', contents: 'read', 'security-events': 'write' });
  });
  it('analyses javascript-typescript with no build and the security-extended suite', () => {
    expect(cq).toMatch(/languages:\s*javascript-typescript\s*$/m);
    expect(cq).toMatch(/build-mode:\s*none\s*$/m);
    expect(cq).toMatch(/queries:\s*security-extended\s*$/m);
    expect(cq).toMatch(/category:\s*\/language:javascript-typescript\s*$/m);
  });
  it('does not persist the checkout credential', () => {
    expect(cq).toMatch(/persist-credentials:\s*false/);
  });
  it('pins init and analyze to one codeql-action commit', () => {
    expect(cq).toContain(`uses: github/codeql-action/init@${CODEQL_SHA} # v4.39.5`);
    expect(cq).toContain(`uses: github/codeql-action/analyze@${CODEQL_SHA} # v4.39.5`);
  });
});

const MODEL_DIGEST = 'dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364';
const OLLAMA_IMAGE = 'ollama/ollama@sha256:ccc42bcd3d5fcf7ab0d532b300382154e1a4da56fc666bdb313b78ebdd912754';
const CREEP_SHA256 = '45c7e051dee075c88d619f4f1dcc2b05abf7517dec3f7c4ea9afc107fad21242';

describe('creep nightly workflow [FEAT-078]', () => {
  const cn = readWorkflow('creep-nightly.yml');
  const head = headerOf(cn);
  const onBlock = head.match(/^on:\s*\n((?: {2}.*\n|\s*\n)*)/m)?.[1] ?? '';
  const triggers = [...onBlock.matchAll(/^ {2}([a-z_]+):/gm)].map((m) => m[1]);

  it('runs only on schedule and workflow_dispatch', () => {
    expect(triggers.sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect(head).toMatch(/^permissions:\s*\{\}\s*$/m);
  });
  it('scans main only and never fails the run', () => {
    expect(cn).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'\s*$/m);
    expect(cn).toMatch(/^ {4}continue-on-error: true\s*$/m);
  });
  it('runs the pinned Ollama image and refuses a model whose digest is not the pin', () => {
    expect(cn).toContain(`image: ${OLLAMA_IMAGE}`);
    expect(cn).toContain(MODEL_DIGEST);
    expect(cn).toContain(`creep-qwen2.5-coder-7b-${MODEL_DIGEST.slice(0, 12)}`);
    expect(cn).toMatch(/\/api\/tags/);
    expect(cn).toMatch(/::error::[^\n]*digest/);
  });
  it('uses no secret and no model API key', () => {
    expect(cn).not.toMatch(/secrets\./);
    expect(cn).not.toMatch(/CREEP_API_KEY/);
  });
  it('installs creep only after checking its SHA-256 and build attestation', () => {
    expect(cn).toContain('creep_0.7.0_linux_amd64.tar.gz');
    expect(cn).toContain(CREEP_SHA256);
    expect(cn).toMatch(/sha256sum --check/);
    expect(cn).toMatch(/gh attestation verify[^\n]*--signer-workflow Ludocius\/creep\/\.github\/workflows\/release\.yml/);
    expect(permissions(cn)).toEqual({ contents: 'read', attestations: 'read' });
  });
  it('writes the policy outside the checkout, allowing only the local Ollama endpoint', () => {
    expect(cn).toMatch(/CREEP_POLICY: \$\{\{ runner\.temp \}\}\/creep\/policy\.yaml/);
    expect(cn).toMatch(/"\$RUNNER_TEMP\/creep\/policy\.yaml"/);
    const hosts = [...cn.matchAll(/https?:\/\/([^/"\s]+)/g)].map((m) => m[1]).filter((h) => h !== 'github.com');
    expect(new Set(hosts)).toEqual(new Set(['127.0.0.1:11434']));
  });
  it('scans in nightly mode with the unfit model allowed and exits 0 whatever creep returns', () => {
    expect(cn).toMatch(/creep" scan --mode nightly --allow-unfit-model/);
    expect(cn).toMatch(/exit 0\s*\n\s*- /);
  });
  it('uploads .creep/ as an artifact and never as SARIF', () => {
    const upload = step(cn.slice(cn.search(/^jobs:/m)), 'actions/upload-artifact');
    expect(upload).toMatch(/if: always\(\)/);
    expect(upload).toMatch(/path: \.creep\//);
    expect(cn).not.toMatch(/upload-sarif/);
    expect(cn).not.toMatch(/security-events/);
  });
});
