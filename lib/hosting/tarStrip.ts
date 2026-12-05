/**
 * GitHub source archives put every file under one top folder ("owner-repo-<sha>/..."). Docker builds the
 * context from the archive root, so V19 removes that first folder before the server sees the archive. Pure.
 *
 * Handles ustar names with prefixes, pax extended headers (path, linkpath), GNU long names, and drops
 * pax global headers, the top folder entry itself, absolute paths and anything with "..".
 */

const BLOCK = 512;

function readString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function readSize(header: Buffer): number {
  const field = header.subarray(124, 136);
  if (field[0]! & 0x80) {
    let n = 0;
    for (let i = 1; i < field.length; i++) n = n * 256 + field[i]!;
    return n;
  }
  const text = readString(header, 124, 12).trim();
  return text ? parseInt(text, 8) : 0;
}

function writeOctal(header: Buffer, start: number, length: number, value: number): void {
  const text = value.toString(8).padStart(length - 1, "0");
  header.fill(0, start, start + length);
  header.write(text, start, length - 1, "ascii");
}

function setChecksum(header: Buffer): void {
  header.fill(0x20, 148, 156);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += header[i]!;
  const text = sum.toString(8).padStart(6, "0");
  header.write(text, 148, 6, "ascii");
  header[154] = 0;
  header[155] = 0x20;
}

const padded = (n: number) => Math.ceil(n / BLOCK) * BLOCK;

/** "top/a/b" -> "a/b"; "top" or "top/" -> ""; unsafe names -> null. */
export function stripFirstComponent(path: string): string | null {
  const parts = path.split("/");
  const rest = parts.slice(1).join("/");
  if (path.startsWith("/") || rest.split("/").some((p) => p === "..")) return null;
  return rest;
}

function paxRecords(data: Buffer): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let i = 0;
  while (i < data.length) {
    const space = data.indexOf(0x20, i);
    if (space === -1) break;
    const len = parseInt(data.subarray(i, space).toString("ascii"), 10);
    if (!Number.isFinite(len) || len <= 0 || i + len > data.length) break;
    const record = data.subarray(space + 1, i + len - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0) out.push([record.slice(0, eq), record.slice(eq + 1)]);
    i += len;
  }
  return out;
}

function encodePax(records: Array<[string, string]>): Buffer {
  const parts = records.map(([k, v]) => {
    const body = ` ${k}=${v}\n`;
    let len = Buffer.byteLength(body) + 1;
    while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
    return Buffer.from(`${len}${body}`, "utf8");
  });
  return Buffer.concat(parts);
}

function paxHeaderBlock(data: Buffer): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write("PaxHeader", 0, "ascii");
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, data.length);
  writeOctal(header, 136, 12, 0);
  header[156] = "x".charCodeAt(0);
  header.write("ustar\u000000", 257, "binary");
  setChecksum(header);
  return Buffer.concat([header, data, Buffer.alloc(padded(data.length) - data.length)]);
}

/** Put a name into the ustar name/prefix fields; false when it does not fit (a pax header must carry it). */
function writeName(header: Buffer, name: string): boolean {
  header.fill(0, 0, 100);
  header.fill(0, 345, 500);
  const bytes = Buffer.byteLength(name);
  if (bytes <= 100) { header.write(name, 0, "utf8"); return true; }
  for (let cut = name.lastIndexOf("/"); cut > 0; cut = name.lastIndexOf("/", cut - 1)) {
    const prefix = name.slice(0, cut), rest = name.slice(cut + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) {
      header.write(prefix, 345, "utf8");
      header.write(rest, 0, "utf8");
      return true;
    }
  }
  header.write(name.slice(-100), 0, "utf8");
  return false;
}

export function stripTopDirectory(tar: Buffer): Buffer {
  return renameEntries(tar, stripFirstComponent);
}

