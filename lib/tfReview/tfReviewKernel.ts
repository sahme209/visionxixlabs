/**
 * Terraform change review: before anyone approves a release, read the Terraform files it changes and say what the
 * change brings that was not there before: a network rule open to the whole internet, storage or a database made
 * public, very wide permissions, a guard against deletion taken away, a resource that holds data taken out of the
 * files, the state backend moved, encryption turned off, a module from a new place or with no fixed version, a
 * command run during apply, a secret written into the files.
 *
 * It compares each block (resource, module, data, terraform) at the live commit with the same block at the commit
 * under review and reports only what the change introduces: a rule that was already open is not news.
 *
 * Read: *.tf and *.tfvars. The rule pack (TF_RULES) can be tuned per environment with tags:
 *   tf-block:<rule>  tf-warn:<rule>  tf-off:<rule>
 *
 * Honesty rules: it reads the files, never runs a plan, and never says a change is safe ("nothing unusual found" is
 * the most it says). It cannot say what Terraform will really create, change or destroy, does not open modules and
 * does not follow variables, and says so. A secret's value is never copied into the report, only its name. A file
 * it could not fetch or parse is "not checked", never harmless. Pure: no I/O and no clock.
 */
import { TF_RULES, TF_RULE_IDS, TF_VERDICT_LABEL, type TfAction, type TfFile, type TfFinding, type TfInputFile, type TfReviewReport, type TfRule, type TfSeverity, type TfVerdict } from "./tfReviewRules";
export { TF_RULES, TF_RULE_IDS, TF_VERDICT_LABEL };
export type { TfAction, TfFile, TfFinding, TfInputFile, TfReviewReport, TfRule, TfSeverity, TfVerdict };

export const TF_MAX_FILES = 20;
export const TF_MAX_BYTES = 256_000;
const SEVERITY_ORDER: TfSeverity[] = ["critical", "high", "medium", "low"];

export function isTerraformPath(path: string): boolean {
  const p = path.toLowerCase();
  return !p.includes("/.terraform/") && !p.startsWith(".terraform/") && /\.(tf|tfvars)(\.json)?$/.test(p);
}
const isJsonForm = (path: string) => /\.json$/i.test(path);
const isVarsFile = (path: string) => /\.tfvars$/i.test(path);

/**
 * Two same-length views of an HCL text: `code` with comments blanked, and `mask` with the inside of every string
 * and heredoc blanked too, so braces in `mask` are structure only. Null when a string, comment or heredoc never ends.
 */
export function hclViews(text: string): { code: string; mask: string } | null {
  const code = text.split("");
  const mask = text.split("");
  const n = text.length;
  const blank = (arr: string[], from: number, to: number) => { for (let k = from; k < to; k++) if (arr[k] !== "\n") arr[k] = " "; };
  // Returns the index after the closing quote, or -1.
  const skipString = (start: number): number => {
    let i = start + 1;
    while (i < n) {
      const c = text[i];
      if (c === "\\") { i += 2; continue; }
      if (c === "\n") return -1;
      if (c === '"') return i + 1;
      if ((c === "$" || c === "%") && text[i + 1] === "{") {
        let depth = 1; i += 2;
        while (i < n && depth > 0) {
          const d = text[i];
          if (d === '"') { const end = skipString(i); if (end < 0) return -1; i = end; continue; }
          if (d === "{") depth++; else if (d === "}") depth--;
          i++;
        }
        continue;
      }
      i++;
    }
    return -1;
  };
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === "#" || (c === "/" && text[i + 1] === "/")) {
      let end = text.indexOf("\n", i); if (end < 0) end = n;
      blank(code, i, end); blank(mask, i, end); i = end; continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2); if (end < 0) return null;
      blank(code, i, end + 2); blank(mask, i, end + 2); i = end + 2; continue;
    }
    if (c === '"') {
      const end = skipString(i); if (end < 0) return null;
      blank(mask, i + 1, end - 1); i = end; continue;
    }
    if (c === "<" && text[i + 1] === "<") {
      const m = /^<<(-?)([A-Za-z_][A-Za-z0-9_]*)[ \t]*\r?\n/.exec(text.slice(i, i + 200));
      if (m) {
        const bodyStart = i + m[0].length;
        const close = new RegExp(`^[ \\t]*${m[2]}[ \\t]*\\r?$`, "m").exec(text.slice(bodyStart));
        if (!close) return null;
        const bodyEnd = bodyStart + close.index;
        blank(mask, bodyStart, bodyEnd);
        i = bodyEnd + close[0].length; continue;
      }
    }
    i++;
  }
  return { code: code.join(""), mask: mask.join("") };
}

