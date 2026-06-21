/**
 * Tauri API shim — fetch-backed replacements for all `@tauri-apps/*`
 * imports so the frontend works in headless / pure-browser mode.
 *
 * Usage: add Vite resolve aliases so every `@tauri-apps/...` import
 * lands here instead of (the missing) npm packages:
 *
 *   resolve: {
 *     alias: {
 *       "@tauri-apps/api/core": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/api/event": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/api/window": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-dialog": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-opener": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-autostart": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-store": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-shell": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *       "@tauri-apps/plugin-http": path.resolve(__dirname, "src/lib/tauri-api-shim.ts"),
 *     },
 *   },
 *
 * Command-to-endpoint mapping:
 * ─────────────────────────────
 * The `invoke()` function below translates ~50 Tauri command names into
 * REST calls.  Commands with dedicated HTTP routes go there; everything
 * else falls back to `POST /api/v1/command` so the Rust side can still
 * handle it (or return 501 cleanly).
 */

/* ────────────────────────── Configuration ────────────────────────────── */

/**
 * API base URL. Configurable at runtime:
 *   1. `window.__LLM_WIKI_API_BASE_URL__` (JS-set, e.g. in index.html)
 *   2. `import.meta.env.VITE_API_BASE_URL` (Vite env var)
 *   3. Same-origin default (empty string → relative URLs)
 */
