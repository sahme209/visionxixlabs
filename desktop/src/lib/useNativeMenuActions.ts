/**
 * Native menu → React state bridge.
 *
 * Listens for `menu://action` events emitted by `src-tauri/src/menu.rs`
 * and routes them to a setActiveView callback. Closed-union payload —
 * unknown actions are ignored. No-op outside Tauri.
 */

import { useEffect, useEffectEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import type { CustomerView } from "../App";
import { requestUpdateCheck } from "./appUpdates";

type MenuAction =
  | "open_settings"
  | "view:axiom-bot"
  | "view:airflow-automation"
  | "view:plugins-skills"
  | "view:agent"
  | "view:deployment-requests"
  | "view:repository-workspace"
  | "view:docs"
  | "view:tickets";

const VIEW_ROUTES: ReadonlyArray<{ action: MenuAction; view: CustomerView }> = [
  { action: "open_settings", view: "settings" },
  { action: "view:axiom-bot", view: "axiom-bot" },
  { action: "view:airflow-automation", view: "airflow-automation" },
  { action: "view:plugins-skills", view: "plugins-skills" },
  { action: "view:agent", view: "agent" },
  { action: "view:deployment-requests", view: "deployment-requests" },
  { action: "view:repository-workspace", view: "repository-workspace" },
  { action: "view:docs", view: "docs" },
  { action: "view:tickets", view: "tickets" },
];

function isMenuAction(s: unknown): s is MenuAction {
  return typeof s === "string" && VIEW_ROUTES.some((r) => r.action === s);
}

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function customerViewForMenuAction(value: unknown): CustomerView | null {
  if (!isMenuAction(value)) return null;
  return VIEW_ROUTES.find((route) => route.action === value)?.view ?? null;
}

export function useNativeMenuActions(setActiveView: (v: CustomerView) => void): void {
  const navigate = useEffectEvent(setActiveView);
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    (async () => {
      try {
        const fn = await listen<string>("menu://action", (event) => {
          if (cancelled) return;
          const payload = event.payload;
          // App menu → Check for Updates…: the app-wide update notice runs the check and shows the result in place.
          if (payload === "check_updates") { requestUpdateCheck(); return; }
          const view = customerViewForMenuAction(payload);
          if (view) navigate(view);
        });
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch {
        /* event API not available — no-op */
      }
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);
}
