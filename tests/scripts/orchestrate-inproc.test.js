// BUG-125, AC5: a verb with no answer is reported and its worker dropped, so a late answer never becomes the next
// call's result. It sits in the orchestrate project because orchInProcess needs a main thread (forks pool).
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { orchInProcess } from '../helpers/orch-inproc.js';

// Speaks the real worker's protocol: answers 'slow' after a second, anything else at once.
const STUB_WORKER = `import { parentPort, workerData } from 'node:worker_threads';
const { signal, port } = workerData;
const flag = new Int32Array(signal);
const answer = (stdout) => { port.postMessage({ status: 0, stdout, stderr: '' }); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0); };
parentPort.on('message', ({ args }) => { if (args[0] === 'slow') setTimeout(() => answer('late'), 1000); else answer('fresh'); });
`;
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cc-orch-inproc-')));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
writeFileSync(join(dir, 'stub-worker.mjs'), STUB_WORKER);
const call = (args, waitMs) => orchInProcess('stub', args, {
  cwd: dir, env: { HOME: dir, USERPROFILE: dir }, workerUrl: pathToFileURL(join(dir, 'stub-worker.mjs')), waitMs,
});
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

describe('orchInProcess: a verb with no answer (BUG-125, AC5)', () => {
  it('throws a hang report, then answers the next call from a new worker', () => {
    expect(() => call(['slow', 'x'], 200))
      .toThrow(/^in-process verb hung: orchestrate slow x \| cwd .+ \| no answer after \d+ ms; the worker was terminated$/);
    pause(1500);
    expect(call(['fast'], 10000).stdout).toBe('fresh');
  });
});
