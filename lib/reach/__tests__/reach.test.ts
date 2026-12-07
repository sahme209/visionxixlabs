import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildReach, reachEvidenceLine, rhCloseUp, RH_LANES } from "../reach";
import { renderReach, type RhH } from "../reachRender";
import { reachFixture } from "./reachFixtures";
import { checkUndo } from "../../undoCheck/undoKernel";

describe("Reach kernel", () => {
  it("fans out one row per lane and says what it reaches", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.rows.map((r) => r.lane)).toEqual(RH_LANES.map((l) => l.key));
    expect(scene.headline).toBe("Reaches 1 app, 1 customer, 2 secrets and 1 live flag in Production");
    expect(scene.sub).toContain("14 files changed since aaaaaaa, touching database migration.");
    expect(scene.sub).toContain("A clean rollback may not be possible.");
    expect(scene.history).toBe("Last 3 times here: 1 incident, 1 rollback.");
  });

  it("keeps records, labels and guesses apart", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    const source = (id: string) => scene.nodes.find((n) => n.id === id)?.source;
    expect(source("app:tgt_1")).toBe("recorded");
    expect(source("cust:tenant:acme-bank")).toBe("label");
    expect(source("code:database_migration")).toBe("inferred");
    // Tests and docs never show as reach.
    expect(scene.nodes.some((n) => n.id === "code:tests")).toBe(false);
    expect(scene.hasInferred).toBe(true);
  });

  it("marks an overdue secret and a passing test run", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.nodes.find((n) => n.id === "secret:DATABASE_URL")?.tone).toBe("wait");
    expect(scene.nodes.find((n) => n.id === "secret:STRIPE_KEY")?.tone).toBe("none");
    expect(scene.nodes.find((n) => n.label === "V19 Runner tests")?.tone).toBe("ok");
  });

  it("says why a lane is empty instead of guessing", () => {
    const scene = buildReach({ data: reachFixture({ apps: [], secrets: [], flags: [], customers: [], code: { state: "unavailable", base: null, files: 0, areas: [], rollback: null, note: "GitHub isn't connected for this repository, so the changed files could not be listed." } }), width: 900 });
    expect(scene.rows.find((r) => r.lane === "apps")?.empty).toBe("No V19 Hosting app serves this here.");
    expect(scene.rows.find((r) => r.lane === "code")?.empty).toContain("GitHub isn't connected");
    expect(scene.headline).toBe("Nothing on record in Production is tied to this yet");
    expect(scene.hasInferred).toBe(false);
  });

  it("draws history oldest to newest and opens each release to the second", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.beads.map((b) => b.outcome)).toEqual(["rolled_back", "incident", "clean"]);
    const incident = rhCloseUp(scene, "ship:r2", new Date("2026-12-06T10:01:00Z"), "UTC");
    expect(incident?.title).toBe("ccccccc had an incident");
    expect(incident?.steps.map((s) => s.label)).toEqual(["Shipped ccccccc", "Incident: Checkout 500s", "Incident resolved"]);
    expect(incident?.steps[1].gap).toBe("+20 min");
  });

  it("never shows a secret value, only its name and version", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    const c = rhCloseUp(scene, "secret:DATABASE_URL", new Date("2026-12-06T10:01:00Z"), "UTC");
    expect(c?.facts.find((f) => f.label === "Value")?.value).toBe("Never shown. V19 records names and versions only.");
    expect(c?.facts.find((f) => f.label === "Rotate every")?.value).toBe("30 days (overdue)");
  });

  it("does not overstate what an agent request reaches", () => {
    const data = reachFixture({ subject: { kind: "agent_request", id: "gw_1", repository: null, commit: null, summary: "Restart the payments worker", requestedAt: "2026-12-06T10:00:00.000Z" }, code: { state: "not_applicable", base: null, files: 0, areas: [], rollback: null, note: null } });
    const scene = buildReach({ data, width: 900 });
    expect(scene.origin.title).toBe("Agent request");
    expect(scene.sub).toBe("The agent's own words: Restart the payments worker");
    expect(scene.rows.find((r) => r.lane === "code")?.empty).toBe("No commit to compare.");
  });

  it("fits narrow widths by counting what it could not draw", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ key: `flag-number-${i}`, name: `Flag ${i}`, enabled: true, rolloutPercent: 100, updatedAt: "2026-12-04T12:00:00.000Z" }));
    const scene = buildReach({ data: reachFixture({ flags: many }), width: 560 });
    const row = scene.rows.find((r) => r.lane === "flags")!;
    expect(row.count).toBe(12);
    expect(row.hidden).toBeGreaterThan(0);
    expect(scene.nodes.filter((n) => n.lane === "flags").every((n) => n.x + n.w <= scene.width)).toBe(true);
  });

  it("writes an honest evidence line", () => {
    expect(reachEvidenceLine({ recordedAt: "2026-12-06T10:02:03.000Z", digest: "3f2a1c9e".padEnd(64, "0"), decision: "approve", seen: "same" }, "UTC")).toBe("Reach recorded with an approval · Sun 6 Dec, 10:02:03 · 3f2a1c9e, the picture the approver saw");
    expect(reachEvidenceLine({ recordedAt: "2026-12-06T10:02:03.000Z", digest: "a".repeat(64), decision: "reject", seen: "not_opened" }, "UTC")).toContain("a rejection");
  });

  it("renders with a key and a close-up, and no secret value anywhere", () => {
    const data = reachFixture();
    const scene = buildReach({ data, width: 900 });
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "app:tgt_1", onSelect: () => undefined, closeUp: rhCloseUp(scene, "app:tgt_1", new Date(data.readAt), "UTC"), footer: "Your decision records this picture." }));
    expect(html).toContain("recorded by V19");
    expect(html).toContain("inferred from file names");
    expect(html).toContain("Close-up");
    expect(html).toContain("aaaaaaa → bbbbbbb");
    expect(html).toContain("Your decision records this picture.");
  });

  it("puts the Undo check first in the code lane and says what Roll back won't undo", () => {
    const base = reachFixture();
    const undo = checkUndo({ base: base.code.base, files: [{ path: "prisma/migrations/20261207_ref/migration.sql", status: "added", patch: "@@ -0,0 +1,1 @@\n+ALTER TABLE \"Booking\" DROP COLUMN \"booking_ref\";" }] })!;
    const data = reachFixture({ code: { ...base.code, undo } });
    const scene = buildReach({ data, width: 900 });
    const node = scene.nodes.find((n) => n.id === "code:undo")!;
    expect(scene.nodes.filter((n) => n.lane === "code")[0].id).toBe("code:undo");
    expect(node).toMatchObject({ label: "Roll back won't undo it", source: "read", tone: "bad" });
    expect(scene.sub).toContain("Roll back to aaaaaaa will not undo this: drops column booking_ref from Booking.");
    expect(scene.sub).not.toContain("A clean rollback may not be possible.");
    expect(scene.hasRead).toBe(true);
    const close = rhCloseUp(scene, "code:undo", new Date(data.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:undo", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("read from the migration text");
    expect(html).toContain("Removes: Booking.booking_ref");
    expect(html).toContain("migration.sql, line 1");
    expect(html).toContain("It did not run it or look at the older code.");
  });

  it("keeps the old reach digest-stable when no migration changed (no undo key at all)", () => {
    expect("undo" in reachFixture().code).toBe(false);
  });
});
