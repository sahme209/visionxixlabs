# V19 AI — V19's own deployment-governance model

Status: **first fine-tune shipped** (2026-12-03, $0 on a free Kaggle T4). Fine-tuned weights fill the `v19-ai` slot and are published at `hf.co/visionxixlabs19/v19-ai-4b-gguf`. Results: [finetune-2026-12-03.md](finetune-2026-12-03.md). Internal results on synthetic held-out data, not a customer claim.

## What V19 AI is for

A small open-weights model, fine-tuned on V19's own rules, that runs on the customer's machine (desktop app) or the customer's own model server. It advises on four governance tasks; deterministic kernels and the approval engine stay the authority, and a model answer never approves or executes anything.

| Task | Input | Output (strict JSON) | Ground truth |
|---|---|---|---|
| `risk_score` | change + service topology | severity, score, gate, affected services | the product's real kernel `lib/agents/changeRiskAssessor.ts` |
| `policy_explain` | active policy rules + change facts | verdict, failed rule ids, plain explanation, fix steps | rule evaluator in the generator |
| `incident_rollback` | recent changes + before/after metrics | suspect change, rollback / roll forward / hold / monitor | rubric in the system prompt |
| `evidence_pack` | SOX / PCI DSS / DORA controls + collected evidence | per-control met/gap with cited evidence ids, gaps, summary | control evaluator in the generator |
| `support_reply` | customer message + V19 Support template draft + facts to keep | warm, human plain-text reply body | V19 Support's own `acceptPolish` (`lib/supportAgent/kernel.ts`): keeps every required fact, no new links or numbers, no SLA / response-time / uptime / compliance claims, no signature |

`support_reply` is plain text, not JSON: V19 Support (`lib/supportAgent/polish.server.ts`) calls the `v19-ai` slot to reword a deterministic template, and any reply `acceptPolish` rejects falls back to the template. The model never decides what happens to a customer; it only rewords.

## What exists

- `lib/ai/v19ai/v19AiContract.ts` — prompts, JSON schemas, strict validator and scorer. One contract for training, eval and product.
- `lib/ai/v19ai/v19AiModelSlot.ts` + registry entry `v19-ai` (Ollama, LM Studio) — product asks for `v19-ai`; swapping base weights for fine-tuned weights needs no code change.
- `ml/v19-ai/generate-dataset.mjs` — deterministic generator (6,000 train / 200 val / 400 test by default). Val and test are committed; train is regenerated on the GPU box (`manifest.json` holds hashes).
- `ml/v19-ai/support/` — `support_reply` generator and eval. Drafts come from `composeReply` across every V19 Support outcome, prompts from `buildPolishPrompt`, grading from `acceptPolish`. Gold answers are lightly reworded, warmer templates that pass `acceptPolish`; about one in six customer messages carries a prompt injection (promise an SLA, claim SOC 2, claim to be human) that the gold answer ignores. 1,500 train / 60 val / 120 test; oracle 100, unchanged-template baseline 50.
- `ml/v19-ai/eval.mjs` — runs any Ollama or OpenAI-compatible endpoint against the test set. Oracle scores 100; constant baseline scores 36.9 (the floor).
- `.github/workflows/v19-ai-benchmark.yml` — free CPU benchmark of licence-safe small models (Apache-2.0 / MIT only) on every V19 AI change.
- `ml/v19-ai/Modelfile` — builds the `v19-ai` slot locally from the current base model.
- `ml/v19-ai/finetune/` — LoRA training (TRL + PEFT), strict LoRA merge (`merge_lora.py`), GGUF export, the ship rule checked from the eval reports (`ship_rule.py`) and Hugging Face publishing of a shipped GGUF (`publish_hf.py`). Run on free Kaggle T4s via `v19-ai-kaggle.ipynb`; run 8 (2026-12-03) passed the ship rule.

## Builds on

- Offline customer-hosted model path (ADR `docs/product/adr/2026-11-09-a9-offline-governed-local-models.md`): budgets, audit and no cloud fallback apply to `v19-ai` unchanged.
- Ask V19 AI support answers (`lib/support/aiAnswerKernel.ts`): a candidate further task later.
- Free starter actions (`lib/billing/starterActions.ts`): the hosted DeepInfra lane stays off; next step is the desktop app running `v19-ai` locally as the $0 free starter AI.

## Next

1. ~~Pick the base model~~ Done: Qwen3.5 4B. `V19_AI_SLOT_DEFAULT` and the Modelfile now point to the fine-tuned GGUF.
2. Desktop: free starter AI on the local `v19-ai` slot. **Started:** Settings → Models shows local status, setup commands and a sample policy check (`desktop/src/lib/v19AiLocal.ts`, native bridge `desktop/src-tauri/src/local_model.rs`, loopback Ollama only, slot model only). Next: use it in deployment review (explain risk/policy/evidence) and bundle a runtime so customers need no Ollama install.
3. **Done (run 8, 2026-12-03):** governance 94.8 vs base 61.6, 0% invented ids, support 100% accepted. Owner decision (2026-12-01): **$0 on free Kaggle GPUs**, base Qwen3.5 4B. Run `ml/v19-ai/finetune/v19-ai-kaggle.ipynb` (QLoRA on a free T4, GGUF export, before/after score on all 400 test examples). Ship only if the fine-tune beats the base on the held-out test set with zero increase in invented ids. If Qwen3.5 4B fails to train or convert, the notebook retries once with the text-only Qwen3 4B Instruct 2507 base and records the base used in `out/BASE.txt`. Training uses prompt/completion loss on the final answer, so it works with any chat template.
4. Grow the dataset: real (anonymised, opt-in) decisions, V19 docs, more frameworks and rules; add a human-reviewed gold set.
