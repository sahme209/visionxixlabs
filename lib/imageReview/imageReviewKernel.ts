/**
 * Dockerfile change review: before anyone approves a release, read the Dockerfiles it changes and say what the change
 * brings into the image that was not there before: a base image that is no longer pinned, comes from another
 * registry or goes back a version, a script piped straight from the internet into a shell, download checks turned
 * off, a secret written into the image, a container that now runs as root, a new port. The base image is most of
 * what ships, so a change to it belongs in the blast radius.
 *
 * It compares each Dockerfile at the live commit with the same file at the commit under review and reports only
 * what the change introduces: an image that was already unpinned is not news when only its tag moves; one that
 * loses its digest is.
 *
 * Read: Dockerfile, Containerfile, Dockerfile.<name>, <name>.Dockerfile. The rule pack (DF_RULES) can be tuned per
 * environment with tags:
 *   df-block:<rule>  df-warn:<rule>  df-off:<rule>
 *
 * Honesty rules: it reads the files, never builds them, and never says an image is safe ("nothing unusual found" is
 * the most it says). It does not look inside the base images (their packages, default user or known flaws) and says
 * so. A secret's value is never copied into the report, only its name. A file it could not fetch is "not checked",
 * never harmless. Pure: no I/O and no clock.
 */
import { DF_RULES, DF_RULE_IDS, DF_VERDICT_LABEL, type DfAction, type DfBaseChange, type DfFile, type DfFinding, type DfInputFile, type DfReviewReport, type DfRule, type DfSeverity, type DfUser, type DfVerdict } from "./imageReviewRules";
export { DF_RULES, DF_RULE_IDS, DF_VERDICT_LABEL };
export type { DfAction, DfBaseChange, DfFile, DfFinding, DfInputFile, DfReviewReport, DfRule, DfSeverity, DfUser, DfVerdict };

export const DF_MAX_FILES = 8;
export const DF_MAX_BYTES = 256_000;
const SEVERITY_ORDER: DfSeverity[] = ["critical", "high", "medium", "low"];

export function isDockerfilePath(path: string): boolean {
  const name = path.split("/").pop() ?? path;
  if (/\.(dockerignore|md|txt|json|ya?ml)$/i.test(name)) return false;
  return /^(dockerfile|containerfile)(\.[^/]+)?$/i.test(name) || /\.(dockerfile|containerfile)$/i.test(name);
}

export interface ImageRef {
  /** As written (after ARG defaults were filled in). */
  raw: string;
  registry: string;
  /** Repository path without the registry, e.g. "library/node". */
  repo: string;
  tag: string | null;
  digest: string | null;
}

interface Stage {
  name: string | null;
  /** External image, or null for scratch, an earlier stage or a name V19 could not work out. */
  image: ImageRef | null;
  /** Index of the earlier stage this one is built on, if any. */
  parent: number | null;
  unresolved: boolean;
  /** Last USER in this stage, as written. */
  user: string | null;
}

export interface DockerfileFacts {
  stages: Stage[];
  /** External base images, as written. */
  images: ImageRef[];
  /** Download-and-run snippets found in RUN, normalised. */
  pipes: Array<{ key: string; host: string | null; stage: string }>;
  tlsOff: Array<{ key: string; label: string; stage: string }>;
  remoteAdds: Array<{ key: string; url: string; stage: string }>;
  /** Literal values given to secret-like names; `key` is name + value, never shown. */
  secrets: Array<{ key: string; name: string; via: "ENV" | "ARG"; stage: string }>;
  ports: Array<{ port: string; stage: string }>;
  finalUser: DfUser;
}

