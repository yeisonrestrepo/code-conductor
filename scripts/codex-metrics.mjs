// scripts/codex-metrics.mjs
// FEAT-087: cc-metrics over Codex's local session files ($CODEX_HOME/sessions/<y>/<m>/<d>/rollout-*.jsonl).
// Zero-dep and strictly read-only, like session-metrics.mjs. The rollout format is not a documented
// contract, so every field is optional: a record without the expected shape is skipped or counted,
// never guessed at, and a session is this project's only when its session_meta cwd says so.
import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { THRESHOLDS, fmt } from './session-metrics.mjs';

const TOP = 5;
const MAX_DEPTH = 4;
const ROLLOUT = /^rollout-.*\.jsonl$/;

export function resolveSessionsDir({ dir, env, home }) {
  if (dir) return dir;
  return join(env.CODEX_HOME || join(home, '.codex'), 'sessions');
}

// Codex nests sessions by year, month and day; the depth bound keeps a stray tree cheap.
export function listRollouts(dir, depth = 0) {
  if (depth > MAX_DEPTH) return [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile() && ROLLOUT.test(entry.name)) files.push(path);
    else if (entry.isDirectory()) files.push(...listRollouts(path, depth + 1));
  }
  return files.sort();
}

const comparable = (path, platform) => {
  const full = resolve(path);
  return platform === 'win32' ? full.toLowerCase() : full;
};

// The project root or any folder inside it; a sibling sharing a prefix is not inside.
export function isInProject(cwd, root, platform = process.platform) {
  if (typeof cwd !== 'string' || !cwd) return false;
  const c = comparable(cwd, platform);
  const r = comparable(root, platform);
  return c === r || c.startsWith(r.endsWith(sep) ? r : `${r}${sep}`);
}

const num = (v) => (Number.isFinite(v) ? v : 0);

function parse(line) {
  if (!line.trim()) return { blank: true };
  try {
    const record = JSON.parse(line);
    return record && typeof record === 'object' && !Array.isArray(record) ? { record } : { bad: true };
  } catch {
    return { bad: true };
  }
}

function emptySession() {
  return { id: null, cwd: null, requests: 0, compactions: 0, unparsable: 0, total: null, peak: 0, window: 0 };
}

function addRecord(session, record) {
  if (record.type === 'session_meta') {
    session.cwd ??= record.payload?.cwd ?? null;
    session.id ??= record.payload?.id ?? record.payload?.session_id ?? null;
    return;
  }
  if (record.type === 'compacted') { session.compactions += 1; return; }
  const info = record.type === 'event_msg' && record.payload?.type === 'token_count' ? record.payload.info : null;
  if (!info || typeof info !== 'object') return;
  session.requests += 1;
  if (info.total_token_usage && typeof info.total_token_usage === 'object') session.total = info.total_token_usage;
  session.peak = Math.max(session.peak, num(info.last_token_usage?.input_tokens));
  session.window = Math.max(session.window, num(info.model_context_window));
}

// Closing a readline interface leaves its input open, so a skipped file would keep its descriptor.
async function closeStream(stream) {
  stream.destroy();
  if (!stream.closed) await new Promise((done) => { stream.once('close', done); });
}

// Reads until session_meta settles whether the file is this project's, then to the end. A read
// error rejects, so the command reports it instead of crashing on an unhandled stream event.
export async function readRollout(file, root, platform = process.platform) {
  const session = emptySession();
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let failure = null;
  stream.on('error', (e) => { failure ??= e; lines.close(); });
  try {
    for await (const line of lines) {
      const { record, bad } = parse(line);
      if (bad) session.unparsable += 1;
      if (!record) continue;
      addRecord(session, record);
      if (session.cwd !== null && !isInProject(session.cwd, root, platform)) return null;
    }
  } finally {
    lines.close();
    await closeStream(stream);
  }
  if (failure) throw failure;
  return isInProject(session.cwd, root, platform) ? session : null;
}

export function summarize(sessions) {
  const sum = (pick) => sessions.reduce((s, x) => s + pick(x), 0);
  return {
    sessions: sessions.length,
    requests: sum((s) => s.requests),
    compactions: sum((s) => s.compactions),
    unparsable: sum((s) => s.unparsable),
    input: sum((s) => num(s.total?.input_tokens)),
    cached: sum((s) => num(s.total?.cached_input_tokens)),
    output: sum((s) => num(s.total?.output_tokens)),
    reasoning: sum((s) => num(s.total?.reasoning_output_tokens)),
  };
}

// Codex counts cached tokens inside input_tokens, so the hit rate is cached over input.
export const cacheHitPct = (t) => (t.input ? (100 * t.cached) / t.input : null);
const sessionTokens = (s) => num(s.total?.total_tokens) || num(s.total?.input_tokens) + num(s.total?.output_tokens);
const label = (s) => String(s.id ?? '(no id)').slice(0, 20);

export function recommend(sessions, totals) {
  const recs = [];
  const high = sessions.filter((s) => s.peak > THRESHOLDS.contextPeak).sort((a, b) => b.peak - a.peak);
  if (high.length) {
    const more = high.length > 1 ? ` (+${high.length - 1} more sessions)` : '';
    recs.push(`R3 session ${label(high[0])} peaked at ${fmt(high[0].peak)} context with ${high[0].compactions} compaction(s)${more}: run /cc-compact earlier`);
  }
  const pct = cacheHitPct(totals);
  if (pct !== null && pct < THRESHOLDS.cacheHitPct) {
    recs.push(`R4 cache hit ${pct.toFixed(1)}% (cached ${fmt(totals.cached)} of ${fmt(totals.input)} input tok): keep the prompt prefix stable`);
  }
  return recs;
}

export function formatReport(sessions) {
  const t = summarize(sessions);
  const pct = cacheHitPct(t);
  const rows = [...sessions].sort((a, b) => sessionTokens(b) - sessionTokens(a)).slice(0, TOP)
    .map((s) => `  ${label(s).padEnd(20)} ${fmt(sessionTokens(s)).padStart(8)} ${fmt(s.peak).padStart(8)}`);
  const recs = recommend(sessions, t);
  return [
    `cc-metrics (Codex): ${t.sessions} sessions, ${t.requests} requests, ${t.unparsable} unparsable lines, ${t.compactions} compactions`,
    `tokens: in ${fmt(t.input)} (cached ${fmt(t.cached)}) out ${fmt(t.output)} (reasoning ${fmt(t.reasoning)}) | cache hit ${pct === null ? 'n/a' : `${pct.toFixed(1)}%`}`,
    'by session (tokens, peak context):',
    ...rows,
    'recommendations:',
    ...(recs.length ? recs.map((r) => `  - ${r}`) : ['  - none fired']),
    `thresholds: R3>${fmt(THRESHOLDS.contextPeak)} ctx, R4<${THRESHOLDS.cacheHitPct}% cache`,
  ].join('\n');
}

export async function runCodex({ dir, root, env = process.env, home = homedir(), platform = process.platform }) {
  const sessionsDir = resolveSessionsDir({ dir, env, home });
  if (!existsSync(sessionsDir)) return `cc-metrics: no session logs at ${sessionsDir}`;
  const sessions = [];
  for (const file of listRollouts(sessionsDir)) {
    const session = await readRollout(file, root, platform);
    if (session) sessions.push(session);
  }
  if (!sessions.length) return `cc-metrics: no session logs at ${sessionsDir} for ${root}`;
  return formatReport(sessions);
}
