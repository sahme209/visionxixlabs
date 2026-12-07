/**
 * Hover tips: one small, quick tooltip for the whole app instead of the browser's slow grey one.
 *
 * It needs no change at the call site. Anything that already carries a `title` gets the styled tip, and so
 * does a `data-tip`, a drawing with `role="img"` and an `aria-label`, a button that is only an icon, and
 * text that is cut off with an ellipsis (the tip shows the full text). `data-no-tip` turns it off inside. The tip appears after a short
 * pause on hover and at once on keyboard focus, follows the next element without a pause while you move
 * along a row, stays while the pointer rests on the tip itself, and leaves on pointer out, blur, scroll,
 * click or Escape. After a click it stays away until the pointer moves again.
 *
 * While a tip is shown the element's `title` is held in `data-tip-title` so the native tooltip does not
 * also appear; it is put back when the tip leaves, so nothing changes for assistive technology or tests.
 * Framework-free and shared by the cockpit and the desktop app; styled by `.v19-tip` in each app's CSS.
 */

const SHOW_AFTER_MS = 350;
const FOLLOW_WITHIN_MS = 600;
const LEAVE_AFTER_MS = 120;
const GAP = 8;
const EDGE = 8;
const REST_PX = 4;
export const TIP_MAX_CHARS = 600;

/** Where the tip goes: centred above the target, flipped below when there is no room, kept inside the window. */
export function placeTip(target: { left: number; top: number; width: number; height: number }, tip: { width: number; height: number }, viewport: { width: number; height: number }): { left: number; top: number; side: "top" | "bottom" } {
  const above = target.top - tip.height - GAP;
  const side = above >= EDGE ? "top" : "bottom";
  const top = side === "top" ? above : Math.min(target.top + target.height + GAP, Math.max(EDGE, viewport.height - tip.height - EDGE));
  const centred = target.left + target.width / 2 - tip.width / 2;
  const left = Math.max(EDGE, Math.min(centred, viewport.width - tip.width - EDGE));
  return { left: Math.round(left), top: Math.round(top), side };
}

/** Text the tip shows, trimmed and capped; null when there is nothing worth showing. */
export function tipText(raw: string | null | undefined): string | null {
  const text = (raw ?? "").replace(/[ \t]+\n/g, "\n").trim();
  if (!text) return null;
  return text.length > TIP_MAX_CHARS ? `${text.slice(0, TIP_MAX_CHARS - 1)}…` : text;
}

function truncatedText(el: Element): string | null {
  if (!(el instanceof HTMLElement) || el.children.length > 0) return null;
  if (el.scrollWidth <= el.clientWidth + 1) return null;
  const style = getComputedStyle(el);
  if (style.textOverflow !== "ellipsis" || style.overflowX === "visible") return null;
  return tipText(el.textContent);
}

/** The nearest element that has something to say, and what it says. */
function findTip(start: EventTarget | null): { el: Element; text: string; fromTitle: boolean } | null {
  let el = start instanceof Element ? start : null;
  for (let depth = 0; el && depth < 6; depth += 1, el = el.parentElement) {
    if (el.closest("[data-no-tip]")) return null;
    const held = el.getAttribute("data-tip-title");
    const title = tipText(held ?? el.getAttribute("title"));
    if (title) return { el, text: title, fromTitle: true };
    const explicit = tipText(el.getAttribute("data-tip"));
    if (explicit) return { el, text: explicit, fromTitle: false };
    // A drawing that names itself (role="img") and a button that is only an icon say their label on hover.
    const label = tipText(el.getAttribute("aria-label"));
    if (label && (el.getAttribute("role") === "img" || ((el.tagName === "BUTTON" || el.tagName === "A") && !(el.textContent ?? "").trim()))) return { el, text: label, fromTitle: false };
    if (depth === 0) { const cut = truncatedText(el); if (cut) return { el, text: cut, fromTitle: false }; }
  }
  return null;
}

