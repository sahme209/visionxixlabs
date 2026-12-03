"""LoRA fine-tune of the V19 AI base model on ml/v19-ai/data (chat JSONL).

Run on one rented GPU (see docs/product/v19-ai/README.md for the costed plan):

    node ml/v19-ai/generate-dataset.mjs            # writes train/val/test
    pip install -r ml/v19-ai/finetune/requirements.txt
    python ml/v19-ai/finetune/train_lora.py --base Qwen/Qwen3.5-4B --out out/v19-ai-lora

Loss is computed on the assistant turn only, so the model learns V19's
answers, not the prompts. Afterwards merge + export to GGUF (export_gguf.sh)
and point ml/v19-ai/Modelfile FROM at the GGUF. Re-run ml/v19-ai/eval.mjs on
the result; ship only if it beats the base model on the held-out test set.
"""
import argparse
import json
import os

import torch

from datasets import Dataset
from peft import LoraConfig
from trl import SFTConfig, SFTTrainer


def load(path: str) -> Dataset:
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            msgs = json.loads(line)["messages"]
            # Conversational prompt/completion: TRL computes loss on the
            # completion only, without needing {% generation %} tags in the
            # base model's chat template.
            assert msgs[-1]["role"] == "assistant", "last turn must be the answer"
            # enable_thinking=False renders the prompt alone with the same empty <think></think>
            # block the full conversation gets (Qwen3 / Qwen3.5 templates), so the prompt is an
            # exact prefix and training matches inference with thinking off (Ollama think=false).
            # Templates without the switch ignore it.
            rows.append({"prompt": msgs[:-1], "completion": msgs[-1:], "chat_template_kwargs": {"enable_thinking": False}})
    return Dataset.from_list(rows)


def load_split(data: str, split: str) -> Dataset:
    """Core governance tasks plus V19 Support's support_reply task when its file exists."""
    from datasets import concatenate_datasets
    parts = [load(f"{data}/{split}.jsonl")]
    if os.path.exists(f"{data}/support-{split}.jsonl"):
        parts.append(load(f"{data}/support-{split}.jsonl"))
    for name, ds in zip(("core", "support_reply"), parts):
        print(f"{split}: {len(ds)} {name} examples")
    return concatenate_datasets(parts).shuffle(seed=19)


def fix_fp16_dtypes(model) -> None:
    """fp16 mixed precision (pre-Ampere GPUs such as the Kaggle T4) needs fp32 trainable weights:
    the AMP grad scaler cannot unscale bf16 or fp16 gradients ("..._unscale_cuda not implemented
    for 'BFloat16'"). Some checkpoints keep bf16 tensors even when loaded with dtype=float16, so
    upcast every trainable weight to fp32 and move any leftover frozen bf16 weight to fp16."""
    moved = {"trainable_to_fp32": 0, "frozen_bf16_to_fp16": 0}
    for param in model.parameters():
        if param.requires_grad and param.dtype != torch.float32:
            param.data = param.data.float()
            moved["trainable_to_fp32"] += 1
        elif not param.requires_grad and param.dtype == torch.bfloat16:
            param.data = param.data.half()
            moved["frozen_bf16_to_fp16"] += 1
    bad = sorted({str(q.dtype) for q in model.parameters() if q.requires_grad and q.dtype != torch.float32})
    assert not bad, f"trainable weights must be fp32 for fp16 training, found {bad}"
    print(f"fp16 dtype fix: {moved}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--base", required=True, help="Hugging Face id of an Apache-2.0/MIT base model")
    p.add_argument("--data", default="ml/v19-ai/data")
    p.add_argument("--out", default="out/v19-ai-lora")
    p.add_argument("--epochs", type=float, default=2.0)
    p.add_argument("--lr", type=float, default=2e-4)
    p.add_argument("--rank", type=int, default=32)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--max-len", type=int, default=3072)
    p.add_argument("--qlora", action="store_true", help="Load the base in 4-bit (free 16 GB GPUs such as Kaggle T4)")
    a = p.parse_args()

    # Real bf16 needs compute capability 8.0+ (Ampere). torch.cuda.is_bf16_supported() also
    # says True on a T4 (7.5) through emulation, which then breaks fp32-accumulating matmuls.
    bf16 = torch.cuda.is_available() and torch.cuda.get_device_capability()[0] >= 8
    if torch.cuda.is_available() and not bf16:
        # TRL's fused LM-head loss calls torch.addmm(..., out_dtype=float32), which pre-Ampere
        # GPUs reject ("only supported for CUDA devices with compute capability 8.0+"). Its own
        # fallback upcasts the chunk to fp32 first: same result, a little slower.
        try:
            import trl.kernels.chunked_logprob as chunked_logprob
            chunked_logprob._MM_OUT_DTYPE = False
        except ImportError:
            pass
    model_kwargs = {"dtype": torch.bfloat16 if bf16 else torch.float16}
    if a.qlora:
        from transformers import BitsAndBytesConfig
        model_kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.bfloat16 if bf16 else torch.float16,
        )

    train, val = load_split(a.data, "train"), load_split(a.data, "val")
    cfg = SFTConfig(
        output_dir=a.out,
        num_train_epochs=a.epochs,
        learning_rate=a.lr,
        per_device_train_batch_size=a.batch,
        gradient_accumulation_steps=2,
        lr_scheduler_type="cosine",
        warmup_steps=20,
        bf16=bf16,
        fp16=not bf16,
        gradient_checkpointing=True,
        model_init_kwargs=model_kwargs,
        max_length=a.max_len,
        eval_strategy="steps",
        eval_steps=200,
        save_steps=200,
        save_total_limit=2,
        logging_steps=20,
        report_to="none",
    )
    lora = LoraConfig(r=a.rank, lora_alpha=a.rank * 2, lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM")
    trainer = SFTTrainer(model=a.base, args=cfg, train_dataset=train, eval_dataset=val, peft_config=lora)
    if not bf16:
        fix_fp16_dtypes(trainer.model)
    trainer.train()
    trainer.save_model(a.out)


if __name__ == "__main__":
    main()
