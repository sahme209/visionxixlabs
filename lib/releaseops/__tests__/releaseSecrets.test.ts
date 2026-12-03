import { describe, expect, it } from "vitest";
import { normalizeSecretName, pickSecrets, secretContext, secretReadAllowed, v19SecretRefs, validateSecretInput } from "../releaseSecrets";
import { parseSecretReference, resolveCommandFor } from "../secretReferences";

describe("built-in secrets store", () => {
  it("validates names and values", () => {
    expect(validateSecretInput("db-password", "x")).toBeNull();
    expect(validateSecretInput("DB", "x")).toBe("invalid_name");
    expect(validateSecretInput(normalizeSecretName(" DB_PASSWORD "), "x")).toBeNull();
    expect(normalizeSecretName("DB_PASSWORD")).toBe("db_password");
    expect(validateSecretInput("../x", "x")).toBe("invalid_name");
    expect(validateSecretInput("db", "")).toBe("invalid_value");
    expect(validateSecretInput("db", "x".repeat(32_769))).toBe("value_too_large");
  });
  it("binds the ciphertext to workspace, name and environment", () => {
    expect(secretContext("org1", "db", "")).toBe("release-secret:org1:db:*");
    expect(secretContext("org1", "db", "env1")).not.toBe(secretContext("org2", "db", "env1"));
  });
  it("finds secret://v19/ references and prefers the environment's own secret", () => {
    expect(v19SecretRefs([{ key: "A", value: "secret://v19/db" }, { key: "B", value: "secret://aws-sm/x" }, { key: "C", value: "plain" }])).toEqual({ A: "db" });
    const picked = pickSecrets([{ name: "db", environmentId: "" }, { name: "db", environmentId: "prod" }, { name: "db", environmentId: "dev" }, { name: "api", environmentId: "" }], "prod");
    expect(picked.get("db")?.environmentId).toBe("prod");
    expect(picked.get("api")?.environmentId).toBe("");
    expect(pickSecrets([{ name: "db", environmentId: "dev" }], "prod").size).toBe(0);
  });
  it("lets only a running, recent deployment read", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    expect(secretReadAllowed({ status: "in_progress", createdAt: new Date("2026-12-03T11:00:00Z") }, now)).toBeNull();
    expect(secretReadAllowed({ status: "completed", createdAt: now }, now)).toBe("deployment_finished");
    expect(secretReadAllowed({ status: "queued", createdAt: new Date("2026-12-03T05:00:00Z") }, now)).toBe("secret_read_window_closed");
  });
  it("is a recognised secret reference with a resolve command", () => {
    const ref = parseSecretReference("secret://v19/db-password")!;
    expect(ref).toEqual({ provider: "v19", path: "db-password", field: null });
    expect(parseSecretReference("secret://v19/DB")).toBeNull();
    expect(parseSecretReference("secret://v19/db#field")).toBeNull();
    expect(resolveCommandFor(ref)).toContain("/api/v1/deployments/$V19_EXECUTION/secrets");
  });
});
