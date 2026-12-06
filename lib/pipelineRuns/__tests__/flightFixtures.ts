import type { FlightGateIn, FlightGraphIn, FlightNodeIn, FlightStatus } from "../flightPath";

/** A release run shaped like a real one: checks in parallel, a staging gate, then a two-person production gate. */
const T0 = Date.parse("2026-12-05T10:00:00Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();

function node(id: string, title: string, column: number, row: number, status: FlightStatus, startS: number | null, queueS: number, runS: number | null, extra: Partial<FlightNodeIn> = {}): FlightNodeIn {
  const started = startS == null ? null : startS + queueS;
  return {
    id, title, status, column, row, environment: null,
    durationMs: runS == null ? null : runS * 1000, startedAt: started == null ? null : iso(started), queuedMs: startS == null ? null : queueS * 1000,
    startOffsetMs: startS == null ? null : startS * 1000, endOffsetMs: started == null || runS == null ? null : (started + runS) * 1000,
    baselineMs: null, jobs: [{}], gates: [], failedStep: null, waitReason: null, ...extra,
  };
}

export type FlightFixtureName = "waiting" | "running" | "failed" | "landed" | "fresh";

export function flightFixture(name: FlightFixtureName): FlightGraphIn {
  const stagingGate: FlightGateIn = { kind: "v19_approval", environment: "staging", state: "approved", requestId: "r1", waitingSince: iso(410), decidedAt: iso(505) };
  const prodGate = (state: FlightGateIn["state"], second: boolean, decided: number | null): FlightGateIn => ({ kind: "v19_approval", environment: "production", state, requestId: "r2", awaitingSecondApprover: second, waitingSince: iso(735), decidedAt: decided == null ? null : iso(decided) });
  const checks = (tests2: FlightStatus, tests2Run: number | null, extra: Partial<FlightNodeIn> = {}): FlightNodeIn[] => [
    node("prep", "Checkout and install", 0, 0, "success", 0, 8, 42, { baselineMs: 40_000 }),
    node("types", "Type check", 1, 0, "success", 50, 12, 130, { baselineMs: 125_000 }),
    node("t1", "Tests 1/2", 1, 1, "success", 50, 20, 271, { baselineMs: 240_000, jobs: [{}, {}] }),
    node("t2", "Tests 2/2", 1, 2, tests2, 50, 64, tests2Run, { baselineMs: 250_000, ...extra }),
    node("build", "Build", 1, 3, "success", 50, 15, 185, { baselineMs: 200_000 }),
  ];
  const secure: FlightNodeIn[] = [
    node("scan", "Security scan", 2, 0, "success", 341, 10, 80, { baselineMs: 75_000 }),
    node("sbom", "SBOM", 2, 1, "success", 341, 10, 35),
    node("sign", "Sign and attest", 3, 0, "success", 431, 6, 50, { baselineMs: 48_000 }),
  ];
  const staging: FlightNodeIn[] = [
    node("stg", "Deploy to staging", 4, 0, "success", 505, 9, 140, { environment: "staging", gates: [stagingGate], baselineMs: 150_000 }),
    node("smoke", "Smoke tests", 5, 0, "success", 654, 0, 75, { environment: "staging" }),
  ];
  const todo = (id: string, title: string, column: number, usual: number, extra: Partial<FlightNodeIn> = {}) => node(id, title, column, 0, "pending", null, 0, null, { environment: "production", baselineMs: usual * 1000, ...extra });
  const base = { runGates: [], insights: { criticalPath: ["prep", "t1", "scan", "sign", "stg", "smoke", "prod", "verify"], approvalWaitMs: 0 } };

  if (name === "fresh") {
    return { ...base, observedAt: iso(4), run: { status: "queued", commit: "a1b2c3d4e5", durationMs: null, startedAt: iso(0) }, nodes: [node("prep", "Checkout and install", 0, 0, "queued", null, 0, null, { baselineMs: 40_000, waitReason: "Waiting for a GitHub Linux machine" }), todo("types", "Type check", 1, 125, { environment: null }), todo("prod", "Deploy to production", 2, 160)] };
  }
  if (name === "running") {
    return { ...base, observedAt: iso(250), run: { status: "running", commit: "a1b2c3d4e5", durationMs: null, startedAt: iso(0) },
      nodes: [...checks("running", null).map(n => (n.id === "t1" || n.id === "build" ? { ...n, status: "running" as const, durationMs: null, endOffsetMs: null } : n)), node("scan", "Security scan", 2, 0, "pending", null, 0, null, { baselineMs: 75_000 }), node("sbom", "SBOM", 2, 1, "pending", null, 0, null), todo("stg", "Deploy to staging", 4, 150, { environment: "staging", gates: [{ ...stagingGate, state: "pending", waitingSince: null, decidedAt: null }] })] };
  }
  if (name === "failed") {
    return { ...base, observedAt: iso(400), run: { status: "failed", commit: "a1b2c3d4e5", durationMs: 341_000, startedAt: iso(0) },
      nodes: [...checks("failed", 96, { failedStep: "Run unit tests" }), node("scan", "Security scan", 2, 0, "skipped", null, 0, null), node("sbom", "SBOM", 2, 1, "skipped", null, 0, null), todo("stg", "Deploy to staging", 4, 150, { environment: "staging", status: "skipped" })] };
  }
  const prod: FlightNodeIn[] = name === "landed"
    ? [node("prod", "Deploy to production", 6, 0, "success", 1107, 0, 160, { environment: "production", gates: [prodGate("approved", false, 1107)], baselineMs: 160_000 }), node("verify", "Verify", 7, 0, "success", 1267, 0, 60, { environment: "production", baselineMs: 60_000 })]
    : [todo("prod", "Deploy to production", 6, 160, { status: "waiting", gates: [prodGate("pending", true, null)] }), todo("verify", "Verify", 7, 60)];
  return {
    ...base, observedAt: iso(name === "landed" ? 1330 : 1107),
    run: { status: name === "landed" ? "success" : "waiting", commit: "a1b2c3d4e5", durationMs: name === "landed" ? 1_327_000 : null, startedAt: iso(0) },
    nodes: [...checks("success", 252), ...secure, ...staging, ...prod],
    insights: { ...base.insights, approvalWaitMs: (95 + 372) * 1000 },
  };
}
