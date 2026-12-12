import { describe, expect, it } from "vitest";
import { mergeDeploys, reconcile, type CalendarDeploy, type CalendarSlot } from "../calendarKernel";
import { deployVia, unplannedLine } from "../calendarPresentation";
import { decideRunSlotGate, runSlotOpen } from "../slotGate";

const NOW = new Date("2026-12-12T10:00:00Z");
const slot = (over: Partial<CalendarSlot>): CalendarSlot => ({ id: "s1", environmentId: "env_prod", title: "card-portal v3.2", startsAt: "2026-12-12T10:00:00Z", endsAt: "2026-12-12T11:00:00Z", bookedBy: "Dana Park", bookedByUserId: "u_dana", status: "booked", createdAt: "2026-12-11T09:00:00Z", ...over });
const gate = (slots: CalendarSlot[], run: { repositoryFullName?: string | null; personIds?: Array<string | null | undefined> } = {}, enabled = true) =>
  decideRunSlotGate({ enabled, environmentId: "env_prod", environmentName: "Production", slots, repositoryFullName: run.repositoryFullName === undefined ? "acme/card-portal" : run.repositoryFullName, personIds: run.personIds ?? [], what: "This GitHub run", now: NOW });

describe("the slot rule for a run V19 doesn't start itself", () => {
  it("lets everything through when the environment doesn't need a slot", () => {
    expect(gate([], {}, false)).toEqual({ ok: true, slotId: null });
  });

  it("lets a run through in an open slot that names its repository, whatever the case", () => {
    expect(gate([slot({ repositoryFullName: "Acme/Card-Portal" })])).toEqual({ ok: true, slotId: "s1" });
  });

  it("holds a run when the open slot names another repository, even for the person who booked it", () => {
    const held = gate([slot({ repositoryFullName: "acme/ledger" })], { personIds: ["u_dana"] });
    expect(held.ok).toBe(false);
    if (held.ok) return;
    expect(held.error).toBe("deploy_slot_required");
    expect(held.message).toBe("Production takes deploys only in a booked slot, and Dana Park has it booked right now for acme/ledger. This GitHub run waits until a slot that names acme/card-portal is open.");
    expect(held.bookedBy).toEqual({ label: "Dana Park", endsAt: "2026-12-12T11:00:00Z" });
  });

  it("counts the open slot of a person who answers for the run when that slot names no repository", () => {
    expect(gate([slot({})], { personIds: [null, "u_dana"] })).toEqual({ ok: true, slotId: "s1" });
    expect(gate([slot({})], { personIds: ["u_other"] }).ok).toBe(false);
    expect(gate([slot({})], { personIds: [] }).ok).toBe(false);
  });

  it("covers a run with no known repository only through a person's own slot", () => {
    expect(gate([slot({ repositoryFullName: "acme/ledger" })], { repositoryFullName: null, personIds: ["u_dana"] })).toEqual({ ok: true, slotId: "s1" });
    const held = gate([], { repositoryFullName: null });
    expect(held.ok).toBe(false);
    if (!held.ok) expect(held.message).toBe("Production takes deploys only in a booked slot, and none that covers this is open now. This GitHub run waits: book a slot in Deployments → Calendar and it goes on by itself.");
  });

  it("opens 15 minutes early and never counts cancelled slots, ended slots or other environments", () => {
    const repo = { repositoryFullName: "acme/card-portal" };
    expect(gate([slot({ ...repo, startsAt: "2026-12-12T10:15:00Z" })]).ok).toBe(true);
    expect(gate([slot({ ...repo, startsAt: "2026-12-12T10:16:00Z" })]).ok).toBe(false);
    expect(gate([slot({ ...repo, status: "cancelled" })]).ok).toBe(false);
    expect(gate([slot({ ...repo, startsAt: "2026-12-12T08:00:00Z", endsAt: "2026-12-12T10:00:00Z" })]).ok).toBe(false);
    expect(gate([slot({ ...repo, environmentId: "env_staging" })]).ok).toBe(false);
  });

  it("prefers the slot that names the repository over a person's general slot", () => {
    const slots = [slot({ id: "general", startsAt: "2026-12-12T09:30:00Z" }), slot({ id: "named", repositoryFullName: "acme/card-portal" })];
    expect(runSlotOpen(slots, "env_prod", { repositoryFullName: "acme/card-portal", personIds: ["u_dana"] }, NOW)?.id).toBe("named");
  });
});

