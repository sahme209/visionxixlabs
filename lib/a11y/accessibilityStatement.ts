/**
 * Source of truth for the public accessibility statement (/accessibility).
 * Keep remarks honest: "Supports" only when the behaviour is built and
 * checked; otherwise "Partially supports" or "Not evaluated".
 */
export type ConformanceLevel = "Supports" | "Partially supports" | "Not evaluated";
export type AccessibilityCriterion = { id: string; name: string; level: "A" | "AA"; status: ConformanceLevel; remarks: string };

export const ACCESSIBILITY_REVIEWED = "2026-12-03";

export const ACCESSIBILITY_CRITERIA: readonly AccessibilityCriterion[] = [
  { id: "1.1.1", name: "Non-text content", level: "A", status: "Partially supports", remarks: "Icons that carry meaning have text labels and decorative images are hidden from assistive technology. Pipeline maps and graphs are not fully described yet; their data is listed as text on the same screen." },
  { id: "1.3.1", name: "Info and relationships", level: "A", status: "Partially supports", remarks: "Pages use headings, landmarks, labelled form fields and table headers. Some older settings screens group fields visually without matching markup." },
  { id: "1.4.3", name: "Contrast (minimum)", level: "AA", status: "Partially supports", remarks: "Text color tokens on the website, web workspace and desktop app are checked for 4.5:1 on every change. Text over screenshots and gradients is not checked in every case." },
  { id: "1.4.4", name: "Resize text", level: "AA", status: "Partially supports", remarks: "Text can be zoomed to 200% in browsers and the desktop app. A few dense tables need horizontal scrolling at that size." },
  { id: "1.4.10", name: "Reflow", level: "AA", status: "Partially supports", remarks: "Pages reflow to 320 CSS pixels wide, except wide data tables and run maps, which scroll sideways." },
  { id: "1.4.11", name: "Non-text contrast", level: "AA", status: "Partially supports", remarks: "Focus outlines and form controls meet 3:1. Some chart lines and subtle borders do not." },
  { id: "2.1.1", name: "Keyboard", level: "A", status: "Partially supports", remarks: "Navigation, command menus, sign-in and the main workspace views work from the keyboard. Panning the desktop batch dependency graph needs a pointer; the same tasks are listed as text beside it." },
  { id: "2.1.2", name: "No keyboard trap", level: "A", status: "Supports", remarks: "Dialogs keep focus inside while open, close with Escape and return focus to where you were." },
  { id: "2.1.4", name: "Character key shortcuts", level: "A", status: "Supports", remarks: "Single-key shortcuts in the web workspace can be turned off, and they never fire while you type in a field." },
  { id: "2.2.2", name: "Pause, stop, hide", level: "A", status: "Partially supports", remarks: "Animations stop when your system asks for reduced motion. Live run timers keep updating while a run is in progress." },
  { id: "2.4.1", name: "Bypass blocks", level: "A", status: "Supports", remarks: "The website, web workspace and desktop app each have a skip link to the main content." },
  { id: "2.4.3", name: "Focus order", level: "A", status: "Partially supports", remarks: "Focus follows reading order on the main surfaces. Some older panels open content that has to be reached by tabbing back." },
  { id: "2.4.7", name: "Focus visible", level: "AA", status: "Supports", remarks: "Every link, button and field shows a visible focus outline in all three surfaces." },
  { id: "2.4.11", name: "Focus not obscured (minimum)", level: "AA", status: "Partially supports", remarks: "Scroll padding keeps focused items clear of the fixed header on the website. Not yet checked on every workspace screen." },
  { id: "2.5.7", name: "Dragging movements", level: "AA", status: "Partially supports", remarks: "No core task requires dragging. Panning the desktop batch dependency graph uses a drag; its tasks are also listed as text, but the graph has no single-pointer pan controls yet." },
  { id: "2.5.8", name: "Target size (minimum)", level: "AA", status: "Partially supports", remarks: "Primary controls are at least 24 by 24 pixels. Some small icon buttons in dense tables are smaller." },
  { id: "3.2.6", name: "Consistent help", level: "A", status: "Supports", remarks: "Help and support are in the same place on every page of each surface." },
  { id: "3.3.7", name: "Redundant entry", level: "A", status: "Not evaluated", remarks: "Multi-step forms have not been reviewed against this criterion yet." },
  { id: "3.3.8", name: "Accessible authentication (minimum)", level: "AA", status: "Supports", remarks: "Sign-in works with password managers and single sign-on. There are no puzzles or memory tests." },
  { id: "4.1.2", name: "Name, role, value", level: "A", status: "Partially supports", remarks: "Command menus, navigation and dialogs expose names, roles and states. Some custom controls in older screens do not yet." },
  { id: "4.1.3", name: "Status messages", level: "AA", status: "Partially supports", remarks: "Search results counts and many save and error messages are announced. Not every background update is announced yet." },
];

export const ACCESSIBILITY_SHORTCUTS: ReadonlyArray<{ surface: string; shortcuts: ReadonlyArray<readonly [string, string]> }> = [
  { surface: "Website", shortcuts: [["⌘K", "Search the site"], ["↑ ↓, Home, End", "Move through results"], ["Enter / Esc", "Open a result / close the search"]] },
  { surface: "Web workspace (Control)", shortcuts: [["⌘K", "Command menu: what needs you, recent places, common jobs, every page, recent runs and actions"], ["?", "Keyboard shortcuts list"], ["g then o, g, r, t, c, i", "Go to Overview, Governance, Runs, Tickets, Changes, Insights"], ["g then m, j, u, l, e, h", "Go to Members, Privileged access, Usage & billing, Audit & Security, Settings, Help"], ["/ and t", "On V19 Code pages: search all repositories, go to a file"]] },
  { surface: "Desktop app", shortcuts: [["⌘K or ⌘⇧P", "Command menu: what needs you, recent places, views, recent releases and runs"], ["⌘1 – ⌘9", "Deployments, Tickets, Changes, Agent, Runbooks, Repositories, Batches, Apps & Skills (the tab row, left to right), then Documentation"], ["⌘,", "Settings"]] },
];
