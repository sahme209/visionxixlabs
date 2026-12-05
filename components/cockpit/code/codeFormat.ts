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

/** Border and text color for a label chip, from the server's hex color. */
export function labelStyle(color: string | null): { borderColor: string; color: string } | undefined {
  const hex = (color ?? "").replace("#", "");
  return /^[0-9a-f]{6}$/i.test(hex) ? { borderColor: `#${hex}66`, color: `#${hex}` } : undefined;
}

/** Who opened an issue in V19 (from the note V19 adds to the body) and the body without that note. */
export function openedInV19By(body: string): { name: string; body: string } | null {
  const match = /\n?\n?_Opened in V19 by \*\*(.{1,120}?)\*\*\._\s*$/.exec(body);
  return match ? { name: match[1], body: body.slice(0, match.index) } : null;
}

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6", JavaScript: "#f1e05a", Python: "#3572A5", Go: "#00ADD8", Rust: "#dea584", Java: "#b07219", Kotlin: "#A97BFF",
  Swift: "#F05138", Ruby: "#701516", PHP: "#4F5D95", "C#": "#178600", C: "#555555", "C++": "#f34b7d", Shell: "#89e051", HTML: "#e34c26",
  CSS: "#563d7c", SCSS: "#c6538c", Dockerfile: "#384d54", HCL: "#844FBA", Dart: "#00B4AB", Vue: "#41b883", Svelte: "#ff3e00", SQL: "#e38c00",
  "Objective-C": "#438eff", Makefile: "#427819", PowerShell: "#012456", Lua: "#000080", Elixir: "#6e4a7e", Scala: "#c22d40", MDX: "#fcb32c",
};

/** A stable colour for a language bar segment (well-known languages keep their usual colour). */
export function languageColor(name: string): string {
  if (LANGUAGE_COLORS[name]) return LANGUAGE_COLORS[name];
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 45% 55%)`;
}

/** Languages as percentages of the total; anything under 0.5% is folded into "Other". */
export function languageShares(rows: Array<{ name: string; bytes: number }>): Array<{ name: string; percent: number; color: string }> {
  const total = rows.reduce((sum, row) => sum + row.bytes, 0);
  if (total <= 0) return [];
  const shares = rows.map((row) => ({ name: row.name, percent: (row.bytes / total) * 100 }));
  const main = shares.filter((row) => row.percent >= 0.5);
  const other = shares.filter((row) => row.percent < 0.5).reduce((sum, row) => sum + row.percent, 0);
  return [...main.map((row) => ({ ...row, color: languageColor(row.name) })), ...(other > 0 ? [{ name: "Other", percent: other, color: "#6b7280" }] : [])];
}
