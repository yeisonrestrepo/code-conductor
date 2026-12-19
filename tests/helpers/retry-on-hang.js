// BUG-125: vitest reruns a test once only when its last error is a hang report or vitest's own timeout, so an
// assertion failure still fails on its first run. The config and the rerun log line read this one pattern.
export const RETRY = { count: 1, condition: /^(child process hung|in-process verb hung|Test timed out in)/ };
