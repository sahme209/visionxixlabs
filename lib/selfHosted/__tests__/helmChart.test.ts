import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The chart ships its own copies of the backup scripts (Helm can only read files inside the chart).
describe("Helm chart", () => {
  it("carries the same backup and restore scripts as the compose kit", () => {
    for (const f of ["backup.sh", "restore.sh", "offsite.sh"]) {
      expect(readFileSync(`deploy/helm/v19/files/${f}`, "utf8"), f).toBe(readFileSync(`deploy/self-hosted/${f}`, "utf8"));
    }
  });
});
