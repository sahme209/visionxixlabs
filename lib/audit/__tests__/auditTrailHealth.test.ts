import { describe, expect, it } from "vitest";
import { RETENTION_HREF, SEALING_HREF, STREAMS_HREF, WAITING_CAP, ageText, auditTrailHealth, streamErrorWords, type AthEvidenceSchedule, type AthFacts, type AthStream } from "../auditTrailHealth";

const now = new Date("2026-12-09T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const stream = (o: Partial<AthStream> = {}): AthStream => ({ name: "splunk", kind: "splunk_hec", enabled: true, consecutiveFailures: 0, lastError: null, lastDeliveredAt: hoursAgo(0.1), createdAt: hoursAgo(500), waiting: 0, oldestWaitingAt: null, ...o });
const facts = (o: Partial<AthFacts> = {}): AthFacts => ({ streams: [stream()], retention: null, sealedThrough: hoursAgo(1), oldestUnsealedAt: hoursAgo(0.5), ...o });

describe("auditTrailHealth", () => {
  it("is quiet when sealed, delivered and retention runs", () => {
    const s = auditTrailHealth(facts({ retention: { retentionDays: 365, requireStreamed: true, lastRunAt: hoursAgo(1), lastRunStoppedBy: "not_old_enough" } }), now);
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.headline).toBe("Audit history is sealed and delivered");
    expect(s.sub).toContain("Sealed through 2026-12-09 11:00 UTC.");
    expect(s.sub).toContain("1 audit stream on.");
    expect(s.sub).toContain("History is kept 365 days.");
  });

  it("calls sealing stopped when unsealed history is over 3 hours old", () => {
    const s = auditTrailHealth(facts({ oldestUnsealedAt: hoursAgo(5) }), now);
    expect(s.tone).toBe("bad");
    expect(s.needs[0]).toMatchObject({ kind: "sealing_stopped", href: SEALING_HREF });
    expect(s.needs[0].detail).toContain("5 hours old");
    expect(auditTrailHealth(facts({ oldestUnsealedAt: hoursAgo(2) }), now).needs).toEqual([]);
  });

  it("flags a stream V19 turned off but not one a person turned off", () => {
    const off = auditTrailHealth(facts({ streams: [stream({ enabled: false, lastError: "token_lost: abandoned key" })] }), now);
    expect(off.needs[0]).toMatchObject({ kind: "stream_off", tone: "bad", href: STREAMS_HREF });
    expect(off.needs[0].detail).toContain("abandoned");
    expect(auditTrailHealth(facts({ streams: [stream({ enabled: false })] }), now).needs).toEqual([]);
  });

  it("turns a failing stream red after 24 hours with no delivery", () => {
    const fresh = auditTrailHealth(facts({ streams: [stream({ consecutiveFailures: 3, lastError: "http_401", lastDeliveredAt: hoursAgo(2), waiting: 40 })] }), now);
    expect(fresh.needs[0]).toMatchObject({ kind: "stream_failing", tone: "wait", action: "Send a test" });
    expect(fresh.needs[0].detail).toContain("refused the token (HTTP 401)");
    expect(fresh.needs[0].detail).toContain("40 events are waiting");
    const old = auditTrailHealth(facts({ streams: [stream({ consecutiveFailures: 30, lastError: "timeout", lastDeliveredAt: hoursAgo(30) })] }), now);
    expect(old.needs[0].tone).toBe("bad");
    const never = auditTrailHealth(facts({ streams: [stream({ consecutiveFailures: 2, lastDeliveredAt: null, createdAt: hoursAgo(1) })] }), now);
    expect(never.needs[0].tone).toBe("wait");
    expect(never.needs[0].detail).toContain("hasn't delivered anything yet");
  });

  it("calls a healthy-looking stream behind only past 2 hours of backlog", () => {
    expect(auditTrailHealth(facts({ streams: [stream({ waiting: 300, oldestWaitingAt: hoursAgo(1) })] }), now).needs).toEqual([]);
    const behind = auditTrailHealth(facts({ streams: [stream({ waiting: 300, oldestWaitingAt: hoursAgo(3) })] }), now);
    expect(behind.needs[0]).toMatchObject({ kind: "stream_behind", tone: "wait", title: "splunk is 3 hours behind" });
    const far = auditTrailHealth(facts({ streams: [stream({ waiting: WAITING_CAP, oldestWaitingAt: hoursAgo(72) })] }), now);
    expect(far.needs[0]).toMatchObject({ tone: "bad", title: "splunk is 3 days behind" });
    expect(far.needs[0].detail).toContain("more than 10,000 events");
  });

  it("never judges a backlog it couldn't count", () => {
    expect(auditTrailHealth(facts({ streams: [stream({ waiting: null, oldestWaitingAt: null })] }), now).needs).toEqual([]);
  });

  it("explains retention waiting for a stream and names it", () => {
    const s = auditTrailHealth(facts({ streams: [stream({ waiting: 10, oldestWaitingAt: hoursAgo(0.5) })], retention: { retentionDays: 365, requireStreamed: true, lastRunAt: hoursAgo(1), lastRunStoppedBy: "not_streamed" } }), now);
    expect(s.needs[0]).toMatchObject({ kind: "retention_waiting", href: STREAMS_HREF, title: "Old history is kept past your 365 days" });
    expect(s.needs[0].detail).toContain("splunk hasn't delivered it yet");
    const noStream = auditTrailHealth(facts({ streams: [], retention: { retentionDays: 365, requireStreamed: true, lastRunAt: null, lastRunStoppedBy: "not_streamed" } }), now);
    expect(noStream.needs[0]).toMatchObject({ href: RETENTION_HREF });
    expect(noStream.needs[0].detail).toContain("no audit stream or sealed archive");
  });

  it("puts a changed old window first among red lines and flags paused or copy-less retention", () => {
    const s = auditTrailHealth(facts({ streams: [stream({ enabled: false, lastError: "config_invalid" })], retention: { retentionDays: 400, requireStreamed: false, lastRunAt: hoursAgo(1), lastRunStoppedBy: "window_altered" } }), now);
    expect(s.needs.map((n) => n.kind)).toEqual(["window_altered", "stream_off", "no_outside_copy"]);
    const paused = auditTrailHealth(facts({ retention: { retentionDays: 400, requireStreamed: true, lastRunAt: hoursAgo(1), lastRunStoppedBy: "signing_key_required" } }), now);
    expect(paused.needs[0].kind).toBe("retention_key");
    expect(paused.headline).toBe("1 audit trail problem to look at");
  });

  it("ignores retention stop reasons when everything is kept", () => {
    expect(auditTrailHealth(facts({ retention: { retentionDays: null, requireStreamed: true, lastRunAt: null, lastRunStoppedBy: "not_streamed" } }), now).needs).toEqual([]);
  });

  it("words ages and errors plainly", () => {
    expect(ageText(30 * 60_000)).toBe("1 hour");
    expect(ageText(50 * 3_600_000)).toBe("2 days");
    expect(streamErrorWords("http_503")).toBe("the destination answered HTTP 503");
    expect(streamErrorWords("destination_refused:private")).toContain("private");
    expect(streamErrorWords(null)).toContain("didn't accept");
  });
});

