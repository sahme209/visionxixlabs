//! Preview window: one extra window that shows a release running before someone approves it.
//!
//! It is not a browser. It opens only https addresses on hosts the workspace registered (the list
//! comes from the V19 server with each open), it has no address bar, a private session with no
//! saved sign-ins, no downloads and no extra windows. The window gets no Tauri commands: the
//! `preview` label is in no capability file, so a page shown here cannot call into the app.
//! Everything that happens is sent to the main window as a `v19-preview` event so the app can
//! record the visit as evidence. The host rule here repeats lib/preview/previewKernel.ts.
//! When the workspace keeps pictures, the app asks for one per page with `preview_capture`; the picture
//! is taken by the webview itself (preview_capture.rs) and only while the window is on a registered host.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use crate::preview_capture;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const WINDOW: &str = "preview";
const EVENT: &str = "v19-preview";
const MAX_HOSTS: usize = 240;
const MAX_PATH_CHARS: usize = 200;
const MAX_TITLE_CHARS: usize = 120;
const MAX_PROBE_BYTES: usize = 1024 * 1024;
const MAX_CAPTURE_BYTES: usize = 32 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

struct Session {
    id: String,
    hosts: Vec<String>,
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    NotAUrl,
    NotHttps,
    HasCredentials,
    NonStandardPort,
    HostNotRegistered,
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Refusal::NotAUrl => "not_a_url",
            Refusal::NotHttps => "not_https",
            Refusal::HasCredentials => "has_credentials",
            Refusal::NonStandardPort => "non_standard_port",
            Refusal::HostNotRegistered => "host_not_registered",
        }
    }
}

/// A plain DNS host name: lowercase, at least one dot, never an IP address, localhost or a wildcard.
pub fn clean_host(raw: &str) -> Option<String> {
    let host = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.len() < 4 || host.len() > 253 || host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return None;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return None;
    }
    let label_ok = |label: &&str| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    if !labels.iter().all(label_ok) {
        return None;
    }
    // The last label must start with a letter and be two or more characters, which rules out IPv4 addresses.
    let last = labels.last()?;
    if last.len() < 2 || !last.as_bytes()[0].is_ascii_lowercase() {
        return None;
    }
    Some(host)
}

/// Whether the window may go to `url`. Returns the registered host it is on.
pub fn decide(url: &Url, hosts: &[String]) -> Result<String, Refusal> {
    if url.scheme() != "https" {
        return Err(Refusal::NotHttps);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Refusal::HasCredentials);
    }
    // `port()` is None for the scheme's default port.
    if url.port().is_some() {
        return Err(Refusal::NonStandardPort);
    }
    let host = url.host_str().and_then(clean_host).ok_or(Refusal::HostNotRegistered)?;
    if hosts.iter().any(|allowed| allowed == &host) {
        Ok(host)
    } else {
        Err(Refusal::HostNotRegistered)
    }
}

fn decide_text(raw: &str, hosts: &[String]) -> Result<(Url, String), Refusal> {
    let url = Url::parse(raw).map_err(|_| Refusal::NotAUrl)?;
    let host = decide(&url, hosts)?;
    Ok((url, host))
}

