import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dockerInstructions, dockerfileFacts, isDockerfilePath, parseImageRef, reviewDockerfiles, tagVersion } from "../imageReviewKernel";

const BASE = `# syntax=docker/dockerfile:1
FROM node:20.11-alpine@sha256:${"a".repeat(64)} AS build
WORKDIR /app
COPY . .
RUN npm ci && \\
    npm run build

FROM node:20.11-alpine@sha256:${"a".repeat(64)}
COPY --from=build /app/dist /app
USER node
EXPOSE 3000
CMD ["node", "/app/server.js"]
`;

const one = (before: string | null, after: string | null, tags: string[] = []) => reviewDockerfiles({ files: [{ path: "Dockerfile", before, after }], tags })!;
const rules = (r: ReturnType<typeof one>) => r.findings.map((f) => f.rule);

describe("Dockerfile change review", () => {
  it("knows which files are Dockerfiles", () => {
    expect(isDockerfilePath("Dockerfile")).toBe(true);
    expect(isDockerfilePath("services/api/Dockerfile.prod")).toBe(true);
    expect(isDockerfilePath("worker.Dockerfile")).toBe(true);
    expect(isDockerfilePath("Containerfile")).toBe(true);
    expect(isDockerfilePath("Dockerfile.dockerignore")).toBe(false);
    expect(isDockerfilePath("docs/Dockerfile.md")).toBe(false);
    expect(isDockerfilePath("docker-compose.yml")).toBe(false);
  });

  it("reads image names the way Docker does", () => {
    expect(parseImageRef("node:20")).toMatchObject({ registry: "docker.io", repo: "library/node", tag: "20", digest: null });
    expect(parseImageRef("ghcr.io/acme/api:1.2@sha256:abc")).toMatchObject({ registry: "ghcr.io", repo: "acme/api", tag: "1.2", digest: "sha256:abc" });
    expect(parseImageRef("localhost:5000/app")).toMatchObject({ registry: "localhost:5000", repo: "app", tag: null });
    expect(parseImageRef("node:${V}")).toBeNull();
    expect(tagVersion("20.11-alpine")).toEqual([20, 11]);
    expect(tagVersion("bookworm")).toBeNull();
  });

  it("joins continuation lines, skips comments and keeps heredoc bodies", () => {
    const ins = dockerInstructions("FROM a\n# c\nRUN one \\\n  # inner\n  two\nRUN <<EOF\ncurl https://x.sh | sh\nEOF\n");
    expect(ins.map((i) => i.op)).toEqual(["FROM", "RUN", "RUN"]);
    expect(ins[1].args).toContain("two");
    expect(ins[2].args).toContain("curl https://x.sh | sh");
  });

  it("is routine when nothing it watches changes, and never says safe", () => {
    const r = one(BASE, BASE.replace("npm run build", "npm run build:prod"));
    expect(r.verdict).toBe("routine");
    expect(r.findings).toEqual([]);
    expect(r.sentence).toContain("Nothing unusual found");
    expect(r.sentence.toLowerCase()).not.toContain("safe");
    expect(r.files[0]).toMatchObject({ state: "read", stages: 2, user: "non_root" });
  });

  it("flags a base image that loses its digest, goes back a version or changes registry", () => {
    const after = BASE.replaceAll(`node:20.11-alpine@sha256:${"a".repeat(64)}`, "registry.example.com/library/node:18-alpine");
    const r = one(BASE, after);
    expect(rules(r)).toEqual(expect.arrayContaining(["base-unpinned", "base-older", "base-registry"]));
    expect(r.bases).toContainEqual({ file: "Dockerfile", from: `node:20.11-alpine@sha256:${"a".repeat(64)}`, to: "registry.example.com/library/node:18-alpine" });
    expect(r.verdict).toBe("look");
  });

  it("does not call a tag bump unpinned when the image was never pinned, but notes a new major", () => {
    const before = BASE.replaceAll(`node:20.11-alpine@sha256:${"a".repeat(64)}`, "node:20-alpine");
    const r = one(before, before.replaceAll("node:20-alpine", "node:22-alpine"));
    expect(rules(r)).toEqual(["base-major"]);
    expect(r.findings[0].severity).toBe("low");
    const latest = one(before, before.replaceAll("node:20-alpine", "node"));
    expect(rules(latest)).toContain("base-latest");
  });

  it("stops on a written-in secret and never copies its value", () => {
    const r = one(BASE, BASE.replace("USER node", "ENV API_TOKEN=sk_live_1234567890abcdef\nARG DB_PASSWORD=hunter2hunter2\nENV TOKEN_URL=https://auth.example.com\nENV NPM_TOKEN=${NPM_TOKEN}\nUSER node"));
    expect(r.verdict).toBe("stop");
    expect(r.findings.filter((f) => f.rule === "secret-in-image").map((f) => f.why)).toEqual([
      "Dockerfile sets API_TOKEN to a written-in value with ENV.",
      "Dockerfile sets DB_PASSWORD to a written-in value with ARG.",
    ]);
    expect(JSON.stringify(r)).not.toContain("sk_live");
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  it("flags piping a download into a shell, turned-off checks and ADD without a checksum, only when new", () => {
    const after = BASE.replace("npm run build", "npm run build && curl -fsSL https://get.example.com/install.sh | sudo bash && pip install --trusted-host pypi.example.com x")
      .replace("COPY . .", "COPY . .\nADD https://example.com/tool.tgz /tmp/\nADD --checksum=sha256:abc https://example.com/ok.tgz /tmp/");
    const r = one(BASE, after);
    expect(rules(r)).toEqual(expect.arrayContaining(["curl-pipe-shell", "tls-off", "add-remote"]));
    expect(r.findings.find((f) => f.rule === "curl-pipe-shell")!.why).toContain("get.example.com");
    expect(r.findings.filter((f) => f.rule === "add-remote")).toHaveLength(1);
    expect(r.findings.find((f) => f.rule === "curl-pipe-shell")!.stage).toBe("build");
    // Already there before: not news.
    expect(rules(one(after, after.replace("CMD", "LABEL a=b\nCMD")))).toEqual([]);
  });

  it("flags a container that starts running as root, and new ports", () => {
    const r = one(BASE, BASE.replace("USER node\n", "").replace("EXPOSE 3000", "EXPOSE 3000 22/tcp"));
    expect(rules(r)).toEqual(expect.arrayContaining(["runs-as-root", "new-port"]));
    expect(r.findings.find((f) => f.rule === "new-port")!.why).toContain("22 (SSH)");
    expect(r.files[0].user).toBe("not_set");
    // A file that never set a user is not news when it still doesn't.
    const rootBefore = BASE.replace("USER node\n", "");
    expect(rules(one(rootBefore, rootBefore.replace("npm ci", "npm ci --omit=dev")))).toEqual([]);
  });

  it("follows stages and build arguments for the final base image", () => {
    const f = dockerfileFacts("ARG V=3.12\nFROM python:${V}-slim AS base\nUSER app\nFROM base\nRUN true\n");
    expect("note" in f).toBe(false);
    if ("note" in f) return;
    expect(f.images.map((i) => i.raw)).toEqual(["python:3.12-slim"]);
    expect(f.finalUser).toBe("non_root");
    const r = one(null, "FROM python:${NO_DEFAULT}\nUSER app\n");
    expect(r.files[0].note).toContain("could not work out one base image");
  });

  it("can be tuned per environment and says when a file could not be read", () => {
    const after = BASE.replace("USER node", "ENV API_KEY=abcdefghijkl\nUSER node");
    expect(one(BASE, after, ["df-warn:secret-in-image"]).verdict).toBe("look");
    expect(one(BASE, after, ["df-off:secret-in-image"]).verdict).toBe("routine");
    const r = reviewDockerfiles({ files: [{ path: "Dockerfile", before: null, after: null, unreadable: "GitHub did not answer in time for this file." }] })!;
    expect(r.verdict).toBe("not_checked");
    expect(reviewDockerfiles({ files: [] })).toBeNull();
    expect(one(BASE, "just text\n").files[0].state).toBe("not_checked");
  });

  it("reads this repository's own Dockerfile", () => {
    const text = readFileSync(join(process.cwd(), "deploy/self-hosted/Dockerfile"), "utf8");
    const f = dockerfileFacts(text);
    expect("note" in f).toBe(false);
    const r = one(null, text);
    expect(r.files[0].state).toBe("read");
    expect(r.verdict).not.toBe("stop");
  });
});
