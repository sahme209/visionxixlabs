"""Merge a LoRA adapter straight into the base checkpoint's safetensors files.

    python ml/v19-ai/finetune/merge_lora.py <base-hf-id-or-dir> <adapter-dir> <out-dir>

Why not peft's merge_and_unload: Qwen3.5 is a multimodal checkpoint, and the class
transformers picks at merge time can name the text layers differently from the class
that trained the adapter (model.language_model.layers.* vs model.layers.*). Peft then
only warns "missing adapter keys" and the "merged" model silently equals the base
(Kaggle run 6). Here every LoRA pair must land on exactly one base tensor or the
merge stops, and the output keeps the base's own file layout, config and tokenizer,
which is what llama.cpp's converter expects.
"""
import json
import os
import shutil
import sys

import torch
from safetensors import safe_open
from safetensors.torch import save_file

# Name variants transformers uses for the same text/vision stack across model classes.
PREFIX_SWAPS = [
    ("model.language_model.", "model."),
    ("model.", "model.language_model."),
    ("model.language_model.", "language_model.model."),
    ("language_model.model.", "model.language_model."),
    ("model.", "language_model.model."),
    ("language_model.model.", "model."),
    ("model.visual.", "visual."),
    ("visual.", "model.visual."),
]


def resolve_base(base: str) -> str:
    if os.path.isdir(base):
        return base
    from huggingface_hub import snapshot_download
    return snapshot_download(base, allow_patterns=["*.json", "*.safetensors", "*.model", "*.txt", "*.jinja", "*.tiktoken"])


def lora_modules(adapter_dir: str):
    cfg = json.load(open(os.path.join(adapter_dir, "adapter_config.json")))
    if cfg.get("use_dora"):
        raise SystemExit("DoRA adapters are not supported by this merge")
    r, alpha = cfg["r"], cfg["lora_alpha"]
    scale = alpha / (r ** 0.5) if cfg.get("use_rslora") else alpha / r
    tensors = {}
    with safe_open(os.path.join(adapter_dir, "adapter_model.safetensors"), "pt") as f:
        for k in f.keys():
            tensors[k] = f.get_tensor(k)
    mods = {}
    for k in tensors:
        for part in ("lora_A", "lora_B"):
            tag = f".{part}."
            if tag in k:
                path = k.split(tag)[0]
                path = path[len("base_model.model."):] if path.startswith("base_model.model.") else path
                mods.setdefault(path, {})[part] = tensors[k]
    other = [k for k in tensors if ".lora_A." not in k and ".lora_B." not in k]
    if other:
        raise SystemExit(f"adapter has non-LoRA tensors this merge would drop: {other[:5]}")
    broken = [p for p, ab in mods.items() if set(ab) != {"lora_A", "lora_B"}]
    if broken:
        raise SystemExit(f"adapter modules missing lora_A or lora_B: {broken[:5]}")
    return mods, scale


def match(path: str, base_keys: set) -> str:
    want = path + ".weight"
    if want in base_keys:
        return want
    hits = {want.replace(a, b, 1) for a, b in PREFIX_SWAPS if want.startswith(a)} & base_keys
    if len(hits) == 1:
        return hits.pop()
    raise KeyError(f"{path}: {'no' if not hits else 'ambiguous'} base tensor ({sorted(hits)})")


def main() -> None:
    base, adapter, out = sys.argv[1:4]
    base_dir = resolve_base(base)
    shards = sorted(f for f in os.listdir(base_dir) if f.endswith(".safetensors"))
    if not shards:
        raise SystemExit(f"no safetensors in {base_dir}")
    owner = {}
    for s in shards:
        with safe_open(os.path.join(base_dir, s), "pt") as f:
            for k in f.keys():
                owner[k] = s
    mods, scale = lora_modules(adapter)
    targets = {}
    errors = []
    for path in mods:
        try:
            targets[match(path, set(owner))] = path
        except KeyError as e:
            errors.append(str(e))
    if errors:
        raise SystemExit(f"{len(errors)} of {len(mods)} LoRA modules have no base tensor, e.g.:\n  " + "\n  ".join(errors[:8]))
    if len(targets) != len(mods):
        raise SystemExit("two LoRA modules map to the same base tensor")

    os.makedirs(out, exist_ok=True)
    merged, moved = 0, 0.0
    for s in shards:
        with safe_open(os.path.join(base_dir, s), "pt") as f:
            meta = f.metadata() or {}
            data = {k: f.get_tensor(k) for k in f.keys()}
        for key in [k for k in data if k in targets]:
            ab = mods[targets[key]]
            w = data[key]
            delta = (ab["lora_B"].float() @ ab["lora_A"].float()) * scale
            if delta.shape != w.shape:
                raise SystemExit(f"{key}: LoRA delta {tuple(delta.shape)} != weight {tuple(w.shape)}")
            data[key] = (w.float() + delta).to(w.dtype)
            merged += 1
            moved += delta.abs().mean().item()
        save_file(data, os.path.join(out, s), metadata={**meta, "format": meta.get("format", "pt")})
        del data
    for name in os.listdir(base_dir):
        src = os.path.join(base_dir, name)
        if not name.endswith(".safetensors") and os.path.isfile(src):
            shutil.copy(src, os.path.join(out, name))
    if merged != len(mods):
        raise SystemExit(f"merged {merged} of {len(mods)} LoRA modules")
    if moved == 0.0:
        raise SystemExit("every LoRA delta is zero: the adapter did not learn anything")
    print(f"merged {merged} LoRA modules (scale {scale:g}, mean |delta| {moved / merged:.2e}) into {out}")


if __name__ == "__main__":
    main()
