import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { authorizeUrl, newAuthRequest, parseTokenAnswer, redirectUri, tokenRequest, tokenState } from "../oauth";

const now = new Date("2026-12-06T12:00:00Z");

describe("marketing OAuth", () => {
  it("makes a PKCE S256 pair whose challenge matches the verifier", () => {
    const a = newAuthRequest();
    expect(a.verifier.length).toBeGreaterThanOrEqual(43);
    expect(a.challenge).toBe(createHash("sha256").update(a.verifier).digest("base64url"));
    expect(newAuthRequest().state).not.toBe(a.state);
  });

  it("builds X's authorize URL with PKCE and the posting scopes", () => {
    const u = new URL(authorizeUrl("x", "cid", redirectUri("https://visionxixlabs.com", "x"), "st", "ch"));
    expect(u.origin + u.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(u.searchParams.get("redirect_uri")).toBe("https://visionxixlabs.com/api/founder/marketing/oauth/x/callback");
    expect(u.searchParams.get("scope")).toBe("tweet.read tweet.write users.read offline.access");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("builds LinkedIn's authorize URL without PKCE", () => {
    const u = new URL(authorizeUrl("linkedin", "cid", "https://h/cb", "st", "ch"));
    expect(u.searchParams.get("scope")).toBe("w_organization_social r_organization_social");
    expect(u.searchParams.has("code_challenge")).toBe(false);
  });

  it("sends X client credentials as Basic auth and LinkedIn's in the form", () => {
    const x = tokenRequest("x", { clientId: "id", clientSecret: "sec" }, { code: "c", redirect: "r", verifier: "v" });
    expect(x.headers.Authorization).toBe(`Basic ${Buffer.from("id:sec").toString("base64")}`);
    expect(new URLSearchParams(x.body).get("code_verifier")).toBe("v");
    expect(new URLSearchParams(x.body).get("client_secret")).toBeNull();
    const li = tokenRequest("linkedin", { clientId: "id", clientSecret: "sec" }, { refreshToken: "rt" });
    expect(li.headers.Authorization).toBeUndefined();
    const f = new URLSearchParams(li.body);
    expect([f.get("grant_type"), f.get("refresh_token"), f.get("client_secret")]).toEqual(["refresh_token", "rt", "sec"]);
  });

  it("reads token answers and keeps the old refresh token when none is returned", () => {
    expect(parseTokenAnswer({ access_token: "a".repeat(20), expires_in: 7200, refresh_token: "r".repeat(20) }, now)).toEqual({ accessToken: "a".repeat(20), refreshToken: "r".repeat(20), expiresAt: "2026-12-06T14:00:00.000Z" });
    expect(parseTokenAnswer({ access_token: "a".repeat(20), expires_in: 60 }, now, "old-refresh-token")?.refreshToken).toBe("old-refresh-token");
    expect(parseTokenAnswer({ error: "invalid_grant" }, now)).toBeNull();
    expect(parseTokenAnswer(null, now)).toBeNull();
  });

  it("decides between using, renewing and reconnecting", () => {
    expect(tokenState({ expiresAt: "2026-12-06T13:00:00Z" }, now)).toBe("fresh");
    expect(tokenState({ expiresAt: "2026-12-06T12:05:00Z", refreshToken: "r" }, now)).toBe("refresh");
    expect(tokenState({ expiresAt: "2026-12-06T11:00:00Z", refreshToken: "r" }, now)).toBe("refresh");
    expect(tokenState({ expiresAt: "2026-12-06T12:05:00Z" }, now)).toBe("expired");
  });
});

import { channelStatusText } from "@/components/founder/MarketingAutopilot";

describe("channel status text", () => {
  it("tells the founder what to press", () => {
    expect(channelStatusText({ connected: false, source: "console", oauth: true, state: "needs_connect", tokenExpiresAt: null, renews: false })).toBe("App saved, press Connect");
    expect(channelStatusText({ connected: false, source: "console", oauth: true, state: "needs_connect", tokenExpiresAt: "2026-12-01T00:00:00Z", renews: false })).toBe("Sign-in expired, press Reconnect");
    expect(channelStatusText({ connected: true, source: "console", oauth: true, state: "connected", tokenExpiresAt: "2027-02-04T15:00:00Z", renews: false })).toBe("Connected until Feb 4, then press Reconnect");
    expect(channelStatusText({ connected: true, source: "console", oauth: true, state: "connected", tokenExpiresAt: "2026-12-06T14:00:00Z", renews: true })).toBe("Connected");
    expect(channelStatusText({ connected: true, source: "env", oauth: false, state: "connected", tokenExpiresAt: null, renews: false })).toBe("Connected (environment)");
  });
});

import { isCompanyPage } from "../publishers.server";
import { PROVIDERS } from "../oauth";

describe("LinkedIn posts only as the company page", () => {
  it("accepts an organization URN and refuses a personal profile", () => {
    expect(isCompanyPage("urn:li:organization:111610834")).toBe(true);
    expect(isCompanyPage("urn:li:person:abc123")).toBe(false);
    expect(isCompanyPage("")).toBe(false);
  });
  it("never asks LinkedIn for permission to post as the member", () => {
    expect(PROVIDERS.linkedin.scopes.some((s) => s.includes("member"))).toBe(false);
  });
});
