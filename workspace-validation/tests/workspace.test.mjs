import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { handleWorkspaceTool } from '../workspace.mjs';

async function fixture(t, permissionMode = 'safe') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workspace-mcp-'));
  const data = path.join(root, 'app-data');
  const workspace = path.join(root, 'workspace');
  await mkdir(workspace);
  await writeFile(path.join(workspace, 'sample.txt'), 'alpha\nbeta target\ngamma\n');
  process.env.WORKSPACE_ROOT = workspace;
  process.env.WORKSPACE_MCP_SETTINGS_PATH = path.join(data, 'workspace-settings.json');
  process.env.AI_WORKSPACE_DATA_DIR = data;
  const settings = {
    schemaVersion: 2, accessMode: 'restricted', permissionMode,
    workspaceRoot: workspace, allowedRoot: workspace,
    maxReadLines: 500, maxReadChars: 32000,
  };
  await mkdir(data, { recursive: true });
  await writeFile(process.env.WORKSPACE_MCP_SETTINGS_PATH, JSON.stringify(settings));
  t.after(async () => {
    delete process.env.WORKSPACE_ROOT;
    delete process.env.WORKSPACE_MCP_SETTINGS_PATH;
    delete process.env.AI_WORKSPACE_DATA_DIR;
    await rm(root, { recursive: true, force: true });
  });
  return { root, workspace };
}

test('read supports line ranges and focused context excerpts', async t => {
  const { workspace } = await fixture(t);
  const ranged = await handleWorkspaceTool('read', { path: 'sample.txt', start_line: 2, end_line: 3 });
  assert.match(ranged.content[0].text, /beta target/);
  const focused = await handleWorkspaceTool('read', { path: 'sample.txt', query: 'target', context_lines: 1 });
  assert.match(focused.content[0].text, /Focused results/);
  assert.match(focused.content[0].text, /gamma/);
  assert.equal(focused.isError, undefined);
});

test('search returns file path, matching line number and content', async t => {
  await fixture(t);
  const result = await handleWorkspaceTool('search', { query: 'beta target' });
  assert.match(result.content[0].text, /sample\.txt:2: beta target/);
});

test('restricted paths cannot escape selected folder', async t => {
  const { root } = await fixture(t);
  const result = await handleWorkspaceTool('read', { path: path.join(root, 'outside.txt') });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /outside the selected restricted folder/);
});

test('edit refuses modifications in Safe Mode and works in Operator Mode', async t => {
  const { workspace } = await fixture(t, 'safe');
  const denied = await handleWorkspaceTool('edit', { path: 'new.txt', operation: 'create', content: 'hello' });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /Safe Mode/);

  const settings = JSON.parse(await readFile(process.env.WORKSPACE_MCP_SETTINGS_PATH, 'utf8'));
  settings.permissionMode = 'operator';
  await writeFile(process.env.WORKSPACE_MCP_SETTINGS_PATH, JSON.stringify(settings));
  const created = await handleWorkspaceTool('edit', { path: 'new.txt', operation: 'create', content: 'hello' });
  assert.equal(created.isError, undefined);
  assert.equal(await readFile(path.join(workspace, 'new.txt'), 'utf8'), 'hello');
});
