# AI Workspace — Memory MCP

An independent, local-first Model Context Protocol server for durable memory profiles. It is designed to integrate cleanly with AI Workspace but speaks standard MCP over stdio and can be used by other compatible clients.

## Tools

| Tool | Function |
|---|---|
| `recall` | Retrieve relevant memories from the currently active profile. |
| `remember` | Save explicit or automatic durable memories into the active profile. |

The tool names, categories, capture modes, and profile behavior are retained from the previous combined project. Workspace file operations are not part of this server; they live in the separate Workspace MCP.

## Requirements and start

- Windows, macOS, or Linux.
- Node.js 22.16 or newer.
- No third-party npm dependencies.

Start with `node server.mjs` or `npm start`. Standard MCP JSON-RPC messages use stdin/stdout; startup diagnostics go to stderr. The server supports MCP initialize, tools/list, tools/call and ping.

## Storage

When managed by AI Workspace, the app injects `AI_WORKSPACE_DATA_DIR`. Profiles are stored under:

```
<AI_WORKSPACE_DATA_DIR>/memory/
  memory-settings.json
  MemoryFiles/
    Save File 1.sqlite
    Save File 2.sqlite
    Save File 3.sqlite
```

The same SQLite databases are managed by the AI Workspace Memory screen. The server and app use SQLite WAL mode and a busy timeout so that normal reads and writes can share the profiles. The default profiles cannot be deleted. Additional profiles can be created and removed in the app.

For standalone use, the server stores data in its local `data/memory` directory unless `AI_WORKSPACE_DATA_DIR` or `AI_WORKSPACE_MEMORY_DIR` is set.

## Memory behavior

- Categories are `general`, `project`, and `progress`.
- Each profile has its own persistent SQLite database.
- Entries are updated by ID or by matching category, scope, and title.
- The active profile is shared by the MCP tools and the app dashboard.
- `remember` records whether a memory was saved explicitly or captured automatically.
- Automatic capture remains model-initiated. The server does not passively record complete conversations.

Automatic capture should be conservative: do not store sensitive details, credentials, secrets, precise identifiers or addresses, private information about other people, speculation, hidden reasoning, or temporary conversation details. When persistence is uncertain, ask first.

## Other clients

Add a stdio server using command `node` and args `["/absolute/path/to/server.mjs"]`. No proprietary app API is required.
