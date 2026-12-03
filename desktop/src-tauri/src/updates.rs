//! In-app updates with staged rollout and one-click rollback.
//!
//! The app asks the V19 update feed (configured in tauri.conf.json → plugins.updater) which release
//! it should run. The feed decides staged rollout and withdrawn releases; this side only:
//! - sends a stable random install id (its rollout bucket) and the intent ("update" or "rollback"),
//! - refuses to go below ROLLBACK_FLOOR, the first release that can update itself,
//! - verifies every package against the update signing key compiled into the app (the plugin does
//!   this before installing; a package that fails verification is never run),
//! - stays off where something else owns updates: the Microsoft Store edition, raw development
//!   builds, and Linux .deb/.rpm installs (the system package manager updates those).

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Oldest version an install may go back to: the first release that ships update packages.
/// Raise it in a later release to keep installs from returning to a version with a known flaw.
const ROLLBACK_FLOOR: (u64, u64, u64) = (0, 1, 34);

static PENDING: Mutex<Option<Update>> = Mutex::new(None);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSupport {
    pub supported: bool,
    /// "direct" when in-app updates work; otherwise why not: "microsoft_store", "package_manager",
    /// "development_build".
    pub reason: &'static str,
    pub installed_version: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOffer {
    pub version: String,
    /// "update" for a newer release, "rollback" for an earlier one.
    pub kind: String,
    pub reason: String,
    pub release_page: Option<String>,
    pub published_at: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    downloaded: u64,
    total: Option<u64>,
}

pub(crate) fn support_for(bundle: Option<tauri::utils::config::BundleType>, exe_path: &str, os: &str) -> &'static str {
    use tauri::utils::config::BundleType;
    if os == "windows" && exe_path.to_ascii_lowercase().contains("\\windowsapps\\") {
        return "microsoft_store";
    }
    match bundle {
        Some(BundleType::App) | Some(BundleType::Nsis) | Some(BundleType::Msi) | Some(BundleType::AppImage) => "direct",
        Some(BundleType::Deb) | Some(BundleType::Rpm) => "package_manager",
        _ => "development_build",
    }
}

fn support() -> UpdateSupport {
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let reason = support_for(tauri::utils::platform::bundle_type(), &exe, std::env::consts::OS);
    UpdateSupport { supported: reason == "direct", reason, installed_version: env!("CARGO_PKG_VERSION").to_string() }
}

/// Allowed move from `current` to `remote` for the given intent.
pub(crate) fn version_allowed(current: (u64, u64, u64), remote: (u64, u64, u64), rollback: bool) -> bool {
    if remote == current {
        return false;
    }
    if rollback {
        return remote < current && remote >= ROLLBACK_FLOOR;
    }
    // A normal check may also move back when the feed withdrew the installed release.
    remote > current || remote >= ROLLBACK_FLOOR
}

pub(crate) fn valid_install_id(id: &str) -> bool {
    id.len() >= 16 && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn install_id(app: &AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|_| "update_state_unavailable")?;
    let path = dir.join("update-install-id");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let existing = existing.trim().to_string();
        if valid_install_id(&existing) {
            return Ok(existing);
        }
    }
    std::fs::create_dir_all(&dir).map_err(|_| "update_state_unavailable")?;
    let id = uuid::Uuid::new_v4().to_string();
    std::fs::write(&path, &id).map_err(|_| "update_state_unavailable")?;
    Ok(id)
}

#[tauri::command]
pub fn update_support() -> UpdateSupport {
    support()
}

