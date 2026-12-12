/**
 * Optional rewording with V19's own model (the `v19-ai` slot, Qwen3.5 4B base or its fine-tune)
 * served from any OpenAI-compatible endpoint, such as Ollama or LM Studio. Off unless
 * V19_SUPPORT_AI_URL is set; costs nothing per reply. Any failure returns null and the
 * deterministic template is sent. The output is checked by acceptPolish before use.
 */
import "server-only";
import { V19_AI_MODEL_ID } from "@/lib/ai/v19ai/v19AiModelSlot";
import { safeForModel } from "@/lib/ai/modelInput";

const TIMEOUT_MS = 20_000;

export async function polishWithV19Ai(prompt: { system: string; user: string }): Promise<string | null> {
  const base = process.env.V19_SUPPORT_AI_URL?.trim().replace(/\/$/, "");
  if (!base || !/^https?:\/\//.test(base)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(process.env.V19_SUPPORT_AI_KEY ? { Authorization: `Bearer ${process.env.V19_SUPPORT_AI_KEY}` } : {}) },
      body: JSON.stringify({ model: process.env.V19_SUPPORT_AI_MODEL || V19_AI_MODEL_ID, temperature: 0.4, max_tokens: 600, messages: [{ role: "system", content: safeForModel(prompt.system) }, { role: "user", content: safeForModel(prompt.user) }] }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    return typeof content === "string" ? content.replace(/<think>[\s\S]*?<\/think>/g, "").trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
