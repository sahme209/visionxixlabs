import { describe, expect, it } from "vitest";
import { buildOpenWater, owCloseUp, type OwEnvironment } from "../openWater";
import { renderOpenWater, type OwH } from "../openWaterRender";
import { slotFirstWarning } from "../../deployCalendar/calendarPresentation";
import type { UpcomingSlot } from "../../deployCalendar/calendarKernel";

const h: OwH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
const flat = (node: unknown): Node[] => (node && typeof node === "object" && "type" in (node as object) ? [node as Node, ...(node as Node).children.flatMap(flat)] : []);

const NOW = new Date("2026-12-09T14:40:00Z");
const FROM = new Date("2026-12-09T00:00:00Z");
const prod: OwEnvironment = { id: "prod", name: "Production", changeWindowRuleJson: null };

describe("open water: deploy calendar slots", () => {
  const scene = buildOpenWater({ environments: [prod], now: NOW, from: FROM, days: 7, width: 1000, timeZone: "UTC", booked: [
    { environmentId: "prod", at: "2026-12-10T13:00:00Z", until: "2026-12-10T15:00:00Z", label: "card-portal v3.2", id: "s1", by: "Dana Park", warn: "Overlaps Sam Lee." },
    { environmentId: "prod", at: "2026-12-09T14:00:00Z", until: "2026-12-09T15:00:00Z", label: "Running now", id: "s2" },
    { environmentId: "prod", at: "2026-12-09T09:00:00Z", until: "2026-12-09T10:00:00Z", label: "Over", id: "s3" },
  ] });
  const marks = scene.bands[0].marks;
  it("draws a slot as a bar from its start to its end, with who booked it and its warning", () => {
    const bar = marks.find((m) => m.id === "book:s1")!;
    expect(bar.x2! - bar.x).toBeCloseTo((2 / (7 * 24)) * (scene.x1 - scene.x0), 3);
    expect(bar.title).toContain("by Dana Park. Overlaps Sam Lee.");
    const close = owCloseUp(scene, "book:s1", NOW, "UTC")!;
    expect(close.title).toBe("card-portal v3.2 is booked for Production");
  });
  it("keeps a slot that is under way and drops one that is over", () => {
    expect(marks.map((m) => m.id).sort()).toEqual(["book:s1", "book:s2"]);
  });
  it("leads from a booked slot's close-up to the deploy calendar, and only from a booked slot", () => {
    let opened = 0;
    const act = (id: string, onOpenBooked?: () => void) => flat(renderOpenWater(h, scene, { selectedId: id, onSelect: () => undefined, closeUp: owCloseUp(scene, id, NOW, "UTC"), onOpenBooked })).find((n) => n.props.className === "cu-act");
    expect(act("book:s1")).toBeUndefined();
    const button = act("book:s1", () => { opened += 1; })!;
    expect(button.children).toEqual(["See it on the deploy calendar"]);
    (button.props.onClick as () => void)();
    expect(opened).toBe(1);
    const segment = scene.bands[0].segments[0].id;
    expect(act(segment, () => undefined)).toBeUndefined();
  });
  it("gives a slot that fits no warning", () => {
    expect(slotFirstWarning({ check: { verdict: "clear" } } as unknown as UpcomingSlot)).toBeUndefined();
  });
});
