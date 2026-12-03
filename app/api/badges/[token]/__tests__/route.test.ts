// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({ badge: vi.fn(async (): Promise<unknown> => null), latest: vi.fn(async (): Promise<unknown> => null) }));
vi.mock("@/lib/db", () => ({ prisma: { deploymentBadge: { findFirst: m.badge }, deploymentExecution: { findFirst: m.latest } } }));
import { GET } from "../route";

const TOKEN = "A".repeat(32);
const get = (t: string) => GET(new NextRequest(`http://localhost/api/badges/${t}`), { params: Promise.resolve({ token: t }) });
beforeEach(() => vi.clearAllMocks());

it("renders the latest deployment of that repository and environment, cached briefly", async () => {
  m.badge.mockResolvedValueOnce({ organizationId: "o", environmentId: "env_prod", repositoryFullName: "acme/api", label: "production" });
  m.latest.mockResolvedValueOnce({ status: "completed", conclusion: "success", sourceRef: "v2.4.0", sourceKind: "tag", sourceCommitSha: "a".repeat(40) });
  const res = await get(`${TOKEN}.svg`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("image/svg+xml");
  expect(res.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");
  const body = await res.text();
  expect(body).toContain("production: v2.4.0");
  expect(m.badge).toHaveBeenCalledWith(expect.objectContaining({ where: { token: TOKEN, revokedAt: null } }));
  expect(m.latest).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: "o", environmentId: "env_prod", repositoryFullName: "acme/api", status: { not: "reserved" } } }));
});

it("gives unknown, revoked or malformed tokens the same grey not-found image", async () => {
  const unknown = await get(`${TOKEN}.svg`);
  expect(unknown.status).toBe(404);
  expect(await unknown.text()).toContain("badge not found");
  const malformed = await get("short.svg");
  expect(malformed.status).toBe(404);
  expect(m.badge).toHaveBeenCalledTimes(1);
});

it("reports unavailable without details when the database fails", async () => {
  m.badge.mockRejectedValueOnce(new Error("db down at host x"));
  const res = await get(`${TOKEN}.svg`);
  expect(res.status).toBe(503);
  expect(await res.text()).not.toContain("db down");
});
