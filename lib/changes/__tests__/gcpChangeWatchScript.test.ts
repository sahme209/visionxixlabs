import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const script = readFileSync(join(process.cwd(), "public/gcp/v19-change-watch.sh"), "utf8");

it("pushes only Admin Activity changes, signed for the workspace audience, with no API key", () => {
  expect(script).toContain("cloudaudit.googleapis.com%2Factivity");
  expect(script).toContain("severity<ERROR");
  expect(script).toContain('--push-auth-token-audience="v19-change-watch:${WORKSPACE}"');
  expect(script).toContain("https://visionxixlabs.com/api/v1/changes/observed/gcp");
  expect(script).toContain("roles/iam.serviceAccountTokenCreator");
  expect(script).not.toMatch(/api[_-]?key|Authorization:/i);
});

it("validates its inputs and can remove everything it created", () => {
  expect(script).toMatch(/^#!\/usr\/bin\/env bash\nset|^#!\/usr\/bin\/env bash/);
  expect(script).toContain("set -euo pipefail");
  expect(script).toContain("--remove");
  for (const cmd of ["logging sinks delete", "pubsub subscriptions delete", "pubsub topics delete", "iam service-accounts delete"]) expect(script).toContain(cmd);
});
