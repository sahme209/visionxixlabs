import { describe, expect, it } from "vitest";
import { buildGravity, gravityDepth, waitedLabel, waitedMinutes, GV_MAX_DOTS_PER_SECTOR } from "@/lib/needsYou/gravity";
import { renderGravity, type GvH } from "@/lib/needsYou/gravityRender";
import { REVIEW_WAIT_SECTORS, reviewWaitHref } from "@/lib/cockpit/reviewWaitSectors";
import { GV_DESKTOP_SECTORS, gravityFixture } from "./gravityFixtures";

const NOW = new Date("2026-12-06T12:00:00Z");
const h: GvH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
const flat = (node: unknown): Node[] => (node && typeof node === "object" && "type" in (node as object) ? [node as Node, ...(node as Node).children.flatMap(flat)] : []);
const text = (node: Node): string => node.children.map((c) => (typeof c === "string" ? c : flat(c).length ? text(c as Node) : "")).join("");
const build = (over: Partial<Parameters<typeof buildGravity>[0]> = {}) => buildGravity({ sectors: GV_DESKTOP_SECTORS, items: gravityFixture(NOW), now: NOW, ...over });

describe("gravity depth and wait words", () => {
  it("falls from the edge at two minutes to the centre at a day, on a log scale", () => {
    expect(gravityDepth(0)).toBe(0);
    expect(gravityDepth(2)).toBe(0);
    expect(gravityDepth(24 * 60)).toBe(1);
    expect(gravityDepth(10 * 24 * 60)).toBe(1);
    expect(gravityDepth(60)).toBeGreaterThan(0.45);
    expect(gravityDepth(60)).toBeLessThan(gravityDepth(360));
    expect(gravityDepth(null)).toBe(0);
  });
  it("says a wait in short plain words", () => {
    expect([0.4, 4, 115, 370, 600, 1140, 3 * 24 * 60].map(waitedLabel)).toEqual(["Just now", "4 m", "1 h 55 m", "6 h 10 m", "10 h", "19 h", "3 d"]);
    expect(waitedLabel(null)).toBe("Time unknown");
    expect(waitedMinutes("not a date", NOW)).toBeNull();
    expect(waitedMinutes(new Date(NOW.getTime() + 60_000).toISOString(), NOW)).toBe(0);
  });
});

describe("buildGravity", () => {
  it("orders rows longest wait first and puts the longest nearest the centre", () => {
    const scene = build();
    expect(scene.rows.map((r) => r.id)).toEqual(["change:1", "approval:1", "ticket:1", "run:1", "gateway:1", "change:2", "change:3"]);
    expect(scene.rows.map((r) => r.age)).toEqual(["19 h", "6 h 10 m", "3 h 40 m", "1 h 55 m", "48 m", "22 m", "4 m"]);
    expect(scene.headline).toBe("7 things are stopped until someone acts");
    expect(scene.longest).toBe("19 h");
    const distance = (id: string) => { const d = scene.dots.find((dot) => dot.id === id)!; return Math.hypot(d.x - scene.cx, d.y - scene.cy); };
    const byRank = scene.rows.map((r) => distance(r.id));
    expect(byRank).toEqual([...byRank].sort((a, b) => a - b));
    expect(scene.dots.filter((d) => d.first).map((d) => d.id)).toEqual(["change:1"]);
    for (const d of scene.dots) expect(distance(d.id)).toBeGreaterThan(scene.core);
  });
  it("keeps each kind in its own corner and counts it", () => {
    const scene = build();
    expect(scene.sectors.map((s) => [s.id, s.count])).toEqual([["approval", 2], ["failed_run", 1], ["ticket", 1], ["change", 3]]);
    for (const dot of scene.dots) {
      const sector = scene.sectors.find((s) => s.id === dot.sector)!;
      let angle = Math.atan2(dot.y - scene.cy, dot.x - scene.cx);
      while (angle < sector.a0) angle += 2 * Math.PI;
      expect(angle).toBeLessThan(sector.a1);
    }
  });
  it("marks a part that could not be read as unknown, never as empty", () => {
    const scene = build({ unread: ["ticket"] });
    expect(scene.sectors.find((s) => s.id === "ticket")!.count).toBeNull();
    expect(scene.rows.some((r) => r.sector === "ticket")).toBe(false);
    expect(scene.total).toBe(6);
    expect(scene.unreadNote).toBe("Couldn't read your tickets. That part is not empty; it is unknown.");
    expect(build().unreadNote).toBeNull();
  });
  it("leaves a thing with no known start on the edge and last, and ignores unknown kinds", () => {
    const scene = build({ items: [...gravityFixture(NOW), { id: "approval:x", sector: "approval", title: "No time" }, { id: "other:1", sector: "other", title: "Not ours" }] });
    expect(scene.rows.at(-1)).toMatchObject({ id: "approval:x", age: "Time unknown" });
    const dot = scene.dots.find((d) => d.id === "approval:x")!;
    expect(Math.hypot(dot.x - scene.cx, dot.y - scene.cy)).toBeCloseTo(scene.radius, 5);
    expect(scene.rows.some((r) => r.id === "other:1")).toBe(false);
  });
  it("draws at most a fixed number of dots per part but still counts and lists every one", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `change:${String(i).padStart(2, "0")}`, sector: "change", title: `Change ${i}`, since: new Date(NOW.getTime() - (i + 1) * 60_000).toISOString() }));
    const scene = build({ items: many });
    expect(scene.dots).toHaveLength(GV_MAX_DOTS_PER_SECTOR);
    expect(scene.sectors.find((s) => s.id === "change")!.count).toBe(30);
    expect(scene.rows).toHaveLength(30);
    expect(scene.dots.map((d) => d.rank).sort((a, b) => a - b)).toEqual(Array.from({ length: GV_MAX_DOTS_PER_SECTOR }, (_, i) => i + 1));
  });
  it("says so when nothing is waiting", () => {
    const scene = build({ items: [] });
    expect(scene).toMatchObject({ total: 0, headline: "Nothing is waiting", longest: null });
    expect(build({ items: gravityFixture(NOW).slice(0, 1) }).headline).toBe("1 thing is stopped until someone acts");
  });
});

