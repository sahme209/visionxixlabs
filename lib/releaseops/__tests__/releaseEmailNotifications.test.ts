import { describe, expect, it } from "vitest";
import { emailDeliveryKey, parseEmailEvents, renderApprovalRequestEmail, renderDeployOutcomeEmail, subscribersFor } from "../releaseEmailNotifications";

describe("release email notifications", () => {
  it("keeps only known events, in catalogue order", () => {
    expect(parseEmailEvents(["approval_requested", "nope", "deploy_failed", "deploy_failed"])).toEqual(["deploy_failed", "approval_requested"]);
  });
  it("finds each subscriber once, for every environment or the matching one", () => {
    const subs = [
      { userId: "a", environmentId: "", events: ["deploy_failed"] },
      { userId: "a", environmentId: "prod", events: ["deploy_failed"] },
      { userId: "b", environmentId: "staging", events: ["deploy_failed"] },
      { userId: "c", environmentId: "prod", events: ["deploy_succeeded"] },
    ];
    expect(subscribersFor(subs, "deploy_failed", "prod")).toEqual(["a"]);
    expect(subscribersFor(subs, "deploy_failed", "staging").sort()).toEqual(["a", "b"]);
    expect(subscribersFor(subs, "approval_requested", "prod")).toEqual([]);
    expect(emailDeliveryKey("deploy_failed", "x1")).toBe("deploy_failed:x1");
  });
  it("escapes everything it puts in HTML and only links https", () => {
    const e = renderDeployOutcomeEmail({ repositoryFullName: "acme/<b>web</b>", environmentName: "Prod\r\nBcc: x", commitSha: "a".repeat(40), ref: "main", conclusion: "failure", workflowUrl: "javascript:alert(1)", cockpitUrl: "https://v19.test/control/services" });
    expect(e.subject).toBe("Deployment failed: acme/<b>web</b> to Prod Bcc: x");
    expect(e.html).toContain("acme/&lt;b&gt;web&lt;/b&gt;");
    expect(e.html).not.toContain("javascript:");
    expect(e.text).toContain("ended with failure");
    expect(e.text).toContain("Open in V19: https://v19.test/control/services");
    const ok = renderDeployOutcomeEmail({ repositoryFullName: "acme/web", environmentName: "Staging", commitSha: null, ref: "v2.0.0", conclusion: "success", cockpitUrl: "https://v19.test/" });
    expect(ok.subject).toBe("Deployed: acme/web to Staging");
    const a = renderApprovalRequestEmail({ repositoryFullName: "acme/web", environmentName: "Prod", commitSha: "b".repeat(40), reason: "Fix <script>", requesterName: "Ana", cockpitUrl: "https://v19.test/control/governance" });
    expect(a.subject).toBe("Approval needed: acme/web to Prod");
    expect(a.html).toContain("Fix &lt;script&gt;");
  });

  it("names a secret, flag or settings change by what it is, never as a deploy of its internal name", () => {
    const e = renderApprovalRequestEmail({ repositoryFullName: "change:secret:0123456789abcdef", environmentName: "Production", commitSha: "c".repeat(40), reason: "secret change to db_password (high risk, 100% of the fleet): Rotate", requesterName: "Ana", cockpitUrl: "https://v19.test/control/governance" });
    expect(e.subject).toBe("Approval needed: a secret change in Production");
    expect(e.text).toContain("Ana asked to make a secret change in Production.");
    expect(e.text).toContain("nothing is deployed");
    expect(e.text).not.toMatch(/change:secret|deploy change/);
    expect(renderApprovalRequestEmail({ repositoryFullName: "change:feature_flag:ab", environmentName: "Staging", commitSha: "d".repeat(40), reason: "x", requesterName: "Bo", cockpitUrl: "https://v19.test/" }).subject).toBe("Approval needed: a flag change in Staging");
  });
});
