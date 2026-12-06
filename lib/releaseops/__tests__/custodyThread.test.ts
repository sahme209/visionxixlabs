import { describe, expect, it } from "vitest";
import { buildCustodyThread, ctCloseUp } from "@/lib/releaseops/custodyThread";
import { chainLinks, renderCustodyThread, type CtH } from "@/lib/releaseops/custodyThreadRender";
import { CT_PACK, CT_SOLO_PACK, CT_WAITING_PACK } from "./custodyThreadFixtures";

const build = (pack = CT_PACK, width = 1400) => buildCustodyThread({ pack, width, formatWhen: (d) => d.toISOString().slice(0, 16) });
// A minimal createElement: enough to read back what was drawn.
const h: CtH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
const flat = (node: unknown): Array<{ type: string; props: Record<string, unknown>; children: unknown[] }> => (node && typeof node === "object" && "type" in (node as object) ? [node as never, ...(node as { children: unknown[] }).children.flatMap(flat)] : []);

describe("custody thread scene", () => {
  it("gives each person one line, in the order they acted", () => {
    const scene = build();
    expect(scene.people.map((p) => [p.label, p.initials, p.role])).toEqual([
      ["maya.chen", "MC", "asked for the change"],
      ["omar.haddad", "OH", "approved Staging, Production"],
      ["priya.nair", "PN", "approved Production"],
    ]);
    expect(scene.verdict).toEqual({ people: 3, selfApproved: false, lockedSlots: 2, sealed: true });
  });

  it("draws the steps as recorded, left to right, ending in the seal", () => {
    const scene = build();
    expect(scene.steps.map((s) => s.id)).toEqual(["checked", "signed", "asked", "gate:Staging", "deployed:Staging", "gate:Production", "deployed:Production", "sealed"]);
    for (let i = 1; i < scene.steps.length; i += 1) expect(scene.steps[i].x).toBeGreaterThan(scene.steps[i - 1].x);
    expect(scene.steps.find((s) => s.id === "gate:Production")).toMatchObject({ tone: "ok", lines: ["2 of 2 keys", "release managers"] });
    expect(scene.steps.find((s) => s.id === "deployed:Production")!.lines).toContain("ticket CHG-2291");
    expect(scene.stoppedAtX).toBeNull();
  });

  it("locks the requester's slot at every gate and gives each approver a key", () => {
    const scene = build();
    const prod = scene.keys.filter((k) => k.stepId === "gate:Production");
    expect(prod.map((k) => [k.initials, k.kind])).toEqual([["MC", "locked"], ["OH", "approved"], ["PN", "approved"]]);
    expect(prod.find((k) => k.kind === "locked")!.title).toBe("maya.chen asked for it, so cannot approve it");
    // Each key sits on its owner's line.
    for (const k of scene.keys) expect(k.y).toBe(scene.people.find((p) => p.id === k.personId)!.y);
    expect(scene.openSlots).toEqual([]);
  });

  it("says a self-approval plainly instead of drawing a locked slot", () => {
    const scene = build(CT_SOLO_PACK);
    expect(scene.verdict).toMatchObject({ people: 1, selfApproved: true, lockedSlots: 0, sealed: false });
    expect(scene.people[0].role).toBe("asked and approved Production");
    expect(scene.keys.find((k) => k.stepId === "gate:Production")).toMatchObject({ kind: "self_approved" });
    expect(scene.seal).toBeNull();
    expect(scene.steps.at(-1)).toMatchObject({ title: "Not sealed yet", tone: "none" });
    expect(chainLinks(scene).map((l) => l.kind)).toEqual(["open"]);
  });

  it("leaves an empty slot for a missing key and stops the thread at that gate", () => {
    const scene = build(CT_WAITING_PACK);
    const gate = scene.steps.find((s) => s.id === "gate:Production")!;
    expect(gate).toMatchObject({ tone: "wait", lines: ["1 of 2 keys", "release managers"] });
    expect(scene.openSlots).toHaveLength(1);
    expect(scene.stoppedAtX).toBe(gate.x);
    expect(scene.steps.some((s) => s.id === "deployed:Production")).toBe(false);
  });

  it("draws only the seal the pack records, plus the open window when records are newer", () => {
    expect(chainLinks(build()).map((l) => [l.label, l.kind])).toEqual([["#410", "earlier"], ["#411", "earlier"], ["#412", "latest"]]);
    expect(chainLinks(build(CT_WAITING_PACK)).at(-1)).toMatchObject({ kind: "open" });
    expect(build().seal).toMatchObject({ sequence: 412, hashTail: "7be2", signed: true, covered: 14, notYetSealed: 0 });
  });

  it("widens instead of crowding when the window is narrow, and caps the people", () => {
    const narrow = build(CT_PACK, 760);
    expect(narrow.width).toBeGreaterThan(760);
    const crowd = { ...CT_PACK, approvals: [{ ...CT_PACK.approvals[1], requiredApprovals: 8, approvals: Array.from({ length: 8 }, (_, i) => ({ userId: `u${i}`, at: `2026-12-04T15:4${i}:00Z`, email: `p${i}@northwind.example` })) }] };
    const scene = build(crowd);
    expect(scene.people).toHaveLength(6);
    expect(scene.hiddenPeople).toBe(3);
  });
});

