/**
 * Matching and "recently opened" memory for the ⌘K command menu.
 *
 * Matching is word based: every word typed must appear somewhere in the item, in any order,
 * so "runs deploy" finds "Deployments: Runs". Recents keep only command keys (no titles or
 * data) and stay on this device.
 */

export const RECENT_COMMANDS_KEY = "v19.commands.recent";
const RECENT_LIMIT = 5;

export function matchesWords(haystack: string, needle: string): boolean {
  const words = needle.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = haystack.toLowerCase();
  return words.every(word => text.includes(word));
}

export function readRecentCommands(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(RECENT_COMMANDS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 120).slice(0, RECENT_LIMIT) : [];
  } catch { return []; }
}

export function rememberCommand(key: string, storage: Pick<Storage, "getItem" | "setItem"> | undefined = safeStorage()): string[] {
  const next = [key, ...readRecentCommands(storage).filter(existing => existing !== key)].slice(0, RECENT_LIMIT);
  try { storage?.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next)); } catch { /* recents stay for this session only */ }
  return next;
}

function safeStorage(): Storage | undefined {
  try { return typeof window === "undefined" ? undefined : window.localStorage; } catch { return undefined; }
}
