import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('real Memory MCP stdio server negotiates and serves recall/remember tools', { timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'memory-mcp-protocol-'));
  const data = path.join(root, 'app-data');
  const child = spawn(process.execPath, [path.join(projectRoot, 'server.mjs')], {
    cwd: projectRoot,
    env: {
      ...process.env,
      AI_WORKSPACE_DATA_DIR: data,
      AI_WORKSPACE_MEMORY_DIR: path.join(data, 'memory'),
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  const request = async message => {
    child.stdin.write(JSON.stringify(message) + '\n');
    const next = await iterator.next();
    assert.equal(next.done, false, 'MCP server closed stdout before replying');
    return JSON.parse(next.value);
  };

  try {
    const discovery = await request({
      jsonrpc: '2.0', id: 1, method: 'server/discover', params: {},
    });
    assert.equal(discovery.error?.code, -32601);

    const initialized = await request({
      jsonrpc: '2.0', id: 2, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'AI Workspace', version: 'test' } },
    });
    assert.equal(initialized.result?.protocolVersion, '2025-03-26');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const listed = await request({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });
    assert.deepEqual(listed.result.tools.map(tool => tool.name), ['recall', 'remember']);

    const saved = await request({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: {
        name: 'remember',
        arguments: {
          category: 'project', scope: 'protocol', title: 'End-to-end test',
          content: 'The Memory MCP responds over a persistent stdio process.',
          capture_mode: 'explicit',
        },
      },
    });
    assert.match(saved.result.content[0].text, /saved memory/);

    const recalled = await request({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'recall', arguments: { query: 'persistent stdio process' } },
    });
    assert.match(recalled.result.content[0].text, /End-to-end test/);
    assert.match(recalled.result.content[0].text, /persistent stdio process/);
  } finally {
    child.stdin.end();
    lines.close();
    await once(child, 'exit');
    await rm(root, { recursive: true, force: true });
  }
});
