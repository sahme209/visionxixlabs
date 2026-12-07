import { describe, expect, it } from "vitest";
import { requestHeadline, supersededRequests, whoCanDecide, type DeciderFacts } from "../whoCanDecide";

const samir = { userId: "s", email: "sam@example.test", name: "Samir" };
const fatima = { userId: "f", email: "fatima@example.test", name: "Fatima" };
const base: DeciderFacts = { admins: [samir, fatima], keyCreatedBy: "SAM@example.test", approverGroup: null, firstApproverUserId: null };
const admin = (who: typeof samir) => ({ userId: who.userId, email: who.email, roles: ["admin"] });

describe("whoCanDecide", () => {
  it("tells the key's creator who decides instead, before they press Approve", () => {
    const w = whoCanDecide(base, admin(samir));
    expect(w).toMatchObject({ canDecide: false, block: "you_created_key", deciders: ["Fatima"], nobody: false });
    expect(w.sentence).toBe("You created this agent's key, so Fatima decides.");
  });
  it("lets another admin decide", () => {
    expect(whoCanDecide(base, admin(fatima))).toMatchObject({ canDecide: true, sentence: "You can decide this." });
  });
  it("tells a member they need the admin role and who can decide", () => {
    const w = whoCanDecide(base, { userId: "z", email: "zed@example.test", roles: ["member"] });
    expect(w).toMatchObject({ canDecide: false, block: "needs_admin_role" });
    expect(w.sentence).toBe("Needs an owner or admin; you're a member here. Fatima decides.");
  });
  it("tells the requester when nobody else can decide yet", () => {
    const w = whoCanDecide({ ...base, admins: [samir, { userId: "x", email: "sam@example.test", name: null }] }, admin(samir));
    expect(w).toMatchObject({ canDecide: false, nobody: true });
    expect(w.sentence).toMatch(/nobody else can decide yet\. Make a teammate an admin in Members/);
  });
  it("lets the only owner or admin decide their own key's request, said plainly", () => {
    expect(whoCanDecide({ ...base, admins: [samir] }, { ...admin(samir), roles: ["owner"] })).toMatchObject({ canDecide: true, nobody: true });
  });
  it("follows the environment's approver group", () => {
    const w = whoCanDecide({ ...base, keyCreatedBy: "bot@example.test", approverGroup: ["s"] }, admin(fatima));
    expect(w).toMatchObject({ canDecide: false, block: "not_in_approver_group", deciders: ["Samir"] });
  });
  it("needs a different person for the second approval", () => {
    const w = whoCanDecide({ ...base, keyCreatedBy: "bot@example.test", firstApproverUserId: "f" }, admin(fatima));
    expect(w).toMatchObject({ canDecide: false, block: "already_approved_by_you" });
    expect(w.sentence).toBe("You gave the first approval. Samir can give the second.");
    expect(whoCanDecide({ ...base, keyCreatedBy: "bot@example.test", firstApproverUserId: "f" }, admin(samir)).sentence).toBe("One approval is in. You can give the second.");
  });
});

describe("requestHeadline", () => {
  it("keeps the summary's first clause and drops a repeated word", () => {
    expect(requestHeadline("Publish desktop desktop-v0.1.39 to customers: 15 verified files (macOS signed).", "x")).toBe("Publish desktop-v0.1.39 to customers");
    expect(requestHeadline("", "Deploy acme/web")).toBe("Deploy acme/web");
    expect(requestHeadline("a".repeat(200), "x")).toHaveLength(96);
  });
});

describe("supersededRequests", () => {
  const row = (id: string, at: number, over: Record<string, unknown> = {}) => ({ id, apiKeyId: "k", actionKind: "deploy", environment: "production", target: "acme/app@desktop-v0.1.39", status: "pending", createdAt: new Date(at), ...over });
  it("closes an older pending request when the same agent asks again for the same change", () => {
    expect(supersededRequests([row("old", 1), row("new", 2)])).toEqual([{ id: "old", by: "new" }]);
  });
  it("keeps requests for different changes, other keys and decided ones", () => {
    expect(supersededRequests([row("a", 1), row("b", 2, { target: "acme/app@desktop-v0.1.40" }), row("c", 3, { apiKeyId: "k2" }), row("d", 4, { status: "approved" })])).toEqual([]);
  });
});
