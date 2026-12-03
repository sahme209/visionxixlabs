/**
 * Google Cloud no-code change watch: a Logging sink sends Admin Activity audit logs to a Pub/Sub topic, and a
 * push subscription delivers each entry to V19 with a Google-signed OIDC token for a service account in the
 * watched project. No V19 API key is stored in Google Cloud.
 *
 * Trust model: the token's audience names the V19 workspace (`v19-change-watch:<workspace id>`), and its
 * service account must be a project service account (`<name>@<project>.iam.gserviceaccount.com`). Only
 * changes in that same project are accepted, and they only count for an environment tagged
 * `cloud:gcp-<project>` in that workspace. Minting such a token needs control of that project.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export const GCP_PUSH_AUDIENCE_PREFIX = "v19-change-watch:";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const GOOGLE_KEYS = new URL("https://www.googleapis.com/oauth2/v3/certs");
let defaultKeys: JWTVerifyGetKey | null = null;
const keys = () => (defaultKeys ??= createRemoteJWKSet(GOOGLE_KEYS, { timeoutDuration: 5000, cooldownDuration: 30_000 }));

const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@([a-z][a-z0-9-]{4,28}[a-z0-9])\.iam\.gserviceaccount\.com$/;
const WORKSPACE_ID = /^[A-Za-z0-9_-]{6,64}$/;

export type GcpPushAuth =
  | { ok: true; organizationId: string; project: string; serviceAccount: string }
  | { ok: false; reason: "missing_token" | "invalid_token" | "wrong_audience" | "not_a_project_service_account" };

/** Verify the OIDC token Pub/Sub push attaches, and read the workspace and project it speaks for. */
export async function verifyGcpPushToken(input: { authorization: string | null; getKey?: JWTVerifyGetKey }): Promise<GcpPushAuth> {
  const m = /^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(input.authorization ?? "");
  if (!m) return { ok: false, reason: "missing_token" };
  let claims: Record<string, unknown>;
  try {
    claims = (await jwtVerify(m[1], input.getKey ?? keys(), { issuer: GOOGLE_ISSUERS, algorithms: ["RS256"], clockTolerance: 60 })).payload as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "invalid_token" };
  }
  const aud = typeof claims.aud === "string" ? claims.aud : Array.isArray(claims.aud) && claims.aud.length === 1 && typeof claims.aud[0] === "string" ? claims.aud[0] : "";
  const organizationId = aud.startsWith(GCP_PUSH_AUDIENCE_PREFIX) ? aud.slice(GCP_PUSH_AUDIENCE_PREFIX.length) : "";
  if (!WORKSPACE_ID.test(organizationId)) return { ok: false, reason: "wrong_audience" };
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  const sa = SERVICE_ACCOUNT.exec(email);
  if (claims.email_verified !== true || !sa) return { ok: false, reason: "not_a_project_service_account" };
  return { ok: true, organizationId, project: sa[1], serviceAccount: email };
}

/** The Cloud Logging entry inside a Pub/Sub push body (`{ message: { data: base64 } }`), or null. */
export function logEntryFromPush(body: unknown): Record<string, unknown> | null {
  const message = body && typeof body === "object" ? (body as { message?: unknown }).message : undefined;
  const data = message && typeof message === "object" ? (message as { data?: unknown }).data : undefined;
  if (typeof data !== "string" || data.length === 0 || data.length > 1_400_000) return null;
  try {
    const entry: unknown = JSON.parse(Buffer.from(data, "base64").toString("utf8"));
    return entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
