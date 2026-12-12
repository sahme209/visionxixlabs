import { describe, expect, it } from "vitest";
import { databaseNetworks, envNetwork, NETWORK_RE, networkFor, PREVIEW_NETWORK, privateHost, privateUrl, serverNetworks } from "@/lib/hosting/hostingNetwork";

describe("private networking", () => {
  it("gives each environment a stable network the agent accepts", () => {
    const a = envNetwork("env_prod_1");
    expect(a).toBe(envNetwork("env_prod_1"));
    expect(a).not.toBe(envNetwork("env_staging_1"));
    expect(NETWORK_RE.test(a)).toBe(true);
    expect(NETWORK_RE.test(PREVIEW_NETWORK)).toBe(true);
    expect(NETWORK_RE.test("v19-hosting")).toBe(false);
  });

  it("puts releases on their environment and everything else on the previews network", () => {
    expect(networkFor("release", "env1")).toBe(envNetwork("env1"));
    expect(networkFor("release", null)).toBeNull();
    for (const kind of ["preview", "upload", "snapshot"]) expect(networkFor(kind, "env1")).toBe(PREVIEW_NETWORK);
  });

  it("names releases <app>.internal", () => {
    expect(privateHost("api")).toBe("api.internal");
    expect(privateUrl("api", 3000)).toBe("http://api.internal:3000");
    expect(privateHost("Bad_Slug")).toBeNull();
    expect(privateUrl("", 3000)).toBeNull();
  });

  it("joins a database only to the environments it serves", () => {
    const targets = [{ appId: "a1", environmentId: "prod" }, { appId: "a1", environmentId: "staging" }, { appId: "a2", environmentId: "dev" }];
    expect(databaseNetworks({ environmentId: "prod", appIds: ["a1"] }, targets)).toEqual([envNetwork("prod")]);
    expect(databaseNetworks({ environmentId: null, appIds: ["a1"] }, targets)).toEqual([envNetwork("prod"), envNetwork("staging")].sort());
    expect(databaseNetworks({ environmentId: null, appIds: [] }, targets)).toEqual([]);
    expect(databaseNetworks({ environmentId: "qa", appIds: ["a1"] }, targets)).toEqual([envNetwork("qa")]);
  });

  it("lists the networks a server keeps", () => {
    expect(serverNetworks(["p", "p", "s"], false)).toEqual([envNetwork("p"), envNetwork("s")].sort());
    expect(serverNetworks([], true)).toEqual([PREVIEW_NETWORK]);
  });
});
