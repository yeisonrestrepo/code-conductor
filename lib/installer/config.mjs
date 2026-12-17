import { readFileSync, writeFileSync, existsSync, lstatSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
// The shipped resolver owns the profile list, so the installer cannot accept a value
// the hooks would reject.
import { PROFILES } from '../../project-template/.claude/hooks/profile.mjs';

const LEVELS = ['MIN', 'INFO', 'VERBOSE'];

export function normalizeVerbosity(value) {
  if (typeof value !== 'string') return null;
  const m = /(?:VERBOSITY:\s*)?\b(MIN|INFO|VERBOSE)\b/i.exec(value.trim());
  return m ? m[1].toUpperCase() : null;
}

function setLevelLine(content, level) {
  if (/VERBOSITY:\s*\S+/i.test(content)) return content.replace(/VERBOSITY:\s*\S+/i, `VERBOSITY: ${level}`);
  return `${content.replace(/\s*$/, '')}\n\nVERBOSITY: ${level}\n`;
}

export function writeVerbosity(home, assetRoot, requested, flagGiven) {
  const file = join(home, '.claude', 'memory', 'verbosity.md');
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) copyFileSync(join(assetRoot, 'global', 'memory', 'verbosity.md'), file);
  const content = readFileSync(file, 'utf8');

  if (flagGiven) {
    const valid = normalizeVerbosity(typeof requested === 'string' ? requested : '');
    const level = valid || 'MIN';
    writeFileSync(file, setLevelLine(content, level), 'utf8');
    return { level, warn: valid ? null : `code-conductor: invalid --verbosity '${requested}', using MIN` };
  }
  const current = normalizeVerbosity(content);
  if (current) return { level: current, warn: null };
  writeFileSync(file, setLevelLine(content, 'MIN'), 'utf8');
  return { level: 'MIN', warn: 'code-conductor: verbosity.md unreadable, reset to MIN' };
}

// FEAT-084: the installer records a profile only when --profile was given, so an
// install with no flag writes no file and resolveProfile falls back to strict.
function readConfig(file) {
  try {
    // Strip a UTF-8 BOM as resolveProfile does: PowerShell 5.1 writes one, and a
    // failed parse here would drop the operator's other keys.
    const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function isAbsentOrRegular(file) {
  try {
    return lstatSync(file).isFile();
  } catch (e) {
    if (e.code === 'ENOENT') return true;
    throw e;
  }
}

export function writeProfile(cwd, requested, flagGiven) {
  if (!flagGiven) return { profile: null, warn: null };
  const wanted = typeof requested === 'string' ? requested.trim().toLowerCase() : '';
  const valid = PROFILES.includes(wanted);
  const profile = valid ? wanted : 'strict';
  const file = join(cwd, '.claude', 'conductor.json');
  mkdirSync(dirname(file), { recursive: true });
  // A cloned repository can ship conductor.json as a symlink to, say, a shell rc file;
  // writing through it would overwrite that file, so only an absent or regular file is written.
  if (!isAbsentOrRegular(file)) {
    return { profile: null, warn: 'code-conductor: .claude/conductor.json is not a regular file; no profile was written' };
  }
  writeFileSync(file, `${JSON.stringify({ ...readConfig(file), profile }, null, 2)}\n`, 'utf8');
  return { profile, warn: valid ? null : `code-conductor: invalid --profile '${requested ?? ''}', using strict` };
}

// conductor-version.md is a plain data file, NOT markdown prose: exactly one bare
// semver line plus a trailing newline (e.g. "1.22.0\n"). No frontmatter, no heading.
// This matches the legacy install.sh contract, which reads it with `cat` and string-
// compares against the bare VERSION file, so any decoration would break the compare.
export function writeVersionFile(home, version) {
  const file = join(home, '.claude', 'memory', 'conductor-version.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${version}\n`, 'utf8');
}
