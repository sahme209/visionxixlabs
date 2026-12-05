/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FirstReceiptCard } from "../FirstReceiptCard";

afterEach(cleanup);
const sha = "b".repeat(40);

it("links the first deploy to its evidence pack and says what is in it", () => {
  render(createElement(FirstReceiptCard, { deploy: { repository: "acme/api", commit: sha, environment: "Staging", outcome: "Succeeded", at: "2026-12-04T12:00:00Z" } }));
  expect(screen.getByRole("heading", { name: "acme/api to Staging" })).toBeTruthy();
  expect(screen.getByText(/bbbbbbbbbbbb · Succeeded · Dec 4, 2026/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Download its receipt" }).getAttribute("href")).toBe(`/api/control/releases/evidence-pack?repository=acme%2Fapi&commit=${sha}`);
  expect(screen.getByRole("link", { name: "JSON" }).getAttribute("href")).toMatch(/format=json$/);
  expect(screen.getByText(/offline verifier/)).toBeTruthy();
});

it("renders nothing without a full commit", () => {
  const { container } = render(createElement(FirstReceiptCard, { deploy: { repository: "acme/api", commit: null, environment: null, outcome: "Queued", at: "2026-12-04T12:00:00Z" } }));
  expect(container.innerHTML).toBe("");
});
