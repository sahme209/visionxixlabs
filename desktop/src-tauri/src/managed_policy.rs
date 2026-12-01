//! Organization-managed policy, deployed by IT (Intune, Jamf, Kandji, SCCM, Group Policy or configuration
//! management). Read-only: the app never writes it. Three admin-only sources are accepted:
//!   - a JSON file at a fixed per-platform path (all platforms);
//!   - a macOS configuration profile for the app's bundle identifier, which macOS materializes at
//!     /Library/Managed Preferences/com.visionxixlabs.axiom.plist;
//!   - Windows Group Policy / Intune ADMX values under HKLM\SOFTWARE\Policies\VisionXIXLabs\V19.
//!
//! Every source is converted to the same JSON shape; the frontend parses and validates it. When more than
//! one source is present the app locks (fail closed) instead of guessing which one IT meant, so a stale
//! file can never silently override a restriction pushed by MDM.
use serde::Serialize;
use std::path::PathBuf;

const MAX_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ManagedPolicyFile {
    /// No policy file: the app behaves as a personal install.
    None,
    Found { path: String, contents: String },
    /// A file exists but could not be read safely; the app treats this as locked.
    Invalid { path: String, reason: String },
}

pub fn policy_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var_os("ProgramData").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
        base.join("VisionXIXLabs").join("V19").join("policy.json")
    }
    #[cfg(target_os = "macos")]
    {
        PathBuf::from("/Library/Application Support/VisionXIXLabs/V19/policy.json")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        PathBuf::from("/etc/v19/policy.json")
    }
}

pub fn read_policy_file(path: &std::path::Path) -> ManagedPolicyFile {
    let shown = path.display().to_string();
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return ManagedPolicyFile::None,
        Err(_) => return ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() },
    };
    if !meta.file_type().is_file() {
        return ManagedPolicyFile::Invalid { path: shown, reason: "not_a_regular_file".into() };
    }
    if meta.len() > MAX_BYTES {
        return ManagedPolicyFile::Invalid { path: shown, reason: "too_large".into() };
    }
    match std::fs::read_to_string(path) {
        Ok(contents) => ManagedPolicyFile::Found { path: shown, contents },
        Err(_) => ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() },
    }
}

/// The bundle identifier, which is also the configuration-profile preference domain on macOS.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const PREFERENCE_DOMAIN: &str = "com.visionxixlabs.axiom";
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub const REGISTRY_KEY: &str = r"SOFTWARE\Policies\VisionXIXLabs\V19";
const MAX_VALUES: usize = 32;

/// Exactly one policy for this launch, from whichever admin-only source exists.
pub fn current_policy() -> ManagedPolicyFile {
    combine(vec![read_policy_file(&policy_path()), platform_managed_settings()])
}

/// None when no source exists; the first unreadable source locks; two sources lock too.
pub(crate) fn combine(sources: Vec<ManagedPolicyFile>) -> ManagedPolicyFile {
    let present: Vec<ManagedPolicyFile> = sources.into_iter().filter(|s| *s != ManagedPolicyFile::None).collect();
    if let Some(invalid) = present.iter().find(|s| matches!(s, ManagedPolicyFile::Invalid { .. })) {
        let ManagedPolicyFile::Invalid { path, reason } = invalid else { unreachable!() };
        return ManagedPolicyFile::Invalid { path: path.clone(), reason: reason.clone() };
    }
    match present.len() {
        0 => ManagedPolicyFile::None,
        1 => present.into_iter().next().unwrap_or(ManagedPolicyFile::None),
        _ => ManagedPolicyFile::Invalid {
            path: present.iter().filter_map(|s| match s { ManagedPolicyFile::Found { path, .. } => Some(path.as_str()), _ => None }).collect::<Vec<_>>().join(" + "),
            reason: "multiple_policy_sources".into(),
        },
    }
}

#[cfg(target_os = "macos")]
fn platform_managed_settings() -> ManagedPolicyFile {
    read_managed_preferences(&PathBuf::from(format!("/Library/Managed Preferences/{PREFERENCE_DOMAIN}.plist")))
}

