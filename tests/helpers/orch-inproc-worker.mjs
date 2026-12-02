// [#419] runs orchestrate.mjs's exported cli() for the in-process driver, one call per message.
// A worker, not the test thread, because cli() is async and the fixture's orch() is synchronous:
// the test thread blocks on Atomics.wait while this thread runs the verb.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';

const { signal, port } = workerData;
const flag = new Int32Array(signal);
let stdin = Buffer.alloc(0);

// The verb reads its hand-back with readFileSync(0); fd 0 answers from the message instead.
const realReadFileSync = fs.readFileSync;
fs.readFileSync = function (file, ...rest) {
  if (file !== 0) return realReadFileSync.call(this, file, ...rest);
  const enc = typeof rest[0] === 'string' ? rest[0] : rest[0]?.encoding;
  return enc ? stdin.toString(enc) : Buffer.from(stdin);
};
syncBuiltinESMExports();

function replaceEnv(env) {
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
}

function capture(stream, sink) {
  const original = stream.write;
  stream.write = (chunk, enc, cb) => { sink.push(String(chunk)); if (typeof cb === 'function') cb(); return true; };
  return () => { stream.write = original; };
}

async function runVerb({ script, args, cwd, env, input }) {
  stdin = Buffer.from(input ?? '');
  replaceEnv(env);
  const out = [];
  const err = [];
  const restoreOut = capture(process.stdout, out);
  const restoreErr = capture(process.stderr, err);
  let status;
  try {
    const { cli } = await import(pathToFileURL(script).href);
    status = await cli(args, env, cwd);
  } catch (e) {
    // An uncaught throw ends a real process with status 1 and the stack on stderr.
    err.push(String(e?.stack ?? e));
    status = 1;
  } finally {
    restoreOut();
    restoreErr();
  }
  return { status, stdout: out.join(''), stderr: err.join('') };
}

parentPort.on('message', async (msg) => {
  const result = await runVerb(msg);
  port.postMessage(result);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
