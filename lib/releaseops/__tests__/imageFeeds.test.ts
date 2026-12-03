import { describe, expect, it } from "vitest";
import {
  allowedTokenRealm, annotateVersions, compareTags, describeFeedFailure, feedAudience, feedSubject, orderVersions, parseBearerChallenge, tagsToResolve, validateImageFeed,
} from "../imageFeeds";

const D = (n: number) => `sha256:${String(n).repeat(64).slice(0, 64)}`;
const PROVIDER = "//iam.googleapis.com/projects/123456/locations/global/workloadIdentityPools/v19-pool/providers/v19-oidc";

describe("validateImageFeed", () => {
  it("accepts each kind and names the full image", () => {
    expect(validateImageFeed("ecr", { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-feed", repository: "team/api" })).toEqual({ ok: true, config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/v19-feed", repository: "team/api" }, image: "123456789012.dkr.ecr.us-east-1.amazonaws.com/team/api" });
    expect(validateImageFeed("ecr", { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api", registryId: "210987654321" })).toMatchObject({ image: "210987654321.dkr.ecr.us-east-1.amazonaws.com/api" });
    expect(validateImageFeed("acr", { registry: "Acme01.azurecr.io", repository: "api", tenantId: "11111111-2222-3333-4444-555555555555", clientId: "AAAAAAAA-2222-3333-4444-555555555555" })).toMatchObject({ ok: true, image: "acme01.azurecr.io/api", config: { clientId: "aaaaaaaa-2222-3333-4444-555555555555" } });
    expect(validateImageFeed("gar", { registry: "us-central1-docker.pkg.dev", repository: "proj/repo/api", workloadIdentityProvider: PROVIDER })).toMatchObject({ ok: true, image: "us-central1-docker.pkg.dev/proj/repo/api" });
    expect(validateImageFeed("gar", { registry: "gcr.io", repository: "proj/api", workloadIdentityProvider: PROVIDER })).toMatchObject({ ok: true });
    expect(validateImageFeed("oci_public", { registry: "docker.io", repository: "nginx" })).toEqual({ ok: true, config: { registry: "docker.io", repository: "library/nginx" }, image: "docker.io/library/nginx" });
    expect(validateImageFeed("oci_public", { registry: "ghcr.io", repository: "acme/api" })).toMatchObject({ ok: true, image: "ghcr.io/acme/api" });
  });

  it("refuses settings from another kind, unknown public hosts and malformed values", () => {
    expect(validateImageFeed("oci_public", { registry: "ghcr.io", repository: "acme/api", roleArn: "x" })).toEqual({ ok: false, detail: "roleArn is not used by this kind of feed" });
    expect(validateImageFeed("oci_public", { registry: "10.0.0.5", repository: "api" }).ok).toBe(false);
    expect(validateImageFeed("oci_public", { registry: "internal.example.com", repository: "api" }).ok).toBe(false);
    expect(validateImageFeed("ecr", { region: "cn-north-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api" }).ok).toBe(false);
    expect(validateImageFeed("ecr", { region: "us-east-1", roleArn: "nope", repository: "api" }).ok).toBe(false);
    expect(validateImageFeed("acr", { registry: "acme.example.com", repository: "api", tenantId: "11111111-2222-3333-4444-555555555555", clientId: "11111111-2222-3333-4444-555555555555" }).ok).toBe(false);
    expect(validateImageFeed("gar", { registry: "us-central1-docker.pkg.dev", repository: "api", workloadIdentityProvider: PROVIDER }).ok).toBe(false);
    expect(validateImageFeed("oci_public", { registry: "ghcr.io", repository: "Acme/API" }).ok).toBe(false);
    expect(validateImageFeed("oci_public", { registry: "ghcr.io", repository: "../etc" }).ok).toBe(false);
  });
});

describe("identity and challenges", () => {
  it("names the subject and audience the cloud trusts", () => {
    expect(feedSubject("org1", "api-images")).toBe("org:org1:image-feed:api-images");
    expect(feedAudience("ecr", { region: "", roleArn: "", repository: "" })).toBe("sts.amazonaws.com");
    expect(feedAudience("acr", { registry: "", repository: "", tenantId: "", clientId: "" })).toBe("api://AzureADTokenExchange");
    expect(feedAudience("gar", { registry: "", repository: "", workloadIdentityProvider: PROVIDER })).toBe(`https:${PROVIDER}`);
  });

  it("reads bearer challenges and only allows each registry's own token host", () => {
    expect(parseBearerChallenge('Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull"')).toEqual({ realm: "https://auth.docker.io/token", service: "registry.docker.io", scope: "repository:library/nginx:pull" });
    expect(parseBearerChallenge("Basic realm=x")).toBeNull();
    expect(allowedTokenRealm("docker.io", "https://auth.docker.io/token")).toBe(true);
    expect(allowedTokenRealm("docker.io", "https://evil.example/token")).toBe(false);
    expect(allowedTokenRealm("docker.io", "http://auth.docker.io/token")).toBe(false);
    expect(allowedTokenRealm("docker.io", "https://user:pw@auth.docker.io/token")).toBe(false);
    expect(allowedTokenRealm("docker.io", "https://auth.docker.io:8443/token")).toBe(false);
    expect(allowedTokenRealm("ghcr.io", "https://ghcr.io/token")).toBe(true);
  });
});

describe("ordering versions", () => {
  it("compares tags as versions", () => {
    expect(["1.9.0", "1.10.0", "v1.2.0", "latest", "1.10.0-rc1"].sort(compareTags)).toEqual(["latest", "v1.2.0", "1.9.0", "1.10.0", "1.10.0-rc1"]);
  });

  it("sorts newest first by push time, merges digests and drops untagged or malformed ones", () => {
    const out = orderVersions([
      { tags: ["1.0.0"], digest: D(1), pushedAt: "2026-11-01T00:00:00.000Z" },
      { tags: ["1.1.0"], digest: D(2), pushedAt: "2026-12-01T00:00:00.000Z" },
      { tags: ["latest"], digest: D(2), pushedAt: "2026-12-01T00:00:00.000Z" },
      { tags: [], digest: D(3), pushedAt: "2026-12-02T00:00:00.000Z" },
      { tags: ["bad"], digest: "sha256:nope", pushedAt: null },
    ]);
    expect(out.map((v) => [v.digest, v.tags])).toEqual([[D(2), ["1.1.0", "latest"]], [D(1), ["1.0.0"]]]);
  });

  it("falls back to the highest tag when the registry gives no times", () => {
    expect(orderVersions([{ tags: ["1.9.0"], digest: D(1), pushedAt: null }, { tags: ["1.10.0"], digest: D(2), pushedAt: null }]).map((v) => v.tags[0])).toEqual(["1.10.0", "1.9.0"]);
    expect(tagsToResolve(["1.2", "1.10", "bad tag", "1.2"], 2)).toEqual(["1.10", "1.2"]);
  });
});

describe("annotateVersions", () => {
  it("joins the commit CI built each digest from and where it is deployed", () => {
    const out = annotateVersions([{ tags: ["1.0"], digest: D(1), pushedAt: null }, { tags: ["2.0"], digest: D(2), pushedAt: null }],
      [{ digest: D(1), commitSha: "abc1234def" }, { digest: D(1), commitSha: "later" }],
      [{ digest: D(1), environment: "Staging" }, { digest: D(1), environment: "Staging" }, { digest: D(1), environment: "Production" }]);
    expect(out).toEqual([
      { tags: ["1.0"], digest: D(1), pushedAt: null, builtFrom: "abc1234def", deployedTo: ["Staging", "Production"] },
      { tags: ["2.0"], digest: D(2), pushedAt: null, builtFrom: null, deployedTo: [] },
    ]);
  });
});

describe("describeFeedFailure", () => {
  it("explains failures by stage", () => {
    expect(describeFeedFailure("aws_sts_http_403")).toContain("trust policy");
    expect(describeFeedFailure("acr_exchange_http_401")).toContain("AcrPull");
    expect(describeFeedFailure("registry_http_404")).toBe("The registry has no repository with that name.");
    expect(describeFeedFailure("issuer_not_configured")).toContain("signing identity");
    expect(describeFeedFailure("something_else")).toContain("registry");
  });
});
