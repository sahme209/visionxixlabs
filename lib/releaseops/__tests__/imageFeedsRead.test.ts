import { describe, expect, it, vi } from "vitest";
import { readImageFeed, type FeedReadDeps } from "../imageFeedsRead";

const D = (c: string) => `sha256:${c.repeat(64)}`;
const NOW = new Date("2026-12-03T00:00:00Z");
type Route = (url: string, init: RequestInit) => Response | undefined;

function deps(route: Route, over: Partial<FeedReadDeps> = {}): FeedReadDeps & { urls: string[]; inits: RequestInit[] } {
  const urls: string[] = [], inits: RequestInit[] = [];
  return {
    urls, inits,
    fetchImpl: vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url)); inits.push(init ?? {});
      expect(init?.redirect).toBe("manual");
      return route(String(url), init ?? {}) ?? new Response("", { status: 599 });
    }) as unknown as typeof fetch,
    sign: vi.fn(async () => "v19.jwt"),
    ecrDescribe: vi.fn(async () => []),
    ...over,
  };
}
const ok = (body: unknown, headers: Record<string, string> = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers });

describe("public registries", () => {
  it("follows Docker Hub's anonymous token challenge and resolves digests", async () => {
    let authed = false;
    const d = deps((url, init) => {
      if (url.startsWith("https://auth.docker.io/token")) { authed = true; return ok({ token: "anon" }); }
      if (url.includes("/tags/list")) return authed ? ok({ tags: ["1.9.0", "1.10.0"] }) : new Response("", { status: 401, headers: { "www-authenticate": 'Bearer realm="https://auth.docker.io/token",service="registry.docker.io"' } });
      if (init.method === "HEAD" && url.endsWith("/manifests/1.10.0")) return new Response(null, { status: 200, headers: { "docker-content-digest": D("b") } });
      if (init.method === "HEAD") return new Response(null, { status: 200, headers: { "docker-content-digest": D("a") } });
      return undefined;
    });
    const out = await readImageFeed({ kind: "oci_public", config: { registry: "docker.io", repository: "library/nginx" }, workspaceId: "org1", feedName: "nginx", now: NOW }, d);
    expect(out).toEqual({ ok: true, versions: [{ tags: ["1.10.0"], digest: D("b"), pushedAt: null }, { tags: ["1.9.0"], digest: D("a"), pushedAt: null }] });
    expect(d.urls[1]).toBe("https://auth.docker.io/token?service=registry.docker.io&scope=repository%3Alibrary%2Fnginx%3Apull");
    expect(d.urls.every((u) => u.startsWith("https://registry-1.docker.io/") || u.startsWith("https://auth.docker.io/"))).toBe(true);
    expect(d.sign).not.toHaveBeenCalled();
  });

  it("refuses a challenge that points at another host", async () => {
    const d = deps((url) => url.includes("/tags/list") ? new Response("", { status: 401, headers: { "www-authenticate": 'Bearer realm="https://169.254.169.254/token"' } }) : undefined);
    expect(await readImageFeed({ kind: "oci_public", config: { registry: "ghcr.io", repository: "acme/api" }, workspaceId: "org1", feedName: "api", now: NOW }, d)).toEqual({ ok: false, error: "registry_challenge_not_allowed" });
    expect(d.urls).toHaveLength(1);
  });

  it("refuses a registry outside the fixed list", async () => {
    const d = deps(() => undefined);
    expect(await readImageFeed({ kind: "oci_public", config: { registry: "internal.local", repository: "api" }, workspaceId: "org1", feedName: "api", now: NOW }, d)).toEqual({ ok: false, error: "registry_not_allowed" });
    expect(d.urls).toHaveLength(0);
  });
});

