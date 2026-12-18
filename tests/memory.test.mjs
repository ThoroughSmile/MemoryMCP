import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = await mkdtemp(path.join(os.tmpdir(), 'memory-mcp-'));
process.env.AI_WORKSPACE_DATA_DIR = path.join(root, 'app-data');
const store = await import('../memory-store.mjs');
const tools = await import('../memory.mjs');

test('initialization creates the three default profiles', () => {
  const state = store.initializeMemoryHome();
  assert.equal(state.files.length, 3);
  assert.equal(state.activeMemoryFile, 'Save File 1.sqlite');
  assert.deepEqual(state.files.map(file => file.fileName).sort(), [
    'Save File 1.sqlite', 'Save File 2.sqlite', 'Save File 3.sqlite',
  ]);
});

test('memory tool saves and recalls durable data in the selected profile', async () => {
  store.initializeMemoryHome();
  const saved = await tools.handleMemoryTool('remember', {
    category: 'project', scope: 'test-project', title: 'Architecture choice',
    content: 'Keep the memory server independent from workspace file tools.',
    capture_mode: 'automatic',
  });
  assert.match(saved.content[0].text, /Automatically saved memory/);
  const recalled = await tools.handleMemoryTool('recall', { query: 'independent memory server' });
  assert.match(recalled.content[0].text, /Architecture choice/);
  assert.match(recalled.content[0].text, /auto-saved/);
});

test('profile switching shares the active profile selected for recall', async () => {
  store.initializeMemoryHome();
  store.createMemoryFile('Research');
  store.setActiveMemoryFile('Research.sqlite');
  store.saveMemoryForModel({
    category: 'general', scope: '', title: 'Research profile only', content: 'This entry belongs to Research.',
  });
  const recalled = await tools.handleMemoryTool('recall', {});
  assert.match(recalled.content[0].text, /Research.sqlite/);
  assert.match(recalled.content[0].text, /Research profile only/);
  store.setActiveMemoryFile('Save File 1.sqlite');
  const state = store.initializeAndGetState();
  assert.equal(state.activeMemoryFile, 'Save File 1.sqlite');
});

test('copy preserves data and skips duplicate entries; default profiles are protected', () => {
  store.initializeMemoryHome();
  store.createMemoryFile('Archive');
  const source = store.getActiveMemory().fileName;
  const saved = store.saveMemory({ fileName: source, category: 'general', title: 'Copy me', content: 'Persistent entry.' });
  const first = store.copyMemories(source, 'Archive.sqlite', [saved.id]);
  const second = store.copyMemories(source, 'Archive.sqlite', [saved.id]);
  assert.deepEqual(first, { copied: 1, skipped: 0, total: 1 });
  assert.deepEqual(second, { copied: 0, skipped: 1, total: 1 });
  assert.equal(store.listMemories('Archive.sqlite').length, 1);
  assert.throws(() => store.deleteMemoryFile('Save File 1.sqlite'), /cannot be deleted/);
});

test('profile entries update by id and delete reliably', () => {
  store.initializeMemoryHome();
  const fileName = store.getActiveMemory().fileName;
  const created = store.saveMemory({ fileName, category: 'general', title: 'Stable title', content: 'Before.' });
  const updated = store.saveMemory({ fileName, id: created.id, category: 'general', title: 'Stable title', content: 'After.' });
  assert.equal(updated.saved, 'updated');
  assert.equal(store.listMemories(fileName).find(item => item.id === created.id).content, 'After.');
  assert.deepEqual(store.deleteMemory(fileName, created.id), { deleted: true });
});

test('legacy profile names migrate without losing the selected profile', async () => {
  await mkdir(store.MEMORY_FILES_DIR, { recursive: true });
  const legacyPath = path.join(store.MEMORY_FILES_DIR, 'Projects.sqlite');
  const legacyDb = new DatabaseSync(legacyPath);
  legacyDb.exec("CREATE TABLE memories (id INTEGER PRIMARY KEY, category TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', title TEXT NOT NULL COLLATE NOCASE, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', UNIQUE(category, scope, title))");
  legacyDb.close();
  await writeFile(store.SETTINGS_PATH, JSON.stringify({ schemaVersion: 2, activeMemoryFile: 'Projects.sqlite' }));
  store.initializeMemoryHome();
  assert.equal(store.getActiveMemory().fileName, 'Save File 2.sqlite');
  const settings = JSON.parse(await readFile(store.SETTINGS_PATH, 'utf8'));
  assert.equal(settings.activeMemoryFile, 'Save File 2.sqlite');
});

test.after(async () => {
  delete process.env.AI_WORKSPACE_DATA_DIR;
  await rm(root, { recursive: true, force: true });
});
