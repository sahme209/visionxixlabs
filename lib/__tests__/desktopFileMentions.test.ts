import { describe, expect, it } from "vitest";
import { applyMention, mentionAt, rankMentionFiles } from "../../desktop/src/lib/fileMentions";

describe("composer @-mentions", () => {
  it("finds the @token at the caret only at a word start", () => {
    expect(mentionAt("fix @src/ap", 11)).toEqual({ start: 4, end: 11, query: "src/ap" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(mentionAt("mail me@example.com", 19)).toBeNull();
    expect(mentionAt("no mention here", 5)).toBeNull();
  });
  it("ranks file-name prefix matches first and shorter paths on ties", () => {
    const files = ["src/lib/app.ts", "src/app.ts", "docs/mapping.md", "src/zapper.ts", "README.md"];
    expect(rankMentionFiles(files, "app")).toEqual(["src/app.ts", "src/lib/app.ts", "src/zapper.ts", "docs/mapping.md"]);
    expect(rankMentionFiles(files, "readme")).toEqual(["README.md"]);
    expect(rankMentionFiles(files, "", 2)).toHaveLength(2);
  });
  it("inserts the chosen path with one trailing space", () => {
    const text = "explain @sr please";
    const mention = mentionAt(text, 11)!;
    expect(applyMention(text, mention, "src/app.ts")).toEqual({ text: "explain @src/app.ts please", caret: 20 });
  });
});
