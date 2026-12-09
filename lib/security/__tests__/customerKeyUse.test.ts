import { describe, expect, it } from "vitest";
import { cleanKeyUseError, cleanRequestId, keyCheckSentence, keyUseSummary, type KeyUse } from "../customerKeyUse";

const now = new Date("2026-12-09T12:00:00Z");
const use = (hoursAgo: number, outcome: KeyUse["outcome"] = "ok", error: string | null = null): KeyUse =>
  ({ operation: "decrypt", outcome, error, awsRequestId: null, at: new Date(now.getTime() - hoursAgo * 3600_000).toISOString() });

describe("key use log", () => {
  it("keeps only request IDs shaped like AWS ones", () => {
    expect(cleanRequestId("4b5f8c1e-2a3d-4e5f-9a8b-7c6d5e4f3a2b")).toBe("4b5f8c1e-2a3d-4e5f-9a8b-7c6d5e4f3a2b");
    expect(cleanRequestId("<script>")).toBeNull();
    expect(cleanRequestId("")).toBeNull();
    expect(cleanRequestId(null)).toBeNull();
    expect(cleanRequestId("x".repeat(65))).toBeNull();
  });

  it("cuts errors to a safe code", () => {
    expect(cleanKeyUseError("kms_decrypt_http_400_DisabledException")).toBe("kms_decrypt_http_400_DisabledException");
    expect(cleanKeyUseError("bad <b>text</b>")).toBe("badbtextb");
    expect(cleanKeyUseError(null)).toBeNull();
    expect(cleanKeyUseError("<>")).toBe("failed");
  });

  it("counts the last day and month, and failures", () => {
    const s = keyUseSummary([use(1), use(2), use(30, "failed", "kms_decrypt_http_400"), use(24 * 40)], now);
    expect(s.last24h).toBe(2);
    expect(s.last30d).toBe(3);
    expect(s.failed30d).toBe(1);
    expect(s.latestFailure?.error).toBe("kms_decrypt_http_400");
    expect(s.sentence).toBe("V19 used your key 2 times in the last 24 hours and 3 times in the last 30 days; 1 of those failed.");
  });

  it("says plainly when nothing was recorded, never claiming completeness", () => {
    expect(keyUseSummary([], now).sentence).toBe("V19 has not used your key in the last 90 days.");
    expect(keyUseSummary([use(24 * 40)], now).sentence).toBe("V19 has not used your key in the last 30 days.");
    expect(keyUseSummary([use(1)], now).sentence).toBe("V19 used your key once in the last 24 hours and once in the last 30 days, all successfully.");
    expect(keyUseSummary([use(1)], now).sentence).not.toMatch(/every/);
  });

  it("ignores rows with unreadable times", () => {
    expect(keyUseSummary([{ ...use(1), at: "nope" }], now).last30d).toBe(0);
  });
});

describe("keyCheckSentence (round 28)", () => {
  it("says the key works only when it was reached and the test value opened, with the request ID", () => {
    expect(keyCheckSentence({ reachable: true, roundTrip: true, awsRequestId: "abcd-1234-efgh", error: null })).toMatch(/^Your key works.*abcd-1234-efgh.*CloudTrail/);
    expect(keyCheckSentence({ reachable: true, roundTrip: false, awsRequestId: "abcd-1234-efgh", error: "round_trip_failed" })).toMatch(/did not open \(round_trip_failed\)/);
    const down = keyCheckSentence({ reachable: false, roundTrip: false, awsRequestId: null, error: "aws_sts_http_403" });
    expect(down).toMatch(/could not use your key.*aws_sts_http_403/);
    expect(down).toMatch(/no request ID/);
    expect(down).not.toMatch(/works/);
  });
});
