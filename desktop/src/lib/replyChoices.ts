/**
 * Reply choices: the Agent may end a reply with a fenced block
 *
 *   ```choices
 *   - First option
 *   - Second option
 *   ```
 *
 * The app removes the block from the shown text and offers each line as a
 * button that sends that line as the person's next message. Only a block at
 * the very end of the reply counts, with 2 to 4 options of at most 120
 * characters each. Anything else is left in the text untouched.
 */
export const MAX_REPLY_CHOICES = 4;
export const MAX_REPLY_CHOICE_CHARS = 120;

const TRAILING_BLOCK = /\n?```choices[ \t]*\n([\s\S]*?)\n?```[ \t]*$/;

export function splitReplyChoices(text: string): { text: string; choices: string[] } {
  const trimmed = text.replace(/\s+$/, "");
  const match = TRAILING_BLOCK.exec(trimmed);
  if (!match) return { text, choices: [] };
  const lines = match[1].split("\n").map(line => line.trim()).filter(Boolean);
  const choices: string[] = [];
  for (const line of lines) {
    const option = line.replace(/^(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (!option || option.length > MAX_REPLY_CHOICE_CHARS || option.includes("```")) return { text, choices: [] };
    if (!choices.some(existing => existing.toLowerCase() === option.toLowerCase())) choices.push(option);
  }
  if (choices.length < 2 || choices.length > MAX_REPLY_CHOICES) return { text, choices: [] };
  return { text: trimmed.slice(0, match.index).replace(/\s+$/, ""), choices };
}