/** Only the entries under `root` ("apps/web"), renamed relative to it: the build context for a Dockerfile in a subfolder. */
export function subdirectoryOf(tar: Buffer, root: string): Buffer {
  const prefix = `${root.replace(/\/+$/, "")}/`;
  return renameEntries(tar, (name) => {
    const n = name.replace(/^\.\//, "");
    if (!n.startsWith(prefix)) return null;
    const rest = n.slice(prefix.length);
    return rest.split("/").some((p) => p === "..") ? null : rest;
  });
}

/** Rewrites every entry name (and hard-link target) with `rename`; entries it returns null or "" for are dropped. */
function renameEntries(tar: Buffer, rename: (name: string) => string | null): Buffer {
  const out: Buffer[] = [];
  let offset = 0;
  let pendingPax: Array<[string, string]> | null = null;
  let pendingLongName: string | null = null;
  while (offset + BLOCK <= tar.length) {
    const header = Buffer.from(tar.subarray(offset, offset + BLOCK));
    if (header.every((b) => b === 0)) break;
    const size = readSize(header);
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = offset + BLOCK;
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + padded(size);
    if (type === "g") continue;
    if (type === "x") { pendingPax = paxRecords(data); continue; }
    if (type === "L") { pendingLongName = readString(data, 0, data.length); continue; }
    const magic = readString(header, 257, 6);
    const prefix = magic.startsWith("ustar") ? readString(header, 345, 155) : "";
    const headerName = prefix ? `${prefix}/${readString(header, 0, 100)}` : readString(header, 0, 100);
    const paxPath = pendingPax?.find(([k]) => k === "path")?.[1];
    const fullName = paxPath ?? pendingLongName ?? headerName;
    const pax = pendingPax;
    pendingPax = null; pendingLongName = null;
    const stripped = rename(fullName);
    if (stripped === null || stripped === "" || stripped === "/") continue;
    let records = pax ? pax.filter(([k]) => k !== "path") : [];
    if (type === "1") {
      const link = records.find(([k]) => k === "linkpath")?.[1] ?? readString(header, 157, 100);
      const strippedLink = rename(link);
      if (!strippedLink) continue;
      records = records.filter(([k]) => k !== "linkpath");
      header.fill(0, 157, 257);
      if (Buffer.byteLength(strippedLink) <= 100) header.write(strippedLink, 157, "utf8");
      else records.push(["linkpath", strippedLink]);
    }
    if (!writeName(header, stripped)) records.push(["path", stripped]);
    setChecksum(header);
    if (records.length) out.push(paxHeaderBlock(encodePax(records)));
    out.push(header, tar.subarray(dataStart, dataStart + padded(size)));
  }
  out.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(out);
}

/** A minimal ustar archive of files (for tests and fixtures). */
export function createTar(files: Array<{ name: string; content: string | Buffer; type?: "file" | "dir" }>): Buffer {
  const out: Buffer[] = [];
  for (const f of files) {
    const data = f.type === "dir" ? Buffer.alloc(0) : Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf8");
    const header = Buffer.alloc(BLOCK);
    const fits = writeName(header, f.name);
    if (!fits) out.push(paxHeaderBlock(encodePax([["path", f.name]])));
    writeOctal(header, 100, 8, f.type === "dir" ? 0o755 : 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, data.length);
    writeOctal(header, 136, 12, 0);
    header[156] = (f.type === "dir" ? "5" : "0").charCodeAt(0);
    header.write("ustar\u000000", 257, "binary");
    setChecksum(header);
    out.push(header, data, Buffer.alloc(padded(data.length) - data.length));
  }
  out.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(out);
}

/** Names in an archive, in order (follows pax paths). For tests. */
export function listTar(tar: Buffer): string[] {
  const names: string[] = [];
  let offset = 0;
  let pax: string | null = null;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    const size = readSize(header);
    const type = String.fromCharCode(header[156] || 0x30);
    const data = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + padded(size);
    if (type === "x") { pax = paxRecords(data).find(([k]) => k === "path")?.[1] ?? null; continue; }
    if (type === "g") continue;
    const prefix = readString(header, 345, 155);
    names.push(pax ?? (prefix ? `${prefix}/${readString(header, 0, 100)}` : readString(header, 0, 100)));
    pax = null;
  }
  return names;
}

/**
 * Every entry name in an archive, and the contents of the regular files `want` asks for (up to `maxBytes` each).
 * Follows pax and GNU long names like stripTopDirectory.
 */
export function readTar(tar: Buffer, want: (name: string) => boolean, maxBytes = 256 * 1024): { names: string[]; files: Map<string, string> } {
  const names: string[] = [];
  const files = new Map<string, string>();
  let offset = 0;
  let pax: string | null = null;
  let longName: string | null = null;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    const size = readSize(header);
    const type = String.fromCharCode(header[156] || 0x30);
    const data = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + padded(size);
    if (type === "x") { pax = paxRecords(data).find(([k]) => k === "path")?.[1] ?? null; continue; }
    if (type === "L") { longName = readString(data, 0, data.length); continue; }
    if (type === "g") continue;
    const magic = readString(header, 257, 6);
    const prefix = magic.startsWith("ustar") ? readString(header, 345, 155) : "";
    const name = (pax ?? longName ?? (prefix ? `${prefix}/${readString(header, 0, 100)}` : readString(header, 0, 100))).replace(/^\.\//, "");
    pax = null; longName = null;
    names.push(type === "5" && !name.endsWith("/") ? `${name}/` : name);
    if ((type === "0" || type === "\0") && size <= maxBytes && want(name)) files.set(name, data.toString("utf8"));
  }
  return { names, files };
}

/** The archive with extra files added at the end (later entries win when Docker unpacks the build context). */
export function appendToTar(tar: Buffer, extra: Array<{ name: string; content: string | Buffer }>): Buffer {
  let end = 0;
  let offset = 0;
  while (offset + BLOCK <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    offset += BLOCK + padded(readSize(header));
    end = offset;
  }
  return Buffer.concat([tar.subarray(0, end), createTar(extra)]);
}
