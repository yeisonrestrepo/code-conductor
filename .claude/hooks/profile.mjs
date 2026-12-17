// Resolves the conductor profile (FEAT-084). strict is the default so that an
// install with no choice behaves exactly as it did before profiles existed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROFILES = ['strict', 'lean'];

// Trimmed and lower-cased, like the installer's --profile, so CC_PROFILE=Lean and a
// hand-edited "Lean" in conductor.json both resolve.
const normalise = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

export function resolveProfile(cwd = process.cwd(), env = process.env) {
  const fromEnv = normalise(env.CC_PROFILE);
  if (PROFILES.includes(fromEnv)) return fromEnv;
  try {
    // PowerShell 5.1 `Set-Content -Encoding utf8` writes a BOM, which JSON.parse rejects.
    const raw = readFileSync(join(cwd, '.claude', 'conductor.json'), 'utf8').replace(/^\uFEFF/, '');
    const profile = normalise(JSON.parse(raw).profile);
    return PROFILES.includes(profile) ? profile : 'strict';
  } catch {
    return 'strict';
  }
}
