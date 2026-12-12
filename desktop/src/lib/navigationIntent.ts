/**
 * One-shot hints passed with sidebar navigation, such as "open Tickets showing
 * only what is assigned to me". A view takes its hint once when it mounts or when
 * the hint changes; nothing is persisted.
 */
export type NavigationIntent =
  | { view: "tickets"; filter: "assigned_to_me" | "on_call" }
  | { view: "changes"; filter: "review" }
  | { view: "deployment-requests"; filter: "approvals_waiting" | "failed_runs" | "runs" | "releases" | "scheduled" | "deploy" | "change_requests" }
  | { view: "settings"; filter: "access" | "audit" }
  | { view: "airflow-automation"; filter: "v19_batch" }
  | { view: "deployment-requests"; filter: "run"; runId: string }
  | { view: "repository-workspace"; filter: "review_requested" };

type Listener = () => void;
let pending: NavigationIntent | null = null;
const listeners = new Set<Listener>();

export function setNavigationIntent(intent: NavigationIntent | null) {
  pending = intent;
  listeners.forEach(listener => listener());
}

/** Returns and clears the pending hint if it is for this view. */
export function takeNavigationIntent<V extends NavigationIntent["view"]>(view: V, filter?: Extract<NavigationIntent, { view: V }>["filter"]): Extract<NavigationIntent, { view: V }> | null {
  if (!pending || pending.view !== view) return null;
  if (filter !== undefined && pending.filter !== filter) return null;
  const intent = pending as Extract<NavigationIntent, { view: V }>;
  pending = null;
  return intent;
}

/** The pending hint without taking it, so a parent can show the child view that will take it. */
export function peekNavigationIntent(): NavigationIntent | null {
  return pending;
}

export function subscribeNavigationIntent(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
