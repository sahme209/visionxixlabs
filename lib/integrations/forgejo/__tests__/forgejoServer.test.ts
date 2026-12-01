import { describe, expect, it, vi } from "vitest";
import { validateForgejoBaseUrl, validateForgejoCredential } from "../forgejoServer";

describe("validateForgejoBaseUrl", () => {
  it("accepts a public https origin and normalizes it", async () => {
    await expect(validateForgejoBaseUrl("https://93.184.216.34/")).resolves.toBe("https://93.184.216.34");
  });

  it("refuses http, paths, credentials and private hosts", async () => {
    await expect(validateForgejoBaseUrl("http://93.184.216.34")).rejects.toThrow("forgejo_https_url_required");
    await expect(validateForgejoBaseUrl("https://u:p@93.184.216.34")).rejects.toThrow("forgejo_https_url_required");
    await expect(validateForgejoBaseUrl("https://93.184.216.34/git")).rejects.toThrow("forgejo_origin_only_required");
    await expect(validateForgejoBaseUrl("https://localhost")).rejects.toThrow("forgejo_private_host_blocked");
    await expect(validateForgejoBaseUrl("https://10.0.0.5")).rejects.toThrow("forgejo_private_host_blocked");
    await expect(validateForgejoBaseUrl("https://169.254.169.254")).rejects.toThrow("forgejo_private_host_blocked");
    await expect(validateForgejoBaseUrl("not a url")).rejects.toThrow("forgejo_url_invalid");
  });
});

describe("validateForgejoCredential", () => {
  const credential = { baseUrl: "https://git.example.test", token: "synthetic" };

  it("reads version and user and detects the flavor", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ version: "11.0.1+gitea-1.22.0 (Forgejo)" }))
      .mockResolvedValueOnce(Response.json({ login: "ci-reader" }));
    await expect(validateForgejoCredential(credential, { fetchImpl })).resolves.toEqual({
      flavor: "forgejo", version: "11.0.1+gitea-1.22.0 (Forgejo)", login: "ci-reader",
    });
    expect(fetchImpl.mock.calls.map(([u]) => new URL(String(u)).pathname)).toEqual(["/api/v1/version", "/api/v1/user"]);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ redirect: "error", headers: { Authorization: "token synthetic" } });
  });

  it("reports a rejected token separately from other failures", async () => {
    const rejected = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ version: "1.23.0" }))
      .mockResolvedValueOnce(new Response("no", { status: 401 }));
    await expect(validateForgejoCredential(credential, { fetchImpl: rejected })).rejects.toThrow("forgejo_auth_failed");
    const broken = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(validateForgejoCredential(credential, { fetchImpl: broken })).rejects.toThrow("forgejo_api_failed");
  });
});
