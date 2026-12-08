// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RegulationPage from "../[regulation]/page";
import { GET as getSampleCsv } from "../[regulation]/sample-pack.csv/route";
import { ReadinessCheck, readinessCsv, readinessSummary } from "../[regulation]/ReadinessCheck";
import { READINESS_QUESTIONS, REGULATION_PAGES, regulationControlRows } from "@/lib/marketing/regulationPages";
import { describeException, samplePack, samplePackCsv } from "@/lib/marketing/samplePack";
import { REGULATOR_FRAMEWORKS } from "@/lib/compliance/regulatorPack";

afterEach(cleanup);

const controlsFor = (slug: string) => {
  const p = REGULATION_PAGES.find((x) => x.slug === slug)!;
  return regulationControlRows(p).map((r) => ({ key: r.key, name: r.name, reference: r.reference, question: READINESS_QUESTIONS[r.key], v19: r.v19 }));
};

describe("sample evidence pack", () => {
  it("runs the real builder, is stable, and shows exceptions for every framework", () => {
    for (const f of REGULATOR_FRAMEWORKS) {
      const p = samplePack(f);
      expect(p.digest).toBe(samplePack(f).digest);
      expect(p.organizationId.startsWith("ws_sandbox_")).toBe(true);
      expect(p.controls).toHaveLength(7);
      expect(p.controls.some((c) => c.exceptions.length > 0)).toBe(true);
      expect(samplePackCsv(f).split("\n")[0]).toMatch(/^# SAMPLE DATA/);
    }
    expect(describeException("observed:obs_1")).toBe("Change seen in cloud audit logs obs_1");
  });

  it.each(REGULATION_PAGES.map((p) => p.slug))("%s labels the sample and serves its CSV", async (slug) => {
    const p = REGULATION_PAGES.find((x) => x.slug === slug)!;
    const html = renderToStaticMarkup(await RegulationPage({ params: Promise.resolve({ regulation: slug }) }));
    expect(html).toContain("Sample data");
    expect(html).toContain(samplePack(p.framework).digest);
    expect(html).toContain(`/change-safety/${slug}/sample-pack.csv`);
    expect(html).toContain('id="readiness"');
    const res = await getSampleCsv(new Request("https://x.test"), { params: Promise.resolve({ regulation: slug }) });
    expect(res.headers.get("content-disposition")).toContain(`v19-sample-${slug}-evidence-pack.csv`);
    expect(await res.text()).toBe(samplePackCsv(p.framework));
  });

  it("refuses an unknown regulation", async () => {
    expect((await getSampleCsv(new Request("https://x.test"), { params: Promise.resolve({ regulation: "fedramp" }) })).status).toBe(404);
  });
});

describe("readiness self-check", () => {
  it("summarises gaps from the answers only", () => {
    const controls = controlsFor("dora");
    expect(readinessSummary(controls, {})).toMatchObject({ answered: 0, total: 7, strong: 0, gaps: [] });
    const s = readinessSummary(controls, { recorded: "yes", tested: "no", reviewed: "partly" });
    expect(s.answered).toBe(3);
    expect(s.gaps.map((g) => g.key)).toEqual(["tested", "reviewed"]);
    expect(s).toMatchObject({ missing: 1, sometimes: 1 });
  });

  it("lists controls not done today before ones done sometimes, keeping question order within each", () => {
    const controls = controlsFor("dora");
    const s = readinessSummary(controls, { recorded: "partly", tested: "no", reviewed: "partly" });
    expect(s.gaps.map((g) => g.key)).toEqual(["tested", "recorded", "reviewed"]);
    expect(s).toMatchObject({ missing: 1, sometimes: 2 });
  });

  it("exports the visitor's own answers as a formula-safe CSV", () => {
    const controls = controlsFor("sox");
    const csv = readinessCsv("SOX", controls, { recorded: "yes", tested: "no" });
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("not an assessment");
    expect(lines[1]).toBe(`"Framework","Reference","Control","Question","Your answer","What V19 would record"`);
    expect(lines).toHaveLength(2 + controls.length);
    expect(csv).toContain(`"Yes, every time"`);
    expect(csv).toContain(`"No"`);
    expect(csv).toContain(`"Not answered"`);
    const risky = readinessCsv("SOX", [{ ...controls[0], name: "=HYPERLINK(1)" }], {});
    expect(risky).toContain(`"'=HYPERLINK(1)"`);
  });

  it("shows each gap with what V19 records, and starts over", () => {
    const controls = controlsFor("sox");
    render(createElement(ReadinessCheck, { short: "SOX", controls }));
    for (const c of controls) fireEvent.click(screen.getAllByLabelText("Yes, every time")[controls.indexOf(c)]);
    expect(screen.getByRole("status").textContent).toContain("7 of 7 controls answered");
    const tested = screen.getByRole("group", { name: new RegExp(READINESS_QUESTIONS.tested.slice(0, 20)) });
    fireEvent.click(tested.querySelector('input[value="no"]')!);
    const status = screen.getByRole("status").textContent!;
    expect(status).toContain("6 of 7");
    expect(status).toContain("not done today");
    expect(status).toContain(controls.find((c) => c.key === "tested")!.v19);
    expect(status).toContain("nothing is sent or saved");
    expect(screen.getByRole("button", { name: "Download your answers (CSV)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByRole("status").textContent).toContain("Answer the questions above");
  });
  it("on phones moves to the next unanswered question after each answer", () => {
    const controls = controlsFor("sox");
    const { container } = render(createElement(ReadinessCheck, { short: "SOX", controls }));
    const current = () => [...container.querySelectorAll('.readiness-steps > li')].findIndex((li) => li.getAttribute("data-current") === "true");
    expect(current()).toBe(0);
    expect(screen.getByText(`Question 1 of ${controls.length}`)).toBeTruthy();
    fireEvent.click(screen.getAllByLabelText("Yes, every time")[0]);
    expect(current()).toBe(1);
    fireEvent.click(screen.getAllByLabelText("No")[2]);
    expect(current()).toBe(3); // the next unanswered one after question 3
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(current()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(current()).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(current()).toBe(0);
  });
});
