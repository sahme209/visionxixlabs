import { describe, expect, it } from "vitest";
import { defaultDeployRepository } from "../../../desktop/src/components/deploy/EnvironmentDeployPanel";

const registered = ["acme/CibusBackend", "acme/v19-site", "acme/payments"];

describe("Deploy form default repository", () => {
  it("starts on the repository last deployed to this environment", () => {
    const executions = [
      { environmentId: "env_dev", repositoryFullName: "acme/payments", createdAt: "2026-12-07T10:00:00Z" },
      { environmentId: "env_dev", repositoryFullName: "acme/v19-site", createdAt: "2026-12-08T10:00:00Z" },
      { environmentId: "env_prod", repositoryFullName: "acme/payments", createdAt: "2026-12-09T10:00:00Z" },
    ];
    expect(defaultDeployRepository(registered, executions, "env_dev")).toBe("acme/v19-site");
  });
  it("falls back to the last deployed anywhere, matched case-insensitively", () => {
    expect(defaultDeployRepository(registered, [{ environmentId: "env_prod", repositoryFullName: "ACME/payments", createdAt: "2026-12-09T10:00:00Z" }], "env_dev")).toBe("acme/payments");
  });
  it("ignores repositories no longer registered and then uses the first registered", () => {
    expect(defaultDeployRepository(registered, [{ environmentId: "env_dev", repositoryFullName: "acme/gone", createdAt: "2026-12-09T10:00:00Z" }], "env_dev")).toBe("acme/CibusBackend");
    expect(defaultDeployRepository([], [], "env_dev")).toBe("");
  });
});
