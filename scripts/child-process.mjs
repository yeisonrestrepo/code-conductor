// Runs a child process with private temporary files as its stdin, stdout and stderr.
//
// Why: in Codex's default Linux sandbox a Node child process with piped output hangs or fails
// (openai/codex#64509). Files have no such problem, so every harness takes this one path and a
// script's output and exit codes stay the same everywhere.
import { closeSync, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const DEFAULT_MAX_BUFFER = 1024 * 1024; // spawnSync's own default

export function runChild(file, args = [], options = {}) {
  const { input, encoding, maxBuffer = DEFAULT_MAX_BUFFER, ...spawnOptions } = options;
  const fds = [];
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'cc-child-'));
    openStreams(dir, input, fds);
    const result = spawnSync(file, args, { ...spawnOptions, shell: false, stdio: fds.slice() });
    return collect(file, args, result, fds, { encoding, maxBuffer });
  } catch (error) {
    return notStarted(error);
  } finally {
    closeAll(fds);
    if (dir) removePrivateDir(dir);
  }
}

// stdin is written first and opened read-only, so the child cannot change what a sibling reads.
function openStreams(dir, input, fds) {
  const stdinPath = join(dir, 'stdin');
  writeFileSync(stdinPath, input ?? '', { flag: 'wx', mode: 0o600 });
  fds.push(openSync(stdinPath, 'r'));
  fds.push(openSync(join(dir, 'stdout'), 'wx+', 0o600));
  fds.push(openSync(join(dir, 'stderr'), 'wx+', 0o600));
}

function readOutput(fd, maxBuffer) {
  const size = Math.min(fstatSync(fd).size, maxBuffer);
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < size) {
    const n = readSync(fd, buffer, read, size - read, read);
    if (n === 0) break;
    read += n;
  }
  return buffer.subarray(0, read);
}

function decode(buffer, encoding) {
  return encoding && encoding !== 'buffer' ? buffer.toString(encoding) : buffer;
}

function collect(file, args, result, fds, { encoding, maxBuffer }) {
  const over = fds.slice(1).some((fd) => fstatSync(fd).size > maxBuffer);
  const out = {
    status: result.status,
    signal: result.signal,
    stdout: decode(readOutput(fds[1], maxBuffer), encoding),
    stderr: decode(readOutput(fds[2], maxBuffer), encoding),
    error: result.error,
  };
  if (!over || result.error) return out;
  return { ...out, status: null, signal: 'SIGTERM', error: enobufs(file, args) };
}

// The signal is synthetic: with files the child runs to its end and writes everything to its private
// file; SIGTERM only keeps spawnSync's ENOBUFS shape for callers that read it.
function enobufs(file, args) {
  const syscall = `spawnSync ${file}`;
  return Object.assign(new Error(`${syscall} ENOBUFS`), { code: 'ENOBUFS', syscall, path: file, spawnargs: args });
}

function notStarted(error) {
  return { status: null, signal: null, stdout: '', stderr: '', error };
}

function closeAll(fds) {
  for (const fd of fds) {
    try { closeSync(fd); } catch { /* already closed */ }
  }
}

function removePrivateDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // A leftover 0700 directory costs less than losing the child's result.
  }
}
