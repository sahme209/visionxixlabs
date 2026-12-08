// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
// A router that is a new object on every call, as some hosts and mocks give: the timer must still be set up once.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
import { StatusLiveRefresh } from "@/components/status/StatusLiveRefresh";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  refresh.mockClear();
});

it("sets its timer up once and refreshes only after a minute while visible", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T23:00:10Z"));
  const setInterval = vi.spyOn(window, "setInterval");
  const { container } = render(createElement(StatusLiveRefresh, { generatedAt: "2026-12-07T23:00:00.000Z", label: "23:00 UTC" }));
  expect(container.textContent).toContain("(just now)");
  expect(setInterval).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(refresh).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(30_000); });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("(1 min ago)");
  expect(setInterval).toHaveBeenCalledTimes(1);
  setInterval.mockRestore();
});
