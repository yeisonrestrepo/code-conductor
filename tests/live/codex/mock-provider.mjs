// A local stand-in for the model behind `codex exec` [FEAT-091]. Codex accepts a custom
// provider, so this server plays the model: each POST /v1/responses is answered with the
// next scripted output item, streamed as the three Responses API events Codex needs. No
// account, no network, no key. Every request body is kept, because the next request is
// where Codex reports a call's outcome and which instructions reached the model.
import { createServer } from 'node:http';

export const FINAL_TEXT = 'done';

export const finalMessage = (text = FINAL_TEXT) => ({
  type: 'message',
  role: 'assistant',
  id: 'msg_final',
  content: [{ type: 'output_text', text, annotations: [] }],
});

// The scripted items, one per kind the issue measured.
export const shellCall = (callId, cmd) => ({
  type: 'function_call', id: `fc_${callId}`, call_id: callId, name: 'exec_command', arguments: JSON.stringify({ cmd }),
});

export const patchCall = (callId, patch) => ({
  type: 'custom_tool_call', id: `ctc_${callId}`, call_id: callId, name: 'apply_patch', input: patch,
});

// fork_turns is a string in codex-cli 0.178.0's schema ("all" or "none"); an integer is
// rejected. "none" keeps the parent's turns out of the subagent.
// agentType names an installed agent; it is left out when absent, for the default agent.
export const spawnAgentCall = (callId, { taskName, message, agentType }) => ({
  type: 'function_call',
  id: `fc_${callId}`,
  call_id: callId,
  namespace: 'collaboration',
  name: 'spawn_agent',
  arguments: JSON.stringify({ agent_type: agentType, task_name: taskName, fork_turns: 'none', message }),
});

export const waitAgentCall = (callId, timeoutMs = 60000) => ({
  type: 'function_call', id: `fc_${callId}`, call_id: callId, namespace: 'collaboration', name: 'wait_agent', arguments: JSON.stringify({ timeout_ms: timeoutMs }),
});

// Any other function tool, under the namespace Codex offers it in.
export const toolCall = (callId, name, args, namespace) => ({
  type: 'function_call', id: `fc_${callId}`, call_id: callId, ...(namespace ? { namespace } : {}), name, arguments: JSON.stringify(args),
});

// Code mode: JavaScript that reaches the shell through the nested tools object.
export const codeModeCall = (callId, cmd) => ({
  type: 'custom_tool_call', id: `ctc_${callId}`, call_id: callId, name: 'exec', input: `text(await tools.exec_command({ cmd: ${JSON.stringify(cmd)} }))`,
});

const USAGE = { input_tokens: 0, input_tokens_details: { cached_tokens: 0 }, output_tokens: 0, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 0 };

// The SSE body for one turn: created, the one item, completed with a usage object.
export function sseFor(item, responseId) {
  const events = [
    { type: 'response.created', response: { id: responseId } },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: responseId, usage: USAGE } },
  ];
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

// `script` is an array whose entries are items or functions (body, index) => item; past its
// end every turn ends the run with a final message. A function lets one entry react to what
// Codex sent, which is how a subagent's own turns get their scripted calls. A script that is
// itself a function answers every turn, for a run whose number of turns is not known.
export function nextItem(script, body, index) {
  const entry = typeof script === 'function' ? script : script[index];
  if (entry === undefined) return finalMessage();
  return typeof entry === 'function' ? entry(body, index) ?? finalMessage() : entry;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

export async function startMockProvider(script = []) {
  const requests = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
      res.writeHead(404).end();
      return;
    }
    const raw = await readBody(req);
    let body;
    try { body = JSON.parse(raw); } catch { body = { unparsed: raw }; }
    const index = requests.length;
    requests.push(body);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.end(sseFor(nextItem(script, body, index), `resp_${index + 1}`));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

// The definition of one tool as Codex offered it to the model. Tools sit in `tools` or in an
// input item, nested by namespace.
export function offeredTool(body, name) {
  const find = (tools) => {
    for (const tool of tools ?? []) {
      const hit = tool.name === name ? tool : find(tool.tools);
      if (hit) return hit;
    }
    return undefined;
  };
  return find(body.tools) ?? find((Array.isArray(body.input) ? body.input : []).flatMap((item) => item?.tools ?? []));
}

// The exit code and the text of one finished shell command; undefined for any other output.
export function shellResult(output) {
  const m = /Process exited with code (-?\d+)\n(?:.*\n)*?Output:\n([\s\S]*)$/.exec(output ?? '');
  return m ? { code: Number(m[1]), text: m[2] } : undefined;
}

// What Codex sent back for one call: the output item with that call_id in any later request.
export function callOutput(requests, callId) {
  for (const body of requests) {
    for (const item of Array.isArray(body.input) ? body.input : []) {
      if (item?.call_id !== callId || !String(item.type).endsWith('_output')) continue;
      return typeof item.output === 'string' ? item.output : JSON.stringify(item.output);
    }
  }
  return undefined;
}
