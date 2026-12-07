import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPages } from '../../.github/wiki/wiki-gen.mjs';
import { adaptPage, generateDocs } from '../../docs-site/scripts/generate-docs.mjs';
import sidebars from '../../docs-site/sidebars.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sitePages = () => listPages(ROOT).filter((p) => p !== '_Sidebar');

let tmp;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), 'cc-docs-site-test-')); });
afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });

// The sidebar is the only place a page can enter the site, so a template missing here
// is a page silently absent from Pages. This derives the expectation from listPages:
// adding a wiki page fails this test until the page is given a category.
describe('the site sidebar against the wiki templates', () => {
  const sidebarDocs = sidebars.docs.flatMap((category) => category.items);

  it('references every wiki page exactly once', () => {
    expect([...sidebarDocs].sort()).toEqual(sitePages());
  });

  it('holds only labelled, non-empty categories of plain doc ids', () => {
    for (const entry of sidebars.docs) {
      expect(entry.type).toBe('category');
      expect(entry.label).toBeTruthy();
      expect(entry.items.length).toBeGreaterThan(0);
      for (const item of entry.items) expect(typeof item).toBe('string');
    }
  });
});

describe('generateDocs on this repository', () => {
  it('writes every page except the sidebar, with markers resolved', async () => {
    const out = join(tmp, 'docs');
    const written = await generateDocs({ outDir: out, projectRoot: ROOT });
    expect(written).toEqual(sitePages());
    const names = readdirSync(out).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
    expect(names).toEqual(written);
    const built = written.map((p) => readFileSync(join(out, `${p}.md`), 'utf8')).join('\n');
    expect(built).not.toContain('<!-- wiki-gen:');
  });

  it('gives Home the root slug and leaves the other pages bare', async () => {
    const out = join(tmp, 'docs');
    await generateDocs({ outDir: out, projectRoot: ROOT });
    expect(readFileSync(join(out, 'Home.md'), 'utf8')).toMatch(/^---\nslug: \/\n---\n/);
    expect(readFileSync(join(out, 'FAQ.md'), 'utf8')).not.toMatch(/^---/);
  });

  it('rewrites every internal link to a relative .md target', async () => {
    const out = join(tmp, 'docs');
    const written = await generateDocs({ outDir: out, projectRoot: ROOT });
    const bare = new RegExp(`\\]\\((${written.join('|')})[)#]`);
    for (const page of written) {
      expect(readFileSync(join(out, `${page}.md`), 'utf8')).not.toMatch(bare);
    }
  });
});

describe('adaptPage', () => {
  const pages = ['Alpha', 'Beta'];

  it('rewrites page links, keeping anchors, external URLs and unknown targets', () => {
    const text = 'See [A](Alpha), [B](Beta#part), [x](https://example.com/Alpha) and [m](Missing).';
    const adapted = adaptPage('FAQ', text, pages);
    expect(adapted).toContain('](Alpha.md)');
    expect(adapted).toContain('](Beta.md#part)');
    expect(adapted).toContain('](https://example.com/Alpha)');
    expect(adapted).toContain('](Missing)');
  });

  it('adds the root slug to Home only', () => {
    expect(adaptPage('Home', '# Home\n', pages)).toBe('---\nslug: /\n---\n\n# Home\n');
    expect(adaptPage('Alpha', '# Alpha\n', pages)).toBe('# Alpha\n');
  });
});
