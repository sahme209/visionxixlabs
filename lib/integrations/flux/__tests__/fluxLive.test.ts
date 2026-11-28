/**
 * Live acceptance of the read-only Flux client against real Flux controllers in a throwaway kind
 * cluster (.github/workflows/gitops-live-acceptance.yml). Skipped everywhere else.
 *
 * Uses the unmodified FluxClient and compareGitops. The API server is a local kind address, which
 * validateFluxApiBaseUrl deliberately refuses in production (private hosts are blocked), so the client
 * is constructed directly; that URL check has its own unit tests. The token belongs to a ServiceAccount
 * whose Role can only get/list Kustomizations in flux-system.
 */
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { FluxClient, FLUX_KUSTOMIZE_API } from "../fluxClient";
import { commitFromRevision, compareGitops } from "@/lib/releaseops/gitopsObservation";

const url = process.env.FLUX_API_URL, token = process.env.FLUX_READER_TOKEN ?? "", expected = (process.env.FLUX_EXPECTED_COMMIT ?? "").toLowerCase();
const observations: Array<{ name: string; detail: string }> = [];
const note = (name: string, detail: unknown) => observations.push({ name, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
afterAll(() => { if (url && process.env.FLUX_RECEIPT) writeFileSync(process.env.FLUX_RECEIPT, JSON.stringify({ schema: "v19.gitops-live-acceptance/1", controller: "flux", observations }, null, 2)); });

describe.skipIf(!url)("Flux live acceptance", () => {
  const client = new FluxClient(url ?? "https://unused.invalid", "flux-system", { authMode: "bearer", token });

  it("reads the live Kustomization: ready, not suspended, and the exact applied commit", async () => {
    const list = await client.listKustomizations();
    const k = list.find((x) => x.name === "podinfo");
    note("kustomizations", list);
    expect(k).toBeDefined();
    expect(k!.ready).toBe("Ready");
    expect(k!.suspended).toBe(false);
    expect(commitFromRevision(k!.appliedRevision)).toBe(expected);
    const verdict = compareGitops(expected, { controller: "flux", name: k!.name, appliedCommit: commitFromRevision(k!.appliedRevision), healthy: true });
    note("verdict for the recorded commit", verdict);
    expect(verdict.state).toBe("matches");
  });

  it("the token V19 holds cannot trigger a reconcile, suspend, or read secrets", async () => {
    const patch = await fetch(`${url}/apis/${FLUX_KUSTOMIZE_API}/namespaces/flux-system/kustomizations/podinfo`, {
      method: "PATCH", headers: { authorization: `Bearer ${token}`, "content-type": "application/merge-patch+json" },
      body: JSON.stringify({ spec: { suspend: true } }),
    });
    const secrets = await fetch(`${url}/api/v1/namespaces/flux-system/secrets`, { headers: { authorization: `Bearer ${token}` } });
    note("PATCH suspend with the read-only token", String(patch.status));
    note("GET secrets with the read-only token", String(secrets.status));
    expect(patch.status).toBe(403);
    expect(secrets.status).toBe(403);
  });

  it("is scoped to one namespace", async () => {
    const res = await fetch(`${url}/apis/${FLUX_KUSTOMIZE_API}/namespaces/default/kustomizations`, { headers: { authorization: `Bearer ${token}` } });
    note("GET kustomizations in another namespace", String(res.status));
    expect(res.status).toBe(403);
  });
});
