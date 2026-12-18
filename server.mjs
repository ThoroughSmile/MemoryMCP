import readline from 'node:readline';
import { handleMemoryTool, memoryTools } from './memory.mjs';

const SERVER_INFO = { name: 'ai-workspace-memory', version: '1.0.0' };
const SUPPORTED_PROTOCOLS = new Set(['2025-11-25', '2025-06-18', '2025-03-26']);

function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
function fail(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
}
function textResult(text) {
  return { content: [{ type: 'text', text }] };
}

async function handle(message) {
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    if (message && Object.hasOwn(message, 'id')) fail(message.id, -32600, 'Invalid JSON-RPC request.');
    return;
  }
  const { id, method, params = {} } = message;
  const hasId = Object.hasOwn(message, 'id');
  if (!hasId) return; // Notifications never receive a response.

  try {
    switch (method) {
      case 'server/discover':
        // Workspace's client probes modern discovery first, then negotiates
        // standard MCP initialize when this optional method is unsupported.
        fail(id, -32601, 'Method not found.');
        return;
      case 'initialize': {
        const requested = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.has(requested) ? requested : '2025-11-25';
        reply(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        });
        return;
      }
      case 'ping':
        reply(id, {});
        return;
      case 'tools/list':
        reply(id, { tools: memoryTools });
        return;
      case 'tools/call': {
        const name = params?.name;
        const args = params?.arguments ?? {};
        const result = await handleMemoryTool(name, args);
        reply(id, result);
        return;
      }
      case 'resources/list':
        reply(id, { resources: [] });
        return;
      case 'prompts/list':
        reply(id, { prompts: [] });
        return;
      default:
        fail(id, -32601, 'Method not found.');
    }
  } catch (error) {
    reply(id, {
      content: [{ type: 'text', text: error?.message || String(error) }],
      isError: true,
    });
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
process.stderr.write('AI Workspace Memory MCP ready. Tools: recall, remember.\n');
for await (const line of input) {
  if (!line.trim()) continue;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    fail(null, -32700, 'Parse error.');
    continue;
  }
  await handle(message);
}
