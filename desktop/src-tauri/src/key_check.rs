//! Key check: looks on this computer for long-lived cloud and database keys that an AI agent
//! running here could read, so the person can move them behind V19's approval and short-lived
//! credentials. It is read-only and local: it never changes or deletes a file, never sends
//! anything over the network, and never returns a key or password — only where one was found.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// Files larger than this are skipped rather than read.
const MAX_FILE_BYTES: u64 = 1024 * 1024;
const ENV_FILE_NAMES: [&str; 5] = [".env", ".env.local", ".env.production", ".env.development", ".env.staging"];

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
pub struct KeyFinding {
    /// aws | azure | gcp | database
    pub provider: &'static str,
    /// What kind of long-lived secret was found.
    pub kind: &'static str,
    /// Where it was found: a file path, or "environment variable NAME".
    pub location: String,
    /// A profile, variable or entry name. Never a secret value.
    pub label: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct KeyCheckReport {
    pub findings: Vec<KeyFinding>,
    /// Places that were looked at, so an empty result says what it covers.
    pub checked: Vec<String>,
    pub checked_at: String,
}

/// Long-lived AWS access key IDs start with AKIA. Temporary ones (ASIA) expire on their own.
fn is_long_lived_aws_key_id(value: &str) -> bool {
    value.trim().trim_matches('"').starts_with("AKIA")
}

/// Profiles in an AWS shared credentials file that hold a long-lived access key.
pub fn aws_profiles_with_static_keys(contents: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut profile: Option<String> = None;
    for raw in contents.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            profile = Some(line[1..line.len() - 1].trim().to_string());
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            if key.trim().eq_ignore_ascii_case("aws_access_key_id") && is_long_lived_aws_key_id(value) {
                let name = profile.clone().unwrap_or_else(|| "default".to_string());
                if !found.contains(&name) {
                    found.push(name);
                }
            }
        }
    }
    found
}

/// True when a connection URL carries a password (scheme://user:password@host).
pub fn url_has_password(value: &str) -> bool {
    let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
    let Some((_, rest)) = value.split_once("://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let Some((userinfo, _)) = authority.rsplit_once('@') else { return false };
    matches!(userinfo.split_once(':'), Some((_, password)) if !password.is_empty())
}

fn is_database_url_name(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    upper == "DATABASE_URL" || upper.ends_with("_DATABASE_URL") || upper == "POSTGRES_URL" || upper == "POSTGRES_PRISMA_URL"
        || upper == "MYSQL_URL" || upper == "MONGODB_URI" || upper == "MONGO_URL" || upper == "REDIS_URL"
}

/// Classify one NAME=value pair. Returns (provider, kind) when it is a long-lived secret.
pub fn classify_variable(name: &str, value: &str) -> Option<(&'static str, &'static str)> {
    let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
    if value.is_empty() {
        return None;
    }
    let upper = name.trim().to_ascii_uppercase();
    match upper.as_str() {
        "AWS_ACCESS_KEY_ID" if is_long_lived_aws_key_id(value) => Some(("aws", "aws_access_key")),
        "AZURE_CLIENT_SECRET" | "ARM_CLIENT_SECRET" => Some(("azure", "azure_client_secret")),
        "GOOGLE_CREDENTIALS" | "GCP_SERVICE_ACCOUNT_KEY" if value.contains("service_account") => Some(("gcp", "gcp_service_account_key")),
        _ if is_database_url_name(&upper) && url_has_password(value) => Some(("database", "database_password")),
        _ => None,
    }
}

/// Variable names in a dotenv file that hold long-lived secrets.
pub fn env_file_findings(contents: &str) -> Vec<(String, &'static str, &'static str)> {
    let mut found = Vec::new();
    for raw in contents.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        if let Some((name, value)) = line.split_once('=') {
            if let Some((provider, kind)) = classify_variable(name, value) {
                found.push((name.trim().to_string(), provider, kind));
            }
        }
    }
    found
}

/// A Google credentials JSON file that is a service account key.
pub fn is_gcp_service_account_key(contents: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(contents)
        .ok()
        .and_then(|v| v.get("type").and_then(|t| t.as_str()).map(|t| t == "service_account"))
        .unwrap_or(false)
}

/// Azure CLI keeps service principal secrets here after `az login --service-principal`.
pub fn azure_service_principal_count(contents: &str) -> usize {
    match serde_json::from_str::<serde_json::Value>(contents) {
        Ok(serde_json::Value::Array(entries)) => entries
            .iter()
            .filter(|e| e.get("client_secret").or_else(|| e.get("secret")).and_then(|s| s.as_str()).is_some_and(|s| !s.is_empty()))
            .count(),
        _ => 0,
    }
}

/// Non-comment entries in a PostgreSQL password file.
pub fn pgpass_entry_count(contents: &str) -> usize {
    contents.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).count()
}

