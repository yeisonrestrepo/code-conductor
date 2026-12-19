// Architectural fitness functions [ARCH-011]: rules that hold for a whole installed layout, checked on real
// installs in temporary folders. docs/fitness-functions.md gives each rule's reason and how to change it.
import { describe, it, expect, afterAll } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAN_SYMLINK } from '../helpers/can-symlink.js';
import { writeProfile } from '../../lib/installer/config.mjs';
import { deployProject } from '../../lib/installer/deploy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const made = [];
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

function tempDir() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-fitness-')));
  made.push(dir);
  return dir;
}

const install = (dir, flags) => deployProject(ROOT, dir, { warn: () => {}, report: () => {}, ...flags });

const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => !entry.isDirectory())
  .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort();

describe('every module an installed file loads is installed beside it', () => {
  // A static or dynamic import in a module, and the "./x.mjs" a shell hook hands to node.
  const LOADS = /(?:from|import\()\s*'(\.{1,2}\/[^']+)'|"(\.\/[\w.-]+\.m?js)"/g;

  function missingModules(dir) {
    return filesIn(dir).filter((rel) => /\.(?:mjs|js|sh)$/.test(rel)).flatMap((rel) => {
      const loads = [...readFileSync(join(dir, rel), 'utf8').matchAll(LOADS)].map((m) => m[1] ?? m[2]);
      return loads.filter((target) => !existsSync(join(dir, dirname(rel), target))).map((target) => `${rel} loads ${target}`);
    });
  }

  it.each([
    ['Claude Code', {}],
    ['Codex only', { codex: true }],
    ['every agent', { claude: true, codex: true, opencode: true, antigravity: true }],
  ])('%s', (_name, flags) => {
    const dir = tempDir();
    install(dir, flags);
    expect(missingModules(dir)).toEqual([]);
  });
});

describe.skipIf(!CAN_SYMLINK)('the installer writes nothing outside the project through a planted link, merged host files aside', () => {
  // Files the host owns and the installer merges: a link there, to a dotfiles folder for example, is followed on purpose.
  const MERGED_THROUGH_A_LINK = ['.codex/hooks.json', '.gitignore', 'AGENTS.md'];

  it('Codex only: at each installed file', () => {
    const clean = tempDir();
    install(clean, { codex: true });
    const planted = filesIn(clean).filter((rel) => !MERGED_THROUGH_A_LINK.includes(rel));
    expect(planted).toContain('.codex/hooks/pre-tool-use.mjs');
    const [dir, outside] = [tempDir(), tempDir()];
    const target = (rel) => join(outside, rel.split('/').join('+'));
    for (const rel of planted) {
      writeFileSync(target(rel), 'theirs\n');
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      symlinkSync(target(rel), join(dir, rel));
    }
    install(dir, { codex: true });
    expect(planted.filter((rel) => readFileSync(target(rel), 'utf8') !== 'theirs\n')).toEqual([]);
    expect(filesIn(outside)).toHaveLength(planted.length);
  });

  it('Codex only: at each installed folder', () => {
    const clean = tempDir();
    install(clean, { codex: true });
    const folders = [...new Set(filesIn(clean).map((rel) => rel.split('/').slice(0, -1)).flatMap((parts) => parts.map((_, i) => parts.slice(0, i + 1).join('/'))))];
    const shallow = folders.filter((folder) => folder.split('/').length <= 2);
    expect(shallow).toContain('.codex/hooks');
    const written = shallow.filter((folder) => {
      const [dir, outside] = [tempDir(), tempDir()];
      mkdirSync(dirname(join(dir, folder)), { recursive: true });
      symlinkSync(outside, join(dir, folder), 'junction');
      install(dir, { codex: true });
      return filesIn(outside).length > 0;
    });
    expect(written).toEqual([]);
  });

  it('the profile record', () => {
    const [dir, outside] = [tempDir(), tempDir()];
    const theirs = join(outside, 'theirs');
    writeFileSync(theirs, 'theirs\n');
    mkdirSync(join(dir, '.claude'));
    symlinkSync(theirs, join(dir, '.claude', 'conductor.json'));
    writeProfile(dir, 'lean', true);
    expect(readFileSync(theirs, 'utf8')).toBe('theirs\n');
  });
});
