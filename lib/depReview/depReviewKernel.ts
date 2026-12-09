/**
 * Dependency change review: before anyone approves a release, read the lockfiles it changes and say, package
 * by package, what the release will install that it did not before, and which of it a careful engineer would
 * stop and look at. It compares each lockfile at the live commit with the same file at the commit under review
 * and reports only what the change introduces: a package that already came from Git is not news, one that
 * starts coming from Git is.
 *
 * Read: npm (package-lock.json and npm-shrinkwrap.json, lockfile versions 1 to 3), Cargo (Cargo.lock),
 * Go (go.mod require and replace lines) and pip (requirements*.txt with name==version pins). Other lockfiles
 * (yarn.lock, pnpm-lock.yaml, poetry.lock, Gemfile.lock, composer.lock …) are named as "not checked".
 *
 * The rule pack (DEP_RULES) can be tuned per environment with tags:
 *   dep-block:<rule>  dep-warn:<rule>  dep-off:<rule>
 *   dep-registry:<host> (one or more) registries the company uses besides the public one
 *
 * Honesty rules: it reads lockfiles, never installs anything, never looks packages up anywhere and never says a
 * change is safe ("nothing unusual found" is the most it says). A file it could not fetch or parse is
 * "not checked", never counted as harmless. It does not know about vulnerabilities; that is the scanners' job.
 * Pure: no I/O and no clock.
 */
import { DEP_RULES, DEP_RULE_IDS, DEP_VERDICT_LABEL, type DepAction, type DepChange, type DepEcosystem, type DepFile, type DepFinding, type DepInputFile, type DepReviewReport, type DepRule, type DepSeverity, type DepSource, type DepVerdict } from "./depReviewRules";
export { DEP_RULES, DEP_RULE_IDS, DEP_VERDICT_LABEL };
export type { DepAction, DepChange, DepEcosystem, DepFile, DepFinding, DepInputFile, DepReviewReport, DepRule, DepSeverity, DepSource, DepVerdict };

export const DEP_MAX_FILES = 6;
export const DEP_MAX_BYTES = 8_000_000;
export const DEP_MAX_CHANGES = 60;
const SEVERITY_ORDER: DepSeverity[] = ["critical", "high", "medium", "low"];
const PUBLIC_HOSTS: Record<DepEcosystem, readonly string[]> = {
  npm: ["registry.npmjs.org", "registry.yarnpkg.com"],
  cargo: ["github.com/rust-lang/crates.io-index", "index.crates.io"],
  go: ["proxy.golang.org"],
  pip: ["pypi.org", "files.pythonhosted.org"],
};

const READ: Array<{ test: RegExp; ecosystem: DepEcosystem }> = [
  { test: /(^|\/)(package-lock|npm-shrinkwrap)\.json$/i, ecosystem: "npm" },
  { test: /(^|\/)Cargo\.lock$/, ecosystem: "cargo" },
  { test: /(^|\/)go\.mod$/, ecosystem: "go" },
  { test: /(^|\/)requirements[^/]*\.txt$/i, ecosystem: "pip" },
];
const UNREAD = /(^|\/)(yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Pipfile\.lock|uv\.lock|Gemfile\.lock|composer\.lock|Podfile\.lock|Package\.resolved|gradle\.lockfile|packages\.lock\.json|mix\.lock|pubspec\.lock)$/i;
const TEST_DIR = /(^|\/)(__tests__|tests?|fixtures?|testdata|examples?)\//i;

export function depEcosystem(path: string): DepEcosystem | null {
  return READ.find((r) => r.test.test(path))?.ecosystem ?? null;
}

/** Lockfiles worth fetching (read ones first), plus ones V19 does not read so the report can name them. */
export function depCandidates<T extends { path: string }>(files: readonly T[]): T[] {
  return files
    .filter((f) => !TEST_DIR.test(f.path) && (depEcosystem(f.path) !== null || UNREAD.test(f.path)))
    .sort((a, b) => Number(depEcosystem(b.path) !== null) - Number(depEcosystem(a.path) !== null) || a.path.localeCompare(b.path));
}

