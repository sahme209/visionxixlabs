import { describe, expect, it } from "vitest";
import { candidateMatches, parseOfferArgs, readOffer, requestOffer, standingOffer, OFFER_CONDITIONS, type OfferCandidate } from "../handoffOffer";
import { latestHandoffOffer, offerHeadline } from "../../../desktop/src/components/ApprovalHandoffOfferCard";

const now = new Date("2026-12-09T10:00:00Z");
const cand = (over: Partial<OfferCandidate> = {}): OfferCandidate => ({
  id: "dar_1", environmentId: "env_prod", environmentName: "Production", repositoryFullName: "acme/payments", commitSha: "abcdef1234567890",
  requestedBy: "dana", requesterName: "Dana", kind: "deploy", status: "pending", expiresAt: new Date("2026-12-10T10:00:00Z"),
  approvals: [], freshTap: false, mayApprove: true, alreadyHanded: false, ...over,
});
const ctx = { switchOn: true, userId: "sam", now };

describe("parseOfferArgs", () => {
  it("defaults to a request offer and bounds standing offers", () => {
    expect(parseOfferArgs({ query: "payments" })).toEqual({ ok: true, value: { mode: "request", requestId: null, query: "payments" } });
    expect(parseOfferArgs({ mode: "standing", environment: "Staging" })).toEqual({ ok: true, value: { mode: "standing", environment: "Staging", repository: null, days: 1, maxUses: 5 } });
    expect(parseOfferArgs({ mode: "standing", environment: "Staging", days: 8 })).toEqual({ ok: false, error: "invalid_days" });
    expect(parseOfferArgs({ mode: "standing", environment: "Staging", maxUses: 21 })).toEqual({ ok: false, error: "invalid_uses" });
    expect(parseOfferArgs({ mode: "standing" })).toEqual({ ok: false, error: "environment_required" });
    expect(parseOfferArgs({ mode: "merge" })).toEqual({ ok: false, error: "invalid_mode" });
  });
});

describe("candidateMatches", () => {
  it("needs every meaningful word to name the environment, repository, commit or requester", () => {
    expect(candidateMatches(cand(), "approve the payments deploy to production for me")).toBe(true);
    expect(candidateMatches(cand(), "abcdef1")).toBe(true);
    expect(candidateMatches(cand(), "Dana's".replace("'s", ""))).toBe(true);
    expect(candidateMatches(cand(), "payments staging")).toBe(false);
    expect(candidateMatches(cand(), "")).toBe(true);
  });
});

