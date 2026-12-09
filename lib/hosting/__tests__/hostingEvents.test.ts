import { describe, expect, it } from "vitest";
import { MAX_EVENT_BYTES, parseEventBeacon, propProblem, summarizeEvents, trackExample } from "@/lib/hosting/hostingEvents";

const beacon = (extra: Record<string, unknown> = {}) => JSON.stringify({ a: "app_1", p: "/pricing?x=1", d: "d", e: "Signup", x: { plan: "pro" }, ...extra });

describe("parseEventBeacon", () => {
  it("reads a well-formed event", () => {
    expect(parseEventBeacon(beacon())).toEqual({ appId: "app_1", path: "/pricing", device: "desktop", name: "Signup", props: { plan: "pro" }, dropped: 0 });
  });
  it("groups ids in the path like Speed Insights", () => {
    expect(parseEventBeacon(beacon({ p: "/orders/12345" }))?.path).toBe("/orders/:id");
  });
  it("reads mobile and tidies the name", () => {
    const b = parseEventBeacon(beacon({ d: "m", e: "  Added   to cart " }));
    expect(b?.device).toBe("mobile");
    expect(b?.name).toBe("Added to cart");
  });
  it("refuses bad app ids, names, paths, JSON and oversized bodies", () => {
    expect(parseEventBeacon(beacon({ a: "../x" }))).toBeNull();
    expect(parseEventBeacon(beacon({ e: "" }))).toBeNull();
    expect(parseEventBeacon(beacon({ e: "x".repeat(65) }))).toBeNull();
    expect(parseEventBeacon(beacon({ e: "<script>" }))).toBeNull();
    expect(parseEventBeacon(beacon({ e: 5 }))).toBeNull();
    expect(parseEventBeacon(beacon({ p: "https://evil.test/" }))).toBeNull();
    expect(parseEventBeacon("{")).toBeNull();
    expect(parseEventBeacon("[]")).toBeNull();
    expect(parseEventBeacon(" ".repeat(MAX_EVENT_BYTES + 1))).toBeNull();
  });
  it("keeps names in other languages", () => {
    expect(parseEventBeacon(beacon({ e: "Inscription réussie" }))?.name).toBe("Inscription réussie");
  });
  it("keeps strings, numbers and booleans and drops everything else", () => {
    const b = parseEventBeacon(beacon({ x: { plan: " pro ", seats: 3, trial: true, nested: { a: 1 }, list: [1], nan: null, "1bad": "x", long: "y".repeat(101), empty: " " } }));
    expect(b?.props).toEqual({ plan: "pro", seats: 3, trial: true });
    expect(b?.dropped).toBe(6);
  });
  it("keeps at most 8 properties", () => {
    const x: Record<string, number> = {};
    for (let i = 0; i < 12; i++) x[`k${i}`] = i;
    const b = parseEventBeacon(beacon({ x }));
    expect(Object.keys(b!.props)).toHaveLength(8);
    expect(b?.dropped).toBe(4);
  });
  it("treats a missing or odd props value as no properties", () => {
    expect(parseEventBeacon(beacon({ x: undefined }))?.props).toEqual({});
    expect(parseEventBeacon(beacon({ x: [1, 2] }))?.props).toEqual({});
  });
});

describe("propProblem: personal data is dropped", () => {
  it("drops emails, long digit runs and credentials", () => {
    expect(propProblem("contact", "dana@example.test")).toBe("personal");
    expect(propProblem("phone", "+1 404 555 0199")).toBe("personal");
    expect(propProblem("card", "4111 1111 1111 1111")).toBe("personal");
    expect(propProblem("ref", "ghp_abcdefghijklmnopqrstuvwxyz0123")).toBe("personal");
  });
  it("drops keys named like a credential whatever the value", () => {
    expect(propProblem("password", "x")).toBe("personal");
    expect(propProblem("apiToken", "x")).toBe("personal");
    expect(propProblem("secret", true)).toBe("personal");
  });
  it("keeps ordinary values", () => {
    expect(propProblem("plan", "pro")).toBeNull();
    expect(propProblem("order_total", 129.5)).toBeNull();
    expect(propProblem("year", "2026")).toBeNull();
    expect(propProblem("count", Infinity)).toBe("value");
  });
});

describe("summarizeEvents", () => {
  const rows = [
    { name: "Signup", path: "/", props: { plan: "pro" } },
    { name: "Signup", path: "/", props: { plan: "free" } },
    { name: "Signup", path: "/pricing", props: { plan: "pro", seats: 3 } },
    { name: "Checkout", path: "/cart", props: {} },
  ];
  it("groups by name, most counted first, with pages and property values", () => {
    const s = summarizeEvents(rows, [{ name: "Signup", count: 2 }]);
    expect(s.total).toBe(4);
    expect(s.names).toBe(2);
    expect(s.events.map((e) => e.name)).toEqual(["Signup", "Checkout"]);
    const signup = s.events[0]!;
    expect(signup.count).toBe(3);
    expect(signup.change).toBe(50);
    expect(signup.pages).toEqual([{ name: "/", count: 2 }, { name: "/pricing", count: 1 }]);
    expect(signup.properties).toEqual([
      { key: "plan", values: [{ name: "pro", count: 2 }, { name: "free", count: 1 }], other: 0 },
      { key: "seats", values: [{ name: "3", count: 1 }], other: 0 },
    ]);
    expect(s.events[1]!.change).toBeNull();
    expect(s.headline).toBe("4 events across 2 names. Most counted: Signup (3).");
  });
  it("counts values past the top 5 as other", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: "Pick", path: "/", props: { color: `c${i}` } }));
    const s = summarizeEvents(many, []);
    expect(s.events[0]!.properties[0]!.values).toHaveLength(5);
    expect(s.events[0]!.properties[0]!.other).toBe(3);
  });
  it("shows at most 20 names", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ name: `E${i}`, path: "/", props: {} }));
    const s = summarizeEvents(many, []);
    expect(s.events).toHaveLength(20);
    expect(s.names).toBe(25);
  });
  it("says when there is nothing yet", () => {
    const s = summarizeEvents([], []);
    expect(s.total).toBe(0);
    expect(s.headline).toMatch(/No custom events yet/);
  });
  it("ignores stored props that aren't an object", () => {
    expect(summarizeEvents([{ name: "X", path: "/", props: null }], []).events[0]!.properties).toEqual([]);
  });
  it("offers a copyable example call", () => {
    expect(trackExample()).toBe('window.v19?.track("Signup", { plan: "pro" })');
  });
});
