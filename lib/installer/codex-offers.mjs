// FEAT-087: the third-party offers for Codex on a --project --codex install: the frontend design
// skills into .agents/skills/ and the superpowers plugin through `codex plugin add`. They run after
// Claude Code's offers and reuse their answers, so one answer per offer covers both agents, with one
// line of output for each. Like the Claude Code offers, nothing here can change the exit code.
import { BOTH_CONSENT_PROMPT, CODEX_NOTICES, offerCodexSuperpowers, readLine } from './plugins.mjs';
import { linkedSegment } from './codex-runtime.mjs';
import { CODEX_ALSO_DISCLOSURE, FRONTEND_SKILLS, isOfferedType, offerFrontendSkills, readAnswerLine } from './frontend-skills.mjs';

const terminal = (read) => (question) => { process.stdout.write(question); return read(); };

// The first question is asked; every later one gets its answer. A throw is not an answer, so the
// next caller asks again and decides for itself.
export function askOnce(ask) {
  let asked = false;
  let answer;
  return (question) => {
    if (!asked) { answer = ask(question); asked = true; }
    return answer;
  };
}

// The detector is a child process; both agents' offers use one classification.
function classifyOnce(classify) {
  const seen = new Map();
  return (cwd) => {
    if (!seen.has(cwd)) seen.set(cwd, classify(cwd));
    return seen.get(cwd);
  };
}

// Without --codex every field is empty or the caller's own, so a Claude Code install is unchanged.
export function sharedOffers({ codex, ask, classify }) {
  if (!codex) return { codex: false, classify, frontend: {}, plugins: {} };
  const frontendAsk = askOnce(ask ?? terminal(readAnswerLine));
  const pluginAsk = askOnce(ask ?? terminal(readLine));
  return {
    codex: true,
    classify: classifyOnce(classify),
    frontend: { ask: frontendAsk, alsoDisclose: CODEX_ALSO_DISCLOSURE },
    plugins: { ask: pluginAsk, prompt: BOTH_CONSENT_PROMPT },
    codexFrontend: { ask: frontendAsk, agent: 'codex' },
    codexPlugins: { ask: pluginAsk },
  };
}

const notOffered = (reason) => `code-conductor: could not classify the project (${reason}); frontend design skills for Codex not offered`;

// FEAT-085: a Codex-only install writes nothing through a link, and the skills' own installers would.
const FRONTEND_PATHS = [...FRONTEND_SKILLS.map(({ name }) => `.agents/skills/${name}/SKILL.md`), 'skills-lock.json', '.codex/hooks.json', '.codex/frontend-skills.json'];
const linkedFrontendPath = (cwd) => FRONTEND_PATHS.map((rel) => linkedSegment(cwd, rel)).find(Boolean);

function offerCodexFrontend(emit, { cwd, codexOnly, classify, frontend }) {
  try {
    const { type, error } = classify(cwd);
    if (error) { emit('stderr', notOffered(error)); return; }
    if (!isOfferedType(type)) return;
    const link = codexOnly && linkedFrontendPath(cwd);
    if (link) { emit('stderr', `code-conductor: ${link} is a symlink; frontend design skills for Codex not offered`); return; }
    const result = offerFrontendSkills({ cwd, ...frontend });
    for (const text of result.stdout) emit('stdout', `code-conductor: ${text}`);
    for (const text of result.stderr) emit('stderr', `code-conductor: ${text}`);
  } catch (e) {
    emit('stderr', notOffered(e.message));
  }
}

function offerCodexPlugins(emit, plugins) {
  try {
    const result = offerCodexSuperpowers(plugins);
    if (CODEX_NOTICES[result.status]) emit('stdout', `code-conductor: ${CODEX_NOTICES[result.status]}`);
    for (const line of result.lines) emit('stderr', `code-conductor: ${line}`);
  } catch { /* fail-open: a reporting error never changes the exit code */ }
}

export function codexExtras(emit, { cwd, codexOnly = false, classify, frontend, plugins }) {
  offerCodexFrontend(emit, { cwd, codexOnly, classify, frontend });
  offerCodexPlugins(emit, plugins);
}
