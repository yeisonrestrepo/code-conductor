// FEAT-097 (#596): the search server the agy plugin ships, over stdio, in a git project and outside one.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../project-template/.agents/plugins/code-conductor');
const made = [];
let repo;
let plain;

function put(dir, rel, text) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function scaffold(git) {
  const outer = mkdtempSync(join(tmpdir(), 'cc-agy-search-'));
  made.push(outer);
  put(outer, 'secret.txt', 'needle outside\n');
  const dir = join(outer, 'project');
  put(dir, 'src/a.ts', 'alpha\nneedle one\n');
  put(dir, 'src/deep/b.js', 'NEEDLE two\r\nlast\r\n');
  put(dir, 'docs/c.md', 'needle three\n');
  put(dir, 'node_modules/x/index.js', 'needle module\n');
  put(dir, '.claude/.flow-events.jsonl', 'needle log\n');
  put(dir, 'bin.dat', Buffer.from('needle\0binary'));
  put(dir, 'big.txt', `needle\n${'x'.repeat(1024 * 1024)}`);
  if (git) {
    put(dir, '.gitignore', 'ignored.txt\n');
    put(dir, 'ignored.txt', 'needle ignored\n');
    expect(spawnSync('git', ['init', '-q', '.'], { cwd: dir }).status).toBe(0);
  }
  mkdirSync(join(dir, '.agents', 'plugins', 'code-conductor'), { recursive: true });
  copyFileSync(join(PLUGIN, 'search.mjs'), join(dir, '.agents', 'plugins', 'code-conductor', 'search.mjs'));
  return dir;
}

// Starts the server the way agy does, with the plugin folder as its working directory.
function rpc(dir, ...lines) {
  const { command, args } = JSON.parse(readFileSync(join(PLUGIN, 'mcp_config.json'), 'utf8')).mcpServers.search;
  expect(command).toBe('node');
  const input = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify({ jsonrpc: '2.0', ...l }))).join('\n');
  const res = spawnSync(process.execPath, args, { cwd: join(dir, '.agents', 'plugins', 'code-conductor'), input: `${input}\n`, encoding: 'utf8', timeout: 30000 });
  expect(res.status).toBe(0);
  expect(res.stderr).toBe('');
  return res.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
function tool(dir, name, args) {
  const [{ result }] = rpc(dir, { id: 1, method: 'tools/call', params: { name, arguments: args } });
  return { text: result.content[0].text, error: result.isError === true };
}
const found = (dir, name, args) => tool(dir, name, args).text.split('\n').filter((l) => !l.startsWith('.agents/'));

beforeAll(() => { repo = scaffold(true); plain = scaffold(false); });
afterAll(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

describe('Antigravity search server: protocol', () => {
  it('answers initialize and tools/list, takes no notice of a notification, and survives bad input', () => {
    const replies = rpc(repo,
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { method: 'notifications/initialized' },
      'not json',
      { id: 2, method: 'nope' },
      { id: 3, method: 'tools/list' });
    expect(replies.map((r) => r.id)).toEqual([1, null, 2, 3]);
    expect(replies[0].result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} } });
    expect(replies[1].error.code).toBe(-32700);
    expect(replies[2].error.code).toBe(-32601);
    expect(replies[3].result.tools.map((t) => t.name)).toEqual(['grep', 'glob']);
    for (const t of replies[3].result.tools) expect(t.inputSchema.required).toEqual(['pattern']);
  });
});

