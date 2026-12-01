/**
 * Self-evaluated accessibility conformance report for the public V19 website, laid out like
 * the WCAG section of a VPAT 2.5. It is NOT a third-party audit. A criterion is only marked
 * "passed_checks" when the checks listed in its evidence actually ran and passed; everything we
 * have not tested says "not_evaluated". Desktop app screens are checked as rendered markup in a
 * browser, not inside the native window. Re-run the checks and update the date when screens change.
 */

export type AccessibilityResult = "passed_checks" | "not_evaluated" | "not_applicable";

export interface AccessibilityCriterion {
  readonly id: string;
  readonly name: string;
  readonly level: "A" | "AA";
  readonly result: AccessibilityResult;
  readonly evidence: string;
}

export const ACCESSIBILITY_REPORT_LAST_REVIEWED = "2026-12-01";

export const ACCESSIBILITY_REPORT_SCOPE =
  "Public website (65 pages, including product, download, trust, plans, legal and every documentation guide) and signed-in web app (39 pages, plus 155 older dashboard addresses that redirect into them), at 320px, 390px and 1280px widths. V19 desktop app: sign-in and its 10 main screens, in dark and light themes.";

export const ACCESSIBILITY_REPORT_METHOD =
  "Automated axe-core scan of every page and screen against the WCAG 2.0, 2.1 and 2.2 A and AA rule sets, with all findings fixed and the scan re-run clean. Scripted checks on 99 web pages: text enlarged to 200%, WCAG text spacing applied, and 40 Tab stops per page for traps, visible focus and focus hidden behind other content. Desktop screens were checked as rendered markup in a browser with sample data, not inside the native window. No screen reader testing and no manual review of every criterion yet.";

const AUTO = "Automated scan passed on all pages";