describe("custody thread drawing", () => {
  it("makes every step a keyboard button and describes the release for screen readers", () => {
    const scene = build();
    const picked: string[] = [];
    const nodes = flat(renderCustodyThread(h, scene, { selectedId: "gate:Production", onSelect: (id) => picked.push(id) }));
    const buttons = nodes.filter((n) => n.props.role === "button");
    expect(buttons).toHaveLength(scene.steps.length);
    (buttons[0].props.onKeyDown as (e: unknown) => void)({ key: "Enter", preventDefault() {} });
    expect(picked).toEqual(["checked"]);
    const svg = nodes.find((n) => n.type === "svg")!;
    expect(svg.props["aria-label"]).toBe("Release record: 3 people, nobody approved their own request, sealed in the audit chain");
    expect(nodes.some((n) => n.props.className === "ct-detail-state")).toBe(true);
  });
});

describe("custody thread close-up", () => {
  const NOW = new Date("2026-12-06T12:00:00Z");
  const open = (id: string, pack = CT_PACK) => ctCloseUp(build(pack), id, NOW, "UTC");

  it("has a close-up for every step on the thread", () => {
    const scene = build();
    for (const step of scene.steps) expect(ctCloseUp(scene, step.id, NOW, "UTC"), step.id).not.toBeNull();
    expect(ctCloseUp(scene, "nope", NOW)).toBeNull();
  });

  it("opens a gate key by key: who asked, who turned each key and when, to the second", () => {
    const c = open("gate:Production");
    expect(c?.title).toBe("Production gate · 2 of 2 keys");
    expect(c?.steps.map((s) => [s.time, s.gap, s.label, s.by])).toEqual([
      ["15:30:00", null, "Approval asked for", "maya.chen"],
      ["15:41:00", "+11 min", "Turned a key: approved", "omar.haddad"],
      ["15:58:00", "+17 min", "Turned a key: approved", "priya.nair"],
      ["16:02:00", "+4 min", "Approval used to deploy", null],
    ]);
    expect(c?.facts).toEqual([{ label: "Keys needed", value: "2" }, { label: "Who may approve", value: "release managers" }, { label: "State", value: "approved" }]);
  });

  it("names a self-approval for what it is", () => {
    const gate = build(CT_SOLO_PACK).steps.find((s) => s.kind === "gate");
    const c = open(gate?.id as string, CT_SOLO_PACK);
    expect(c?.steps.some((s) => s.label === "Approved their own request" && s.tone === "bad")).toBe(true);
  });

  it("opens checks one by one, the deploy from start to end, and the seal with its full hash", () => {
    expect(open("checked")?.steps.map((s) => [s.time, s.label])).toEqual([["14:03:00", "lint: passed"], ["14:05:00", "unit-tests: passed"], ["14:09:00", "integration-tests: passed"]]);
    expect(open("deployed:Production")?.steps.map((s) => [s.time, s.gap, s.label])).toEqual([["16:02:00", null, "Deploy started"], ["16:11:00", "+9 min", "Ended: deployed"]]);
    expect(open("deployed:Production")?.facts).toContainEqual({ label: "Ticket", value: "CHG-2291" });
    const seal = open("sealed");
    expect(seal?.facts.find((f) => f.label === "Seal hash")?.value).toHaveLength(64);
    expect(open("asked")?.facts).toContainEqual({ label: "Commit", value: CT_PACK.subject.commitSha, mono: true });
  });

  it("a gate still waiting says how many keys are missing, without a time", () => {
    const scene = build(CT_WAITING_PACK);
    const waiting = scene.steps.find((s) => s.kind === "gate" && s.tone === "wait");
    const c = ctCloseUp(scene, waiting?.id as string, NOW, "UTC");
    expect(c?.steps.at(-1)).toMatchObject({ state: "next", time: null });
    expect(c?.steps.at(-1)?.label).toMatch(/^Waiting for \d+ more keys?$/);
  });

  it("draws the close-up in place of the one-line summary", () => {
    const scene = build();
    const all = flat(renderCustodyThread(h, scene, { selectedId: "sealed", onSelect: () => undefined, closeUp: ctCloseUp(scene, "sealed", NOW, "UTC") }));
    expect(all.some((n) => n.props.className === "cu")).toBe(true);
    expect(all.some((n) => n.props.className === "ct-detail")).toBe(false);
  });
});
