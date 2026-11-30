import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIREMENTS_SECTIONS, checkRequirements } from '../../scripts/requirements.mjs';

const SCRIPT = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'scripts/requirements.mjs');

// FEAT-032: the fixed shape the analyst writes and /cc-spec consumes.
const BODIES = {
  Problem: 'Users cannot export reports.',
  Users: 'Account admins.',
  'User Stories': '- As an admin, I want a CSV export, so that I can audit usage.',
  Requirements: '- R1: Export every visible column.\n- R2: Name the file after the report.',
  Constraints: 'None.',
  'Similar Features': 'The PDF export in src/export/pdf.js.',
  'Open Questions': 'None.',
};
const doc = (bodies = BODIES, title = '# Requirements: CSV export', order = REQUIREMENTS_SECTIONS) =>
  [title, '', ...order.flatMap((s) => [`## ${s}`, bodies[s], ''])].join('\n');

describe('checkRequirements [FEAT-032 E1]', () => {
  it('names the seven sections in their fixed order', () => {
    expect(REQUIREMENTS_SECTIONS).toEqual(['Problem', 'Users', 'User Stories', 'Requirements', 'Constraints', 'Similar Features', 'Open Questions']);
  });

  it('accepts a complete document, in LF and in CRLF', () => {
    expect(checkRequirements(doc())).toEqual([]);
    expect(checkRequirements(doc().replace(/\n/g, '\r\n'))).toEqual([]);
  });

  it.each([
    ['no title line', doc(BODIES, '# Notes'), 'the first line is not "# Requirements: <title>"'],
    ['an empty title', doc(BODIES, '# Requirements: '), 'the first line is not "# Requirements: <title>"'],
    ['a missing section', doc(BODIES, undefined, REQUIREMENTS_SECTIONS.filter((s) => s !== 'Users')), 'section "Users" is missing'],
    ['a duplicated section', doc(BODIES, undefined, [...REQUIREMENTS_SECTIONS, 'Constraints']), 'section "Constraints" appears 2 times'],
    ['sections out of order', doc(BODIES, undefined, ['Users', 'Problem', ...REQUIREMENTS_SECTIONS.slice(2)]), 'sections are not in the order Problem, Users, User Stories, Requirements, Constraints, Similar Features, Open Questions'],
    ['an empty section', doc({ ...BODIES, Constraints: '' }), 'section "Constraints" is empty'],
    ['a story in the wrong form', doc({ ...BODIES, 'User Stories': '- Admins want CSV.' }), 'user story "- Admins want CSV." is not "- As a <user>, I want <goal>, so that <benefit>"'],
    ['no story', doc({ ...BODIES, 'User Stories': 'Admins want CSV.' }), 'section "User Stories" has no "- As a ..." bullet'],
    ['a requirement without an id', doc({ ...BODIES, Requirements: '- Export columns.' }), 'requirement "- Export columns." is not "- R<n>: <text>"'],
    ['a gap in the ids', doc({ ...BODIES, Requirements: '- R1: a\n- R3: b' }), 'requirement "- R3: b" should be R2'],
    ['no requirement', doc({ ...BODIES, Requirements: 'Export things.' }), 'section "Requirements" has no "- R1: ..." bullet'],
  ])('names %s', (_label, text, problem) => {
    expect(checkRequirements(text)).toContain(problem);
  });

  it('names an unknown section', () => {
    expect(checkRequirements(`${doc()}\n## Notes\nx\n`)).toContain('section "Notes" is not part of the fixed shape');
  });

  // PR #385 review: valid documents the first version rejected.
  it('reads only column-0 "- " lines as bullets, so an indented sub-bullet is detail', () => {
    const text = doc({
      ...BODIES,
      'User Stories': '- As an admin, I want a CSV export, so that I can audit usage.\n  - Includes hidden columns.',
      Requirements: '- R1: Export every visible column.\n  - Dates use ISO 8601.\n- R2: Name the file after the report.',
    });
    expect(checkRequirements(text)).toEqual([]);
  });

  it.each(['User Stories', 'Requirements'])('accepts None. as the body of %s, as every section allows', (name) => {
    expect(checkRequirements(doc({ ...BODIES, [name]: 'None.' }))).toEqual([]);
  });

  it('numbers requirements against the well-formed R bullets only', () => {
    const problems = checkRequirements(doc({ ...BODIES, Requirements: '- R1: a\n- oops\n- R2: b' }));
    expect(problems).toEqual(['requirement "- oops" is not "- R<n>: <text>"']);
  });

  it('ignores a "## " line inside a fenced block', () => {
    expect(checkRequirements(doc({ ...BODIES, Problem: 'The export prints:\n```\n## Header\n```' }))).toEqual([]);
  });

  it('strips a UTF-8 byte order mark before the title check', () => {
    expect(checkRequirements(`﻿${doc()}`)).toEqual([]);
  });
});

describe('requirements.mjs check [FEAT-032 E1]', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cc-req-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const check = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };

  it('prints complete and exits 0 for a complete document', () => {
    writeFileSync(join(dir, 'x-requirements.md'), doc());
    expect(check('check', join(dir, 'x-requirements.md'))).toEqual({ status: 0, out: 'REQUIREMENTS: complete', err: '' });
  });

  it('prints incomplete with one line per problem and exits 1', () => {
    writeFileSync(join(dir, 'x-requirements.md'), doc({ ...BODIES, Problem: '', Users: '' }));
    expect(check('check', join(dir, 'x-requirements.md'))).toEqual({
      status: 1, out: 'REQUIREMENTS: incomplete\n- section "Problem" is empty\n- section "Users" is empty', err: '',
    });
  });

  it.each([[[]], [['check']], [['lint', 'a.md']]])('exits 2 with the usage line for %j', (args) => {
    expect(check(...args)).toEqual({ status: 2, out: '', err: 'requirements: usage: requirements.mjs check <path>' });
  });

  it('exits 2 naming an unreadable file', () => {
    const r = check('check', join(dir, 'missing.md'));
    expect(r.status).toBe(2);
    expect(r.err).toMatch(/^requirements: cannot read .*missing\.md/);
  });
});