export const ACCESSIBILITY_REPORT: ReadonlyArray<AccessibilityCriterion> = [
  { id: "1.1.1", name: "Non-text Content", level: "A", result: "passed_checks", evidence: `${AUTO} (images, controls and SVGs have text alternatives). Quality of alt text not manually reviewed.` },
  { id: "1.2.1", name: "Audio-only and Video-only (Prerecorded)", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.2.2", name: "Captions (Prerecorded)", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.2.3", name: "Audio Description or Media Alternative (Prerecorded)", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.2.4", name: "Captions (Live)", level: "AA", result: "not_applicable", evidence: "The website has no live audio or video." },
  { id: "1.2.5", name: "Audio Description (Prerecorded)", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.3.1", name: "Info and Relationships", level: "A", result: "passed_checks", evidence: `${AUTO} (headings, lists, tables, landmarks, form labels). One main landmark and one top-level heading per page.` },
  { id: "1.3.2", name: "Meaningful Sequence", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.3.3", name: "Sensory Characteristics", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.3.4", name: "Orientation", level: "AA", result: "passed_checks", evidence: `${AUTO}; pages work in portrait at 390px and landscape at 1280px.` },
  { id: "1.3.5", name: "Identify Input Purpose", level: "AA", result: "passed_checks", evidence: `${AUTO} (valid autocomplete values).` },
  { id: "1.4.1", name: "Use of Color", level: "A", result: "passed_checks", evidence: `${AUTO}. A link marked only by color on the Terms page was fixed.` },
  { id: "1.4.2", name: "Audio Control", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.4.3", name: "Contrast (Minimum)", level: "AA", result: "passed_checks", evidence: `${AUTO}, including desktop screens in dark and light themes. Low-contrast small text found by the scans (public pages, the signed-in header on phones, two sign-in screens and one desktop panel) was fixed on 2026-12-01.` },
  { id: "1.4.4", name: "Resize Text", level: "AA", result: "passed_checks", evidence: "Text enlarged to 200% on 99 web pages with no horizontal scrolling. Desktop app not checked." },
  { id: "1.4.5", name: "Images of Text", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.4.10", name: "Reflow", level: "AA", result: "passed_checks", evidence: "All public and signed-in web pages fit 320px wide without horizontal scrolling (one form field on Insights was fixed). Wide data tables scroll inside their own region, which WCAG allows. Desktop app not checked." },
  { id: "1.4.11", name: "Non-text Contrast", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "1.4.12", name: "Text Spacing", level: "AA", result: "passed_checks", evidence: "WCAG text spacing applied on 99 web pages: no horizontal overflow and no clipped text detected. Desktop app not checked." },
  { id: "1.4.13", name: "Content on Hover or Focus", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.1.1", name: "Keyboard", level: "A", result: "passed_checks", evidence: `${AUTO}, including scrollable code blocks reachable by keyboard (fixed on two guides). Navigation reached by Tab on five pages. Not every interactive demo was operated by keyboard.` },
  { id: "2.1.2", name: "No Keyboard Trap", level: "A", result: "passed_checks", evidence: "Focus kept moving through 40 Tab stops on each of 99 web pages. Desktop app not checked." },
  { id: "2.1.4", name: "Character Key Shortcuts", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.2.1", name: "Timing Adjustable", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.2.2", name: "Pause, Stop, Hide", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.3.1", name: "Three Flashes or Below Threshold", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.4.1", name: "Bypass Blocks", level: "A", result: "passed_checks", evidence: `${AUTO}; "Skip to content" is the first Tab stop on the five pages checked.` },
  { id: "2.4.2", name: "Page Titled", level: "A", result: "passed_checks", evidence: `${AUTO}; every page has a descriptive title.` },
  { id: "2.4.3", name: "Focus Order", level: "A", result: "passed_checks", evidence: "Tab order through the site header follows the visual order on the five pages checked. Page bodies not fully checked." },
  { id: "2.4.4", name: "Link Purpose (In Context)", level: "A", result: "passed_checks", evidence: `${AUTO} (every link has an accessible name).` },
  { id: "2.4.5", name: "Multiple Ways", level: "AA", result: "passed_checks", evidence: "Pages are reachable through the site menu, the footer and documentation search." },
  { id: "2.4.6", name: "Headings and Labels", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.4.7", name: "Focus Visible", level: "AA", result: "passed_checks", evidence: "A visible focus indicator appeared on the first 40 Tab stops of 99 web pages (a missing one on the Insights form was fixed). Desktop app not checked." },
  { id: "2.4.11", name: "Focus Not Obscured (Minimum)", level: "AA", result: "passed_checks", evidence: "No focused element among the first 40 Tab stops of 99 web pages was fully hidden by sticky headers or other content. Desktop app not checked." },
  { id: "2.5.1", name: "Pointer Gestures", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.5.2", name: "Pointer Cancellation", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.5.3", name: "Label in Name", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.5.4", name: "Motion Actuation", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.5.7", name: "Dragging Movements", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "2.5.8", name: "Target Size (Minimum)", level: "AA", result: "passed_checks", evidence: `${AUTO} (target size rule).` },
  { id: "3.1.1", name: "Language of Page", level: "A", result: "passed_checks", evidence: `${AUTO}; pages declare English.` },
  { id: "3.1.2", name: "Language of Parts", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.2.1", name: "On Focus", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.2.2", name: "On Input", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.2.3", name: "Consistent Navigation", level: "AA", result: "passed_checks", evidence: "The same header links appear in the same order on the five pages checked." },
  { id: "3.2.4", name: "Consistent Identification", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.2.6", name: "Consistent Help", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.3.1", name: "Error Identification", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.3.2", name: "Labels or Instructions", level: "A", result: "passed_checks", evidence: `${AUTO} (form fields have labels).` },
  { id: "3.3.3", name: "Error Suggestion", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.3.4", name: "Error Prevention (Legal, Financial, Data)", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.3.7", name: "Redundant Entry", level: "A", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "3.3.8", name: "Accessible Authentication (Minimum)", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
  { id: "4.1.2", name: "Name, Role, Value", level: "A", result: "passed_checks", evidence: `${AUTO} (buttons, ARIA roles and attributes).` },
  { id: "4.1.3", name: "Status Messages", level: "AA", result: "not_evaluated", evidence: "Not evaluated." },
];

const RESULT_LABEL: Record<AccessibilityResult, string> = {
  passed_checks: "Passed our checks",
  not_evaluated: "Not evaluated yet",
  not_applicable: "Not applicable",
};

export function accessibilityResultLabel(result: AccessibilityResult): string {
  return RESULT_LABEL[result];
}

export function accessibilityReportCounts(): Record<AccessibilityResult, number> {
  const counts: Record<AccessibilityResult, number> = { passed_checks: 0, not_evaluated: 0, not_applicable: 0 };
  for (const c of ACCESSIBILITY_REPORT) counts[c.result] += 1;
  return counts;
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function accessibilityReportCsv(): string {
  const header = ["WCAG 2.2 criterion", "Name", "Level", "Result", "Evidence", "Scope", "Basis"];
  const basis = `Self-evaluated ${ACCESSIBILITY_REPORT_LAST_REVIEWED}; not a third-party audit`;
  const rows = ACCESSIBILITY_REPORT.map((c) =>
    [c.id, c.name, c.level, accessibilityResultLabel(c.result), c.evidence, "Website, web app and desktop app screens", basis].map(cell).join(","),
  );
  return [header.map(cell).join(","), ...rows].join("\r\n") + "\r\n";
}
