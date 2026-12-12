import { describe, expect, it } from "vitest";
import { planVariableEdit, variableEditSentence } from "../hostingVariableEdit";

const envs = ["env-dev", "env-prod"];
const current = { "*": { LOG_LEVEL: "info" }, "env-prod": { API_URL: "https://api.acme.test" } };

describe("one app variable from the terminal", () => {
  it("adds, changes and leaves the rest alone", () => {
    const added = planVariableEdit(current, { action: "set", key: "FEATURE_X", value: "on", scope: "env-dev", plain: false }, envs);
    expect(added).toMatchObject({ ok: true, change: "added" });
    if (added.ok) expect(added.next).toEqual({ ...current, "env-dev": { FEATURE_X: "on" } });
    const changed = planVariableEdit(current, { action: "set", key: "LOG_LEVEL", value: "debug", scope: "*", plain: false }, envs);
    expect(changed).toMatchObject({ ok: true, change: "updated", next: { "*": { LOG_LEVEL: "debug" } } });
    expect(current["*"].LOG_LEVEL).toBe("info");
    expect(planVariableEdit(current, { action: "set", key: "LOG_LEVEL", value: "info", scope: "*", plain: false }, envs)).toMatchObject({ ok: true, change: "unchanged" });
  });

  it("removes, and drops an empty scope", () => {
    const out = planVariableEdit(current, { action: "remove", key: "API_URL", scope: "env-prod" }, envs);
    expect(out).toMatchObject({ ok: true, change: "removed" });
    if (out.ok) expect(out.next).toEqual({ "*": { LOG_LEVEL: "info" } });
    expect(planVariableEdit(current, { action: "remove", key: "API_URL", scope: "*" }, envs)).toMatchObject({ ok: false, error: "variable_not_found" });
  });

  it("holds back credentials unless the caller says plain, and keeps the cockpit's rules", () => {
    expect(planVariableEdit(current, { action: "set", key: "DB_PASSWORD", value: "x", scope: "*", plain: false }, envs)).toMatchObject({ ok: false, error: "looks_like_secret" });
    expect(planVariableEdit(current, { action: "set", key: "GREETING", value: "ghp_" + "a".repeat(30), scope: "*", plain: false }, envs)).toMatchObject({ ok: false, error: "looks_like_secret" });
    expect(planVariableEdit(current, { action: "set", key: "PUBLIC_KEY_ID", value: "abc", scope: "*", plain: true }, envs)).toMatchObject({ ok: true, change: "added" });
    expect(planVariableEdit(current, { action: "set", key: "PORT", value: "80", scope: "*", plain: false }, envs)).toMatchObject({ ok: false, error: "variable_key_reserved" });
    expect(planVariableEdit(current, { action: "set", key: "1BAD", value: "x", scope: "*", plain: false }, envs)).toMatchObject({ ok: false, error: "variable_key_invalid" });
    expect(planVariableEdit(current, { action: "set", key: "A", value: "x".repeat(4097), scope: "*", plain: false }, envs)).toMatchObject({ ok: false, error: "variable_value_invalid" });
    expect(planVariableEdit(current, { action: "set", key: "A", value: "x", scope: "env-other", plain: false }, envs)).toMatchObject({ ok: false, error: "scope_invalid" });
  });

  it("says what happened without the value", () => {
    expect(variableEditSentence("removed", "API_URL", "Production")).toBe("Removed API_URL in Production. It applies from the next deploy.");
    expect(variableEditSentence("unchanged", "A", "every environment")).toBe("A already has that value in every environment; nothing changed.");
  });
});
