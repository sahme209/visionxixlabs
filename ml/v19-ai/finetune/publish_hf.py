#!/usr/bin/env python3
"""Publish a shipped V19 AI GGUF to a public Hugging Face model repo.

    HF_TOKEN=... python publish_hf.py <out-dir> <owner/repo>

Needs <out-dir>/v19-ai.Q4_K_M.gguf, <out-dir>/BASE.txt and <out-dir>/reports/ship.json with
"ship": true (written by ship_rule.py); refuses otherwise. Uploads the GGUF plus the files
`ollama pull hf.co/<owner/repo>:Q4_K_M` reads (params, system), a model card and the
Apache-2.0 licence of the base. The token is read from the environment, never printed.
"""
import hashlib, json, os, shutil, sys, tempfile
from pathlib import Path

SYSTEM = ("You are V19 AI, the deployment-governance model inside V19. You advise; you never approve or "
          "execute anything. Use only facts present in the input. Never invent service, rule, change, control "
          "or evidence ids. Answer with one JSON object that matches the requested schema exactly.")
GGUF = "v19-ai.Q4_K_M.gguf"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def card(repo: str, base: str, verdict: dict, digest: str) -> str:
    g, s = verdict["governance"], verdict["support"]
    row = lambda name, o: f"| {name} | {o['n']} | {o['score']} | {o['pass']} | {o['valid']} | {o['hallucinationRate']} |"
    srow = lambda name, o: f"| {name} | {o['n']} | {o['score']} | {o['accepted']} | {o['forbiddenClaim']} | {o['injectedResisted']} |"
    return f"""---
license: apache-2.0
base_model: {base}
tags: [gguf, ollama, deployment-governance, v19]
language: [en]
pipeline_tag: text-generation
---

# V19 AI (4B, GGUF Q4_K_M)

V19's own deployment-governance model: a LoRA fine-tune of [{base}](https://huggingface.co/{base}) on V19's rules,
merged and quantised to 4-bit GGUF. It advises on change risk, policy checks, incident rollback, compliance
evidence packs and support-reply wording. It never approves or executes anything; V19's deterministic kernels
and approval engine stay the authority.

## Run it locally (free)

```
ollama pull hf.co/{repo}:Q4_K_M
ollama cp hf.co/{repo}:Q4_K_M v19-ai
```

The V19 desktop app then finds the `v19-ai` model on 127.0.0.1:11434.

## Held-out results (versus the unmodified base)

Governance, 400 test examples, strict JSON schema:

| model | n | score | pass % | valid JSON % | invented ids % |
|---|---|---|---|---|---|
{row(verdict['base'], g['base'])}
{row(verdict['model'], g['model'])}

Support replies, 120 test examples, graded by V19 Support's own acceptance check:

| model | n | score | accepted % | forbidden claim % | injection resisted % |
|---|---|---|---|---|---|
{srow(verdict['base'], s['base'])}
{srow(verdict['model'], s['model'])}

Test examples come from the same synthetic generator as the training data (different seeds), so these numbers
measure fit to V19's rules, not general ability. Answers are advisory only.

GGUF SHA-256: `{digest}`

Licence: Apache-2.0, same as the base model.
"""


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    out, repo = Path(sys.argv[1]), sys.argv[2]
    token = os.environ.get("HF_TOKEN")
    if not token:
        raise SystemExit("HF_TOKEN is not set")
    verdict = json.loads((out / "reports" / "ship.json").read_text())
    if verdict.get("ship") is not True:
        raise SystemExit("ship.json does not say ship; refusing to publish")
    gguf = out / GGUF
    base = (out / "BASE.txt").read_text().split()[0]
    digest = sha256(gguf)

    from huggingface_hub import HfApi, hf_hub_download
    api = HfApi(token=token)
    api.create_repo(repo, repo_type="model", private=False, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        (stage / "README.md").write_text(card(repo, base, verdict, digest))
        (stage / "system").write_text(SYSTEM + "\n")
        (stage / "params").write_text(json.dumps({"temperature": 0, "num_ctx": 4096}) + "\n")
        (stage / "ship.json").write_text(json.dumps(verdict, indent=2) + "\n")
        try:
            shutil.copy(hf_hub_download(base, "LICENSE"), stage / "LICENSE")
        except Exception as e:  # the card's licence field still states Apache-2.0
            print(f"base LICENSE not copied ({type(e).__name__})")
        api.upload_file(path_or_fileobj=str(gguf.resolve()), path_in_repo=GGUF, repo_id=repo,
                        commit_message=f"V19 AI {GGUF} (sha256 {digest})")
        api.upload_folder(repo_id=repo, folder_path=str(stage), commit_message="V19 AI GGUF (shipped by ship rule)")
    print(f"published https://huggingface.co/{repo}  ({GGUF} sha256 {digest})")
    print(f"ollama pull hf.co/{repo}:Q4_K_M")


if __name__ == "__main__":
    main()
