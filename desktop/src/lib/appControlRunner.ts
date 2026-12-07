/**
 * App control runner: reads what the person can see in the V19 desktop app and carries out an
 * Agent plan on those same controls, one visible step at a time.
 *
 * It only touches controls that carry a data-help-id, are visible, are outside the Agent's own
 * chat and the driving overlay, and are not on the shared blocked list. Password fields are
 * never typed into. Anything a click starts still goes through the server's normal checks.
 */
import {
  APP_CONTROL_MAX_TEXT,
  APP_CONTROL_VIEWS,
  isBlockedAppTarget,
  type AppControlPlan,
  type AppControlStep,
  type AppControlView,
  type AppRunReport,
  type AppSnapshot,
  type AppSnapshotControl,
} from "../../../lib/axiom/agentRuntime/appControl";

/** Elements inside a container with this attribute are never read or operated. */
export const APP_CONTROL_EXCLUDE_ATTR = "data-app-control-exclude";
const MAX_CONTROLS = 150;

function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.closest("[hidden],[aria-hidden='true'],[inert]")) return false;
  const style = typeof window.getComputedStyle === "function" ? window.getComputedStyle(element) : null;
  if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  // jsdom has no layout; treat elements without a hidden ancestor as visible there.
  const rects = element.getClientRects?.();
  return !rects || rects.length > 0 || element.offsetParent !== null || typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
}

function isExcluded(element: Element): boolean {
  return Boolean(element.closest(`[${APP_CONTROL_EXCLUDE_ATTR}]`));
}

function isPasswordField(element: Element): boolean {
  if (!(element instanceof HTMLInputElement)) return false;
  return element.type === "password" || /password/i.test(element.autocomplete ?? "") || /password|passcode|secret/i.test(element.name);
}

function kindOf(element: HTMLElement): AppSnapshotControl["kind"] {
  if (element instanceof HTMLButtonElement || element.getAttribute("role") === "button" || element.getAttribute("role") === "tab" || element.getAttribute("role") === "menuitem") return "button";
  if (element instanceof HTMLAnchorElement) return "link";
  if (element instanceof HTMLSelectElement) return "select";
  if (element instanceof HTMLTextAreaElement) return "textarea";
  if (element instanceof HTMLInputElement) return element.type === "checkbox" || element.type === "radio" ? "checkbox" : "input";
  if (element.tagName === "SUMMARY") return "button";
  return "other";
}

export function labelOf(element: HTMLElement): string {
  const aria = element.getAttribute("aria-label");
  if (aria) return aria;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const labelled = element.labels?.[0]?.textContent;
    return labelled || element.placeholder || element.name || "";
  }
  if (element instanceof HTMLSelectElement) return element.labels?.[0]?.textContent || element.name || "";
  return element.title || element.textContent || "";
}

const clean = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

/** The controls the Agent may see: visible, labelled with a data-help-id, outside the chat. */
export function collectAppSnapshot(view: string, root: ParentNode = document): AppSnapshot {
  const controls: AppSnapshotControl[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-help-id]"))) {
    const id = element.dataset.helpId ?? "";
    if (!id || seen.has(id) || isBlockedAppTarget(id) || isExcluded(element) || isPasswordField(element) || !isVisible(element)) continue;
    const kind = kindOf(element);
    if (kind === "other") continue;
    if (controls.length >= MAX_CONTROLS) { truncated = true; break; }
    seen.add(id);
    const disabled = (element as HTMLButtonElement).disabled === true || element.getAttribute("aria-disabled") === "true";
    const options = element instanceof HTMLSelectElement ? Array.from(element.options).slice(0, 20).map(option => clean(option.textContent || option.value, 80)).filter(Boolean) : undefined;
    controls.push({ id, kind, label: clean(labelOf(element), 80), ...(disabled ? { disabled: true as const } : {}), ...(options?.length ? { options } : {}) });
  }
  return { view, controls, ...(truncated ? { truncated: true as const } : {}) };
}

/** The first visible, operable element for a control id, or a reason it cannot be used. */
export function findAppTarget(target: string, root: ParentNode = document): { ok: true; element: HTMLElement } | { ok: false; reason: string } {
  if (isBlockedAppTarget(target)) return { ok: false, reason: `${target} is a control only a person can use` };
  const selector = `[data-help-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(target) : target.replace(/["\\]/g, "\\$&")}"]`;
  const element = Array.from(root.querySelectorAll<HTMLElement>(selector)).find(candidate => !isExcluded(candidate) && isVisible(candidate));
  if (!element) return { ok: false, reason: `${target} is not on screen` };
  if (isPasswordField(element)) return { ok: false, reason: `${target} is a password field` };
  if ((element as HTMLButtonElement).disabled === true || element.getAttribute("aria-disabled") === "true") return { ok: false, reason: `${target} is disabled` };
  return { ok: true, element };
}

