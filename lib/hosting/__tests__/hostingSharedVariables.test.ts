import { describe, expect, it } from "vitest";
import { mergeConfig, previewConfig } from "@/lib/hosting/hostingOps";
import { overriddenIn, sharedChangeSummary, sharedLayerFor, validateSharedVariable, withShared, type SharedVariable } from "@/lib/hosting/hostingSharedVariables";
import { variableMatrix } from "@/lib/hosting/hostingVariableMatrix";

const known = { environmentIds: ["env_prod", "env_dev"], appIds: ["app_web", "app_api", "app_admin"] };
const v = (p: Partial<SharedVariable>): SharedVariable => ({ id: "sv1", key: "ANALYTICS_ID", value: "UA-1", scope: "*", appIds: ["app_web", "app_api"], updatedAt: "2026-12-09T00:00:00.000Z", ...p });

describe("validateSharedVariable", () => {
  it("accepts a plain variable for known apps and scopes", () => {
    const r = validateSharedVariable({ key: " ANALYTICS_ID ", value: "UA-1", scope: "env_prod", appIds: ["app_web", "app_web", "app_api"] }, known);
    expect(r).toEqual({ ok: true, value: { key: "ANALYTICS_ID", value: "UA-1", scope: "env_prod", appIds: ["app_api", "app_web"] } });
    expect(validateSharedVariable({ key: "A", value: "", scope: "preview", appIds: [] }, known).ok).toBe(true);
  });
  it("refuses bad names, reserved names, values, scopes and apps", () => {
    expect(validateSharedVariable({ key: "1A", value: "x", appIds: [] }, known)).toEqual({ ok: false, error: "variable_key_invalid" });
    expect(validateSharedVariable({ key: "PORT", value: "x", appIds: [] }, known)).toEqual({ ok: false, error: "variable_key_reserved" });
    expect(validateSharedVariable({ key: "V19_X", value: "x", appIds: [] }, known)).toEqual({ ok: false, error: "variable_key_reserved" });
    expect(validateSharedVariable({ key: "A", value: "x".repeat(4097), appIds: [] }, known)).toEqual({ ok: false, error: "variable_value_invalid" });
    expect(validateSharedVariable({ key: "A", value: 1, appIds: [] }, known)).toEqual({ ok: false, error: "variable_value_invalid" });
    expect(validateSharedVariable({ key: "A", value: "x", scope: "preview:main", appIds: [] }, known)).toEqual({ ok: false, error: "scope_invalid" });
    expect(validateSharedVariable({ key: "A", value: "x", scope: "env_other", appIds: [] }, known)).toEqual({ ok: false, error: "scope_invalid" });
    expect(validateSharedVariable({ key: "A", value: "x", appIds: ["app_other"] }, known)).toEqual({ ok: false, error: "app_invalid" });
    expect(validateSharedVariable({ key: "A", value: "x" }, known)).toEqual({ ok: false, error: "app_invalid" });
    const many = Array.from({ length: 101 }, (_, i) => `a${i}`);
    expect(validateSharedVariable({ key: "A", value: "x", appIds: many }, { ...known, appIds: many })).toEqual({ ok: false, error: "too_many_apps" });
  });
});

