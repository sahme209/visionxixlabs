use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::ipc::Channel;
use tokio::sync::{mpsc, oneshot};
use std::time::Duration;


#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopHttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopHttpResponse {
    status: u16,
    body: String,
    headers: HashMap<String, String>,
}

fn validated_url(path: &str) -> Result<String, String> {
    if !path.starts_with("/api/") || path.contains("\\") || path.contains("\n") || path.contains("\r") {
        return Err("Only Vision XIX Labs API paths are allowed.".to_string());
    }
    Ok(format!("{}{path}", crate::server_origin::api_origin()?))
}

fn ticket_amendment_path(path: &str) -> bool {
    let Some(tail) = path.strip_prefix("/api/desktop/deployments/") else { return false; };
    let parts: Vec<_> = tail.split('/').collect();
    if parts.len() != 3 || parts[0].is_empty() || parts[0].len() > 160
        || !parts[0].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') { return false; }
    let prefix = match parts[1] { "jira-actions" => "jira_action_", "servicenow-actions" => "servicenow_action_", _ => return false };
    let Some(hash) = parts[2].strip_prefix(prefix) else { return false; };
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

fn patch_path(path: &str) -> bool {
    if path == "/api/desktop/workspace-members" || ticket_amendment_path(path) { return true; }
    let Some(id) = path.strip_prefix("/api/desktop/airflow/automations/") else { return false; };
    !id.is_empty() && id.len() <= 200 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn allowed_method(method: &reqwest::Method, path: &str) -> bool {
    method == reqwest::Method::GET
        || method == reqwest::Method::POST
        || method == reqwest::Method::PUT
        || method == reqwest::Method::DELETE
        // Existing paired-session operations only. Validate the raw path before
        // reqwest normalizes the URL; this is not server mutation authority.
        || method == reqwest::Method::PATCH && patch_path(path)
}

fn buffered_request_header(name: &str, value: &str) -> bool {
    if matches!(name, "accept" | "authorization" | "content-type" | "idempotency-key") { return true; }
    if name == "x-axiom-expected-version" {
        return !value.is_empty() && value.len() <= 10 && value.bytes().all(|b| b.is_ascii_digit())
            && (value == "0" || !value.starts_with('0'))
            && value.parse::<u32>().is_ok_and(|v| v <= 2_147_483_647);
    }
    // Preserve the reviewed action's UUID across the native bridge. This is
    // request identity, never approval or execution authority; other headers stay denied.
    // The playbook attempt id is the same kind of request identity (a v4 UUID the app generates
    // so a retried generation is recognised as the same attempt).
    let bytes = value.as_bytes();
    matches!(name, "x-correlation-id" | "x-playbook-attempt-id") && bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { *b == b'-' } else { b.is_ascii_hexdigit() })
        && matches!(bytes[14], b'1'..=b'5')
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B')
}

#[tauri::command]
pub async fn desktop_http_request(request: DesktopHttpRequest) -> Result<DesktopHttpResponse, String> {
    let url = validated_url(&request.path)?;
    let method = reqwest::Method::from_bytes(request.method.as_bytes())
        .map_err(|_| "Unsupported HTTP method.".to_string())?;
    if !allowed_method(&method, &request.path) {
        return Err("Only approved API methods and targets are allowed.".to_string());
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(35))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "The secure network client could not be initialized.".to_string())?;

    let mut builder = client.request(method, url);
    for (name, value) in request.headers {
        let normalized = name.to_ascii_lowercase();
        if buffered_request_header(normalized.as_str(), &value) {
            builder = builder.header(name, value);
        }
    }
    if let Some(body) = request.body {
        builder = builder.body(body);
    }

    let response = builder.send().await.map_err(|error| {
        if error.is_timeout() {
            "The service did not respond in time. No success was assumed; try again after checking connectivity.".to_string()
        } else if error.is_connect() {
            "The service could not be reached. Check your connection and try again.".to_string()
        } else {
            "The service request failed before a verified response was received.".to_string()
        }
    })?;

    let status = response.status().as_u16();
    let mut headers = HashMap::new();
    for name in ["content-type", "retry-after", "x-correlation-id"] {
        if let Some(value) = response.headers().get(name).and_then(|value| value.to_str().ok()) {
            headers.insert(name.to_string(), value.to_string());
        }
    }
    let body = response.text().await.map_err(|_| "The service returned an unreadable response.".to_string())?;
    Ok(DesktopHttpResponse { status, body, headers })
}

