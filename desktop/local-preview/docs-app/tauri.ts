// Stand-ins for the native Tauri layer: nothing here touches the machine.
const NATIVE: Record<string, unknown> = {
  get_preferences: { theme: "dark", submit_with_command_enter: false, notifications_enabled: true, auto_scan_interval_minutes: 0, default_provider: "vercel_gateway", scan_on_launch: false, interface_density: "comfortable", reduce_motion: false, high_contrast: false, hide_email: false, new_message_behavior: "queue", review_provider: "github", pr_link_destination: "browser", commit_attribution: true, pr_attribution: true, branch_prefix: "v19/", max_worktrees: 4, max_worktree_size_gb: 5, crash_reports_enabled: false },
  "plugin:app|version": "0.1.36",
  get_managed_policy: null,
  update_support: { supported: !new URLSearchParams(location.search).has("noupdate"), reason: "direct", installedVersion: "0.1.36" },
  update_check: { version: "0.1.37", kind: "update", reason: "A newer version is available.", releasePage: "https://visionxixlabs.com/changelog", publishedAt: "2026-12-05T12:00:00Z" },
};
export const invoke = (cmd: string) => { (window as any).__calls?.push(`invoke:${cmd}`); return cmd in NATIVE ? new Promise(r => setTimeout(() => r(NATIVE[cmd]), 600)) : Promise.reject(new Error("preview")); };
export class Channel<T = unknown> { onmessage: (message: T) => void = () => {}; }
export const listen = () => Promise.resolve(() => {});
export const emit = () => Promise.resolve();
export const open = () => Promise.resolve();
class MemStore { m = new Map<string, unknown>(); async get(k: string) { return this.m.get(k); } async set(k: string, v: unknown) { this.m.set(k, v); } async save() {} async delete(k: string) { return this.m.delete(k); } async has(k: string) { return this.m.has(k); } async keys() { return [...this.m.keys()]; } async entries() { return [...this.m.entries()]; } async clear() { this.m.clear(); } async reload() {} async onKeyChange() { return () => {}; } async close() {} }
export const load = async () => new MemStore();
export const Store = MemStore;
export const getCurrentWindow = () => ({ label: "main", setFocus: async () => {}, listen: async () => () => {}, onFocusChanged: async () => () => {} });
export const isPermissionGranted = async () => false;
export const requestPermission = async () => "denied";
export const sendNotification = () => {};
