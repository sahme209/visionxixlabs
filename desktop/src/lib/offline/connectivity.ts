/**
 * One app-wide connectivity signal. Updated by the transport on every native
 * request (any HTTP answer means the service is reachable) and by the
 * operating system's online/offline events. Never claims data is fresh.
 */

import { useSyncExternalStore } from "react";

export interface ConnectivityState {
  online: boolean;
  /** Why the app thinks it is offline. */
  reason: "device" | "service_unreachable" | null;
  /** ISO time the oldest saved answer currently on screen was saved, if any. */
  showingSavedDataFrom: string | null;
}

let state: ConnectivityState = {
  online: typeof navigator === "undefined" || navigator.onLine !== false,
  reason: typeof navigator !== "undefined" && navigator.onLine === false ? "device" : null,
  showingSavedDataFrom: null,
};
const listeners = new Set<() => void>();

function set(next: ConnectivityState) {
  if (next.online === state.online && next.reason === state.reason && next.showingSavedDataFrom === state.showingSavedDataFrom) return;
  state = next;
  for (const listener of listeners) listener();
}

export function getConnectivity(): ConnectivityState { return state; }

export function markServiceReachable(): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  set({ online: true, reason: null, showingSavedDataFrom: null });
}

export function markServiceUnreachable(): void {
  set({ online: false, reason: state.reason === "device" ? "device" : "service_unreachable", showingSavedDataFrom: state.showingSavedDataFrom });
}

export function markShowingSavedData(savedAt: string): void {
  const oldest = state.showingSavedDataFrom && state.showingSavedDataFrom < savedAt ? state.showingSavedDataFrom : savedAt;
  set({ ...state, online: false, reason: state.reason ?? "service_unreachable", showingSavedDataFrom: oldest });
}

/** True only when the operating system reports no network at all. */
export function deviceReportsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("offline", () => set({ online: false, reason: "device", showingSavedDataFrom: state.showingSavedDataFrom }));
  // The OS saying "online" is not proof the service answers; the next request confirms it.
  window.addEventListener("online", () => { if (state.reason === "device") set({ ...state, reason: "service_unreachable" }); });
}

export function useConnectivity(): ConnectivityState {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => state,
    () => state,
  );
}

/** Test seam. */
export function resetConnectivityForTests(online = true): void {
  state = { online, reason: online ? null : "service_unreachable", showingSavedDataFrom: null };
}
