/// Runtime abstraction: in desktop mode we use Tauri's tokio runtime,
/// in headless server mode we use a standalone tokio runtime.
///
/// This module provides `spawn_blocking()` that works identically in both
/// build modes, so the command modules don't need \`cfg\` branches.

#[cfg(feature = "desktop")]
pub fn spawn_blocking<F, T>(f: F) -> std::pin::Pin<Box<dyn std::future::Future<Output = T>>>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    Box::pin(tauri::async_runtime::spawn_blocking(f))
}

#[cfg(not(feature = "desktop"))]
pub fn spawn_blocking<F, T>(f: F) -> tokio::task::JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
}

/// Async-aware wrapper: both variants return something you can `.await` on.
///
/// In desktop mode this is a Pin<Box<...>> wrapping the JoinHandle from
/// tauri::async_runtime.  In server mode it's a plain JoinHandle.
/// Both implement Future<Output = Result<T, JoinError>>.
#[cfg(feature = "desktop")]
pub async fn block<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("spawn_blocking join error: {e}"))
}

#[cfg(not(feature = "desktop"))]
pub async fn block<F, T>(f: F) -> Result<T, String>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| format!("spawn_blocking join error: {e}"))
}

/// Block-on wrapper for async code called from sync contexts.
/// In desktop mode this uses Tauri's runtime; in headless mode it uses
/// a fresh tokio CurrentThread runtime (called from tiny_http's sync thread pool).
#[cfg(feature = "desktop")]
pub fn block_on<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

#[cfg(not(feature = "desktop"))]
pub fn block_on<F: std::future::Future>(f: F) -> F::Output {
    // Called from tiny_http threads which don't have a Tokio runtime.
    // Use a fresh CurrentThread runtime — it's fine since we don't spawn tasks.
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("failed to build tokio runtime")
        .block_on(f)
}
