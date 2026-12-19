// BUG-125: a synchronous child that never ends blocks the worker, so vitest cannot stop the test at its limit, and the
// killed result used to vanish in an assertion. Each attempt is bounded below the test limit and a hang is reported
// with the process, its signal and its output.
import { spawnSync } from 'node:child_process';

export const ATTEMPT_MS = 12000;

const tail = (text, n) => (text ? String(text).slice(-n) : '(empty)');

function hangReport(file, args, options, res, ms) {
  return `child process hung: ${file} ${args.join(' ').slice(0, 300)} | pid ${res.pid} | cwd ${options.cwd ?? process.cwd()}` +
    ` | killed by ${res.signal} after ${ms} ms | stderr: ${tail(res.stderr, 2000)} | stdout: ${tail(res.stdout, 500)}`;
}

function attempt(file, args, options, attemptMs) {
  const started = Date.now();
  const res = spawnSync(file, args, { ...options, timeout: attemptMs });
  if (res.error?.code !== 'ETIMEDOUT') return { res };
  const report = hangReport(file, args, options, res, Date.now() - started);
  console.warn(report);
  return { res, report };
}

// A second attempt only where running the child again is the same check; the caller's beforeRetry puts back what the
// first attempt may have written.
export function spawnWatched(file, args, { attemptMs = ATTEMPT_MS, retryHung = false, beforeRetry, ...options } = {}) {
  const first = attempt(file, args, options, attemptMs);
  if (!first.report) return first.res;
  if (!retryHung) throw new Error(first.report);
  beforeRetry?.();
  const second = attempt(file, args, options, attemptMs);
  if (!second.report) return second.res;
  throw new Error(`${first.report}\n${second.report}`);
}