#[cfg(target_os = "windows")]
fn platform_managed_settings() -> ManagedPolicyFile {
    read_registry_policy()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn platform_managed_settings() -> ManagedPolicyFile {
    ManagedPolicyFile::None
}

/// A configuration profile's payload, as macOS writes it (binary or XML property list).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn read_managed_preferences(path: &std::path::Path) -> ManagedPolicyFile {
    let shown = path.display().to_string();
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return ManagedPolicyFile::None,
        Err(_) => return ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() },
    };
    if !meta.file_type().is_file() {
        return ManagedPolicyFile::Invalid { path: shown, reason: "not_a_regular_file".into() };
    }
    if meta.len() > MAX_BYTES {
        return ManagedPolicyFile::Invalid { path: shown, reason: "too_large".into() };
    }
    let Ok(bytes) = std::fs::read(path) else {
        return ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() };
    };
    match plist::Value::from_reader(std::io::Cursor::new(bytes)) {
        Err(_) => ManagedPolicyFile::Invalid { path: shown, reason: "not_a_property_list".into() },
        Ok(value) => match plist_to_json(value) {
            Ok(None) => ManagedPolicyFile::None,
            Ok(Some(contents)) => ManagedPolicyFile::Found { path: shown, contents },
            Err(reason) => ManagedPolicyFile::Invalid { path: shown, reason },
        },
    }
}

/// Keys starting with "Payload" are profile bookkeeping, not settings. Every other key is passed through
/// unchanged so the frontend refuses unknown settings exactly as it does for the JSON file.
pub(crate) fn plist_to_json(value: plist::Value) -> Result<Option<String>, String> {
    let plist::Value::Dictionary(dict) = value else { return Err("not_a_dictionary".into()) };
    let mut out = serde_json::Map::new();
    for (key, value) in dict {
        if key.starts_with("Payload") {
            continue;
        }
        if out.len() >= MAX_VALUES {
            return Err("too_many_settings".into());
        }
        let converted = plist_value(value).ok_or_else(|| format!("unsupported_value:{}", short(&key)))?;
        out.insert(key, converted);
    }
    Ok(if out.is_empty() { None } else { Some(serde_json::Value::Object(out).to_string()) })
}

fn plist_value(value: plist::Value) -> Option<serde_json::Value> {
    Some(match value {
        plist::Value::String(s) => serde_json::Value::String(s),
        plist::Value::Boolean(b) => serde_json::Value::Bool(b),
        plist::Value::Integer(i) => serde_json::Value::from(i.as_signed()?),
        plist::Value::Array(items) => serde_json::Value::Array(items.into_iter().map(plist_value).collect::<Option<Vec<_>>>()?),
        _ => return None,
    })
}

fn short(s: &str) -> String {
    s.chars().take(40).collect()
}

/// One registry value, reduced to the kinds the ADMX template writes.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum RegData {
    Text(String),
    List(Vec<String>),
    Number(u32),
    Unsupported,
}

/// Group Policy value names (case-insensitive, as Windows treats them) to the policy JSON keys.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn registry_to_json(values: Vec<(String, RegData)>) -> Result<Option<String>, String> {
    if values.len() > MAX_VALUES {
        return Err("too_many_settings".into());
    }
    let mut out = serde_json::Map::new();
    for (name, data) in values {
        let lower = name.to_ascii_lowercase();
        let (key, value) = match (lower.as_str(), data) {
            ("", RegData::Text(t)) if t.is_empty() => continue, // a key's empty default value
            ("managedby", RegData::Text(t)) => ("managedBy", serde_json::Value::String(t)),
            ("serverurl", RegData::Text(t)) => ("serverUrl", serde_json::Value::String(t)),
            ("allowedworkspaceids", RegData::List(items)) => ("allowedWorkspaceIds", ids(items.iter().map(String::as_str))),
            ("allowedworkspaceids", RegData::Text(t)) => ("allowedWorkspaceIds", ids(t.split(|c: char| c == ',' || c == ';' || c.is_whitespace()))),
            ("updatenotices", RegData::Number(n)) if n <= 1 => ("updateNotices", serde_json::Value::Bool(n == 1)),
            ("companysignin", RegData::Number(n)) if n <= 1 => ("companySignIn", serde_json::Value::Bool(n == 1)),
            ("managedby" | "serverurl" | "allowedworkspaceids" | "updatenotices" | "companysignin", _) => return Err(format!("{}_value", short(&name))),
            _ => return Err(format!("unknown_setting:{}", short(&name))),
        };
        out.insert(key.to_string(), value);
    }
    Ok(if out.is_empty() { None } else { Some(serde_json::Value::Object(out).to_string()) })
}

