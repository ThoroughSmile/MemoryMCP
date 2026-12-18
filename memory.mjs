import {
  initializeMemoryHome, listMemoriesForModel, saveMemoryForModel,
} from './memory-store.mjs';

const categories = ['general', 'project', 'progress'];

export const memoryTools = [
  {
    name: 'recall',
    description: 'Retrieve relevant saved information from the memory file currently selected by the user in the AI Workspace Memory dashboard. At the beginning of every new chat, recall once before answering: omit query for a short profile/overview, then use a concise topic query when a specific project or topic becomes relevant. The active file is user-selected; never assume other profiles are active.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200 },
        category: { type: 'string', enum: categories },
        limit: { type: 'integer', minimum: 1, maximum: 12, default: 8 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'remember',
    description: 'Save durable information to the memory file currently selected by the user. This tool supports explicit saves and automatic memory capture. At the end of each user turn, assess whether the user directly shared a new durable preference, communication style, stable non-sensitive context, long-term goal, project decision or constraint, or meaningful progress that will help in a later chat. When it qualifies, proactively call remember during the same turn with capture_mode="automatic" even when the user did not say "remember this". Maintain a small reusable user profile with category="general" and scope="user-profile" using the titles "Communication preferences", "Stable context", and "Long-term goals and interests"; update matching entries rather than creating duplicates. Store project-specific decisions and progress under category="project" or "progress" with scope set to the exact project name. Preserve corrections and latest confirmed state; do not overwrite a conflicting memory based on inference. Never automatically save sensitive personal information, health/financial/legal/sexual/religious/political details, credentials, secrets, precise identifiers or addresses, speculation, private information about other people, full transcripts, hidden reasoning, or temporary details. When uncertain whether something should persist, ask before saving. Use capture_mode="explicit" for user-requested saves. Keep memories concise, reviewable, and useful across chats.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: categories },
        scope: { type: 'string', maxLength: 120, default: '' },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        content: { type: 'string', minLength: 1, maxLength: 6000 },
        capture_mode: { type: 'string', enum: ['explicit', 'automatic'], default: 'explicit' },
      },
      required: ['category', 'title', 'content'],
      additionalProperties: false,
    },
  },
];

function validateString(value, label, min, max, required = true) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new Error(label + ' must be text.');
  const clean = value.trim();
  if (required && clean.length < min) throw new Error(label + ' is required.');
  if (clean.length > max) throw new Error(label + ' must be ' + max + ' characters or fewer.');
  return clean;
}

export async function handleMemoryTool(name, input = {}) {
  initializeMemoryHome();
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Tool arguments must be an object.');
  if (name === 'recall') {
    const query = validateString(input.query, 'Query', 0, 200, false);
    if (input.category !== undefined && !categories.includes(input.category)) throw new Error('Category must be general, project, or progress.');
    const limit = input.limit === undefined ? 8 : input.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > 12) throw new Error('Limit must be an integer from 1 to 12.');
    const { active, memories } = listMemoriesForModel(query, input.category, limit);
    if (!memories.length) {
      return { content: [{ type: 'text', text: 'Active memory file: ' + active.fileName + '. No matching memories were found.' }] };
    }
    const entries = [];
    let chars = 0;
    let omitted = 0;
    for (const memory of memories) {
      const origin = memory.source === 'automatic' ? 'auto-saved' : 'user-saved';
      const entry = '[' + memory.category + (memory.scope ? ' | ' + memory.scope : '') + ' | ' + origin + '] '
        + memory.title + ' (ID ' + memory.id + ')\n' + memory.content;
      const extra = entry.length + (entries.length ? 2 : 0);
      if (chars + extra > 6500) { omitted += 1; continue; }
      entries.push(entry);
      chars += extra;
    }
    const note = omitted ? '\n\n' + omitted + ' additional entr' + (omitted === 1 ? 'y was' : 'ies were')
      + ' omitted to keep the response within 6,500 characters. Narrow the query to retrieve them.' : '';
    return { content: [{ type: 'text', text: 'Active memory file: ' + active.fileName + '\nRetrieved '
      + entries.length + ' memor' + (entries.length === 1 ? 'y' : 'ies') + '.' + note + '\n\n' + entries.join('\n\n') }] };
  }
  if (name === 'remember') {
    if (!categories.includes(input.category)) throw new Error('Category must be general, project, or progress.');
    const scope = validateString(input.scope ?? '', 'Scope', 0, 120, false);
    const title = validateString(input.title, 'Title', 1, 120);
    const content = validateString(input.content, 'Content', 1, 6000);
    const captureMode = input.capture_mode ?? 'explicit';
    if (!['explicit', 'automatic'].includes(captureMode)) throw new Error('Capture mode must be explicit or automatic.');
    const saved = saveMemoryForModel({
      category: input.category, scope, title, content,
      source: captureMode === 'automatic' ? 'automatic' : 'manual',
    });
    const action = saved.saved === 'created' ? 'saved' : 'updated';
    const prefix = saved.source === 'automatic' ? 'Automatically' : 'Explicitly';
    return { content: [{ type: 'text', text: prefix + ' ' + action + ' memory ' + saved.id + ' in '
      + saved.fileName + ': ' + title + '.' }] };
  }
  throw new Error('Unknown Memory MCP tool: ' + String(name));
}
