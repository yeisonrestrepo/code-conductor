// BUG-125, AC11 and AC12: the config's own retry (no per-test override) reruns a test once only when it hung or
// timed out, and the rerun leaves its line. tests/scripts/orchestrate-retry.test.js imports this file, so the same
// cases run in the orchestrate project too. The spy swallows the lines: these reruns are on purpose.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const runs = { hungOnce: 0, hungTwice: 0, slowOnce: 0, assertion: 0 };
const names = {};
let warn;
beforeAll(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterAll(() => warn.mockRestore());

const busy = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };
const rerunLines = () => warn.mock.calls.map(([m]) => String(m)).filter((l) => l.startsWith('rerunning after a hang: '));

describe('retry on hang (BUG-125)', () => {
  it('a test hung once passes on its rerun', ({ task }) => {
    names.hungOnce = task.fullName;
    runs.hungOnce += 1;
    if (runs.hungOnce === 1) throw new Error('child process hung: first attempt\nsecond line');
  });
  it.fails('a test hung twice fails', () => {
    runs.hungTwice += 1;
    throw new Error('child process hung: every attempt');
  });
  it('a test that returned after its limit passes on its rerun', { timeout: 200 }, () => {
    runs.slowOnce += 1;
    if (runs.slowOnce === 1) busy(500);
  });
  it.fails('an assertion failure runs once', ({ task }) => {
    names.assertion = task.fullName;
    runs.assertion += 1;
    expect(runs.assertion).toBe(0);
  });
  it('counts the runs and the rerun lines', () => {
    expect(runs).toEqual({ hungOnce: 2, hungTwice: 2, slowOnce: 2, assertion: 1 });
    const lines = rerunLines();
    expect(lines.filter((l) => l.includes(names.hungOnce)))
      .toEqual([`rerunning after a hang: ${names.hungOnce} | child process hung: first attempt`]);
    expect(lines.filter((l) => l.includes(names.assertion))).toEqual([]);
  });
});
