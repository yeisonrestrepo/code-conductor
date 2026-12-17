import { describe, it, expect } from 'vitest';
import { READ_ONLY_FORMS, readOnlyCall } from '../../project-template/.codex/hooks/conductor-read-only.mjs';

// FEAT-089 (#505): the read-only shell grammar a Codex role without a shell may use. Each
// accepted command is translated into the Read, Grep or Glob call the guard then judges.
describe('readOnlyCall: accepted reads', () => {
  it.each([
    ['cat package.json', { tool_name: 'Read', tool_input: { file_path: 'package.json' } }],
    ["cat 'docs/a b.md'", { tool_name: 'Read', tool_input: { file_path: 'docs/a b.md' } }],
    ['  cat\tsrc/x.js  ', { tool_name: 'Read', tool_input: { file_path: 'src/x.js' } }],
    ['head -n 120 src/x.js', { tool_name: 'Read', tool_input: { file_path: 'src/x.js', offset: 1, limit: 120 } }],
    ["sed -n '40,159p' src/x.js", { tool_name: 'Read', tool_input: { file_path: 'src/x.js', offset: 40, limit: 120 } }],
    ["sed -n '7,7p' a.md", { tool_name: 'Read', tool_input: { file_path: 'a.md', offset: 7, limit: 1 } }],
    ['grep -rn TODO src', { tool_name: 'Grep', tool_input: { pattern: 'TODO', path: 'src' } }],
    ["grep -n -i 'a$(b)|c' src/x.js", { tool_name: 'Grep', tool_input: { pattern: 'a$(b)|c', path: 'src/x.js' } }],
    ["rg -n 'foo bar' .", { tool_name: 'Grep', tool_input: { pattern: 'foo bar', path: '.' } }],
    ['rg --files', { tool_name: 'Glob', tool_input: { pattern: '**/*', path: '.' } }],
    ['rg --files lib', { tool_name: 'Glob', tool_input: { pattern: '**/*', path: 'lib' } }],
    ['ls', { tool_name: 'Glob', tool_input: { pattern: '*', path: '.' } }],
    ['ls -la docs', { tool_name: 'Glob', tool_input: { pattern: '*', path: 'docs' } }],
    ['ls -R src', { tool_name: 'Glob', tool_input: { pattern: '**/*', path: 'src' } }],
  ])('%j', (command, call) => {
    expect(readOnlyCall(command)).toEqual(call);
  });
});

// Every rejection stays a shell call, which Guard 7 denies to a role without a shell.
describe('readOnlyCall: rejected commands', () => {
  it.each([
    // chaining, pipes, redirection, substitution, background
    'cat a.md; rm -rf .', 'cat a.md && rm b', 'cat a.md || true', 'cat a.md | sh', 'cat a.md > b.md',
    'cat < a.md', 'cat $(echo a.md)', 'cat `echo a.md`', 'cat a.md &', 'cat a.md\nrm b', 'cat a.md\rrm b',
    // expansion, globs, escapes, double quotes, mixed quoting, home, variables
    'cat *.md', 'cat a?.md', 'cat [ab].md', 'cat ~/.ssh/id_rsa', 'cat $HOME/x', 'cat "a.md"', "cat a'.md'",
    "cat 'a.md'b", 'cat a\\.md', 'cat {a,b}.md', 'cat !1',
    // paths out of the project, options as operands, drives
    'cat /etc/passwd', 'cat ../secret', 'cat a/../../b', "cat '..'", 'cat -n a.md', "cat '-a.md'",
    'cat C:/x', 'cat env:PATH', "cat ' a.md'",
    // wrong arity or unknown forms
    'cat', 'cat a.md b.md', 'head a.md', 'head -n 0 a.md', 'head -n 10', 'head -c 10 a.md', 'head -n10 a.md',
    "sed -n '5,1p' a.md", "sed -n '1,5w out' a.md", "sed -i '1,5p' a.md", 'sed -n 1p a.md', "sed '1,5p' a.md",
    'grep TODO', 'grep -rn TODO', 'grep -e TODO src', 'grep -f pats src', 'grep -R TODO src', 'grep --include=x TODO src',
    "grep -n '-v' src", 'grep -n TODO src lib', "rg --pre 'sh' x .", 'rg -z x .', 'rg x', 'rg --files a b',
    'ls -la a b', 'ls --color a',
    // other commands, env prefixes, wrappers, quoted command names
    'rm a.md', 'node x.js', 'FOO=1 cat a.md', 'env cat a.md', 'sudo cat a.md', "'cat' a.md", 'tail -n 5 a.md',
    'find . -exec rm {} ;', 'xargs cat', 'awk 1 a.md', 'bash -c cat', 'powershell -Command "Get-Content a"',
    'constructor a', '__proto__ a', 'hasOwnProperty a',
    // empty and non-strings
    '', '   ', "cat 'a\u0007.md'",
  ])('%j', (command) => {
    expect(readOnlyCall(command)).toBeNull();
  });
  it.each([[undefined], [null], [42], [['cat', 'a.md']], [{ command: 'cat a.md' }]])('a non-string %j', (value) => {
    expect(readOnlyCall(value)).toBeNull();
  });
  it('rejects an over-long command', () => {
    expect(readOnlyCall(`cat ${'a'.repeat(3000)}`)).toBeNull();
  });
});

describe('READ_ONLY_FORMS', () => {
  const example = { '<file>': 'a.md', '<N>': '5', '<A>': '1', '<B>': '5', '<pattern>': 'x', '<path>': 'src', '[<path>]': 'src', '[-rniwlcFE]': '-rn', '[-niwlcF]': '-n', '[-la]': '-la' };
  it.each(READ_ONLY_FORMS.map((f) => [f]))('%s is accepted', (form) => {
    const command = form.replace(/\[-[A-Za-z]+\]|\[<path>\]|<[A-Za-z]+>/g, (m) => example[m]);
    expect(readOnlyCall(command)).not.toBeNull();
  });
});