fn bounded(value: &str, max: usize) -> String {
    value.chars().filter(|c| !c.is_control()).take(max).collect()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewEvent {
    session_id: String,
    kind: &'static str,
    host: String,
    path: String,
    reason: String,
    title: String,
}

fn emit(app: &AppHandle, session_id: &str, kind: &'static str, host: &str, path: &str, reason: &str, title: &str) {
    let _ = app.emit_to(
        "main",
        EVENT,
        PreviewEvent {
            session_id: session_id.to_string(),
            kind,
            host: bounded(host, 253),
            path: bounded(path, MAX_PATH_CHARS),
            reason: reason.to_string(),
            title: bounded(title, MAX_TITLE_CHARS),
        },
    );
}

fn refused_host(url: &Url) -> String {
    url.host_str().unwrap_or("").to_string()
}

fn current_session() -> Option<(String, Vec<String>)> {
    SESSION.lock().ok().and_then(|guard| guard.as_ref().map(|s| (s.id.clone(), s.hosts.clone())))
}

fn session_hosts(session_id: &str) -> Option<Vec<String>> {
    current_session().filter(|(id, _)| id == session_id).map(|(_, hosts)| hosts)
}

fn clear_session(session_id: &str) {
    if let Ok(mut guard) = SESSION.lock() {
        if guard.as_ref().map(|s| s.id == session_id).unwrap_or(false) {
            *guard = None;
        }
    }
}

fn valid_session_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 64 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenInput {
    session_id: String,
    url: String,
    allowed_hosts: Vec<String>,
    /// "phone" opens the window at a phone's width (390 x 844); anything else is the normal window.
    #[serde(default)]
    size: Option<String>,
}

/// The window's inner size for a look: a phone's width, or the normal window.
fn window_size(size: Option<&str>) -> (f64, f64, f64, f64) {
    match size {
        Some("phone") => (390.0, 844.0, 320.0, 480.0),
        _ => (1280.0, 820.0, 480.0, 360.0),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NavigateInput {
    session_id: String,
    url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CloseInput {
    session_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProbeInput {
    session_id: String,
    url: String,
    expect: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CaptureInput {
    session_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    status: u16,
    sha256: Option<String>,
    bytes: usize,
    ms: u64,
    text_found: Option<bool>,
}

/// Closes the preview window, if one is open. Called when the main window closes or the app exits.
pub fn close_all(app: &AppHandle) {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = None;
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.destroy();
    }
}

/// Opens the preview window on a registered address, replacing any preview already open.
#[tauri::command]
pub async fn preview_open(app: AppHandle, input: OpenInput) -> Result<(), String> {
    if !valid_session_id(&input.session_id) || input.allowed_hosts.len() > MAX_HOSTS {
        return Err("preview_invalid_request".into());
    }
    let hosts: Vec<String> = input.allowed_hosts.iter().filter_map(|h| clean_host(h)).collect();
    let (url, host) = decide_text(&input.url, &hosts).map_err(|r| format!("preview_{}", r.code()))?;

    if let Some(existing) = app.get_webview_window(WINDOW) {
        let _ = existing.destroy();
    }
    let session_id = input.session_id.clone();
    {
        let mut guard = SESSION.lock().map_err(|_| "preview_unavailable".to_string())?;
        *guard = Some(Session { id: session_id.clone(), hosts: hosts.clone() });
    }

    let nav_app = app.clone();
    let nav_session = session_id.clone();
    let nav_hosts = hosts.clone();
    let window_app = app.clone();
    let window_session = session_id.clone();
    let window_hosts = hosts.clone();
    let download_app = app.clone();
    let download_session = session_id.clone();
    let load_app = app.clone();
    let load_session = session_id.clone();
    let title_app = app.clone();
    let title_session = session_id.clone();

    let (width, height, min_width, min_height) = window_size(input.size.as_deref());
    let phone = matches!(input.size.as_deref(), Some("phone"));
    let built = WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::External(url))
        .title(format!("{host}{} · V19 preview", if phone { " (phone size)" } else { "" }))
        .inner_size(width, height)
        .min_inner_size(min_width, min_height)
        // A private session: nothing saved from an earlier visit, nothing kept after this one.
        .incognito(true)
        .on_navigation(move |target| {
            if target.as_str() == "about:blank" {
                return true;
            }
            match decide(target, &nav_hosts) {
                Ok(_) => true,
                Err(refusal) => {
                    emit(&nav_app, &nav_session, "refused", &refused_host(target), target.path(), refusal.code(), "");
                    false
                }
            }
        })
        .on_new_window(move |target, _features| {
            // Never a second window. A link that asks for one opens in this window when it stays on a registered host.
            match decide(&target, &window_hosts) {
                Ok(_) => {
                    let app = window_app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Some(window) = app.get_webview_window(WINDOW) {
                            let _ = window.navigate(target);
                        }
                    });
                }
                Err(_) => emit(&window_app, &window_session, "refused", &refused_host(&target), target.path(), "new_window", ""),
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| {
            if let DownloadEvent::Requested { url, .. } = event {
                emit(&download_app, &download_session, "refused", &refused_host(&url), url.path(), "download", "");
            }
            false
        })
        .on_page_load(move |window, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) && payload.url().scheme() == "https" {
                let host = refused_host(payload.url());
                let _ = window.set_title(&format!("{host} · V19 preview"));
                emit(&load_app, &load_session, "loaded", &host, payload.url().path(), "", "");
            }
        })
        .on_document_title_changed(move |_window, title| {
            emit(&title_app, &title_session, "title", "", "", "", &title);
        })
        .build();

    let window = match built {
        Ok(window) => window,
        Err(_) => {
            clear_session(&session_id);
            return Err("preview_unavailable".into());
        }
    };

    let closed_app = app.clone();
    let closed_session = session_id.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            clear_session(&closed_session);
            emit(&closed_app, &closed_session, "closed", "", "", "", "");
        }
    });

    // In-page navigation (single-page apps) raises no load event, so the address is read once a second
    // while the window is open. The same loop is a second guard: a window found on an unregistered
    // host is closed.
    let watch_app = app.clone();
    let watch_session = session_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut last = String::new();
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let Some(hosts) = session_hosts(&watch_session) else { break };
            let Some(window) = watch_app.get_webview_window(WINDOW) else { break };
            let Ok(current) = window.url() else { continue };
            if current.as_str() == "about:blank" {
                continue;
            }
            match decide(&current, &hosts) {
                Ok(host) => {
                    let key = format!("{host}{}", current.path());
                    if key != last {
                        last = key;
                        emit(&watch_app, &watch_session, "page", &host, current.path(), "", "");
                    }
                }
                Err(refusal) => {
                    emit(&watch_app, &watch_session, "refused", &refused_host(&current), current.path(), refusal.code(), "");
                    let _ = window.destroy();
                    break;
                }
            }
        }
    });
    Ok(())
}

