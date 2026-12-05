/*!
 * Native application menu — primarily for macOS where a missing menubar
 * is jarring (no Cmd+Q, no Cmd+W, no app-name header). Windows + Linux
 * render the same menu inside the window when applicable, which adds
 * useful keyboard shortcuts without taking visual space on macOS.
 *
 * Approach: build standard predefined submenus (the OS knows what Edit
 * should contain — copy/paste/etc — and how to localize them) plus a
 * custom "Settings" item that focuses the main window and dispatches a
 * frontend event the SettingsView can subscribe to.
 *
 * The menu is intentionally minimal: every item maps to behavior already
 * reachable from the sidebar, so this only adds keyboard ergonomics, not
 * new surface area.
 */

use tauri::{
    menu::{AboutMetadata, Menu, MenuBuilder, MenuItem, PredefinedMenuItem, SubmenuBuilder},
    AppHandle, Emitter, Manager, Runtime,
};

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about_meta = AboutMetadata {
        name: Some("V19".into()),
        version: Some(env!("CARGO_PKG_VERSION").into()),
        copyright: Some("© 2026 Vision XIX Labs".into()),
        website: Some("https://visionxixlabs.com".into()),
        website_label: Some("visionxixlabs.com".into()),
        ..Default::default()
    };

    // App menu (macOS only) — name comes from CFBundleName but the items
    // need to be defined here.
    let app_submenu = SubmenuBuilder::new(app, "V19")
        .item(&PredefinedMenuItem::about(
            app,
            Some("About V19"),
            Some(about_meta.clone()),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_check_updates",
            "Check for Updates…",
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            "menu_open_settings",
            "Settings…",
            true,
            Some("CmdOrCtrl+,"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::services(app, Some("Services"))?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("Quit V19"))?)
        .build()?;

    // File menu — "Close window" wraps Cmd+W; on macOS the OS standard.
    let file_submenu = SubmenuBuilder::new(app, "File")
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    // Edit — standard OS clipboard items so text inputs in the webview
    // get Cmd+X/C/V/Z without us re-implementing anything.
    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    // View — quick jump shortcuts in the same order as the tab row (⌘1 is the first tab).
    // These dispatch a frontend event the App component listens for.
    let view_submenu = SubmenuBuilder::new(app, "View")
        // Order and shortcuts mirror DESKTOP_VIEW_SHORTCUTS in
        // desktop/src/lib/customerNavigation.ts (checked by tests).
        .item(&MenuItem::with_id(
            app,
            "menu_view_deployment_requests",
            "Deployments",
            true,
            Some("CmdOrCtrl+1"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_tickets",
            "Tickets",
            true,
            Some("CmdOrCtrl+2"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_changes",
            "Changes",
            true,
            Some("CmdOrCtrl+3"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_agent",
            "Agent",
            true,
            Some("CmdOrCtrl+4"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_bot",
            "Runbooks",
            true,
            Some("CmdOrCtrl+5"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_repositories",
            "Repositories",
            true,
            Some("CmdOrCtrl+6"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_batches",
            "Batches",
            true,
            Some("CmdOrCtrl+7"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_plugins",
            "Apps & Skills",
            true,
            Some("CmdOrCtrl+8"),
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_view_docs",
            "Documentation",
            true,
            Some("CmdOrCtrl+9"),
        )?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .build()?;

    let help_submenu = SubmenuBuilder::new(app, "Help")
        .item(&MenuItem::with_id(
            app,
            "menu_help_check_updates",
            "Check for Updates…",
            true,
            None::<&str>,
        )?)
        .separator()
        .item(&MenuItem::with_id(
            app,
            "menu_help_docs",
            "Documentation",
            true,
            None::<&str>,
        )?)
        .item(&MenuItem::with_id(
            app,
            "menu_help_homepage",
            "VisionXIXLabs",
            true,
            None::<&str>,
        )?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&file_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&window_submenu)
        .item(&help_submenu)
        .build()
}

/// Frontend-bound event payload — the App component listens for
/// `menu://action` events and switches the active view accordingly.
const MENU_EVENT: &str = "menu://action";

pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        "menu_open_settings" => emit(app, "open_settings"),
        "menu_check_updates" | "menu_help_check_updates" => emit(app, "check_updates"),
        "menu_view_bot" => emit(app, "view:axiom-bot"),
        "menu_view_batches" => emit(app, "view:airflow-automation"),
        "menu_view_plugins" => emit(app, "view:plugins-skills"),
        "menu_view_agent" => emit(app, "view:agent"),
        "menu_view_deployment_requests" => emit(app, "view:deployment-requests"),
        "menu_view_repositories" => emit(app, "view:repository-workspace"),
        "menu_view_docs" => emit(app, "view:docs"),
        "menu_view_tickets" => emit(app, "view:tickets"),
        "menu_view_changes" => emit(app, "view:changes"),
        "menu_help_docs" => open_url(app, "https://visionxixlabs.com/docs"),
        "menu_help_homepage" => open_url(app, "https://visionxixlabs.com"),
        _ => {}
    }
}

fn emit<R: Runtime>(app: &AppHandle<R>, payload: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(MENU_EVENT, payload.to_string());
}

fn open_url<R: Runtime>(app: &AppHandle<R>, url: &str) {
    // The shell plugin remains the project's audited URL opener. Its v2 open
    // helper is deprecated in favour of a separate plugin, but changing that
    // permission surface deserves its own reviewed migration.
    #[allow(deprecated)]
    use tauri_plugin_shell::ShellExt;
    #[allow(deprecated)]
    let _ = app.shell().open(url, None);
}
