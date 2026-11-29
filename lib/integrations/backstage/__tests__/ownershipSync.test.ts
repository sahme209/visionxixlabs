import { describe, expect, it, vi } from "vitest";
import { syncOwnership, type FileRead, type SyncRepository } from "../ownershipSync";

const repo = (id: string): SyncRepository => ({ id, fullName: `acme/${id}`, defaultBranch: "main" });
const CATALOG = "kind: Component\nmetadata: { name: api }\nspec: { owner: group:default/payments, system: commerce, lifecycle: production }\n";

function deps(files: Record<string, FileRead>) {
  const save = vi.fn(async () => {});
  return { save, d: { now: () => new Date("2026-11-29T00:00:00Z"), save, readFile: async (r: SyncRepository, p: string) => files[`${r.id}:${p}`] ?? { ok: false as const, error: "github_404: Not Found" } } };
}

describe("ownership sync", () => {
  it("records catalog ownership and CODEOWNERS presence", async () => {
    const { d, save } = deps({ "api:catalog-info.yaml": { ok: true, content: CATALOG }, "api:.github/CODEOWNERS": { ok: true, content: "* @acme/payments" } });
    expect(await syncOwnership(d, [repo("api")])).toEqual({ scanned: 1, withCatalog: 1, withCodeowners: 1, unreadable: 0 });
    expect(save).toHaveBeenCalledWith("api", { catalog: { name: "api", owner: "payments", system: "commerce", lifecycle: "production" }, codeownersPresent: true, syncedAt: new Date("2026-11-29T00:00:00Z") });
  });
  it("finds CODEOWNERS in its other locations and clears missing values", async () => {
    const { d, save } = deps({ "web:docs/CODEOWNERS": { ok: true, content: "*" } });
    await syncOwnership(d, [repo("web")]);
    expect(save).toHaveBeenCalledWith("web", expect.objectContaining({ catalog: null, codeownersPresent: true }));
  });
  it("keeps previous values when a repository cannot be read", async () => {
    const { d, save } = deps({ "x:catalog-info.yaml": { ok: false, error: "github_installation_not_found" } });
    expect(await syncOwnership(d, [repo("x"), repo("y")])).toMatchObject({ scanned: 2, unreadable: 1 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("y", expect.anything());
  });
});
