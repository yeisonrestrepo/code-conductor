// BUG-125: vitest reruns a test once only when its last error is a hang report or a timeout, so an
// assertion failure still fails on its first run. The config and the rerun log line read this one pattern.
// The timeout is vitest's own, for a test or a hook, or Node's for a process, which a suite may put behind a label
// such as "hook spawn failed: " (#625). No quote is allowed in the label: an assertion that quotes the error is not a hang.
export const RETRY = { count: 1, condition: /^(child process hung|in-process verb hung|(Test|Hook) timed out in|([\w ()-]+: )?spawnSync .+ ETIMEDOUT$)/ };