function getApiBaseUrl(): string {
  if (typeof window !== "undefined" && (window as Record<string, unknown>).__LLM_WIKI_API_BASE_URL__) {
    return String((window as Record<string, unknown>).__LLM_WIKI_API_BASE_URL__)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viteVal = (import.meta as any).env?.VITE_API_BASE_URL as string | undefined
  if (viteVal) return viteVal
  return ""
}

function api(url: string): string {
  return `${getApiBaseUrl()}${url}`
}

/* ────────────────────────── Helpers ───────────────────────────────────── */

async function apiFetch<T>(
  method: string,
  path: string,
  body?: Record<string, unknown> | null,
  headers?: Record<string, string>,
): Promise<T> {
  const resp = await fetch(api(path), {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!resp.ok) {
    const text = await resp.text().catch(() => "")
    throw new Error(
      `API ${resp.status} ${resp.statusText} ${path}: ${text.slice(0, 300)}`,
    )
  }
  return resp.json() as Promise<T>
}

/**
 * Resolve a project by id or filesystem path. Accepts a string from
 * invoke() params (which could be an id, a path, or missing).
 */
async function resolveProjectId(
  id?: string | null,
  path?: string,
): Promise<string> {
  if (id) return id
  if (path) {
    // Try to resolve path → id via the projects list
    const data = await apiFetch<{ projects: Array<{ id: string; path: string }> }>(
      "GET",
      "/api/v1/projects",
    )
    const p = data.projects.find((p) => {
      const stored = p.path.replace(/\\/g, "/").replace(/\/+$/, "")
      const target = path.replace(/\\/g, "/").replace(/\/+$/, "")
      return stored === target || stored.toLowerCase() === target.toLowerCase()
    })
    if (p) return p.id
    // Fallback: use the path itself (Rust backend handles it)
    return path
  }
  return "current"
}

/* ────────────────────────── invoke() ──────────────────────────────────── */

/**
 * Drop-in replacement for `@tauri-apps/api/core::invoke`.
 *
 * Translates Tauri command names to HTTP endpoints. Commands that have
 * a dedicated route get that; everything else goes to a generic
 * `POST /api/v1/command` so the Rust handler can decide what to do.
 *
 * Parameter mapping:
 *   - Commands expecting `projectPath` in the body get `projectId`
 *     injected into the URL path.  The `projectPath` field is also
 *     forwarded in the body for Rust-side disambiguation.
 *   - Commands expecting absolute filesystem paths are forwarded
 *     through the generic endpoint unchanged.
 */
export async function invoke<T = unknown>(
  command: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const p = params ?? {}

  // ── Vector / chunk operations (dedicated POST endpoints) ──────────
  const vectorChunkRoutes: Record<
    string,
    { method: string; path: string; idFromKey: string }
  > = {
    vector_upsert_chunks:    { method: "POST", path: "/vectors/upsert-chunks",    idFromKey: "projectPath" },
    vector_search_chunks:    { method: "POST", path: "/vectors/search-chunks",    idFromKey: "projectPath" },
    vector_delete_page:      { method: "POST", path: "/vectors/delete-page",      idFromKey: "projectPath" },
    vector_delete:           { method: "POST", path: "/vectors/delete",           idFromKey: "projectPath" },
    vector_count_chunks:     { method: "POST", path: "/vectors/count-chunks",     idFromKey: "projectPath" },
    vector_count:            { method: "POST", path: "/vectors/count",            idFromKey: "projectPath" },
    vector_clear_chunks:     { method: "POST", path: "/vectors/clear-chunks",     idFromKey: "projectPath" },
    vector_optimize_chunks:  { method: "POST", path: "/vectors/optimize-chunks",  idFromKey: "projectPath" },
    vector_upsert:           { method: "POST", path: "/vectors/upsert",           idFromKey: "projectPath" },
    vector_search:           { method: "POST", path: "/vectors/search",           idFromKey: "projectPath" },
  }

  // ── Legacy vector table (no dedicated HTTP endpoint yet) ──────────
  if (command === "vector_legacy_row_count" || command === "vector_drop_legacy") {
    const id = await resolveProjectId(undefined, p.projectPath as string)
    const route =
      command === "vector_legacy_row_count"
        ? "vector_legacy_row_count"
        : "vector_drop_legacy"
    return apiFetch<T>("POST", `/api/v1/projects/${id}/command`, { command: route, ...p })
  }

  if (vectorChunkRoutes[command]) {
    const route = vectorChunkRoutes[command]
    const id = await resolveProjectId(undefined, p[route.idFromKey] as string)
    return apiFetch<T>(route.method, `/api/v1/projects/${id}${route.path}`, p)
  }

  // ── Search ────────────────────────────────────────────────────────
  if (command === "search_project") {
    const id = await resolveProjectId(undefined, p.projectPath as string)
    return apiFetch<T>("POST", `/api/v1/projects/${id}/search`, p)
  }

  // ── Project open / create ─────────────────────────────────────────
  if (command === "create_project" || command === "open_project") {
    return apiFetch<T>("POST", `/api/v1/projects/${command === "create_project" ? "" : "open"}`, p)
  }

  // ── File tree listing ─────────────────────────────────────────────
  if (command === "list_directory") {
    const root = p.path ? String(p.path) : undefined
    const id = await resolveProjectId(undefined, root)
    return apiFetch<T>("GET", `/api/v1/projects/${id}/files`)
  }

  // ── File read / content ───────────────────────────────────────────
  if (command === "read_file") {
    const pathStr = p.path ? String(p.path) : ""
    const id = await resolveProjectId(undefined, pathStr.split("/.llm-wiki/")[0] || pathStr.split("/wiki/")[0] || undefined)
    // Try the dedicated endpoint first
    const relPath = pathStr.replace(/^[^/]+/, "").replace(/^\//, "") || pathStr
    try {
      return apiFetch<T>("GET", `/api/v1/projects/${id}/files/content`, { path: relPath })
    } catch {
      // Fall back to generic command
      return apiFetch<T>("POST", `/api/v1/projects/${id}/command`, { command, ...p })
    }
  }

  // ── File write ────────────────────────────────────────────────────
  if (
    command === "write_file" ||
    command === "write_file_base64" ||
    command === "write_file_atomic"
  ) {
    const pathStr = p.path ? String(p.path) : ""
    const id = await resolveProjectId(undefined, pathStr.split("/.llm-wiki/")[0] || pathStr.split("/wiki/")[0] || undefined)
    const relPath = pathStr.replace(/^[^/]+/, "").replace(/^\//, "") || pathStr
    if (command === "write_file_base64") {
      return apiFetch<T>(
        "POST",
        `/api/v1/projects/${id}/command`,
        { command: "write_file_base64", ...p },
      )
    }
    try {
      return apiFetch<T>(
        "PUT",
        `/api/v1/projects/${id}/files/content`,
        { path: relPath, contents: p.contents },
      )
    } catch {
      return apiFetch<T>(
        "POST",
        `/api/v1/projects/${id}/command`,
        { command, ...p },
      )
    }
  }

  // ── File operations (copy, delete, exists, size, mtime, md5, dir) ─
  if (
    command === "copy_file" ||
    command === "copy_directory" ||
    command === "delete_file" ||
    command === "create_directory" ||
    command === "file_exists" ||
    command === "get_file_modified_time" ||
    command === "get_file_size" ||
    command === "get_file_md5" ||
    command === "read_file_as_base64" ||
    command === "preprocess_file" ||
    command === "find_related_wiki_pages"
  ) {
    const id = await resolveProjectId(undefined, p.path as string)
    return apiFetch<T>("POST", `/api/v1/projects/${id}/command`, { command, ...p })
  }

  // ── Project open folder ───────────────────────────────────────────
  if (command === "open_project_folder") {
    return Promise.resolve<void>(undefined as unknown as T) // no-op in browser
  }

  // ── File watcher / rescan ─────────────────────────────────────────
  if (
    command === "start_project_file_watcher" ||
    command === "stop_project_file_watcher" ||
    command === "rescan_project_files"
  ) {
    const id = await resolveProjectId(p.projectId as string, p.projectPath as string)
    const endpoint =
      command === "start_project_file_watcher"
        ? "files/watcher/start"
        : command === "stop_project_file_watcher"
          ? "files/watcher/stop"
          : "sources/rescan"
    return apiFetch<T>("POST", `/api/v1/projects/${id}/${endpoint}`, p)
  }

  // ── File change queue ─────────────────────────────────────────────
  if (
    command === "get_file_change_queue" ||
    command === "retry_file_change_task" ||
    command === "ignore_file_change_task"
  ) {
    const id = await resolveProjectId(undefined, p.projectPath as string)
    return apiFetch<T>("POST", `/api/v1/projects/${id}/command`, { command, ...p })
  }

  // ── Image extraction (PDF / Office) ───────────────────────────────
  if (
    command === "extract_and_save_pdf_images_cmd" ||
    command === "extract_and_save_office_images_cmd"
  ) {
    const id = await resolveProjectId(undefined, p.sourcePath as string)
    const endpoint =
      command === "extract_and_save_pdf_images_cmd"
        ? "extract-and-save-pdf-images"
        : "extract-and-save-office-images"
    return apiFetch<T>("POST", `/api/v1/projects/${id}/${endpoint}`, p)
  }

  // ── Clip / API server status ──────────────────────────────────────
  if (command === "clip_server_status") {
    return apiFetch<T>("POST", "/api/v1/command", { command })
  }
  if (command === "api_server_status") {
    const data = await apiFetch<{ status: string }>("GET", "/api/v1/health")
    return data.status as unknown as T
  }
  if (command === "api_server_reload_config") {
    return apiFetch<T>("POST", "/api/v1/command", { command })
  }
  if (command === "mcp_server_entry_path") {
    return apiFetch<T>("GET", "/api/v1/mcp/config")
  }

  // ── CLI commands (Claude / Codex) ─────────────────────────────────
  if (
    command === "claude_cli_spawn" ||
    command === "claude_cli_kill" ||
    command === "claude_cli_detect" ||
    command === "codex_cli_spawn" ||
    command === "codex_cli_kill" ||
    command === "codex_cli_detect"
  ) {
    return apiFetch<T>("POST", "/api/v1/command", { command, ...p })
  }

  // ── Misc / settings ───────────────────────────────────────────────
  if (command === "set_proxy_env" || command === "set_close_behavior") {
    return apiFetch<T>("POST", "/api/v1/command", { command, ...p })
  }

  // ── Graph ─────────────────────────────────────────────────────────
  if (command === "get_graph" || command === "graph") {
    const id = await resolveProjectId(undefined, p.projectPath as string)
    const q = p.q ? `?q=${encodeURIComponent(p.q as string)}` : ""
    const nodeType = p.nodeType ? `&nodeType=${p.nodeType}` : ""
    const limit = p.limit ? `&limit=${p.limit}` : ""
    return apiFetch<T>("GET", `/api/v1/projects/${id}/graph${q}${nodeType}${limit}`)
  }

  // ── Reviews ───────────────────────────────────────────────────────
  if (command === "get_reviews" || command === "save_review" || command === "load_reviews") {
    const id = await resolveProjectId(undefined, p.projectPath as string)
    return apiFetch<T>("GET", `/api/v1/projects/${id}/reviews`, p)
  }

  // ── Fallback: generic command dispatch ────────────────────────────
  return apiFetch<T>("POST", "/api/v1/command", { command, ...p })
}

/**
 * No-op passthrough. In headless mode files are served via HTTP
 * endpoints, not the Tauri asset server. The file path string is
 * returned unchanged — the rest of the app (file-preview, image
 * resolver) uses paths that work with HTTP anyway.
 */
export function convertFileSrc(path: string): string {
  return path
}

/* ────────────────────────── Events ────────────────────────────────────── */

export type UnlistenFn = () => void

/**
 * Stub event listener. The HTTP server doesn't push events, so all
 * listeners become no-ops that resolve immediately. The returned
 * unsubscribe function is also a no-op.
 *
 * For CLI streaming (claude-cli-*, codex-cli-*), this means the
 * transport will spawn via invoke() but won't receive any events —
 * the completion promise will never resolve. The CLI commands on the
 * Rust side should either:
 *   - Return results synchronously in the invoke() response, or
 *   - The frontend transport should handle timeout/cleanup.
 *
 * For file-sync events, polling-based sync can be added later.
 */
export function listen<T = unknown>(
  _event: string,
  _handler?: (event: { payload: T }) => void,
): Promise<UnlistenFn> {
  return Promise.resolve(() => {})
}

/* ────────────────────────── Window / Theme ────────────────────────────── */

export type Theme = "light" | "dark"

interface WindowStub {
  readonly label: string
  setTheme: (theme: Theme | null) => Promise<void>
  setBackgroundColor: (color: string) => Promise<void>
  setTitle: (title: string) => Promise<void>
}

/**
 * Stub window. The browser handles theme natively via CSS classes
 * and `prefers-color-scheme`. `setTheme()` / `setBackgroundColor()`
 * are no-ops here.
 */
function createWindowStub(): WindowStub {
  return {
    label: "main",
    async setTheme() { /* no-op in browser */ },
    async setBackgroundColor() { /* no-op in browser */ },
    async setTitle(title: string) {
      if (typeof document !== "undefined") {
        document.title = title
      }
    },
  }
}

export function getCurrentWindow(): WindowStub {
  return createWindowStub()
}

/* ────────────────────────── Dialog ────────────────────────────────────── */

interface OpenDialogOptions {
  title?: string
  directory?: boolean
  multiple?: boolean
  filters?: Array<{ name: string; extensions: string[] }>
}

/**
 * Browser-based file picker fallback. In headless mode the server
 * doesn't have a native dialog, so we:
 *   - For directory mode: prompt the user for a path string.
 *   - For file mode: prompt the user for a path string.
 *
 * In a real deployment, you could replace these with <input type="file">
 * based pickers or a custom dialog component.
 */
export async function open(options?: OpenDialogOptions): Promise<string | string[] | null> {
  const title = options?.title ?? "Select"

  if (options?.directory) {
    // Directory picker → prompt for path
    const path = prompt(`${title} (enter directory path):`)
    return path ? (options?.multiple ? [path] : path) : null
  }

  // File picker → prompt for path(s)
  const path = prompt(`${title} (enter file path):`)
  return path ? (options?.multiple ? [path] : path) : null
}

interface MessageDialogOptions {
  title?: string
  kind?: "info" | "warning" | "error"
  okLabel?: string
  cancelLabel?: string
}

/**
 * Browser alert fallback for Tauri's message dialog.
 */
export async function message(
  messageText: string,
  options?: MessageDialogOptions,
): Promise<void> {
  const title = options?.title ? `${options.title}\n\n` : ""
  const kind = options?.kind ?? "info"
  alert(`${title}[${kind.toUpperCase()}] ${messageText}`)
}

/**
 * Browser confirm fallback for Tauri's ask dialog.
 */
export async function ask(
  messageText: string,
  _options?: MessageDialogOptions,
): Promise<boolean> {
  return confirm(messageText)
}

/* ────────────────────────── Opener ────────────────────────────────────── */

/**
 * Opens a URL in a new browser tab/window.
 */
export function openUrl(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer")
}

/* ────────────────────────── Autostart ─────────────────────────────────── */

/** No-op stubs. Autostart doesn't apply in browser / headless mode. */
export async function enable(): Promise<void> {
  // no-op
}

export async function disable(): Promise<void> {
  // no-op
}

export async function isEnabled(): Promise<boolean> {
  return false
}

/* ────────────────────────── Store ─────────────────────────────────────── */

interface Store {
  get<T = unknown>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
  save(): Promise<void>
}

// Cache of loaded stores so `getStore()` returns a consistent object
const storeCache = new Map<string, Store>()

/**
 * Returns a Store object backed by the HTTP `/config` endpoint.
 * Each store name maps to a top-level key in the config. Individual
 * store keys are stored as properties of that object.
 */
export async function load(
  name: string,
  _options?: { autoSave?: boolean; defaults?: Record<string, unknown> },
): Promise<Store> {
  // Return cached store if already loaded
  const cached = storeCache.get(name)
  if (cached) return cached

  const storeName = name.replace(/\.json$/, "") // "app-state.json" → "app-state"

  const store: Store = {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      try {
        const data = await apiFetch<Record<string, unknown>>("GET", "/api/v1/config")
        const storeData = (data[storeName] ?? {}) as Record<string, unknown>
        return storeData[key] as T | undefined
      } catch {
        return undefined
      }
    },

    async set(key: string, value: unknown): Promise<void> {
      try {
        // Read current config, merge, write back
        const data = await apiFetch<Record<string, unknown>>("GET", "/api/v1/config")
        if (!data[storeName]) {
          data[storeName] = {}
        }
        ;(data[storeName] as Record<string, unknown>)[key] = value
        await apiFetch<void>("PUT", "/api/v1/config", data)
      } catch (err) {
        console.warn(`[store] failed to set ${storeName}.${key}:`, err)
      }
    },

    async delete(key: string): Promise<boolean> {
      try {
        const data = await apiFetch<Record<string, unknown>>("GET", "/api/v1/config")
        const storeData = data[storeName] as Record<string, unknown> | undefined
        if (storeData && key in storeData) {
          delete storeData[key]
          await apiFetch<void>("PUT", "/api/v1/config", data)
          return true
        }
        return false
      } catch {
        return false
      }
    },

    async save(): Promise<void> {
      // Changes are written immediately in set(), so save() is a no-op
    },
  }

  storeCache.set(name, store)
  return store
}

/* ────────────────────────── Shell ─────────────────────────────────────── */

/**
 * Stub shell `open()` — opens URL in browser.
 * The Tauri plugin-shell `open()` command opens a file/path in the
 * system's default application. In headless mode we just open URLs.
 */
export async function openShell(_path: string | Record<string, unknown>): Promise<void> {
  // no-op — can't open local files in headless mode
}

/* ────────────────────────── HTTP plugin (for tauri-fetch.ts) ──────────── */

/**
 * Drop-in for `@tauri-apps/plugin-http::fetch`. The Tauri HTTP plugin
 * bypasses CORS by routing through Rust's reqwest. In headless mode
 * we use the browser's native fetch. CORS issues are handled by the
 * Rust API server's CORS headers or a proxy.
 */
export const fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)

/* ────────────────────────── Re-exports / barrel ───────────────────────── */

// All exports grouped by the original package for clarity. The
// import-site determines which "package" it gets based on the Vite
// alias, but all exports are always available from this file.

// @tauri-apps/api/core
export { invoke, convertFileSrc }

// @tauri-apps/api/event
export { listen, type UnlistenFn }

// @tauri-apps/api/window
export { getCurrentWindow, type Theme as WindowTheme }

// @tauri-apps/plugin-dialog
export { open, message, ask }

// @tauri-apps/plugin-opener
export { openUrl }

// @tauri-apps/plugin-autostart
export { enable as enableAutostart, disable as disableAutostart, isEnabled as isAutostartEnabled }

// @tauri-apps/plugin-store
export { load }

// @tauri-apps/plugin-shell
export { openShell }

// @tauri-apps/plugin-http
export { fetch as httpFetch }
