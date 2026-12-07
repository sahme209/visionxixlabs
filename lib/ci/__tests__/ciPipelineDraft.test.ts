import { describe, expect, it } from "vitest";
import { parsePipeline } from "../ciKernel";
import { draftPipeline, pipelineBranch, pipelineChanges, pipelinePullRequest, pipelineText } from "../ciPipelineDraft";

const ours = parsePipeline(JSON.stringify({ image: "node:24-bookworm", packages: ["jq"], env: { NODE_OPTIONS: "--max-old-space-size=8192" }, steps: [{ name: "Install", run: "npm ci" }, { name: "Tests", run: "npx vitest run", timeoutMinutes: 30 }] }));
if (!ours.ok) throw new Error("fixture");

describe("draftPipeline", () => {
  it("builds the same file the runner parses, dropping empty rows and defaults", () => {
    const d = draftPipeline({ image: "node:22-bookworm", timeoutMinutes: "", packages: ["jq", " ", "jq"], steps: [{ name: " Install ", run: "npm ci", timeoutMinutes: "" }, { name: "", run: "", timeoutMinutes: "" }, { name: "Tests", run: "npm test", timeoutMinutes: "15" }] });
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(JSON.parse(d.text)).toEqual({ image: "node:22-bookworm", packages: ["jq"], steps: [{ name: "Install", run: "npm ci" }, { name: "Tests", run: "npm test", timeoutMinutes: 15 }] });
    expect(parsePipeline(d.text)).toEqual({ ok: true, pipeline: d.pipeline });
  });

  it("refuses what the runner would refuse", () => {
    expect(draftPipeline({ image: "node:24-alpine", steps: [{ name: "a", run: "b" }] })).toEqual({ ok: false, error: "pipeline_invalid_image" });
    expect(draftPipeline({ steps: [] })).toEqual({ ok: false, error: "pipeline_no_steps" });
    expect(draftPipeline({ steps: [{ name: "Tests", run: "   " }] })).toEqual({ ok: false, error: "pipeline_invalid_step" });
    expect(draftPipeline({ packages: ["Bad Name"], steps: [{ name: "a", run: "b" }] })).toEqual({ ok: false, error: "pipeline_invalid_packages" });
    expect(draftPipeline({ steps: [{ name: "a", run: "b", timeoutMinutes: "90" }] })).toEqual({ ok: false, error: "pipeline_invalid_timeout" });
    expect(draftPipeline({ env: { PATH: "/x" }, steps: [{ name: "a", run: "b" }] })).toEqual({ ok: false, error: "pipeline_invalid_env" });
  });

  it("round-trips an existing file without changes", () => {
    const again = draftPipeline({ ...ours.pipeline, steps: ours.pipeline.steps });
    expect(again.ok && again.text).toBe(pipelineText(ours.pipeline));
  });
});

describe("pipelineChanges", () => {
  it("describes a first file", () => {
    expect(pipelineChanges(null, ours.pipeline)).toEqual(["Turns on V19 Runner tests with 2 steps: Install, Tests"]);
  });

  it("lists added, changed, removed and reordered steps, packages and image", () => {
    const next = parsePipeline(JSON.stringify({ image: "node:22-bookworm", packages: ["python3"], env: { NODE_OPTIONS: "--max-old-space-size=8192" }, steps: [{ name: "Tests", run: "npx vitest run --shard 1/2", timeoutMinutes: 30 }, { name: "Type check", run: "npx tsc --noEmit" }] }));
    if (!next.ok) throw new Error("fixture");
    expect(pipelineChanges(ours.pipeline, next.pipeline)).toEqual([
      "Image node:24-bookworm → node:22-bookworm",
      "Installs python3",
      "No longer installs jq",
      'Changes step "Tests": npx vitest run --shard 1/2',
      'Adds step "Type check": npx tsc --noEmit',
      'Removes step "Install"',
    ]);
    expect(pipelineChanges(ours.pipeline, ours.pipeline)).toEqual([]);
  });

  it("notices a pure reorder", () => {
    const swapped = { ...ours.pipeline, steps: [...ours.pipeline.steps].reverse() };
    expect(pipelineChanges(ours.pipeline, swapped)).toEqual(["Changes the order of the steps"]);
  });
});

describe("pull request text", () => {
  it("uses a v19/ branch and says what changes", () => {
    expect(pipelineBranch(new Date("2026-12-06T09:41:07Z"))).toBe("v19/test-steps-20261206-0941");
    const pr = pipelinePullRequest("acme/web", ['Adds step "Lint": npm run lint'], "sam@example.test");
    expect(pr.title).toBe('Test steps: Adds step "Lint": npm run lint');
    expect(pr.body).toContain("- Adds step \"Lint\": npm run lint");
    expect(pr.body).toContain("only edits `.v19/ci.json`");
    expect(pipelinePullRequest("acme/web", ["a", "b"], "x").title).toBe("Update V19 Runner test steps");
  });
});
