import { splitReplyChoices } from "./replyChoices";

/**
 * Turns an Agent chat into Markdown for /export: a heading, then each
 * message under "You" or "V19". Tool results become short quoted notes,
 * messages the app sent on its own (such as "keep going") are left out,
 * and a reply's suggested choices are listed as plain options.
 */
export interface ExportTurn {
  role: "user" | "assistant" | "tool_result";
  content: string;
  createdAt?: string;
}

export function conversationMarkdown(title: string | null | undefined, turns: readonly ExportTurn[], hiddenUserTexts: ReadonlySet<string> = new Set()): string {
  const heading = (title ?? "").replace(/\s+/g, " ").trim() || "V19 Agent chat";
  const parts: string[] = [`# ${heading}`];
  for (const turn of turns) {
    const content = turn.content.replace(/\s+$/, "");
    if (!content.trim()) continue;
    if (turn.role === "user" && hiddenUserTexts.has(turn.content)) continue;
    const time = turn.createdAt && Number.isFinite(Date.parse(turn.createdAt)) ? ` · ${new Date(turn.createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
    if (turn.role === "tool_result") { parts.push(content.split("\n").map(line => `> ${line}`).join("\n")); continue; }
    if (turn.role === "assistant") {
      const { text, choices } = splitReplyChoices(content);
      parts.push(`## V19${time}\n\n${text}${choices.length ? `\n\nSuggested replies:\n${choices.map(choice => `- ${choice}`).join("\n")}` : ""}`);
      continue;
    }
    parts.push(`## You${time}\n\n${content}`);
  }
  return `${parts.join("\n\n")}\n`;
}
