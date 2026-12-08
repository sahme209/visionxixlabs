import { describe, expect, it } from "vitest";
import { guardSetupGaps, guardStanding, type StandingReport, type StandingRow } from "../guardStanding";

const rule = (r: string, status: "met" | "broken" | "unknown" | "not_applicable", why = `${r} why`, fix: string | null = null) => ({ rule: r, status, why, fix });
const report = (verdict: StandingReport["verdict"], rules: StandingReport["rules"]): StandingReport => ({ verdict, rules });
const row = (over: Partial<StandingRow> = {}): StandingRow => ({ environmentId: "env_1", name: "Production", on: true, soakMinutes: 30, report: report("clear", [rule("watched", "met"), rule("proven_below", "not_applicable"), rule("no_fire", "met"), rule("someone_on_call", "met")]), ...over });

describe("guardStanding", () => {
  it("says off plainly, with no tag", () => {
    const s = guardStanding(row({ on: false, report: null }));
    expect(s.tone).toBe("off");
    expect(s.tag).toBeNull();
    expect(s.text).toContain("off");
  });
  it("clear names the soak still checked per deploy", () => {
    const s = guardStanding(row({ soakMinutes: 45 }));
    expect(s).toMatchObject({ tone: "clear", tag: "Guard on" });
    expect(s.text).toContain("45 minutes");
  });
  it("a fire alone means fixes only", () => {
    const s = guardStanding(row({ report: report("blocked", [rule("watched", "met"), rule("no_fire", "broken", "Watch says api is failing."), rule("someone_on_call", "met")]) }));
    expect(s).toMatchObject({ tone: "holding", tag: "Fixes only" });
    expect(s.text).toContain("Watch says api is failing.");
    expect(s.text).toContain("rollback");
  });
  it("a missing setup rule wins over a fire and gives the fix", () => {
    const s = guardStanding(row({ report: report("blocked", [rule("watched", "met"), rule("no_fire", "broken"), rule("someone_on_call", "broken", "Nobody on call.", "Set up a rotation.")]) }));
    expect(s).toMatchObject({ tone: "holding", tag: "Guard holding" });
    expect(s.text).toBe("Production guard is holding every deploy here. Nobody on call. Set up a rotation.");
  });
  it("unknown says deploys wait and why", () => {
    const s = guardStanding(row({ report: report("unknown", [rule("watched", "unknown", "Couldn't read Watch.")]) }));
    expect(s).toMatchObject({ tone: "checking", tag: "Guard checking" });
    expect(s.text).toContain("Couldn't read Watch.");
  });
});

describe("guardSetupGaps", () => {
  it("lists only guarded environments missing Watch or on-call, never fires, unknowns or off", () => {
    const gaps = guardSetupGaps([
      row({ environmentId: "a", name: "A", report: report("blocked", [rule("someone_on_call", "broken", "nobody", "rota"), rule("watched", "broken", "no watch", "add watch")]) }),
      row({ environmentId: "b", report: report("blocked", [rule("no_fire", "broken")]) }),
      row({ environmentId: "c", report: report("unknown", [rule("watched", "unknown")]) }),
      row({ environmentId: "d", on: false, report: null }),
      row({ environmentId: "e" }),
    ]);
    expect(gaps).toEqual([{ id: "guard:a:watched+someone_on_call", environmentId: "a", environment: "A", rules: ["watched", "someone_on_call"], why: "no watch", fix: "add watch" }]);
  });
  it("the id changes when what is missing changes, so it alerts again", () => {
    const one = guardSetupGaps([row({ report: report("blocked", [rule("someone_on_call", "broken")]) })])[0]!.id;
    const two = guardSetupGaps([row({ report: report("blocked", [rule("watched", "broken")]) })])[0]!.id;
    expect(one).not.toBe(two);
  });
});
