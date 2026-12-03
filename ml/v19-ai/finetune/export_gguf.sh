#!/usr/bin/env bash
# Merge the LoRA adapter into the base and export a Q4_K_M GGUF for Ollama/LM Studio.
# Usage: ml/v19-ai/finetune/export_gguf.sh <base-hf-id> <adapter-dir> <out-dir>
# The ~8 GB merged checkpoint and ~8 GB f16 GGUF are scratch: they go to $V19_EXPORT_TMP
# (default /tmp/v19-export), not <out-dir>, because Kaggle caps /kaggle/working at ~20 GB
# (run 7 ran out of space there). Only the Q4_K_M GGUF (~2.5 GB) lands in <out-dir>.
set -euo pipefail
BASE="$1"; ADAPTER="$2"; OUT="$3"
TMP="${V19_EXPORT_TMP:-/tmp/v19-export}"
rm -rf "$TMP" "$OUT/merged" "$OUT"/v19-ai.*.gguf   # a retry starts clean
mkdir -p "$OUT" "$TMP"
df -h "$TMP" "$OUT" | sed 's/^/disk: /'
# An old torchao (Kaggle ships 0.10) makes transformers refuse to load; the merge does not need it.
pip uninstall -y -q torchao 2>/dev/null || true
python "$(dirname "$0")/merge_lora.py" "$BASE" "$ADAPTER" "$TMP/merged"
[ -d llama.cpp ] || git clone --depth 1 https://github.com/ggml-org/llama.cpp
# Only llama.cpp's gguf package: its requirements.txt pins transformers 4.x, which downgrades
# the transformers 5 that Qwen3.5's tokenizer needs (Kaggle run 6).
pip install -q --no-deps -e llama.cpp/gguf-py
python -c "import transformers, gguf; print('transformers', transformers.__version__)"
python llama.cpp/convert_hf_to_gguf.py "$TMP/merged" --outtype f16 --outfile "$TMP/v19-ai.f16.gguf"
rm -rf "$TMP/merged"
cmake -S llama.cpp -B llama.cpp/build -DGGML_CUDA=OFF -DLLAMA_CURL=OFF >/dev/null && cmake --build llama.cpp/build --target llama-quantize -j >/dev/null
llama.cpp/build/bin/llama-quantize "$TMP/v19-ai.f16.gguf" "$OUT/v19-ai.Q4_K_M.gguf" Q4_K_M
rm -rf "$TMP"
sha256sum "$OUT/v19-ai.Q4_K_M.gguf"