export interface HclBlock {
  type: string;
  labels: string[];
  /** Body between the braces, comments blanked. */
  code: string;
  /** Same body with string contents blanked. */
  mask: string;
}

/** The blocks directly inside a text (not `name = { … }` values). Null when braces do not balance. */
export function hclBlocks(code: string, mask: string): HclBlock[] | null {
  const out: HclBlock[] = [];
  let depth = 0; let stmt = 0; let open = -1; let header = "";
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i];
    if (c === "{" || c === "[" || c === "(") {
      if (depth === 0 && c === "{") { header = code.slice(stmt, i); open = i; }
      depth++;
    } else if (c === "}" || c === "]" || c === ")") {
      depth--;
      if (depth < 0) return null;
      if (depth === 0) {
        if (c === "}" && open >= 0) {
          const m = /^\s*([A-Za-z_][\w-]*)((?:\s+(?:"[^"\n]*"|[A-Za-z_][\w-]*))*)\s*$/.exec(header);
          if (m && !/=/.test(mask.slice(stmt, open))) {
            const labels = [...m[2].matchAll(/"([^"\n]*)"|([A-Za-z_][\w-]*)/g)].map((x) => x[1] ?? x[2]);
            out.push({ type: m[1], labels, code: code.slice(open + 1, i), mask: mask.slice(open + 1, i) });
          }
        }
        open = -1; stmt = i + 1;
      }
    } else if (c === "\n" && depth === 0) stmt = i + 1;
  }
  return depth === 0 ? out : null;
}

/** `name = value` lines anywhere in a body; the value is the rest of the line. */
function lineAttrs(code: string, mask: string): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = [];
  for (const m of mask.matchAll(/^[ \t]*([A-Za-z_][\w-]*)[ \t]*=(?!=)[ \t]*(.*)$/gm)) {
    const valueStart = (m.index ?? 0) + m[0].length - m[2].length;
    out.push({ name: m[1], value: code.slice(valueStart, valueStart + m[2].length).trim() });
  }
  return out;
}
/** Attributes of the block itself, not of blocks nested in it. */
function ownAttrs(b: { code: string; mask: string }): Map<string, string> {
  let code = b.code; let mask = b.mask;
  for (const child of hclBlocks(b.code, b.mask) ?? []) {
    const at = code.indexOf(child.code);
    if (at >= 0) { const pad = child.code.replace(/[^\n]/g, " "); code = code.slice(0, at) + pad + code.slice(at + pad.length); mask = mask.slice(0, at) + pad + mask.slice(at + pad.length); }
  }
  return new Map(lineAttrs(code, mask).map((a) => [a.name, a.value]));
}
const literal = (value: string | undefined): string | null => {
  const m = value === undefined ? null : /^"([^"$%\\]*)"\s*,?$/.exec(value);
  return m ? m[1] : null;
};

const SECRET_NAME = /(password|passwd|secret|token|api_?key|access_key|secret_key|private_key|client_secret)$/i;
const PLACEHOLDER = /^(|x+|\*+|change[-_ ]?me|todo|tbd|example|dummy|placeholder|redacted|none|null|<.*>)$/i;
const looksWrittenSecret = (name: string, value: string): boolean => {
  if (!SECRET_NAME.test(name)) return false;
  const v = literal(value);
  return v !== null && v.length >= 6 && !PLACEHOLDER.test(v.trim()) && !/^(arn:|\/|\.\/|secret:\/\/)/.test(v);
};