describe("private registries with a V19 identity", () => {
  it("ECR: trades the V19 token at STS and lists images newest first", async () => {
    const d = deps((url) => url === "https://sts.us-east-1.amazonaws.com/" ? ok("<AccessKeyId>AK</AccessKeyId><SecretAccessKey>SK</SecretAccessKey><SessionToken>ST</SessionToken>") : undefined, {
      ecrDescribe: vi.fn(async () => [{ tags: ["1.0"], digest: D("a"), pushedAt: "2026-11-01T00:00:00.000Z" }, { tags: ["1.1"], digest: D("b"), pushedAt: "2026-12-01T00:00:00.000Z" }]),
    });
    const out = await readImageFeed({ kind: "ecr", config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api" }, workspaceId: "org1", feedName: "api", now: NOW }, d);
    expect(out.ok && out.versions.map((v) => v.tags[0])).toEqual(["1.1", "1.0"]);
    expect(d.sign).toHaveBeenCalledWith(expect.objectContaining({ sub: "org:org1:image-feed:api", aud: "sts.amazonaws.com", image_feed: "api" }));
    expect(String(d.inits[0].body)).toContain("RoleArn=arn%3Aaws%3Aiam%3A%3A123456789012%3Arole%2Fr");
    expect(d.ecrDescribe).toHaveBeenCalledWith({ region: "us-east-1", repository: "api", credentials: { accessKeyId: "AK", secretAccessKey: "SK", sessionToken: "ST" } });
  });

  it("ECR: reports STS refusals and missing repositories by stage", async () => {
    expect(await readImageFeed({ kind: "ecr", config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api" }, workspaceId: "o", feedName: "f", now: NOW }, deps(() => new Response("", { status: 403 })))).toEqual({ ok: false, error: "aws_sts_http_403" });
    const missing = deps(() => ok("<AccessKeyId>AK</AccessKeyId><SecretAccessKey>SK</SecretAccessKey><SessionToken>ST</SessionToken>"), { ecrDescribe: vi.fn(async () => { throw Object.assign(new Error("x"), { name: "RepositoryNotFoundException" }); }) });
    expect(await readImageFeed({ kind: "ecr", config: { region: "us-east-1", roleArn: "arn:aws:iam::123456789012:role/r", repository: "api" }, workspaceId: "o", feedName: "f", now: NOW }, missing)).toEqual({ ok: false, error: "ecr_http_404" });
  });

  it("ACR: Entra token, registry exchange, then the registry API", async () => {
    const d = deps((url, init) => {
      if (url.startsWith("https://login.microsoftonline.com/")) return ok({ access_token: "aad" });
      if (url === "https://acme01.azurecr.io/oauth2/exchange") return ok({ refresh_token: "rt" });
      if (url === "https://acme01.azurecr.io/oauth2/token") return ok({ access_token: "acr" });
      if (url.includes("/tags/list")) return ok({ tags: ["2.0"] });
      if (init.method === "HEAD") return new Response(null, { status: 200, headers: { "docker-content-digest": D("c") } });
      return undefined;
    });
    const out = await readImageFeed({ kind: "acr", config: { registry: "acme01.azurecr.io", repository: "api", tenantId: "t", clientId: "c" }, workspaceId: "o", feedName: "f", now: NOW }, d);
    expect(out).toEqual({ ok: true, versions: [{ tags: ["2.0"], digest: D("c"), pushedAt: null }] });
    expect(String(d.inits[0].body)).toContain("scope=https%3A%2F%2Fcontainerregistry.azure.net%2F.default");
    expect(String(d.inits[2].body)).toContain("scope=repository%3Aapi%3Apull");
    expect((d.inits[3].headers as Record<string, string>).Authorization).toBe("Bearer acr");
  });

  it("Artifact Registry: Google STS, impersonation, and the digests and times the registry lists", async () => {
    const d = deps((url) => {
      if (url === "https://sts.googleapis.com/v1/token") return ok({ access_token: "fed" });
      if (url.includes(":generateAccessToken")) return ok({ accessToken: "sa" });
      if (url.includes("/tags/list")) return ok({ tags: ["1.0", "latest"], manifest: { [D("d")]: { tag: ["1.0", "latest"], timeUploadedMs: "1764547200000" } } });
      return undefined;
    });
    const out = await readImageFeed({ kind: "gar", config: { registry: "us-central1-docker.pkg.dev", repository: "p/r/api", workloadIdentityProvider: "//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/pool/providers/prov", serviceAccount: "feed-reader@proj-123.iam.gserviceaccount.com" }, workspaceId: "o", feedName: "f", now: NOW }, d);
    expect(out).toEqual({ ok: true, versions: [{ tags: ["1.0", "latest"], digest: D("d"), pushedAt: "2025-12-01T00:00:00.000Z" }] });
    expect(d.urls.at(-1)).toBe("https://us-central1-docker.pkg.dev/v2/p/r/api/tags/list?n=1000");
    expect((d.inits.at(-1)!.headers as Record<string, string>).Authorization).toBe("Bearer sa");
  });

  it("refuses when V19's signing identity isn't configured", async () => {
    const d = deps(() => undefined, { sign: vi.fn(async () => null) });
    expect(await readImageFeed({ kind: "acr", config: { registry: "acme01.azurecr.io", repository: "api", tenantId: "t", clientId: "c" }, workspaceId: "o", feedName: "f", now: NOW }, d)).toEqual({ ok: false, error: "issuer_not_configured" });
    expect(d.urls).toHaveLength(0);
  });
});
