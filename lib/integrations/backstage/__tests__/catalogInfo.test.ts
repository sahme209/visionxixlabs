import { describe, expect, it } from "vitest";
import { displayRef, parseCatalogInfo } from "../catalogInfo";

describe("Backstage catalog-info.yaml", () => {
  it("reads owner, system and lifecycle from the Component", () => {
    const text = `apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: checkout-api
spec:
  type: service
  owner: group:default/payments
  system: commerce
  lifecycle: production
`;
    expect(parseCatalogInfo(text)).toEqual({ name: "checkout-api", owner: "payments", system: "commerce", lifecycle: "production" });
  });
  it("prefers the Component in a multi-document file", () => {
    const text = `kind: System
metadata: { name: commerce }
spec: { owner: platform }
---
kind: Component
metadata: { name: web }
spec: { owner: team-web, lifecycle: experimental }
`;
    expect(parseCatalogInfo(text)).toMatchObject({ name: "web", owner: "team-web", lifecycle: "experimental" });
  });
  it("ignores unsafe or malformed values and invalid YAML", () => {
    expect(parseCatalogInfo("kind: Component\nmetadata: { name: '<script>' }\nspec: { owner: 'a b c' }\n")).toBeNull();
    expect(parseCatalogInfo("kind: [unclosed")).toBeNull();
    expect(parseCatalogInfo("")).toBeNull();
  });
  it("does not expand alias bombs", () => {
    const bomb = "a: &a [x,x,x,x,x,x,x,x,x,x]\n" + Array.from({ length: 30 }, (_, i) => `b${i}: &b${i} [*${i === 0 ? "a" : `b${i - 1}`},*${i === 0 ? "a" : `b${i - 1}`}]`).join("\n");
    expect(parseCatalogInfo(bomb)).toBeNull();
  });
  it("shortens entity references for display", () => {
    expect(displayRef("user:default/ana")).toBe("ana");
    expect(displayRef("payments")).toBe("payments");
  });
});