fn ids<'a>(items: impl Iterator<Item = &'a str>) -> serde_json::Value {
    serde_json::Value::Array(items.map(str::trim).filter(|s| !s.is_empty()).map(|s| serde_json::Value::String(s.to_string())).collect())
}

#[cfg(target_os = "windows")]
fn read_registry_policy() -> ManagedPolicyFile {
    use windows_registry::{Type, LOCAL_MACHINE};
    let shown = format!(r"HKLM\{REGISTRY_KEY}");
    let key = match LOCAL_MACHINE.open(REGISTRY_KEY) {
        Ok(key) => key,
        // ERROR_FILE_NOT_FOUND: no policy is configured.
        Err(e) if e.code().0 as u32 == 0x8007_0002 => return ManagedPolicyFile::None,
        Err(_) => return ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() },
    };
    let Ok(iter) = key.values() else {
        return ManagedPolicyFile::Invalid { path: shown, reason: "unreadable".into() };
    };
    let mut values = Vec::new();
    for (name, value) in iter.take(MAX_VALUES + 1) {
        let data = match value.ty() {
            Type::String | Type::ExpandString => String::try_from(value).map(RegData::Text).unwrap_or(RegData::Unsupported),
            Type::MultiString => Vec::<String>::try_from(value).map(RegData::List).unwrap_or(RegData::Unsupported),
            Type::U32 => u32::try_from(value).map(RegData::Number).unwrap_or(RegData::Unsupported),
            _ => RegData::Unsupported,
        };
        values.push((name, data));
    }
    match registry_to_json(values) {
        Ok(None) => ManagedPolicyFile::None,
        Ok(Some(contents)) => ManagedPolicyFile::Found { path: shown, contents },
        Err(reason) => ManagedPolicyFile::Invalid { path: shown, reason },
    }
}

