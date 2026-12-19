// BUG-125: a test vitest is about to rerun leaves a line in the CI log, so a hang that passes on its rerun stays on
// record. It runs before vitest raises retryCount, so the attempt's own errors are what it reads.
import { afterEach } from 'vitest';
import { RETRY } from './retry-on-hang.js';

afterEach(({ task }) => {
  const { state, errors = [], retryCount = 0 } = task.result ?? {};
  if (state !== 'fail' || retryCount >= RETRY.count) return;
  if (!RETRY.condition.test(errors.at(-1)?.message ?? '')) return;
  console.warn(`rerunning after a hang: ${task.fullName} | ${errors[0].message.split('\n')[0]}`);
});
