/** Shared navigation data; no React or native runtime dependencies. */
export const CUSTOMER_NAVIGATION = [
  {
    kind: "deployment",
    label: "Workspace",
    items: [
      { id: "deployment-requests", label: "Deployments", title: "Plan releases and review their exact actions and evidence" },
      { id: "tickets", label: "Tickets", title: "Review recorded deployment incidents and change tickets" },
      { id: "agent", label: "Agent", title: "Work with code, local files and research" },
      { id: "axiom-bot", label: "Runbooks", title: "Reusable instructions saved in your workspace" },
    ],
  },
  {
    kind: "workspace",
    label: "Resources",
    items: [
      { id: "repository-workspace", label: "Repositories", title: "GitHub repositories" },
      { id: "airflow-automation", label: "Batches", title: "Batch automation" },
      { id: "plugins-skills", label: "Apps & Skills", title: "Connected apps and reusable skills" },
    ],
  },
  {
    kind: "utility",
    label: "Utilities",
    items: [
      { id: "docs", label: "Documentation" },
      { id: "settings", label: "Settings" },
    ],
  },
] as const;

/**
 * Native View-menu shortcuts (CmdOrCtrl+key), declared in
 * desktop/src-tauri/src/menu.rs. The command menu shows them next to each
 * destination; a test keeps both lists identical.
 */
export const DESKTOP_VIEW_SHORTCUTS = {
  // ⌘1–⌘7 follow the tab row left to right; ⌘8 is Documentation, which sits after the tabs; Settings is ⌘, as on every Mac app.
  "deployment-requests": "1",
  tickets: "2",
  agent: "3",
  "axiom-bot": "4",
  "repository-workspace": "5",
  "airflow-automation": "6",
  "plugins-skills": "7",
  docs: "8",
  settings: ",",
} as const;

export function shortcutLabel(key: string, mac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent)): string {
  return mac ? `⌘${key}` : `Ctrl+${key}`;
}
