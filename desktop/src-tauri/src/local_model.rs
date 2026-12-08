//! Free starter AI on this device: the desktop app talks to a local Ollama
//! server at a fixed loopback address and only asks for the V19 AI slot
//! (`v19-ai` or `v19-ai:<tag>`). No cloud fallback, no other host, no
//! redirects, bounded request/response sizes. Answers are advisory; nothing
//! here approves or executes a change.
use serde::{Deserialize, Serialize};
use std::time::Duration;

const OLLAMA_ORIGIN: &str = "http://127.0.0.1:11434";
const MAX_SYSTEM_BYTES: usize = 16 * 1024;
const MAX_USER_BYTES: usize = 64 * 1024;
const MAX_SCHEMA_BYTES: usize = 16 * 1024;
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const MAX_OUTPUT_TOKENS: u32 = 1024;
/// V19's own fine-tuned model, published by Vision XIX Labs (Apache-2.0). Must match
/// `V19_AI_SLOT_DEFAULT.baseModel` in lib/ai/v19ai/v19AiModelSlot.ts (a test checks it).
const V19_AI_BASE_MODEL: &str = "hf.co/visionxixlabs19/v19-ai-4b-gguf:Q4_K_M";
const V19_AI_SLOT: &str = "v19-ai";

/// Only the V19 AI slot may be requested: `v19-ai` or `v19-ai:<tag>`.
pub fn is_slot_model(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("v19-ai") else { return false; };
    if rest.is_empty() { return true; }
    let Some(tag) = rest.strip_prefix(':') else { return false; };
    !tag.is_empty() && tag.len() <= 64
        && tag.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelStatus {
    /// A local Ollama server answered on 127.0.0.1:11434.
    running: bool,
    /// The installed model that fills the V19 AI slot, if any.
    slot_model: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelChat {
    model: String,
    system: String,
    user: String,
    schema: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelReply {
    content: String,
    prompt_tokens: u64,
    output_tokens: u64,
}

fn client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(2))
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()
        .map_err(|_| "The local model client could not be initialized.".to_string())
}

async fn bounded_json(response: reqwest::Response) -> Result<serde_json::Value, String> {
    if !response.status().is_success() {
        return Err(format!("The local model server answered {}.", response.status().as_u16()));
    }
    if response.content_length().is_some_and(|n| n as usize > MAX_RESPONSE_BYTES) {
        return Err("The local model reply was too large.".to_string());
    }
    let bytes = response.bytes().await.map_err(|_| "The local model reply could not be read.".to_string())?;
    if bytes.len() > MAX_RESPONSE_BYTES { return Err("The local model reply was too large.".to_string()); }
    serde_json::from_slice(&bytes).map_err(|_| "The local model reply was not valid JSON.".to_string())
}

/// Pick the installed slot model: prefer plain `v19-ai[:latest]`, else the first tagged one.
pub fn pick_slot_model(names: &[String]) -> Option<String> {
    let slot: Vec<&String> = names.iter().filter(|n| is_slot_model(n)).collect();
    slot.iter().find(|n| n.as_str() == "v19-ai" || n.as_str() == "v19-ai:latest").or(slot.first()).map(|n| n.to_string())
}

#[tauri::command]
pub async fn local_model_status() -> Result<LocalModelStatus, String> {
    let Ok(response) = client(Duration::from_secs(3))?.get(format!("{OLLAMA_ORIGIN}/api/tags")).send().await else {
        return Ok(LocalModelStatus { running: false, slot_model: None });
    };
    let body = bounded_json(response).await?;
    let names: Vec<String> = body.get("models").and_then(|m| m.as_array()).map(|models| {
        models.iter().take(500).filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(str::to_string)).collect()
    }).unwrap_or_default();
    Ok(LocalModelStatus { running: true, slot_model: pick_slot_model(&names) })
}