describe("renderGravity", () => {
  it("draws one dot and one trail per thing, numbers the first five, and opens the exact row", () => {
    const opened: string[] = [];
    const nodes = flat(renderGravity(h, build(), { centreLabel: "need you", onOpen: (id) => opened.push(id) }));
    expect(nodes.filter((n) => n.props.className === "gv-dot")).toHaveLength(7);
    expect(nodes.filter((n) => n.props.className === "gv-trail")).toHaveLength(7);
    expect(nodes.filter((n) => n.props.className === "gv-rank").map(text)).toEqual(expect.arrayContaining(["1", "2", "3", "4", "5"]));
    expect(nodes.filter((n) => n.props.className === "gv-halo")).toHaveLength(1);
    const rows = nodes.filter((n) => n.type === "button");
    expect(rows).toHaveLength(6);
    (rows[3].props.onClick as () => void)();
    expect(opened).toEqual(["run:1"]);
    expect(nodes.find((n) => n.props.className === "gv-more") && text(nodes.find((n) => n.props.className === "gv-more")!)).toBe("and 1 more, all newer than these");
    const svg = nodes.find((n) => n.type === "svg")!;
    expect(svg.props["aria-label"]).toBe("7 things are stopped until someone acts. Longest wait 19 h. Approvals: 2, Failed deploys: 1, Your tickets: 1, Unapproved changes: 3.");
  });
  it("uses links in the cockpit and shows an unread part in words", () => {
    const items = [{ id: "gatewayRequests:1", sector: "gatewayRequests", title: "Codex asks to restart api", since: new Date(NOW.getTime() - 3_600_000).toISOString() }, { id: "policyChanges:1", sector: "policyChanges", title: "A policy change waits for a second admin", since: new Date(NOW.getTime() - 600_000).toISOString() }];
    const nodes = flat(renderGravity(h, buildGravity({ sectors: REVIEW_WAIT_SECTORS, items, unread: ["agentActions"], now: NOW }), { centreLabel: "to review", hrefFor: reviewWaitHref }));
    expect(nodes.filter((n) => n.type === "a").map((n) => n.props.href)).toEqual(["/control/agent-gateway", "/control/governance"]);
    expect(nodes.filter((n) => n.props.className === "gv-unread")).toHaveLength(1);
    expect(nodes.filter((n) => n.props.className === "gv-sector-count").map(text)).toEqual(["0", "Couldn't read", "1", "1"]);
    expect(nodes.filter((n) => n.type === "button")).toHaveLength(0);
  });
});

