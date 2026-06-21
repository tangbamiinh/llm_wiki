# Hybrid Approach: Headless Server + Web UI

## Goal
Convert nashsu/llm_wiki Tauri desktop app into a standalone API server + web frontend that runs headless on a server (Docker, no desktop required).

## Architecture

```
┌──────────────────────────────────────────────────┐
│  Caddy / Nginx (reverse proxy, HTTPS)            │
│  /api/* → :19828                                 │
│  /*     → serve frontend static files            │
└──────────────┬───────────────┬───────────────────┘
               │               │
    ┌──────────▼────┐  ┌──────▼────────┐
    │  API Server   │  │  Static Files  │
    │  :19828       │  │  (Vite build)  │
    │  (Rust/Axum)  │  │                │
    └───────┬───────┘  └────────────────┘
            │
    ┌───────▼────────┐
    │  Web Frontend  │
    │  (React/Vite)  │
    │  fetch() API   │
    └────────────────┘
```

## What the existing API server already does

| Endpoint | Status |
|----------|--------|
| `GET /health` | ✅ |
| `GET /api/v1/projects` | ✅ |
| `GET /api/v1/projects/{id}/files` | ✅ |
| `GET /api/v1/projects/{id}/files/content` | ✅ |
| `GET /api/v1/projects/{id}/graph` | ✅ |
| `POST /api/v1/projects/{id}/search` | ✅ |
| `GET /api/v1/projects/{id}/reviews` | ✅ |
| `POST /api/v1/projects/{id}/sources/rescan` | ✅ |
| `POST /api/v1/projects/{id}/chat` | ❌ 501 |

## Missing endpoints (need to be added)

### Critical (for core workflow)
| Endpoint | Source | Purpose |
|----------|--------|---------|
| `POST /api/v1/projects` | `commands::project` | Create new project |
| `POST /api/v1/projects/{id}/open` | `commands::project` | Open/switch project |
| `POST /api/v1/projects/{id}/files/content` | `commands::fs::write_file` | Write file |
| `POST /api/v1/projects/{id}/files/base64` | `commands::fs::write_file_base64` | Write binary |
| `POST /api/v1/projects/{id}/directories` | `commands::fs::create_directory` | Create dir |
| `DELETE /api/v1/projects/{id}/files` | `commands::fs::delete_file` | Delete file |
| `POST /api/v1/projects/{id}/vectors/upsert` | `commands::vectorstore` | Upsert vectors |
| `POST /api/v1/projects/{id}/reviews/{id}/resolve` | review.json | Resolve review item |

### Important (for ingest pipeline)
| Endpoint | Source | Purpose |
|----------|--------|---------|
| `POST /api/v1/projects/{id}/extract-images` | `commands::extract_images` | PDF/Office image extraction |
| `GET /api/v1/projects/{id}/file-sync/queue` | `commands::file_sync` | Pending file changes |
| `POST /api/v1/projects/{id}/watch` | `commands::file_sync` | Start file watcher |

### Optional (CLI agents)
| Endpoint | Source | Purpose |
|----------|--------|---------|
| `POST /api/v1/agents/claude/detect` | `commands::claude_cli` | Detect Claude CLI |
| `POST /api/v1/agents/claude/spawn` | `commands::claude_cli` | Spawn Claude |
| `POST /api/v1/agents/claude/kill` | `commands::claude_cli` | Kill Claude |

## Phase 1: API server expansion (~25h)

1. Add missing REST endpoints to `api_server.rs`
2. Add `DELETE` method support (currently only GET/POST)
3. Bind to `0.0.0.0` (configurable via env)
4. Port configurable via `LLM_WIKI_API_PORT`

## Phase 2: Headless binary (~5h)

1. Create `main_server.rs` entry point
2. Add `[[bin]]` target in `Cargo.toml`
3. Skip Tauri window, init state + start API
4. Dockerfile + docker-compose.yml

## Phase 3: Web frontend (~20h)

1. Fork existing `src/` (React + Vite)
2. Replace `invoke()` → `fetch()` to API
3. Remove `@tauri-apps/api` and plugins
4. Standard Vite dev server

## LLM pipeline stays in frontend

Ingest, chat, lint, deep research logic lives in `src/lib/` as TypeScript.
The web frontend makes LLM API calls directly (same as desktop).
Rust backend handles: file I/O, search, vector store, graph, project management.
