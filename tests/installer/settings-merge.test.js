import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeSettingsFile, entryMatches, matchingFingerprints } from '../../lib/installer/settings-merge.mjs';
import { MERGE_OWNED_KEYS, PROJECT_SETTINGS_FINGERPRINTS } from '../../lib/installer/host-owned.mjs';

const FPS = ['pre-tool-use.mjs', 'post-compact.sh', 'verbosity-remind.sh'];
const TPL = {
  hooks: {
    PreToolUse: [{ matcher: 'Read|Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] }],
    PostCompact: [{ hooks: [
      { type: 'command', command: 'bash .claude/hooks/post-compact.sh' },
      { type: 'command', command: 'powershell .claude/hooks/post-compact.ps1' },
    ] }],
  },
  permissions: { allow: [], deny: [] },
};
const HOST_ENTRY = { matcher: '', hooks: [{ type: 'command', command: 'bash /home/me/my-own-hook.sh' }] };

let dir, tpl, sp;
const write = (p, o) => writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`, 'utf8');
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cc-sm-'));
  tpl = join(dir, 'template.json');
  sp = join(dir, 'settings.json');
  write(tpl, TPL);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('entryMatches', () => {
  it('matches on any command in the entry and tolerates junk', () => {
    expect(entryMatches({ hooks: [{ command: 'x' }, { command: 'run post-compact.sh now' }] }, 'post-compact.sh')).toBe(true);
    expect(entryMatches({ hooks: [{ command: 'x' }] }, 'post-compact.sh')).toBe(false);
    expect(entryMatches(null, 'x')).toBe(false);
    expect(entryMatches({ hooks: 'nope' }, 'x')).toBe(false);
    expect(entryMatches({ hooks: [null, { command: 7 }] }, 'x')).toBe(false);
  });
  it('reports every fingerprint an entry carries', () => {
    const e = { hooks: [{ command: 'a pre-tool-use.mjs b' }, { command: 'c post-compact.sh d' }] };
    expect(matchingFingerprints(e, FPS)).toEqual(['pre-tool-use.mjs', 'post-compact.sh']);
  });
});

describe('mergeSettingsFile: fresh and degenerate targets', () => {
  it('writes the template verbatim when settings.json is absent', () => {
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('created');
    expect(readFileSync(sp, 'utf8')).toBe(readFileSync(tpl, 'utf8'));
    expect(read(sp).permissions).toEqual({ allow: [], deny: [] });
  });
  it('reports a missing template instead of throwing', () => {
    expect(mergeSettingsFile(join(dir, 'nope.json'), sp, FPS)).toBe('skipped-missing-template');
    expect(existsSync(sp)).toBe(false);
  });
  it('skips a directory at the target path', () => {
    mkdirSync(sp);
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('skipped-dir');
  });
  it.skipIf(!CAN_SYMLINK)('skips a dangling symlink rather than replacing it with a file', () => {
    symlinkSync(join(dir, 'gone.json'), sp);
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('skipped-dangling');
    expect(lstatSync(sp).isSymbolicLink()).toBe(true);
  });
  it('treats a whitespace-only file as empty and merges without a backup', () => {
    writeFileSync(sp, '  \n');
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('merged');
    expect(readdirSync(dir).some((n) => n.includes('malformed-backup'))).toBe(false);
    expect(read(sp).hooks.PreToolUse).toHaveLength(1);
  });
});

describe('mergeSettingsFile: host preservation', () => {
  it('leaves a host-added entry present and unmodified', () => {
    write(sp, { hooks: { PreToolUse: [HOST_ENTRY] } });
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('merged');
    const arr = read(sp).hooks.PreToolUse;
    expect(arr[0]).toEqual(HOST_ENTRY);
    expect(arr).toHaveLength(2);
  });
  it('leaves a host-modified permissions block byte-identical, including a removed grant', () => {
    const permissions = { allow: ['Bash(grep:*)'], deny: ['Bash(curl:*)'] };
    write(sp, { permissions, hooks: {} });
    mergeSettingsFile(tpl, sp, FPS);
    expect(read(sp).permissions).toEqual(permissions);
  });
  it('writes no top-level key outside MERGE_OWNED_KEYS', () => {
    const host = {
      permissions: { allow: ['Bash(ls:*)'], deny: [] },
      env: { FOO: 'bar' },
      statusLine: { type: 'command', command: 'echo hi' },
      model: 'claude-opus-5',
      somethingClaudeCodeAddsLater: { a: 1 },
    };
    write(sp, host);
    mergeSettingsFile(tpl, sp, FPS);
    const after = read(sp);
    for (const [k, v] of Object.entries(host)) expect(after[k]).toEqual(v);
    const added = Object.keys(after).filter((k) => !(k in host));
    expect(added.every((k) => MERGE_OWNED_KEYS.includes(k))).toBe(true);
    expect(added).toEqual(['hooks']);
  });
});

describe('mergeSettingsFile: owned entries', () => {
  it('replaces a conductor entry in position when its command changed', () => {
    const stale = { matcher: 'Write', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
    write(sp, { hooks: { PreToolUse: [HOST_ENTRY, stale, { matcher: 'z', hooks: [{ command: 'tail' }] }] } });
    mergeSettingsFile(tpl, sp, FPS);
    const arr = read(sp).hooks.PreToolUse;
    expect(arr).toHaveLength(3);
    expect(arr[0]).toEqual(HOST_ENTRY);
    expect(arr[1].matcher).toBe('Read|Bash');
    expect(arr[2].matcher).toBe('z');
  });
  it('collapses a duplicated conductor entry to one, keeping the first position', () => {
    const owned = { matcher: 'old', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
    write(sp, { hooks: { PreToolUse: [owned, HOST_ENTRY, owned] } });
    mergeSettingsFile(tpl, sp, FPS);
    const arr = read(sp).hooks.PreToolUse;
    expect(arr).toHaveLength(2);
    expect(arr[0].matcher).toBe('Read|Bash');
    expect(arr[1]).toEqual(HOST_ENTRY);
  });
  // The shipped template over the entry a 1.35.0 install wrote: R7 is dead on a host the
  // merge leaves on the old matcher, because the hook is never invoked for Agent. The whole
  // entry is compared, so a merge that dropped Read through Bash (Guards 1-5) fails too.
  it('[FEAT-011 AC3a] carries the shipped Agent and SendMessage matcher over a 1.35.0 entry', () => {
    const shipped = fileURLToPath(new URL('../../project-template/.claude/settings.json', import.meta.url));
    const earlier = { matcher: 'Read|Write|Edit|create_file|write_file|Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
    write(sp, { hooks: { PreToolUse: [HOST_ENTRY, earlier] } });
    mergeSettingsFile(shipped, sp, PROJECT_SETTINGS_FINGERPRINTS);
    const arr = read(sp).hooks.PreToolUse;
    expect(arr).toHaveLength(2);
    expect(arr[0]).toEqual(HOST_ENTRY);
    expect(arr[1]).toEqual(read(shipped).hooks.PreToolUse[0]);
    expect(arr[1].matcher.split('|')).toEqual(expect.arrayContaining(['Agent', 'SendMessage']));
  });
  // A host installed before BUG-061 holds the cwd-relative command. The pre-tool-use.mjs
  // fingerprint must replace it in place, leaving one entry that carries the rooted command.
  it('[BUG-061] AC5 replaces the cwd-relative hook command with the rooted one', () => {
    const shipped = fileURLToPath(new URL('../../project-template/.claude/settings.json', import.meta.url));
    const earlier = { matcher: 'Read|Write|Edit|create_file|write_file|Bash|Agent|SendMessage', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
    write(sp, { hooks: { PreToolUse: [HOST_ENTRY, earlier] } });
    mergeSettingsFile(shipped, sp, PROJECT_SETTINGS_FINGERPRINTS);
    const commands = read(sp).hooks.PreToolUse.flatMap(e => e.hooks.map(h => h.command));
    expect(commands.filter(c => c.includes('pre-tool-use.mjs'))).toEqual([`node --input-type=commonjs -e "import(require('url').pathToFileURL(require('path').resolve(process.env.CLAUDE_PROJECT_DIR||'.','.claude/hooks/pre-tool-use.mjs')).href)"`]);
    expect(read(sp).hooks.PreToolUse[0]).toEqual(HOST_ENTRY);
  });
  // A host installed before BUG-113 holds the bash and PowerShell entries side by side. The
  // post-compact.sh and verbosity-remind.sh fingerprints must replace both entries with the
  // launcher ones, keeping the host's own entry in its place.
  it('[BUG-113] AC6 replaces the bash and PowerShell hook entries with the launcher ones', () => {
    const shipped = fileURLToPath(new URL('../../project-template/.claude/settings.json', import.meta.url));
    const earlierPostCompact = { hooks: [{"type": "command", "command": "bash -c 'h=\".claude/hooks/post-compact.sh\"; [ -f \"$h\" ] && bash \"$h\" || exit 0'"}, {"type": "command", "command": "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \".claude/hooks/post-compact.ps1\""}] };
    const earlierPrompt = { matcher: '', hooks: [{"type": "command", "command": "bash -c 'set +e; _dir=\"${PWD:-}\"; _prev=\"\"; _iters=0; while [ \"$_dir\" != \"$_prev\" ] && [ \"$_iters\" -lt 40 ]; do _h=\"$_dir/.claude/hooks/verbosity-remind.sh\"; [ -f \"$_h\" ] && [ -r \"$_h\" ] && { bash \"$_h\"; exit $?; }; _prev=\"$_dir\"; _dir=\"${_dir%/*}\"; [ -z \"$_dir\" ] && _dir=/; _iters=$((_iters+1)); done; exit 0'"}, {"type": "command", "command": "bash -c 'set +e; _dir=\"${PWD:-}\"; _prev=\"\"; _i=0; while [ \"$_dir\" != \"$_prev\" ] && [ \"$_i\" -lt 40 ]; do _h=\"$_dir/.claude/hooks/context-guard.sh\"; [ -f \"$_h\" ] && [ -r \"$_h\" ] && { CC_PROJECT_ROOT=\"$_dir\" bash \"$_h\"; exit $?; }; _prev=\"$_dir\"; _dir=\"${_dir%/*}\"; [ -z \"$_dir\" ] && _dir=/; _i=$((_i+1)); done; exit 0'"}, {"type": "command", "command": "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \".claude/hooks/context-guard.ps1\""}] };
    write(sp, { hooks: { PostCompact: [earlierPostCompact], UserPromptSubmit: [HOST_ENTRY, earlierPrompt] } });
    mergeSettingsFile(shipped, sp, PROJECT_SETTINGS_FINGERPRINTS);
    const after = read(sp).hooks;
    const template = read(shipped).hooks;
    expect(after.PostCompact).toEqual(template.PostCompact);
    expect(after.UserPromptSubmit).toEqual([HOST_ENTRY, ...template.UserPromptSubmit]);
    const commands = Object.values(after).flatMap(entries => entries.flatMap(e => e.hooks.map(h => h.command)));
    expect(commands.filter(c => c.includes('powershell'))).toEqual([]);
  });
  it('is byte-identical on a second run of an unchanged release', () => {
    write(sp, { hooks: { PreToolUse: [HOST_ENTRY] }, permissions: { allow: ['Bash(ls:*)'] } });
    mergeSettingsFile(tpl, sp, FPS);
    const first = readFileSync(sp, 'utf8');
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('unchanged');
    expect(readFileSync(sp, 'utf8')).toBe(first);
  });
  // (#96) A CRLF checkout of the template must not cost one spurious rewrite.
  it('is byte-identical on a second run of a CRLF template', () => {
    writeFileSync(tpl, `${JSON.stringify(TPL, null, 2)}\n`.replace(/\n/g, '\r\n'), 'utf8');
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('created');
    const first = readFileSync(sp, 'utf8');
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('unchanged');
    expect(readFileSync(sp, 'utf8')).toBe(first);
  });
  it('leaves a CRLF host alone when the merge changes nothing', () => {
    const host = `${JSON.stringify({ ...TPL, permissions: { allow: ['Bash(ls:*)'] } }, null, 2)}\n`.replace(/\n/g, '\r\n');
    writeFileSync(sp, host, 'utf8');
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('unchanged');
    expect(readFileSync(sp, 'utf8')).toBe(host);
  });
  it('treats a non-array hook event as absent without discarding sibling events', () => {
    write(sp, { hooks: { PreToolUse: 'nonsense', UserPromptSubmit: [HOST_ENTRY] } });
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('merged');
    const after = read(sp);
    expect(after.hooks.PreToolUse).toHaveLength(1);
    expect(after.hooks.UserPromptSubmit).toEqual([HOST_ENTRY]);
  });
});

describe('mergeSettingsFile: malformed', () => {
  it('backs up invalid JSON and writes the template so the host keeps a working file', () => {
    writeFileSync(sp, '{ not: valid, }');
    expect(mergeSettingsFile(tpl, sp, FPS, { now: new Date('2026-07-05T12:34:56Z') })).toBe('malformed-replaced');
    expect(readdirSync(dir).filter((n) => n.includes('malformed-backup')))
      .toEqual(['settings.json.malformed-backup.20260705T123456Z']);
    expect(readFileSync(join(dir, 'settings.json.malformed-backup.20260705T123456Z'), 'utf8')).toBe('{ not: valid, }');
    expect(read(sp).hooks.PreToolUse).toHaveLength(1);
  });
  it('treats an array root as malformed', () => {
    writeFileSync(sp, '[]');
    expect(mergeSettingsFile(tpl, sp, FPS, { now: new Date('2026-07-05T12:34:56Z') })).toBe('malformed-replaced');
  });
});

describe('mergeSettingsFile: symlink', () => {
  it.skipIf(!CAN_SYMLINK)('writes through the link and leaves it a link', () => {
    const real = join(dir, 'real-settings.json');
    write(real, { hooks: { PreToolUse: [HOST_ENTRY] } });
    symlinkSync(real, sp);
    expect(mergeSettingsFile(tpl, sp, FPS)).toBe('merged');
    expect(lstatSync(sp).isSymbolicLink()).toBe(true);
    expect(read(real).hooks.PreToolUse).toHaveLength(2);
  });
});

describe('mergeSettingsFile: legacy fingerprints (BUG-094)', () => {
  const FPS_CODEX = ['conductor-guard.mjs'];
  const LEGACY = { 'conductor-guard.mjs': ['node .claude/hooks/pre-tool-use.mjs'] };
  const SHIPPED = { matcher: '.*', hooks: [{ type: 'command', command: 'node -e "conductor-guard.mjs"' }] };
  const OLD = { matcher: '.*', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs' }] };
  const HOST_ENTRY2 = { matcher: '', hooks: [{ type: 'command', command: 'bash /home/me/other-hook.sh' }] };
  const SIMILAR = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node tools/my-pre-tool-use.mjs' }] };
  const NEAR_COPY = { matcher: '.*', hooks: [{ type: 'command', command: 'node .claude/hooks/pre-tool-use.mjs --log' }] };
  const preToolUse = () => read(sp).hooks.PreToolUse;
  const run = (hostEntries, options) => {
    write(tpl, { hooks: { PreToolUse: [SHIPPED] } });
    write(sp, { hooks: { PreToolUse: hostEntries } });
    return mergeSettingsFile(tpl, sp, FPS_CODEX, options);
  };

  it('replaces a legacy-only entry in place and reports legacy-replaced', () => {
    expect(run([HOST_ENTRY, OLD, HOST_ENTRY2], { legacyCommands: LEGACY })).toBe('legacy-replaced');
    expect(preToolUse()).toEqual([HOST_ENTRY, SHIPPED, HOST_ENTRY2]);
  });
  it('leaves a host that is already the merged result unchanged', () => {
    expect(run([HOST_ENTRY, SHIPPED, HOST_ENTRY2], { legacyCommands: LEGACY })).toBe('unchanged');
  });
  it('treats an entry carrying both fingerprints as the current entry', () => {
    const both = { matcher: '.*', hooks: [{ type: 'command', command: 'node -e "conductor-guard.mjs" pre-tool-use.mjs' }] };
    expect(run([both], { legacyCommands: LEGACY })).toBe('merged');
    expect(preToolUse()).toEqual([SHIPPED]);
  });
  it('collapses duplicate legacy entries into one shipped entry', () => {
    expect(run([OLD, OLD], { legacyCommands: LEGACY })).toBe('legacy-replaced');
    expect(preToolUse()).toEqual([SHIPPED]);
  });
  it('drops a legacy entry that trails the current one', () => {
    expect(run([SHIPPED, OLD], { legacyCommands: LEGACY })).toBe('legacy-replaced');
    expect(preToolUse()).toEqual([SHIPPED]);
  });
  it('keeps a host entry whose command only contains the legacy file name (BUG-096)', () => {
    expect(run([SIMILAR], { legacyCommands: LEGACY })).toBe('merged');
    expect(preToolUse()).toEqual([SIMILAR, SHIPPED]);
  });
  it('keeps a host entry that extends the legacy command (BUG-096)', () => {
    expect(run([NEAR_COPY], { legacyCommands: LEGACY })).toBe('merged');
    expect(preToolUse()).toEqual([NEAR_COPY, SHIPPED]);
  });
  it('replaces the exact legacy entry and keeps a similar-named one in place (BUG-096)', () => {
    expect(run([SIMILAR, OLD, HOST_ENTRY2], { legacyCommands: LEGACY })).toBe('legacy-replaced');
    expect(preToolUse()).toEqual([SIMILAR, SHIPPED, HOST_ENTRY2]);
  });
  it('creates the file when the host has none', () => {
    write(tpl, { hooks: { PreToolUse: [SHIPPED] } });
    expect(mergeSettingsFile(tpl, sp, FPS_CODEX, { legacyCommands: LEGACY })).toBe('created');
  });
  it('keeps the legacy entry and appends ours when no legacy list is passed', () => {
    expect(run([HOST_ENTRY, OLD, HOST_ENTRY2])).toBe('merged');
    expect(preToolUse()).toEqual([HOST_ENTRY, OLD, HOST_ENTRY2, SHIPPED]);
  });
  it('writes the same bytes with an empty legacy map as without the option', () => {
    const host = { hooks: { PreToolUse: [HOST_ENTRY] }, model: 'x' };
    write(tpl, TPL);
    write(sp, host);
    mergeSettingsFile(tpl, sp, FPS);
    const without = readFileSync(sp, 'utf8');
    write(sp, host);
    mergeSettingsFile(tpl, sp, FPS, { legacyCommands: {} });
    expect(readFileSync(sp, 'utf8')).toBe(without);
  });
});

// FEAT-048 slice 8: Antigravity's PreInvocation is a flat list of { type, command } handlers.
describe('mergeSettingsFile: flat handlers (FEAT-048)', () => {
  const FPS_AGY = ['conductor-guard.mjs', 'conductor-context.mjs'];
  const GUARD = { matcher: '.*', hooks: [{ type: 'command', command: 'node hooks/conductor-guard.mjs' }] };
  const OURS = { type: 'command', command: 'node hooks/conductor-context.mjs' };
  const HOST_FLAT = { type: 'command', command: './scripts/reminder.sh' };
  const run = (host) => {
    write(tpl, { hooks: { PreToolUse: [GUARD], PreInvocation: [OURS] } });
    if (host) write(sp, host);
    return mergeSettingsFile(tpl, sp, FPS_AGY);
  };

  it('matches a flat handler by its own command', () => {
    expect(entryMatches(OURS, 'conductor-context.mjs')).toBe(true);
    expect(entryMatches(HOST_FLAT, 'conductor-context.mjs')).toBe(false);
    expect(entryMatches({ command: 7 }, 'x')).toBe(false);
  });
  it('adds the flat entry once beside a host flat handler, and a re-run is unchanged', () => {
    expect(run({ hooks: { PreInvocation: [HOST_FLAT] } })).toBe('merged');
    expect(read(sp).hooks.PreInvocation).toEqual([HOST_FLAT, OURS]);
    expect(read(sp).hooks.PreToolUse).toEqual([GUARD]);
    expect(mergeSettingsFile(tpl, sp, FPS_AGY)).toBe('unchanged');
  });
  it('replaces an older flat entry of ours in place', () => {
    const old = { type: 'command', command: 'node hooks/conductor-context.mjs --old' };
    run({ hooks: { PreInvocation: [old, HOST_FLAT] } });
    expect(read(sp).hooks.PreInvocation).toEqual([OURS, HOST_FLAT]);
  });
});
