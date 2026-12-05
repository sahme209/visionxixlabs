// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TamperDemo } from "../TamperDemo";

afterEach(cleanup);
const verdict = () => screen.getByRole("status");

describe("TamperDemo", () => {
  it("verifies the untouched chain and detects each kind of tampering where it happens", async () => {
    render(createElement(TamperDemo));
    await screen.findByText(/All three seals verify/);
    fireEvent.click(screen.getByRole("button", { name: /Change who approved/ }));
    expect(await screen.findByText(/Seal 2 no longer verifies/)).toBe(verdict());
    fireEvent.click(screen.getByRole("button", { name: /Delete an event/ }));
    expect(await screen.findByText(/Seal 3 no longer verifies/)).toBe(verdict());
    fireEvent.click(screen.getByRole("button", { name: /Rewrite a seal too/ }));
    expect(await screen.findByText(/seal 3 no longer links to it/)).toBe(verdict());
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await screen.findByText(/All three seals verify/);
  });
  it("says it is sample data and evidence, not prevention", () => {
    render(createElement(TamperDemo));
    expect(screen.getByText(/Sample data, hashed in your browser/).textContent).toMatch(/do not stop someone/);
  });
});
