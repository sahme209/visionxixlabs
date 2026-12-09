import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Toolbar rows keep one control height and one icon size, so the tops and the icon centre lines line up
// (Samir, 2026-12-09: "the attachment looks bigger than the other one and it's a little bit down").
// jsdom has no layout, so this guards the CSS and markup that hold the rows together; the rendered sweep
// measured every desktop tab at 1440 and 1180 px before and after.
const root = join(__dirname, "..", "..", "..");
const craft = readFileSync(join(root, "desktop/src/styles/craft.css"), "utf8");
const round105 = craft.slice(craft.indexOf("/* Round 105"));

describe("toolbar rows line up", () => {
  it("search fields are the same 32px as the selects and buttons beside them", () => {
    expect(round105).toMatch(/\.studio-tickets-controls > \.studio-ticket-search, \.studio-repository-toolbar > label\) \{[^}]*height: 32px;[^}]*padding-block: 0;/);
    expect(round105).toMatch(/\.studio-repository-select select, \.studio-repository-toolbar \.studio-repository-columns > summary\) \{[^}]*height: 32px;/);
  });

  it("the magnifier in a toolbar search is the same 14px as the row's other icons", () => {
    expect(round105).toMatch(/\.studio-ticket-search, \.studio-repository-toolbar > label\) > svg \{ width: 14px; height: 14px;/);
  });

  it("header actions use the shared button classes, not ad hoc padding that changes their height", () => {
    const bot = readFileSync(join(root, "desktop/src/views/AxiomBotView.tsx"), "utf8");
    const actions = bot.slice(bot.indexOf('className="studio-task-heading-actions"'));
    expect(actions.slice(0, actions.indexOf("</div>"))).not.toMatch(/className="[^"]*\bpy-1\.5\b/);
    expect(bot).toMatch(/className="btn-secondary" aria-describedby="bot-app-access-note">Connect apps/);
  });
});
