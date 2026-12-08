/**
 * Free starter AI on this device. Runs V19 AI governance tasks on the local
 * `v19-ai` model (Ollama on 127.0.0.1:11434) through the native bridge.
 * $0 per customer: nothing leaves the machine and Vision XIX Labs pays for
 * no model calls. Answers are advisory only; approvals, policy and execution
 * stay with the service.
 */
import { invoke } from "@tauri-apps/api/core";
import {
  buildV19AiRequest, parseV19AiOutput, type V19AiOutput, type V19AiTask,
} from "../../../lib/ai/v19ai/v19AiContract";
import { V19_AI_SLOT_DEFAULT } from "../../../lib/ai/v19ai/v19AiModelSlot";

export type LocalV19AiStatus =
  | { state: "ready"; model: string }
  | { state: "slot_missing" }
  | { state: "not_running" }
  | { state: "unavailable" };

export type LocalV19AiResult<T extends V19AiTask> =
  | { ok: true; output: V19AiOutput<T>; model: string; outputTokens: number }
  | { ok: false; reason: "not_ready" | "invalid_reply" | "failed"; message: string };

/** Shell commands that fill the V19 AI slot with V19's own fine-tuned model (about 2.7 GB). */
export const LOCAL_V19_AI_SETUP = [
  `ollama pull ${V19_AI_SLOT_DEFAULT.baseModel}`,
  `ollama cp ${V19_AI_SLOT_DEFAULT.baseModel} v19-ai`,
] as const;

export async function localV19AiStatus(): Promise<LocalV19AiStatus> {
  try {
    const status = await invoke<{ running: boolean; slotModel: string | null }>("local_model_status");
    if (!status.running) return { state: "not_running" };
    return status.slotModel ? { state: "ready", model: status.slotModel } : { state: "slot_missing" };
  } catch {
    return { state: "unavailable" };
  }
}

export async function runLocalV19AiTask<T extends V19AiTask>(task: T, input: string, status?: LocalV19AiStatus): Promise<LocalV19AiResult<T>> {
  const current = status ?? await localV19AiStatus();
  if (current.state !== "ready") return { ok: false, reason: "not_ready", message: "V19 AI is not set up on this device yet." };
  const req = buildV19AiRequest(task, input);
  let reply: { content?: unknown; outputTokens?: number } | undefined;
  try {
    reply = await invoke("local_model_chat", { request: { model: current.model, system: req.system, user: req.user, schema: req.schema } });
  } catch (error) {
    return { ok: false, reason: "failed", message: typeof error === "string" ? error : "The local model did not answer." };
  }
  if (typeof reply?.content !== "string") return { ok: false, reason: "failed", message: "The local model did not answer." };
  const parsed = parseV19AiOutput(task, reply.content);
  if (!parsed.ok) return { ok: false, reason: "invalid_reply", message: "The local model answered in an unexpected format. Nothing was changed." };
  return { ok: true, output: parsed.output, model: current.model, outputTokens: Number(reply.outputTokens) || 0 };
}

/** A fixed, synthetic policy check used by the Settings "Try it" button. */
export const LOCAL_V19_AI_SAMPLE = [
  "Active policy rules:",
  "- POL-TWO-APPROVALS: Production changes need approvals from at least 2 different people who are not the author.",
  "- POL-CI-GREEN: The latest CI run for the change must have passed.",
  "- POL-SEPARATION: The author of a change may not approve it.",
  "",
  "Change CHG-2041 (deploy) to checkout-api (tier_1, not regulated) in production.",
  "Author: dana.r. Approvals: dana.r, ben.o.",
  "Latest CI run: passed. Open critical vulnerabilities: 0. Change freeze active: no.",
  "Linked change ticket: none. Rollback plan attached: yes.",
  "Scheduled: Tue 10:00 UTC.",
].join("\n");

/**
 * The on-every-screen helper's call: one chat turn on the local `v19-ai` model,
 * held to the helper's JSON schema. Returns the raw reply text; the caller checks it
 * with parseHelperReply before showing anything. Nothing leaves this device.
 */
export async function askLocalV19AiHelper(prompt: { system: string; user: string }, schema: unknown, status?: LocalV19AiStatus): Promise<{ ok: true; content: string } | { ok: false; notReady: boolean; message: string }> {
  const current = status ?? await localV19AiStatus();
  if (current.state !== "ready") return { ok: false, notReady: true, message: "V19 AI is not set up on this device yet." };
  try {
    const reply = await invoke<{ content?: unknown }>("local_model_chat", { request: { model: current.model, system: prompt.system, user: prompt.user, schema } });
    if (typeof reply?.content !== "string") return { ok: false, notReady: false, message: "V19 AI did not answer." };
    return { ok: true, content: reply.content };
  } catch (error) {
    return { ok: false, notReady: false, message: typeof error === "string" ? error : "V19 AI did not answer." };
  }
}

/**
 * One-click setup: asks the local Ollama server to download V19's own model (about 2.7 GB, once)
 * and name it `v19-ai`. The native side only ever pulls that one model from the loopback server.
 */
export async function installLocalV19Ai(): Promise<{ ok: true; status: LocalV19AiStatus } | { ok: false; message: string }> {
  try {
    const status = await invoke<{ running: boolean; slotModel: string | null }>("local_model_install");
    return { ok: true, status: !status.running ? { state: "not_running" } : status.slotModel ? { state: "ready", model: status.slotModel } : { state: "slot_missing" } };
  } catch (error) {
    return { ok: false, message: typeof error === "string" ? error : "The V19 AI download did not finish. Try again." };
  }
}
