#!/usr/bin/env bash
# Merge the LoRA adapter into the base and export a Q4_K_M GGUF for Ollama/LM Studio.
# Usage: ml/v19-ai/finetune/export_gguf.sh <base-hf-id> <adapter-dir> <out-dir>
set -euo pipefail
BASE="$1"; ADAPTER="$2"; OUT="$3"
mkdir -p "$OUT"
# An old torchao (Kaggle ships 0.10) makes transformers refuse to load; the merge does not need it.
pip uninstall -y -q torchao 2>/dev/null || true
python "$(dirname "$0")/merge_lora.py" "$BASE" "$ADAPTER" "$OUT/merged"
[ -d llama.cpp ] || git clone --depth 1 https://github.com/ggml-org/llama.cpp
# Only llama.cpp's gguf package: its requirements.txt pins transformers 4.x, which downgrades
# the transformers 5 that Qwen3.5's tokenizer needs (Kaggle run 6).
pip install -q --no-deps -e llama.cpp/gguf-py
python -c "import transformers, gguf; print('transformers', transformers.__version__)"
python llama.cpp/convert_hf_to_gguf.py "$OUT/merged" --outtype f16 --outfile "$OUT/v19-ai.f16.gguf"
cmake -S llama.cpp -B llama.cpp/build -DGGML_CUDA=OFF -DLLAMA_CURL=OFF >/dev/null && cmake --build llama.cpp/build --target llama-quantize -j >/dev/null
llama.cpp/build/bin/llama-quantize "$OUT/v19-ai.f16.gguf" "$OUT/v19-ai.Q4_K_M.gguf" Q4_K_M
sha256sum "$OUT/v19-ai.Q4_K_M.gguf"
