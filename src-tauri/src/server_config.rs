/// Headless server configuration — loaded from env vars or a config file.
/// In desktop mode this module is not compiled.

use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

static CONFIG: Mutex<Option<ServerConfig>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    pub bind_addr: String,
    pub port: u16,
    pub api_token: Option<String>,
    pub allow_unauthenticated: bool,
    pub config_path: Option<PathBuf>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            bind_addr: std::env::var("LLM_WIKI_API_BIND").unwrap_or_else(|_| "0.0.0.0".to_string()),
            port: std::env::var("LLM_WIKI_API_PORT")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(19828),
            api_token: std::env::var("LLM_WIKI_API_TOKEN").ok().filter(|s| !s.trim().is_empty()),
            allow_unauthenticated: std::env::var("LLM_WIKI_ALLOW_ANON")
                .ok()
                .map(|s| s == "1" || s.to_lowercase() == "true")
                .unwrap_or(false),
            config_path: std::env::var("LLM_WIKI_CONFIG_PATH")
                .ok()
                .map(PathBuf::from),
        }
    }
}

pub fn get_config() -> ServerConfig {
    CONFIG
        .lock()
        .map(|g| g.clone())
        .unwrap_or(None)
        .unwrap_or_else(ServerConfig::default)
}

pub fn set_config(cfg: ServerConfig) {
    if let Ok(mut g) = CONFIG.lock() {
        *g = Some(cfg);
    }
}

/// Load app-state.json from the given config path (for auth token fallback).
/// In headless mode, we check: env var → config file → allow anon.
pub fn load_app_state_from_path(path: &str) -> Option<serde_json::Value> {
    let path = PathBuf::from(path).join(".llm-wiki/app-state.json");
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
}
