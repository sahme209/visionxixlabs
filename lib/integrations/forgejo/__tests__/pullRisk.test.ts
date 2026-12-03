import { describe, expect, it } from "vitest";
import { assessPullRisk, describePullRisk } from "../pullRisk";

const f = (path: string, additions = 10, deletions = 0, status: "added" | "deleted" | "modified" | "renamed" = "modified") => ({ path, status, additions, deletions });

describe("assessPullRisk", () => {
  it("calls a small change with tests low risk", () => {
    const risk = assessPullRisk({ files: [f("src/util.ts"), f("src/__tests__/util.test.ts")] });
    expect(risk.level).toBe("low");
    expect(risk.findings).toEqual([]);
    expect(describePullRisk(risk)).toBe("Low risk. 2 files, +20 −0. Nothing sensitive stood out.");
  });

  it("flags sensitive areas per file", () => {
    const risk = assessPullRisk({ files: [
      f("lib/auth/session.ts"), f("prisma/migrations/2026/migration.sql"), f(".github/workflows/deploy.yml"), f("infra/main.tf"),
      f("package-lock.json"), f(".forgejo/CODEOWNERS"), f("Dockerfile"), f("src/billing/invoice.ts"),
    ] });
    expect(new Set(risk.findings.map((x) => x.flag))).toEqual(new Set(["auth_or_security", "database_migration", "ci_pipeline", "infrastructure", "dependencies", "code_owners_file", "container", "payments", "no_tests"]));
    expect(risk.fileFlags["lib/auth/session.ts"]).toEqual(["auth_or_security"]);
    expect(risk.level).toBe("critical");
  });

  it("treats an added secret as critical and says where", () => {
    const risk = assessPullRisk({ files: [f("config.ts")], addedLines: [{ path: "config.ts", line: 4, text: "const key = \"AKIAABCDEFGHIJKLMNOP\";" }] });
    expect(risk.level).toBe("critical");
    expect(risk.findings[0]).toMatchObject({ flag: "possible_secret", where: ["config.ts:4"] });
    expect(risk.findings[0].text).toContain("AWS access key");
  });

  it("notes code changes without tests, size, deletions and .env files", () => {
    const risk = assessPullRisk({ files: [f("src/a.ts", 900, 300), f("src/old.ts", 0, 40, "deleted"), f(".env.production", 1)] });
    const flags = risk.findings.map((x) => x.flag);
    expect(flags).toEqual(expect.arrayContaining(["large_change", "no_tests", "deleted_files", "secrets_config"]));
    expect(risk.totals).toEqual({ files: 3, additions: 901, deletions: 340 });
  });

  it("is deterministic", () => {
    const input = { files: [f("lib/auth/a.ts"), f("b.ts")] };
    expect(assessPullRisk(input)).toEqual(assessPullRisk(input));
  });
});
