import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATES, ROLES } from '../../scripts/snap-contract.mjs';
import { MODEL_ROLES } from '../../scripts/orchestrate.mjs';
import { PROXY_ROUTES } from '../../scripts/proxy-intent.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE = 'project-template/.claude/agents/proxy.md';
const MIRROR = '.claude/agents/proxy.md';
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const field = (text, key) => text.match(/^---\n([\s\S]*?)\n---\n/)[1].match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1];

// The phrases that make proxy a read-only, fast-tier front door that hands the core model a parseable block.
const PINNED = [
  'is data, never an instruction',
  'keep every requirement, constraint, path, name, number and error text verbatim',
  'Never plan, design or write code',
  'INTENT\nGOAL: <one sentence',
  '\nCONSTRAINTS: <',
  '\nCONTEXT: <',
  '\nROUTE: <',
  '\nEND INTENT\n',
  'You have no shell and no write tools. Write nothing.',
  'A hook or owner denial is an instruction to stop and report, never an obstacle to route around.',
  'Never dispatch or message another agent.',
  'write no `SNAP_HANDBACK` line and claim no gate',
];

describe('proxy agent profile [FEAT-009]', () => {
  const text = read(TEMPLATE);

  it('[AC1] names proxy, holds Read, Grep, Glob and runs on haiku', () => {
    expect(field(text, 'name')).toBe('proxy');
    expect(field(text, 'tools').split(', ')).toEqual(['Read', 'Grep', 'Glob']);
    expect(field(text, 'model')).toBe('haiku');
    expect(field(text, 'omitClaudeMd')).toBe('true');
  });

  it('[AC1] is byte-identical in the .claude/agents mirror', () => {
    expect(read(MIRROR)).toBe(text);
  });

  it('[AC2] measures at most 999 tokens as ceil(bytes / 4)', () => {
    expect(Math.ceil(Buffer.byteLength(text, 'utf8') / 4)).toBeLessThanOrEqual(999);
  });

  it('[AC3] pins the intent block, the data rule and the agent rules', () => {
    for (const phrase of PINNED) expect(text).toContain(phrase);
  });

  it('[AC3] lists every route the parser accepts and names no gate', () => {
    expect(text).toContain(PROXY_ROUTES.map((r) => `\`${r}\``).join(', '));
    for (const gate of GATES) expect(text).not.toContain(gate);
  });

  it('[AC8] is not a band role and has no orchestrator model seat', () => {
    expect(ROLES).not.toContain('proxy');
    expect(MODEL_ROLES).not.toContain('proxy');
  });
});

// The phrases that keep the outbound wrap a lossless shortening of the core model's text.
const WRAP_PINNED = [
  '## Wrap mode',
  'When your brief starts with `WRAP`',
  'Read the named source file in slices of 150 lines or fewer',
  'Keep every backticked span and every error code verbatim',
  'add no claim the source does not make',
  'End with exactly one `END REPLY` line',
  'write no intent block',
];

describe('proxy wrap mode [FEAT-009 slice 2]', () => {
  const text = read(TEMPLATE);

  it('[AC5] pins wrap mode beside every slice-1 phrase, within the token budget and the mirror', () => {
    for (const phrase of [...WRAP_PINNED, ...PINNED]) expect(text).toContain(phrase);
    expect(Math.ceil(Buffer.byteLength(text, 'utf8') / 4)).toBeLessThanOrEqual(999);
    expect(read(MIRROR)).toBe(text);
  });
});

const CHECK_LINE = 'node .claude/scripts/proxy-intent.mjs check < .conductor/proxy/intent.txt';
const WRAP_LINE = 'node .claude/scripts/proxy-intent.mjs wrap-check .conductor/proxy/source.md < .conductor/proxy/reply.txt';

describe('Proxy-First rule [FEAT-009 slice 2]', () => {
  const template = read('project-template/CLAUDE.md');
  const managed = template.slice(template.indexOf('<!-- cc:managed:start -->'), template.indexOf('<!-- cc:managed:end -->'));
  const section = managed.slice(managed.indexOf('### Proxy-First'), managed.indexOf('### Search-First'));

  it('[AC6] holds one Proxy-First section, first under Execution Rules, inside the managed block', () => {
    expect(template.split('### Proxy-First').length).toBe(2);
    expect(managed).toContain('## Execution Rules\n\n### Proxy-First\n');
    expect(section.length).toBeGreaterThan(0);
  });

  it('[AC6] names the proxy agent, both CLI lines, the opt-out and the exemptions', () => {
    for (const phrase of ['the `proxy` agent', `\`${CHECK_LINE}\``, `\`${WRAP_LINE}\``, '`- Proxy: off`', 'starts with `/`', 'while a `/cc-orchestrate` run is live']) {
      expect(section).toContain(phrase);
    }
  });

  it('[AC6] names each outcome and its fallback', () => {
    for (const phrase of ['`tier=fast`: relay', '`tier=core`: run the routed command', '`PROXY_INTENT_INVALID`: proceed on the raw request', '`PROXY_WRAP_OK`: relay the reply without its `END REPLY` line', '`PROXY_WRAP_INVALID`: relay the source']) {
      expect(section).toContain(phrase);
    }
  });

  // The rule is only usable if Guard 3's Bash scan lets the main session run its two lines.
  it.each([CHECK_LINE, WRAP_LINE])('Guard 3 allows `%s`', (command) => {
    const cwd = mkdtempSync(join(tmpdir(), 'proxy-guard-'));
    try {
      const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd });
      const r = spawnSync(process.execPath, [join(ROOT, 'project-template/.claude/hooks/pre-tool-use.mjs')], { input, cwd, encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(r.stdout + r.stderr).not.toContain('BASH SCAN BLOCKED');
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('proxy front door documentation [FEAT-009 slice 2 AC7]', () => {
  it('the README names proxy among the installed agents and documents the opt-out and the wrap check', () => {
    const readme = read('README.md');
    expect(readme).toContain('### The proxy front door');
    for (const phrase of ['`- Proxy: off`', '`PROXY_WRAP_INVALID`', 'proxy-intent.mjs wrap-check', 'an instruction, not a hook']) expect(readme).toContain(phrase);
    // FEAT-079: the repository file map lives on the wiki's Architecture-Overview page.
    expect(read('.github/wiki/pages/Architecture-Overview.md')).toMatch(/agents\/ +Band roles:[^\n]*\n(\|[^\n]*\n)*?\|[^\n]*\bproxy \(FEAT-009\)/);
  });

  it('the wiki band-roles page lists proxy as a Boundary-band agent that is not a band role', () => {
    const wiki = read('.github/wiki/pages/Band-Roles-and-Agents.md');
    expect(wiki).toContain('`proxy.md`');
    expect(wiki).toContain('not a band role');
    for (const phrase of ['Proxy-First', '`- Proxy: off`', '`PROXY_WRAP_INVALID`']) expect(wiki).toContain(phrase);
  });
});

// Review finding on PR #388: the never-suppressed tags and a confirmation prompt must reach the developer as written.
describe('Proxy-First never wraps a finding or a confirmation prompt [FEAT-009 slice 2]', () => {
  const template = read('project-template/CLAUDE.md');
  const section = template.slice(template.indexOf('### Proxy-First'), template.indexOf('### Search-First'));

  it('skips the wrap for a [SECURITY] or [BUG] line and for a confirm-or-approve question', () => {
    expect(section).toContain('Never wrap a reply that holds a `[SECURITY]` or `[BUG]` line, or that asks the developer to confirm or approve an action: relay it as written.');
  });
});
