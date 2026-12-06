/**
 * POST /api/desktop/agent/dictation
 *
 * Turns one recorded dictation clip into text for the Agent message box. The person reviews the
 * text before sending; nothing is sent to the Agent from here. An optional `context` (the end of the
 * draft) helps a segment of live voice typing continue the draft with the right words and punctuation. Each clip is one AI Gateway call on
 * its own AI-credit hold, under the workspace's live AI policy. The audio is not stored.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { resolveRequestDesktopSession } from "@/lib/desktop/resolveRequestDesktopSession";
import { resolveGovernedAiCall } from "@/lib/axiom/agentRuntime/governedAiCall";
import { GovernedAiCallRefusal } from "@/lib/axiom/agentRuntime/governedAiCallRefusal";
import { cleanTranscript, DICTATION_MODEL, parseDictationBody } from "@/lib/ai/agentDictation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NEEDS_HOSTED = "dictation_needs_hosted_model";

export async function POST(request: NextRequest): Promise<Response> {
  const session = await resolveRequestDesktopSession(request, {
    requiredScope: "pipeline:read",
    route: "POST /api/desktop/agent/dictation",
    allowApiKey: false,
  });
  if (!session) return NextResponse.json({ ok: false, error: "desktop_session_required" }, { status: 401 });

  const parsed = parseDictationBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: parsed.error === "dictation_audio_too_large" ? 413 : 400 });

  const organizationId = String(session.organizationId);
  const governed = await resolveGovernedAiCall(organizationId, undefined, String(session.userId));
  if (!governed.ok) return NextResponse.json({ ok: false, error: governed.error }, { status: 402 });
  if (!governed.transcribe) return NextResponse.json({ ok: false, error: NEEDS_HOSTED }, { status: 402 });

  try {
    const correlationId = `dictation:${randomUUID()}`;
    const text = parsed.clip.context
      ? await governed.transcribe(parsed.clip.audio, parsed.clip.mediaType, DICTATION_MODEL, correlationId, parsed.clip.context)
      : await governed.transcribe(parsed.clip.audio, parsed.clip.mediaType, DICTATION_MODEL, correlationId);
    return NextResponse.json({ ok: true, data: { text: cleanTranscript(text) } });
  } catch (error) {
    if (error instanceof GovernedAiCallRefusal) return NextResponse.json({ ok: false, error: error.code }, { status: 402 });
    return NextResponse.json({ ok: false, error: "dictation_failed" }, { status: 502 });
  }
}