/// Asks the feed what to install. `intent` is "update" or "rollback". Returns None when there is
/// nothing to do. The offer is kept until `update_install` or the next check.
#[tauri::command]
pub async fn update_check(app: AppHandle, intent: String) -> Result<Option<UpdateOffer>, String> {
    if !support().supported {
        return Err("updates_not_supported".into());
    }
    let rollback = match intent.as_str() {
        "update" => false,
        "rollback" => true,
        _ => return Err("update_invalid_intent".into()),
    };
    let id = install_id(&app)?;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .header("X-V19-Install-Id", id)
        .map_err(|_| "update_check_failed")?
        .header("X-V19-Update-Intent", if rollback { "rollback" } else { "update" })
        .map_err(|_| "update_check_failed")?
        .version_comparator(move |current, remote| {
            let v = remote.version;
            version_allowed((current.major, current.minor, current.patch), (v.major, v.minor, v.patch), rollback)
        })
        .build()
        .map_err(|_| "update_check_failed")?;
    let found = updater.check().await.map_err(|_| "update_check_failed")?;
    let offer = found.as_ref().map(|u| {
        let v19 = u.raw_json.get("v19");
        let text = |key: &str| v19.and_then(|v| v.get(key)).and_then(|v| v.as_str()).map(str::to_string);
        UpdateOffer {
            version: u.version.clone(),
            kind: text("kind").filter(|k| k == "update" || k == "rollback").unwrap_or_else(|| if rollback { "rollback".into() } else { "update".into() }),
            reason: text("reason").unwrap_or_default(),
            release_page: text("releasePage").filter(|p| p.starts_with("https://github.com/sahme209/axiom-releases/")),
            published_at: u.date.map(|d| d.to_string()),
        }
    });
    *PENDING.lock().map_err(|_| "update_state_unavailable")? = found;
    Ok(offer)
}

/// Downloads, verifies and installs the offered release, then restarts V19.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let update = PENDING.lock().map_err(|_| "update_state_unavailable")?.take().ok_or("update_not_checked")?;
    let mut downloaded: u64 = 0;
    let progress_app = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = progress_app.emit("v19-update-progress", ProgressEvent { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|_| "update_install_failed")?;
    // Windows installers restart V19 themselves; elsewhere restart into the new version now.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::config::BundleType;

    #[test]
    fn updates_only_where_the_app_owns_its_install() {
        assert_eq!(support_for(Some(BundleType::App), "/Applications/V19.app/Contents/MacOS/V19", "macos"), "direct");
        assert_eq!(support_for(Some(BundleType::Nsis), "C:\\Users\\a\\AppData\\Local\\V19\\V19.exe", "windows"), "direct");
        assert_eq!(support_for(Some(BundleType::Nsis), "C:\\Program Files\\WindowsApps\\VisionXIXLabs.V19Studio\\V19.exe", "windows"), "microsoft_store");
        assert_eq!(support_for(None, "C:\\Program Files\\WindowsApps\\X\\V19.exe", "windows"), "microsoft_store");
        assert_eq!(support_for(Some(BundleType::Deb), "/usr/bin/v19", "linux"), "package_manager");
        assert_eq!(support_for(Some(BundleType::AppImage), "/tmp/.mount/v19", "linux"), "direct");
        assert_eq!(support_for(None, "/home/a/target/debug/axiom-desktop", "linux"), "development_build");
    }

    #[test]
    fn rollback_never_goes_below_the_floor_or_sideways() {
        assert!(version_allowed((0, 1, 35), (0, 1, 34), true));
        assert!(!version_allowed((0, 1, 35), (0, 1, 33), true));
        assert!(!version_allowed((0, 1, 35), (0, 1, 36), true));
        assert!(!version_allowed((0, 1, 35), (0, 1, 35), true));
    }

    #[test]
    fn updates_go_forward_or_back_from_a_withdrawn_release() {
        assert!(version_allowed((0, 1, 35), (0, 1, 36), false));
        assert!(version_allowed((0, 1, 36), (0, 1, 35), false));
        assert!(!version_allowed((0, 1, 35), (0, 1, 30), false));
        assert!(!version_allowed((0, 1, 35), (0, 1, 35), false));
    }

    #[test]
    fn install_ids_are_checked() {
        assert!(valid_install_id("0f8fad5b-d9cb-469f-a165-70867728950e"));
        assert!(!valid_install_id("short"));
        assert!(!valid_install_id("../../etc/passwd-aaaaaaaaaaaaaa"));
    }
}
