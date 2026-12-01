# V19 AI base-model benchmark — 2026-12-01

Free GitHub CPU runners (ubuntu-24.04, 4 vCPU, no GPU), Ollama default quantisation, temperature 0, thinking off, structured output on.
40 held-out test examples per model (10 per task), contract `2026-12-01.1`, workflow run 46595794492 on PR 511.
Scores are 0–100. Pass is a score of at least 80 with no invented ids. Latency is the median per answer on a CPU-only runner; a Mac with Apple silicon is much faster.

| Model (licence) | Score | Pass % | Valid JSON % | Invented ids % | Risk | Policy | Incident | Evidence | Median latency |
|---|---|---|---|---|---|---|---|---|---|
| **Qwen3.5 4B** (Apache-2.0) | **75.4** | **62.5** | 100 | 2.5 | 49.1 | 91.3 | 82 | 79.2 | 22.8s |
| Qwen3.5 9B (Apache-2.0) | 68.6 | 52.5 | 92.5 | 2.5 | 46.6 | 78.7 | 66 | 83 | 61.3s |
| Phi-4-mini 3.8B (MIT) | 66.2 | 52.5 | 100 | 2.5 | 53.4 | 68.3 | 60 | 83 | 22.0s |
| Granite 3.3 2B (Apache-2.0) | 58.5 | 40 | 100 | 7.5 | 49.6 | 75 | 34 | 75.3 | 22.0s |
| Qwen3 4B (Apache-2.0) | 57.7 | 40 | 97.5 | 7.5 | 23.9 | 71.2 | 63 | 72.7 | 25.1s |
| Qwen3.5 2B (Apache-2.0) | 53.7 | 27.5 | 97.5 | 22.5 | 30.3 | 67.2 | 69 | 48.2 | 14.7s |
| Constant baseline (floor) | 36.9 | 12.5 | 100 | 0 | 51.8 | 53.1 | 38.6 | 4 | — |

## Reading

- **Qwen3.5 4B** is the best base. It is best overall and on policy and incident tasks, has 100% valid JSON, and is about 3 GB at 4-bit, so it runs on any recent Mac or PC. It now fills the `v19-ai` slot (`V19_AI_SLOT_DEFAULT`, `ml/v19-ai/Modelfile`).
- Every model is weak on **risk scoring** (24–53). That task needs V19's exact blast-radius arithmetic and gate rules, which a base model cannot know, so it is the clearest target for the fine-tune.
- A bigger model did not help without training: the 9B scored below the 4B and was 3× slower on CPU.
- 40 examples is a small sample. Treat differences under about 5 points as noise. Re-run with `workflow_dispatch` and `limit: 400` for the full test set.
