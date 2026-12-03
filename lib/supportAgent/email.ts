/** Support email bodies are always plain text; this renders them as escaped HTML paragraphs. */
export function plainTextHtml(text: string): string {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  return escaped.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}

/** Strips quoted earlier messages and signatures from an inbound email reply. */
export function latestReplyText(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^On .{5,200} wrote:\s*$/.test(line.trim())) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break;
    if (/^From: .+/.test(line.trim()) && out.length > 0) break;
    if (line.trim() === "--") break;
    out.push(line);
  }
  return out.join("\n").trim().slice(0, 8_000);
}

/** "Jane Doe <jane@x.com>" or "jane@x.com" → { email, name }. */
export function parseAddress(raw: string): { email: string; name: string | null } | null {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>\s]+@[^>\s]+)>\s*$/) ?? raw.match(/^\s*()([^\s<>]+@[^\s<>]+)\s*$/);
  if (!m) return null;
  const email = m[2].toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const name = m[1]?.trim() || null;
  return { email, name: name && name.length <= 120 ? name : null };
}

/** Addresses V19 Support must never auto-reply to (loops, bounces, bulk mail). */
export function isAutomatedSender(email: string, headers: Record<string, string>): boolean {
  if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce[s]?|notifications?)@/i.test(email)) return true;
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  if (h["auto-submitted"] && h["auto-submitted"] !== "no") return true;
  if (/^(bulk|list|junk|auto_reply)$/i.test(h["precedence"] ?? "")) return true;
  if (h["x-v19-support"]) return true;
  if (h["list-unsubscribe"] || h["list-id"]) return true;
  return false;
}