/** Sets a value the way typing does, so React's controlled inputs see the change. */
function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (setter) setter.call(element, value); else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export interface AppRunHooks {
  openView: (view: AppControlView) => void;
  /** Called before each step so the overlay can move its cursor to the control. */
  onStep?: (index: number, step: AppControlStep, rect: DOMRect | null) => void;
  shouldStop: () => boolean;
  /** Pause between the cursor arriving and the action, so the person can follow. Default 450ms. */
  pace?: number;
  root?: ParentNode;
  /**
   * Opens the workspace's preview window on a registered address and reports what it saw.
   * Absent where there is no preview window (the web preview of the app).
   */
  preview?: (step: Extract<AppControlStep, { action: "preview" }>, shouldStop: () => boolean) => Promise<{ ok: true; detail: string } | { ok: false; reason: string }>;
}

/** Runs one step; returns null on success or a plain-English reason it could not. */
export async function runAppStep(step: AppControlStep, index: number, hooks: AppRunHooks, notes?: string[]): Promise<string | null> {
  const pace = hooks.pace ?? 450;
  if (step.action === "preview") {
    hooks.onStep?.(index, step, null);
    if (!hooks.preview) return "the preview window is only in the V19 desktop app";
    const result = await hooks.preview(step, hooks.shouldStop);
    if (!result.ok) return result.reason;
    notes?.push(result.detail);
    return null;
  }
  if (step.action === "open_view") {
    hooks.onStep?.(index, step, null);
    await sleep(pace);
    if (hooks.shouldStop()) return null;
    hooks.openView(step.view);
    await sleep(pace);
    return null;
  }
  if (step.action === "wait") {
    hooks.onStep?.(index, step, null);
    await sleep(step.ms);
    return null;
  }
  const found = findAppTarget(step.target, hooks.root);
  if (!found.ok) return found.reason;
  const { element } = found;
  element.scrollIntoView?.({ block: "center", inline: "nearest" });
  hooks.onStep?.(index, step, element.getBoundingClientRect?.() ?? null);
  await sleep(pace);
  if (hooks.shouldStop()) return null;
  if (step.action === "click") {
    element.focus?.();
    element.click();
  } else if (step.action === "type") {
    const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element : element.querySelector<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
    if (!field || isPasswordField(field)) return `${step.target} is not a text field`;
    if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio" || field.type === "file")) return `${step.target} is not a text field`;
    field.focus();
    setNativeValue(field, step.text.slice(0, APP_CONTROL_MAX_TEXT));
  } else {
    const select = element instanceof HTMLSelectElement ? element : element.querySelector("select");
    if (!select) return `${step.target} is not a list`;
    const wanted = step.value.trim().toLowerCase();
    const option = Array.from(select.options).find(candidate => candidate.value.toLowerCase() === wanted || (candidate.textContent ?? "").trim().toLowerCase() === wanted);
    if (!option) return `${step.target} has no option "${step.value}"`;
    select.focus();
    setNativeValue(select, option.value);
  }
  await sleep(Math.round(pace * 0.6));
  return null;
}

/** Runs a whole plan, stopping at the first failure or when the person presses Stop. */
export async function runAppPlan(plan: AppControlPlan, hooks: AppRunHooks): Promise<AppRunReport> {
  const total = plan.steps.length;
  // What preview steps saw, so the Agent reads the result of its own check as the last app run.
  const notes: string[] = [];
  for (let index = 0; index < total; index++) {
    if (hooks.shouldStop()) return { outcome: "stopped", done: index, total, detail: "Stopped by the person" };
    let problem: string | null;
    try {
      problem = await runAppStep(plan.steps[index], index, hooks, notes);
    } catch {
      problem = "the step could not be carried out";
    }
    if (hooks.shouldStop()) return { outcome: "stopped", done: problem ? index : index + 1, total, detail: "Stopped by the person" };
    if (problem) return { outcome: "failed", done: index, total, detail: `Step ${index + 1}: ${problem}` };
  }
  return { outcome: "completed", done: total, total, ...(notes.length ? { detail: notes.join(" ").slice(0, 300) } : {}) };
}

/** Plain-English line for one step, shown in the overlay and the confirm card. */
export function describeAppStep(step: AppControlStep, labels?: ReadonlyMap<string, string>): string {
  if (step.note) return step.note;
  if (step.action === "open_view") return `Open ${APP_CONTROL_VIEWS[step.view]}`;
  if (step.action === "wait") return "Wait for the screen";
  if (step.action === "preview") return `Open ${step.host}${step.path === "/" ? "" : step.path} in the preview window${step.expect ? ` and look for “${step.expect}”` : ""}`;
  const name = labels?.get(step.target) || step.target;
  if (step.action === "click") return `Click “${name}”`;
  if (step.action === "type") return `Type “${step.text.length > 40 ? `${step.text.slice(0, 39)}…` : step.text}” into “${name}”`;
  return `Choose “${step.value}” in “${name}”`;
}