describe("layering", () => {
  const shared = [v({}), v({ id: "sv2", key: "DB_HOST", value: "db.prod", scope: "env_prod" }), v({ id: "sv3", key: "API_URL", value: "https://preview-api", scope: "preview" }), v({ id: "sv4", key: "ONLY_ADMIN", appIds: ["app_admin"] })];

  it("gives an app only the shared variables linked to it", () => {
    expect(sharedLayerFor(shared, "app_web")).toEqual({ "*": { ANALYTICS_ID: "UA-1" }, env_prod: { DB_HOST: "db.prod" }, preview: { API_URL: "https://preview-api" } });
    expect(sharedLayerFor(shared, "app_admin")).toEqual({ "*": { ONLY_ADMIN: "UA-1" } });
    expect(sharedLayerFor(shared, "app_none")).toEqual({});
  });

  it("puts shared values above the environment and under the app's own, which always wins", () => {
    const layer = sharedLayerFor(shared, "app_web");
    const env: Array<[string, string]> = [["ANALYTICS_ID", "from-env"], ["DB_HOST", "from-env"], ["LOG", "info"]];
    // No own variables: shared beats the environment.
    expect(Object.fromEntries(mergeConfig(env, withShared(layer, {}), "env_prod"))).toEqual({ ANALYTICS_ID: "UA-1", DB_HOST: "db.prod", LOG: "info" });
    // The app's own value for all environments beats a shared value scoped to one environment.
    const own = { "*": { DB_HOST: "own-db" } };
    expect(Object.fromEntries(mergeConfig(env, withShared(layer, own), "env_prod"))).toEqual({ ANALYTICS_ID: "UA-1", DB_HOST: "own-db", LOG: "info" });
    // The app's own value for one environment beats a shared one for all environments there only.
    const ownProd = { env_prod: { ANALYTICS_ID: "UA-prod" } };
    expect(Object.fromEntries(mergeConfig(env, withShared(layer, ownProd), "env_prod")).ANALYTICS_ID).toBe("UA-prod");
    expect(Object.fromEntries(mergeConfig(env, withShared(layer, ownProd), "env_dev")).ANALYTICS_ID).toBe("UA-1");
  });

  it("gives previews the shared variables scoped to previews, under the app's own", () => {
    const layer = sharedLayerFor(shared, "app_web");
    expect(Object.fromEntries(previewConfig([], withShared(layer, {}), "env_dev", null))).toEqual({ ANALYTICS_ID: "UA-1", API_URL: "https://preview-api" });
    expect(Object.fromEntries(previewConfig([], withShared(layer, { "*": { API_URL: "own" } }), "env_dev", null)).API_URL).toBe("own");
    expect(Object.fromEntries(previewConfig([], withShared(layer, { preview: { API_URL: "own-preview" } }), "env_dev", null)).API_URL).toBe("own-preview");
  });

  it("names the linked apps whose own variable hides a shared one", () => {
    const byId = { app_web: { "*": { ANALYTICS_ID: "own" } }, app_api: { env_dev: { ANALYTICS_ID: "own" } } };
    expect(overriddenIn(v({}), byId)).toEqual(["app_web"]);
    expect(overriddenIn(v({ scope: "env_dev" }), byId)).toEqual(["app_web", "app_api"]);
  });

  it("shows shared values as their own source in the matrix, beaten by the app's", () => {
    const m = variableMatrix({
      environments: [{ environmentId: "env_prod", environmentName: "Production", tier: "prod", variables: [{ key: "DB_HOST", value: "from-env" }], running: null }],
      appVariables: { "*": { LOG: "debug" }, env_prod: { ANALYTICS_ID: "own" } },
      sharedVariables: { "*": { ANALYTICS_ID: "UA-1", LOG: "info" }, env_prod: { DB_HOST: "db.prod" } },
      secrets: [],
    });
    const cell = (k: string) => m.rows.find((r) => r.key === k)!.cells.env_prod;
    expect(cell("DB_HOST")).toMatchObject({ source: "shared", value: "db.prod", overrides: "environment" });
    expect(cell("ANALYTICS_ID")).toMatchObject({ source: "app_env", value: "own", overrides: "shared" });
    expect(cell("LOG")).toMatchObject({ source: "app_all", value: "debug", overrides: "shared" });
  });
});

describe("sharedChangeSummary", () => {
  it("says names and counts, never values", () => {
    const x = { key: "ANALYTICS_ID", scope: "*", appIds: ["a", "b"] };
    expect(sharedChangeSummary("saved", x, "all environments", null)).toBe("Added shared variable ANALYTICS_ID (all environments) to 2 apps; it reaches them on their next deploy");
    expect(sharedChangeSummary("saved", x, "all environments", ["a", "c"])).toBe("Updated shared variable ANALYTICS_ID (all environments), now on 2 apps (1 linked, 1 unlinked); it applies from their next deploy");
    expect(sharedChangeSummary("removed", { ...x, appIds: ["a"] }, "Production", null)).toBe("Removed shared variable ANALYTICS_ID (Production) from 1 app; it leaves them on their next deploy");
  });
});
