import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:crypto", () => ({
  createSign: () => ({
    update: () => {},
    end: () => {},
    sign: () => Buffer.from("fake-signature"),
  }),
}));

const mocks = vi.hoisted(() => ({
  getGithubConfig: vi.fn(),
  resolveGithubAppPrivateKey: vi.fn(() => "fake-private-key"),
}));

vi.mock("../githubConfig", () => ({
  getGithubConfig: mocks.getGithubConfig,
  resolveGithubAppPrivateKey: mocks.resolveGithubAppPrivateKey,
}));

function mockTokenResponse(token: string, expiresInMs: number) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ token, expires_at: new Date(Date.now() + expiresInMs).toISOString() }),
  };
}

describe("resolveGithubInstallationToken — single-flight mint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getGithubConfig.mockReturnValue({ appConfigured: true, appId: 123, installationId: undefined });
    vi.stubGlobal("fetch", vi.fn());
  });

  it("shares one GitHub mint across concurrent cache misses", async () => {
    const { resolveGithubInstallationToken, clearInstallationTokenCache } = await import("../githubAppAuth");
    clearInstallationTokenCache();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(mockTokenResponse("shared-token", 55 * 60_000));

    const results = await Promise.all(Array.from({ length: 10 }, () => resolveGithubInstallationToken({ installationId: 222 })));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const r of results) expect(r.ok && r.token).toBe("shared-token");
    clearInstallationTokenCache();
  });

  it("does not share a mint across different installations", async () => {
    const { resolveGithubInstallationToken, clearInstallationTokenCache } = await import("../githubAppAuth");
    clearInstallationTokenCache();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValue(mockTokenResponse("t", 55 * 60_000));

    await Promise.all([resolveGithubInstallationToken({ installationId: 1 }), resolveGithubInstallationToken({ installationId: 2 })]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    clearInstallationTokenCache();
  });

  it("retries with a fresh mint after a shared mint fails", async () => {
    const { resolveGithubInstallationToken, clearInstallationTokenCache } = await import("../githubAppAuth");
    clearInstallationTokenCache();
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(mockTokenResponse("later", 55 * 60_000));

    const [a, b] = await Promise.all([resolveGithubInstallationToken({ installationId: 333 }), resolveGithubInstallationToken({ installationId: 333 })]);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    const c = await resolveGithubInstallationToken({ installationId: 333 });
    expect(c.ok && c.token).toBe("later");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    clearInstallationTokenCache();
  });
});
