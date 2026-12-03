/**
 * Saved answers for offline reading.
 *
 * When a read succeeds, V19 keeps a copy of the answer on this device. If the
 * service can't be reached later, the same read is answered from that copy and
 * the app shows "Showing saved data from <time>". Copies belong to one signed-in
 * account (tied to a hash of its credential, never the credential itself),
 * expire after three days and are erased on sign-out. Sign-in, keys, pairing
 * and billing answers are never saved (see offlinePolicy).
 */

import { load as loadStorePlugin } from "@tauri-apps/plugin-store";
import { isOfflineCacheablePath } from "./offlinePolicy";

const STORE_FILE = "offline-read-cache.json";
const STORE_KEY = "entries";
export const OFFLINE_CACHE_TTL_MS = 72 * 60 * 60 * 1000;
export const OFFLINE_CACHE_MAX_ENTRY_BYTES = 256 * 1024;
export const OFFLINE_CACHE_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
export const OFFLINE_CACHE_MAX_ENTRIES = 120;

export interface SavedRead {
  path: string;
  owner: string;
  savedAt: string;
  contentType: string;
  body: string;
}

let entries = new Map<string, SavedRead>();
let loaded: Promise<void> | undefined;
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let currentOwner: string | null = null;
let ownerReady: Promise<void> = Promise.resolve();

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isSavedRead(value: unknown): value is SavedRead {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.path === "string" && typeof v.owner === "string" && typeof v.savedAt === "string"
    && typeof v.contentType === "string" && typeof v.body === "string";
}

function ensureLoaded(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      if (!isTauri()) return;
      try {
        const store = await loadStorePlugin(STORE_FILE, { autoSave: false, defaults: {} });
        const raw = await store.get<unknown>(STORE_KEY);
        if (Array.isArray(raw)) for (const item of raw) if (isSavedRead(item)) entries.set(`${item.owner}:${item.path}`, item);
        prune(Date.now());
      } catch { /* an empty cache is correct */ }
    })();
  }
  return loaded;
}

function prune(now: number) {
  for (const [key, entry] of entries) if (now - Date.parse(entry.savedAt) > OFFLINE_CACHE_TTL_MS || !Number.isFinite(Date.parse(entry.savedAt))) entries.delete(key);
  const sorted = [...entries.entries()].sort((a, b) => b[1].savedAt.localeCompare(a[1].savedAt));
  let total = 0;
  entries = new Map();
  for (const [key, entry] of sorted) {
    total += entry.body.length;
    if (entries.size >= OFFLINE_CACHE_MAX_ENTRIES || total > OFFLINE_CACHE_MAX_TOTAL_BYTES) break;
    entries.set(key, entry);
  }
}

function schedulePersist() {
  if (!isTauri()) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    void (async () => {
      try {
        const store = await loadStorePlugin(STORE_FILE, { autoSave: false, defaults: {} });
        await store.set(STORE_KEY, [...entries.values()] as unknown as object);
        await store.save();
      } catch { /* best-effort */ }
    })();
  }, 1500);
}

async function hashOwner(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(`v19-offline-cache:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Called whenever the signed-in credential changes. Signing out (no credential)
 * erases every saved answer from memory and disk.
 */
export function setOfflineCacheOwner(token: string | undefined): void {
  if (!token) {
    currentOwner = null;
    ownerReady = Promise.resolve();
    void clearOfflineCache();
    return;
  }
  ownerReady = hashOwner(token).then(owner => { currentOwner = owner; }).catch(() => { currentOwner = null; });
}

export async function saveRead(path: string, contentType: string, body: string, now = Date.now()): Promise<void> {
  if (!isOfflineCacheablePath(path) || !contentType.startsWith("application/json") || body.length > OFFLINE_CACHE_MAX_ENTRY_BYTES) return;
  await ownerReady;
  if (!currentOwner) return;
  await ensureLoaded();
  entries.set(`${currentOwner}:${path}`, { path, owner: currentOwner, savedAt: new Date(now).toISOString(), contentType, body });
  prune(now);
  schedulePersist();
}

export async function readSaved(path: string, now = Date.now()): Promise<SavedRead | null> {
  if (!isOfflineCacheablePath(path)) return null;
  await ownerReady;
  if (!currentOwner) return null;
  await ensureLoaded();
  const entry = entries.get(`${currentOwner}:${path}`);
  if (!entry || now - Date.parse(entry.savedAt) > OFFLINE_CACHE_TTL_MS) return null;
  return entry;
}

export async function clearOfflineCache(): Promise<void> {
  entries.clear();
  loaded = Promise.resolve();
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = undefined; }
  if (!isTauri()) return;
  try {
    const store = await loadStorePlugin(STORE_FILE, { autoSave: false, defaults: {} });
    await store.set(STORE_KEY, []);
    await store.save();
  } catch { /* best-effort */ }
}

/** Test seam. */
export function resetOfflineCacheForTests(): void {
  entries = new Map();
  loaded = undefined;
  currentOwner = null;
  ownerReady = Promise.resolve();
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = undefined;
}