// One bounded IPC chunk may be outstanding until the webview consumes it.
const STREAM_CHUNK_BYTES: usize = 16 * 1024;
const STREAM_TOTAL_BYTES: usize = 8 * 1024 * 1024;
const STREAM_MAX_GLOBAL: usize = 4;
const STREAM_MAX_WINDOW: usize = 2;

struct StreamControl {
    cancel: Option<oneshot::Sender<()>>,
    acknowledge: mpsc::Sender<u64>,
}
type StreamKey = (String, String);
static STREAMS: OnceLock<Mutex<HashMap<StreamKey, StreamControl>>> = OnceLock::new();
fn streams() -> &'static Mutex<HashMap<StreamKey, StreamControl>> {
    STREAMS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DesktopStreamEvent {
    Headers { status: u16, headers: HashMap<String, String> },
    Chunk { sequence: u64, bytes: Vec<u8> },
    End,
    Error,
}

fn valid_stream_id(value: &str) -> bool {
    (16..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn stream_path(path: &str) -> bool {
    let Some(id) = path.strip_prefix("/api/desktop/agent/conversations/").and_then(|p| p.strip_suffix("/messages")) else { return false; };
    !id.is_empty() && id.len() <= 200 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}
fn validate_stream_request(request: &DesktopHttpRequest) -> Result<(), String> {
    let bearer = request.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("authorization")).map(|(_, v)| v.as_str());
    let accept = request.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("accept")).map(|(_, v)| v.as_str());
    if request.method != "POST" || !stream_path(&request.path)
        || accept != Some("application/x-ndjson")
        || !bearer.is_some_and(|v| v.starts_with("Bearer ") && v.len() > 7 && v.len() <= 4096)
        || request.body.as_ref().is_none_or(|v| v.len() > 512 * 1024)
    {
        return Err("The authenticated Agent streaming request is invalid.".to_string());
    }
    Ok(())
}

/// A synchronous registration acknowledgement closes the cancel-before-start
/// race. All controls are keyed by the invoking webview, never a caller label.
#[tauri::command]
pub fn desktop_http_stream(
    window: tauri::WebviewWindow,
    request: DesktopHttpRequest,
    request_id: String,
    on_event: Channel<DesktopStreamEvent>,
) -> Result<(), String> {
    validate_stream_request(&request)?;
    if !valid_stream_id(&request_id) { return Err("Invalid stream identity.".to_string()); }
    let key = (window.label().to_string(), request_id);
    let (cancel, cancel_rx) = oneshot::channel();
    let (acknowledge, ack_rx) = mpsc::channel(1);
    {
        let mut active = streams().lock().map_err(|_| "Streaming is unavailable.".to_string())?;
        if active.contains_key(&key) || active.len() >= STREAM_MAX_GLOBAL
            || active.keys().filter(|k| k.0 == key.0).count() >= STREAM_MAX_WINDOW
        { return Err("Too many active Agent streams.".to_string()); }
        active.insert(key.clone(), StreamControl { cancel: Some(cancel), acknowledge });
    }
    // Explicitly detach; cancellation is owned by the bounded registry above.
    std::mem::drop(tauri::async_runtime::spawn(async move {
        let result = until_cancelled(pump_stream(request, &on_event, ack_rx), cancel_rx).await;
        // Drop of the losing HTTP future closes the body and socket. Channel
        // errors are fixed labels: never expose reqwest errors or credentials.
        let _ = on_event.send(if result.is_ok() { DesktopStreamEvent::End } else { DesktopStreamEvent::Error });
        if let Ok(mut active) = streams().lock() { active.remove(&key); }
    }));
    Ok(())
}

