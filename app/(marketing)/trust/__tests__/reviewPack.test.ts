import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { GET as getReviewPack } from "../review-pack.zip/route";
import { GET as getPolicy } from "../policies/[slug]/route";
import { REVIEW_PACK_FILENAME, reviewPackFiles, subprocessorsCsv } from "@/lib/trust/reviewPack";
import { controlLibraryCsv } from "@/lib/trust/controlLibrary";
import { sharedResponsibilityCsv } from "@/lib/trust/sharedResponsibility";
import { questionnaireCsv } from "@/lib/trust/securityQuestionnaire";
import { dpaMarkdown } from "@/lib/trust/dpaTemplate";
import { SECURITY_POLICIES, SUBPROCESSORS } from "@/lib/trust/trustCenter";
import { TRUST_DOCUMENTS } from "@/lib/trust/documentLibrary";

const CERTIFICATION_CLAIM = /\b(SOC ?2 (Type I{1,2} )?(compliant|certified|report available)|ISO 27001 certified|STAR (certified|certification achieved)|audited by|we are compliant|guaranteed uptime)\b/i;

describe("security review pack", () => {
  const files = reviewPackFiles();

  it("holds the same documents as the individual downloads", async () => {
    expect(files["security-controls.csv"]).toBe(controlLibraryCsv());
    expect(files["shared-responsibility.csv"]).toBe(sharedResponsibilityCsv());
    expect(files["security-questionnaire.csv"]).toBe(questionnaireCsv());
    expect(files["dpa-template.md"]).toBe(dpaMarkdown());
    for (const p of SECURITY_POLICIES) {
      const res = await getPolicy(new Request("https://x.test"), { params: Promise.resolve({ slug: p.slug }) });
      expect(files[`policies/${p.id}-${p.file}`]).toBe(await res.text());
    }
    expect(subprocessorsCsv().split("\r\n").length - 2).toBe(SUBPROCESSORS.length);
    const csv = subprocessorsCsv();
    expect(csv.split("\r\n")[0]).toBe("name,purpose,data,location,in_use_from");
    for (const line of csv.trim().split("\r\n").slice(1)) expect(line).toMatch(/,(\d{4}-\d{2}-\d{2}|already in use)$/);
    expect(csv).toMatch(/^Amazon Web Services,.*,2026-12-21$/m);
  });

  it("has a manifest that matches every file", () => {
    const lines = files["MANIFEST.sha256"].trim().split("\n");
    expect(lines).toHaveLength(Object.keys(files).length - 1);
    for (const line of lines) {
      const [hash, name] = line.split("  ");
      expect(createHash("sha256").update(files[name], "utf8").digest("hex"), name).toBe(hash);
    }
  });

  it("says what is missing and claims no audit", () => {
    const readme = files["README.md"];
    expect(readme).toContain("No CPA firm");
    for (const d of TRUST_DOCUMENTS.filter((x) => x.access !== "download")) expect(readme).toContain(d.title);
    expect(readme).not.toMatch(CERTIFICATION_CLAIM);
  });

  it("serves a stable zip", async () => {
    const a = await getReviewPack();
    expect(a.headers.get("content-type")).toBe("application/zip");
    expect(a.headers.get("content-disposition")).toContain(REVIEW_PACK_FILENAME);
    const bytes = new Uint8Array(await a.arrayBuffer());
    expect([...bytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    const b = new Uint8Array(await (await getReviewPack()).arrayBuffer());
    expect(createHash("sha256").update(b).digest("hex")).toBe(createHash("sha256").update(bytes).digest("hex"));
  });
  it("points to the live incident list and uptime history instead of bundling them", () => {
    const files = reviewPackFiles();
    expect(files["README.md"]).toContain("https://visionxixlabs.com/status/incidents.csv");
    expect(files["README.md"]).toContain("https://visionxixlabs.com/status/history.csv");
    expect(Object.keys(files).some((f) => f.endsWith("incidents.csv") || f.endsWith("history.csv"))).toBe(false);
    expect(TRUST_DOCUMENTS.find((d) => d.id === "incidents")?.href).toBe("/status/incidents.csv");
  });
});
