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
});