describe('Antigravity search server: grep', () => {
  it('returns file:line:text for the project\'s files and leaves out ignored, module, binary and large ones', () => {
    expect(found(repo, 'grep', { pattern: 'needle' })).toEqual(['docs/c.md:1:needle three', 'src/a.ts:2:needle one']);
  });
  it('works outside a git repository, still without node_modules and the flow log', () => {
    expect(found(plain, 'grep', { pattern: 'needle' })).toEqual(['docs/c.md:1:needle three', 'src/a.ts:2:needle one']);
  });
  it('takes ignoreCase, path and glob', () => {
    expect(found(repo, 'grep', { pattern: 'needle', ignoreCase: true, path: 'src' })).toEqual(['src/a.ts:2:needle one', 'src/deep/b.js:1:NEEDLE two']);
    expect(found(repo, 'grep', { pattern: 'needle', path: join(repo, 'src') })).toEqual(['src/a.ts:2:needle one']);
    expect(found(repo, 'grep', { pattern: 'needle', glob: '*.md' })).toEqual(['docs/c.md:1:needle three']);
  });
  it('finds nothing outside the project', () => {
    for (const path of ['..', '../', '../secret.txt', dirname(repo), 'src/../..']) expect(tool(repo, 'grep', { pattern: 'needle', path })).toEqual({ text: 'no matches', error: false });
  });
  it('stops at 200 results and cuts a long line', () => {
    const dir = scaffold(true);
    put(dir, 'many.txt', `${'y'.repeat(500)}\n`.repeat(250));
    const lines = found(dir, 'grep', { pattern: '^y', path: 'many.txt' });
    expect(lines).toHaveLength(201);
    expect(lines[0]).toBe(`many.txt:1:${'y'.repeat(300)}`);
    expect(lines[200]).toMatch(/more than 200 results/);
  });
  it('stops a pattern with catastrophic backtracking and answers the next call', () => {
    const dir = scaffold(true);
    put(dir, 'redos.txt', `${'a'.repeat(60)}!\n`);
    const [slow, next] = rpc(dir,
      { id: 1, method: 'tools/call', params: { name: 'grep', arguments: { pattern: '^(a+)+$', path: 'redos.txt' } } },
      { id: 2, method: 'ping' });
    expect(slow.result).toMatchObject({ isError: true });
    expect(slow.result.content[0].text).toMatch(/ran over \d+ ms \(at redos\.txt\)/);
    expect(next.result).toEqual({});
  });
  it('stops a pattern V8 does not interrupt, and answers the next search (#608)', () => {
    const [slow, next] = rpc(repo,
      { id: 1, method: 'tools/call', params: { name: 'grep', arguments: { pattern: `^${'(?:.*|.*|.*|.*|.*|.*|.*|.*)'.repeat(12)}no-such$`, path: 'src/a.ts' } } },
      { id: 2, method: 'tools/call', params: { name: 'grep', arguments: { pattern: 'needle', path: 'src/a.ts' } } });
    expect(slow.result).toMatchObject({ isError: true });
    expect(slow.result.content[0].text).toMatch(/^the pattern ran over \d+ ms \(at src\/a\.ts\)/);
    expect(next.result.content[0].text).toBe('src/a.ts:2:needle one');
  });
  it('answers calls in the order they came, a slow one first', () => {
    const replies = rpc(repo,
      { id: 1, method: 'tools/call', params: { name: 'grep', arguments: { pattern: 'needle' } } },
      { id: 2, method: 'ping' },
      { id: 3, method: 'tools/call', params: { name: 'glob', arguments: { pattern: '*.js' } } });
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
  });
  it('reports a bad pattern, a missing one and an unknown argument as tool errors', () => {
    expect(tool(repo, 'grep', { pattern: '(' })).toMatchObject({ error: true, text: expect.stringMatching(/Invalid regular expression/) });
    expect(tool(repo, 'grep', {})).toEqual({ error: true, text: '"pattern" must be a non-empty string' });
    expect(tool(repo, 'grep', { pattern: 'x', cwd: '/' })).toEqual({ error: true, text: 'grep has no argument "cwd"' });
    expect(tool(repo, 'grep', { pattern: 'x', path: 3 })).toEqual({ error: true, text: '"path" must be a string' });
    expect(tool(repo, 'write', { pattern: 'x' })).toEqual({ error: true, text: 'unknown tool "write"' });
  });
});

describe('Antigravity search server: glob', () => {
  it('matches a name in any folder, a path, and a choice', () => {
    expect(found(repo, 'glob', { pattern: '*.js' })).toEqual(['src/deep/b.js']);
    expect(found(repo, 'glob', { pattern: 'src/**/*.{ts,js}' })).toEqual(['src/a.ts', 'src/deep/b.js']);
    expect(found(repo, 'glob', { pattern: 'src/*' })).toEqual(['src/a.ts']);
    expect(found(repo, 'glob', { pattern: '*.ts', path: 'docs' })).toEqual(['no files']);
  });
  it('never lists node_modules, .git, an ignored file or the flow log', () => {
    for (const dir of [repo, plain]) {
      const text = found(dir, 'glob', { pattern: '**' }).join('\n');
      expect(text).toContain('src/a.ts');
      expect(text).not.toMatch(/node_modules|\.git\/|ignored\.txt|flow-events/);
    }
  });
  it('answers a glob whose RegExp would backtrack for hours, in both tools (BUG-137)', () => {
    const glob = '{**,**}'.repeat(30);
    const call = (id, name, args) => ({ id, method: 'tools/call', params: { name, arguments: args } });
    const texts = rpc(repo,
      call(1, 'glob', { pattern: `${glob}no-such-name` }),
      call(2, 'grep', { pattern: 'needle', glob: `${glob}no-such-name` }),
      call(3, 'glob', { pattern: `${glob}b.js` })).map(({ result }) => result.content[0].text);
    expect(texts).toEqual(['no files', 'no matches', 'src/deep/b.js']);
  });
  it('stops a glob that takes too long over many files (BUG-137)', () => {
    const dir = scaffold(true);
    // Index entries only: git lists them, and no file has to exist.
    const index = Array.from({ length: 20000 }, (_, i) => `100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\tpackages/module-${i}/src/components/deep/file.tsx\n`).join('');
    expect(spawnSync('git', ['update-index', '--index-info'], { cwd: dir, input: index }).status).toBe(0);
    expect(tool(dir, 'glob', { pattern: '{**,*}'.repeat(166) })).toMatchObject({ error: true, text: expect.stringMatching(/^the glob ran over \d+ ms/) });
  });
  it('takes nested and empty choices, ?, and regex characters as plain text', () => {
    expect(found(repo, 'glob', { pattern: 'src/{a,{deep/,}b}.{t,j}s' })).toEqual(['src/a.ts', 'src/deep/b.js']);
    expect(found(repo, 'glob', { pattern: '?.??' })).toEqual(['docs/c.md', 'src/a.ts', 'src/deep/b.js']);
    expect(found(repo, 'glob', { pattern: 'src?a.ts' })).toEqual(['no files']);
    expect(found(repo, 'glob', { pattern: '[a-z].(ts|js)' })).toEqual(['no files']);
  });
  it('refuses a glob over 1000 characters', () => {
    expect(tool(repo, 'glob', { pattern: 'a'.repeat(1001) })).toEqual({ error: true, text: 'the glob is over 1000 characters' });
  });
  it('reports a glob that does not close its {', () => {
    expect(tool(repo, 'glob', { pattern: '*.{ts' })).toMatchObject({ error: true, text: expect.stringMatching(/unclosed/) });
  });
});
