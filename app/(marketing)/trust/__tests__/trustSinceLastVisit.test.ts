// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TRUST_VISIT_KEY, TrustSinceLastVisit } from "../TrustOverview";
import { parseTrustVisitMemory, trustChanges, trustVisitMemory, unseenTrustChanges } from "@/lib/trust/trustChanges";

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("changes since the last visit", () => {
  const all = trustChanges();

  it("shows nothing on a first visit or when nothing is new", () => {
    expect(unseenTrustChanges(null)).toBeNull();
    expect(unseenTrustChanges(trustVisitMemory("2026-12-07"))).toBeNull();
  });

  it("counts unseen changes exactly by id, names subprocessor changes and links to the changes page", () => {
    const sub = all.find((c) => c.source === "subprocessor")!;
    const other = all.find((c) => c.source !== "subprocessor")!;
    const memory = { visited: "2026-12-01", ids: all.filter((c) => c !== sub && c !== other).map((c) => c.id) };
    const unseen = unseenTrustChanges(memory)!;
    expect(unseen.count).toBe(2);
    expect(unseen.subprocessorChanges).toBe(1);
    expect(unseen.text).toBe("2 new changes since your last visit on 2026-12-01, including 1 subprocessor change");
    expect(unseen.href).toBe("/trust/changes?since=2026-12-01");
  });

  it("treats malformed storage as a first visit", () => {
    for (const raw of [null, "", "{", "[]", '{"visited":"2026-13-40","ids":[]}', '{"visited":"2026-12-01","ids":[1]}']) {
      expect(parseTrustVisitMemory(raw)).toBeNull();
    }
    expect(parseTrustVisitMemory('{"visited":"2026-12-01","ids":["a"]}')).toEqual({ visited: "2026-12-01", ids: ["a"] });
  });

  it("renders nothing on a first visit, then remembers this visit", async () => {
    const { container } = render(createElement(TrustSinceLastVisit, { today: "2026-12-07" }));
    await waitFor(() => expect(window.localStorage.getItem(TRUST_VISIT_KEY)).not.toBeNull());
    expect(container.textContent).toBe("");
    expect(parseTrustVisitMemory(window.localStorage.getItem(TRUST_VISIT_KEY))?.ids.length).toBe(all.length);
  });

  it("renders the count and link for a returning visitor", async () => {
    window.localStorage.setItem(TRUST_VISIT_KEY, JSON.stringify({ visited: "2026-12-05", ids: all.slice(1).map((c) => c.id) }));
    render(createElement(TrustSinceLastVisit, { today: "2026-12-07" }));
    const link = await screen.findByRole("link", { name: /1 new change since your last visit on 2026-12-05/ });
    expect(link.getAttribute("href")).toBe("/trust/changes?since=2026-12-05");
  });
});