const isIngress = (c: HclBlock) => c.type === "ingress" || (c.type === "dynamic" && c.labels[0] === "ingress");
const WORLD = /"(0\.0\.0\.0\/0|::\/0)"/;
/** Says how a block opens to the internet, or null. */
function worldOpen(b: Block): string | null {
  const type = b.labels[0] ?? "";
  if (b.type !== "resource") return null;
  const portOf = (x: { code: string; mask: string }) => {
    const a = ownAttrs(x);
    const from = a.get("from_port"); const to = a.get("to_port");
    if (from && to && /^\d+$/.test(from) && from === to) return ` on port ${from}${from === "22" ? " (SSH)" : from === "3389" ? " (remote desktop)" : ""}`;
    if (from && to && /^\d+$/.test(from) && /^\d+$/.test(to) && from !== to) return from === "0" && (to === "0" || to === "65535") ? " on every port" : ` on ports ${from} to ${to}`;
    return "";
  };
  const children = hclBlocks(b.code, b.mask) ?? [];
  if (/^aws_(default_)?security_group$/.test(type) || (/security_group|firewall/.test(type) && children.some(isIngress))) {
    const hit = children.find((c) => isIngress(c) && WORLD.test(c.code));
    return hit ? `lets the whole internet in${portOf(hit)}` : null;
  }
  const own = ownAttrs(b);
  if (type === "aws_security_group_rule") return literal(own.get("type")) === "ingress" && WORLD.test(b.code) ? `lets the whole internet in${portOf(b)}` : null;
  if (type === "aws_vpc_security_group_ingress_rule") return WORLD.test(b.code) ? `lets the whole internet in${portOf(b)}` : null;
  if (type === "google_compute_firewall") return literal(own.get("direction")) !== "EGRESS" && /source_ranges/.test(b.mask) && WORLD.test(b.code) ? "lets the whole internet in" : null;
  if (type === "azurerm_network_security_rule" || type === "azurerm_network_security_group") {
    const rules = type === "azurerm_network_security_rule" ? [b as { code: string; mask: string }] : children.filter((c) => c.type === "security_rule");
    for (const r of rules) {
      const a = ownAttrs(r);
      const src = literal(a.get("source_address_prefix"));
      if (literal(a.get("direction")) === "Inbound" && literal(a.get("access")) === "Allow" && src !== null && /^(\*|0\.0\.0\.0\/0|Internet)$/i.test(src)) return "lets the whole internet in";
    }
  }
  return null;
}

