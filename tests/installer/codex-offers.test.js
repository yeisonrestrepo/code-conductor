// FEAT-087 (#507): on --project --codex, superpowers and the frontend design skills are offered for
// Codex too, after Claude Code's offers, and one answer per offer covers both agents.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as runCli } from '../../bin/code-conductor.mjs';
import { CODEX_ALSO_DISCLOSURE, CODEX_DISCLOSURE, CONSENT_PROMPT, DISCLOSURE, FRONTEND_SKILLS } from '../../lib/installer/frontend-skills.mjs';
import { BOTH_CONSENT_PROMPT, CODEX_CONSENT_PROMPT, CODEX_NOTICES, CODEX_SUPERPOWERS_PLUGIN, CONSENT_PROMPT as PLUGIN_PROMPT, NOTICES, codexDeclinedLine, codexSkippedLine } from '../../lib/installer/plugins.mjs';
import { askOnce, sharedOffers } from '../../lib/installer/codex-offers.mjs';

let home, cwd, logs, pluginSpawns, frontendSpawns, asked, classified;
const log = (stream, msg) => logs.push(`${stream}:${msg}`);
const argvOf = (args) => (Array.isArray(args[1]) ? args[1] : String(args[0]).split(' ').slice(1));

// Hermetic: every spawn is a recorder and the answers are scripted, so nothing reaches a real CLI.
function run(argv, { type = 'frontend', answers = {}, isInteractive = true, ...rest } = {}) {
  const ask = (question) => {
    asked.push(question);
    return question.endsWith(CONSENT_PROMPT) ? (answers.frontend ?? 'n') : (answers.plugins ?? 'n');
  };
  const spawn = (...args) => { pluginSpawns.push(args); return { status: 0 }; };
  const frontendSpawn = (...args) => { frontendSpawns.push(argvOf(args)); return { status: 1, signal: null }; };
  const classify = () => { classified += 1; return { type }; };
  return runCli(argv, { HOME: home }, { cwd, log, isInteractive, ask, spawn, classify, frontendSpawn, platform: 'linux', nodeVersion: '24.0.0', ...rest });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cc-cx-h-'));
  cwd = mkdtempSync(join(tmpdir(), 'cc-cx-c-'));
  logs = [];
  pluginSpawns = [];
  frontendSpawns = [];
  asked = [];
  classified = 0;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

describe('askOnce and sharedOffers', () => {
  it('asks the first question only and asks again after a throw', () => {
    let calls = 0;
    const once = askOnce(() => { calls += 1; if (calls === 1) throw new Error('EAGAIN'); return 'y'; });
    expect(() => once('a')).toThrow('EAGAIN');
    expect(once('b')).toBe('y');
    expect(once('c')).toBe('y');
    expect(calls).toBe(2);
  });
  it('changes nothing without --codex', () => {
    const ask = () => 'n';
    const classify = () => ({ type: 'frontend' });
    expect(sharedOffers({ codex: false, ask, classify })).toEqual({ codex: false, classify, frontend: {}, plugins: {} });
  });
});

describe('the Codex offers through run() [FEAT-087]', () => {
  it('asks each question once, naming both agents, and installs for both on yes', () => {
    expect(run(['--project', '--codex'], { answers: { frontend: 'y', plugins: 'y' } })).toBe(0);
    expect(asked).toEqual([DISCLOSURE + CODEX_ALSO_DISCLOSURE + CONSENT_PROMPT, BOTH_CONSENT_PROMPT]);
    expect(classified).toBe(1);
    expect(frontendSpawns).toHaveLength(6);
    expect(frontendSpawns.slice(0, 3).every((a) => a.includes('claude-code') || a.includes('--providers=claude'))).toBe(true);
    expect(frontendSpawns.slice(3).every((a) => a.includes('codex') || a.includes('--providers=codex'))).toBe(true);
    expect(pluginSpawns.map(argvOf)).toEqual([['plugin', 'install', 'superpowers@claude-plugins-official'], ['plugin', 'add', CODEX_SUPERPOWERS_PLUGIN]]);
    expect(logs).toContain(`stdout:code-conductor: ${NOTICES.installed}`);
    expect(logs).toContain(`stdout:code-conductor: ${CODEX_NOTICES.installed}`);
  });
  it('declines both agents with one answer, one line each', () => {
    run(['--project', '--codex']);
    expect(asked).toHaveLength(2);
    expect(pluginSpawns).toEqual([]);
    expect(frontendSpawns).toEqual([]);
    expect(logs).toContain(`stderr:code-conductor: ${codexDeclinedLine}`);
    expect(logs.filter((l) => l.includes('frontend design skills for Codex not installed (declined'))).toHaveLength(1);
    expect(logs.filter((l) => l.includes('frontend design skills not installed (declined'))).toHaveLength(1);
  });
  it('asks Codex its own question when Claude Code has superpowers already', () => {
    mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
    writeFileSync(join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'superpowers@claude-plugins-official': [{}] } }));
    run(['--project', '--codex'], { type: 'backend' });
    expect(asked).toEqual([CODEX_CONSENT_PROMPT]);
    expect(logs).toContain(`stdout:code-conductor: ${NOTICES.already}`);
  });
  // PR #530 review: the Codex question must stand alone when Claude Code's offer does not ask.
  it.each([
    ['declined the Claude Code offer before', () => {
      mkdirSync(join(cwd, '.claude'), { recursive: true });
      writeFileSync(join(cwd, '.claude', 'frontend-skills.json'), JSON.stringify({ choice: 'declined' }));
    }],
    ['has all three skills in .claude/skills/', () => {
      for (const { name } of FRONTEND_SKILLS) {
        mkdirSync(join(cwd, '.claude', 'skills', name), { recursive: true });
        writeFileSync(join(cwd, '.claude', 'skills', name, 'SKILL.md'), '# x\n');
      }
    }],
  ])('discloses everything in the Codex question when the user %s', (_name, prepare) => {
    prepare();
    run(['--project', '--codex']);
    const questions = asked.filter((q) => q.endsWith(CONSENT_PROMPT));
    expect(questions).toEqual([CODEX_DISCLOSURE + CONSENT_PROMPT]);
    for (const { pin } of FRONTEND_SKILLS) expect(questions[0]).toContain(pin);
    for (const phrase of ['impeccable.style', 'engine binary', '~/.impeccable/bin', 'not pinned to a commit', "even when you deny the model's own commands", '.codex/hooks.json']) {
      expect(questions[0]).toContain(phrase);
    }
  });
  it('offers no Codex frontend skills on a backend project', () => {
    run(['--project', '--codex'], { type: 'backend', isInteractive: false });
    expect(frontendSpawns).toEqual([]);
    expect(logs.some((l) => l.includes('for Codex not installed'))).toBe(false);
    expect(logs).toContain(`stderr:code-conductor: ${codexSkippedLine('non-interactive run; pass --with-plugins to install it')}`);
  });
  it('reports a classification failure for Codex too', () => {
    run(['--project', '--codex'], { isInteractive: false, classify: () => ({ error: 'detector exit 3' }) });
    expect(logs).toContain('stderr:code-conductor: could not classify the project (detector exit 3); frontend design skills for Codex not offered');
  });
  it('leaves a Claude Code install unchanged: no Codex offer and the Claude Code prompts', () => {
    run(['--project'], { answers: { frontend: 'n', plugins: 'n' } });
    expect(asked).toEqual([DISCLOSURE + CONSENT_PROMPT, PLUGIN_PROMPT]);
    expect(logs.some((l) => l.includes('Codex'))).toBe(false);
  });
});