describe("gravity close-up", () => {
  it("opens one waiting thing to the second: when it started, its place in line and the wait so far", async () => {
    const { gvCloseUp } = await import("@/lib/needsYou/gravity");
    const items = gravityFixture(NOW).map((item) => (item.id === "approval:1" ? { ...item, by: "M. Ortiz", expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(), facts: [{ label: "Commit", value: "4f2a9c01d3e7", mono: true }] } : item));
    const scene = build({ items });
    const cu = gvCloseUp(scene, "approval:1", NOW, "UTC")!;
    expect(cu).toMatchObject({ title: "Approve a deploy of acme/payments-api", kicker: "Approvals", tone: "wait" });
    expect(cu.steps.map((s) => [s.time, s.label, s.state, s.by])).toEqual([["05:50:00", "Started waiting", "now", "M. Ortiz"], ["13:00:00", "Expires if nobody decides", "next", "V19, by itself"]]);
    expect(cu.facts).toEqual(expect.arrayContaining([{ label: "Waited so far", value: "6 h 10 min" }, { label: "Place in line", value: "2 of 7, longest wait first" }, { label: "Commit", value: "4f2a9c01d3e7", mono: true }]));
    const plain = gvCloseUp(scene, "change:1", NOW, "UTC")!;
    expect(plain.tone).toBe("bad");
    expect(plain.steps.map((s) => [s.label, s.state, s.time])).toEqual([["Started waiting", "now", "17:00:00"], ["Someone acts on it", "next", null]]);
    expect(gvCloseUp(scene, "nope", NOW)).toBeNull();
  });
  it("says when no start was recorded rather than guessing one", async () => {
    const { gvCloseUp } = await import("@/lib/needsYou/gravity");
    const cu = gvCloseUp(build({ items: [{ id: "t", sector: "ticket", title: "No start time" }] }), "t", NOW, "UTC")!;
    expect(cu.steps[0]).toMatchObject({ label: "Started waiting", state: "missing", time: null });
    expect(cu.facts.find((f) => f.label === "Waiting since")?.value).toBe("Not recorded");
    expect(cu.facts.some((f) => f.label === "Waited so far")).toBe(false);
  });
  it("makes each dot a button that opens its close-up and offers to open the thing itself", () => {
    const scene = build();
    const still = flat(renderGravity(h, scene, { centreLabel: "need you" }));
    expect(still.some((n) => n.props.role === "button")).toBe(false);
    expect(still.find((n) => n.type === "svg")!.props.role).toBe("img");
    const picks: Array<string | null> = []; const opened: string[] = [];
    const nodes = flat(renderGravity(h, scene, { centreLabel: "need you", selectedId: "change:1", onSelect: (id) => picks.push(id), onOpen: (id) => opened.push(id), closeUp: null }));
    const buttons = nodes.filter((n) => n.type === "g" && n.props.role === "button");
    expect(buttons).toHaveLength(scene.dots.length);
    expect(nodes.find((n) => n.type === "svg")!.props.role).toBe("group");
    const first = buttons.find((b) => b.props["aria-pressed"] === true)!;
    expect(first.props["aria-label"]).toBe("dana.k changed sg-0a41 inbound rule, waiting 19 h. Open the close-up.");
    (first.props.onClick as () => void)();
    expect(picks).toEqual([null]);
    expect(nodes.some((n) => n.props.className === "cu-hint")).toBe(true);
  });
  it("names the close-up's button after what opening does: the thing's own words, else its kind's, else Open it", async () => {
    const { gvCloseUp, GV_OPEN } = await import("@/lib/needsYou/gravity");
    const sectors = [{ id: "a", label: "Approvals", tone: "wait" as const, action: "Decide this approval" }, { id: "b", label: "Other", tone: "run" as const }];
    const scene = buildGravity({ sectors, now: NOW, items: [
      { id: "a1", sector: "a", title: "Kind's words", since: "2026-12-06T11:00:00Z" },
      { id: "a2", sector: "a", title: "Own words", since: "2026-12-06T10:00:00Z", action: "Open the failed run" },
      { id: "b1", sector: "b", title: "No words", since: "2026-12-06T09:00:00Z" },
    ] });
    expect([scene.details.a1.action, scene.details.a2.action, scene.details.b1.action]).toEqual(["Decide this approval", "Open the failed run", GV_OPEN]);
    const opened: string[] = [];
    const label = (id: string) => { const act = flat(renderGravity(h, scene, { centreLabel: "need you", selectedId: id, onSelect: () => undefined, onOpen: (x) => opened.push(x), closeUp: gvCloseUp(scene, id, NOW, "UTC") })).find((n) => n.props.className === "cu-act")!; (act.props.onClick as () => void)(); return text(act); };
    expect([label("a1"), label("a2"), label("b1")]).toEqual(["Decide this approval", "Open the failed run", "Open it"]);
    expect(opened).toEqual(["a1", "a2", "b1"]);
    expect(REVIEW_WAIT_SECTORS.every((s) => typeof s.action === "string" && s.action.length > 0)).toBe(true);
  });
});