describe("requestOffer", () => {
  it("offers the one waiting deploy that fits, with the six conditions, and never hands it over itself", () => {
    const r = requestOffer([cand(), cand({ id: "dar_2", repositoryFullName: "acme/web" })], { requestId: null, query: "payments" }, ctx);
    expect(r).toMatchObject({ kind: "approval_handoff_offer", mode: "request", requestId: "dar_1", environment: "Production", commit: "abcdef123456", requester: "Dana" });
    expect(r.kind === "approval_handoff_offer" && r.conditions).toEqual(OFFER_CONDITIONS);
    expect(OFFER_CONDITIONS).toHaveLength(6);
    expect(r.message).toContain("Nothing is handed over until you add a reason");
  });
  it("lists choices when several fit, and finds one by id", () => {
    const two = [cand(), cand({ id: "dar_2", commitSha: "1234567aaaa" })];
    const r = requestOffer(two, { requestId: null, query: "payments" }, ctx);
    expect(r).toMatchObject({ kind: "approval_handoff_choices" });
    expect(r.kind === "approval_handoff_choices" && r.choices.map((c) => c.requestId)).toEqual(["dar_1", "dar_2"]);
    expect(requestOffer(two, { requestId: "dar_2", query: "" }, ctx)).toMatchObject({ kind: "approval_handoff_offer", requestId: "dar_2" });
    expect(requestOffer(two, { requestId: "dar_9", query: "" }, ctx)).toMatchObject({ kind: "approval_handoff_refused", reason: "request_not_found" });
  });
  it("refuses with the same rules as the grant: own request, fresh tap, not an approver, switched off", () => {
    expect(requestOffer([cand({ requestedBy: "sam", requesterName: "you" })], { requestId: null, query: "" }, ctx)).toMatchObject({ kind: "approval_handoff_refused", reason: "own_request" });
    expect(requestOffer([cand({ freshTap: true })], { requestId: null, query: "" }, ctx)).toMatchObject({ reason: "fresh_tap_required" });
    expect(requestOffer([cand({ mayApprove: false })], { requestId: null, query: "" }, ctx)).toMatchObject({ reason: "not_an_approver" });
    expect(requestOffer([cand({ alreadyHanded: true })], { requestId: null, query: "" }, ctx)).toMatchObject({ reason: "already_handed_off" });
    expect(requestOffer([cand({ repositoryFullName: "change:secret" })], { requestId: null, query: "" }, ctx)).toMatchObject({ reason: "not_a_commit" });
    expect(requestOffer([cand()], { requestId: null, query: "" }, { ...ctx, switchOn: false })).toMatchObject({ reason: "handoffs_off" });
  });
  it("skips the ones you can't hand over when another fits", () => {
    const r = requestOffer([cand({ requestedBy: "sam" }), cand({ id: "dar_2" })], { requestId: null, query: "payments" }, ctx);
    expect(r).toMatchObject({ kind: "approval_handoff_offer", requestId: "dar_2" });
  });
  it("says plainly when nothing waits or nothing matches", () => {
    expect(requestOffer([], { requestId: null, query: "x" }, ctx)).toMatchObject({ reason: "nothing_waiting" });
    expect(requestOffer([cand()], { requestId: null, query: "staging" }, ctx)).toMatchObject({ reason: "no_match" });
  });
});

describe("standingOffer", () => {
  it("offers one environment within the limits, and refuses where a grant would", () => {
    const env = { id: "env_stg", name: "Staging", freshTap: false };
    expect(standingOffer(env, { repository: null, days: 3, maxUses: 5 }, { switchOn: true, mayApprove: true })).toMatchObject({ kind: "approval_handoff_offer", mode: "standing", environmentId: "env_stg", days: 3, maxUses: 5, maxFiles: 30 });
    expect(standingOffer(null, { repository: null, days: 3, maxUses: 5 }, { switchOn: true, mayApprove: true })).toMatchObject({ reason: "environment_not_found" });
    expect(standingOffer({ ...env, freshTap: true }, { repository: null, days: 3, maxUses: 5 }, { switchOn: true, mayApprove: true })).toMatchObject({ reason: "fresh_tap_required" });
    expect(standingOffer(env, { repository: null, days: 3, maxUses: 5 }, { switchOn: true, mayApprove: false })).toMatchObject({ reason: "not_an_approver" });
  });
});

describe("the desktop card", () => {
  it("shows only the newest valid offer the Agent recorded", () => {
    const offer = requestOffer([cand()], { requestId: null, query: "" }, ctx);
    const actions = [
      { id: "a1", toolName: "offer_approval_handoff", status: "executed", resultJson: offer },
      { id: "a2", toolName: "offer_approval_handoff", status: "executed", resultJson: { kind: "approval_handoff_refused", reason: "no_match", message: "" } },
      { id: "a3", toolName: "update_plan", status: "executed", resultJson: { kind: "agent_plan", steps: [] } },
    ];
    expect(latestHandoffOffer(actions)?.actionId).toBe("a1");
    expect(latestHandoffOffer([{ id: "a4", toolName: "offer_approval_handoff", status: "failed", resultJson: offer }])).toBeNull();
    expect(readOffer({ kind: "approval_handoff_offer", mode: "request" })).toBeNull();
    expect(offerHeadline(latestHandoffOffer(actions)!.offer)).toBe("Approve acme/payments@abcdef1 to Production for you, once it's ready");
  });
});
