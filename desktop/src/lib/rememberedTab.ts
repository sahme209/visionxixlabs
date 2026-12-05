import { useCallback, useState } from "react";

/**
 * Per-device memory of the last page tab a person opened (a convenience only).
 * Storage may be unavailable or cleared; every read and write is best-effort and
 * an unknown stored value falls back to the page's default tab.
 */
export function readRememberedTab<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return stored !== null && (allowed as readonly string[]).includes(stored) ? stored as T : fallback;
  } catch { return fallback; }
}

export function writeRememberedTab(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* per-device convenience only */ }
}

/** useState for a page tab that is restored from, and saved to, this device. */
export function useRememberedTab<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (tab: T) => void] {
  const [tab, setTab] = useState<T>(() => readRememberedTab(key, allowed, fallback));
  const change = useCallback((next: T) => { setTab(next); writeRememberedTab(key, next); }, [key]);
  return [tab, change];
}
