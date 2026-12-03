/** Small formatting helpers for the V19 Code pages. Pure. */

export function relativeTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return then.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Language label from a file name, for the file header. */
export function languageOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  if (/^Dockerfile/i.test(name)) return "Dockerfile";
  if (/^Makefile$/i.test(name)) return "Makefile";
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const map: Record<string, string> = {
    ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript",
    py: "Python", go: "Go", rb: "Ruby", rs: "Rust", java: "Java", kt: "Kotlin", swift: "Swift", m: "Objective-C",
    cs: "C#", c: "C", h: "C", cpp: "C++", hpp: "C++", php: "PHP", scala: "Scala", dart: "Dart",
    json: "JSON", yml: "YAML", yaml: "YAML", toml: "TOML", xml: "XML", html: "HTML", css: "CSS", scss: "SCSS",
    md: "Markdown", mdx: "Markdown", sql: "SQL", sh: "Shell", bash: "Shell", zsh: "Shell", ps1: "PowerShell",
    tf: "Terraform", hcl: "HCL", prisma: "Prisma", graphql: "GraphQL", proto: "Protocol Buffers", plist: "Property list",
  };
  return map[ext] ?? (ext ? ext.toUpperCase() : "Text");
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}
