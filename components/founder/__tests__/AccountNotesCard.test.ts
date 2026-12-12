import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountNotesCard } from "../AccountNotesCard";

const entry = { tags: ["design-partner"], notes: [{ id: "nabcdef12", at: "2026-12-12T10:00:00.000Z", by: "founder@example.test", text: "Renewal in March." }] };

describe("AccountNotesCard", () => {
  it("shows tags and notes with who and when, and a prominent Save note button", () => {
    const html = renderToStaticMarkup(createElement(AccountNotesCard, { organizationId: "org_abc123", initial: entry, version: 3 }));
    expect(html).toContain("design-partner");
    expect(html).toContain("Renewal in March.");
    expect(html).toContain("founder@example.test");
    expect(html).toContain("Save note");
    expect(html).toContain('aria-label="Remove tag design-partner"');
    expect(html).toContain("Only you see these");
  });

  it("is read-only and says so when the notes could not be read", () => {
    const html = renderToStaticMarkup(createElement(AccountNotesCard, { organizationId: "org_abc123", initial: { tags: [], notes: [] }, version: null }));
    expect(html).toContain("could not be read right now");
    expect(html).not.toContain("Save note");
    expect(html).not.toContain("Add tag");
  });
});