const SECRET_NAME = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIALS?)/i;
const NOT_SECRET_NAME = /_(FILE|PATH|DIR|URL|URI|ENDPOINT|NAME|TYPE|ID|HEADER|LENGTH|TTL|EXPIRY|EXPIRES)$/i;
const looksSecret = (name: string, value: string) => SECRET_NAME.test(name) && !NOT_SECRET_NAME.test(name) && !value.includes("$") && value.length >= 6;
const PIPE_TO_SHELL = /\b(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:ba|z|da|k|a)?sh\b/gi;
const TLS_OFF: Array<{ re: RegExp; label: string }> = [
  { re: /--no-check-certificate\b/i, label: "wget --no-check-certificate" },
  { re: /\bcurl\b[^\n|;&]*(?:\s-k\b|\s--insecure\b|\s-[a-jl-zA-Z]*k[a-zA-Z]*\b)/i, label: "curl --insecure" },
  { re: /--allow-unauthenticated\b/i, label: "apt-get --allow-unauthenticated" },
  { re: /--trusted-host\b/i, label: "pip --trusted-host" },
  { re: /strict-ssl\s*[= ]\s*false/i, label: "npm strict-ssl false" },
  { re: /\bGIT_SSL_NO_VERIFY\s*=\s*(?:1|true)/i, label: "GIT_SSL_NO_VERIFY" },
  { re: /\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/i, label: "NODE_TLS_REJECT_UNAUTHORIZED=0" },
  { re: /--nogpgcheck\b|gpgcheck\s*=\s*0/i, label: "yum/dnf without signature checks" },
  { re: /\bapk\b[^\n]*--allow-untrusted\b/i, label: "apk --allow-untrusted" },
];

/** Splits a Dockerfile into instructions: continuation lines joined, comments dropped, heredoc bodies kept. */
export function dockerInstructions(text: string): Array<{ op: string; args: string }> {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let escape = "\\";
  for (const l of lines) {
    const m = l.match(/^\s*#\s*(\w+)\s*=\s*(\S+)\s*$/);
    if (!m) break;
    if (m[1].toLowerCase() === "escape" && (m[2] === "`" || m[2] === "\\")) escape = m[2];
  }
  const out: Array<{ op: string; args: string }> = [];
  let buf = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!buf && /^\s*(#|$)/.test(line)) continue;
    if (buf && /^\s*#/.test(line)) continue;
    const trimmed = line.replace(/\s+$/, "");
    if (trimmed.endsWith(escape)) { buf += `${trimmed.slice(0, -1)} `; continue; }
    buf += trimmed;
    const m = buf.match(/^\s*([A-Za-z]+)\s*([\s\S]*)$/);
    buf = "";
    if (!m) continue;
    let args = m[2];
    // Heredocs: RUN <<EOF … EOF (one or more).
    const marks = [...args.matchAll(/<<-?\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?/g)].map((h) => h[1]);
    for (const mark of marks) {
      const body: string[] = [];
      while (i + 1 < lines.length) {
        i++;
        if (lines[i].trim() === mark) break;
        body.push(lines[i]);
      }
      args += `\n${body.join("\n")}`;
    }
    out.push({ op: m[1].toUpperCase(), args });
  }
  return out;
}

export function parseImageRef(raw: string): ImageRef | null {
  const s = raw.trim();
  if (!s || /\s/.test(s) || s.includes("$")) return null;
  let rest = s;
  let digest: string | null = null;
  const at = rest.indexOf("@");
  if (at >= 0) { digest = rest.slice(at + 1); rest = rest.slice(0, at); }
  const parts = rest.split("/");
  let registry = "docker.io";
  if (parts.length > 1 && (parts[0].includes(".") || parts[0].includes(":") || parts[0] === "localhost")) registry = (parts.shift() as string).toLowerCase();
  let last = parts.pop() as string;
  let tag: string | null = null;
  const colon = last.lastIndexOf(":");
  if (colon > 0) { tag = last.slice(colon + 1); last = last.slice(0, colon); }
  parts.push(last);
  if (registry === "index.docker.io" || registry === "registry-1.docker.io") registry = "docker.io";
  if (registry === "docker.io" && parts.length === 1) parts.unshift("library");
  const repo = parts.join("/").toLowerCase();
  if (!repo || !/^[a-z0-9._/-]+$/.test(repo)) return null;
  return { raw: s, registry, repo, tag, digest };
}

const substitute = (value: string, vars: Map<string, string>): string =>
  value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, a: string | undefined, def: string | undefined, b: string | undefined) => {
    const name = (a ?? b) as string;
    const v = vars.get(name);
    if (v !== undefined && v !== "") return v;
    if (def !== undefined) return def;
    return whole;
  });