describe("deploys that went out another way", () => {
  const own: CalendarDeploy = { id: "x1", environmentId: "env_prod", at: "2026-12-12T10:20:00Z", startedAt: "2026-12-12T10:05:00Z", repositoryFullName: "acme/card-portal", by: "Dana Park" };
  const outside = (over: Partial<CalendarDeploy>): CalendarDeploy => ({ id: "lane:c1", environmentId: "env_prod", at: "2026-12-12T12:10:00Z", startedAt: "2026-12-12T12:00:00Z", repositoryFullName: "acme/ledger", by: "@sam", via: "GitHub Actions", ...over });

  it("are added beside V19's own runs", () => {
    expect(mergeDeploys([own], [outside({})]).map((d) => d.id)).toEqual(["x1", "lane:c1"]);
  });

  it("drops a second record of the same deploy: same environment and repository within ten minutes", () => {
    expect(mergeDeploys([own], [outside({ repositoryFullName: "ACME/card-portal", startedAt: "2026-12-12T10:12:00Z", at: "2026-12-12T10:40:00Z" })]).map((d) => d.id)).toEqual(["x1"]);
    expect(mergeDeploys([own], [outside({ repositoryFullName: "acme/card-portal", startedAt: "2026-12-12T09:00:00Z", at: "2026-12-12T10:25:00Z" })]).map((d) => d.id)).toEqual(["x1"]);
    expect(mergeDeploys([], [outside({ id: "lane:c1" }), outside({ id: "gateway:g1", via: "Agent gateway", startedAt: "2026-12-12T12:04:00Z" })]).map((d) => d.id)).toEqual(["lane:c1"]);
  });

  it("keeps records that differ by environment, by repository, by time, or that name no repository", () => {
    const kept = mergeDeploys([own], [
      outside({ id: "a", repositoryFullName: "acme/card-portal", environmentId: "env_staging", startedAt: "2026-12-12T10:06:00Z" }),
      outside({ id: "b", repositoryFullName: "acme/card-portal", startedAt: "2026-12-12T11:00:00Z", at: "2026-12-12T11:10:00Z" }),
      outside({ id: "c", repositoryFullName: undefined, startedAt: "2026-12-12T10:06:00Z", at: "2026-12-12T10:21:00Z" }),
    ]);
    expect(kept.map((d) => d.id)).toEqual(["x1", "a", "c", "b"]);
  });

  it("match a booked slot like any deploy, and say how they went out", () => {
    const booked = slot({ repositoryFullName: "acme/ledger", startsAt: "2026-12-12T12:00:00Z", endsAt: "2026-12-12T13:00:00Z" });
    const record = reconcile([booked], mergeDeploys([own], [outside({})]), new Date("2026-12-12T14:00:00Z"));
    expect(record.slots[0].outcome).toBe("on_time");
    expect(deployVia(record.slots[0].deploy)).toBe(" · through GitHub Actions");
    expect(record.unplanned.map((d) => d.id)).toEqual(["x1"]);
    expect(deployVia(record.unplanned[0])).toBe("");
  });

  it("are listed without a slot in one line", () => {
    expect(unplannedLine(outside({ via: "Octopus Deploy", by: "Release 41", repositoryFullName: undefined }), "Production", "UTC")).toMatch(/^A deploy · Production · .*12:00 · Release 41 · through Octopus Deploy$/);
  });
});