fn read_small(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    fs::read_to_string(path).ok()
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

fn display(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// Everything the scan needs from the outside world, so tests can use a temporary home.
pub struct ScanInputs {
    pub home: Option<PathBuf>,
    pub app_data: Option<PathBuf>,
    pub env: Vec<(String, String)>,
    pub repositories: Vec<PathBuf>,
}

pub fn scan(inputs: &ScanInputs) -> (Vec<KeyFinding>, Vec<String>) {
    let mut findings = Vec::new();
    let mut checked = Vec::new();

    // Environment variables this app can see. An agent started from the same place sees them too.
    checked.push("environment variables".to_string());
    let has_session_token = inputs.env.iter().any(|(k, v)| k == "AWS_SESSION_TOKEN" && !v.is_empty());
    for (name, value) in &inputs.env {
        if name == "GOOGLE_APPLICATION_CREDENTIALS" {
            if read_small(Path::new(value)).is_some_and(|c| is_gcp_service_account_key(&c)) {
                findings.push(KeyFinding { provider: "gcp", kind: "gcp_service_account_key", location: value.clone(), label: Some(name.clone()) });
            }
            continue;
        }
        if let Some((provider, kind)) = classify_variable(name, value) {
            if kind == "aws_access_key" && has_session_token {
                continue;
            }
            findings.push(KeyFinding { provider, kind, location: format!("environment variable {name}"), label: Some(name.clone()) });
        }
    }

    if let Some(home) = &inputs.home {
        let aws = inputs.env.iter().find(|(k, v)| k == "AWS_SHARED_CREDENTIALS_FILE" && !v.is_empty())
            .map(|(_, v)| PathBuf::from(v))
            .unwrap_or_else(|| home.join(".aws").join("credentials"));
        checked.push(display(&aws));
        if let Some(contents) = read_small(&aws) {
            for profile in aws_profiles_with_static_keys(&contents) {
                findings.push(KeyFinding { provider: "aws", kind: "aws_access_key", location: display(&aws), label: Some(profile) });
            }
        }

        let gcloud = inputs.app_data.as_ref().map(|d| d.join("gcloud")).filter(|d| d.is_dir())
            .unwrap_or_else(|| home.join(".config").join("gcloud"));
        let adc = gcloud.join("application_default_credentials.json");
        checked.push(display(&adc));
        if read_small(&adc).is_some_and(|c| is_gcp_service_account_key(&c)) {
            findings.push(KeyFinding { provider: "gcp", kind: "gcp_service_account_key", location: display(&adc), label: None });
        }

        let azure = home.join(".azure").join("service_principal_entries.json");
        checked.push(display(&azure));
        if let Some(contents) = read_small(&azure) {
            let count = azure_service_principal_count(&contents);
            if count > 0 {
                findings.push(KeyFinding { provider: "azure", kind: "azure_client_secret", location: display(&azure), label: Some(format!("{count} saved service principal{}", if count == 1 { "" } else { "s" })) });
            }
        }
        // On Windows the Azure CLI encrypts the same entries into a .bin file, so only its presence is known.
        let azure_encrypted = home.join(".azure").join("service_principal_entries.bin");
        if fs::metadata(&azure_encrypted).is_ok_and(|m| m.is_file() && m.len() > 0) {
            checked.push(display(&azure_encrypted));
            findings.push(KeyFinding { provider: "azure", kind: "azure_client_secret", location: display(&azure_encrypted), label: Some("saved service principals".to_string()) });
        }

        let pgpass = inputs.app_data.as_ref().map(|d| d.join("postgresql").join("pgpass.conf")).filter(|p| p.is_file())
            .unwrap_or_else(|| home.join(".pgpass"));
        checked.push(display(&pgpass));
        if let Some(contents) = read_small(&pgpass) {
            let count = pgpass_entry_count(&contents);
            if count > 0 {
                findings.push(KeyFinding { provider: "database", kind: "database_password", location: display(&pgpass), label: Some(format!("{count} saved password{}", if count == 1 { "" } else { "s" })) });
            }
        }
    }

    for repo in &inputs.repositories {
        checked.push(format!("{} (.env files)", display(repo)));
        for name in ENV_FILE_NAMES {
            let path = repo.join(name);
            if let Some(contents) = read_small(&path) {
                for (variable, provider, kind) in env_file_findings(&contents) {
                    findings.push(KeyFinding { provider, kind, location: display(&path), label: Some(variable) });
                }
            }
        }
    }

    (findings, checked)
}

fn local_repositories(home: &Option<PathBuf>, extra: Vec<String>) -> Vec<PathBuf> {
    let mut repos: Vec<PathBuf> = extra.into_iter().map(PathBuf::from).filter(|p| p.join(".git").exists()).collect();
    if let Some(home) = home {
        if let Ok(entries) = fs::read_dir(home.join("AxiomAgent").join("repos")) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.join(".git").is_dir() && !repos.contains(&path) {
                    repos.push(path);
                }
            }
        }
    }
    repos.sort();
    repos
}

