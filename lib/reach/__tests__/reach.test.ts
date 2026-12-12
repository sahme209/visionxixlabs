import { summarizeCommits } from "../commitList";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildReach, flagChangeSentence, reachEvidenceLine, reachGlance, rhCloseUp, RH_LANES, secretChangeSentence } from "../reach";
import { renderReach, type RhH } from "../reachRender";
import { reachFixture } from "./reachFixtures";
import { checkUndo } from "../../undoCheck/undoKernel";
import { reviewKubernetes } from "../../kubeReview/kubeReviewKernel";
import { reviewDependencies } from "../../depReview/depReviewKernel";
import { reviewWorkflows } from "../../workflowReview/workflowReviewKernel";
import { reviewDockerfiles } from "../../imageReview/imageReviewKernel";
import { reviewTerraform } from "../../tfReview/tfReviewKernel";
import { judgeTfPlans, parseTfPlanUpload } from "../../tfPlan/tfPlanKernel";

describe("Reach kernel", () => {
  it("fans out one row per lane and says what it reaches", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.rows.map((r) => r.lane)).toEqual(RH_LANES.map((l) => l.key));
    expect(scene.headline).toBe("Reaches 1 app, 1 customer, 2 secrets and 1 live flag in Production");
    expect(scene.sub).toContain("14 files changed since aaaaaaa, touching database migration.");
    expect(scene.sub).toContain("A clean rollback may not be possible.");
    expect(scene.history).toBe("Last 3 times here: 1 incident, 1 rollback.");
  });

  it("keeps records, labels and guesses apart", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    const source = (id: string) => scene.nodes.find((n) => n.id === id)?.source;
    expect(source("app:tgt_1")).toBe("recorded");
    expect(source("cust:tenant:acme-bank")).toBe("label");
    expect(source("code:database_migration")).toBe("inferred");
    // Tests and docs never show as reach.
    expect(scene.nodes.some((n) => n.id === "code:tests")).toBe(false);
    expect(scene.hasInferred).toBe(true);
  });

  it("marks an overdue secret and a passing test run", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.nodes.find((n) => n.id === "secret:DATABASE_URL")?.tone).toBe("wait");
    expect(scene.nodes.find((n) => n.id === "secret:STRIPE_KEY")?.tone).toBe("none");
    expect(scene.nodes.find((n) => n.label === "V19 Runner tests")?.tone).toBe("ok");
  });

  it("says why a lane is empty instead of guessing", () => {
    const scene = buildReach({ data: reachFixture({ apps: [], secrets: [], flags: [], customers: [], code: { state: "unavailable", base: null, files: 0, areas: [], rollback: null, note: "GitHub isn't connected for this repository, so the changed files could not be listed." } }), width: 900 });
    expect(scene.rows.find((r) => r.lane === "apps")?.empty).toBe("No V19 Hosting app serves this here.");
    expect(scene.rows.find((r) => r.lane === "code")?.empty).toContain("GitHub isn't connected");
    expect(scene.headline).toBe("Nothing on record in Production is tied to this yet");
    expect(scene.hasInferred).toBe(false);
  });

  it("draws history oldest to newest and opens each release to the second", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    expect(scene.beads.map((b) => b.outcome)).toEqual(["rolled_back", "incident", "clean"]);
    const incident = rhCloseUp(scene, "ship:r2", new Date("2026-12-06T10:01:00Z"), "UTC");
    expect(incident?.title).toBe("ccccccc had an incident");
    expect(incident?.steps.map((s) => s.label)).toEqual(["Shipped ccccccc", "Incident: Checkout 500s", "Incident resolved"]);
    expect(incident?.steps[1].gap).toBe("+20 min");
  });

  it("never shows a secret value, only its name and version", () => {
    const scene = buildReach({ data: reachFixture(), width: 900 });
    const c = rhCloseUp(scene, "secret:DATABASE_URL", new Date("2026-12-06T10:01:00Z"), "UTC");
    expect(c?.facts.find((f) => f.label === "Value")?.value).toBe("Never shown. V19 records names and versions only.");
    expect(c?.facts.find((f) => f.label === "Rotate every")?.value).toBe("30 days (overdue)");
  });

  it("does not overstate what an agent request reaches", () => {
    const data = reachFixture({ subject: { kind: "agent_request", id: "gw_1", repository: null, commit: null, summary: "Restart the payments worker", requestedAt: "2026-12-06T10:00:00.000Z" }, code: { state: "not_applicable", base: null, files: 0, areas: [], rollback: null, note: null } });
    const scene = buildReach({ data, width: 900 });
    expect(scene.origin.title).toBe("Agent request");
    expect(scene.sub).toBe("The agent's own words: Restart the payments worker");
    expect(scene.rows.find((r) => r.lane === "code")?.empty).toBe("No commit to compare.");
  });

  it("fits narrow widths by counting what it could not draw", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ key: `flag-number-${i}`, name: `Flag ${i}`, enabled: true, rolloutPercent: 100, updatedAt: "2026-12-04T12:00:00.000Z" }));
    const scene = buildReach({ data: reachFixture({ flags: many }), width: 560 });
    const row = scene.rows.find((r) => r.lane === "flags")!;
    expect(row.count).toBe(12);
    expect(row.hidden).toBeGreaterThan(0);
    expect(scene.nodes.filter((n) => n.lane === "flags").every((n) => n.x + n.w <= scene.width)).toBe(true);
  });

  it("writes an honest evidence line", () => {
    expect(reachEvidenceLine({ recordedAt: "2026-12-06T10:02:03.000Z", digest: "3f2a1c9e".padEnd(64, "0"), decision: "approve", seen: "same" }, "UTC")).toBe("Reach recorded with an approval · Sun 6 Dec, 10:02:03 · 3f2a1c9e, the picture the approver saw");
    expect(reachEvidenceLine({ recordedAt: "2026-12-06T10:02:03.000Z", digest: "a".repeat(64), decision: "reject", seen: "not_opened" }, "UTC")).toContain("a rejection");
  });

  it("renders with a key and a close-up, and no secret value anywhere", () => {
    const data = reachFixture();
    const scene = buildReach({ data, width: 900 });
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "app:tgt_1", onSelect: () => undefined, closeUp: rhCloseUp(scene, "app:tgt_1", new Date(data.readAt), "UTC"), footer: "Your decision records this picture." }));
    expect(html).toContain("recorded by V19");
    expect(html).toContain("inferred from file names");
    expect(html).toContain("Close-up");
    expect(html).toContain("aaaaaaa → bbbbbbb");
    expect(html).toContain("Your decision records this picture.");
  });

  it("puts the Kubernetes change review first in the code lane and names the risky object", () => {
    const base = reachFixture();
    const pvc = "apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata: { name: orders-db, namespace: shop }\nspec: {}\n";
    const kube = reviewKubernetes({ files: [{ path: "k8s/db.yaml", before: pvc, after: null }] })!;
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, kube } }), width: 900 });
    expect(scene.nodes.filter((n) => n.lane === "code")[0]).toMatchObject({ id: "code:kube", label: "Kubernetes: policy says stop", source: "read", tone: "bad" });
    expect(scene.sub).toContain("The policy says stop: deletes PersistentVolumeClaim shop/orders-db");
    const close = rhCloseUp(scene, "code:kube", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:kube", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Deletes stored data (policy: stop)");
    expect(html).toContain("never read secret values");
  });

  it("shows the dependency change review in the code lane in place of the inferred Dependencies area", () => {
    const base = reachFixture();
    const lock = (v: string, extra = {}) => JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { next: "*" } }, "node_modules/next": { version: v, resolved: `https://registry.npmjs.org/next/-/next-${v}.tgz`, integrity: `sha512-${v}` }, ...extra } });
    const deps = reviewDependencies({ files: [{ path: "package-lock.json", before: lock("15.2.0"), after: lock("15.2.0", { "node_modules/evil": { version: "1.0.0", resolved: "git+https://github.com/x/evil.git#abc" } }) }] })!;
    const areas = [...base.code.areas.filter((a) => a.area !== "dependencies"), { area: "dependencies", files: 1 }] as typeof base.code.areas;
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, areas, deps } }), width: 900 });
    const code = scene.nodes.filter((n) => n.lane === "code");
    expect(code.find((n) => n.id === "code:deps")).toMatchObject({ label: "Dependencies: worth a look", source: "read", tone: "wait" });
    expect(code.some((n) => n.id === "code:dependencies")).toBe(false);
    expect(scene.sub).toContain("Worth a look: installs from a Git repository: evil 1.0.0");
    const close = rhCloseUp(scene, "code:deps", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:deps", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Dependency change review");
    expect(html).toContain("evil 1.0.0 (new)");
    expect(html).toContain("did not check for known vulnerabilities");
  });

  it("shows the workflow change review in the code lane in place of the inferred Pipelines area", () => {
    const base = reachFixture();
    const wf = (perms: string) => `name: Deploy\non: push\njobs:\n  ship:\n    runs-on: ubuntu-latest\n    permissions:\n${perms}    steps:\n      - run: ./deploy.sh\n`;
    const workflows = reviewWorkflows({ files: [{ path: ".github/workflows/deploy.yml", before: wf("      contents: read\n"), after: wf("      contents: read\n      id-token: write\n") }] })!;
    const areas = [...base.code.areas.filter((a) => a.area !== "ci_cd"), { area: "ci_cd", files: 1 }] as typeof base.code.areas;
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, areas, workflows } }), width: 900 });
    const code = scene.nodes.filter((n) => n.lane === "code");
    expect(code.find((n) => n.id === "code:workflows")).toMatchObject({ label: "Workflows: worth a look", source: "read", tone: "wait" });
    expect(code.some((n) => n.id === "code:ci_cd")).toBe(false);
    expect(scene.sub).toContain("Worth a look: can ask for cloud credentials (ship)");
    const close = rhCloseUp(scene, "code:workflows", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:workflows", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Workflow change review");
    expect(html).toContain("ship: id-token");
    expect(html).toContain("cannot see the repository");
    // A pipeline file the review did not read (a Jenkinsfile) keeps the inferred area.
    const more = buildReach({ data: reachFixture({ code: { ...base.code, areas: [...areas.filter((a) => a.area !== "ci_cd"), { area: "ci_cd", files: 2 }] as typeof base.code.areas, workflows } }), width: 900 });
    expect(more.nodes.some((n) => n.id === "code:ci_cd")).toBe(true);
  });

  it("shows the Dockerfile change review in the code lane beside the inferred Infrastructure area", () => {
    const base = reachFixture();
    const df = (from: string, user: string) => `FROM ${from}\nRUN npm ci\n${user}CMD ["node", "server.js"]\n`;
    const dockerfiles = reviewDockerfiles({ files: [{ path: "Dockerfile", before: df(`node:20@sha256:${"b".repeat(64)}`, "USER node\n"), after: df("node:20", "") }] })!;
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, dockerfiles } }), width: 900 });
    const node = scene.nodes.find((n) => n.id === "code:dockerfiles");
    expect(node).toMatchObject({ label: "Dockerfiles: worth a look", source: "read", tone: "wait", lane: "code" });
    expect(scene.sub).toContain("Worth a look: container runs as root; base image not pinned to a digest");
    const close = rhCloseUp(scene, "code:dockerfiles", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:dockerfiles", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Dockerfile change review");
    expect(html).toContain("→ node:20<");
    expect(html).toContain("the base image&#x27;s user (not set here)");
    expect(html).toContain("did not look inside the base images");
  });

  it("lists what is in the change: commits, authors and the tickets they name", () => {
    const base = reachFixture();
    const commits = summarizeCommits([
      { sha: "1".repeat(40), message: "PAY-12 add refunds", author: "dana", at: "2026-12-10T10:00:00Z" },
      { sha: "2".repeat(40), message: "Fix rounding (#88)", author: "lee", at: "2026-12-11T10:00:00Z" },
    ], 2);
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, commits } }), width: 900 });
    expect(scene.nodes.find((n) => n.id === "code:commits")).toMatchObject({ label: "2 commits", source: "read", lane: "code" });
    const close = rhCloseUp(scene, "code:commits", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:commits", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("2 commits by dana and lee, naming PAY-12 and #88.");
    expect(html).toContain("Fix rounding (#88)");
    expect(html).toContain("V19 did not open the tickets");
  });

  it("shows the Terraform change review in the code lane and says it ran no plan", () => {
    const base = reachFixture();
    const sg = (cidr: string) => `resource "aws_security_group" "web" {\n  ingress {\n    from_port = 443\n    to_port = 443\n    cidr_blocks = ["${cidr}"]\n  }\n}\n`;
    const terraform = reviewTerraform({ files: [{ path: "infra/network.tf", before: sg("10.0.0.0/8"), after: sg("0.0.0.0/0") }], tags: ["tf-off:module-unpinned"] })!;
    const scene = buildReach({ data: reachFixture({ code: { ...base.code, terraform } }), width: 900 });
    expect(scene.nodes.find((n) => n.id === "code:terraform")).toMatchObject({ label: "Terraform: worth a look", source: "read", tone: "wait", lane: "code" });
    expect(scene.sub).toContain("Worth a look: opens a network rule to the whole internet.");
    const close = rhCloseUp(scene, "code:terraform", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:terraform", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Terraform change review");
    expect(html).toContain("lets the whole internet in on port 443");
    expect(html).toContain("Counted in the files, not from a plan.");
    expect(html).toContain("off: module-unpinned");
    expect(html).toContain("It ran no plan");
    expect(html).not.toMatch(/\bsafe\b/i);
  });

  it("shows the Terraform plan CI sent, even when there is no live commit to compare with", () => {
    const base = reachFixture();
    const parsed = parseTfPlanUpload({ repository: "acme/infra", commit: "c".repeat(40), root: "envs/prod", plan: { format_version: "1.2", terraform_version: "1.9.5", resource_changes: [
      { address: "aws_db_instance.main", mode: "managed", type: "aws_db_instance", change: { actions: ["delete", "create"], before: {}, after: {}, replace_paths: [["engine"]] } },
      { address: "aws_instance.web", mode: "managed", type: "aws_instance", change: { actions: ["create"], before: null, after: {} } },
    ] } });
    if (!parsed.ok) throw new Error(parsed.error);
    const tfPlan = judgeTfPlans({ records: [{ facts: parsed.value, receivedAt: base.readAt, digest: "d".repeat(64) }], environment: null, now: new Date(base.readAt) })!;
    const scene = buildReach({ data: reachFixture({ code: { state: "unavailable", base: null, files: 0, areas: [], rollback: null, note: "Nothing from this repository runs here yet.", tfPlan } }), width: 900 });
    expect(scene.nodes.find((n) => n.id === "code:tfplan")).toMatchObject({ label: "Plan: policy says stop", source: "read", tone: "bad", lane: "code" });
    const close = rhCloseUp(scene, "code:tfplan", new Date(base.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:tfplan", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("Terraform plan review");
    expect(html).toContain("1 to create, 1 to replace");
    expect(html).toContain("Replaces a resource that holds data (policy: stop)");
    expect(html).toContain("aws_db_instance.main (replace: engine forces it)");
    expect(html).toContain("V19 did not run Terraform");
    expect(html).not.toMatch(/\bsafe\b/i);
  });

  it("says which reviews V19 could not run instead of showing nothing", () => {
    const base = reachFixture();
    const one = buildReach({ data: reachFixture({ code: { ...base.code, reviewsFailed: ["Dockerfile review"] } }), width: 900 });
    expect(one.sub).toContain("V19 could not run the Dockerfile review this time; check that part by hand.");
    const two = buildReach({ data: reachFixture({ code: { ...base.code, reviewsFailed: ["dependency review", "Terraform review"] } }), width: 900 });
    expect(two.sub).toContain("V19 could not run the dependency review and Terraform review this time; check those parts by hand.");
  });

  it("puts the Undo check first in the code lane and says what Roll back won't undo", () => {
    const base = reachFixture();
    const undo = checkUndo({ base: base.code.base, files: [{ path: "prisma/migrations/20261207_ref/migration.sql", status: "added", patch: "@@ -0,0 +1,1 @@\n+ALTER TABLE \"Booking\" DROP COLUMN \"booking_ref\";" }] })!;
    const data = reachFixture({ code: { ...base.code, undo } });
    const scene = buildReach({ data, width: 900 });
    const node = scene.nodes.find((n) => n.id === "code:undo")!;
    expect(scene.nodes.filter((n) => n.lane === "code")[0].id).toBe("code:undo");
    expect(node).toMatchObject({ label: "Roll back won't undo it", source: "read", tone: "bad" });
    expect(scene.sub).toContain("Roll back to aaaaaaa will not undo this: drops column booking_ref from Booking.");
    expect(scene.sub).not.toContain("A clean rollback may not be possible.");
    expect(scene.hasRead).toBe(true);
    const close = rhCloseUp(scene, "code:undo", new Date(data.readAt), "UTC")!;
    const html = renderToStaticMarkup(renderReach(createElement as unknown as RhH, scene, { selectedId: "code:undo", onSelect: () => undefined, closeUp: close }));
    expect(html).toContain("read from the change&#x27;s own text");
    expect(html).toContain("Removes: Booking.booking_ref");
    expect(html).toContain("migration.sql, line 1");
    expect(html).toContain("It did not run it or look at the older code.");
  });

  it("keeps the old reach digest-stable when no migration changed (no undo key at all)", () => {
    expect("undo" in reachFixture().code).toBe(false);
  });
});

