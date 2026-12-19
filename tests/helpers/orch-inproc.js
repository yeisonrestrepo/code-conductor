// [#419] a synchronous in-process stand-in for `node orchestrate.mjs <verb>`, used for fixture
// steps only. It calls the same exported cli() the entry point calls, in one long-lived worker, so a
// driven run costs no process start per verb. The CLI's own contract (argv, stdin, env, exit status)
// stays covered by the spawned calls that remain.
import { Worker, MessageChannel, receiveMessageOnPort, isMainThread } from 'node:worker_threads';

let session;

const WORKER_URL = new URL('./orch-inproc-worker.mjs', import.meta.url);
// Below the 30 s test limit, so the report, not vitest's generic timeout, is what a hang leaves (BUG-125).
export const WAIT_MS = 25000;

function start(workerUrl) {
  const signal = new SharedArrayBuffer(4);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(workerUrl, {
    workerData: { signal, port: port2 }, transferList: [port2],
  });
  worker.unref();
  return { worker, workerUrl, port: port1, flag: new Int32Array(signal) };
}

// A stuck worker is dropped, so its late answer can never be read as another call's result (BUG-125).
function dropSession() {
  session.worker.terminate();
  session.port.close();
  session = undefined;
}

// os.homedir() reads the OS environment, which only a process's main thread can change; under the
// threads pool HOME would silently stay the developer's, so refuse instead.
function pointHomeAt(env) {
  if (!isMainThread) throw new Error('orchInProcess needs the forks pool: HOME cannot be redirected from a worker thread');
  process.env.HOME = env.HOME;
  process.env.USERPROFILE = env.USERPROFILE;
}

export function orchInProcess(script, args, { cwd, env, input = '', workerUrl = WORKER_URL, waitMs = WAIT_MS }) {
  if (session && session.workerUrl.href !== workerUrl.href) dropSession();
  session ??= start(workerUrl);
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  pointHomeAt(env);
  try {
    Atomics.store(session.flag, 0, 0);
    session.worker.postMessage({ script, args, cwd, env, input });
    const started = Date.now();
    Atomics.wait(session.flag, 0, 0, waitMs);
    const msg = receiveMessageOnPort(session.port);
    if (msg) return msg.message;
    dropSession();
    throw new Error(`in-process verb hung: orchestrate ${args.join(' ')} | cwd ${cwd} | no answer after ${Date.now() - started} ms; the worker was terminated`);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
