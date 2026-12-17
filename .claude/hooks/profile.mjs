// Resolves the conductor profile (FEAT-085). strict is the default so that an
// install with no choice behaves exactly as it did before profiles existed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROFILES = ['strict', 'lean'];

export function resolveProfile(cwd = process.cwd(), env = process.env) {
  if (PROFILES.includes(env.CC_PROFILE)) return env.CC_PROFILE;
  try {
    const raw = readFileSync(join(cwd, '.claude', 'conductor.json'), 'utf8');
    const { profile } = JSON.parse(raw);
    return PROFILES.includes(profile) ? profile : 'strict';
  } catch {
    return 'strict';
  }
}
