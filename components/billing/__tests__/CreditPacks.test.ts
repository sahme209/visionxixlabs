// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
import { CreditPacks } from "../CreditPacks";
import { packTokenEstimate } from "@/lib/billing/aiRateCard";

afterEach(cleanup);

describe("prepaid credit packs", () => {
  it("shows every pack with price, credit and a token estimate, with Buy buttons for owners and admins", () => {
    render(createElement(CreditPacks, { organizationId: "org_1", canManage: true, open: true }));
    for (const label of ["Buy $10", "Buy $40", "Buy $150", "Buy $500", "Buy $2,000", "Buy $10,000"]) expect(screen.getByRole("button", { name: label })).toBeTruthy();
    expect(screen.getByText("$10 of AI credit")).toBeTruthy();
    expect(screen.getAllByText(/input or .* output tokens on Claude Sonnet 5.5/)).toHaveLength(6);
    expect(screen.getByText(/\+ \$1,500 bonus credit/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Buy \$0/ })).toBeNull();
  });
  it("tells members who cannot buy, and everyone when purchases are closed, without Buy buttons", () => {
    render(createElement(CreditPacks, { organizationId: "org_1", canManage: false, open: true }));
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText(/Only workspace owners and admins can buy credits/)).toBeTruthy();
    cleanup();
    render(createElement(CreditPacks, { organizationId: "org_1", canManage: true, open: false }));
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Credit purchases are not open yet.")).toBeTruthy();
  });
  it("estimates tokens from the customer price (1.5x provider cost)", () => {
    expect(packTokenEstimate(1000)).toEqual({ model: "Claude Sonnet 5.5", inputTokens: 3_333_333, outputTokens: 666_666 });
    expect(packTokenEstimate(0)).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });
});
