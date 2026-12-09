// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SarifFindings } from "../ChecksBoard";
import { ALLOWED_FINDING_RE } from "@/lib/releaseops/deploymentChecks";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const sarif = { summary: "Trivy: 3 findings.", counted: { critical: 1, high: 0 }, newOnly: false, noBaseline: false, findings: [
  { tool: "Trivy", ruleId: "CVE-low", severity: "low", path: "a.ts", line: 1, fingerprint: "aaaaaaaaaaaaaaaa", new: null, allowed: false },
  { tool: "Trivy", ruleId: "CVE-crit", severity: "critical", path: "b.ts", line: 9, fingerprint: "bbbbbbbbbbbbbbbb", new: null, allowed: false },
  { tool: "Trivy", ruleId: "CVE-ok", severity: "critical", path: "c.ts", line: null, fingerprint: "cccccccccccccccc", new: null, allowed: true },
] };

describe("SarifFindings", () => {
  it("leads with why it blocks and lists the deciding finding first", () => {
    render(createElement(SarifFindings, { sarif, status: "failed", statusReason: "over_findings_limit", spec: { maxCritical: 0, maxHigh: 0 }, canEdit: false }));
    expect(screen.getByText(/^Blocks the release: 1 critical finding \(limit 0\)/)).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items[0]).toContain("CVE-crit");
    expect(items[0]).toContain("counts toward the limit");
    expect(items[2]).toContain("allowed");
    expect(screen.queryByRole("button", { name: "Copy allow line" })).toBeNull();
  });
  it("copies an allow line for owners and admins and says what to do next", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(createElement(SarifFindings, { sarif, status: "failed", statusReason: "over_findings_limit", spec: { maxCritical: 0, maxHigh: 0 }, canEdit: true }));
    const buttons = screen.getAllByRole("button", { name: "Copy allow line" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(screen.getByText(/Copied. Paste it into Allowed findings/)).toBeTruthy());
    const line = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(line.startsWith("bbbbbbbbbbbbbbbb ")).toBe(true);
    expect(ALLOWED_FINDING_RE.test(`${line}False positive in a test fixture`)).toBe(true);
  });
  it("says so when copying fails", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    render(createElement(SarifFindings, { sarif, status: "failed", statusReason: "over_findings_limit", spec: { maxCritical: 0, maxHigh: 0 }, canEdit: true }));
    fireEvent.click(screen.getByRole("button", { name: "Copy allow line" }));
    await waitFor(() => expect(screen.getByText(/Copying didn't work here/)).toBeTruthy());
  });
});
