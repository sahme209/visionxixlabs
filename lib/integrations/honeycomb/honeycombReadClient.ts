import "server-only";

import { boundedText, getJson, isRecord } from "../readOnlyHttp";

/**
 * Honeycomb read-only client: triggers in one dataset, counted in release verification. A trigger
 * that is currently firing counts as alerting, a disabled one is ignored, the rest count as ok.
 * GET https://api.honeycomb.io/1/triggers/{dataset} (EU: api.eu1.honeycomb.io) with a configuration
 * API key that can read triggers. Never creates, edits or mutes triggers. Live acceptance is pending.
 */
export interface HoneycombTrigger { id: string; name: string; triggered: boolean; disabled: boolean }

const HOST = { us: "https://api.honeycomb.io", eu: "https://api.eu1.honeycomb.io" } as const;

export const validHoneycombDataset = (v: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

export function parseTriggers(body: unknown): HoneycombTrigger[] {
  if (!Array.isArray(body) || body.length > 1000) throw new Error("honeycomb_response_invalid");
  return body.filter(isRecord).flatMap((t) => {
    const id = boundedText(t.id, 64), name = boundedText(t.name, 256);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id) || !name) return [];
    return [{ id, name, triggered: t.triggered === true, disabled: t.disabled === true }];
  });
}

export const summarizeTriggers = (triggers: readonly HoneycombTrigger[]) => {
  const active = triggers.filter((t) => !t.disabled);
  const alerting = active.filter((t) => t.triggered).length;
  return { alerting, warning: 0, ok: active.length - alerting, noData: 0 };
};

export class HoneycombReadClient {
  constructor(private readonly apiKey: string, private readonly dataset: string, private readonly region: "us" | "eu") {
    if (!/^[A-Za-z0-9]{16,64}$/.test(apiKey)) throw new Error("honeycomb_api_key_invalid");
    if (!validHoneycombDataset(dataset)) throw new Error("honeycomb_dataset_invalid");
  }
  async listTriggers(): Promise<HoneycombTrigger[]> {
    return parseTriggers(await getJson(`${HOST[this.region]}/1/triggers/${encodeURIComponent(this.dataset)}`, { "x-honeycomb-team": this.apiKey }, "honeycomb"));
  }
}
