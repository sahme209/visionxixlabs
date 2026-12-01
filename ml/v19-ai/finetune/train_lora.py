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

from datasets import Dataset
from peft import LoraConfig
from trl import SFTConfig, SFTTrainer


def load(path: str) -> Dataset:
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            ex = json.loads(line)
            rows.append({"messages": ex["messages"]})
    return Dataset.from_list(rows)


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
    a = p.parse_args()

    train, val = load(f"{a.data}/train.jsonl"), load(f"{a.data}/val.jsonl")
    cfg = SFTConfig(
        output_dir=a.out,
        num_train_epochs=a.epochs,
        learning_rate=a.lr,
        per_device_train_batch_size=a.batch,
        gradient_accumulation_steps=2,
        lr_scheduler_type="cosine",
        warmup_ratio=0.03,
        bf16=True,
        max_length=a.max_len,
        assistant_only_loss=True,
        eval_strategy="steps",
        eval_steps=200,
        save_steps=200,
        save_total_limit=2,
        logging_steps=20,
        report_to="none",
    )
    lora = LoraConfig(r=a.rank, lora_alpha=a.rank * 2, lora_dropout=0.05, target_modules="all-linear", task_type="CAUSAL_LM")
    trainer = SFTTrainer(model=a.base, args=cfg, train_dataset=train, eval_dataset=val, peft_config=lora)
    trainer.train()
    trainer.save_model(a.out)


if __name__ == "__main__":
    main()
