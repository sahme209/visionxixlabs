import { describe, expect, it } from "vitest";
import { conversationMarkdown } from "../../../desktop/src/lib/conversationMarkdown";

describe("conversationMarkdown", () => {
  it("writes a heading and each message under You or V19", () => {
    const md = conversationMarkdown("Fix  login", [
      { role: "user", content: "Why does login fail?", createdAt: "2026-12-06T09:05:00Z" },
      { role: "assistant", content: "The callback URL is wrong." },
    ]);
    expect(md).toBe("# Fix login\n\n## You · 2026-12-06 09:05 UTC\n\nWhy does login fail?\n\n## V19\n\nThe callback URL is wrong.\n");
  });

  it("quotes tool results, skips hidden app messages and lists choices", () => {
    const md = conversationMarkdown(null, [
      { role: "tool_result", content: "Read README.md\n2 files" },
      { role: "user", content: "Continue from where you stopped." },
      { role: "assistant", content: "Which one?\n```choices\n- Staging\n- Production\n```" },
      { role: "user", content: "   " },
    ], new Set(["Continue from where you stopped."]));
    expect(md).toBe("# V19 Agent chat\n\n> Read README.md\n> 2 files\n\n## V19\n\nWhich one?\n\nSuggested replies:\n- Staging\n- Production\n");
  });
});
