import { describe, expect, it } from "vitest";
import { attachmentBlock, MAX_ATTACHMENT_BYTES, MAX_DRAFT_BYTES } from "../../desktop/src/lib/agentAttachments";

describe("desktop Agent attachments", () => {
  it("adds a text file as a fenced block the person can see", () => {
    const result = attachmentBlock("server.ts", "export const a = 1;\n");
    expect(result).toEqual({ ok: true, block: "Attached file: server.ts\n```ts\nexport const a = 1;\n```" });
  });

  it("uses a longer fence when the file already contains backticks", () => {
    const result = attachmentBlock("README.md", "```js\nx\n```");
    expect(result.ok && result.block.startsWith("Attached file: README.md\n````md\n")).toBe(true);
  });

  it("refuses secrets, binary files and oversized files", () => {
    expect(attachmentBlock(".env.production", "KEY=1").ok).toBe(false);
    expect(attachmentBlock("id_rsa", "x").ok).toBe(false);
    expect(attachmentBlock("logo.png", "\u0000PNG").ok).toBe(false);
    expect(attachmentBlock("big.log", "x".repeat(MAX_ATTACHMENT_BYTES + 1)).ok).toBe(false);
  });

  it("keeps the whole draft within the request limit", () => {
    const draft = "y".repeat(MAX_DRAFT_BYTES - 100);
    expect(attachmentBlock("small.txt", "z".repeat(200), draft).ok).toBe(false);
  });
});
