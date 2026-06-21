//! Headless LLM Wiki API server — runs without Tauri desktop shell.
//!
//! Launches the internal HTTP API server (port 19828) and clip server (port 19827)
//! as standalone Tokio tasks. Configuration via environment variables:
//!
//!   LLM_WIKI_API_BIND        — bind address (default: 0.0.0.0)
//!   LLM_WIKI_API_PORT        — port (default: 19828)
//!   LLM_WIKI_API_TOKEN       — Bearer token for auth
//!   LLM_WIKI_ALLOW_ANON      — allow unauthenticated access (default: false)
//!   LLM_WIKI_CONFIG_PATH     — path to project dir (for app-state.json lookup)

mod api_server;
mod clip_server;
mod commands;
mod panic_guard;
mod types;
mod async_runtime;

use std::sync::Arc;

#[tokio::main]
async fn main() {
    // Parse command line
    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 && (args[1] == "--help" || args[1] == "-h") {
        println!("llm-wiki-server — Headless LLM Wiki API server\n");
        println!("Usage: llm-wiki-server [OPTIONS]\n");
        println!("Options:");
        println!("  --help, -h      Show this help message");
        println!("  --version, -V   Show version");
        println!("\nEnvironment:");
        println!("  LLM_WIKI_API_BIND     Bind address (default: 0.0.0.0)");
        println!("  LLM_WIKI_API_PORT     Port (default: 19828)");
        println!("  LLM_WIKI_API_TOKEN    Bearer token for API auth");
        println!("  LLM_WIKI_ALLOW_ANON   Allow unauthenticated access (1/true)");
        println!("  LLM_WIKI_CONFIG_PATH  Path to project directory");
        return;
    }
    if args.len() > 1 && (args[1] == "--version" || args[1] == "-V") {
        println!("llm-wiki-server {}", env!("CARGO_PKG_VERSION"));
        return;
    }

    let bind_addr = std::env::var("LLM_WIKI_API_BIND")
        .unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("LLM_WIKI_API_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(19828);
    let api_token: Option<String> = std::env::var("LLM_WIKI_API_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty());

    eprintln!(
        "[llm-wiki-server] Starting on {}:{}{}",
        bind_addr,
        port,
        if api_token.is_some() { " (auth enabled)" } else { " (no auth)" }
    );

    // Create server-app handle (headless mode)
    let config_path = std::env::var("LLM_WIKI_CONFIG_PATH")
        .ok()
        .map(std::path::PathBuf::from);
    let server_app = api_server::ServerAppHandle::new(config_path);

    // Start clip server
    clip_server::start_clip_server();

    // Start API server (runs on tiny_http thread pool)
    api_server::start_api_server(server_app);

    // Keep the main thread alive — server loops run in background threads
    eprintln!(
        "[llm-wiki-server] API server listening on http://{}:{}{}",
        bind_addr, port, "/api/v1"
    );
    eprintln!("[llm-wiki-server] Clip server listening on http://127.0.0.1:19827");
    eprintln!("[llm-wiki-server] Press Ctrl+C to stop");

    // Graceful shutdown on Ctrl+C
    tokio::signal::ctrl_c()
        .await
        .expect("failed to listen for ctrl+c");

    eprintln!("[llm-wiki-server] Shutting down...");
}
