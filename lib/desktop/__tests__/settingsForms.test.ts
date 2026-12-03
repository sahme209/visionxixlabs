/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { branchPolicyBlockers, deployTargetProblems, identityProviderProblems, planSummary } from "../../../desktop/src/lib/settingsForms";
import { deployRefusalMessage } from "../../../desktop/src/components/deploy/deployShared";
import { humanError } from "../../../desktop/src/lib/errorMessages";
import { RolloutStrategyHelper } from "../../../desktop/src/components/RolloutStrategyHelper";

afterEach(cleanup);
const oidc = { protocol: "oidc", issuer: "https://idp.acme.com", metadataDocument: '{"issuer":"https://idp.acme.com"}', domains: "acme.com", claimKey: "groups", claimValue: "admins" };

describe("SB01 plan label", () => {
  it("shows one trial label instead of '14-day trial / trialing'", () => {
    expect(planSummary({ label: "14-day trial", status: "trialing" })).toEqual({ value: "14-day trial", detail: "Active trial" });
    expect(planSummary({ label: "Team", status: "past_due" })).toEqual({ value: "Team", detail: "Past due" });
    expect(planSummary({ label: "Team (active)", status: "active" })).toEqual({ value: "Team (active)", detail: "Current plan" });
  });
});

describe("SI01 identity provider form", () => {
  it("is ready only with valid input", () => { expect(identityProviderProblems(oidc)).toEqual([]); });
  it("names each missing or invalid field", () => {
    expect(identityProviderProblems({ ...oidc, issuer: "http://idp.acme.com" })[0]).toMatch(/https:\/\/ URL/);
    expect(identityProviderProblems({ ...oidc, issuer: "" })[0]).toMatch(/issuer URL/);
    expect(identityProviderProblems({ ...oidc, metadataDocument: "" })[0]).toMatch(/discovery document/);
    expect(identityProviderProblems({ ...oidc, metadataDocument: "{not json" })[0]).toMatch(/valid JSON/);
    expect(identityProviderProblems({ ...oidc, domains: "acme.com, gmail.com" })[0]).toMatch(/Personal email domains can't be managed: gmail\.com/);
    expect(identityProviderProblems({ ...oidc, domains: "not a domain" })[0]).toMatch(/Not a domain/);
    expect(identityProviderProblems({ ...oidc, claimValue: "" })[0]).toMatch(/claim value/);
    expect(identityProviderProblems({ ...oidc, protocol: "saml", issuer: "urn:acme:idp", metadataDocument: "<md:EntityDescriptor/>" })).toEqual([]);
    expect(identityProviderProblems({ ...oidc, protocol: "saml", metadataDocument: "{}" })[0]).toMatch(/EntityDescriptor/);
  });
});

describe("SE12 deploy target", () => {
  const ok = { roleArn: "arn:aws:iam::123456789012:role/v19-deploy", region: "us-east-1", ecsCluster: "c", ecsService: "s" };
  it("accepts a real region and refuses mars-north-9", () => {
    expect(deployTargetProblems(ok)).toEqual([]);
    expect(deployTargetProblems({ ...ok, region: "mars-north-9" })).toEqual(['"mars-north-9" isn\'t an AWS region. Use a region such as us-east-1.']);
    expect(deployTargetProblems({ ...ok, roleArn: "role" })[0]).toMatch(/arn:aws:iam/);
    expect(deployTargetProblems({ ...ok, ecsService: "" })).toEqual(["Enter the ECS service name."]);
  });
});

describe("SE13 branch policy", () => {
  it("explains why Add policy is disabled for production", () => {
    expect(branchPolicyBlockers({ repositoryId: "r", environmentId: "e", branchPattern: "main", isProduction: true, promotionFromEnvironmentId: "" })).toEqual([expect.stringMatching(/Promote only after a successful deploy in/)]);
    expect(branchPolicyBlockers({ repositoryId: "r", environmentId: "e", branchPattern: "main", isProduction: true, promotionFromEnvironmentId: "stg" })).toEqual([]);
    expect(branchPolicyBlockers({ repositoryId: "", environmentId: "e", branchPattern: "", isProduction: false, promotionFromEnvironmentId: "" })).toHaveLength(2);
  });
});

describe("DP06 freeze refusal", () => {
  it("names the freeze reason and end time from the environment's rule", () => {
    const rule = { freezes: [{ startUtc: "2026-12-01T00:00:00Z", endUtc: "2026-12-05T00:00:00Z", reason: "Holiday freeze" }] };
    const text = deployRefusalMessage("deployment_freeze_active", rule, new Date("2026-12-03T12:00:00Z"));
    expect(text).toMatch(/frozen \("Holiday freeze"\) until .*Dec 5.*Nothing was dispatched/);
    expect(deployRefusalMessage("deployment_freeze_active")).toMatch(/deployment freeze is active/);
    expect(humanError("deployment_freeze_active", "")).not.toMatch(/Settings → Environments/);
  });
});

describe("SE11 rollout helper labels", () => {
  it("prefixes Kubernetes fields so they don't repeat the ECS target fields", () => {
    render(createElement(RolloutStrategyHelper, { onUseWorkflow: () => {} }));
    expect(screen.getByLabelText("Kubernetes deployment name")).toBeTruthy();
    expect(screen.getByLabelText("Kubernetes container name")).toBeTruthy();
    expect(screen.queryByLabelText("Deployment")).toBeNull();
    expect(screen.queryByLabelText("Container")).toBeNull();
  });
});