#[tauri::command]
pub async fn local_model_chat(request: LocalModelChat) -> Result<LocalModelReply, String> {
    if !is_slot_model(&request.model) { return Err("Only the V19 AI model can run here.".to_string()); }
    let schema = serde_json::to_string(&request.schema).map_err(|_| "Invalid answer schema.".to_string())?;
    if request.system.len() > MAX_SYSTEM_BYTES || request.user.len() > MAX_USER_BYTES || schema.len() > MAX_SCHEMA_BYTES {
        return Err("The request is too large for the local model.".to_string());
    }
    let body = serde_json::json!({
        "model": request.model,
        "messages": [{ "role": "system", "content": request.system }, { "role": "user", "content": request.user }],
        "stream": false,
        "think": false,
        "format": request.schema,
        "options": { "temperature": 0, "num_predict": MAX_OUTPUT_TOKENS, "num_ctx": 4096 }
    });
    let response = client(Duration::from_secs(180))?.post(format!("{OLLAMA_ORIGIN}/api/chat")).json(&body).send().await.map_err(|error| {
        if error.is_timeout() { "The local model did not answer in time.".to_string() }
        else { "The local model server could not be reached. Start Ollama and try again.".to_string() }
    })?;
    let reply = bounded_json(response).await?;
    let content = reply.pointer("/message/content").and_then(|c| c.as_str()).unwrap_or_default().to_string();
    Ok(LocalModelReply {
        content,
        prompt_tokens: reply.get("prompt_eval_count").and_then(|n| n.as_u64()).unwrap_or(0),
        output_tokens: reply.get("eval_count").and_then(|n| n.as_u64()).unwrap_or(0),
    })
}

/// One-click setup of V19's own model on this device: asks the local Ollama server to
/// download the fixed V19 AI model (about 2.7 GB, once) and name it `v19-ai`. Only that
/// model, only the loopback server; nothing else is downloaded or run.
#[tauri::command]
pub async fn local_model_install() -> Result<LocalModelStatus, String> {
    let unreachable = |_| "Ollama isn't running on this device. Open Ollama and try again.".to_string();
    let pull = client(Duration::from_secs(60 * 60))?
        .post(format!("{OLLAMA_ORIGIN}/api/pull"))
        .json(&serde_json::json!({ "model": V19_AI_BASE_MODEL, "stream": false }))
        .send().await.map_err(unreachable)?;
    let pulled = bounded_json(pull).await?;
    if pulled.get("status").and_then(|s| s.as_str()) != Some("success") {
        return Err("The V19 AI download did not finish. Try again.".to_string());
    }
    let copy = client(Duration::from_secs(60))?
        .post(format!("{OLLAMA_ORIGIN}/api/copy"))
        .json(&serde_json::json!({ "source": V19_AI_BASE_MODEL, "destination": V19_AI_SLOT }))
        .send().await.map_err(unreachable)?;
    if !copy.status().is_success() {
        return Err(format!("Ollama could not name the model {V19_AI_SLOT} (answered {}).", copy.status().as_u16()));
    }
    local_model_status().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_v19_ai_slot_is_allowed() {
        assert!(is_slot_model("v19-ai"));
        assert!(is_slot_model("v19-ai:latest"));
        assert!(is_slot_model("v19-ai:4b-q4_k_m"));
        assert!(!is_slot_model("qwen3.5:4b"));
        assert!(!is_slot_model("v19-ai-evil"));
        assert!(!is_slot_model("v19-ai:"));
        assert!(!is_slot_model("v19-ai:../x"));
        assert!(!is_slot_model("v19-ai:UPPER"));
    }

    #[test]
    fn installs_only_into_the_v19_ai_slot() {
        assert!(is_slot_model(V19_AI_SLOT));
        assert!(V19_AI_BASE_MODEL.starts_with("hf.co/visionxixlabs19/"));
    }

    #[test]
    fn prefers_the_plain_slot_name() {
        let names = vec!["qwen3.5:4b".to_string(), "v19-ai:preview".to_string(), "v19-ai:latest".to_string()];
        assert_eq!(pick_slot_model(&names).as_deref(), Some("v19-ai:latest"));
        assert_eq!(pick_slot_model(&["v19-ai:preview".to_string()]).as_deref(), Some("v19-ai:preview"));
        assert_eq!(pick_slot_model(&["llama3".to_string()]), None);
    }
}