#[tauri::command]
pub fn desktop_http_stream_cancel(window: tauri::WebviewWindow, request_id: String) -> Result<(), String> {
    let mut active = streams().lock().map_err(|_| "Streaming is unavailable.".to_string())?;
    if let Some(control) = active.get_mut(&(window.label().to_string(), request_id)) {
        if let Some(cancel) = control.cancel.take() { let _ = cancel.send(()); }
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_http_stream_ack(window: tauri::WebviewWindow, request_id: String, sequence: u64) -> Result<(), String> {
    let active = streams().lock().map_err(|_| "Streaming is unavailable.".to_string())?;
    let control = active.get(&(window.label().to_string(), request_id)).ok_or_else(|| "Stream is closed.".to_string())?;
    control.acknowledge.try_send(sequence).map_err(|_| "Stream acknowledgement refused.".to_string())
}

/// No caller can configure an origin in a production build. The only alternate
/// endpoint is compiled into unit tests and accepts a loopback SocketAddr.
#[derive(Clone, Copy)]
enum StreamEndpoint {
    Product,
    #[cfg(test)]
    Loopback(std::net::SocketAddr),
}
impl StreamEndpoint {
    fn url(self, path: &str) -> Result<String, ()> {
        match self {
            Self::Product => validated_url(path).map_err(|_| ()),
            #[cfg(test)]
            Self::Loopback(address) if address.ip().is_loopback() && stream_path(path) => Ok(format!("http://{address}{path}")),
            #[cfg(test)]
            Self::Loopback(_) => Err(()),
        }
    }
}

async fn until_cancelled(work: impl std::future::Future<Output = Result<(), ()>>, cancel: oneshot::Receiver<()>) -> Result<(), ()> {
    tokio::pin!(work);
    tokio::select! {
        result = &mut work => result,
        _ = cancel => Err(()),
        _ = tokio::time::sleep(Duration::from_secs(120)) => Err(()),
    }
}

async fn pump_stream(request: DesktopHttpRequest, channel: &Channel<DesktopStreamEvent>, acknowledge: mpsc::Receiver<u64>) -> Result<(), ()> {
    pump_stream_at(request, channel, acknowledge, StreamEndpoint::Product).await
}

async fn pump_stream_at(request: DesktopHttpRequest, channel: &Channel<DesktopStreamEvent>, mut acknowledge: mpsc::Receiver<u64>, endpoint: StreamEndpoint) -> Result<(), ()> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| ())?;
    let mut builder = client.post(endpoint.url(&request.path)?);
    for (name, value) in request.headers {
        if matches!(name.to_ascii_lowercase().as_str(), "accept" | "authorization" | "content-type" | "idempotency-key") {
            builder = builder.header(name, value);
        }
    }
    let mut response = builder.body(request.body.unwrap_or_default()).send().await.map_err(|_| ())?;
    if response.status().is_redirection() { return Err(()); }
    let mut headers = HashMap::new();
    for name in ["content-type", "retry-after", "x-correlation-id"] {
        if let Some(value) = response.headers().get(name).and_then(|v| v.to_str().ok()) { headers.insert(name.to_string(), value.to_string()); }
    }
    channel.send(DesktopStreamEvent::Headers { status: response.status().as_u16(), headers }).map_err(|_| ())?;
    let mut total = 0usize;
    let mut sequence = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        total = total.checked_add(chunk.len()).ok_or(())?;
        if total > STREAM_TOTAL_BYTES { return Err(()); }
        for bytes in chunk.chunks(STREAM_CHUNK_BYTES) {
            channel.send(DesktopStreamEvent::Chunk { sequence, bytes: bytes.to_vec() }).map_err(|_| ())?;
            if acknowledge.recv().await != Some(sequence) { return Err(()); }
            sequence += 1;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{buffered_request_header, allowed_method, validated_url, valid_stream_id, stream_path, validate_stream_request, DesktopHttpRequest};
    use std::collections::HashMap;

    #[test]
    fn forwards_bounded_correlation_without_expanding_sensitive_headers() {
        assert!(buffered_request_header("x-correlation-id", "18841974-e2ab-4fed-9327-0a6a4fd089fa"));
        for value in ["", "not-a-uuid", "18841974-e2ab-4fed-9327-0a6a4fd089fa\r\nx: y"] {
            assert!(!buffered_request_header("x-correlation-id", value));
        }
        for name in ["cookie", "host", "origin", "x-forwarded-for", "x-axiom-approval"] {
            assert!(!buffered_request_header(name, "18841974-e2ab-4fed-9327-0a6a4fd089fa"));
        }
    }

    #[test]
    fn forwards_a_uuid_playbook_attempt_id_only() {
        assert!(buffered_request_header("x-playbook-attempt-id", "18841974-e2ab-4fed-9327-0a6a4fd089fa"));
        for value in ["", "attempt-1", "18841974-e2ab-4fed-9327-0a6a4fd089fa\r\nx: y"] {
            assert!(!buffered_request_header("x-playbook-attempt-id", value));
        }
    }

    #[test]
    fn restricts_requests_to_api_paths() {
        assert_eq!(validated_url("/api/v1/whoami").unwrap(), "https://visionxixlabs.com/api/v1/whoami");
        assert!(validated_url("https://attacker.example/api/v1/whoami").is_err());
        assert!(validated_url("/marketing").is_err());
        assert!(validated_url("/api/test\nInjected: true").is_err());
    }

    #[test]
    fn existing_ticket_amendments_keep_exact_path_and_version_boundaries() {
        let jira = format!("/api/desktop/deployments/release_1/jira-actions/jira_action_{}", "a".repeat(64));
        let sn = format!("/api/desktop/deployments/release_1/servicenow-actions/servicenow_action_{}", "b".repeat(64));
        for path in [&jira, &sn] { assert!(allowed_method(&reqwest::Method::PATCH, path)); }
        for path in [format!("{jira}/approval"), format!("{jira}?x=1"), jira.replace("release_1", ".."), jira.replace("jira_action_", "other_"), format!("{sn}/dispatch")] {
            assert!(!allowed_method(&reqwest::Method::PATCH, &path));
        }
        assert!(buffered_request_header("x-axiom-expected-version", "0"));
        assert!(buffered_request_header("x-axiom-expected-version", "2147483647"));
        for value in ["-1", "01", "2147483648", "1\r\nx: y", "", " 1"] {
            assert!(!buffered_request_header("x-axiom-expected-version", value));
        }
    }

    #[test]
    fn retains_existing_buffered_method_policy() {
        for method in [reqwest::Method::GET, reqwest::Method::POST, reqwest::Method::PUT, reqwest::Method::DELETE] {
            assert!(allowed_method(&method, "/api/v1/whoami"));
        }
        for method in [reqwest::Method::HEAD, reqwest::Method::OPTIONS, reqwest::Method::CONNECT, reqwest::Method::TRACE] {
            assert!(!allowed_method(&method, "/api/desktop/workspace-members"));
        }
    }
    #[test]
    fn permits_patch_only_for_existing_canonical_member_and_automation_operations() {
        for path in ["/api/desktop/workspace-members".to_string(), "/api/desktop/airflow/automations/a".to_string(), format!("/api/desktop/airflow/automations/{}", "a".repeat(200)), "/api/desktop/airflow/automations/Az_09-z".to_string()] {
            assert!(allowed_method(&reqwest::Method::PATCH, &path));
        }
    }
    #[test]
    fn refuses_patch_aliases_before_url_normalization() {
        for path in ["/api/desktop/workspace-members/", "/api/desktop/workspace-members?x=1", "/api/desktop/workspace-members#fragment", "/api/desktop/airflow/automations/", "/api/desktop/airflow/automations/a/b", "/api/desktop/airflow/automations/a%2fb", "/api/desktop/airflow/automations/..", "/api/desktop/airflow/automations/é", "/api/desktop/airflow/automations/a b", "/api/desktop/airflow/automations/a\\b", "/api/desktop/airflow/automations/a\nb", "/api/desktop/other/../workspace-members", "/api/desktop/agent/conversations/a/messages", "https://visionxixlabs.com/api/desktop/workspace-members"] {
            assert!(!allowed_method(&reqwest::Method::PATCH, path));
        }
        assert!(!allowed_method(&reqwest::Method::PATCH, &format!("/api/desktop/airflow/automations/{}", "a".repeat(201))));
    }
    #[test]
    fn stream_scope_is_narrow_and_canonical() {
        assert!(stream_path("/api/desktop/agent/conversations/conv_123/messages"));
        for path in ["/api/desktop/agent/conversations/../messages", "/api/desktop/agent/conversations/a/messages?x=1", "/api/v1/events/stream", "/api/desktop/agent/conversations/a/b/messages"] { assert!(!stream_path(path)); }
        assert!(valid_stream_id("12345678-1234-1234-1234-123456789012"));
        assert!(!valid_stream_id("../not-a-stream"));
    }
    #[test]
    fn stream_requires_explicit_bearer_post_and_accept() {
        let mut request = DesktopHttpRequest { method: "POST".to_string(), path: "/api/desktop/agent/conversations/a/messages".to_string(), headers: HashMap::from([("authorization".to_string(), "Bearer synthetic".to_string()), ("accept".to_string(), "application/x-ndjson".to_string())]), body: Some("{}".to_string()) };
        assert!(validate_stream_request(&request).is_ok());
        request.headers.remove("authorization");
        assert!(validate_stream_request(&request).is_err());
    }

}

#[cfg(test)]
#[path = "http_stream_wire_tests.rs"]
mod stream_wire_tests;
