/**
 * Live acceptance of the read-only Argo CD client against a real Argo CD in a throwaway kind cluster
 * (.github/workflows/gitops-live-acceptance.yml). Skipped everywhere else.
 *
 * Uses the unmodified ArgoCdClient and compareGitops. The base URL is a localhost port-forward, which
 * validateArgoCdBaseUrl deliberately refuses in production (private hosts are blocked), so the client
 * is constructed directly here; that URL check has its own unit tests.
 */
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { ArgoCdClient } from "../argoCdClient";
import { compareGitops } from "@/lib/releaseops/gitopsObservation";

const url = process.env.ARGOCD_URL, reader = process.env.ARGOCD_READER_TOKEN ?? "", expected = (process.env.EXPECTED_COMMIT ?? "").toLowerCase();
const receipt: Array<{ name: string; detail: string }> = [];
const note = (name: string, detail: unknown) => receipt.push({ name, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
afterAll(() => { if (url && process.env.RECEIPT) writeFileSync(process.env.RECEIPT, JSON.stringify({ schema: "v19.gitops-live-acceptance/1", controller: "argocd", observations: receipt }, null, 2)); });

describe.skipIf(!url)("Argo CD live acceptance", () => {
  const client = new ArgoCdClient(url ?? "https://unused.invalid", "default", { authMode: "bearer", token: reader });

  it("reads the live application, its sync, health and exact applied commit with a read-only token", async () => {
    const apps = await client.listApplications();
    const app = apps.find((a) => a.name === "guestbook");
    note("applications", apps);
    expect(app).toBeDefined();
    expect(app!.sync).toBe("Synced");
    expect(["Healthy", "Progressing"]).toContain(app!.health);
    expect(app!.observedRevision).toBe(expected);
    const verdict = compareGitops(expected, { controller: "argocd", name: app!.name, appliedCommit: app!.observedRevision, healthy: app!.health === "Healthy" });
    note("verdict for the recorded commit", verdict);
    expect(verdict.state === "matches" || verdict.state === "controller_unhealthy").toBe(true);
    const differs = compareGitops("0".repeat(40), { controller: "argocd", name: app!.name, appliedCommit: app!.observedRevision, healthy: true });
    note("verdict for a different recorded commit", differs);
    expect(differs.state).not.toBe("matches");
  });

  it("the token V19 holds cannot sync anything", async () => {
    const res = await fetch(`${url}/api/v1/applications/guestbook/sync`, { method: "POST", headers: { authorization: `Bearer ${reader}`, "content-type": "application/json" }, body: "{}" });
    note("POST sync with the read-only token", String(res.status));
    expect([401, 403]).toContain(res.status);
  });

  it("is scoped to one project", async () => {
    const other = await new ArgoCdClient(url ?? "", "other-project", { authMode: "bearer", token: reader }).listApplications();
    note("applications in other-project", String(other.length));
    expect(other).toEqual([]);
  });
});
