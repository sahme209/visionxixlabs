import { describe, expect, it } from "vitest";
import {
  branchScope, isPreviewScope, MAX_PREVIEW_BRANCHES, mergeConfig, PREVIEW_SCOPE, previewConfig, scopeBranch, scopeLabel, validateVariables,
} from "@/lib/hosting/hostingOps";
import { planVariableEdit } from "@/lib/hosting/hostingVariableEdit";
import { previewVariablesOf } from "@/lib/hosting/hostingApi";

const envName = (id: string) => (id === "env_dev" ? "Development" : null);

describe("preview variable scopes", () => {
  it("recognises all previews and one branch, and nothing else", () => {
    expect(isPreviewScope(PREVIEW_SCOPE)).toBe(true);
    expect(isPreviewScope(branchScope("feature/checkout"))).toBe(true);
    expect(scopeBranch("preview:feature/checkout")).toBe("feature/checkout");
    expect(scopeBranch("preview:")).toBeNull();
    expect(scopeBranch("preview:bad..name")).toBeNull();
    expect(scopeBranch("env_dev")).toBeNull();
    expect(isPreviewScope("previews")).toBe(false);
  });

  it("labels every scope in plain words", () => {
    expect(scopeLabel("*", envName)).toBe("All environments");
    expect(scopeLabel("env_dev", envName)).toBe("Development");
    expect(scopeLabel("preview", envName)).toBe("All previews");
    expect(scopeLabel("preview:feature/checkout", envName)).toBe("Previews of feature/checkout");
    expect(scopeLabel("env_gone", envName)).toBe("Removed environment");
  });

  it("validates preview scopes and caps the number of branches", () => {
    expect(validateVariables({ preview: { A: "1" }, "preview:main": { B: "2" } }, ["env_dev"]).ok).toBe(true);
    expect(validateVariables({ "preview:": { A: "1" } }, [])).toEqual({ ok: false, error: "scope_invalid" });
    expect(validateVariables({ "preview:a b": { A: "1" } }, [])).toEqual({ ok: false, error: "scope_invalid" });
    const many = Object.fromEntries(Array.from({ length: MAX_PREVIEW_BRANCHES + 1 }, (_, i) => [branchScope(`b${i}`), { A: "1" }]));
    expect(validateVariables(many, [])).toEqual({ ok: false, error: "too_many_branches" });
    expect(validateVariables({ preview: { PORT: "1" } }, [])).toMatchObject({ ok: false, error: "variable_key_reserved" });
  });
});

describe("what a preview runs with", () => {
  const app = {
    "*": { API_URL: "https://api.acme.test", SHARED: "all" },
    env_dev: { API_URL: "http://dev-api" },
    env_prod: { API_URL: "https://prod-api" },
    preview: { API_URL: "https://preview-api", PREVIEW_ONLY: "yes" },
    "preview:feature/checkout": { FEATURE_CHECKOUT_V2: "on", PREVIEW_ONLY: "branch" },
  };
  const devPairs: Array<[string, string]> = [["API_URL", "env-value"], ["LOG_LEVEL", "debug"]];

  it("layers the first environment, the app, all previews, then the branch", () => {
    const map = Object.fromEntries(previewConfig(devPairs, app, "env_dev", "feature/checkout"));
    expect(map).toEqual({ API_URL: "https://preview-api", LOG_LEVEL: "debug", SHARED: "all", PREVIEW_ONLY: "branch", FEATURE_CHECKOUT_V2: "on" });
  });

  it("gives other branches and folder deploys only the all-previews layer", () => {
    const map = Object.fromEntries(previewConfig(devPairs, app, "env_dev", "main"));
    expect(map.FEATURE_CHECKOUT_V2).toBeUndefined();
    expect(map.PREVIEW_ONLY).toBe("yes");
    expect(Object.fromEntries(previewConfig(devPairs, app, "env_dev", null)).PREVIEW_ONLY).toBe("yes");
  });

  it("never lets preview variables reach an environment deploy", () => {
    const map = Object.fromEntries(mergeConfig(devPairs, app, "env_prod"));
    expect(map).toEqual({ API_URL: "https://prod-api", LOG_LEVEL: "debug", SHARED: "all" });
  });

  it("works with no environment and no app variables", () => {
    expect(previewConfig([], {}, null, "main")).toEqual([]);
  });
});

describe("changing one preview variable from the terminal", () => {
  it("adds to all previews or one branch, never touching environments", () => {
    const one = planVariableEdit({}, { action: "set", key: "FEATURE_X", value: "on", scope: "preview:feature/x", plain: false }, ["env_dev"]);
    expect(one).toEqual({ ok: true, next: { "preview:feature/x": { FEATURE_X: "on" } }, change: "added" });
    const all = planVariableEdit({ "*": { A: "1" } }, { action: "set", key: "A", value: "2", scope: "preview", plain: false }, []);
    expect(all).toMatchObject({ ok: true, next: { "*": { A: "1" }, preview: { A: "2" } }, change: "added" });
    const gone = planVariableEdit({ preview: { A: "2" } }, { action: "remove", key: "A", scope: "preview" }, []);
    expect(gone).toEqual({ ok: true, next: {}, change: "removed" });
  });

  it("still refuses credentials and bad branches", () => {
    expect(planVariableEdit({}, { action: "set", key: "STRIPE_SECRET", value: "x", scope: "preview", plain: false }, [])).toMatchObject({ ok: false, error: "looks_like_secret" });
    expect(planVariableEdit({}, { action: "set", key: "A", value: "x", scope: "preview:", plain: false }, [])).toMatchObject({ ok: false, error: "scope_invalid" });
  });
});

describe("previewVariablesOf", () => {
  it("lists all-preview variables and branches in order, skipping environments", () => {
    expect(previewVariablesOf({ "*": { A: "1" }, env_dev: { B: "2" }, preview: { C: "3" }, "preview:zeta": { D: "4" }, "preview:alpha": { E: "5" }, "preview:empty": {} }))
      .toEqual({ all: { C: "3" }, branches: [{ branch: "alpha", variables: { E: "5" } }, { branch: "zeta", variables: { D: "4" } }] });
    expect(previewVariablesOf({})).toEqual({ all: {}, branches: [] });
  });
});
