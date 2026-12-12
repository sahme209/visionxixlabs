// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/components/cockpit/AuditorRoomPanel", () => ({ AuditorRoomPanel: () => createElement("section", { id: "auditor-room" }, "Auditor room") }));
vi.mock("@/components/cockpit/EvidenceSchedulesPanel", () => ({ EvidenceSchedulesPanel: () => createElement("section", null, "Scheduled evidence delivery") }));
import { AuditorEvidenceSections } from "../AuditorEvidenceSections";

afterEach(cleanup);

it("keeps the evidence an auditor asks for together, in the order they ask", () => {
  render(createElement(AuditorEvidenceSections, { canReviewAccess: true }));
  const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  expect(headings).toEqual(["Export release evidence", "Change-management report", "V19 change tickets", "Regulator evidence pack", "User access review"]);
  const release = screen.getByRole("button", { name: "Download evidence pack" }).closest("form")!;
  expect(release.getAttribute("action")).toBe("/api/control/releases/evidence-pack");
  expect(release.getAttribute("method")).toBe("get");
  expect((screen.getByLabelText(/Full commit SHA/) as HTMLInputElement).pattern).toBe("[0-9a-fA-F]{40}");
  // The paid auditor room sits right under the free regulator pack, never before it.
  const pack = screen.getByRole("heading", { name: "Regulator evidence pack" });
  const room = document.getElementById("auditor-room")!;
  expect(Boolean(pack.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
});

it("shows the user access review only to people who can download it", () => {
  render(createElement(AuditorEvidenceSections, { canReviewAccess: false }));
  expect(screen.queryByRole("heading", { name: "User access review" })).toBeNull();
});