export interface DepPackage {
  name: string;
  version: string;
  source: DepSource;
  /** Host or address the package comes from when it is not the public registry. */
  origin: string | null;
  checksum: string | null;
  installScript: boolean;
  direct: boolean;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 2048 ? v : null);

function hostOf(url: string): string | null {
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
}

/** registry / other_registry / git / url / file, with where it comes from. */
function classify(ecosystem: DepEcosystem, ref: string | null, extra: readonly string[]): { source: DepSource; origin: string | null } {
  if (!ref) return { source: "registry", origin: null };
  const r = ref.trim();
  if (/^(git\+|git:|github:|gitlab:|bitbucket:)|\.git(#|$)/i.test(r) || (ecosystem === "cargo" && r.startsWith("git+"))) return { source: "git", origin: r.replace(/^git\+/, "").split("#")[0].slice(0, 200) };
  if (/^(file:|link:|\.{0,2}\/)/i.test(r)) return { source: "file", origin: r.slice(0, 200) };
  if (ecosystem === "cargo" && r.startsWith("registry+")) {
    const index = r.slice("registry+".length).replace(/^https?:\/\//, "").replace(/\/$/, "").toLowerCase();
    const host = index.split("/")[0];
    return PUBLIC_HOSTS.cargo.includes(index) || PUBLIC_HOSTS.cargo.includes(host) ? { source: "registry", origin: null } : extra.includes(host) ? { source: "registry", origin: host } : { source: "other_registry", origin: host };
  }
  if (ecosystem === "cargo" && r.startsWith("sparse+")) {
    const host = hostOf(r.slice("sparse+".length));
    return !host || PUBLIC_HOSTS.cargo.includes(host) ? { source: "registry", origin: null } : extra.includes(host) ? { source: "registry", origin: host } : { source: "other_registry", origin: host };
  }
  if (/^https?:\/\//i.test(r)) {
    const host = hostOf(r);
    if (!host) return { source: "url", origin: r.slice(0, 200) };
    // npm records a registry tarball address; a tarball path under a registry host is a registry, anything else a plain URL.
    const looksLikeRegistry = ecosystem === "npm" ? /\/-\/[^/]+\.tgz$/i.test(new URL(r).pathname) : false;
    if (PUBLIC_HOSTS[ecosystem].includes(host)) return { source: "registry", origin: null };
    if (extra.includes(host)) return { source: "registry", origin: host };
    return looksLikeRegistry ? { source: "other_registry", origin: host } : { source: "url", origin: r.slice(0, 200) };
  }
  return { source: "registry", origin: null };
}

type ParseResult = { packages: DepPackage[] } | { note: string };

function parseNpm(text: string, extra: readonly string[]): ParseResult {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return { note: "The lockfile is not valid JSON, so V19 could not read it." }; }
  if (!isObj(doc)) return { note: "The lockfile is not in a form V19 reads." };
  const out: DepPackage[] = [];
  if (isObj(doc.packages)) {
    const root = isObj(doc.packages[""]) ? (doc.packages[""] as Obj) : {};
    const direct = new Set<string>(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((k) => (isObj(root[k]) ? Object.keys(root[k] as Obj) : [])));
    for (const [key, value] of Object.entries(doc.packages)) {
      if (!key || !isObj(value)) continue;
      const i = key.lastIndexOf("node_modules/");
      if (i < 0) continue; // workspace members (link targets) are the repository's own code
      if (value.link === true) continue;
      const name = s(value.name) ?? key.slice(i + "node_modules/".length);
      const version = s(value.version);
      if (!version) continue;
      const { source, origin } = classify("npm", s(value.resolved) ?? (/^(git|file|link|https?):/.test(version) ? version : null), extra);
      out.push({ name, version, source, origin, checksum: s(value.integrity), installScript: value.hasInstallScript === true, direct: key === `node_modules/${name}` && direct.has(name) });
    }
    return { packages: out };
  }
  if (isObj(doc.dependencies)) {
    const walk = (deps: Obj, top: boolean) => {
      for (const [name, value] of Object.entries(deps)) {
        if (!isObj(value)) continue;
        const version = s(value.version);
        if (version) {
          const { source, origin } = classify("npm", s(value.resolved) ?? (/^(git|file|https?):/.test(version) ? version : null), extra);
          out.push({ name, version, source, origin, checksum: s(value.integrity), installScript: false, direct: top });
        }
        if (isObj(value.dependencies)) walk(value.dependencies as Obj, false);
      }
    };
    walk(doc.dependencies as Obj, true);
    return { packages: out };
  }
  return { note: "The lockfile lists no packages V19 can read." };
}

function parseCargo(text: string, extra: readonly string[]): ParseResult {
  const out: DepPackage[] = [];
  const blocks = text.split(/^\[\[package\]\]\s*$/m).slice(1);
  if (!blocks.length) return /\[\[package\]\]/.test(text) ? { note: "The lockfile could not be read." } : { packages: [] };
  for (const block of blocks) {
    const field = (k: string) => block.match(new RegExp(`^${k}\\s*=\\s*"([^"\\n]{1,2048})"`, "m"))?.[1] ?? null;
    const name = field("name"); const version = field("version"); const src = field("source");
    if (!name || !version) continue;
    if (!src) continue; // the repository's own crates
    const { source, origin } = classify("cargo", src, extra);
    out.push({ name, version, source, origin, checksum: field("checksum"), installScript: false, direct: false });
  }
  return { packages: out };
}

function parseGo(text: string): ParseResult {
  const out = new Map<string, DepPackage>();
  const replaces = new Map<string, { target: string; version: string | null }>();
  let block: "require" | "replace" | null = null;
  const require = (l: string, indirect: boolean) => {
    const m = l.match(/^(\S+)\s+(v\S+)/);
    if (m) out.set(m[1], { name: m[1], version: m[2], source: "registry", origin: null, checksum: null, installScript: false, direct: !indirect });
  };
  const replace = (l: string) => {
    const m = l.match(/^(\S+)(?:\s+v\S+)?\s*=>\s*(\S+)(?:\s+(v\S+))?/);
    if (m) replaces.set(m[1], { target: m[2], version: m[3] ?? null });
  };
  for (const raw of text.split(/\r?\n/)) {
    const indirect = /\/\/\s*indirect\b/.test(raw);
    const l = raw.replace(/\/\/.*$/, "").trim();
    if (!l) continue;
    if (block) { if (l === ")") { block = null; continue; } if (block === "require") require(l, indirect); else replace(l); continue; }
    if (/^require\s*\($/.test(l)) { block = "require"; continue; }
    if (/^replace\s*\($/.test(l)) { block = "replace"; continue; }
    if (l.startsWith("require ")) require(l.slice(8).trim(), indirect);
    else if (l.startsWith("replace ")) replace(l.slice(8).trim());
  }
  for (const [name, r] of replaces) {
    const p = out.get(name) ?? { name, version: r.version ?? "replaced", source: "registry" as DepSource, origin: null, checksum: null, installScript: false, direct: true };
    if (/^(\.{1,2}\/|\/)/.test(r.target)) out.set(name, { ...p, version: p.version, source: "file", origin: r.target });
    else out.set(name, { ...p, version: r.version ?? p.version, source: "git", origin: r.target });
  }
  return { packages: [...out.values()] };
}

function parsePip(text: string, extra: readonly string[]): ParseResult {
  const out: DepPackage[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/\s+#.*$/, "").trim();
    if (!l || l.startsWith("#") || /^-(r|c|-requirement|-constraint)\b/.test(l)) continue;
    if (/^(-i|--index-url|--extra-index-url)\b/.test(l)) continue;
    const vcs = l.match(/^(?:-e\s+)?(git\+\S+?)(?:#egg=([\w.-]+))?$/);
    if (vcs) { out.push({ name: (vcs[2] ?? vcs[1].split("/").pop()?.replace(/\.git.*$/, "") ?? vcs[1]).toLowerCase(), version: vcs[1].split("@").pop() ?? "git", source: "git", origin: vcs[1].slice(4, 204), checksum: null, installScript: false, direct: true }); continue; }
    const direct = l.match(/^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*@\s*(\S+)/);
    if (direct) { const c = classify("pip", direct[2], extra); out.push({ name: direct[1].toLowerCase(), version: direct[2].slice(0, 80), source: c.source === "registry" ? "url" : c.source, origin: c.origin ?? direct[2].slice(0, 200), checksum: null, installScript: false, direct: true }); continue; }
    if (/^-e\s+/.test(l) || /^(\.{1,2}\/|\/|file:)/.test(l)) { out.push({ name: l.replace(/^-e\s+/, "").slice(0, 120), version: "local", source: "file", origin: l.replace(/^-e\s+/, "").slice(0, 200), checksum: null, installScript: false, direct: true }); continue; }
    const pin = l.match(/^([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*===?\s*([^\s;,\\]+)/);
    if (pin) {
      const hash = raw.match(/--hash=(sha256:[0-9a-f]{64})/i)?.[1] ?? null;
      out.push({ name: pin[1].toLowerCase().replace(/_/g, "-"), version: pin[2], source: "registry", origin: null, checksum: hash, installScript: false, direct: true });
    }
  }
  return { packages: out };
}

export function parseLockfile(ecosystem: DepEcosystem, text: string, extraRegistries: readonly string[] = []): ParseResult {
  if (text.length > DEP_MAX_BYTES) return { note: "The file is too large for V19 to read here." };
  switch (ecosystem) {
    case "npm": return parseNpm(text, extraRegistries);
    case "cargo": return parseCargo(text, extraRegistries);
    case "go": return parseGo(text);
    case "pip": return parsePip(text, extraRegistries);
  }
}

/** Compares dotted versions numerically ("1.10.0" > "1.9.3"); pre-release tags sort before the release. */
export function compareVersions(a: string, b: string): number {
  const norm = (v: string) => v.replace(/^v/i, "").split("+")[0];
  const [ma, pa] = norm(a).split(/-([^]*)/); const [mb, pb] = norm(b).split(/-([^]*)/);
  const na = ma.split(".").map((x) => Number.parseInt(x, 10)); const nb = mb.split(".").map((x) => Number.parseInt(x, 10));
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const x = Number.isFinite(na[i]) ? na[i] : 0; const y = Number.isFinite(nb[i]) ? nb[i] : 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  return (pa ?? "").localeCompare(pb ?? "");
}

/** The number that signals breaking changes: the major, or the minor under 1.0 (0.x), or the patch under 0.0 (0.0.x). */
function breakingPart(v: string): string {
  const n = v.replace(/^v/i, "").split(/[-+]/)[0].split(".");
  if (n[0] !== "0") return n[0] ?? "";
  if ((n[1] ?? "0") !== "0") return `0.${n[1]}`;
  return `0.0.${n[2] ?? "0"}`;
}
const versioned = (v: string) => /^v?\d+(\.\d+)*([-+].*)?$/i.test(v);

export function depPolicyFromTags(tags: readonly string[]): { actions: Record<DepRule, DepAction>; changed: Array<{ rule: DepRule; action: Exclude<DepAction, "off"> }>; off: DepRule[]; registries: string[] } {
  const actions = Object.fromEntries(DEP_RULE_IDS.map((r) => [r, DEP_RULES[r].action])) as Record<DepRule, DepAction>;
  const registries: string[] = [];
  for (const raw of tags) {
    const t = raw.trim().toLowerCase();
    const m = t.match(/^dep-(block|warn|off):([a-z-]+)$/);
    if (m && (DEP_RULE_IDS as string[]).includes(m[2])) actions[m[2] as DepRule] = m[1] as DepAction;
    const r = t.match(/^dep-registry:([a-z0-9.-]+(?::\d+)?)$/);
    if (r) registries.push(r[1]);
  }
  const changed = DEP_RULE_IDS.filter((r) => actions[r] !== "off" && actions[r] !== DEP_RULES[r].action).map((r) => ({ rule: r, action: actions[r] as Exclude<DepAction, "off"> }));
  const off = DEP_RULE_IDS.filter((r) => actions[r] === "off");
  return { actions, changed, off, registries: [...new Set(registries)] };
}

const SOURCE_RULE: Partial<Record<DepSource, DepRule>> = { git: "git-source", url: "url-source", file: "file-source", other_registry: "other-registry" };
const SOURCE_WORD: Record<DepSource, string> = { registry: "the registry", other_registry: "another registry", git: "a Git repository", url: "a web address", file: "a local path" };

/** Null when the change touches no lockfile at all. */
export function reviewDependencies(input: { files: readonly DepInputFile[]; tags?: readonly string[] }): DepReviewReport | null {
  if (!input.files.length) return null;
  const policy = depPolicyFromTags(input.tags ?? []);
  const files: DepFile[] = [];
  const findings: DepFinding[] = [];
  const changes: DepChange[] = [];
  const counts = { added: 0, removed: 0, upgraded: 0, downgraded: 0, majors: 0, block: 0, warn: 0 };
  const seen = new Set<string>();

  const add = (rule: DepRule, eco: DepEcosystem, name: string, from: string | null, to: string | null, file: string, why: string) => {
    const action = policy.actions[rule];
    if (action === "off") return;
    const key = `${rule}|${eco}|${name}|${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ rule, severity: DEP_RULES[rule].severity, action, ecosystem: eco, name, from, to, file, why, fix: DEP_RULES[rule].fix });
  };

  for (const f of input.files) {
    const eco = depEcosystem(f.path);
    if (!eco) { files.push({ path: f.path, ecosystem: null, state: "not_checked", note: "V19 does not read this kind of lockfile yet; check its changes by hand.", packages: 0 }); continue; }
    if (f.unreadable) { files.push({ path: f.path, ecosystem: eco, state: "not_checked", note: f.unreadable, packages: 0 }); continue; }
    if (f.before === null && f.after === null) { files.push({ path: f.path, ecosystem: eco, state: "not_checked", note: "V19 did not fetch this file (too many lockfiles in one change).", packages: 0 }); continue; }
    const before = f.before === null ? { packages: [] as DepPackage[] } : parseLockfile(eco, f.before, policy.registries);
    const after = f.after === null ? { packages: [] as DepPackage[] } : parseLockfile(eco, f.after, policy.registries);
    if ("note" in before || "note" in after) { files.push({ path: f.path, ecosystem: eco, state: "not_checked", note: ("note" in after ? after.note : "note" in before ? before.note : null), packages: 0 }); continue; }
    files.push({ path: f.path, ecosystem: eco, state: "read", note: f.after === null ? "The change removes this lockfile." : null, packages: after.packages.length });

    const group = (list: DepPackage[]) => { const m = new Map<string, DepPackage[]>(); for (const p of list) m.set(p.name, [...(m.get(p.name) ?? []), p]); return m; };
    const b = group(before.packages); const a = group(after.packages);
    const beforeExact = new Map(before.packages.map((p) => [`${p.name}@${p.version}`, p]));

    for (const [name, now] of a) {
      const was = b.get(name);
      const direct = now.some((p) => p.direct);
      const newest = [...now].sort((x, y) => compareVersions(y.version, x.version))[0];
      if (!was) {
        counts.added++;
        changes.push({ ecosystem: eco, name, change: "added", from: null, to: newest.version, direct, file: f.path });
        if (direct) add("new-direct", eco, name, null, newest.version, f.path, `Adds ${name} ${newest.version} as a direct dependency.`);
      } else {
        const oldNewest = [...was].sort((x, y) => compareVersions(y.version, x.version))[0];
        const oldVersions = new Set(was.map((p) => p.version)); const newVersions = new Set(now.map((p) => p.version));
        const same = oldVersions.size === newVersions.size && [...newVersions].every((v) => oldVersions.has(v));
        if (!same) {
          const cmp = versioned(oldNewest.version) && versioned(newest.version) ? compareVersions(newest.version, oldNewest.version) : 0;
          const kind: DepChange["change"] = cmp > 0 ? "upgraded" : cmp < 0 ? "downgraded" : "changed";
          if (kind === "upgraded") counts.upgraded++;
          if (kind === "downgraded") counts.downgraded++;
          changes.push({ ecosystem: eco, name, change: kind, from: oldNewest.version, to: newest.version, direct: direct || was.some((p) => p.direct), file: f.path });
          if (kind === "upgraded" && breakingPart(newest.version) !== breakingPart(oldNewest.version)) {
            counts.majors++;
            if (direct || was.some((p) => p.direct)) add("major-bump", eco, name, oldNewest.version, newest.version, f.path, `Moves ${name} from ${oldNewest.version} to ${newest.version}, a new major version.`);
          }
          if (kind === "downgraded") add("downgrade", eco, name, oldNewest.version, newest.version, f.path, `Takes ${name} back from ${oldNewest.version} to ${newest.version}.`);
        }
      }
      for (const p of now) {
        const old = beforeExact.get(`${p.name}@${p.version}`);
        if (old && old.checksum && p.checksum && old.checksum !== p.checksum && old.source === p.source) {
          add("checksum-changed", eco, p.name, p.version, p.version, f.path, `${p.name} ${p.version} has a different checksum than at the live commit; the same version should always be the same bytes.`);
        }
        const rule = SOURCE_RULE[p.source];
        const wasSame = was?.some((o) => o.source === p.source && o.origin === p.origin);
        if (rule && !wasSame) add(rule, eco, p.name, old?.version ?? was?.[0]?.version ?? null, p.version, f.path, `${p.name} ${p.version} now comes from ${SOURCE_WORD[p.source]}${p.origin ? ` (${p.origin})` : ""}.`);
        if (p.installScript && !(old?.installScript ?? was?.some((o) => o.installScript))) add("install-script", eco, p.name, old?.version ?? null, p.version, f.path, `${p.name} ${p.version} runs its own script when installed${old || was ? "; the version at the live commit did not" : ""}.`);
      }
    }
    for (const [name, was] of b) {
      if (a.has(name)) continue;
      counts.removed++;
      const oldNewest = [...was].sort((x, y) => compareVersions(y.version, x.version))[0];
      changes.push({ ecosystem: eco, name, change: "removed", from: oldNewest.version, to: null, direct: was.some((p) => p.direct), file: f.path });
    }
  }

  findings.sort((x, y) => Number(y.action === "block") - Number(x.action === "block") || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity) || x.name.localeCompare(y.name));
  counts.block = findings.filter((f) => f.action === "block").length;
  counts.warn = findings.filter((f) => f.action === "warn").length;
  changes.sort((x, y) => Number(y.direct) - Number(x.direct) || x.name.localeCompare(y.name));

  const read = files.filter((f) => f.state === "read");
  const unread = files.length - read.length;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const what = [
    counts.added ? `${plural(counts.added, "new package")}` : null,
    counts.upgraded ? `${counts.upgraded} upgraded${counts.majors ? ` (${counts.majors} to a new major version)` : ""}` : null,
    counts.downgraded ? `${counts.downgraded} downgraded` : null,
    counts.removed ? `${counts.removed} removed` : null,
  ].filter(Boolean).join(", ");
  const top = (list: DepFinding[]) => list.slice(0, 2).map((f) => `${lower(DEP_RULES[f.rule].label)}: ${f.name}${f.to ? ` ${f.to}` : ""}`).join("; ");

  let verdict: DepVerdict; let sentence: string;
  if (!read.length) { verdict = "not_checked"; sentence = `V19 could not read the lockfile${unread === 1 ? "" : "s"} in this change; check ${unread === 1 ? "it" : "them"} by hand.`; }
  else if (counts.block) { verdict = "stop"; sentence = `Dependencies: ${what || "no version changes"}. The policy says stop: ${top(findings.filter((f) => f.action === "block"))}${counts.block > 2 ? `, and ${plural(counts.block - 2, "more")}` : ""}.`; }
  else if (counts.warn) { verdict = "look"; sentence = `Dependencies: ${what || "no version changes"}. Worth a look: ${top(findings)}${counts.warn > 2 ? `, and ${plural(counts.warn - 2, "more")}` : ""}.`; }
  else { verdict = "routine"; sentence = what ? `Dependencies: ${what}. Nothing unusual found in the lockfiles; V19 did not check for known vulnerabilities.` : "The lockfiles changed but no package version did."; }
  if (unread && read.length) sentence += ` ${plural(unread, "lockfile")} could not be read; check by hand.`;

  return { verdict, files, changes: changes.slice(0, DEP_MAX_CHANGES), findings, counts, policy: { off: policy.off, changed: policy.changed, registries: policy.registries }, sentence };
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
