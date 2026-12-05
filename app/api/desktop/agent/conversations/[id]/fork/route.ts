import {NextResponse, type NextRequest} from "next/server";
import {resolveRequestDesktopSession} from "@/lib/desktop/resolveRequestDesktopSession";
import {prisma} from "@/lib/db";
import {consumeToken} from "@/lib/api/rateLimiter";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Edit or retry a message, the way Claude, ChatGPT and Cursor do: start a new
 * conversation that holds every turn before the chosen user message, so the
 * person can send an edited (or the same) message from that point. The
 * original conversation, its turns and every recorded action stay untouched
 * for the audit trail; nothing is deleted or rewritten. Actions are not
 * copied, so no approval or write carries over to the new conversation.
 */
const reply = (body: unknown, status = 200) => NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_COPIED_TURNS = 400;

async function smallBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader(); if (!reader) return null;
  try {
    let count = 0, text = ""; const decoder = new TextDecoder("utf-8", {fatal: true});
    while (true) {const chunk = await reader.read(); if (chunk.done) break; count += chunk.value.byteLength; if (count > 1024) {await reader.cancel(); return null;} text += decoder.decode(chunk.value, {stream: true});}
    const body: unknown = JSON.parse(text + decoder.decode()); return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {return null;} finally {reader.releaseLock();}
}

export async function POST(request: NextRequest, {params}: {params: Promise<{id: string}>}): Promise<Response> {
  try {
    const session = await resolveRequestDesktopSession(request, {requiredScope: "pipeline:read", route: "POST /api/desktop/agent/conversations/[id]/fork", allowApiKey: false});
    if (!session) return reply({ok: false, error: "desktop_session_required"}, 401);
    const {id} = await params, body = await smallBody(request);
    if (!ID.test(id) || !body || Object.keys(body).some(key => key !== "beforeTurnId") || typeof body.beforeTurnId !== "string" || !ID.test(body.beforeTurnId)) return reply({ok: false, error: "invalid_payload"}, 400);
    if (!consumeToken(`conversation-fork:${session.organizationId}:${session.userId}`, {capacity: 10, tokensPerSecond: 1 / 3}).allowed) return reply({ok: false, error: "conversation_fork_rate_limited"}, 429);
    const userId = String(session.userId), organizationId = String(session.organizationId);
    const source = await prisma.agentConversation.findFirst({where: {id, userId, organizationId}, select: {id: true, title: true}});
    if (!source) return reply({ok: false, error: "conversation_not_found"}, 404);
    const target = await prisma.agentConversationTurn.findFirst({where: {id: body.beforeTurnId, conversationId: source.id}, select: {id: true, role: true, createdAt: true}});
    if (!target || target.role !== "user") return reply({ok: false, error: "turn_not_found"}, 404);
    const earlier = await prisma.agentConversationTurn.findMany({
      where: {conversationId: source.id, createdAt: {lt: target.createdAt}},
      orderBy: {createdAt: "asc"},
      take: MAX_COPIED_TURNS + 1,
      select: {role: true, content: true, createdAt: true},
    });
    if (earlier.length > MAX_COPIED_TURNS) return reply({ok: false, error: "conversation_too_long_to_edit"}, 409);
    const title = (source.title?.trim() || "Conversation").slice(0, 190);
    const created = await prisma.$transaction(async (tx) => {
      const conversation = await tx.agentConversation.create({data: {organizationId, userId, title: `${title} (edited)`}});
      if (earlier.length > 0) {
        await tx.agentConversationTurn.createMany({data: earlier.map(turn => ({conversationId: conversation.id, role: turn.role, content: turn.content, createdAt: turn.createdAt}))});
      }
      return conversation;
    });
    return reply({ok: true, data: {id: created.id, title: created.title, createdAt: created.createdAt.toISOString(), forkedFrom: source.id, copiedTurns: earlier.length}}, 201);
  } catch {return reply({ok: false, error: "conversation_fork_unconfirmed"}, 503);}
}
