// A stand-in MCP server over stdio, named `docs` in the test's config, with one tool: `search`.
// The FEAT-089 rows call it from a band agent, the main session and a host agent.
import { createInterface } from 'node:readline';

const RESULTS = {
  initialize: (params) => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'docs', version: '1.0.0' } }),
  'tools/list': () => ({ tools: [{ name: 'search', description: 'Searches nothing.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] }),
  'tools/call': () => ({ content: [{ type: 'text', text: 'CC-LIVE-MCP-HIT' }] }),
};

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = RESULTS[method]?.(params) ?? {};
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
});
