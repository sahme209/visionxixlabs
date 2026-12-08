/**
 * What the page shows right now, for the V19 AI helper's prompt: the visible h1–h3 headings
 * outside the helper itself. Headings only, never form values or table contents.
 */
export function visibleHeadings(root: ParentNode = document): string[] {
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3"))) {
    if (el.closest(".v19-helper-panel, [aria-hidden='true'], [hidden]")) continue;
    const text = (el.textContent ?? "").trim();
    if (text) out.push(text);
    if (out.length >= 12) break;
  }
  return out;
}
