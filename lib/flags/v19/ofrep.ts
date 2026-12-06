import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { bulkEtag, evaluateFlag, type Evaluation } from "./flagKernel";
import { readServedFlags } from "./flagStore";
import { environmentOf, flagsApiAuth, noStore, readObject } from "./flagsApi";

/**
 * OpenFeature Remote Evaluation Protocol (OFREP v1) for V19 Flags, so any OpenFeature SDK with an OFREP
 * provider (JavaScript, Go, Java, .NET, Python and more) evaluates V19 flags with no V19 code.
 *   POST /ofrep/v1/evaluate/flags/{key}  one flag, for server-side providers
 *   POST /ofrep/v1/evaluate/flags        every flag, for client-side providers (ETag / If-None-Match → 304)
 * Body { context: { targetingKey?, ... } }. Auth: API key with `flags:read` as a bearer token or X-API-Key.
 * The environment comes from the X-V19-Environment header (or ?environment=).
 */

const err = (status: number, errorCode: string, errorDetails: string, key?: string) => NextResponse.json({ ...(key ? { key } : {}), errorCode, errorDetails }, { status, headers: noStore });

async function setup(req: NextRequest, route: string): Promise<{ organizationId: string; environment: string; context: Record<string, unknown> } | NextResponse> {
  const auth = await flagsApiAuth(req, "flags:read", route);
  if (auth instanceof NextResponse) return auth;
  const environment = environmentOf(req);
  if (!environment) return err(400, "INVALID_CONTEXT", "Send the environment slug in the X-V19-Environment header, for example X-V19-Environment: production.");
  const body = await readObject(req);
  if (body instanceof NextResponse) return err(400, "PARSE_ERROR", "The body must be a JSON object: { \"context\": { \"targetingKey\": \"...\" } }.");
  const context = body.context ?? {};
  if (!context || typeof context !== "object" || Array.isArray(context)) return err(400, "INVALID_CONTEXT", "context must be an object.");
  return { organizationId: auth.organizationId, environment, context: context as Record<string, unknown> };
}

const success = (e: Extract<Evaluation, { ok: true }>) => ({ key: e.key, value: e.value, reason: e.reason, variant: e.variant, metadata: e.metadata });

export async function evaluateOne(req: NextRequest, key: string): Promise<NextResponse> {
  const s = await setup(req, "POST /ofrep/v1/evaluate/flags/{key}");
  if (s instanceof NextResponse) return s;
  const served = await readServedFlags(s.organizationId, s.environment);
  if (served === undefined) return err(500, "GENERAL", "Flags could not be read; use the code default.", key);
  if (served === null) return err(400, "INVALID_CONTEXT", `No environment ${s.environment} in this workspace.`, key);
  const flag = served.flags.find((f) => f.key === key);
  if (!flag) return err(404, "FLAG_NOT_FOUND", `No flag ${key} in this workspace.`, key);
  const e = evaluateFlag(flag, s.context);
  if (!e.ok) return err(400, e.errorCode, e.errorDetails, key);
  return NextResponse.json(success(e), { headers: noStore });
}

export async function evaluateAll(req: NextRequest): Promise<NextResponse> {
  const s = await setup(req, "POST /ofrep/v1/evaluate/flags");
  if (s instanceof NextResponse) return s;
  const served = await readServedFlags(s.organizationId, s.environment);
  if (served === undefined) return err(500, "GENERAL", "Flags could not be read; use the code defaults.");
  if (served === null) return err(400, "INVALID_CONTEXT", `No environment ${s.environment} in this workspace.`);
  const etag = bulkEtag(served.environmentId, served.flags, s.context);
  if (req.headers.get("if-none-match") === etag) return new NextResponse(null, { status: 304, headers: { ...noStore, ETag: etag } });
  const flags = served.flags.map((f) => {
    const e = evaluateFlag(f, s.context);
    return e.ok ? success(e) : { key: e.key, errorCode: e.errorCode, errorDetails: e.errorDetails };
  });
  const version = served.flags.reduce((a, f) => a + f.version, 0);
  return NextResponse.json({ flags, metadata: { version: `v${version}` } }, { headers: { ...noStore, ETag: etag } });
}
