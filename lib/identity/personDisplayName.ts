/**
 * A friendly display name when someone signed up without one (SU01b/SU02). Pure.
 *
 * "rosa@quarrypay.test" → "Rosa"; "rosa.alvarez@x" → "Rosa Alvarez". Digits and plus-tags are
 * dropped; when nothing readable remains, the caller keeps its own fallback.
 */
export function displayNameFromEmail(email: string | null | undefined): string | undefined {
  if (typeof email !== "string") return undefined;
  const local = email.trim().split("@")[0]?.split("+")[0] ?? "";
  const words = local.split(/[._\-\s]+/u).map((w) => w.replace(/[^\p{L}']/gu, "")).filter((w) => w.length > 0).slice(0, 3);
  if (!words.length) return undefined;
  return words.map((w) => w.charAt(0).toLocaleUpperCase() + w.slice(1).toLocaleLowerCase()).join(" ").slice(0, 80);
}

/** The stored name when set; otherwise one derived from the email; otherwise the email itself. */
export function personDisplayName(name: string | null | undefined, email: string | null | undefined): string | undefined {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed && !trimmed.includes("@")) return trimmed;
  return displayNameFromEmail(email ?? (trimmed || undefined)) ?? (email?.trim() || trimmed || undefined);
}