/** Starts the tips for this document. Returns a function that stops them. Safe to call twice. */
export function installHoverTips(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win || doc.documentElement.hasAttribute("data-hover-tips")) return () => {};
  doc.documentElement.setAttribute("data-hover-tips", "");
  let tip: HTMLDivElement | null = null;
  let current: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastHidden = 0;
  let leaving: ReturnType<typeof setTimeout> | null = null;
  // Where the pointer was pressed. A click often redraws the page under a resting pointer, which the
  // browser reports as a fresh hover; the tip stays away until the pointer has really moved.
  let pressed: { x: number; y: number } | null = null;

  const restore = (el: Element | null) => {
    const held = el?.getAttribute("data-tip-title");
    if (el && held !== null && held !== undefined) { el.setAttribute("title", held); el.removeAttribute("data-tip-title"); }
    if (el?.getAttribute("aria-describedby") === "v19-tip") el.removeAttribute("aria-describedby");
  };
  const stay = () => { if (leaving) { clearTimeout(leaving); leaving = null; } };
  const hide = () => {
    stay();
    if (timer) { clearTimeout(timer); timer = null; }
    if (tip?.isConnected) { tip.remove(); lastHidden = Date.now(); }
    restore(current);
    current = null;
  };
  const show = (el: Element, text: string) => {
    if (!el.isConnected) return;
    tip ??= Object.assign(doc.createElement("div"), { className: "v19-tip", id: "v19-tip" });
    tip.setAttribute("role", "tooltip");
    tip.textContent = text;
    tip.style.left = "0px"; tip.style.top = "0px";
    doc.body.appendChild(tip);
    const place = placeTip(el.getBoundingClientRect(), tip.getBoundingClientRect(), { width: win.innerWidth, height: win.innerHeight });
    tip.style.left = `${place.left}px`; tip.style.top = `${place.top}px`;
    tip.dataset.side = place.side;
    if (!el.hasAttribute("aria-describedby")) el.setAttribute("aria-describedby", "v19-tip");
  };
  const enter = (target: EventTarget | null, immediate: boolean) => {
    const found = findTip(target);
    if (!found) { if (current && !(target instanceof Node && current.contains(target))) hide(); return; }
    if (found.el === current) return;
    hide();
    current = found.el;
    if (found.fromTitle && found.el.hasAttribute("title")) { found.el.setAttribute("data-tip-title", found.el.getAttribute("title") ?? ""); found.el.removeAttribute("title"); }
    const wait = immediate || Date.now() - lastHidden < FOLLOW_WITHIN_MS ? 0 : SHOW_AFTER_MS;
    timer = setTimeout(() => { timer = null; if (current === found.el) show(found.el, found.text); }, wait);
  };

  // The pointer may cross the small gap onto the tip itself and rest there (WCAG 1.4.13: hoverable), so
  // leaving the target waits a moment and resting on the tip keeps it.
  const onTip = (node: EventTarget | null) => Boolean(tip && node instanceof Node && tip.contains(node));
  const onOver = (event: Event) => {
    if ((event as PointerEvent).pointerType === "touch") return;
    if (onTip(event.target)) { stay(); return; }
    if (pressed) { const { clientX: x, clientY: y } = event as PointerEvent; if (Math.abs(x - pressed.x) <= REST_PX && Math.abs(y - pressed.y) <= REST_PX) return; pressed = null; }
    if (current && event.target instanceof Node && current.contains(event.target)) stay();
    enter(event.target, false);
  };
  const onOut = (event: Event) => {
    const to = (event as MouseEvent).relatedTarget;
    if (!current || (to instanceof Node && current.contains(to)) || onTip(to)) return;
    if (!tip?.isConnected) { hide(); return; }
    stay();
    leaving = setTimeout(hide, LEAVE_AFTER_MS);
  };
  const onFocus = (event: Event) => { const t = event.target; if (t instanceof Element && t.matches(":focus-visible")) enter(t, true); };
  const onDown = (event: Event) => { const { clientX: x, clientY: y } = event as PointerEvent; pressed = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null; hide(); };
  const onKey = (event: Event) => { if ((event as KeyboardEvent).key === "Escape") hide(); };
  doc.addEventListener("pointerover", onOver, true);
  doc.addEventListener("pointerout", onOut, true);
  doc.addEventListener("focusin", onFocus, true);
  doc.addEventListener("focusout", hide, true);
  doc.addEventListener("pointerdown", onDown, true);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("scroll", hide, true);
  win.addEventListener("blur", hide);
  return () => {
    hide();
    doc.removeEventListener("pointerover", onOver, true);
    doc.removeEventListener("pointerout", onOut, true);
    doc.removeEventListener("focusin", onFocus, true);
    doc.removeEventListener("focusout", hide, true);
    doc.removeEventListener("pointerdown", onDown, true);
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("scroll", hide, true);
    win.removeEventListener("blur", hide);
    doc.documentElement.removeAttribute("data-hover-tips");
  };
}
