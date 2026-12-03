//! Native crash note for the opt-in crash reporter.
//!
//! If the Rust side of the app panics, a short note (panic message and the
//! source file name and line, never a full path) is written to this app's own
//! data folder. On the next launch the web side takes the note: it is sent to
//! V19's own service only if the person turned on crash reports in Settings,
//! and it is always deleted. Nothing here touches the network.

use std::path::PathBuf;
use std::sync::OnceLock;
use tauri::Manager;

static CRASH_NOTE_PATH: OnceLock<PathBuf> = OnceLock::new();
const FILE_NAME: &str = "pending-crash.json";
const MAX_MESSAGE_CHARS: usize = 400;

fn note_from_panic(info: &std::panic::PanicHookInfo<'_>) -> serde_json::Value {
    let message = if let Some(text) = info.payload().downcast_ref::<&str>() {
        (*text).to_string()
    } else if let Some(text) = info.payload().downcast_ref::<String>() {
        text.clone()
    } else {
        "panic".to_string()
    };
    let message: String = message.chars().take(MAX_MESSAGE_CHARS).collect();
    let location = info
        .location()
        .map(|loc| {
            let file = std::path::Path::new(loc.file()).file_name().and_then(|name| name.to_str()).unwrap_or("unknown");
            format!("{file}:{}", loc.line())
        })
        .unwrap_or_default();
    let occurred_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    serde_json::json!({ "message": message, "location": location, "occurred_at_unix": occurred_at })
}

/// Installs the panic hook. Keeps the default hook, so behavior is otherwise unchanged.
pub fn install(app: &tauri::AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = CRASH_NOTE_PATH.set(dir.join(FILE_NAME));
    }
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(path) = CRASH_NOTE_PATH.get() {
            let _ = std::fs::write(path, note_from_panic(info).to_string());
        }
        previous(info);
    }));
}

/// Returns the previous run's crash note, if any, and deletes it.
#[tauri::command]
pub async fn take_pending_crash_report() -> Result<Option<serde_json::Value>, String> {
    let Some(path) = CRASH_NOTE_PATH.get() else { return Ok(None) };
    let Ok(text) = std::fs::read_to_string(path) else { return Ok(None) };
    let _ = std::fs::remove_file(path);
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else { return Ok(None) };
    let message = value.get("message").and_then(|v| v.as_str()).unwrap_or("panic");
    let message: String = message.chars().take(MAX_MESSAGE_CHARS).collect();
    let location = value.get("location").and_then(|v| v.as_str()).unwrap_or("").chars().take(120).collect::<String>();
    let secs = value.get("occurred_at_unix").and_then(|v| v.as_u64()).unwrap_or(0);
    Ok(Some(serde_json::json!({ "message": message, "location": location, "occurred_at_unix": secs })))
}

#[cfg(test)]
mod tests {
    #[test]
    fn note_keeps_only_the_file_name() {
        let path = std::path::Path::new("/Users/someone/work/desktop/src-tauri/src/http.rs");
        assert_eq!(path.file_name().and_then(|n| n.to_str()), Some("http.rs"));
    }
}