/// Sends the open preview window to another registered address (used for the Agent's path checks).
#[tauri::command]
pub async fn preview_navigate(app: AppHandle, input: NavigateInput) -> Result<(), String> {
    let hosts = session_hosts(&input.session_id).ok_or_else(|| "preview_not_open".to_string())?;
    let (url, _) = decide_text(&input.url, &hosts).map_err(|r| format!("preview_{}", r.code()))?;
    let window = app.get_webview_window(WINDOW).ok_or_else(|| "preview_not_open".to_string())?;
    window.navigate(url).map_err(|_| "preview_unavailable".to_string())
}

#[tauri::command]
pub async fn preview_close(app: AppHandle, input: CloseInput) -> Result<(), String> {
    if session_hosts(&input.session_id).is_none() {
        return Ok(());
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.destroy();
    }
    clear_session(&input.session_id);
    Ok(())
}

/// A plain request to a registered address beside the window: no cookies, redirects not followed.
/// Returns the status, how long it took and a fingerprint of the page, so a visit can say what the
/// address answered. The body never leaves this function.
#[tauri::command]
pub async fn preview_probe(input: ProbeInput) -> Result<ProbeResult, String> {
    let hosts = session_hosts(&input.session_id).ok_or_else(|| "preview_not_open".to_string())?;
    let (url, _) = decide_text(&input.url, &hosts).map_err(|r| format!("preview_{}", r.code()))?;
    let expect = input.expect.as_deref().map(str::trim).filter(|text| !text.is_empty() && text.len() <= 240).map(str::to_string);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("V19-Preview/1.0 (+https://visionxixlabs.com)")
        .build()
        .map_err(|_| "preview_unavailable".to_string())?;
    let started = Instant::now();
    let mut response = client.get(url).send().await.map_err(|_| "preview_no_answer".to_string())?;
    let status = response.status().as_u16();
    let mut body: Vec<u8> = Vec::new();
    let mut complete = true;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len() + chunk.len() > MAX_PROBE_BYTES {
                    complete = false;
                    break;
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => {
                complete = false;
                break;
            }
        }
    }
    let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX).min(120_000);
    let sha256 = if complete { Some(hex(&Sha256::digest(&body))) } else { None };
    let text_found = expect.map(|text| String::from_utf8_lossy(&body).contains(&text));
    Ok(ProbeResult { status, sha256, bytes: body.len(), ms, text_found })
}

fn usable_png(bytes: &[u8]) -> bool {
    bytes.len() > PNG_MAGIC.len() && bytes.len() <= MAX_CAPTURE_BYTES && bytes.starts_with(&PNG_MAGIC)
}

/// One picture (PNG) of the page the preview window is showing right now. Refused unless the window is
/// open for this session and on a registered address. The app shrinks it and files it with the visit.
#[tauri::command]
pub async fn preview_capture(app: AppHandle, input: CaptureInput) -> Result<tauri::ipc::Response, String> {
    let hosts = session_hosts(&input.session_id).ok_or_else(|| "preview_not_open".to_string())?;
    let window = app.get_webview_window(WINDOW).ok_or_else(|| "preview_not_open".to_string())?;
    let current = window.url().map_err(|_| "preview_unavailable".to_string())?;
    decide(&current, &hosts).map_err(|r| format!("preview_{}", r.code()))?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<Vec<u8>>>();
    window
        .with_webview(move |webview| {
            let done: preview_capture::Done = Box::new(move |png| {
                let _ = tx.send(png);
            });
            #[cfg(target_os = "windows")]
            preview_capture::capture(webview.controller(), done);
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            preview_capture::capture(webview.inner(), done);
            #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
            {
                let _ = webview;
                preview_capture::capture((), done);
            }
        })
        .map_err(|_| "preview_unavailable".to_string())?;
    let png = tokio::time::timeout(Duration::from_secs(8), rx)
        .await
        .ok()
        .and_then(Result::ok)
        .flatten()
        .filter(|bytes| usable_png(bytes))
        .ok_or_else(|| "preview_capture_failed".to_string())?;
    Ok(tauri::ipc::Response::new(png))
}