#[tauri::command]
pub async fn run_key_check(repository_paths: Option<Vec<String>>) -> Result<KeyCheckReport, String> {
    let home = home_dir();
    let inputs = ScanInputs {
        repositories: local_repositories(&home, repository_paths.unwrap_or_default()),
        app_data: std::env::var_os("APPDATA").map(PathBuf::from),
        env: std::env::vars().collect(),
        home,
    };
    let (findings, checked) = tokio::task::spawn_blocking(move || scan(&inputs))
        .await
        .map_err(|_| "The key check could not finish.".to_string())?;
    Ok(KeyCheckReport { findings, checked, checked_at: chrono::Utc::now().to_rfc3339() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_only_long_lived_aws_profiles() {
        let file = "[default]\naws_access_key_id = AKIAEXAMPLE\naws_secret_access_key = x\n\n[temp]\naws_access_key_id=ASIAEXAMPLE\naws_session_token=y\n# [old]\n[ci]\nAWS_ACCESS_KEY_ID=\"AKIAOTHER\"\n";
        assert_eq!(aws_profiles_with_static_keys(file), vec!["default".to_string(), "ci".to_string()]);
    }

    #[test]
    fn detects_passwords_in_connection_urls_only() {
        assert!(url_has_password("postgresql://app:s3cret@db.example.com:5432/app"));
        assert!(url_has_password("\"mysql://u:p@h/db?ssl=true\""));
        assert!(!url_has_password("postgresql://app@db.example.com/app"));
        assert!(!url_has_password("postgresql://db.example.com/app?user=x"));
        assert!(!url_has_password("postgresql://app:@db/app"));
        assert!(!url_has_password("not a url"));
    }

    #[test]
    fn classifies_dotenv_lines_without_returning_values() {
        let file = "# comment\nexport AWS_ACCESS_KEY_ID=AKIA123\nAWS_SECRET_ACCESS_KEY=abc\nAZURE_CLIENT_SECRET=\"zzz\"\nDATABASE_URL=postgres://u:p@h/db\nREADONLY_DATABASE_URL=postgres://u@h/db\nEMPTY=\nARM_CLIENT_SECRET=\n";
        let found = env_file_findings(file);
        assert_eq!(found, vec![
            ("AWS_ACCESS_KEY_ID".to_string(), "aws", "aws_access_key"),
            ("AZURE_CLIENT_SECRET".to_string(), "azure", "azure_client_secret"),
            ("DATABASE_URL".to_string(), "database", "database_password"),
        ]);
    }

    #[test]
    fn reads_google_azure_and_pgpass_shapes() {
        assert!(is_gcp_service_account_key(r#"{"type":"service_account","private_key":"k"}"#));
        assert!(!is_gcp_service_account_key(r#"{"type":"authorized_user"}"#));
        assert!(!is_gcp_service_account_key("not json"));
        assert_eq!(azure_service_principal_count(r#"[{"client_id":"a","client_secret":"s"},{"client_id":"b","certificate":"c"}]"#), 1);
        assert_eq!(azure_service_principal_count("{}"), 0);
        assert_eq!(pgpass_entry_count("# host:port:db:user:pw\nlocalhost:5432:*:app:pw\n\n"), 1);
    }

    #[test]
    fn scan_reports_locations_and_never_values() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        fs::create_dir_all(h.join(".aws")).unwrap();
        fs::write(h.join(".aws/credentials"), "[prod]\naws_access_key_id=AKIASECRETVALUE\naws_secret_access_key=VERYSECRET\n").unwrap();
        fs::write(h.join(".pgpass"), "db:5432:*:app:hunter2\n").unwrap();
        let repo = h.join("AxiomAgent/repos/shop");
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::write(repo.join(".env.local"), "DATABASE_URL=postgres://app:hunter2@db/app\n").unwrap();

        let inputs = ScanInputs {
            home: Some(h.to_path_buf()),
            app_data: None,
            env: vec![("AZURE_CLIENT_SECRET".into(), "abc".into()), ("PATH".into(), "/bin".into())],
            repositories: local_repositories(&Some(h.to_path_buf()), vec![]),
        };
        let (findings, checked) = scan(&inputs);
        let kinds: Vec<_> = findings.iter().map(|f| (f.provider, f.label.clone())).collect();
        assert_eq!(kinds, vec![
            ("azure", Some("AZURE_CLIENT_SECRET".to_string())),
            ("aws", Some("prod".to_string())),
            ("database", Some("1 saved password".to_string())),
            ("database", Some("DATABASE_URL".to_string())),
        ]);
        let serialized = serde_json::to_string(&findings).unwrap();
        for secret in ["AKIASECRETVALUE", "VERYSECRET", "hunter2", "abc\""] {
            assert!(!serialized.contains(secret), "leaked {secret}");
        }
        assert!(checked.iter().any(|c| c.ends_with("credentials")));
    }

    #[test]
    fn temporary_aws_env_keys_are_not_flagged() {
        let inputs = ScanInputs {
            home: None,
            app_data: None,
            env: vec![("AWS_ACCESS_KEY_ID".into(), "AKIAX".into()), ("AWS_SESSION_TOKEN".into(), "t".into())],
            repositories: vec![],
        };
        assert!(scan(&inputs).0.is_empty());
    }
}
