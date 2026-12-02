#!/usr/bin/env bash
# Merge the LoRA adapter into the base and export a Q4_K_M GGUF for Ollama/LM Studio.
# Usage: ml/v19-ai/finetune/export_gguf.sh <base-hf-id> <adapter-dir> <out-dir>
set -euo pipefail
BASE="$1"; ADAPTER="$2"; OUT="$3"
mkdir -p "$OUT"
# An old torchao (Kaggle ships 0.10) makes transformers refuse to load; the merge does not need it.
pip uninstall -y -q torchao 2>/dev/null || true
python - "$BASE" "$ADAPTER" "$OUT/merged" <<'PY'
import sys
from peft import AutoPeftModelForCausalLM
from transformers import AutoTokenizer
base, adapter, out = sys.argv[1:]
model = AutoPeftModelForCausalLM.from_pretrained(adapter, dtype="auto").merge_and_unload()
model.save_pretrained(out, safe_serialization=True)
AutoTokenizer.from_pretrained(base).save_pretrained(out)
PY
[ -d llama.cpp ] || git clone --depth 1 https://github.com/ggml-org/llama.cpp
pip install -r llama.cpp/requirements.txt
python llama.cpp/convert_hf_to_gguf.py "$OUT/merged" --outtype f16 --outfile "$OUT/v19-ai.f16.gguf"
cmake -S llama.cpp -B llama.cpp/build -DGGML_CUDA=OFF -DLLAMA_CURL=OFF >/dev/null && cmake --build llama.cpp/build --target llama-quantize -j >/dev/null
llama.cpp/build/bin/llama-quantize "$OUT/v19-ai.f16.gguf" "$OUT/v19-ai.Q4_K_M.gguf" Q4_K_M
sha256sum "$OUT/v19-ai.Q4_K_M.gguf"
