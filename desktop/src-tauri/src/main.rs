#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_draft_link;
mod managed_policy;
mod server_origin;
mod cloud;
mod key_check;
mod computer_observation;
mod application_focus;
mod computer_input;
mod config;
mod crash_report;
mod git;
mod worktrees;
mod repository_create;
mod http;
mod local_model;
mod menu;
mod preview;
mod preview_capture;
mod secure;
mod credential_backend;
mod tray;
mod ticket_export;
mod verification;
mod window_state;
mod updates;

use tauri::{Manager, WindowEvent};

#[tauri::command]
async fn get_system_info() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

#[tauri::command]
async fn get_health() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "status": "operational",
        "version": env!("CARGO_PKG_VERSION"),
        "uptime_ms": 0,
    }))
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(agent_draft_link::PendingAgentDraft::default())
        .invoke_handler(tauri::generate_handler![
            get_system_info,
            agent_draft_link::take_agent_draft_link,
            managed_policy::get_managed_policy,
            ticket_export::export_ticket_csv,
            application_focus::computer_observation_focus_subscribe,
            computer_input::computer_input_status,
            computer_input::computer_input_prepare,
            computer_input::computer_input_confirm,
            computer_input::computer_input_stop,
            computer_input::computer_input_recover,
            computer_observation::computer_observation_status,
            computer_observation::computer_observation_current,
            computer_observation::computer_observation_select,
            computer_observation::computer_observation_capture,
            computer_observation::computer_observation_stop,
            get_health,
            http::desktop_http_request,
            http::desktop_http_stream,
            http::desktop_http_stream_cancel,
            http::desktop_http_stream_ack,
            local_model::local_model_status,
            local_model::local_model_chat,
            local_model::local_model_install,
            secure::read_secure_value,
            secure::write_secure_value,
            secure::delete_secure_value,
            cloud::validate_aws_credentials,
            cloud::validate_azure_credentials,
            cloud::validate_gcp_credentials,
            cloud::get_connector_status,
            cloud::run_cloud_scan,
            key_check::run_key_check,
            worktrees::list_repository_worktrees,
            worktrees::create_repository_worktree,
            worktrees::remove_repository_worktree,
            git::clone_repository,
            git::default_repos_directory,
            git::list_local_repositories,
            git::repository_status,
            git::list_repository_files,
            git::read_repository_file,
            git::write_repository_file,
            git::create_repository_file,
            git::commit_repository_file,
            git::create_repository_branch,
            git::pull_repository,
            git::push_repository,
            verification::detect_repository_checks,
            verification::run_repository_check,
            verification::prepare_repository_check,
            verification::cancel_repository_check,
            crash_report::take_pending_crash_report,
            config::get_preferences,
            config::set_preferences,
            config::get_api_endpoint,
            server_origin::get_server_origin,
            config::set_api_endpoint,
            tray::set_tray_badge,
            tray::set_tray_pending_list,
            updates::update_support,
            updates::update_check,
            updates::update_install,
            preview::preview_open,
            preview::preview_navigate,
            preview::preview_close,
            preview::preview_probe,
            preview::preview_capture,
        ])
        .setup(|app| {
            // Opt-in crash reporter: a local note only; the web side decides whether it is sent.
            crash_report::install(app.handle());

            // "Open in the desktop Agent" links from the cockpit helper. The
            // text only lands in the Agent composer; it is never sent here.
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    agent_draft_link::accept_urls(&handle, &event.urls());
                });
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    agent_draft_link::accept_urls(app.handle(), &urls);
                }
            }

            // Keep the normal app viewport intact in local test builds too.
            // Developers can open the inspector explicitly when needed.

            // Tray icon — best-effort. A failed tray build (e.g. on a
            // headless CI machine) should not block the app from starting.
            if let Err(err) = tray::build(app.handle()) {
                eprintln!("axiom: tray init failed: {err}");
            }

            // Native app menu (macOS menubar + cross-platform shortcuts).
            // Failures here are also best-effort — without a menu the app
            // still works, you just lose Cmd+1/2/3 quick-jumps.
            match menu::build(app.handle()) {
                Ok(menu_handle) => {
                    if let Err(err) = app.set_menu(menu_handle) {
                        eprintln!("axiom: set_menu failed: {err}");
                    }
                }
                Err(err) => eprintln!("axiom: menu build failed: {err}"),
            }
            app.on_menu_event(|app_handle, event| {
                menu::handle_menu_event(app_handle, event.id.as_ref());
            });

            // Window state — restore size/position before any window paint,
            // then attach listeners so future resize/move/close calls
            // persist the new geometry.
            window_state::restore(app.handle());
            window_state::attach_listeners(app.handle());

            // Hide-to-tray on close: intercept the main window's red-X /
            // Cmd+W. The app stays alive in the menubar so the ambient
            // poller can keep firing approval notifications without the
            // window visible. Quit is still reachable from the tray menu
            // ("Quit"), the App menu ("Quit V19" — Cmd+Q), or
            // the OS Force Quit panel.
            if let Some(main_window) = app.get_webview_window("main") {
                let handle_for_close = main_window.clone();
                let app_for_close = app.handle().clone();
                main_window.on_window_event(move |event| {
                    if matches!(event,WindowEvent::CloseRequested { .. }|WindowEvent::Destroyed) {computer_observation::revoke_all();computer_input::revoke_all();preview::close_all(&app_for_close);}
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = handle_for_close.hide();
                    }
                });
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building V19");

    // Closing the main window intentionally keeps the Agent alive in the
    // menubar. On macOS, clicking the Dock icon must make that hidden window
    // visible again; otherwise the application can look as though it did not
    // launch even though its background process is still running.
    app.run(|_app_handle, _event| {
        if matches!(_event,tauri::RunEvent::Exit|tauri::RunEvent::ExitRequested{..}){computer_observation::revoke_all();computer_input::revoke_all();}
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } = _event
        {
            if let Some(window) = _app_handle.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
    });
}
