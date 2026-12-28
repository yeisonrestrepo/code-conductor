import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { applyRoleModels, readRoleModels } from '../../lib/installer/antigravity-models.mjs';

// FEAT-096 (#597): the project's own model tiers for the Antigravity band agents.
const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'project-template');
const AGENTS = ['.agents', 'plugins', 'code-conductor', 'agents'];
const TIERS = 'use one of inherit, flash_lite, flash, pro';

let cwd;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'cc-agy-models-'));
  mkdirSync(join(cwd, '.claude'));
});
afterEach(() => { rmSync(cwd, { recursive: true, force: true }); });

const configPath = () => join(cwd, '.claude', 'conductor.json');
const writeRaw = (text) => writeFileSync(configPath(), text);
const writeRoles = (roleModels) => writeRaw(JSON.stringify({ profile: 'lean', antigravity: { roleModels } }));
const read = () => readRoleModels(TEMPLATE, cwd);

describe('readRoleModels [FEAT-096]', () => {
  it.each([
    ['no file', null],
    ['no antigravity key', '{"profile":"lean"}'],
    ['no roleModels key', '{"antigravity":{}}'],
  ])('returns no override with %s', (_name, text) => {
    if (text !== null) writeRaw(text);
    expect(read()).toEqual([]);
  });

  it('returns each role with its tier, trimmed and lower-cased, from a file with a BOM', () => {
    writeRaw(`\uFEFF${JSON.stringify({ antigravity: { roleModels: { qa: ' Pro ', 'define-review': 'flash_lite', code: 'inherit' } } })}`);
    expect(read()).toEqual([['qa', 'pro'], ['define-review', 'flash_lite'], ['code', 'inherit']]);
  });

  it.each(['gemini-4-carbon-high', 'claude-opus-5-5-high', 'opus', 'flash-lite', '', 'flash\ntools: [run_command]'])('refuses the model %j, naming the role and the tiers', (model) => {
    writeRoles({ qa: model });
    expect(read).toThrow(`.claude/conductor.json: antigravity.roleModels sets "qa" to ${JSON.stringify(model)}, which Antigravity CLI does not accept in an agent file; ${TIERS}`);
  });

  it.each([[42], [null], [['pro']], [{ name: 'pro' }]])('refuses the non-string model %j', (model) => {
    writeRoles({ qa: model });
    expect(read).toThrow(TIERS);
  });

  it.each(['reviewer', 'constructor', '../../../hooks/x'])('refuses the unknown role %j, naming the roles', (role) => {
    writeRoles({ [role]: 'pro' });
    expect(read).toThrow(`unknown role ${JSON.stringify(role)}; the roles are analyst, audit, code,`);
  });

  it('refuses __proto__ as a role', () => {
    writeRaw('{"antigravity":{"roleModels":{"__proto__":"pro"}}}');
    expect(read).toThrow('unknown role "__proto__"');
  });

  it.each(['[]', '"x"', 'null', '{"antigravity":[]}', '{"antigravity":"pro"}', '{"antigravity":{"roleModels":["qa"]}}', '{"antigravity":{"roleModels":null}}'])('refuses the shape %s', (text) => {
    writeRaw(text);
    expect(read).toThrow('must be a JSON object');
  });

  it('refuses a file that is not JSON without quoting its content', () => {
    writeRaw('{ "token": hunter2 }');
    expect(read).toThrow('.claude/conductor.json is not valid JSON');
    expect(read).not.toThrow('hunter2');
  });

  it('refuses a conductor.json that is not a regular file', () => {
    mkdirSync(configPath());
    expect(read).toThrow('.claude/conductor.json is not a regular file');
  });

  it('escapes control and bidirectional characters and shortens what it quotes', () => {
    writeRoles({ qa: `\u001b[2J\u009b\u202e${'x'.repeat(500)}` });
    let message = '';
    try { read(); } catch (err) { message = err.message; }
    expect(message).toContain('\\u001b[2J\\u009b\\u202e');
    expect(message).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
    expect(message.length).toBeLessThan(300);
  });
});

describe('applyRoleModels [FEAT-096]', () => {
  const agentPath = (role) => join(cwd, ...AGENTS, `conductor-${role}.md`);
  const shipped = (role) => readFileSync(join(TEMPLATE, ...AGENTS, `conductor-${role}.md`), 'utf8');
  const apply = (roleModels) => {
    const warned = [];
    const said = [];
    applyRoleModels(TEMPLATE, cwd, roleModels, { warn: (m) => warned.push(m), report: (m) => said.push(m) });
    return { warned, said };
  };

  it('changes only the model line of the named agent and reports it', () => {
    const { warned, said } = apply([['qa', 'pro']]);
    expect(readFileSync(agentPath('qa'), 'utf8')).toBe(shipped('qa').replace('\nmodel: flash\n', '\nmodel: pro\n'));
    expect(warned).toEqual([]);
    expect(said).toEqual(['code-conductor: set the Antigravity model tiers from .claude/conductor.json: qa=pro']);
  });

  it('writes and reports nothing without an override', () => {
    expect(apply([])).toEqual({ warned: [], said: [] });
  });

  it.skipIf(!CAN_SYMLINK)('does not write through a symlink planted at the agent file', () => {
    const outside = join(cwd, 'outside.txt');
    writeFileSync(outside, 'keep');
    mkdirSync(join(cwd, ...AGENTS), { recursive: true });
    symlinkSync(outside, agentPath('qa'));
    apply([['qa', 'pro']]);
    expect(readFileSync(outside, 'utf8')).toBe('keep');
    expect(readFileSync(agentPath('qa'), 'utf8')).toContain('\nmodel: pro\n');
  });
});
