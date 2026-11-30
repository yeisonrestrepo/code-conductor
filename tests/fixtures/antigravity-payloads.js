// Antigravity CLI 1.5.15 PreToolUse payloads, recorded live on 2026-11-23 and trimmed to
// the fields the adapter reads. Paths are rebuilt against the test's project directory.
import { join } from 'node:path';

// agy 1.5.18 sends every call with its conversation and transcript (FEAT-048 slice 9); the
// test project writes this main conversation's transcript under <dir>/brain/.
export const FIXTURE_CONVERSATION = '00000000-0000-4000-8000-000000000000';
export const fixtureTranscript = (dir) => join(dir, 'brain', FIXTURE_CONVERSATION, '.system_generated', 'logs', 'transcript_full.jsonl');

const event = (dir, toolCall) => ({
  cwd: dir, hookEventName: 'PreToolUse', workspacePaths: [dir], conversationId: FIXTURE_CONVERSATION, transcriptPath: fixtureTranscript(dir), toolCall,
});

export const runCommand = (dir, args) =>
  event(dir, { id: 'call_run', name: 'run_command', args: { toolSummary: 'run a command', WaitMsBeforeAsync: 0, BypassSandbox: false, IsDaemon: false, ...args } });

export const readFile = (dir, rel, range = {}) =>
  event(dir, { id: 'call_read', name: 'read_file', args: { Path: join(dir, rel), ...range } });

export const writeFile = (dir, rel) =>
  event(dir, { id: 'call_write', name: 'write_file', args: { Path: join(dir, rel), Content: 'hello\n', toolSummary: 'write a file' } });

export const editFile = (dir, rel) =>
  event(dir, { id: 'call_edit', name: 'edit_file', args: { Path: join(dir, rel), Target: 'hello', Replacement: 'bye', toolSummary: 'edit a file' } });
