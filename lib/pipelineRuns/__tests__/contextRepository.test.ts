import { describe, expect, it } from "vitest";
import { chooseContextRepository } from "../contextRepository";
import { repositoryChoiceNote } from "../repositoryMemory";

import type { RunListItem } from "../runGraph";

const run = (status: RunListItem["status"], createdAt: string): Pick<RunListItem, "status" | "createdAt"> => ({ status, createdAt });

describe("chooseContextRepository", () => {
  it("opens the only repository without sampling anything", () => {
    expect(chooseContextRepository([{ fullName: "acme/web", runs: null }], null)).toEqual({ fullName: "acme/web", reason: "only" });
  });

  it("prefers a repository with a run in progress over the remembered one", () => {
    const choice = chooseContextRepository([
      { fullName: "acme/web", runs: [run("success", "2026-12-06T10:00:00Z")] },
      { fullName: "acme/api", runs: [run("running", "2026-12-06T09:00:00Z")] },
    ], "acme/web");
    expect(choice).toEqual({ fullName: "acme/api", reason: "running" });
  });

  it("uses the remembered repository when nothing is running, matching case-insensitively", () => {
    const choice = chooseContextRepository([
      { fullName: "acme/web", runs: [run("success", "2026-12-06T10:00:00Z")] },
      { fullName: "acme/api", runs: [run("failed", "2026-12-05T10:00:00Z")] },
    ], "ACME/API");
    expect(choice).toEqual({ fullName: "acme/api", reason: "preferred" });
  });

  it("falls back to the newest activity, then the first connected repository", () => {
    expect(chooseContextRepository([
      { fullName: "acme/web", runs: [run("success", "2026-12-04T10:00:00Z")] },
      { fullName: "acme/api", runs: [run("success", "2026-12-06T10:00:00Z")] },
    ], "acme/gone")).toEqual({ fullName: "acme/api", reason: "recent" });
    expect(chooseContextRepository([
      { fullName: "acme/web", runs: null },
      { fullName: "acme/api", runs: [] },
    ], null)).toEqual({ fullName: "acme/web", reason: "newest" });
  });
});

describe("repositoryChoiceNote", () => {
  it("explains only the choices a person could not guess", () => {
    expect(repositoryChoiceNote("running")).toMatch(/run in progress/);
    expect(repositoryChoiceNote("preferred")).toMatch(/last picked/);
    expect(repositoryChoiceNote("recent")).toMatch(/most recently/);
    expect(repositoryChoiceNote("only")).toBeNull();
    expect(repositoryChoiceNote("requested")).toBeNull();
    expect(repositoryChoiceNote(undefined)).toBeNull();
  });
});
