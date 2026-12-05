/**
 * The complete workspace export: every row V19 holds for a workspace, with no row cap, as a ZIP
 * of newline-delimited JSON files (one per table), a manifest with row counts, a README and a
 * SHA-256 manifest. It exists so a customer can leave V19 with all of their records, and so an
 * auditor can check the files were not edited.
 *
 * Rows are read in pages by primary key and streamed straight into the ZIP, so a large workspace
 * never has to fit in memory. Secrets never leave: the same fields the JSON export omits are
 * omitted here, and connector credentials and provider keys are not exported at all.
 */
import { createHash } from "node:crypto";
import { PassThrough, Readable } from "node:stream";
import { ZipArchive } from "archiver";

import { EXPORT_EXCLUDED, EXPORT_TABLES, FULL_EXPORT_PAGE_SIZE, FULL_EXPORT_SCHEMA, FULL_EXPORT_SCHEMA_VERSION, type ExportTable } from "./workspaceExportTables";
export { EXPORT_EXCLUDED, EXPORT_TABLES, FULL_EXPORT_PAGE_SIZE, FULL_EXPORT_SCHEMA, FULL_EXPORT_SCHEMA_VERSION, type ExportTable } from "./workspaceExportTables";

type Row = Record<string, unknown>;
interface Delegate { findMany(args: Record<string, unknown>): Promise<Row[]> }
export type ExportDb = Record<string, unknown> & { user: Delegate };

const json = (row: Row) => JSON.stringify(row, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

/** Every row of one table for one workspace, a page at a time, ordered by primary key. */
export async function* exportRows(db: ExportDb, table: ExportTable, organizationId: string, pageSize = FULL_EXPORT_PAGE_SIZE): AsyncGenerator<Row> {
  const delegate = db[table.model] as Delegate | undefined;
  if (!delegate) throw new Error(`export_table_missing:${table.model}`);
  let after: unknown = undefined;
  for (;;) {
    const page = await delegate.findMany({
      where: { organizationId },
      orderBy: { [table.key]: "asc" },
      take: pageSize,
      ...(after === undefined ? {} : { cursor: { [table.key]: after }, skip: 1 }),
      ...(table.select ? { select: table.select } : {}),
      ...(table.omit ? { omit: table.omit } : {}),
    });
    let rows = page;
    if (table.name === "members" && page.length) {
      const ids = [...new Set(page.map((m) => String(m.userId)))];
      const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, name: true } });
      const byId = new Map(users.map((u) => [String(u.id), u]));
      rows = page.map((m) => ({ ...m, email: byId.get(String(m.userId))?.email ?? null, name: byId.get(String(m.userId))?.name ?? null }));
    }
    for (const row of rows) yield row;
    if (page.length < pageSize) return;
    after = page[page.length - 1][table.key];
  }
}

export interface FullExportResult {
  rowCounts: Record<string, number>;
  files: Record<string, string>;
  /** SHA-256 of MANIFEST.sha256, which covers every other file: one value that pins the whole export. */
  manifestSha256: string;
}

function readme(organizationId: string, generatedAt: string): string {
  return [
    "# V19 workspace export",
    "",
    `Workspace ${organizationId}, exported ${generatedAt}.`,
    "",
    "Every record V19 holds for this workspace, with no row limit. Each table is a newline-delimited",
    "JSON file in tables/: one JSON object per line, ordered by primary key. Dates are ISO 8601 in UTC.",
    "manifest.json lists every table, what it holds and how many rows it has.",
    "",
    "## Not included",
    "",
    ...EXPORT_EXCLUDED.map((x) => `- ${x}`),
    "",
    "These are secrets. Rotate or recreate them in whatever replaces V19.",
    "",
    "## Checking the files",
    "",
    "MANIFEST.sha256 lists the SHA-256 of every other file. On macOS or Linux run `shasum -a 256 -c MANIFEST.sha256` in this folder.",
    "",
  ].join("\n");
}

const sha = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

/**
 * Starts the ZIP. The returned stream can be sent to the browser at once; `done` resolves with the
 * row counts and hashes once the last byte is written, or rejects if any read fails (the ZIP is
 * then cut short, so a broken export can never look complete).
 */
export function streamWorkspaceExport(db: ExportDb, organizationId: string, now = new Date(), pageSize = FULL_EXPORT_PAGE_SIZE): { stream: Readable; done: Promise<FullExportResult> } {
  const generatedAt = now.toISOString();
  const root = `v19-workspace-export-${generatedAt.slice(0, 10)}`;
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const out = new PassThrough();
  archive.pipe(out);
  const hashes: Record<string, string> = {};
  const rowCounts: Record<string, number> = {};
  let finishTables!: () => void;
  const tablesDone = new Promise<void>((resolve) => { finishTables = resolve; });
  let resolveDone!: (r: FullExportResult) => void;
  let rejectDone!: (err: unknown) => void;
  const done = new Promise<FullExportResult>((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
  done.catch(() => undefined);
  let failed = false;
  const fail = (err: unknown) => {
    if (failed) return;
    failed = true;
    rejectDone(err);
    archive.abort();
    out.destroy(err instanceof Error ? err : new Error(String(err)));
  };

  const add = (name: string, text: string) => {
    hashes[name] = sha(text);
    archive.append(text, { name: `${root}/${name}`, date: now });
  };

  add("README.md", readme(organizationId, generatedAt));

  EXPORT_TABLES.forEach((table, index) => {
    const file = `tables/${table.name}.ndjson`;
    async function* lines() {
      const hash = createHash("sha256");
      let count = 0;
      try {
        for await (const row of exportRows(db, table, organizationId, pageSize)) {
          const line = `${json(row)}\n`;
          hash.update(line);
          count += 1;
          yield line;
        }
      } catch (err) {
        fail(err);
        return;
      }
      hashes[file] = hash.digest("hex");
      rowCounts[table.name] = count;
      if (index === EXPORT_TABLES.length - 1) finishTables();
    }
    archive.append(Readable.from(lines()), { name: `${root}/${file}`, date: now });
  });

  async function* manifestJson() {
    await tablesDone;
    const manifest = {
      schema: FULL_EXPORT_SCHEMA,
      schemaVersion: FULL_EXPORT_SCHEMA_VERSION,
      organizationId,
      generatedAt,
      rowCap: null,
      excluded: EXPORT_EXCLUDED,
      tables: EXPORT_TABLES.map((t) => ({ name: t.name, file: `tables/${t.name}.ndjson`, rows: rowCounts[t.name] ?? 0, holds: t.what })),
    };
    const text = `${JSON.stringify(manifest, null, 2)}\n`;
    hashes["manifest.json"] = sha(text);
    yield text;
  }
  archive.append(Readable.from(manifestJson()), { name: `${root}/manifest.json`, date: now });

  let manifestSha256 = "";
  async function* shaManifest() {
    await tablesDone;
    while (!hashes["manifest.json"]) await new Promise((r) => setImmediate(r));
    const text = Object.keys(hashes).sort().map((name) => `${hashes[name]}  ${name}`).join("\n") + "\n";
    manifestSha256 = sha(text);
    yield text;
  }
  archive.append(Readable.from(shaManifest()), { name: `${root}/MANIFEST.sha256`, date: now });

  archive.on("error", fail);
  archive.on("warning", fail);
  out.on("finish", () => { if (!failed) resolveDone({ rowCounts, files: { ...hashes }, manifestSha256 }); });
  archive.finalize().catch(fail);
  return { stream: out, done };
}
