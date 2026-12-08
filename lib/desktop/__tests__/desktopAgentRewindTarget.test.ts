import { describe, expect, it } from "vitest";
import { rewindTargetAfter, type BuildWriteEvent } from "../../../desktop/src/components/AgentBuildWorkspace";

const files = (createdAt: string, branch: string, paths: string[], repository = "acme/widgets"): BuildWriteEvent => ({ actionId: createdAt, createdAt, kind: "files", repository, branch, files: paths.map(path => ({ path, isNew: false, added: 1, removed: 0 })) });

describe("rewindTargetAfter", () => {
  const events = [
    files("2026-12-06T10:00:10Z", "v19/login", ["src/a.ts"]),
    files("2026-12-06T10:05:10Z", "v19/login", ["src/a.ts", "src/b.ts"]),
  ];
  it("points at the Agent branch written after the message, counting every file changed since", () => {
    expect(rewindTargetAfter("2026-12-06T10:00:00Z", events)).toEqual({ repository: "acme/widgets", branch: "v19/login", before: "2026-12-06T10:00:00.000Z", files: 2 });
    expect(rewindTargetAfter("2026-12-06T10:05:00Z", events)).toMatchObject({ files: 2 });
  });
  it("offers nothing after the last write, without a time, or for a non-Agent branch", () => {
    expect(rewindTargetAfter("2026-12-06T10:06:00Z", events)).toBeNull();
    expect(rewindTargetAfter(undefined, events)).toBeNull();
    expect(rewindTargetAfter("2026-12-06T09:00:00Z", [files("2026-12-06T10:00:10Z", "main", ["src/a.ts"])])).toBeNull();
  });
});
