import { describe, expect, it } from "vitest";
import { buildRecovery, rcCloseUp } from "../recovery";
import { RC_DATA, RC_NOW } from "./recoveryFixtures";
import { renderRecovery } from "../recoveryRender";

type Node = { type: string; props: Record<string, unknown> | null; children: unknown[] };
const h = (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props, children });
const buttons = (node: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(node)) node.forEach((n) => buttons(n, out));
  else if (node && typeof node === "object") { const n = node as Node; if (n.type === "button") out.push(n); buttons(n.children, out); }
  return out;
};
const actionOf = (id: string, onWork?: (id: string) => void) => { const s = scene(); return buttons(renderRecovery(h, s, { selectedId: id, onSelect: () => {}, closeUp: rcCloseUp(s, id, RC_NOW, "UTC"), onOpen: () => {}, onWork })).find((b) => b.props?.className === "cu-act")!; };

const scene = (data = RC_DATA) => buildRecovery({ data, now: RC_NOW, width: 1200 });

describe("Recovery", () => {
  it("leads with what still hurts", () => {
    const s = scene();
    expect(s.headline).toBe("1 incident is still hurting");
    expect(s.sub).toBe("It has been open for 37 min 50 s. Incidents here were typically mitigated in 1 h 12 min 30 s.");
    expect(s.rows.map((r) => r.id)).toEqual(["inc_01", "inc_02", "inc_03", "inc_04", "inc_05", "inc_06"]);
    expect(s.rows.map((r) => r.state)).toEqual(["hurting", "mitigated", "closed", "closed", "closed", "closed"]);
  });

  it("starts every line at the same place and makes longer times reach further", () => {
    const s = scene();
    const by = Object.fromEntries(s.rows.map((r) => [r.id, r]));
    expect(by.inc_05!.xHurt).toBeLessThan(by.inc_03!.xHurt);
    expect(by.inc_03!.xHurt).toBeLessThan(by.inc_02!.xHurt);
    expect(by.inc_03!.xEnd).toBeGreaterThan(by.inc_03!.xHurt);
    for (const r of s.rows) { expect(r.xHurt).toBeGreaterThanOrEqual(s.railX0); expect(r.xEnd).toBeLessThanOrEqual(s.railX1); }
  });

  it("keeps a hurting incident red to its end and growing", () => {
    const r = scene().rows[0]!;
    expect(r.xEnd).toBe(r.xHurt);
    expect(r).toMatchObject({ live: true, tone: "bad", note: "Open for 37 min 50 s", critical: true });
    expect(r.updates).toHaveLength(2);
  });

  it("draws an incident closed without a mitigation as red all the way", () => {
    const r = scene().rows.find((x) => x.id === "inc_04")!;
    expect(r.xEnd).toBe(r.xHurt);
    expect(r.note).toBe("Resolved in 8 h 30 min");
  });

  it("marks the typical time to mitigate only with three or more", () => {
    expect(scene().typical?.label).toBe("typical 1 h 12 min 30 s");
    const few = scene({ ...RC_DATA, incidents: RC_DATA.incidents.slice(0, 3) });
    expect(few.typical).toBeNull();
  });

  it("leaves out closed incidents older than the window and has an honest empty state", () => {
    expect(scene().rows.some((r) => r.id === "inc_07")).toBe(false);
    const empty = scene({ ...RC_DATA, incidents: [] });
    expect(empty.headline).toBe("No incident is open");
    expect(empty.sub).toBe("No incidents were reported in the last 30 days.");
  });

  it("says when nothing hurts but something is not closed", () => {
    const s = scene({ ...RC_DATA, incidents: RC_DATA.incidents.slice(1) });
    expect(s.headline).toBe("Nothing is hurting; 1 mitigated incident is not closed yet");
  });

  it("opens one incident to the second", () => {
    const c = rcCloseUp(scene(), "inc_01", RC_NOW, "UTC")!;
    expect(c.steps.map((x) => [x.time, x.label, x.state])).toEqual([
      ["14:22:10", "Reported", "done"],
      ["14:24:02", "Owner set: M. Ortiz", "done"],
      ["14:31:40", "Update written", "done"],
      ["14:52:05", "Update written", "now"],
      [null, "Someone mitigates it", "next"],
    ]);
    expect(c.steps[1]!.gap).toBe("+1 min 52 s");
    expect(c.facts.find((f) => f.label === "Hurting for")?.value).toBe("37 min 50 s");
    expect(c.tone).toBe("bad");
  });

  it("gives a closed incident both of its times", () => {
    const c = rcCloseUp(scene(), "inc_03", RC_NOW, "UTC")!;
    expect(c.facts.find((f) => f.label === "Time to mitigate")?.value).toBe("38 min 20 s");
    expect(c.facts.find((f) => f.label === "Time to resolve")?.value).toBe("18 h 58 min");
    expect(c.steps.at(-1)).toMatchObject({ label: "Resolved", by: "Sam Lee" });
    expect(rcCloseUp(scene(), "nope", RC_NOW)).toBeNull();
  });

  it("puts the next step in the close-up: work on an incident that is not closed, read the release of one that is", () => {
    const worked: string[] = [];
    const open = actionOf("inc_01", (id) => worked.push(id));
    expect(open.children).toEqual(["Work on this incident"]);
    (open.props!.onClick as () => void)();
    expect(worked).toEqual(["inc_01"]);
    expect(actionOf("inc_02", () => {}).children).toEqual(["Work on this incident"]);
    expect(actionOf("inc_03", () => {}).children).toEqual(["Open its release"]);
    // When the incident's actions are not on the page, the close-up still leads to its release.
    expect(actionOf("inc_01").children).toEqual(["Open its release"]);
  });

  it("does not point to a list below when the list is elsewhere: the older-incidents line offers it instead", () => {
    const s = { ...scene(), hidden: 7 };
    const text = (node: unknown): string => Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" ? text((node as Node).children) : typeof node === "string" ? node : "";
    const more = (opts: Parameters<typeof renderRecovery>[2]) => ((renderRecovery(h, s, opts) as Node).children as Node[]).find((c) => c?.props?.className === "rc-more")!;
    expect(text(more({}))).toBe("7 older incidents are in the list below.");
    let shown = 0;
    const desktop = more({ onShowAll: () => { shown += 1; } });
    expect(text(desktop)).toBe("7 older incidents are not drawn here. Open the ticket list");
    (buttons(desktop)[0].props!.onClick as () => void)();
    expect(shown).toBe(1);
  });

  it("can name the close-up's open action for where it leads", () => {
    const s = scene();
    const act = buttons(renderRecovery(h, s, { selectedId: "inc_03", onSelect: () => {}, closeUp: rcCloseUp(s, "inc_03", RC_NOW, "UTC"), onOpen: () => {}, openLabel: "Open this incident" })).find((b) => b.props?.className === "cu-act")!;
    expect(act.children).toEqual(["Open this incident"]);
  });
});
