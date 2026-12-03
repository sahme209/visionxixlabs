import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { kubernetesRolloutWorkflow, ROLLOUT_STRATEGIES } from "../kubernetesRolloutTemplates";

const base = { namespace: "shop", deployment: "checkout", container: "web" };
describe("Kubernetes rollout workflow templates", () => {
  it.each(ROLLOUT_STRATEGIES.map((s) => s.id))("generates valid, credential-free YAML for %s", (strategy) => {
    const r = kubernetesRolloutWorkflow({ ...base, strategy });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = parse(r.yaml);
    expect(doc.on.workflow_dispatch.inputs.image.required).toBe(false); // V19 sends a digest instead
    expect(doc.permissions).toEqual({ contents: "read" });
    expect(doc.concurrency.group).toBe("v19-k8s-shop-checkout");
    expect(doc.jobs.deploy.env).toMatchObject({ NS: "shop", DEPLOY: "checkout", CONTAINER: "web" });
    expect(r.yaml).not.toMatch(/uses:/); // no third-party actions
    expect(r.yaml).toContain("secrets.KUBE_CONFIG");
    expect(r.yaml).toContain('[[ "$IMAGE" =~');
    expect(r.filename).toBe(`v19-k8s-${strategy.replace("_", "-")}-checkout.yml`);
  });
  it("encodes each strategy's safety behaviour", () => {
    const yaml = (strategy: "rolling" | "blue_green" | "canary" | "v19_canary") => { const r = kubernetesRolloutWorkflow({ ...base, strategy, canaryReplicas: 2, observeMinutes: 3 }); return r.ok ? r.yaml : ""; };
    expect(yaml("rolling")).toContain("rollout undo");
    expect(yaml("blue_green")).toMatch(/selector\.slot[\s\S]*rollout status[\s\S]*patch service/);
    const canary = yaml("canary");
    expect(canary).toContain("--replicas=2");
    expect(canary).toContain("seq 1 3");
    expect(parse(canary).jobs.deploy.steps.at(-1)).toMatchObject({ name: "Scale canary to zero", if: "always()" });
  });
  it("refuses names that are not Kubernetes names and clamps numbers", () => {
    for (const bad of [{ namespace: "Shop" }, { deployment: "a;rm -rf" }, { container: "${{ secrets.X }}" }, { deployment: "x".repeat(51) }]) {
      expect(kubernetesRolloutWorkflow({ ...base, ...bad, strategy: "rolling" }).ok).toBe(false);
    }
    expect(kubernetesRolloutWorkflow({ ...base, strategy: "nope" as never }).ok).toBe(false);
    const r = kubernetesRolloutWorkflow({ ...base, strategy: "canary", canaryReplicas: 99, observeMinutes: 0, timeoutMinutes: 999 });
    expect(r.ok && r.yaml.includes("--replicas=10") && r.yaml.includes("seq 1 1") && r.yaml.includes("--timeout=60m")).toBe(true);
  });

  describe("canary driven by V19", () => {
    const step = (name: string) => { const r = kubernetesRolloutWorkflow({ ...base, strategy: "v19_canary" }); if (!r.ok) throw new Error(r.error); return parse(r.yaml).jobs.deploy.steps.find((s: { name: string }) => s.name === name) as { run: string; env: Record<string, string> }; };
    // Runs the real traffic loop with fake curl/kubectl/sleep. Each answer line is V19's JSON reply, or FAIL for no answer.
    const runLoop = (answers: string[], prometheus = "http://prom") => {
      const dir = mkdtempSync(join(tmpdir(), "v19-canary-")); const bin = join(dir, "bin");
      execFileSync("mkdir", ["-p", bin]);
      writeFileSync(join(dir, "answers"), answers.join("\n") + "\n");
      writeFileSync(join(bin, "curl"), `#!/bin/bash
echo "$*" >> "${dir}/curl.log"
if [[ "$*" == *"/api/v1/query"* ]]; then echo '{"data":{"result":[{"value":[0,"500"]}]}}'; exit 0; fi
N=$(cat "${dir}/n" 2>/dev/null || echo 0); N=$((N+1)); echo $N > "${dir}/n"
LINE=$(sed -n "\${N}p" "${dir}/answers")
[ -z "$LINE" ] || [ "$LINE" = FAIL ] && exit 22
echo "$LINE"`);
      writeFileSync(join(bin, "kubectl"), `#!/bin/bash\necho "$*" >> "${dir}/kubectl.log"`);
      writeFileSync(join(bin, "sleep"), "#!/bin/bash\nexit 0");
      for (const f of ["curl", "kubectl", "sleep"]) chmodSync(join(bin, f), 0o755);
      const s = step("Shift traffic as V19 decides");
      execFileSync("bash", ["-e", "-c", s.run], { env: { PATH: `${bin}:${process.env.PATH}`, NS: "shop", DEPLOY: "checkout", EXECUTION: "exec_1", V19_OUTPUTS_KEY: "k", V19_URL: "https://v19.test", PROMETHEUS_URL: prometheus, RUNNER_TEMP: dir } as unknown as NodeJS.ProcessEnv, stdio: "pipe" });
      const read = (f: string) => existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "";
      return { outcome: read("v19-rollout").trim(), kubectl: read("kubectl.log"), curl: read("curl.log") };
    };
    const ans = (action: string, weight: number) => JSON.stringify({ ok: true, data: { action, weight, reason: "r" } });

    it("moves traffic only to the weights V19 returns, then promotes", () => {
      const r = runLoop([ans("advance", 5), ans("wait", 5), ans("advance", 25), ans("promote", 100)]);
      expect(r.outcome).toBe("promote");
      expect(r.kubectl.match(/canary-weight=\d+/g)).toEqual(["canary-weight=5", "canary-weight=25"]);
      expect(r.curl).toContain('"candidate":{"requests":500,"errors":500}');
      expect(r.curl).toContain("https://v19.test/api/v1/deployments/exec_1/rollout");
    });
    it("rolls back when V19 says so, on an unexpected answer, and after ten missed answers", () => {
      expect(runLoop([ans("advance", 5), ans("rollback", 0)]).outcome).toBe("rollback");
      expect(runLoop([ans("advance", 500)]).outcome).toBe("rollback");
      expect(runLoop([ans("explode", 5)]).outcome).toBe("rollback");
      const missed = runLoop(Array(10).fill("FAIL"));
      expect(missed.outcome).toBe("rollback");
      expect(missed.kubectl).toBe("");
      expect(runLoop([...Array(9).fill("FAIL"), ans("promote", 100)]).outcome).toBe("promote");
    });
    it("reports no metrics without Prometheus, so V19 can hold rather than promote blind", () => {
      const r = runLoop([ans("rollback", 0)], "");
      expect(r.curl).toContain('"candidate":null,"baseline":null');
      expect(r.curl).not.toContain("/api/v1/query");
    });
    it("refuses to run without a V19 dispatch", () => {
      const s = step("Shift traffic as V19 decides");
      expect(() => execFileSync("bash", ["-e", "-c", s.run], { env: { PATH: process.env.PATH, EXECUTION: "", V19_OUTPUTS_KEY: "k" } as unknown as NodeJS.ProcessEnv, stdio: "pipe" })).toThrow();
    });
  });
});
