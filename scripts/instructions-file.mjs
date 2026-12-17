// scripts/instructions-file.mjs
// BUG-118: the one place that decides which file holds the project rules. A --codex install
// writes them to AGENTS.md, the file Codex reads; a Claude Code install writes CLAUDE.md.
// AGENTS.md wins only when it carries code-conductor's managed block, so an AGENTS.md written
// for another tool never hides the CLAUDE.md a Claude Code install reads.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CLAUDE_MD = 'CLAUDE.md';
export const AGENTS_MD = 'AGENTS.md';
// A literal, not an import: from .claude/scripts the installer engine may be absent.
// Pinned to lib/installer/merge-md.mjs's SENTINEL_START by tests/scripts/instructions-file.test.js.
export const MANAGED_START = '<!-- cc:managed:start -->';

export function instructionsFileName(root) {
  try {
    if (readFileSync(join(root, AGENTS_MD), 'utf8').includes(MANAGED_START)) return AGENTS_MD;
  } catch { /* absent or unreadable: CLAUDE.md, as before BUG-118 */ }
  return CLAUDE_MD;
}

export const instructionsFile = (root) => join(root, instructionsFileName(root));
