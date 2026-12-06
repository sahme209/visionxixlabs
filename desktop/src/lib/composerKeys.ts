/**
 * Small composer conveniences, as in the Claude app (pure parts).
 * - Typing a character anywhere in the Agent screen puts it in the message box.
 * - Arrow Up in an empty message box brings back the last request to edit and resend.
 */

type KeyLike = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing?: boolean; defaultPrevented?: boolean };

/** True when the element (or one around it) takes typing or keyboard choices itself. */
export function takesKeyboard(element: Element | null): boolean {
  if (!element) return false;
  if (element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"], [role="combobox"], [role="slider"], [role="tablist"], [aria-modal="true"]')) return true;
  return false;
}

/** Whether a key press anywhere on the Agent screen should move focus to the message box first. */
export function shouldTypeIntoComposer(event: KeyLike, focused: Element | null): boolean {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false;
  if ([...event.key].length !== 1 || event.key === " ") return false;
  return !takesKeyboard(focused);
}

/** The text of the most recent request the person sent, for Arrow Up in an empty box. */
export function lastSentRequest(turns: ReadonlyArray<{ role: string; content: string }>): string | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role === "user" && turn.content.trim()) return turn.content;
  }
  return null;
}