describe("auditTrailHealth — scheduled evidence", () => {
  const sched = (o: Partial<AthEvidenceSchedule> = {}): AthEvidenceSchedule => ({ name: "Monthly DORA", enabled: true, nextRunAt: hoursAgo(-24), lastStatus: "delivered", lastError: null, destinationStream: "bucket", ...o });

  it("is quiet when every schedule delivered, and counts them in the sub line", () => {
    const s = auditTrailHealth(facts({ evidence: [sched(), sched({ name: "Paused", enabled: false, lastStatus: "failed", nextRunAt: hoursAgo(100) })] }), now);
    expect(s.tone).toBe("ok");
    expect(s.sub).toContain("1 evidence schedule on.");
  });

  it("calls a pack more than 3 hours late red, but not one just due", () => {
    expect(auditTrailHealth(facts({ evidence: [sched({ nextRunAt: hoursAgo(2) })] }), now).tone).toBe("ok");
    const s = auditTrailHealth(facts({ evidence: [sched({ nextRunAt: hoursAgo(5), lastStatus: "failed" })] }), now);
    expect(s.needs).toHaveLength(1);
    expect(s.needs[0]).toMatchObject({ kind: "evidence_late", tone: "bad", href: "#evidence-schedules-heading" });
    expect(s.needs[0].title).toBe('The evidence pack "Monthly DORA" is 5 hours late');
  });

  it("names a pack that couldn't be built", () => {
    const n = auditTrailHealth(facts({ evidence: [sched({ lastStatus: "failed", lastError: "pack_unavailable" })] }), now).needs[0];
    expect(n).toMatchObject({ kind: "evidence_failed", tone: "bad" });
    expect(n.detail).toContain("The evidence couldn't be read for that period.");
  });

  it("names a pack kept in V19 but not written to the bucket, red when the stream is gone", () => {
    const refused = auditTrailHealth(facts({ evidence: [sched({ lastStatus: "stored", lastError: "http_403" })] }), now).needs[0];
    expect(refused).toMatchObject({ kind: "evidence_not_in_bucket", tone: "wait", title: 'The last evidence pack "Monthly DORA" didn\'t reach bucket' });
    const gone = auditTrailHealth(facts({ evidence: [sched({ lastStatus: "stored", lastError: "stream_missing" })] }), now).needs[0];
    expect(gone).toMatchObject({ tone: "bad", href: "#audit-trail-streams" });
    expect(auditTrailHealth(facts({ evidence: [sched({ lastStatus: "stored", destinationStream: null })] }), now).tone).toBe("ok");
  });

  it("never judges schedules it couldn't read", () => {
    expect(auditTrailHealth(facts({ evidence: null }), now)).toMatchObject({ tone: "ok", needs: [] });
  });
});
