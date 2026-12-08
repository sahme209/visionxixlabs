/**
 * Docks the open V19 AI panel beside the page instead of over it: the panel starts just under the
 * top bar, and on wide windows the page's content steps aside by the panel's width (CSS in
 * V19Helper.css keyed on `data-v19-helper-open`), so no button is ever hidden under it.
 * Plain DOM, no hooks: the cockpit imports this across the desktop package boundary.
 */
export function dockV19HelperPanel(topBarSelector: string): void {
  if (typeof document === "undefined") return;
  const bar = document.querySelector(topBarSelector);
  const top = bar ? Math.max(8, Math.round(bar.getBoundingClientRect().bottom) + 8) : 64;
  document.documentElement.style.setProperty("--v19-helper-top", `${top}px`);
  document.documentElement.setAttribute("data-v19-helper-open", "");
}

export function undockV19HelperPanel(): void {
  if (typeof document === "undefined") return;
  document.documentElement.removeAttribute("data-v19-helper-open");
  document.documentElement.style.removeProperty("--v19-helper-top");
}