/** Splits "A=1 B='two words'" or legacy "A value" into pairs. */
function assignments(args: string): Array<{ name: string; value: string | null }> {
  const out: Array<{ name: string; value: string | null }> = [];
  const re = /([A-Za-z_][A-Za-z0-9_.-]*)(?:=("(?:[^"\\]|\\.)*"|'[^']*'|\S*))?/g;
  const trimmed = args.trim();
  if (/^[A-Za-z_][A-Za-z0-9_.-]*\s+[^=\s]/.test(trimmed) && !/^[A-Za-z_][A-Za-z0-9_.-]*\s+\S+=/.test(trimmed)) {
    const sp = trimmed.search(/\s/);
    return [{ name: trimmed.slice(0, sp), value: trimmed.slice(sp + 1).trim() }];
  }
  for (const m of trimmed.matchAll(re)) out.push({ name: m[1], value: m[2] === undefined ? null : m[2].replace(/^["']|["']$/g, "") });
  return out;
}

const userKind = (u: string | null): DfUser => {
  if (u === null) return "not_set";
  const who = u.trim().split(":")[0].toLowerCase();
  return who === "root" || who === "0" ? "root" : "non_root";
};

const hostOf = (s: string): string | null => {
  const m = s.match(/https?:\/\/([^/\s"'|;&]+)/i);
  return m ? m[1].toLowerCase() : null;
};

/** Reads the parts of a Dockerfile the review needs; a note when it isn't a readable Dockerfile. */
export function dockerfileFacts(text: string): DockerfileFacts | { note: string } {
  const ins = dockerInstructions(text);
  if (!ins.some((i) => i.op === "FROM")) return { note: "This file has no FROM line, so V19 did not treat it as a Dockerfile." };
  const globals = new Map<string, string>();
  const stages: Stage[] = [];
  const facts: DockerfileFacts = { stages, images: [], pipes: [], tlsOff: [], remoteAdds: [], secrets: [], ports: [], finalUser: "not_set" };
  let local = new Map<string, string>();
  const stageLabel = () => {
    const s = stages[stages.length - 1];
    return s?.name ?? `stage ${stages.length}`;
  };

  for (const { op, args } of ins) {
    if (op === "ARG") {
      for (const a of assignments(args)) {
        if (!stages.length) { if (a.value !== null) globals.set(a.name, a.value); }
        else local.set(a.name, a.value ?? globals.get(a.name) ?? "");
        if (a.value && looksSecret(a.name, a.value)) facts.secrets.push({ key: `${a.name}=${a.value}`, name: a.name, via: "ARG", stage: stages.length ? stageLabel() : "before the first stage" });
      }
      continue;
    }
    if (op === "FROM") {
      local = new Map();
      const tokens = args.trim().split(/\s+/).filter((t) => !t.startsWith("--"));
      const rawImage = substitute(tokens[0] ?? "", globals);
      const name = tokens.length >= 3 && tokens[1].toLowerCase() === "as" ? tokens[2] : null;
      const parentIdx = stages.findIndex((s) => s.name !== null && s.name.toLowerCase() === rawImage.toLowerCase());
      const stage: Stage = { name, image: null, parent: parentIdx >= 0 ? parentIdx : null, unresolved: false, user: null };
      if (parentIdx < 0 && rawImage.toLowerCase() !== "scratch") {
        const ref = parseImageRef(rawImage);
        if (ref) { stage.image = ref; facts.images.push(ref); } else stage.unresolved = true;
      }
      stages.push(stage);
      continue;
    }
    if (!stages.length) continue;
    const vars = new Map([...globals, ...local]);
    if (op === "USER") { stages[stages.length - 1].user = substitute(args.trim(), vars); continue; }
    if (op === "ENV") {
      for (const a of assignments(args)) {
        if (a.value !== null) local.set(a.name, a.value);
        if (a.value && looksSecret(a.name, a.value)) facts.secrets.push({ key: `${a.name}=${a.value}`, name: a.name, via: "ENV", stage: stageLabel() });
      }
      for (const t of TLS_OFF) if (t.re.test(args)) facts.tlsOff.push({ key: t.label, label: t.label, stage: stageLabel() });
      continue;
    }
    if (op === "RUN") {
      const body = args.replace(/\s+/g, " ");
      for (const m of body.matchAll(PIPE_TO_SHELL)) facts.pipes.push({ key: m[0].trim(), host: hostOf(m[0]), stage: stageLabel() });
      for (const t of TLS_OFF) if (t.re.test(body)) facts.tlsOff.push({ key: t.label, label: t.label, stage: stageLabel() });
      continue;
    }
    if (op === "ADD") {
      const tokens = args.trim().split(/\s+/);
      if (tokens.some((t) => /^--checksum=/i.test(t))) continue;
      const srcs = tokens.filter((t) => !t.startsWith("--")).slice(0, -1);
      for (const s of srcs) if (/^https?:\/\//i.test(s)) facts.remoteAdds.push({ key: s, url: s, stage: stageLabel() });
      continue;
    }
    if (op === "EXPOSE") {
      for (const t of substitute(args, vars).trim().split(/\s+/)) {
        const port = t.replace(/\/tcp$/i, "");
        if (/^\d+(-\d+)?(\/udp)?$/i.test(port)) facts.ports.push({ port, stage: stageLabel() });
      }
    }
  }

  // Who the final stage runs as: its own USER, else the stage it builds on; the base image's default is not known.
  let idx: number | null = stages.length - 1;
  let user: string | null = null;
  const seen = new Set<number>();
  while (idx !== null && !seen.has(idx)) {
    seen.add(idx);
    if (stages[idx].user !== null) { user = stages[idx].user; break; }
    idx = stages[idx].parent;
  }
  facts.finalUser = userKind(user);
  return facts;
}

/** The final stage's base image outside this file, following earlier stages. */
function finalBase(f: DockerfileFacts): ImageRef | null {
  let idx: number | null = f.stages.length - 1;
  const seen = new Set<number>();
  while (idx !== null && !seen.has(idx)) {
    seen.add(idx);
    const s: Stage = f.stages[idx];
    if (s.image) return s.image;
    idx = s.parent;
  }
  return null;
}

/** Leading version numbers of a tag: "20.11-alpine" → [20, 11]; null when the tag doesn't start with one. */
export function tagVersion(tag: string | null): number[] | null {
  if (!tag) return null;
  const m = tag.match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?=$|[-_.+a-z])/i);
  return m ? [m[1], m[2], m[3]].filter((x) => x !== undefined).map(Number) : null;
}
function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
const floating = (r: ImageRef) => !r.digest && (!r.tag || r.tag.toLowerCase() === "latest");

export function dfPolicyFromTags(tags: readonly string[]): { actions: Record<DfRule, DfAction>; changed: Array<{ rule: DfRule; action: Exclude<DfAction, "off"> }>; off: DfRule[] } {
  const actions = Object.fromEntries(DF_RULE_IDS.map((r) => [r, DF_RULES[r].action])) as Record<DfRule, DfAction>;
  for (const raw of tags) {
    const m = raw.trim().toLowerCase().match(/^df-(block|warn|off):([a-z-]+)$/);
    if (m && (DF_RULE_IDS as string[]).includes(m[2])) actions[m[2] as DfRule] = m[1] as DfAction;
  }
  const changed = DF_RULE_IDS.filter((r) => actions[r] !== "off" && actions[r] !== DF_RULES[r].action).map((r) => ({ rule: r, action: actions[r] as Exclude<DfAction, "off"> }));
  return { actions, changed, off: DF_RULE_IDS.filter((r) => actions[r] === "off") };
}

/** Null when the change touches no Dockerfile. */
export function reviewDockerfiles(input: { files: readonly DfInputFile[]; tags?: readonly string[] }): DfReviewReport | null {
  if (!input.files.length) return null;
  const policy = dfPolicyFromTags(input.tags ?? []);
  const files: DfFile[] = [];
  const findings: DfFinding[] = [];
  const bases: DfBaseChange[] = [];
  const seen = new Set<string>();
  const add = (rule: DfRule, file: string, stage: string | null, why: string) => {
    const action = policy.actions[rule];
    if (action === "off") return;
    const key = `${rule}|${file}|${stage ?? ""}|${why}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ rule, severity: DF_RULES[rule].severity, action, file, stage, why, fix: DF_RULES[rule].fix });
  };
  const base = (p: string) => p.split("/").pop() ?? p;

  for (const f of input.files) {
    const change: DfFile["change"] = f.before === null && f.after !== null ? "added" : f.after === null && f.before !== null ? "removed" : "changed";
    const blank = { path: f.path, change, stages: 0, finalBase: null, user: null };
    if (f.unreadable) { files.push({ ...blank, state: "not_checked", note: f.unreadable }); continue; }
    if (f.before === null && f.after === null) { files.push({ ...blank, state: "not_checked", note: "V19 did not fetch this file (too many Dockerfiles in one change)." }); continue; }
    const before = f.before === null ? null : dockerfileFacts(f.before);
    const after = f.after === null ? null : dockerfileFacts(f.after);
    if (after && "note" in after) { files.push({ ...blank, state: "not_checked", note: after.note }); continue; }
    const was = before && !("note" in before) ? before : null;
    if (!after) {
      files.push({ ...blank, state: "read", note: "The change removes this Dockerfile." });
      for (const img of new Map((was?.images ?? []).map((i) => [i.raw, i])).values()) bases.push({ file: f.path, from: img.raw, to: null });
      continue;
    }
    files.push({
      path: f.path, change, state: "read",
      note: before && "note" in before ? "The version at the live commit could not be read, so everything here counts as new." : null,
      stages: after.stages.length, finalBase: finalBase(after)?.raw ?? null, user: after.finalUser,
    });
    const name = base(f.path);
    const unresolved = after.stages.filter((s) => s.unresolved).length;
    if (unresolved) files[files.length - 1].note = `V19 could not work out ${unresolved === 1 ? "one base image" : `${unresolved} base images`} (a build argument with no default), so ${unresolved === 1 ? "it was" : "they were"} not checked.`;

    // Base images: only refs that are new in this file.
    const beforeRaw = new Set((was?.images ?? []).map((i) => i.raw));
    const afterRepos = new Set(after.images.map((i) => i.repo));
    const done = new Set<string>();
    for (const img of after.images) {
      if (beforeRaw.has(img.raw) || done.has(img.raw)) continue;
      done.add(img.raw);
      const prev = (was?.images ?? []).filter((p) => p.repo === img.repo);
      bases.push({ file: f.path, from: prev[0]?.raw ?? null, to: img.raw });
      if (prev.length && !prev.some((p) => p.registry === img.registry)) add("base-registry", f.path, null, `${name} now pulls ${img.repo} from ${img.registry} instead of ${prev[0].registry}.`);
      if (floating(img)) { if (!prev.some(floating)) add("base-latest", f.path, null, `${name} builds on ${img.raw}, which has no fixed version.`); }
      else if (!img.digest && (!prev.length || prev.some((p) => p.digest))) add("base-unpinned", f.path, null, `${name} builds on ${img.raw} by tag, not by digest.`);
      const v = tagVersion(img.tag);
      const pv = prev.map((p) => tagVersion(p.tag)).filter((x): x is number[] => !!x).sort((a, b) => compareVersions(b, a))[0];
      if (v && pv) {
        if (compareVersions(v, pv) < 0) add("base-older", f.path, null, `${name} moves ${img.repo} back from ${pv.join(".")} to ${v.join(".")}.`);
        else if (v[0] > pv[0]) add("base-major", f.path, null, `${name} moves ${img.repo} from ${pv[0]} to ${v[0]}.`);
      }
    }
    for (const img of new Map((was?.images ?? []).map((i) => [i.raw, i])).values()) if (!afterRepos.has(img.repo)) bases.push({ file: f.path, from: img.raw, to: null });

    // Root: only when the change makes it so (or the file is new).
    if (after.finalUser !== "non_root" && (!was || was.finalUser === "non_root")) {
      add("runs-as-root", f.path, "final stage", after.finalUser === "root" ? `${name} ends with USER root.` : was ? `${name} no longer sets a USER, so it runs as the base image's user, usually root.` : `${name} sets no USER, so it runs as the base image's user, usually root.`);
    }

    const had = <T extends { key: string }>(list: T[] | undefined) => new Set((list ?? []).map((x) => x.key));
    const oldPipes = had(was?.pipes);
    for (const p of after.pipes) if (!oldPipes.has(p.key)) add("curl-pipe-shell", f.path, p.stage, `${name} downloads ${p.host ?? "a script"} and runs it straight in a shell.`);
    const oldTls = had(was?.tlsOff);
    for (const t of after.tlsOff) if (!oldTls.has(t.key)) add("tls-off", f.path, t.stage, `${name} uses ${t.label}.`);
    const oldAdds = had(was?.remoteAdds);
    for (const a of after.remoteAdds) if (!oldAdds.has(a.key)) add("add-remote", f.path, a.stage, `${name} fetches ${hostOf(a.url) ?? a.url} with ADD and no checksum.`);
    const oldSecrets = had(was?.secrets);
    for (const s of after.secrets) if (!oldSecrets.has(s.key)) add("secret-in-image", f.path, s.stage, `${name} sets ${s.name} to a written-in value with ${s.via}.`);
    const oldPorts = new Set((was?.ports ?? []).map((p) => p.port));
    for (const p of after.ports) if (!oldPorts.has(p.port)) add("new-port", f.path, p.stage, `${name} now opens port ${p.port}${p.port === "22" ? " (SSH)" : ""}.`);
  }

  findings.sort((x, y) => Number(y.action === "block") - Number(x.action === "block") || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity) || x.file.localeCompare(y.file) || (x.stage ?? "").localeCompare(y.stage ?? ""));
  const counts = { block: findings.filter((f) => f.action === "block").length, warn: findings.filter((f) => f.action === "warn").length };

  const read = files.filter((f) => f.state === "read");
  const unread = files.length - read.length;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const byChange = (c: DfFile["change"]) => read.filter((f) => f.change === c).length;
  const what = [
    byChange("added") ? `${byChange("added")} added` : null,
    byChange("changed") ? `${byChange("changed")} changed` : null,
    byChange("removed") ? `${byChange("removed")} removed` : null,
  ].filter(Boolean).join(", ");
  const top = (list: DfFinding[]) => {
    const labels: string[] = [];
    for (const f of list) {
      const l = lower(DF_RULES[f.rule].label);
      if (!labels.includes(l)) labels.push(l);
      if (labels.length === 2) break;
    }
    return labels.join("; ");
  };

  let verdict: DfVerdict; let sentence: string;
  const head = `Dockerfiles: ${what || "no readable Dockerfile"}.`;
  if (!read.length) { verdict = "not_checked"; sentence = `V19 could not read the Dockerfile${unread === 1 ? "" : "s"} in this change; check ${unread === 1 ? "it" : "them"} by hand.`; }
  else if (counts.block) { verdict = "stop"; sentence = `${head} The policy says stop: ${top(findings.filter((f) => f.action === "block"))}${counts.block > 2 ? `, and ${counts.block - 2} more` : ""}.`; }
  else if (counts.warn) { verdict = "look"; sentence = `${head} Worth a look: ${top(findings)}${counts.warn > 2 ? `, and ${counts.warn - 2} more` : ""}.`; }
  else { verdict = "routine"; sentence = `${head} Nothing unusual found in what the change adds; V19 did not look inside the base images.`; }
  if (unread && read.length) sentence += ` ${plural(unread, "Dockerfile")} could not be read; check by hand.`;

  return { verdict, files, findings, bases, counts, policy: { off: policy.off, changed: policy.changed }, sentence };
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