fn hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(DIGITS[(byte >> 4) as usize] as char);
        out.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts() -> Vec<String> {
        vec!["staging.acme.example".to_string(), "web-pr-12.203-0-113-7.sslip.io".to_string()]
    }

    fn check(raw: &str) -> Result<String, Refusal> {
        decide_text(raw, &hosts()).map(|(_, host)| host)
    }

    #[test]
    fn phone_size_is_a_phone_width_and_anything_else_is_the_normal_window() {
        assert_eq!(window_size(Some("phone")).0, 390.0);
        assert_eq!(window_size(Some("tablet")).0, 1280.0);
        assert_eq!(window_size(None).0, 1280.0);
    }

    #[test]
    fn opens_only_registered_https_hosts() {
        assert_eq!(check("https://staging.acme.example/pricing?x=1"), Ok("staging.acme.example".to_string()));
        assert_eq!(check("https://STAGING.acme.example./"), Ok("staging.acme.example".to_string()));
        assert_eq!(check("https://staging.acme.example:443/"), Ok("staging.acme.example".to_string()));
        assert_eq!(check("https://web-pr-12.203-0-113-7.sslip.io/"), Ok("web-pr-12.203-0-113-7.sslip.io".to_string()));
        assert_eq!(check("https://acme.example/"), Err(Refusal::HostNotRegistered));
        assert_eq!(check("https://evil.staging.acme.example/"), Err(Refusal::HostNotRegistered));
        assert_eq!(check("https://staging.acme.example.evil.test/"), Err(Refusal::HostNotRegistered));
    }

    #[test]
    fn refuses_everything_that_is_not_a_plain_https_address() {
        assert_eq!(check("http://staging.acme.example/"), Err(Refusal::NotHttps));
        assert_eq!(check("file:///etc/passwd"), Err(Refusal::NotHttps));
        assert_eq!(check("javascript:alert(1)"), Err(Refusal::NotHttps));
        assert_eq!(check("data:text/html,hi"), Err(Refusal::NotHttps));
        assert_eq!(check("tauri://localhost/"), Err(Refusal::NotHttps));
        assert_eq!(check("https://user:pw@staging.acme.example/"), Err(Refusal::HasCredentials));
        assert_eq!(check("https://user@staging.acme.example/"), Err(Refusal::HasCredentials));
        assert_eq!(check("https://staging.acme.example:8443/"), Err(Refusal::NonStandardPort));
        assert_eq!(check("not a url"), Err(Refusal::NotAUrl));
    }

    #[test]
    fn never_registers_addresses_that_are_not_plain_host_names() {
        assert_eq!(clean_host("Staging.Acme.Example."), Some("staging.acme.example".to_string()));
        for bad in ["localhost", "app.localhost", "printer.local", "127.0.0.1", "10.0.0.8", "[::1]", "*.acme.example", "acme", "-a.example", "a..example", "staging.acme.example:8443", "staging.acme.example/path", ""] {
            assert_eq!(clean_host(bad), None, "{bad}");
        }
        let with_ip = vec!["127.0.0.1".to_string()];
        assert!(decide_text("https://127.0.0.1/", &with_ip).is_err());
    }

    #[test]
    fn event_text_is_bounded_and_free_of_control_characters() {
        assert_eq!(bounded("a\u{0}b\nc", 10), "abc");
        assert_eq!(bounded(&"é".repeat(300), MAX_PATH_CHARS).chars().count(), MAX_PATH_CHARS);
        assert_eq!(hex(&[0x00, 0xab, 0xff]), "00abff");
    }

    #[test]
    fn only_a_bounded_png_counts_as_a_picture() {
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(&[0, 0, 0, 13]);
        assert!(usable_png(&png));
        assert!(!usable_png(&PNG_MAGIC));
        assert!(!usable_png(b"\xff\xd8\xff\xe0 not a png"));
        assert!(!usable_png(b"<html>"));
    }

    #[test]
    fn session_ids_are_plain() {
        assert!(valid_session_id("pv_3f2a-01"));
        assert!(!valid_session_id(""));
        assert!(!valid_session_id("a b"));
        assert!(!valid_session_id(&"a".repeat(65)));
    }
}
