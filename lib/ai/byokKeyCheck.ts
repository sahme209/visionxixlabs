import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { assertOnlineAIDispatch } from "@/lib/ai/installationDispatchMode";
import { denyIsolatedExternalIO } from "@/lib/billing/isolatedApplication/runtime";
import type { ByokProvider } from "./workspaceByokPolicy";

export type ByokKeyCheck = "accepted" | "rejected" | "unknown";

/**
 * Asks the provider whether it accepts a key before V19 stores it, with a free
 * call (list one model; no tokens, no charge). Only a clear "not authorized"
 * answer counts as rejected; a timeout, outage or offline installation is
 * "unknown" and the key is still saved. Never logs or returns the key or the
 * provider's raw message.
 */
export async function checkProviderKey(provider: ByokProvider, key: string): Promise<ByokKeyCheck> {
  try { denyIsolatedExternalIO(); assertOnlineAIDispatch(); } catch { return "unknown"; }
  try {
    if (provider === "anthropic") {
      await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
    } else {
      await new OpenAI({ apiKey: key, maxRetries: 0, timeout: 10_000 }).models.list();
    }
    return "accepted";
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    return status === 401 || status === 403 ? "rejected" : "unknown";
  }
}
