import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { buildSwitchboard, SB_MAX_PER_SIDE, SB_PROVIDERS, SB_STATIONS, type SbConnection } from "@/lib/integrations/switchboard";
import { renderSwitchboard, type SbH } from "@/lib/integrations/switchboardRender";
import { SIGNAL_DESCRIPTORS, SIGNAL_PROVIDERS } from "@/lib/integrations/signals/signalProviders";

const ok = (provider: string): SbConnection => ({ provider, tone: "ok", state: "Connected" });
const h: SbH = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat().filter(Boolean) });
type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
const flat = (node: unknown): Node[] => (node && typeof node === "object" && "type" in (node as object) ? [node as Node, ...(node as Node).children.flatMap(flat)] : []);
const text = (node: Node): string => node.children.map((c) => (typeof c === "string" ? c : text(c as Node))).join("");

describe("switchboard providers", () => {
  it("places every read-only signal provider above the line under a name the page's own label starts with", () => {
    for (const id of SIGNAL_PROVIDERS) {
      expect(SB_PROVIDERS[id], id).toBeDefined();
      expect(SB_PROVIDERS[id].role, id).toBe("tells");
      expect(SIGNAL_DESCRIPTORS[id].label.startsWith(SB_PROVIDERS[id].name), id).toBe(true);
    }
    const stations = new Set(SB_STATIONS.map((s) => s.id));
    for (const p of Object.values(SB_PROVIDERS)) expect(stations.has(p.station)).toBe(true);
  });
});

describe("buildSwitchboard", () => {
  it("plugs each tool in at its step, above the line when it tells and below when V19 acts", () => {
    const scene = buildSwitchboard({ connections: [ok("github"), ok("slack"), ok("pagerduty"), ok("aws"), ok("circleci")] });
    const at = (key: string) => scene.plugs.find((p) => p.key === key)!;
    expect(scene.plugs.map((p) => p.key).sort()).toEqual(["aws:acts", "circleci:tells", "github:acts", "github:tells", "pagerduty:tells", "slack:acts"]);
    expect(at("github:tells").y).toBeLessThan(scene.spineY);
    expect(at("github:acts").y).toBeGreaterThan(scene.spineY);
    expect(at("github:tells").trunkX).toBe(scene.stations[0].x);
    expect(at("pagerduty:tells").trunkX).toBe(scene.stations[4].x);
    expect(scene.headline).toBe("5 tools plugged in");
    expect(scene.connected + scene.available).toBe(Object.keys(SB_PROVIDERS).length);
    expect(scene.stations.map((s) => s.available).reduce((a, b) => a + b, 0)).toBe(scene.available);
    for (const p of scene.plugs) { expect(p.y - 14).toBeGreaterThan(20); expect(p.y + 14).toBeLessThan(scene.height - 20); expect(p.x + p.width).toBeLessThanOrEqual(scene.width); }
  });
  it("puts trouble first and lists it in words", () => {
    const scene = buildSwitchboard({ connections: [ok("sentry"), { provider: "datadog", tone: "bad", state: "Revoked" }, { provider: "github", tone: "attention", state: "Check overdue" }] });
    const watch = scene.plugs.filter((p) => p.trunkX === scene.stations[4].x);
    expect(watch.map((p) => p.provider)).toEqual(["datadog", "sentry"]);
    expect(scene.attention).toEqual([{ provider: "datadog", name: "Datadog", tone: "bad", state: "Revoked" }, { provider: "github", name: "GitHub", tone: "attention", state: "Check overdue" }]);
    expect(scene.headline).toBe("3 tools plugged in, 2 need attention");
  });
  it("counts what is offered but not connected instead of drawing it, and ignores unknown or repeated rows", () => {
    const empty = buildSwitchboard({ connections: [] });
    expect(empty.plugs).toEqual([]);
    expect(empty.headline).toBe("Nothing is plugged in yet");
    expect(empty.stations.map((s) => s.available)).toEqual([2, 4, 3, 8, 18]);
    const scene = buildSwitchboard({ connections: [ok("github"), ok("github"), ok("made_up")] });
    expect(scene.connected).toBe(1);
    expect(scene.stations[0].available).toBe(1);
  });
  it("draws at most a fixed number of plugs per side and says how many more are plugged in", () => {
    const watch = Object.entries(SB_PROVIDERS).filter(([, p]) => p.station === "watch").map(([id]) => ok(id));
    const scene = buildSwitchboard({ connections: watch });
    expect(scene.plugs).toHaveLength(SB_MAX_PER_SIDE);
    expect(scene.stations[4].hiddenTells).toBe(watch.length - SB_MAX_PER_SIDE);
    const nodes = flat(renderSwitchboard(h, scene));
    expect(nodes.filter((n) => n.props.className === "sb-available").map(text)).toContain(`${watch.length - SB_MAX_PER_SIDE} more plugged in`);
  });
});

describe("renderSwitchboard", () => {
  it("draws a trunk per used side, a gate tick only where V19 acts, and says it all in the label", () => {
    const nodes = flat(renderSwitchboard(h, buildSwitchboard({ connections: [ok("github"), ok("pagerduty"), { provider: "datadog", tone: "bad", state: "Revoked" }] })));
    expect(nodes.filter((n) => n.props.className === "sb-trunk").map((n) => n.props["data-side"]).sort()).toEqual(["acts", "tells", "tells"]);
    expect(nodes.filter((n) => n.props.className === "sb-gate")).toHaveLength(1);
    expect(nodes.filter((n) => n.props.className === "sb-plug")).toHaveLength(4);
    expect(nodes.filter((n) => n.props.className === "sb-station").map(text)).toEqual(["Source", "Build and test", "Approve", "Deploy", "Watch"]);
    expect(String(nodes.find((n) => n.type === "svg")!.props["aria-label"])).toBe("3 tools plugged in, 1 needs attention. Source: GitHub. Build and test: nothing plugged in. Approve: nothing plugged in. Deploy: nothing plugged in. Watch: Datadog, PagerDuty.");
    expect(text(nodes.find((n) => n.props.className === "sb-attention")!)).toBe("Datadog Revoked. V19 is not receiving from it or acting in it until it is reconnected below.");
    expect(nodes.some((n) => typeof n.props.onClick === "function")).toBe(false);
  });
});
