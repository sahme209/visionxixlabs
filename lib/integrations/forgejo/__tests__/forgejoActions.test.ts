import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const m = vi.hoisted(() => ({ audit: vi.fn(async (): Promise<boolean> => true) }));
vi.mock("@/lib/db", () => ({ prisma: {
  repository: { findMany: vi.fn(async () => [{ id: "repo1", remoteOwner: "acme", remoteName: "api", remoteUrl: "https://code.example.com/acme/api.git" }]) },
} }));
vi.mock("../forgejoConnection", () => ({ loadForgejoCredential: vi.fn(async () => ({ baseUrl: "https://code.example.com", token: "tok" })) }));
vi.mock("@/lib/releaseops/auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { formatDuration, parseJobLog, secondsBetween, stripAnsi } from "../actionLog";
import { createForgejoActionsClient, isWorkflowFile, normalizeRunState, workflowFile } from "../forgejoActionsClient";
import { dispatchWorkflowFromV19, loadActionsHome, loadRun, mergeWorkflows, readJobLogText, workflowsOnRef } from "../forgejoActions";
import { codeActionsPath, codeRunPath, v19RunPathForTarget } from "../codePaths";

/** A real failed job log from an act_runner 0.2.11 run (Gitea 1.25.5). */
const REAL_FAILED_LOG = "2026-12-05T09:19:20.8634868Z v19-test(version:v0.2.11) received task 7 of job integration, be triggered by event: workflow_dispatch\n2026-12-05T09:19:20.8638110Z workflow prepared\n2026-12-05T09:19:20.8639067Z evaluating expression 'success()'\n2026-12-05T09:19:20.8639684Z expression 'success()' evaluated to 'true'\n2026-12-05T09:19:20.8643385Z evaluating expression ''\n2026-12-05T09:19:20.8643705Z expression '' evaluated to 'true'\n2026-12-05T09:19:20.8643817Z ⭐ Run Main Prepare\n2026-12-05T09:19:20.8645429Z expression 'echo \"Preparing ${{ inputs.suite }} suite\"' rewritten to 'format('echo \"Preparing {0} suite\"', inputs.suite)'\n2026-12-05T09:19:20.8645555Z evaluating expression 'format('echo \"Preparing {0} suite\"', inputs.suite)'\n2026-12-05T09:19:20.8645838Z expression 'format('echo \"Preparing {0} suite\"', inputs.suite)' evaluated to '%!t(string=echo \"Preparing payments suite\")'\n2026-12-05T09:19:20.8645952Z Wrote command \\n\\necho \"Preparing payments suite\"\\n\\n to 'workflow/0.sh'\n2026-12-05T09:19:20.8660499Z Preparing payments suite\n2026-12-05T09:19:20.8679291Z ::group::Payments\n2026-12-05T09:19:20.8679667Z charge retries ok\n2026-12-05T09:19:20.8679813Z ::endgroup::\n2026-12-05T09:19:20.8680108Z ::warning::slow test charge_timeout took 4s\n2026-12-05T09:19:20.8680200Z Error: expected 5 attempts, got 6\n2026-12-05T09:19:20.8683880Z Cleaning up container for job integration\n2026-12-05T09:19:20.8697820Z 🏁  Job failed\n2026-12-05T09:19:20.8698602Z Job 'integration' failed\n";

const STEPPED_LOG = [
  "2026-12-05T10:00:00Z runner-1(version:v0.2.11) received task 3 of job build, be triggered by event: push",
  "2026-12-05T10:00:01Z \u001b[32mPulling image\u001b[0m",
  "2026-12-05T10:00:02Z ⭐ Run Main Install",
  "2026-12-05T10:00:02Z [command]/usr/bin/npm ci",
  "2026-12-05T10:00:40Z added 812 packages",
  "2026-12-05T10:00:41Z ✅  Success - Main Install [39.1s]",
  "2026-12-05T10:00:41Z ⭐ Run Main Test",
  "2026-12-05T10:00:42Z ##[group]Unit tests",
  "2026-12-05T10:00:50Z FAIL src/pay.test.ts",
  "2026-12-05T10:00:51Z ##[endgroup]",
  "2026-12-05T10:00:52Z ❌  Failure - Main Test [11s]",
  "2026-12-05T10:00:53Z Cleaning up container for job build",
  "2026-12-05T10:00:54Z 🏁  Job failed",
].join("\r\n") + "\n";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const run = (id: number, over: Record<string, unknown> = {}) => ({
  id, run_number: id, display_title: `Run ${id}\nmore`, path: "ci.yml@refs/heads/main", event: "push", head_branch: "main", head_sha: "a".repeat(40),
  status: "completed", conclusion: "success", actor: { login: "lee" }, started_at: "2026-12-05T10:00:00Z", completed_at: "2026-12-05T10:02:05Z",
  html_url: `https://code.example.com/acme/api/actions/runs/${id}`, ...over,
});

function server(opts: { tasksOnly?: boolean; log?: string } = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const fetchImpl = vi.fn(async (url: URL | string, init?: RequestInit) => {
    const u = new URL(String(url));
    const path = u.pathname;
    calls.push({ method: init?.method ?? "GET", path: path + u.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const base = "/api/v1/repos/acme/api";
    if (path === base) return json({ name: "api", full_name: "acme/api", html_url: "https://code.example.com/acme/api", default_branch: "main" });
    if (path === `${base}/branches`) return json([{ name: "main", commit: { id: "a".repeat(40) } }, { name: "feature", commit: { id: "b".repeat(40) } }]);
    if (path === `${base}/actions/workflows`) return json({ workflows: [{ id: "ci.yml", name: "CI", path: ".gitea/workflows/ci.yml", state: "active", html_url: "https://code.example.com/acme/api/actions?workflow=ci.yml" }, { id: "../evil", name: "x", path: "x" }] });
    if (path === `${base}/contents/.forgejo/workflows`) return new Response(null, { status: 404 });
    if (path === `${base}/contents/.gitea/workflows`) return json(u.searchParams.get("ref") === "feature"
      ? [{ name: "ci.yml", path: ".gitea/workflows/ci.yml", type: "file", size: 10 }, { name: "nightly.yaml", path: ".gitea/workflows/nightly.yaml", type: "file", size: 10 }, { name: "README.md", path: ".gitea/workflows/README.md", type: "file", size: 1 }]
      : [{ name: "ci.yml", path: ".gitea/workflows/ci.yml", type: "file", size: 10 }]);
    if (path === `${base}/actions/runs`) {
      if (opts.tasksOnly) return new Response(null, { status: 404 });
      const rows = [run(12, { status: "in_progress", conclusion: null }), run(11, { conclusion: "failure", path: "nightly.yaml@refs/heads/feature", head_branch: "feature" }), run(10)];
      return json({ workflow_runs: rows, total_count: 40 });
    }
    if (path === `${base}/actions/tasks`) return json({ workflow_runs: [
      { id: 3, run_number: 7, workflow_id: "ci.yml", name: "lint", status: "success", head_branch: "main", display_title: "Fix", created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:01:00Z", url: "https://code.example.com/acme/api/actions/runs/7" },
      { id: 4, run_number: 7, workflow_id: "ci.yml", name: "test", status: "failure", head_branch: "main", display_title: "Fix", created_at: "2026-12-05T10:00:00Z", updated_at: "2026-12-05T10:02:00Z", url: "https://evil.example/x" },
      { id: 5, run_number: 6, workflow_id: "ci.yml", name: "lint", status: "running", head_branch: "feature", display_title: "WIP", created_at: "2026-12-05T09:00:00Z", updated_at: "2026-12-05T09:01:00Z" },
    ] });
    const runMatch = path.match(/^\/api\/v1\/repos\/acme\/api\/actions\/runs\/(\d+)(\/jobs|\/artifacts)?$/);
    if (runMatch) {
      const id = Number(runMatch[1]);
      if (id > 100) return new Response(null, { status: 404 });
      if (runMatch[2] === "/jobs") return json({ jobs: [
        { id: 31, run_id: id, name: "lint", status: "completed", conclusion: "success", labels: ["ubuntu"], runner_name: "r1", started_at: "2026-12-05T10:00:00Z", completed_at: "2026-12-05T10:00:30Z", html_url: "https://code.example.com/acme/api/actions/runs/11/jobs/0" },
        { id: 32, run_id: id, name: "test", status: "completed", conclusion: "failure", labels: [], runner_name: "", html_url: "https://code.example.com/acme/api/actions/runs/11/jobs/1" },
      ] });
      if (runMatch[2] === "/artifacts") return json({ artifacts: [{ id: 5, name: "coverage", size_in_bytes: 2048, expired: false, expires_at: "2026-12-20T00:00:00Z" }] });
      return json(run(id, { conclusion: "failure" }));
    }
    if (path === `${base}/actions/jobs/32/logs`) return new Response(opts.log ?? STEPPED_LOG, { status: 200 });
    if (path === `${base}/actions/jobs/31/logs`) return new Response(null, { status: 404 });
    if (/\/actions\/workflows\/[^/]+\/dispatches$/.test(path)) return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

describe("parseJobLog", () => {
  it("splits a stepped log into setup, steps and Complete job, with status and timing", () => {
    const parsed = parseJobLog(STEPPED_LOG);
    expect(parsed.result).toBe("failed");
    expect(parsed.lineCount).toBe(13);
    expect(parsed.sections.map((s) => [s.title, s.status])).toEqual([["Set up job", "success"], ["Install", "success"], ["Test", "failure"], ["Complete job", "failure"]]);
    const install = parsed.sections[1];
    expect(install.lines.map((l) => [l.kind, l.text])).toEqual([["command", "/usr/bin/npm ci"], ["plain", "added 812 packages"]]);
    expect(formatDuration(secondsBetween(install.startedAt, install.endedAt))).toBe("39s");
    const test = parsed.sections[2];
    expect(test.lines.map((l) => l.kind)).toEqual(["group", "error"]);
    expect(parsed.sections[0].lines.map((l) => [l.kind, l.text])).toEqual([["runner", expect.stringContaining("received task 3")], ["plain", "Pulling image"]]);
    expect(test.lines[1].number).toBe(9);
  });

  it("reads a real runner log: warnings and errors are found and the step is marked failed", () => {
    const parsed = parseJobLog(REAL_FAILED_LOG);
    expect(parsed.result).toBe("failed");
    const prepare = parsed.sections.find((s) => s.title === "Prepare");
    expect(prepare?.status).toBe("failure");
    const kinds = prepare?.lines.map((l) => [l.kind, l.text]) ?? [];
    expect(kinds).toContainEqual(["warning", "slow test charge_timeout took 4s"]);
    expect(kinds).toContainEqual(["error", "Error: expected 5 attempts, got 6"]);
    expect(kinds).toContainEqual(["group", "Payments"]);
    expect(kinds).toContainEqual(["plain", "Preparing payments suite"]);
    expect(prepare?.lines.filter((l) => l.kind === "runner").length).toBeGreaterThan(0);
    expect(parsed.sections.at(-1)?.title).toBe("Complete job");
  });

  it("keeps only the last lines of a huge log, numbered as in the original", () => {
    const rows = Array.from({ length: 50_010 }, (_, i) => `line ${i + 1}`).join("\n");
    const parsed = parseJobLog(rows);
    expect(parsed.truncated).toBe(true);
    expect(parsed.lineCount).toBe(50_010);
    expect(parsed.sections[0].lines[0]).toMatchObject({ number: 11, text: "line 11" });
  });

  it("formats durations and strips colour codes", () => {
    expect(stripAnsi("\u001b[31mred\u001b[0m")).toBe("red");
    expect(formatDuration(185)).toBe("3m 05s");
    expect(formatDuration(3720)).toBe("1h 02m");
    expect(formatDuration(null)).toBe("");
    expect(secondsBetween("2026-12-05T10:00:10Z", "2026-12-05T10:00:00Z")).toBeNull();
  });
});

describe("actions client", () => {
  it("normalizes states from old and new servers", () => {
    expect(normalizeRunState("success", null)).toEqual({ status: "completed", conclusion: "success" });
    expect(normalizeRunState("running", null)).toEqual({ status: "in_progress", conclusion: null });
    expect(normalizeRunState("completed", "failure")).toEqual({ status: "completed", conclusion: "failure" });
    expect(workflowFile("ci.yml@refs/heads/main")).toBe("ci.yml");
    expect(isWorkflowFile("deploy.yaml")).toBe(true);
    expect(isWorkflowFile("../x.yml")).toBe(false);
  });

  it("rebuilds runs from tasks on older servers", async () => {
    const { fetchImpl } = server({ tasksOnly: true });
    const client = createForgejoActionsClient({ baseUrl: "https://code.example.com", token: "tok" } as never, { owner: "acme", name: "api" }, { fetchImpl });
    const listed = await client.listRuns(1, {});
    expect(listed.source).toBe("tasks");
    expect(listed.runs.map((r) => [r.number, r.status, r.conclusion])).toEqual([[7, "completed", "failure"], [6, "in_progress", null]]);
    expect(listed.runs[0].htmlUrl).toBe("https://code.example.com/acme/api/actions/runs/7");
    expect((await client.listRuns(1, { branch: "feature" })).runs.map((r) => r.number)).toEqual([6]);
  });
});

describe("Actions loaders", () => {
  it("lists runs, server workflows (safe ids only) and workflows only on the filtered branch", async () => {
    const { fetchImpl, calls } = server();
    const home = await loadActionsHome("org", "acme", "api", 1, { status: "failure", branch: "feature" }, fetchImpl);
    if (!home.ok) throw new Error(home.error);
    expect(home.data.workflows.map((w) => w.id)).toEqual(["ci.yml", "nightly.yaml"]);
    expect(home.data.total).toBe(40);
    expect(home.data.runs.map((r) => [r.id, r.workflow, r.status])).toEqual([[12, "ci.yml", "in_progress"], [11, "nightly.yaml", "completed"], [10, "ci.yml", "completed"]]);
    expect(home.data.runs[0].title).toBe("Run 12");
    expect(calls.find((c) => c.path.startsWith("/api/v1/repos/acme/api/actions/runs?"))?.path).toContain("status=failure");
    expect(mergeWorkflows([{ id: "a.yml", name: "A", path: "", state: "active", htmlUrl: "" }], [{ id: "a.yml", name: "a.yml", path: "", state: "active", htmlUrl: "" }])).toHaveLength(1);
  });

  it("opens a run on its first failed job, parses the log and lists artifacts", async () => {
    const { fetchImpl } = server();
    const loaded = await loadRun("org", "acme", "api", { id: 11 }, null, fetchImpl);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.data.job?.id).toBe(32);
    expect(loaded.data.jobs.map((j) => j.runner)).toEqual(["r1", null]);
    expect(loaded.data.artifacts).toEqual([{ id: 5, name: "coverage", size: 2048, expired: false, expiresAt: "2026-12-20T00:00:00Z" }]);
    expect(loaded.data.log && loaded.data.log !== "too_large" ? loaded.data.log.result : null).toBe("failed");
    const lint = await loadRun("org", "acme", "api", { id: 11 }, 31, fetchImpl);
    expect(lint.ok && lint.data.job?.id === 31 && lint.data.log === null).toBe(true);
  });

  it("finds a run by its number and reports missing runs", async () => {
    const { fetchImpl } = server();
    const byNumber = await loadRun("org", "acme", "api", { number: 10 }, null, fetchImpl);
    expect(byNumber.ok && byNumber.data.run.id).toBe(10);
    expect(await loadRun("org", "acme", "api", { number: 99 }, null, fetchImpl)).toEqual({ ok: false, error: "run_not_found" });
    expect(await loadRun("org", "acme", "api", { id: 500 }, null, fetchImpl)).toEqual({ ok: false, error: "run_not_found" });
    expect(await loadRun("org", "other", "repo", { id: 1 }, null, fetchImpl)).toEqual({ ok: false, error: "repository_not_registered" });
  });

  it("reads raw log text and says when a job has none", async () => {
    const { fetchImpl } = server();
    expect(await readJobLogText("org", "acme", "api", 32, fetchImpl)).toEqual({ ok: true, text: STEPPED_LOG });
    expect(await readJobLogText("org", "acme", "api", 31, fetchImpl)).toEqual({ ok: false, error: "log_not_found" });
  });
});

describe("dispatchWorkflowFromV19", () => {
  const base = { organizationId: "org", userId: "u1", userName: "Sam", repository: "acme/api", inputs: {} };

  it("runs a listed workflow, sends inputs and records an audit event", async () => {
    m.audit.mockClear();
    const { fetchImpl, calls } = server();
    expect(await dispatchWorkflowFromV19({ ...base, workflow: "ci.yml", ref: "main", inputs: { suite: "payments" }, fetchImpl })).toEqual({ ok: true });
    const sent = calls.find((c) => c.method === "POST");
    expect(sent).toEqual({ method: "POST", path: "/api/v1/repos/acme/api/actions/workflows/ci.yml/dispatches", body: { ref: "main", inputs: { suite: "payments" } } });
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "forgejo.workflow_dispatched", subjectId: "repo1", actorUserId: "u1", detailJson: { workflow: "ci.yml", ref: "main", inputs: ["suite"] } }));
  });

  it("accepts a workflow that only exists on the chosen branch", async () => {
    const { fetchImpl, calls } = server();
    expect(await dispatchWorkflowFromV19({ ...base, workflow: "nightly.yaml", ref: "feature", fetchImpl })).toEqual({ ok: true });
    expect(calls.some((c) => c.method === "POST" && c.path.endsWith("/nightly.yaml/dispatches"))).toBe(true);
  });

  it("refuses unknown workflows and branches without calling the server", async () => {
    const { fetchImpl, calls } = server();
    expect(await dispatchWorkflowFromV19({ ...base, workflow: "nightly.yaml", ref: "main", fetchImpl })).toEqual({ ok: false, error: "workflow_not_found" });
    expect(await dispatchWorkflowFromV19({ ...base, workflow: "ci.yml", ref: "gone", fetchImpl })).toEqual({ ok: false, error: "branch_not_found" });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("looks in .forgejo, then .gitea, then .github", async () => {
    const seen: string[] = [];
    const found = await workflowsOnRef({ listTree: async (_ref: string, path: string) => { seen.push(path); return path === ".github/workflows" ? [{ name: "a.yml", path: ".github/workflows/a.yml", kind: "file" }, { name: "sub", path: ".github/workflows/sub", kind: "dir" }] : null; } }, "main");
    expect(seen).toEqual([".forgejo/workflows", ".gitea/workflows", ".github/workflows"]);
    expect(found.map((w) => w.id)).toEqual(["a.yml"]);
  });
});

describe("Actions paths", () => {
  it("builds filter and run URLs and maps server check links to V19", () => {
    expect(codeActionsPath("acme", "api", { workflow: "ci.yml", status: "failure", page: 2 })).toBe("/control/code/acme/api/actions?workflow=ci.yml&status=failure&page=2");
    expect(codeRunPath("acme", "api", 11, 32)).toBe("/control/code/acme/api/actions/runs/11?job=32");
    expect(v19RunPathForTarget("https://code.example.com/acme/api/actions/runs/18/jobs/0", "https://code.example.com", "acme", "api")).toBe("/control/code/acme/api/actions/runs/18?by=number");
    expect(v19RunPathForTarget("https://evil.example/acme/api/actions/runs/18", "https://code.example.com", "acme", "api")).toBeNull();
  });
});
