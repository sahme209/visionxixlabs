/**
 * Teach mode: records what a person does in the V19 desktop app as App control steps, so the
 * Agent can repeat the task later. Only labelled controls outside the Agent's chat are recorded;
 * password fields and controls only a person may use are never recorded.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { APP_CONTROL_MAX_STEPS, APP_CONTROL_MAX_TEXT, APP_CONTROL_VIEWS, isBlockedAppTarget, type AppControlStep, type AppControlView } from "../../../lib/axiom/agentRuntime/appControl";
import { APP_CONTROL_EXCLUDE_ATTR, describeAppStep, labelOf } from "./appControlRunner";

/** Gives a recorded step the readable name the person saw, so the playbook reads like the task. */
function named(step: AppControlStep, element: HTMLElement): AppControlStep {
  const label = labelOf(element).replace(/\s+/g, " ").trim().slice(0, 60);
  if (!label || step.action === "open_view" || step.action === "wait" || step.action === "preview") return step;
  return { ...step, note: describeAppStep(step, new Map([[step.target, label]])).slice(0, 160) };
}

function recordableControl(target: EventTarget | null): HTMLElement | null {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-help-id]") : null;
  if (!element || element.closest(`[${APP_CONTROL_EXCLUDE_ATTR}]`)) return null;
  const id = element.dataset.helpId ?? "";
  if (!id || isBlockedAppTarget(id) || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id)) return null;
  if (element instanceof HTMLInputElement && (element.type === "password" || /password/i.test(element.autocomplete ?? ""))) return null;
  return element;
}

const isTextField = (element: Element): element is HTMLInputElement | HTMLTextAreaElement =>
  element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement && !["checkbox", "radio", "file", "password", "button", "submit", "reset"].includes(element.type);

/** Adds one recorded step, merging repeated typing into the same field. */
export function appendRecordedStep(steps: readonly AppControlStep[], step: AppControlStep): AppControlStep[] {
  const last = steps[steps.length - 1];
  if (step.action === "type" && last?.action === "type" && last.target === step.target) return [...steps.slice(0, -1), step];
  if (step.action === "open_view" && last?.action === "open_view") return [...steps.slice(0, -1), step];
  if (step.action === "open_view" && last === undefined) return steps.slice();
  return [...steps, step];
}

/** Listens for clicks and edits on the whole app. Returns a function that stops listening. */
export function attachAppRecorder(onStep: (step: AppControlStep) => void, root: Document = document): () => void {
  const onClick = (event: Event) => {
    const element = recordableControl(event.target);
    if (!element || isTextField(element) || element instanceof HTMLSelectElement) return;
    onStep(named({ action: "click", target: element.dataset.helpId! }, element));
  };
  const onChange = (event: Event) => {
    const element = recordableControl(event.target);
    if (!element) return;
    if (element instanceof HTMLSelectElement) {
      const option = element.selectedOptions[0];
      if (option) onStep(named({ action: "select", target: element.dataset.helpId!, value: (option.textContent ?? option.value).trim() || option.value }, element));
    } else if (isTextField(element)) {
      onStep(named({ action: "type", target: element.dataset.helpId!, text: element.value.slice(0, APP_CONTROL_MAX_TEXT) }, element));
    }
  };
  root.addEventListener("click", onClick, true);
  root.addEventListener("change", onChange, true);
  return () => {
    root.removeEventListener("click", onClick, true);
    root.removeEventListener("change", onChange, true);
  };
}

const isView = (view: string): view is AppControlView => Object.prototype.hasOwnProperty.call(APP_CONTROL_VIEWS, view);

/** Recording state for Teach mode, following screen changes as open_view steps. */
export function useAppRecorder(view: string | undefined) {
  const [recording, setRecording] = useState(false);
  const [steps, setSteps] = useState<AppControlStep[]>([]);
  const full = steps.length >= APP_CONTROL_MAX_STEPS;
  const add = useCallback((step: AppControlStep) => setSteps(current => current.length >= APP_CONTROL_MAX_STEPS ? current : appendRecordedStep(current, step)), []);
  const startView = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!recording) return;
    return attachAppRecorder(add);
  }, [recording, add]);

  useEffect(() => {
    if (!recording || !view || view === startView.current) return;
    startView.current = view;
    if (isView(view)) add({ action: "open_view", view });
  }, [recording, view, add]);

  const start = useCallback(() => {
    startView.current = view;
    // A playbook starts by opening the screen it was taught on, wherever the person is later.
    setSteps(view && isView(view) && view !== "agent" ? [{ action: "open_view", view }] : []);
    setRecording(true);
  }, [view]);
  const stop = useCallback(() => setRecording(false), []);
  const reset = useCallback(() => { setRecording(false); setSteps([]); }, []);
  return { recording, steps, full, start, stop, reset };
}