describe("Reach for a governed secret or flag change", () => {
  const change = () => reachFixture({
    subject: { kind: "secret_change", id: "apr_c", repository: null, commit: null, target: "DATABASE_URL", summary: "DATABASE_URL: New value (version 5 → 6)", requestedAt: "2026-12-07T10:00:00.000Z" },
    secrets: [{ name: "DATABASE_URL", version: 5, shared: false, rotatedAt: "2026-11-20T00:00:00.000Z", rotateEveryDays: null, lastUsedAt: null, lastUsedBy: null, changing: "New value (version 5 → 6)" }],
    flags: [], runners: [],
    code: { state: "not_applicable", base: null, files: 0, areas: [], rollback: null, note: "Not a code change: V19 applies it itself once approved." },
    history: [{ id: "gc_old", commit: null, at: "2026-12-01T11:00:00.000Z", by: "Dana Park", outcome: "rolled_back", incidents: [], rolledBackAt: null, healthFailure: null, note: "Rotate DATABASE_URL" }],
  });

  it("names the secret, says what changes and calls the history earlier changes", () => {
    const scene = buildReach({ data: change(), width: 760 });
    expect(scene.origin).toMatchObject({ title: "DATABASE_URL", sub: "Secret change" });
    expect(scene.sub).toBe("What changes: DATABASE_URL: New value (version 5 → 6)");
    expect(scene.rows.find((r) => r.lane === "code")?.empty).toMatch(/Not a code change/);
    expect(scene.nodes.find((n) => n.id === "secret:DATABASE_URL")?.tone).toBe("wait");
    const close = rhCloseUp(scene, "ship:gc_old", new Date("2026-12-07T10:05:00Z"))!;
    expect(close.title).toBe("An earlier change was rolled back");
    expect(reachGlance(change()).why).toBe("The last change here was rolled back.");
  });

  it("says what a secret or flag change does in plain words, never the value", () => {
    expect(secretChangeSentence({ action: "set", rollbackToVersion: null, currentVersion: null })).toBe("First value (version 1)");
    expect(secretChangeSentence({ action: "rollback", rollbackToVersion: 3, currentVersion: 5 })).toBe("Back to version 3 from version 5");
    expect(secretChangeSentence({ action: "delete", rollbackToVersion: null, currentVersion: 5 })).toBe("Removed (version 5 stops being handed out)");
    expect(flagChangeSentence({ enabled: false, steps: [100], stepMinutes: 15, currentlyOn: true, currentPercent: 40 })).toBe("On for 40% → off");
    expect(flagChangeSentence({ enabled: true, steps: [100], stepMinutes: 15, currentlyOn: false, currentPercent: 0 })).toBe("Off → on for 100%");
  });
});
