//! "Open in the desktop Agent" links from the cockpit V19 AI helper.
//!
//! The cockpit helper builds `axiom-agent://agent/draft?text=...`. This module
//! accepts only that exact shape, keeps the text as a pending draft and tells
//! the window. The app then puts the text in the Agent composer and NEVER
//! sends it: the person reads it and presses Send, and every approval rule
//! still applies. Any other `axiom-agent://` link is ignored here.

use percent_encoding::percent_decode_str;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Url};

/// Longest draft a link may carry (characters, after decoding).
pub const MAX_DRAFT_CHARS: usize = 600;
/// Event the window listens for; the payload is empty on purpose.
pub const DRAFT_EVENT: &str = "v19-agent-draft-link";

#[derive(Default)]
pub struct PendingAgentDraft(pub Mutex<Option<String>>);

/// The draft text carried by a link, or None when the link is not an
/// Agent draft link or its text is empty or too long.
pub fn draft_from_url(url: &str) -> Option<String> {
    let parsed = Url::parse(url).ok()?;
    if parsed.scheme() != "axiom-agent" || parsed.host_str() != Some("agent") || parsed.path() != "/draft" {
        return None;
    }
    if parsed.username() != "" || parsed.password().is_some() || parsed.port().is_some() || parsed.fragment().is_some() {
        return None;
    }
    let query = parsed.query()?;
    let mut text: Option<String> = None;
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if key != "text" {
            return None;
        }
        if text.is_some() {
            return None;
        }
        let spaced = value.replace('+', " ");
        let decoded = percent_decode_str(&spaced).decode_utf8().ok()?;
        text = Some(decoded.into_owned());
    }
    let cleaned: String = text?
        .chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_DRAFT_CHARS {
        return None;
    }
    Some(trimmed.to_string())
}

/// Keep the newest valid draft from a batch of opened links and tell the window.
pub fn accept_urls(app: &AppHandle, urls: &[Url]) {
    let Some(draft) = urls.iter().rev().find_map(|url| draft_from_url(url.as_str())) else {
        return;
    };
    if let Some(state) = app.try_state::<PendingAgentDraft>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(draft);
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    let _ = app.emit(DRAFT_EVENT, ());
}

/// The pending draft, once. Later calls return None until a new link arrives.
#[tauri::command]
pub fn take_agent_draft_link(state: tauri::State<'_, PendingAgentDraft>) -> Option<String> {
    state.0.lock().ok().and_then(|mut slot| slot.take())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_text_of_a_draft_link() {
        assert_eq!(
            draft_from_url("axiom-agent://agent/draft?text=Deploy%20the%20web%20app+to%20staging"),
            Some("Deploy the web app to staging".to_string()),
        );
    }

    #[test]
    fn keeps_new_lines_and_drops_other_control_characters() {
        assert_eq!(
            draft_from_url("axiom-agent://agent/draft?text=one%0Atwo%07%1B"),
            Some("one\ntwo".to_string()),
        );
    }

    #[test]
    fn refuses_other_links() {
        for url in [
            "https://agent/draft?text=hi",
            "axiom-agent://pair?text=hi",
            "axiom-agent://agent/send?text=hi",
            "axiom-agent://agent/draft",
            "axiom-agent://agent/draft?text=",
            "axiom-agent://agent/draft?text=%20%20",
            "axiom-agent://agent/draft?text=hi&send=1",
            "axiom-agent://agent/draft?text=a&text=b",
            "axiom-agent://agent/draft?text=hi#x",
            "axiom-agent://user@agent/draft?text=hi",
            "axiom-agent://agent/draft?text=%FF",
            "not a url",
        ] {
            assert_eq!(draft_from_url(url), None, "{url}");
        }
    }

    #[test]
    fn refuses_text_longer_than_the_cap() {
        let ok = "a".repeat(MAX_DRAFT_CHARS);
        let long = "a".repeat(MAX_DRAFT_CHARS + 1);
        assert_eq!(draft_from_url(&format!("axiom-agent://agent/draft?text={ok}")), Some(ok));
        assert_eq!(draft_from_url(&format!("axiom-agent://agent/draft?text={long}")), None);
    }
}
