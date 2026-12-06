import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPORT_TABLES, exportRows, streamWorkspaceExport, type ExportDb } from "@/lib/compliance/workspaceFullExport";

/** A fake database where every table holds `n` rows for org1 and one row for another workspace. */
function fakeDb(n: number) {
  const calls: Record<string, Record<string, unknown>[]> = {};
  const db: Record<string, unknown> = {
    user: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, email: `${id}@example.com`, name: id }))) },
  };
  for (const t of EXPORT_TABLES) {
    const all = [
      ...Array.from({ length: t.key === "organizationId" ? 1 : n }, (_, i) => ({ [t.key]: `${t.name}-${String(i).padStart(6, "0")}`, organizationId: "org1", userId: `u${i}`, secret: "s", keyHash: "h", encryptedSecret: "e" })),
      { [t.key]: "zzz-other", organizationId: "org2", userId: "x" },
    ];
    calls[t.model] = [];
    db[t.model] = {
      findMany: vi.fn(async (args: Record<string, unknown>) => {
        calls[t.model].push(args);
        const where = args.where as { organizationId: string };
        const cursor = args.cursor as Record<string, string> | undefined;
        let rows = all.filter((r) => r.organizationId === where.organizationId).sort((a, b) => String(a[t.key]).localeCompare(String(b[t.key])));
        if (cursor) rows = rows.filter((r) => String(r[t.key]) > cursor[t.key]);
        rows = rows.slice(0, args.take as number);
        const omit = (args.omit ?? {}) as Record<string, boolean>;
        return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !omit[k])));
      }),
    };
  }
  return { db: db as ExportDb, calls };
}

async function unzip(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  const dir = mkdtempSync(join(tmpdir(), "v19-export-"));
  writeFileSync(join(dir, "x.zip"), Buffer.concat(chunks));
  execFileSync("unzip", ["-q", "x.zip"], { cwd: dir });
  const root = readdirSync(dir).find((d) => d.startsWith("v19-workspace-export-"))!;
  return join(dir, root);
}

describe("full workspace export", () => {
  it("pages through every row by primary key, past any cap, for this workspace only", async () => {
    const { db, calls } = fakeDb(7_003);
    const table = EXPORT_TABLES.find((t) => t.name === "audit-records")!;
    const rows = [];
    for await (const r of exportRows(db, table, "org1", 1_000)) rows.push(r);
    expect(rows).toHaveLength(7_003);
    expect(new Set(rows.map((r) => r.id)).size).toBe(7_003);
    expect(rows.every((r) => r.organizationId === "org1")).toBe(true);
    expect(calls.secureAuditRecord).toHaveLength(8);
    expect(calls.secureAuditRecord[1]).toMatchObject({ cursor: { id: "audit-records-000999" }, skip: 1, orderBy: { id: "asc" } });
  });

  it("writes a ZIP with every table, counts, no secrets and a SHA-256 manifest that checks out", async () => {
    const { db } = fakeDb(2_501);
    const { stream, done } = streamWorkspaceExport(db, "org1", new Date("2026-12-05T12:00:00Z"), 1_000);
    const dir = await unzip(stream);
    const result = await done;

    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    expect(manifest.rowCap).toBeNull();
    expect(manifest.tables).toHaveLength(EXPORT_TABLES.length);
    for (const t of manifest.tables) expect(t.rows, t.name).toBe(t.name === "session-policy" || t.name === "network-policy" || t.name === "security-alert-settings" ? 1 : 2_501);
    expect(result.rowCounts["deployments"]).toBe(2_501);

    const webhooks = readFileSync(join(dir, "tables/webhooks.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(webhooks).toHaveLength(2_501);
    expect(webhooks[0]).not.toHaveProperty("secret");
    const keys = readFileSync(join(dir, "tables/api-keys.ndjson"), "utf8");
    expect(keys).not.toContain("keyHash");
    expect(readFileSync(join(dir, "tables/incident-webhooks.ndjson"), "utf8")).not.toContain("encryptedSecret");
    const member = JSON.parse(readFileSync(join(dir, "tables/members.ndjson"), "utf8").split("\n")[0]);
    expect(member).toMatchObject({ email: "u0@example.com" });
    expect(readFileSync(join(dir, "tables/deployments.ndjson"), "utf8")).not.toContain("org2");

    const shaFile = readFileSync(join(dir, "MANIFEST.sha256"), "utf8");
    const lines = shaFile.trim().split("\n");
    expect(lines).toHaveLength(EXPORT_TABLES.length + 2);
    for (const line of lines) {
      const [hash, name] = line.split("  ");
      expect(createHash("sha256").update(readFileSync(join(dir, name))).digest("hex"), name).toBe(hash);
    }
    expect(result.manifestSha256).toBe(createHash("sha256").update(shaFile).digest("hex"));
    expect(readFileSync(join(dir, "README.md"), "utf8")).toMatch(/no row limit/);
  });

  it("fails loudly when a read fails, so a cut-short export never looks complete", async () => {
    const { db } = fakeDb(10);
    (db.deploymentExecution as { findMany: ReturnType<typeof vi.fn> }).findMany = vi.fn(async () => { throw new Error("db down"); });
    const { stream, done } = streamWorkspaceExport(db, "org1", new Date(), 1_000);
    stream.on("error", () => undefined);
    stream.resume();
    await expect(done).rejects.toThrow(/db down/);
  });
});

const m = vi.hoisted(() => ({ ctx: vi.fn(), audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: m.ctx }));
vi.mock("@/lib/audit/secureAudit", () => ({ record: m.audit }));
vi.mock("@/lib/db", () => ({ prisma: fakeDb(3).db }));

describe("GET /api/control/workspace-export/full", () => {
  beforeEach(() => vi.clearAllMocks());

  it("streams the ZIP to owners and audits start and completion", async () => {
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u1", roles: ["owner"] });
    const { GET } = await import("../full/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    await vi.waitFor(() => expect(m.audit).toHaveBeenCalledTimes(2));
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ entityRef: "workspace_export_full", detail: expect.objectContaining({ stage: "completed", manifestSha256: expect.stringMatching(/^[0-9a-f]{64}$/) }) }));
  });

  it("refuses anyone who is not an owner", async () => {
    m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: "org1", userId: "u2", roles: ["admin"] });
    const { GET } = await import("../full/route");
    expect((await GET()).status).toBe(403);
    expect(m.audit).not.toHaveBeenCalled();
  });
});