#[tauri::command]
pub fn get_managed_policy() -> ManagedPolicyFile {
    current_policy()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_is_none() {
        let dir = std::env::temp_dir().join(format!("v19-policy-test-{}", std::process::id()));
        assert_eq!(read_policy_file(&dir.join("absent.json")), ManagedPolicyFile::None);
    }

    #[test]
    fn reads_small_files_and_refuses_large_ones_and_directories() {
        let dir = std::env::temp_dir().join(format!("v19-policy-test-r-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ok = dir.join("policy.json");
        std::fs::write(&ok, "{\"updateNotices\":false}").unwrap();
        assert!(matches!(read_policy_file(&ok), ManagedPolicyFile::Found { ref contents, .. } if contents.contains("updateNotices")));
        let big = dir.join("big.json");
        std::fs::write(&big, vec![b' '; (MAX_BYTES + 1) as usize]).unwrap();
        assert!(matches!(read_policy_file(&big), ManagedPolicyFile::Invalid { ref reason, .. } if reason == "too_large"));
        assert!(matches!(read_policy_file(&dir), ManagedPolicyFile::Invalid { ref reason, .. } if reason == "not_a_regular_file"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn found(path: &str, contents: &str) -> ManagedPolicyFile {
        ManagedPolicyFile::Found { path: path.into(), contents: contents.into() }
    }

    #[test]
    fn one_source_is_used_and_two_sources_lock() {
        assert_eq!(combine(vec![ManagedPolicyFile::None, ManagedPolicyFile::None]), ManagedPolicyFile::None);
        assert_eq!(combine(vec![ManagedPolicyFile::None, found("mdm", "{}")]), found("mdm", "{}"));
        assert_eq!(
            combine(vec![found("file", "{}"), found("mdm", "{}")]),
            ManagedPolicyFile::Invalid { path: "file + mdm".into(), reason: "multiple_policy_sources".into() }
        );
        let broken = ManagedPolicyFile::Invalid { path: "mdm".into(), reason: "unreadable".into() };
        assert_eq!(combine(vec![found("file", "{}"), broken.clone()]), broken);
    }

    #[test]
    fn configuration_profile_payload_becomes_policy_json() {
        let mut dict = plist::Dictionary::new();
        dict.insert("PayloadUUID".into(), plist::Value::String("ignored".into()));
        dict.insert("managedBy".into(), plist::Value::String("Acme IT".into()));
        dict.insert("updateNotices".into(), plist::Value::Boolean(false));
        dict.insert("allowedWorkspaceIds".into(), plist::Value::Array(vec![plist::Value::String("org_a".into())]));
        let json: serde_json::Value = serde_json::from_str(&plist_to_json(plist::Value::Dictionary(dict)).unwrap().unwrap()).unwrap();
        assert_eq!(json, serde_json::json!({ "managedBy": "Acme IT", "updateNotices": false, "allowedWorkspaceIds": ["org_a"] }));
        assert_eq!(plist_to_json(plist::Value::Dictionary(plist::Dictionary::new())), Ok(None));
        let mut bad = plist::Dictionary::new();
        bad.insert("managedBy".into(), plist::Value::Data(vec![1, 2]));
        assert_eq!(plist_to_json(plist::Value::Dictionary(bad)), Err("unsupported_value:managedBy".into()));
        assert!(plist_to_json(plist::Value::String("x".into())).is_err());
    }

    #[test]
    fn xml_and_binary_property_lists_are_read_from_disk() {
        let dir = std::env::temp_dir().join(format!("v19-plist-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut dict = plist::Dictionary::new();
        dict.insert("companySignIn".into(), plist::Value::Boolean(true));
        let value = plist::Value::Dictionary(dict);
        let xml = dir.join("xml.plist");
        value.to_file_xml(&xml).unwrap();
        let bin = dir.join("bin.plist");
        value.to_file_binary(&bin).unwrap();
        for file in [&xml, &bin] {
            assert!(matches!(read_managed_preferences(file), ManagedPolicyFile::Found { ref contents, .. } if contents == "{\"companySignIn\":true}"));
        }
        let junk = dir.join("junk.plist");
        std::fs::write(&junk, b"not a plist").unwrap();
        assert!(matches!(read_managed_preferences(&junk), ManagedPolicyFile::Invalid { ref reason, .. } if reason == "not_a_property_list"));
        assert_eq!(read_managed_preferences(&dir.join("absent.plist")), ManagedPolicyFile::None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn group_policy_values_become_policy_json() {
        let json = registry_to_json(vec![
            ("".into(), RegData::Text(String::new())),
            ("ManagedBy".into(), RegData::Text("Acme IT".into())),
            ("AllowedWorkspaceIds".into(), RegData::List(vec!["org_a".into(), " org_b ".into(), "".into()])),
            ("UpdateNotices".into(), RegData::Number(0)),
            ("CompanySignIn".into(), RegData::Number(1)),
            ("ServerUrl".into(), RegData::Text("https://v19.acme.example".into())),
        ])
        .unwrap()
        .unwrap();
        let json: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(json, serde_json::json!({ "managedBy": "Acme IT", "allowedWorkspaceIds": ["org_a", "org_b"], "updateNotices": false, "companySignIn": true, "serverUrl": "https://v19.acme.example" }));
        let text: serde_json::Value = serde_json::from_str(&registry_to_json(vec![("allowedworkspaceids".into(), RegData::Text("org_a, org_b;org_c".into()))]).unwrap().unwrap()).unwrap();
        assert_eq!(text, serde_json::json!({ "allowedWorkspaceIds": ["org_a", "org_b", "org_c"] }));
        assert_eq!(registry_to_json(vec![]), Ok(None));
    }

    #[test]
    fn unexpected_group_policy_values_lock_rather_than_being_ignored() {
        assert_eq!(registry_to_json(vec![("UpdateNotices".into(), RegData::Number(2))]), Err("UpdateNotices_value".into()));
        assert_eq!(registry_to_json(vec![("ManagedBy".into(), RegData::Number(1))]), Err("ManagedBy_value".into()));
        assert_eq!(registry_to_json(vec![("ServerUrl".into(), RegData::Unsupported)]), Err("ServerUrl_value".into()));
        assert_eq!(registry_to_json(vec![("AutoUpdate".into(), RegData::Number(1))]), Err("unknown_setting:AutoUpdate".into()));
        let many = (0..=MAX_VALUES).map(|i| (format!("v{i}"), RegData::Number(0))).collect();
        assert_eq!(registry_to_json(many), Err("too_many_settings".into()));
    }
}