const PUBLIC_PATTERNS: Array<{ re: RegExp; words: string }> = [
  { re: /\bacl\s*=\s*"public-read(-write)?"/, words: "gives everyone on the internet access (public ACL)" },
  { re: /\b(block_public_acls|block_public_policy|ignore_public_acls|restrict_public_buckets)\s*=\s*false/, words: "turns off a public access block" },
  { re: /\bpublicly_accessible\s*=\s*true/, words: "is reachable from the internet (publicly_accessible)" },
  { re: /"(allUsers|allAuthenticatedUsers)"/, words: "gives access to everyone (allUsers)" },
  { re: /\ballow_(nested_items_to_be_public|blob_public_access)\s*=\s*true/, words: "allows public access to its contents" },
  { re: /"?Principal"?\s*[:=]\s*"\*"/, words: "has a policy that applies to anyone (Principal *)" },
];
const IAM_PATTERNS: Array<{ re: RegExp; words: string }> = [
  { re: /"?Action"?\s*[:=]\s*(\[\s*)?"\*"/, words: "allows every action (Action *)" },
  { re: /\bactions\s*=\s*\[\s*"\*"\s*\]/, words: "allows every action (actions *)" },
  { re: /\bAdministratorAccess\b/, words: "attaches AdministratorAccess" },
  { re: /"roles\/(owner|editor)"/, words: "grants the project owner or editor role" },
  { re: /\brole_definition_name\s*=\s*"Owner"/, words: "grants the Owner role" },
];
const ENCRYPTION_OFF = /\b(storage_encrypted|encrypted|kms_encrypted|encryption_at_rest_enabled|at_rest_encryption_enabled|transit_encryption_enabled|https_only|enable_https_traffic_only|enforce_ssl)\s*=\s*false\b/;
export const TF_DATA_TYPE = /(^|_)(db|rds|database|dynamodb|sql|spanner|bigquery|bigtable|redis|elasticache|memcache|docdb|neptune|redshift|opensearch|elasticsearch|efs|ebs|disk|volume|bucket|storage_account|storage_container|kms_key|key_vault|cosmosdb|firestore|filestore|snapshot|backup)(_|$)/;

type ModuleSource = { kind: "local" } | { kind: "git"; where: string; ref: string | null } | { kind: "registry"; where: string } | { kind: "other"; where: string };
function moduleSource(raw: string): ModuleSource {
  if (/^\.{1,2}\//.test(raw)) return { kind: "local" };
  const s = raw.replace(/^git::/, "");
  if (raw.startsWith("git::") || /^git@|^(https?:\/\/)?(github\.com|gitlab\.com|bitbucket\.org)[/:]|\.git(\/\/|\?|$)/.test(s)) {
    const ref = /[?&]ref=([^&]+)/.exec(s)?.[1] ?? null;
    return { kind: "git", where: s.replace(/\?.*$/, "").replace(/^https?:\/\//, "").replace(/^git@([^:]+):/, "$1/").replace(/\.git(?=\/\/|$)/, "").replace(/\/\/.*$/, ""), ref };
  }
  if (/^([\w.-]+\/)?[\w-]+\/[\w-]+\/[\w-]+(\/\/.*)?$/.test(raw) && !/^https?:/.test(raw)) return { kind: "registry", where: raw.replace(/\/\/.*$/, "") };
  return { kind: "other", where: raw.replace(/\?.*$/, "") };
}
/** Why a module's code is not fixed, or null when it is (or V19 cannot tell). */
function unpinnedReason(b: Block): string | null {
  const own = ownAttrs(b);
  const raw = literal(own.get("source"));
  if (raw === null) return null;
  const src = moduleSource(raw);
  if (src.kind === "git") {
    if (!src.ref) return "has no ?ref=, so it follows the default branch";
    return /^(main|master|head|develop|dev|trunk)$/i.test(src.ref) ? `follows the ${src.ref} branch` : null;
  }
  if (src.kind === "registry") {
    const version = literal(own.get("version"));
    if (!own.has("version")) return "sets no version";
    if (version !== null && /^\s*>=?\s*[\d.]+\s*$/.test(version)) return `accepts any newer version (${version.trim()})`;
  }
  return null;
}

interface Block extends HclBlock { address: string; file: string }
function addressOf(b: HclBlock): string {
  if (b.type === "resource") return `${b.labels[0] ?? "?"}.${b.labels[1] ?? "?"}`;
  if (b.type === "data") return `data.${b.labels[0] ?? "?"}.${b.labels[1] ?? "?"}`;
  if (b.type === "module") return `module.${b.labels[0] ?? "?"}`;
  if (b.type === "variable") return `var.${b.labels[0] ?? "?"}`;
  return [b.type, ...b.labels].join(".");
}
type Parsed = { blocks: Block[]; vars: Array<{ name: string; value: string }> } | { note: string };
function parseFile(path: string, text: string): Parsed {
  if (isJsonForm(path)) return { note: "Terraform written as JSON is not read here; check it by hand." };
  if (text.length > TF_MAX_BYTES) return { note: "The file is too large for V19 to read here." };
  const views = hclViews(text);
  const blocks = views ? hclBlocks(views.code, views.mask) : null;
  if (!views || !blocks) return { note: "V19 could not parse this file (a string, comment or brace never closes), so it was not checked." };
  return { blocks: blocks.map((b) => ({ ...b, address: addressOf(b), file: path })), vars: isVarsFile(path) ? lineAttrs(views.code, views.mask) : [] };
}

export function tfPolicyFromTags(tags: readonly string[]): { actions: Record<TfRule, TfAction>; changed: Array<{ rule: TfRule; action: Exclude<TfAction, "off"> }>; off: TfRule[] } {
  const actions = Object.fromEntries(TF_RULE_IDS.map((r) => [r, TF_RULES[r].action])) as Record<TfRule, TfAction>;
  for (const raw of tags) {
    const m = raw.trim().toLowerCase().match(/^tf-(block|warn|off):([a-z-]+)$/);
    if (m && (TF_RULE_IDS as string[]).includes(m[2])) actions[m[2] as TfRule] = m[1] as TfAction;
  }
  const changed = TF_RULE_IDS.filter((r) => actions[r] !== "off" && actions[r] !== TF_RULES[r].action).map((r) => ({ rule: r, action: actions[r] as Exclude<TfAction, "off"> }));
  return { actions, changed, off: TF_RULE_IDS.filter((r) => actions[r] === "off") };
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** Blocks with the same address in one side are read together (several terraform blocks, for instance). */
function byAddress(blocks: Block[]): Map<string, Block> {
  const out = new Map<string, Block>();
  for (const b of blocks) {
    const was = out.get(b.address);
    out.set(b.address, was ? { ...was, code: `${was.code}\n${b.code}`, mask: `${was.mask}\n${b.mask}` } : b);
  }
  return out;
}
const backendText = (b: Block | undefined): string | null => {
  if (!b) return null;
  const found = (hclBlocks(b.code, b.mask) ?? []).filter((c) => c.type === "backend" || c.type === "cloud").map((c) => `${c.type} ${c.labels.join(" ")} { ${squash(c.code)} }`);
  return found.length ? found.join(" ") : "";
};
const backendKind = (b: Block | undefined): string | null => {
  const c = b ? (hclBlocks(b.code, b.mask) ?? []).find((x) => x.type === "backend" || x.type === "cloud") : undefined;
  return c ? (c.type === "cloud" ? "HCP Terraform" : c.labels[0] ?? "a backend") : null;
};
const commands = (b: Block): string[] => (hclBlocks(b.code, b.mask) ?? []).filter((c) => c.type === "provisioner" && /^(local|remote)-exec$/.test(c.labels[0] ?? "")).map((c) => `${c.labels[0]}:${squash(c.code)}`);

/** Null when the change touches no Terraform file. */
export function reviewTerraform(input: { files: readonly TfInputFile[]; tags?: readonly string[] }): TfReviewReport | null {
  if (!input.files.length) return null;
  const policy = tfPolicyFromTags(input.tags ?? []);
  const files: TfFile[] = [];
  const findings: TfFinding[] = [];
  const seen = new Set<string>();
  const add = (rule: TfRule, file: string, address: string | null, why: string) => {
    const action = policy.actions[rule];
    if (action === "off") return;
    const key = `${rule}|${address ?? file}|${why}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ rule, severity: TF_RULES[rule].severity, action, file, address, why, fix: TF_RULES[rule].fix });
  };

  const before: Block[] = []; const after: Block[] = [];
  let complete = true; // false when a file's blocks on either side are not known, so "removed" cannot be said
  for (const f of input.files) {
    const change: TfFile["change"] = f.before === null && f.after !== null ? "added" : f.after === null && f.before !== null ? "removed" : "changed";
    if (f.unreadable) { files.push({ path: f.path, change, state: "not_checked", note: f.unreadable }); complete = false; continue; }
    if (f.before === null && f.after === null) { files.push({ path: f.path, change, state: "not_checked", note: "V19 did not fetch this file (too many Terraform files in one change)." }); complete = false; continue; }
    const was = f.before === null ? null : parseFile(f.path, f.before);
    const now = f.after === null ? null : parseFile(f.path, f.after);
    if (now && "note" in now) { files.push({ path: f.path, change, state: "not_checked", note: now.note }); complete = false; continue; }
    let note: string | null = f.after === null ? "The change removes this file." : null;
    if (was && "note" in was) { note = "The version at the live commit could not be read, so everything here counts as new."; complete = false; }
    else if (was) before.push(...was.blocks);
    if (now) after.push(...now.blocks);
    files.push({ path: f.path, change, state: "read", note });

    // Variables files: only written-in secrets.
    if (now && isVarsFile(f.path)) {
      const had = new Set((was && !("note" in was) ? was.vars : []).filter((v) => looksWrittenSecret(v.name, v.value)).map((v) => v.name));
      for (const v of now.vars) if (looksWrittenSecret(v.name, v.value) && !had.has(v.name)) add("secret-in-code", f.path, null, `${f.path.split("/").pop()} sets ${v.name} to a written-in value.`);
    }
  }

  const A = byAddress(before); const B = byAddress(after);
  const counted = (b: Block) => b.type === "resource" || b.type === "module";
  const blocks = { added: 0, changed: 0, removed: 0 };

  for (const b of B.values()) {
    const a = A.get(b.address);
    if (counted(b)) { if (!a) blocks.added++; else if (squash(a.code) !== squash(b.code)) blocks.changed++; }
    if (a && squash(a.code) === squash(b.code)) continue;
    const isNew = (re: RegExp) => re.test(b.code) && !(a && re.test(a.code));
    const name = b.address;

    // Written-in secrets (also a variable's default).
    const hadSecret = new Set(a ? lineAttrs(a.code, a.mask).filter((x) => looksWrittenSecret(x.name, x.value)).map((x) => x.name) : []);
    for (const x of lineAttrs(b.code, b.mask)) if (looksWrittenSecret(x.name, x.value) && !hadSecret.has(x.name)) add("secret-in-code", b.file, name, `${name} sets ${x.name} to a written-in value.`);
    if (b.type === "variable" && SECRET_NAME.test(b.labels[0] ?? "")) {
      const def = ownAttrs(b).get("default"); const old = a ? ownAttrs(a).get("default") : undefined;
      if (def && looksWrittenSecret(b.labels[0], def) && !(old && looksWrittenSecret(b.labels[0], old))) add("secret-in-code", b.file, name, `${name} has a written-in default value.`);
    }

    const open = worldOpen(b);
    if (open && !(a && worldOpen(a))) add("open-to-world", b.file, name, `${name} ${open}.`);
    for (const p of PUBLIC_PATTERNS) if (isNew(p.re)) add("public-access", b.file, name, `${name} ${p.words}.`);
    for (const p of IAM_PATTERNS) if (isNew(p.re)) add("iam-wildcard", b.file, name, `${name} ${p.words}.`);
    if (isNew(ENCRYPTION_OFF)) add("encryption-off", b.file, name, `${name} sets ${ENCRYPTION_OFF.exec(b.code)?.[1]} to false.`);

    if (b.type === "resource") {
      if (a && /\bprevent_destroy\s*=\s*true\b/.test(a.code) && !/\bprevent_destroy\s*=\s*true\b/.test(b.code)) add("destroy-guard-off", b.file, name, `${name} is no longer protected by prevent_destroy.`);
      if (isNew(/\bforce_destroy\s*=\s*true\b/)) add("destroy-guard-off", b.file, name, `${name} can now be deleted with everything in it (force_destroy).`);
      if (a && /\bdeletion_protection(_enabled)?\s*=\s*true\b/.test(a.code) && /\bdeletion_protection(_enabled)?\s*=\s*false\b/.test(b.code)) add("destroy-guard-off", b.file, name, `${name} turns deletion protection off.`);
      if (a && isNew(/\bskip_final_snapshot\s*=\s*true\b/)) add("destroy-guard-off", b.file, name, `${name} would now be deleted without a final snapshot.`);
      const old = new Set(a ? commands(a) : []);
      for (const c of commands(b)) if (!old.has(c)) add("runs-command", b.file, name, `${name} runs a ${c.split(":")[0]} command when it is created.`);
    }
    if (b.type === "data" && b.labels[0] === "external" && !a) add("runs-command", b.file, name, `${name} runs a program on every plan and apply.`);

    if (b.type === "module") {
      const raw = literal(ownAttrs(b).get("source")); const oldRaw = a ? literal(ownAttrs(a).get("source")) : null;
      const src = raw === null ? null : moduleSource(raw); const oldSrc = oldRaw === null ? null : moduleSource(oldRaw);
      if (src && oldSrc && src.kind !== "local" && (oldSrc.kind === "local" ? true : oldSrc.where !== src.where)) add("module-moved", b.file, name, `${name} now comes from ${src.where} instead of ${oldSrc.kind === "local" ? "a folder in this repository" : oldSrc.where}.`);
      const why = unpinnedReason(b);
      if (why && !(a && unpinnedReason(a))) add("module-unpinned", b.file, name, `${name} ${why}.`);
    }

    if (b.type === "terraform" && a) {
      const was = backendText(a); const now = backendText(b);
      if (was !== now) {
        const from = backendKind(a); const to = backendKind(b);
        add("state-backend", b.file, "terraform", from && to && from !== to ? `The state moves from ${from} to ${to}.` : !to ? `The ${from} state backend is taken out, so the state falls back to a local file.` : !from ? `The state moves to ${to}.` : `The settings of the ${to} state backend change.`);
      }
    }
  }

  for (const a of A.values()) {
    if (B.has(a.address)) continue;
    if (counted(a)) blocks.removed++;
    if (a.type !== "resource" || !TF_DATA_TYPE.test(a.labels[0] ?? "") || !complete) continue;
    const kept = after.some((x) => (x.type === "moved" || x.type === "removed") && new RegExp(`\\bfrom\\s*=\\s*${a.address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(x.code));
    if (!kept) add("data-resource-removed", a.file, a.address, `${a.address} is taken out of the files with no moved or removed block, so Terraform would destroy it.`);
  }

  findings.sort((x, y) => Number(y.action === "block") - Number(x.action === "block") || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity) || x.file.localeCompare(y.file) || (x.address ?? "").localeCompare(y.address ?? ""));
  const counts = { block: findings.filter((f) => f.action === "block").length, warn: findings.filter((f) => f.action === "warn").length };

  const read = files.filter((f) => f.state === "read");
  const unread = files.length - read.length;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const what = [blocks.added ? `${blocks.added} added` : null, blocks.changed ? `${blocks.changed} changed` : null, blocks.removed ? `${blocks.removed} removed` : null].filter(Boolean).join(", ");
  const top = (list: TfFinding[]) => {
    const labels: string[] = [];
    for (const f of list) {
      const l = lower(TF_RULES[f.rule].label);
      if (!labels.includes(l)) labels.push(l);
      if (labels.length === 2) break;
    }
    return labels.join("; ");
  };

  let verdict: TfVerdict; let sentence: string;
  const head = `Terraform: ${plural(read.length, "file")} read${what ? `, resources and modules in them: ${what}` : ""}.`;
  if (!read.length) { verdict = "not_checked"; sentence = `V19 could not read the Terraform file${unread === 1 ? "" : "s"} in this change; check ${unread === 1 ? "it" : "them"} by hand.`; }
  else if (counts.block) { verdict = "stop"; sentence = `${head} The policy says stop: ${top(findings.filter((f) => f.action === "block"))}${counts.block > 2 ? `, and ${counts.block - 2} more` : ""}.`; }
  else if (counts.warn) { verdict = "look"; sentence = `${head} Worth a look: ${top(findings)}${counts.warn > 2 ? `, and ${counts.warn - 2} more` : ""}.`; }
  else { verdict = "routine"; sentence = `${head} Nothing unusual found in what the change adds; V19 ran no plan, so read the plan before applying.`; }
  if (unread && read.length) sentence += ` ${plural(unread, "Terraform file")} could not be read; check by hand.`;

  return { verdict, files, findings, blocks, counts, policy: { off: policy.off, changed: policy.changed }, sentence };
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
