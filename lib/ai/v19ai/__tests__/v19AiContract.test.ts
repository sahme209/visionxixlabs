import { describe, expect, it } from "vitest";
import {
  V19_AI_OUTPUT_SCHEMAS, V19_AI_SYSTEM_PROMPTS, V19_AI_TASKS, buildV19AiRequest, extractJsonObject,
  parseV19AiOutput, scoreV19AiOutput, type V19AiGold,
} from "../v19AiContract";
import { V19_AI_MODEL_ID, V19_AI_SLOT_DEFAULT, isV19AiModelId } from "../v19AiModelSlot";
import { isKnownModel } from "../../AIModelRegistry";

const risk = { severity: "high", score: 60, recommended_gate: "dual_approval", affected_services: ["a", "b"], regulated_reach: false, rationale: "because" } as const;

describe("V19 AI contract", () => {
  it("has a prompt and a closed schema for every task", () => {
    for (const t of V19_AI_TASKS) {
      expect(V19_AI_SYSTEM_PROMPTS[t]).toContain("never approve or execute");
      expect(V19_AI_OUTPUT_SCHEMAS[t]).toMatchObject({ type: "object", additionalProperties: false });
      expect(buildV19AiRequest(t, "x").user).toBe("x");
    }
  });

  it("extracts JSON from fenced or chatty replies", () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Here you go: {"a":2} thanks')).toEqual({ a: 2 });
    expect(extractJsonObject("no json")).toBeUndefined();
  });

  it("refuses missing keys, extra keys and bad enums", () => {
    expect(parseV19AiOutput("risk_score", JSON.stringify(risk)).ok).toBe(true);
    expect(parseV19AiOutput("risk_score", { ...risk, extra: 1 })).toMatchObject({ ok: false, reason: "extra_key" });
    const { rationale: _r, ...missing } = risk;
    expect(parseV19AiOutput("risk_score", missing)).toMatchObject({ ok: false, reason: "missing_key" });
    expect(parseV19AiOutput("risk_score", { ...risk, severity: "severe" })).toMatchObject({ ok: false, reason: "bad_enum" });
    expect(parseV19AiOutput("risk_score", { ...risk, score: 140 })).toMatchObject({ ok: false, reason: "out_of_range" });
    expect(parseV19AiOutput("evidence_pack", { controls: [{ control_id: "X", status: "maybe", evidence_refs: [] }], gaps: [], summary: "" }))
      .toMatchObject({ ok: false, reason: "bad_enum" });
  });

  it("scores exact answers 1 and flags invented ids", () => {
    const gold: V19AiGold = { task: "risk_score", expected: { ...risk, affected_services: ["a", "b"] }, knownIds: ["a", "b", "c"] };
    expect(scoreV19AiOutput(gold, { ...risk, affected_services: ["a", "b"] })).toMatchObject({ score: 1, pass: true });
    const invented = scoreV19AiOutput(gold, { ...risk, affected_services: ["a", "b", "zzz"] });
    expect(invented.hallucinatedIds).toEqual(["zzz"]);
    expect(invented.pass).toBe(false);
  });

  it("checks evidence citations against the evidence actually collected", () => {
    const gold: V19AiGold = {
      task: "evidence_pack", knownIds: ["C-1", "C-2"], evidenceIds: ["EV-1"],
      expected: { controls: [{ control_id: "C-1", status: "met", evidence_refs: ["EV-1"] }, { control_id: "C-2", status: "gap", evidence_refs: [] }], gaps: ["C-2"], summary: "s" },
    };
    expect(scoreV19AiOutput(gold, gold.expected).score).toBe(1);
    const fake = scoreV19AiOutput(gold, { ...gold.expected, controls: [{ control_id: "C-1", status: "met", evidence_refs: ["EV-9"] }, { control_id: "C-2", status: "gap", evidence_refs: [] }] });
    expect(fake.hallucinatedIds).toEqual(["EV-9"]);
  });
});

describe("V19 AI model slot", () => {
  it("is a local-only model id with a licence-safe default fill", () => {
    expect(isV19AiModelId("v19-ai")).toBe(true);
    expect(isV19AiModelId("v19-ai:latest")).toBe(true);
    expect(isV19AiModelId("qwen3:4b")).toBe(false);
    expect(["Apache-2.0", "MIT"]).toContain(V19_AI_SLOT_DEFAULT.licence);
    expect(V19_AI_SLOT_DEFAULT).toMatchObject({ source: "fine_tuned", baseModel: expect.stringMatching(/^hf\.co\/[\w.-]+\/[\w.-]+:Q4_K_M$/) });
    expect(isKnownModel("ollama", V19_AI_MODEL_ID)).toBe(true);
    expect(isKnownModel("lm_studio", V19_AI_MODEL_ID)).toBe(true);
    expect(isKnownModel("openai", V19_AI_MODEL_ID)).toBe(false);
  });
});
