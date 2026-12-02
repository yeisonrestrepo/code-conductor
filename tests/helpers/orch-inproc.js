// [#419] a synchronous in-process stand-in for `node orchestrate.mjs <verb>`, used for fixture
// steps only. It calls the same exported cli() the entry point calls, in one long-lived worker, so a
// driven run costs no process start per verb. The CLI's own contract (argv, stdin, env, exit status)
// stays covered by the spawned calls that remain.
import { Worker, MessageChannel, receiveMessageOnPort, isMainThread } from 'node:worker_threads';

let session;

function start() {
  const signal = new SharedArrayBuffer(4);
  const { port1, port2 } = new MessageChannel();
  const worker = new Worker(new URL('./orch-inproc-worker.mjs', import.meta.url), {
    workerData: { signal, port: port2 }, transferList: [port2],
  });
  worker.unref();
  return { worker, port: port1, flag: new Int32Array(signal) };
}

// os.homedir() reads the OS environment, which only a process's main thread can change; under the
// threads pool HOME would silently stay the developer's, so refuse instead.
function pointHomeAt(env) {
  if (!isMainThread) throw new Error('orchInProcess needs the forks pool: HOME cannot be redirected from a worker thread');
  process.env.HOME = env.HOME;
  process.env.USERPROFILE = env.USERPROFILE;
}

export function orchInProcess(script, args, { cwd, env, input = '' }) {
  session ??= start();
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  pointHomeAt(env);
  try {
    Atomics.store(session.flag, 0, 0);
    session.worker.postMessage({ script, args, cwd, env, input });
    // A verb that outlives the wait would answer the next call, so the worker is dropped instead.
    if (Atomics.wait(session.flag, 0, 0, 60000) === 'timed-out') {
      session.worker.terminate();
      session = undefined;
      throw new Error(`orchInProcess: no answer within 60 s for ${args.join(' ')}`);
    }
    const msg = receiveMessageOnPort(session.port);
    if (!msg) throw new Error(`orchInProcess: no answer for ${args.join(' ')}`);
    return msg.message;
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
