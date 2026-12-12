import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(__dirname, "../../../deploy/terraform/v19-plan/approve.sh");

describe("deploy/terraform/v19-plan/approve.sh", () => {
  it("exits 0 only when V19 approved this exact plan and the plan file is unchanged", () => {
    const dir = mkdtempSync(join(tmpdir(), "v19-approve-"));
    try {
      mkdirSync(join(dir, "bin"));
      writeFileSync(join(dir, "bin", "terraform"), `#!/bin/bash
case "$2" in
  show) n=$(cat "${dir}/shows" 2>/dev/null || echo 0); echo $((n+1)) > "${dir}/shows"; if [ "\${CHANGE:-0}" = 1 ] && [ "$n" -ge 2 ]; then echo '{"x":2}'; else echo '{"x":1}'; fi;;
  workspace) echo default;;
esac
`, { mode: 0o755 });
      writeFileSync(join(dir, "bin", "curl"), `#!/bin/bash
echo "$*" >> "${dir}/curl.log"
for a in "$@"; do case "$a" in @*) cp "\${a#@}" "${dir}/last.json";; esac; done
case "$*" in
  *terraform/plans*) echo '{"ok":true,"digest":"${"d".repeat(64)}"}';;
  *gates/terraform*) printf '{"decision":"%s","message":"m","retryAfterSeconds":0}\\n' "$DECISION";;
esac
`, { mode: 0o755 });
      const run = (extra: Record<string, string>) => {
        rmSync(join(dir, "shows"), { force: true });
        return execFileSync("bash", [script, "infra", "v19.tfplan"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: {
          PATH: `${join(dir, "bin")}:${process.env.PATH}`, V19_URL: "https://v19.test", V19_API_KEY: "k", V19_ENVIRONMENT: "prod",
          V19_REPOSITORY: "acme/infra", V19_COMMIT: "a".repeat(40), V19_APPROVAL_WAIT_MINUTES: "1", ...extra,
        } as unknown as NodeJS.ProcessEnv });
      };
      expect(run({ DECISION: "approved" })).toContain("V19 approved plan dddddddddddd");
      expect(JSON.parse(readFileSync(join(dir, "last.json"), "utf8"))).toMatchObject({ repository: "acme/infra", root: "infra", environment: "prod", planDigest: "d".repeat(64) });
      expect(readFileSync(join(dir, "curl.log"), "utf8")).toContain("https://v19.test/api/v1/gates/terraform");
      expect(() => run({ DECISION: "refused" })).toThrow();
      expect(() => run({ DECISION: "approved", CHANGE: "1" })).toThrow();
      expect(() => run({ DECISION: "approved", V19_ENVIRONMENT: "" })).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
