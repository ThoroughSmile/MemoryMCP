import { DatabaseSync } from 'node:sqlite';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.env.AI_WORKSPACE_DATA_DIR || path.join(import.meta.dirname, 'data'));
export const MEMORY_HOME = path.resolve(process.env.AI_WORKSPACE_MEMORY_DIR || path.join(DATA_DIR, 'memory'));
export const MEMORY_FILES_DIR = path.join(MEMORY_HOME, 'MemoryFiles');
export const SETTINGS_PATH = path.join(MEMORY_HOME, 'memory-settings.json');

export const DEFAULT_MEMORY_FILES = [
  { label: 'Save File 1', fileName: 'Save File 1.sqlite' },
  { label: 'Save File 2', fileName: 'Save File 2.sqlite' },
  { label: 'Save File 3', fileName: 'Save File 3.sqlite' },
];
const LEGACY_FILES = [
  ['Personal.sqlite', 'Save File 1.sqlite'],
  ['Projects.sqlite', 'Save File 2.sqlite'],
  ['Reference.sqlite', 'Save File 3.sqlite'],
];
const VALID_CATEGORIES = new Set(['general', 'project', 'progress']);
const timestamp = () => new Date().toISOString();

function ensureRealDirectory(directory) {
  try { mkdirSync(directory, { recursive: true }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const info = lstatSync(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Memory storage directories must be real directories, not symbolic links.');
  if (process.platform !== 'win32') chmodSync(directory, 0o700);
}
function ensureHome() {
  ensureRealDirectory(DATA_DIR);
  ensureRealDirectory(MEMORY_HOME);
  ensureRealDirectory(MEMORY_FILES_DIR);
}
function safeName(fileName) {
  if (typeof fileName !== 'string' || !fileName.trim()) throw new Error('Choose a memory file.');
  const name = path.basename(fileName);
  if (name !== fileName || !/^[\p{L}\p{N} _().-]+\.sqlite$/u.test(name)) throw new Error('Memory files must be .sqlite files stored in the MemoryFiles folder.');
  return name;
}
function resolveFile(fileName) {
  ensureHome();
  const name = safeName(fileName);
  const target = path.resolve(MEMORY_FILES_DIR, name);
  if (path.dirname(target) !== MEMORY_FILES_DIR) throw new Error('Memory file path is invalid.');
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const candidate = target + suffix;
    try {
      const info = lstatSync(candidate);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error('Memory database and sidecar files must be regular files.');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return target;
}
function openDb(fileName) {
  const target = resolveFile(fileName);
  const db = new DatabaseSync(target);
  if (process.platform !== 'win32') chmodSync(target, 0o600);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA journal_mode=WAL; PRAGMA temp_store=MEMORY;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('general', 'project', 'progress')),
      scope TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL COLLATE NOCASE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'automatic')),
      UNIQUE (category, scope, title)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS idx_memories_updated ON memories(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category, updated_at DESC);
  `);
  return db;
}
function readSettings() {
  ensureHome();
  try {
    const info = lstatSync(SETTINGS_PATH);
    if (info.isSymbolicLink() || !info.isFile() || info.size > 65536) throw new Error('Memory settings must be a regular file no larger than 64 KB.');
    const value = JSON.parse(readFileSync(SETTINGS_PATH, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Memory settings are invalid.');
    const storedName = safeName(value.activeMemoryFile);
    const legacyNames = {
      'Personal.sqlite': 'Save File 1.sqlite',
      'Projects.sqlite': 'Save File 2.sqlite',
      'Reference.sqlite': 'Save File 3.sqlite',
    };
    const activeMemoryFile = legacyNames[storedName] || storedName;
    if (activeMemoryFile !== storedName) return writeSettings({ activeMemoryFile });
    return { schemaVersion: 3, activeMemoryFile };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const initial = { schemaVersion: 3, activeMemoryFile: DEFAULT_MEMORY_FILES[0].fileName };
  writeSettings(initial);
  return initial;
}
function writeSettings(value) {
  ensureHome();
  const safe = { schemaVersion: 3, activeMemoryFile: safeName(value.activeMemoryFile) };
  const temporary = SETTINGS_PATH + '.' + process.pid + '.tmp';
  writeFileSync(temporary, JSON.stringify(safe, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  const tempInfo = lstatSync(temporary);
  if (tempInfo.isSymbolicLink() || !tempInfo.isFile()) throw new Error('Temporary memory settings file is invalid.');
  renameSync(temporary, SETTINGS_PATH);
  return safe;
}
function migrateLegacy() {
  for (const [oldName, newName] of LEGACY_FILES) {
    const oldPath = path.join(MEMORY_FILES_DIR, oldName);
    const newPath = path.join(MEMORY_FILES_DIR, newName);
    if (existsSync(oldPath) && !existsSync(newPath)) renameSync(oldPath, newPath);
  }
}
function withDb(fileName, callback) {
  const db = openDb(fileName);
  try { return callback(db); } finally { db.close(); }
}
function clean(value, label, max) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(label + ' is required.');
  const text = value.trim();
  if (text.length > max) throw new Error(label + ' must be ' + max + ' characters or fewer.');
  return text;
}

export function initializeMemoryHome() {
  ensureHome();
  migrateLegacy();
  for (const profile of DEFAULT_MEMORY_FILES) withDb(profile.fileName, () => {});
  const settings = readSettings();
  if (!existsSync(resolveFile(settings.activeMemoryFile))) writeSettings({ activeMemoryFile: DEFAULT_MEMORY_FILES[0].fileName });
  return initializeAndGetState();
}
export function initializeAndGetState() {
  ensureHome();
  const settings = readSettings();
  const files = readdirSync(MEMORY_FILES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.sqlite'))
    .map((entry) => {
      const fileName = entry.name;
      const fullPath = path.join(MEMORY_FILES_DIR, fileName);
      const stat = statSync(fullPath);
      const memoryCount = withDb(fileName, (db) => Number(db.prepare('SELECT COUNT(*) AS n FROM memories').get().n));
      return {
        fileName, label: fileName.replace(/\.sqlite$/i, ''), fullPath,
        isActive: fileName === settings.activeMemoryFile,
        isDefault: DEFAULT_MEMORY_FILES.some((item) => item.fileName.toLowerCase() === fileName.toLowerCase()),
        memoryCount, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString(),
      };
    }).sort((a, b) => a.label.localeCompare(b.label));
  return {
    memoryHome: MEMORY_HOME, memoryFilesDir: MEMORY_FILES_DIR,
    created: [], activeMemoryFile: settings.activeMemoryFile, files,
    searchMode: 'SQLite indexed profile queries', settingsPath: SETTINGS_PATH,
  };
}
export function getActiveMemory() {
  const activeMemoryFile = readSettings().activeMemoryFile;
  const target = resolveFile(activeMemoryFile);
  if (!existsSync(target)) throw new Error('The active memory profile does not exist.');
  return { fileName: activeMemoryFile, filePath: target };
}
export function listMemories(fileName) {
  return withDb(safeName(fileName), (db) => db.prepare(`SELECT id, category, scope, title, content, created_at, updated_at, source
    FROM memories ORDER BY updated_at DESC, title COLLATE NOCASE`).all());
}
export function setActiveMemoryFile(fileName) {
  const safe = safeName(fileName);
  if (!existsSync(resolveFile(safe))) throw new Error('That memory file does not exist. Refresh and try again.');
  return writeSettings({ activeMemoryFile: safe });
}
export function createMemoryFile(label) {
  if (typeof label !== 'string' || !label.trim() || label.trim().length > 70) throw new Error('Memory file name must be between 1 and 70 characters.');
  const fileName = label.trim().replace(/\.sqlite$/i, '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/g, '').trim() + '.sqlite';
  const target = resolveFile(fileName);
  if (existsSync(target)) throw new Error('A memory file named "' + fileName + '" already exists.');
  withDb(fileName, () => {});
  return { fileName, fullPath: target };
}
export function deleteMemoryFile(fileName) {
  const safe = safeName(fileName);
  if (DEFAULT_MEMORY_FILES.some((item) => item.fileName.toLowerCase() === safe.toLowerCase())) throw new Error('The three default memory files cannot be deleted.');
  const target = resolveFile(safe);
  if (!existsSync(target)) throw new Error('That memory file does not exist. Refresh and try again.');
  withDb(safe, () => {});
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      const candidate = target + suffix;
      const info = lstatSync(candidate);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error('Memory database sidecars must be regular files.');
      rmSync(candidate);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const activeMemoryFile = readSettings().activeMemoryFile === safe
    ? DEFAULT_MEMORY_FILES[0].fileName : readSettings().activeMemoryFile;
  writeSettings({ activeMemoryFile });
  return { deleted: true, fileName: safe, activeMemoryFile };
}
export function saveMemory(input) {
  if (!input || typeof input !== 'object') throw new Error('Memory input must be an object.');
  const category = VALID_CATEGORIES.has(input.category) ? input.category : 'general';
  const scope = typeof input.scope === 'string' ? input.scope.trim().slice(0, 120) : '';
  const title = clean(input.title, 'Memory title', 120);
  const content = clean(input.content, 'Memory content', 6000);
  const source = input.source === 'automatic' ? 'automatic' : 'manual';
  const fileName = safeName(input.fileName);
  return withDb(fileName, (db) => {
    const now = timestamp();
    if (input.id !== undefined && input.id !== null && input.id !== '') {
      const id = Number(input.id);
      const changed = db.prepare('UPDATE memories SET category=?, scope=?, title=?, content=?, updated_at=?, source=? WHERE id=?')
        .run(category, scope, title, content, now, source, id);
      if (Number(changed.changes) !== 1) throw new Error('The selected memory no longer exists. Refresh and try again.');
      return { saved: 'updated', id, source };
    }
    const existing = db.prepare('SELECT id FROM memories WHERE category=? AND scope=? AND title=? COLLATE NOCASE').get(category, scope, title);
    if (existing) {
      db.prepare(`UPDATE memories SET content=?, updated_at=?, source=CASE WHEN ?='manual' THEN 'manual' ELSE source END WHERE id=?`)
        .run(content, now, source, existing.id);
      return { saved: 'updated', id: Number(existing.id), source };
    }
    const inserted = db.prepare(`INSERT INTO memories (category, scope, title, content, created_at, updated_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(category, scope, title, content, now, now, source);
    return { saved: 'created', id: Number(inserted.lastInsertRowid), source };
  });
}
export function deleteMemory(fileName, id) {
  return withDb(safeName(fileName), (db) => {
    const result = db.prepare('DELETE FROM memories WHERE id=?').run(Number(id));
    if (Number(result.changes) !== 1) throw new Error('Memory not found; nothing was deleted.');
    return { deleted: true };
  });
}
export function copyMemories(sourceFileName, targetFileName, ids) {
  const source = safeName(sourceFileName);
  const target = safeName(targetFileName);
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100) throw new Error('Select between 1 and 100 memories to copy.');
  if (source === target) throw new Error('Choose a different destination memory file.');
  const selected = withDb(source, (db) => db.prepare('SELECT category, scope, title, content, created_at, updated_at, source FROM memories WHERE id IN (' + ids.map(() => '?').join(',') + ')').all(...ids.map(Number)));
  if (!selected.length) throw new Error('None of the selected memories were found.');
  return withDb(target, (db) => {
    db.exec('BEGIN IMMEDIATE;');
    let copied = 0, skipped = 0;
    try {
      const insert = db.prepare(`INSERT INTO memories (category, scope, title, content, created_at, updated_at, source)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(category, scope, title) DO NOTHING`);
      for (const item of selected) {
        const result = insert.run(item.category, item.scope, item.title, item.content, item.created_at, timestamp(), item.source || 'manual');
        if (Number(result.changes) === 1) copied += 1; else skipped += 1;
      }
      db.exec('COMMIT;');
    } catch (error) { db.exec('ROLLBACK;'); throw error; }
    return { copied, skipped, total: selected.length };
  });
}
function tokens(query) {
  return [...new Set(String(query || '').normalize('NFKC').toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, 32);
}
export function listMemoriesForModel(query = '', category, limit = 8) {
  const active = getActiveMemory();
  const terms = tokens(query);
  const memories = withDb(active.fileName, (db) => {
    let rows = db.prepare('SELECT id, category, scope, title, content, updated_at, source FROM memories').all();
    if (category) rows = rows.filter((row) => row.category === category);
    if (terms.length) {
      const phrase = String(query).normalize('NFKC').toLocaleLowerCase().trim();
      rows = rows.map((row) => {
        const title = row.title.normalize('NFKC').toLocaleLowerCase();
        const scope = row.scope.normalize('NFKC').toLocaleLowerCase();
        const content = row.content.normalize('NFKC').toLocaleLowerCase();
        const combined = title + ' ' + scope + ' ' + content;
        let score = 0;
        for (const term of terms) {
          if (title.includes(term)) score += 12;
          if (scope.includes(term)) score += 6;
          if (content.includes(term)) score += 1;
        }
        if (phrase && title.includes(phrase)) score += 24;
        else if (phrase && scope.includes(phrase)) score += 12;
        else if (phrase && content.includes(phrase)) score += 4;
        if (terms.every((term) => combined.includes(term))) score += 10;
        return { row, score };
      }).filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || b.row.updated_at.localeCompare(a.row.updated_at))
        .map((item) => item.row);
    } else {
      const order = { general: 0, project: 1, progress: 2 };
      rows.sort((a, b) => {
        const profileA = a.scope === 'user-profile' ? 0 : 1;
        const profileB = b.scope === 'user-profile' ? 0 : 1;
        if (profileA !== profileB) return profileA - profileB;
        if (profileA === 0) {
          const titles = ['Communication preferences', 'Stable context', 'Long-term goals and interests'];
          const rank = value => { const index = titles.findIndex(title => title.toLowerCase() === value.toLowerCase()); return index < 0 ? 3 : index; };
          if (rank(a.title) !== rank(b.title)) return rank(a.title) - rank(b.title);
        }
        return order[a.category] - order[b.category] || b.updated_at.localeCompare(a.updated_at);
      });
    }
    return rows.slice(0, limit);
  });
  return { active, memories };
}
export function saveMemoryForModel(input) {
  const active = getActiveMemory();
  return { ...saveMemory({ ...input, fileName: active.fileName }), fileName: active.fileName };
}
