# AI Workspace — Memory MCP

An independent, local-first Model Context Protocol server for durable memory profiles. It is designed to integrate with AI Workspace but speaks standard MCP over stdio and can be used by other compatible clients.

## Tools

| Tool | Function |
|---|---|
| `recall` | Retrieve relevant memories from the currently active profile. |
| `remember` | Save explicit or automatic durable memories into the active profile. |

The existing tool names, categories, capture modes, and profile behavior are retained. Workspace file operations are intentionally separate and live in the Workspace MCP repository.

## Requirements and start

- Windows, macOS, or Linux.
- Node.js 22.16 or newer.
- No third-party npm dependencies.

Run `node server.mjs`. The process communicates over standard input/output using MCP JSON-RPC; diagnostics go to stderr. Do not pipe npm's script banner into the protocol stream.

## Add to AI Workspace

1. Clone this repository to a folder on the machine running AI Workspace.
2. In AI Workspace, open **MCP Servers** and choose **Add local server folder**.
3. Select the cloned `NEW-TEST-1` project folder. The app detects `aiWorkspace.integration=memory` in package metadata and sets up its shared storage automatically.

The app's Memory screen and this server use the same SQLite profile files. The app owns profile creation, selection, copy and deletion; the MCP exposes only the model-facing `recall` and `remember` tools.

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

For standalone use, the server stores data in its local `data/memory` directory unless `AI_WORKSPACE_DATA_DIR` or `AI_WORKSPACE_MEMORY_DIR` is set.

## Memory behavior

- Categories: `general`, `project`, and `progress`.
- Each profile has its own persistent SQLite database.
- Entries update by ID or matching category, scope and title.
- The active profile is shared by the MCP tools and app dashboard.
- Saves record whether they were explicit or automatic.
- Automatic capture is model-initiated; the server does not passively save full conversations.

Automatic capture should remain conservative. Do not save sensitive personal information, credentials, secrets, precise identifiers or addresses, private information about other people, speculation, hidden reasoning, or temporary conversation details. Ask before saving when persistence intent is uncertain.

## Other clients

Add a stdio MCP using command `node` and args `["/absolute/path/to/server.mjs"]`. No proprietary app API is required.
