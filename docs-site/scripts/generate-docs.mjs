// docs-site/scripts/generate-docs.mjs
// Adapts the wiki templates into the Docusaurus docs tree. The source of truth stays
// .github/wiki/pages/ + wiki-gen.mjs, exactly as the wiki does today: this script only
// renders the templates, rewrites their wiki-style page links to relative .md links
// Docusaurus resolves to routes, and gives Home the site's root slug. Zero dependencies.
//
// REPO-ONLY, like wiki-gen.mjs, and deliberately not under tools/: that directory holds
// release-critical instruments, each named in the README and counted by repo-invariants.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateWiki } from '../../.github/wiki/wiki-gen.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SITE_DOCS_DIR = resolve(HERE, '..', 'docs');
export const REPO_ROOT = resolve(HERE, '..', '..');

// `](Page)` and `](Page#anchor)` become `](Page.md)` and `](Page.md#anchor)` for pages
// that exist; anything else — external URLs included — is left as written. Page names
// hold only word characters and hyphens, so joining them into a pattern is safe.
export function adaptPage(name, text, pages) {
  const link = new RegExp(`\\]\\((${pages.join('|')})(#[^)]*)?\\)`, 'g');
  const body = text.replace(link, (_, page, anchor = '') => `](${page}.md${anchor})`);
  return name === 'Home' ? `---\nslug: /\n---\n\n${body}` : body;
}

// All-or-nothing, same contract as generateWiki: the pages render into a scratch
// directory first, so a broken source never leaves a half-built docs tree behind.
export async function generateDocs({ outDir, projectRoot = REPO_ROOT }) {
  const scratch = mkdtempSync(join(tmpdir(), 'cc-docs-site-'));
  try {
    const pages = (await generateWiki({ outDir: scratch, projectRoot })).filter((p) => p !== '_Sidebar');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    for (const page of pages) {
      const text = readFileSync(join(scratch, `${page}.md`), 'utf8');
      writeFileSync(join(outDir, `${page}.md`), adaptPage(page, text, pages));
    }
    return pages;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main(argv) {
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : SITE_DOCS_DIR;
  if (!out) {
    console.error('usage: generate-docs.mjs [--out <dir>]');
    process.exit(2);
  }
  try {
    const written = await generateDocs({ outDir: out });
    console.log(`generate-docs: wrote ${written.length} pages to ${out}`);
  } catch (e) {
    console.error(`generate-docs: nothing written, ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
