//! Unified app context — provides the same interface to the API server
//! in both desktop and headless modes. In desktop mode it wraps a Tauri
//! AppHandle; in headless mode it reads config from env/config path.

#[cfg(feature = "desktop")]
pub use self::desktop::AppContext;
#[cfg(not(feature = "desktop"))]
pub use self::headless::AppContext;

#[cfg(feature = "desktop")]
mod desktop {
    use super::*;

    pub struct AppContext {
        pub handle: tauri::AppHandle,
    }

    impl AppContext {
        pub fn new(handle: tauri::AppHandle) -> Self {
            Self { handle }
        }

        pub fn emit(&self, event: &str, data: serde_json::Value) {
            let _ = self.handle.emit(event, data);
        }

        pub fn load_app_state(&self) -> Option<serde_json::Value> {
            crate::api_server::load_app_state(&self.handle)
        }
    }
}

#[cfg(not(feature = "desktop"))]
mod headless {
    use super::*;

    pub struct AppContext {
        pub config_path: Option<std::path::PathBuf>,
    }

    impl Default for AppContext {
        fn default() -> Self {
            Self {
                config_path: std::env::var("LLM_WIKI_CONFIG_PATH")
                    .ok()
                    .map(std::path::PathBuf::from),
            }
        }
    }

    impl AppContext {
        pub fn new(config_path: Option<std::path::PathBuf>) -> Self {
            Self { config_path }
        }

        pub fn emit(&self, event: &str, _data: serde_json::Value) {
            // No-op in headless mode — no webview to receive events
        }

        pub fn load_app_state(&self) -> Option<serde_json::Value> {
            let base = self.config_path.clone().unwrap_or_else(|| {
                std::env::current_dir().ok()?
            });
            let store_path = base.join(".llm-wiki/app-state.json");
            std::fs::read_to_string(&store_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
        }
    }
}

/// Event constants — shared between modes
pub const EVENT_FILE_SYNC_CHANGED: &str = "file-sync://changed";
pub const EVENT_FILE_SYNC_QUEUE: &str = "file-sync://queue-updated";

/// Emitter trait — both AppContext and tauri::AppHandle implement it
pub trait EmitEvent {
    fn emit_event(&self, event: &str, data: serde_json::Value);
}

impl EmitEvent for AppContext {
    fn emit_event(&self, event: &str, data: serde_json::Value) {
        self.emit(event, data);
    }
}

#[cfg(feature = "desktop")]
impl EmitEvent for tauri::AppHandle {
    fn emit_event(&self, event: &str, data: serde_json::Value) {
        let _ = self.emit(event, data);
    }
}
