import {assertOnlineAIDispatch} from "@/lib/ai/installationDispatchMode";
import { denyIsolatedExternalIO } from "@/lib/billing/isolatedApplication/runtime";
import "server-only";

export interface GatewayModelOption {
  id: string;
  label: string;
  tier: "preferred" | "balanced" | "fast";
}

export function isGatewayModelId(value: string): boolean {
  return value === "service-default" || /^([a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*|vmc\/[A-Za-z0-9][A-Za-z0-9._-]*)$/.test(value);
}

/** Explicit per-message preference cannot select a managed or virtual route. */
export function isConcreteGatewayModelId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && value !== "service-default" && !value.startsWith("vmc/") && isGatewayModelId(value);
}

/** Live, server-side catalog. Failure returns no choices instead of stale fabricated models. */
export async function loadGatewayModelCatalog(options?: { freshness: "current" }): Promise<GatewayModelOption[]> {
  denyIsolatedExternalIO();assertOnlineAIDispatch();
  const response = await fetch("https://ai-gateway.vercel.sh/v1/models", options?.freshness === "current" ? { cache: "no-store", signal: AbortSignal.timeout(15_000) } : { next: { revalidate: 900 }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("gateway_model_catalog_unavailable");
  const body = await response.json() as { data?: Array<{ id?: unknown; name?: unknown; type?: unknown; tags?: unknown }> };
  const configuredAllowlist = new Set((process.env.AI_GATEWAY_MODEL_ALLOWLIST ?? "").split(",").map((item) => item.trim()).filter(Boolean));
  return (body.data ?? [])
    .filter((model) => typeof model.id === "string" && isGatewayModelId(model.id) && (!model.type || model.type === "language"))
    .filter((model) => configuredAllowlist.size === 0 || configuredAllowlist.has(model.id as string))
    .map((model) => {
      const tags = Array.isArray(model.tags) ? model.tags : [];
      return {
        id: model.id as string,
        label: typeof model.name === "string" ? model.name : model.id as string,
        tier: tags.includes("fast") ? "fast" as const : tags.includes("reasoning") || tags.includes("tool-use") ? "preferred" as const : "balanced" as const,
      };
    });
}

/**
 * The model families V19 offers people by default: the leading frontier labs.
 * Display-only: dispatch still validates against the full service catalog, so a
 * model a workspace approved earlier keeps working.
 */
export const FRONTIER_MODEL_VENDORS = ["anthropic", "openai", "google", "xai"] as const;

export function isFrontierGatewayModel(id: string): boolean {
  const vendor = id.split("/")[0];
  return (FRONTIER_MODEL_VENDORS as readonly string[]).includes(vendor);
}

/** Frontier models first (in vendor order), plus any model the workspace already approved. */
export function frontierModelChoices<T extends { id: string }>(models: readonly T[], keepIds: readonly string[] = []): T[] {
  const keep = new Set(keepIds);
  const rank = (id: string) => {
    const index = (FRONTIER_MODEL_VENDORS as readonly string[]).indexOf(id.split("/")[0]);
    return index === -1 ? FRONTIER_MODEL_VENDORS.length : index;
  };
  return models
    .filter(model => isFrontierGatewayModel(model.id) || keep.has(model.id))
    .map((model, order) => ({ model, order }))
    .sort((a, b) => rank(a.model.id) - rank(b.model.id) || a.order - b.order)
    .map(({ model }) => model);
}
